const {_electron}=require('playwright');const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve('.'),out=path.join(root,'tests/output'),version=require('../package.json').version;
(async()=>{
 const app=await _electron.launch({executablePath:path.join(root,`release/v${version}/win-unpacked/PaperDesk.exe`),env:{...process.env,PAPERDESK_DATA_DIR:path.join(out,'reader-regression-'+Date.now())},timeout:45000});
 try{
  const page=await app.firstWindow();await page.waitForSelector('.welcome');
  await page.evaluate(file=>window.paperdesk.importFiles([file]),path.join(out,'fixture.pdf'));await page.waitForSelector('.paper-row');
  const d=await page.evaluate(async()=>{const d=await window.paperdesk.get((await window.paperdesk.list()).items[0].id);return window.paperdesk.updateFigure(d.id,d.figures[0].id,{summary:{研究问题:'旧版格式',子图结果:'A: **样本分组**\\nB：空间定位\\nC: 差异基因',作者结论:'只保留已有结论'}});});
  await page.locator('.paper-row').first().click();await page.locator('.figure-card').first().locator('.figure-image-wrap').click();const reader=page.getByRole('dialog',{name:'Figure 分栏阅读'});
  await page.waitForFunction(()=>document.querySelector('.image-viewport img')?.currentSrc.includes('figure-raster-v2-'));
  await page.waitForFunction(()=>{const i=document.querySelector('.image-viewport img');return i?.complete&&i.naturalWidth>1000;});
  assert.ok(new URL(await reader.locator('.image-viewport img').getAttribute('src')).pathname.endsWith('.png'));
  assert.equal(await reader.getByRole('button',{name:'校正裁切'}).count(),1);
  assert.equal(await reader.locator('.subfigure-card').count(),3);assert.equal(await reader.locator('.rich-text strong').first().textContent(),'样本分组');assert.ok(!(await reader.locator('.detailed-summary').textContent()).includes('\\n'));
  const expected=await reader.locator('.subfigure-field .rich-text').first().evaluate(el=>getComputedStyle(el).fontSize);assert.ok(parseFloat(expected)>=16);
  await reader.getByLabel('界面字号').selectOption('1.25');await reader.getByTitle('放大图片').click();await page.screenshot({path:path.join(out,'reader-legacy-large.png')});
  const bodyOverflow=await reader.locator('.figure-reader-body').evaluate(el=>el.scrollWidth>el.clientWidth+2);assert.equal(bodyOverflow,false);
  await reader.getByRole('button',{name:'校正裁切'}).click();await page.getByText('校正 Figure 1',{exact:true}).waitFor();await page.locator('.crop-actions').getByRole('button',{name:'取消'}).click();const corrected=await page.evaluate(async({id,fid})=>{await window.paperdesk.updateFigure(id,fid,{note:'Retained note'});return window.paperdesk.cropFigure(id,fid,1,[.05,.25,.95,.70]);},{id:d.id,fid:d.figures[0].id});assert.equal(corrected.figures[0].note,'Retained note');assert.ok(corrected.figures[0].summary);assert.equal(corrected.figures[0].summaryStale,true);await page.getByRole('button',{name:'设置与 AI 接入',exact:true}).click();await page.screenshot({path:path.join(out,'settings-large.png')});
  const metrics=await page.evaluate(async({id,fid})=>{let t=performance.now();const a=await window.paperdesk.renderFigure(id,fid);const first=performance.now()-t;t=performance.now();const b=await window.paperdesk.renderFigure(id,fid);return {cachedRenderMs:performance.now()-t,stableAsset:a===b,firstRequestMs:first};},{id:d.id,fid:d.figures[0].id});assert.equal(metrics.stableAsset,true);
  console.log(JSON.stringify({legacyParagraphs:3,markdown:true,standardBody:expected,largeFontNoOverflow:true,...metrics},null,2));
 }finally{await app.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
