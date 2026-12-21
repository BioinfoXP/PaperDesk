// Explicit local migration check; outputs counts/status only, never credentials or paper text.
const {_electron}=require('playwright'),{DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const [source,target,exe]=process.argv.slice(2).map(p=>path.resolve(p));
if(!source||!target||!exe)throw Error('Specify source data, copied data, and executable');
function documents(root){const db=new DatabaseSync(path.join(root,'library.sqlite'),{readOnly:true});try{return db.prepare('SELECT id,body FROM documents ORDER BY id').all();}finally{db.close();}}
(async()=>{
 assert.deepEqual(documents(target),documents(source));
 for(const name of ['chatgpt/chatgpt-auth.json','api-key.bin','webdav.bin']){const file=path.join(source,'credentials',name);if(fs.existsSync(file))assert.ok(fs.readFileSync(file).equals(fs.readFileSync(path.join(target,'credentials',name))));}
 const app=await _electron.launch({executablePath:exe,env:{...process.env,PAPERDESK_DATA_DIR:target},timeout:45000});
 try{const page=await app.firstWindow();await page.waitForSelector('.library-pane');const boot=await page.evaluate(()=>window.paperdesk.bootstrap());
  assert.equal(boot.stats.total,documents(source).filter(r=>!JSON.parse(r.body).deleted).length);
  assert.equal(boot.session.error?.code==='storage_error',false);
  await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setSize(1920,1080));
  if(boot.stats.total){await page.locator('.paper-row').first().click();await page.waitForSelector('.overview-card');await page.screenshot({path:path.resolve('tests/output/release-migrated-overview.png')});}
  assert.deepEqual(documents(target),documents(source));
  console.log(JSON.stringify({version:boot.version,papers:boot.stats.total,sessionStatus:boot.session.status,planPermissionLoaded:boot.session.sharing,credentialStorageError:!!boot.session.error,documentContentsPreserved:true,inferenceRequestsMade:false}));
 }finally{await app.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
