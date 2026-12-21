const { _electron } = require('playwright'), assert = require('node:assert/strict');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'paperdesk-trash-ui-'));
const exe = path.resolve('release/v' + require('../package.json').version + '/win-unpacked/PaperDesk.exe');
(async()=>{
 const app=await _electron.launch({executablePath:exe,env:{...process.env,PAPERDESK_DATA_DIR:root},timeout:45000});
 try {
   const page=await app.firstWindow();await page.waitForSelector('.library-pane');
   const report=await page.evaluate(p=>window.paperdesk.importFiles([p]),path.resolve('tests/output/fixture.pdf'));
   assert.equal(report.added.length,1);const id=report.added[0];
   await page.evaluate(id=>window.paperdesk.update(id,{deleted:true}),id);
   await page.getByRole('button',{name:'回收站',exact:true}).click();
   await page.locator('.paper-row').first().click();
   await page.getByRole('button',{name:'永久删除文献'}).click();
   const dialog=page.getByRole('dialog',{name:'永久删除文献'});await dialog.waitFor();
   await dialog.getByRole('button',{name:'取消'}).click();
   assert.equal((await page.evaluate(()=>window.paperdesk.list({trash:true}))).total,1);
   await page.getByRole('button',{name:'永久删除文献'}).click();
   await dialog.getByRole('button',{name:'确认永久删除本机文献'}).click();
   await page.waitForFunction(()=>!document.querySelector('.trash-banner'));
   assert.equal((await page.evaluate(()=>window.paperdesk.list({trash:true}))).total,0);
   console.log('Packaged UI: cancel and permanent deletion succeeded.');
 } finally {await app.close();const resolved=path.resolve(root);if(!resolved.startsWith(path.resolve(os.tmpdir())+path.sep))throw Error('Unsafe test path');fs.rmSync(resolved,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
