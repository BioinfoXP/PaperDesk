const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs'),path=require('node:path');
test('cross-page caption location and retained analysis state are included in WebDAV records',()=>{
 const {publicDocument}=require('../electron/webdav.cjs');const figure={id:'fig-5',page:7,captionPage:8,image:'figure-5.png',summaryStale:true,previousCropDraft:{panels:[]}};const d=publicDocument({figures:[figure],tags:[]});assert.equal(d.figures[0].page,7);assert.equal(d.figures[0].captionPage,8);assert.equal(d.figures[0].summaryStale,true);assert.deepEqual(d.figures[0].previousCropDraft,{panels:[]});
});
test('a page-top caption can point to an unambiguous previous-page figure',async()=>{
 const os=require('node:os'),{spawnSync}=require('node:child_process'),{PDFService}=require('../electron/pdf-service.cjs'),root=fs.mkdtempSync(path.join(os.tmpdir(),'paperdesk-crosspage-')),pdf=path.join(root,'cross.pdf'),out=path.join(root,'out');fs.mkdirSync(out);
 const code="import pymupdf as f,sys,io\nfrom PIL import Image\nb=io.BytesIO();Image.new('RGB',(300,400),(30,160,40)).save(b,format='PNG');d=f.open();p=d.new_page(width=600,height=800);p.insert_image(f.Rect(80,60,500,620),stream=b.getvalue());p=d.new_page(width=600,height=800);p.insert_text((30,65),'Figure 5. The caption appears on the next page.',fontsize=10);d.save(sys.argv[1])";
 const g=spawnSync('python',['-c',code,pdf],{encoding:'utf8'});assert.equal(g.status,0,g.stderr);const svc=new PDFService('python',[path.resolve('worker/pdf_worker.py')]);try{const x=await svc.request({op:'extract',path:pdf,out}),fig=x.figures.find(f=>f.label==='Figure 5');assert.ok(fig);assert.equal(fig.page,1);assert.equal(fig.captionPage,2);assert.equal(fig.needsReview,false);assert.ok(fig.crop[3]-fig.crop[1]>.6);}finally{svc.close();}
});
test('multiple large images on the previous page are not silently assigned to a caption',async()=>{
 const os=require('node:os'),{spawnSync}=require('node:child_process'),{PDFService}=require('../electron/pdf-service.cjs'),root=fs.mkdtempSync(path.join(os.tmpdir(),'paperdesk-crosspage-ambiguous-')),pdf=path.join(root,'cross.pdf'),out=path.join(root,'out');fs.mkdirSync(out);
 const code="import pymupdf as f,sys,io\nfrom PIL import Image\nb=io.BytesIO();Image.new('RGB',(250,300),(20,140,80)).save(b,format='PNG');d=f.open();p=d.new_page(width=600,height=800);p.insert_image(f.Rect(5,60,255,360),stream=b.getvalue());p.insert_image(f.Rect(340,60,590,360),stream=b.getvalue());p=d.new_page(width=600,height=800);p.insert_text((30,65),'Figure 5. A caption with ambiguous images.',fontsize=10);d.save(sys.argv[1])";
 const g=spawnSync('python',['-c',code,pdf],{encoding:'utf8'});assert.equal(g.status,0,g.stderr);const svc=new PDFService('python',[path.resolve('worker/pdf_worker.py')]);try{const x=await svc.request({op:'extract',path:pdf,out}),fig=x.figures.find(f=>f.label==='Figure 5');assert.ok(fig);assert.equal(fig.page,2);assert.equal(fig.needsReview,true);}finally{svc.close();}
});
test('PDF title joins same-line font fragments in reading order and normalizes ligatures',()=>{
 const {spawnSync}=require('node:child_process');
 const code=`import sys\nsys.path.insert(0,'worker')\nfrom pdf_worker import extract_title\ndef span(t,x,y,w): return {'text':t,'size':19.4,'bbox':(x,y,x+w,y+20)}\nline1={'dir':(1,0),'bbox':(20,99,400,120),'spans':[span('DDX5 de',20,100,70),span('ﬁ',90,99.5,9),span('ciency and NF-',99,100,120),span('κ',219,99.5,9),span('B',228,100,12)]}\nline2={'dir':(1,0),'bbox':(20,124,400,145),'spans':[span('in',20,124,15),span('ﬂ',35,123.5,9),span('uencing results',44,124,130)]}\ntitle,_,_=extract_title({'blocks':[{'lines':[line1,line2]}]},800)\nassert title=='DDX5 deficiency and NF-κB influencing results',repr(title)`;
 const result=spawnSync('python',['-c',code],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);
});
test('automatic crop keeps panel labels outside the plotted shapes and raster output preserves color',async()=>{
 const os=require('node:os'),{spawnSync}=require('node:child_process'),{PDFService}=require('../electron/pdf-service.cjs'),root=fs.mkdtempSync(path.join(os.tmpdir(),'paperdesk-crop-')),file=path.join(root,'input.pdf'),out=path.join(root,'figures');fs.mkdirSync(out);
 const code="import pymupdf as f,sys\nd=f.open();p=d.new_page(width=600,height=800);p.insert_text((25,175),'A',fontsize=16);p.draw_rect(f.Rect(100,180,480,380),color=(1,0,0),fill=(0.1,0.7,0.2));p.insert_text((30,430),'Figure 1. A synthetic figure caption across the page with enough characters.',fontsize=10);d.save(sys.argv[1])";
 const gen=spawnSync('python',['-c',code,file],{encoding:'utf8'});assert.equal(gen.status,0,gen.stderr);const svc=new PDFService('python',[path.resolve('worker/pdf_worker.py')]);
 try{const result=await svc.request({op:'extract',path:file,out}),fig=result.figures[0];assert.ok(fig,'识别到图件');assert.ok(fig.crop[0]<=25/600,'左侧子图标签保留在裁切区域内');const png=path.join(root,'high.png');await svc.request({op:'crop',path:file,page:fig.page,rect:fig.crop,out:png,scale:4});const dim=require('image-size').imageSize(fs.readFileSync(png));assert.ok(dim.width>900);const inspect=spawnSync('python',['-c',"from PIL import Image\nimport sys\nim=Image.open(sys.argv[1]).convert('RGB')\nprint(sum(1 for r,g,b in im.resize((150,150)).getdata() if g>r*1.3 and g>b*1.3 and g>80))",png],{encoding:'utf8'});assert.equal(inspect.status,0,inspect.stderr);assert.ok(Number(inspect.stdout)>50,'彩色区域未丢失');}finally{svc.close();}
});
test('caption formatting joins extraction wraps and separates each original subfigure without changing the source',async()=>{
 const {formatCaption}=await import('../src/reading-format.mjs');const raw='FIGURE 1\n\nSpatial profiling of samples with coexisting\nDCIS and IDC. (A) Samples with coexisting\nDCIS were collected. (B) H&E-stained tissue sections\nfor four samples (P1–P4). (C) Differential genes.';
 const c=formatCaption(raw);assert.equal(c.label,'FIGURE 1');assert.ok(c.intro.includes('coexisting DCIS'));assert.deepEqual(c.panels.map(p=>p.label),['A','B','C']);assert.equal(c.panels[1].text,'H&E-stained tissue sections for four samples (P1–P4).');assert.ok(raw.includes('coexisting\nDCIS'));
});
test('old summaries normalize literal line breaks and split A/B without modifying model data',async()=>{
 const {normalizeText,legacyPanels}=await import('../src/reading-format.mjs');
 const original='A: **样本分组**\\nB：定位结果\\nC: 基因变化';const panels=legacyPanels(original);
 assert.deepEqual(panels.map(p=>p.子图),['A','B','C']);assert.equal(panels[1].已有解读,'定位结果');assert.equal(normalizeText('\\nu is a symbol'),'\\nu is a symbol');assert.ok(original.includes('\\n'));
});
test('persistent PDF worker handles repeated vector crops, failures and recovery on the same process',async()=>{
 const {PDFService}=require('../electron/pdf-service.cjs');const service=new PDFService('python',[path.resolve('worker/pdf_worker.py')]);
 const out=path.resolve('tests/output/worker-vector.svg'),request={op:'figure_svg',path:path.resolve('tests/output/fixture.pdf'),page:1,rect:[.075,.30,.925,.66],out};
 try{await service.request(request);const lane=service.lanes.get('render'),pid=lane.child.pid;assert.ok(fs.readFileSync(out,'utf8').includes('viewBox'));
 await assert.rejects(()=>service.request({...request,page:900}));await service.request(request);assert.equal(service.lanes.get('render').child.pid,pid);
 const svg=fs.readFileSync(out,'utf8');assert.ok(svg.includes('<')&&svg.includes('path'));}finally{service.close();}
});
