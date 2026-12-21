const {test}=require('node:test'),assert=require('node:assert/strict');

const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');

const {Store}=require('../electron/core.cjs');

const {WritingStore,hash,validateRecord}=require('../electron/writing-store.cjs');

const {WritingTasks}=require('../electron/writing-tasks.cjs');

const {WritingReferences,eligibility}=require('../electron/writing-references.cjs');

const {WritingSync}=require('../electron/writing-sync.cjs');

const {model,exportWriting,audit}=require('../electron/writing-export.cjs');
const {reviewManuscript,reviewSnapshot}=require('../electron/writing-evidence-review.cjs');
const {figureBasis,applyFigureCompletion,parseFigureCompletion}=require('../electron/writing-figure-completion.cjs');
const {polishIssue}=require('../electron/writing-polish.cjs');

const {unzipSync,strFromU8}=require('fflate');

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aR2UAAAAASUVORK5CYII=','base64');

function fixture(){const root=fs.mkdtempSync(path.join(os.tmpdir(),'paperdesk-writing-')),store=new Store(root),w=new WritingStore({root,store});return {root,store,w,close(){w.close();store.close();assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir())+path.sep));fs.rmSync(root,{recursive:true,force:true});}};}

const makeAsset=(w,p,type='main',bytes=png,links=[])=>w.addAsset(p,{bytes,ext:'png',name:'same-name.png',type,preview:png,links}).asset;

test('figure completion saves supported fields, leaves author content and deleted panels intact, and rejects stale changes',()=>{
 const f=fixture();
 try{
  const {w}=f,p=w.create({title:'Figure completion'}).projectId,asset=makeAsset(w,p).value.assetId;
  const initial=figureBasis(w,p,asset);
  const seed=initial.evidence.value.panels[0];
  w.save(p,initial.evidence.id,{panels:[
    {...seed,deleted:false,label:'A',observation:'Author observation'},
    {...seed,id:require('node:crypto').randomUUID(),label:'C'}
  ]});
  assert.throws(()=>applyFigureCompletion(w,p,initial,{legendText:'Title.',panels:[]}),/已更新/);
  const basis=figureBasis(w,p,asset);
  const panel=label=>({label,readout:'quantitative',caption:'Counts of responding cells.',observation:'Higher plotted counts in the treatment group.',
    method:'Cell counting',design:'Treatment and control',boundary:'',n:'invented',statistics:'invented'});
  const proposal=parseFigureCompletion(JSON.stringify({title:'Cell response',panels:['C','B','A'].map(panel)}),'same-name.png');
  assert.deepEqual(applyFigureCompletion(w,p,basis,proposal),{written:true,updated:2});
  const filled=figureBasis(w,p,asset);
  assert.match(filled.legend.value.paragraphs[0].text,/^Cell response\. \(A\)/);
  assert.equal(filled.evidence.value.panels[0].observation,'Author observation');
  assert.equal(filled.evidence.value.panels.find(e=>e.label==='B').source,'same-name.png · panel B');
  assert.ok(filled.evidence.value.panels.filter(e=>!e.deleted).every(e=>!e.n&&!e.statistics));
  assert.equal(filled.evidence.value.panels.find(e=>e.label==='C').deleted,true);
  assert.equal(filled.evidence.value.confirmed,false);
  const issues=audit(w,p).issues;
  assert.ok(!issues.some(e=>e.code==='missing-legend'));
  assert.equal(issues.find(e=>e.code==='figure-evidence').canComplete,false);
  assert.deepEqual(applyFigureCompletion(w,p,filled,{...proposal,legendText:'Another title.'}),{written:false,updated:0});
  assert.equal(figureBasis(w,p,asset).legend.revision,filled.legend.revision);
  assert.throws(()=>parseFigureCompletion(JSON.stringify({title:'Figure 1.',panels:[panel('A')]}),'same-name.png'),/重复图号/);
 }finally{f.close();}
});

test('publication checks locate statistics placeholders, methods and figure-scope defects, while draft export includes verified declarations',async()=>{
 const f=fixture();
 try{
  const p=f.w.create({title:'Tumor and vascular phenotypes',type:'omics'}).projectId;
  const main=makeAsset(f.w,p),supp=makeAsset(f.w,p,'supp',Buffer.from('Supplement data'));
  const methods=f.w.require(p,'section:methods'),result=f.w.require(p,'result:'+main.value.assetId);
  const save=(s,text)=>f.w.save(p,s.id,{paragraphs:[{...s.value.paragraphs[0],text}]});
  save(methods,'Statistical analysis\nThe specific tests and analysis procedures are not available in the supplied study information.');
  save(result,'We analyzed samples from patients and monitored xenograft growth ({{fig:'+supp.value.assetId+'|A}}).');
  const evidence=f.w.require(p,'evidence:'+main.value.assetId);
  const panel={...evidence.value.panels[0],deleted:false,label:'A',readout:'schematic',observation:'Proposed model',source:'Study design, page 1'};
  f.w.save(p,evidence.id,{panels:[panel],confirmed:true});
  const found=audit(f.w,p).issues;
  for(const code of ['authors','statement-data','statement-code','statement-ethics','statistics','animal-methods','figure-scope','editorial-note','missing-legend'])assert.ok(found.some(x=>x.code===code),code);
  assert.equal(found.find(x=>x.code==='editorial-note').paragraphId,methods.value.paragraphs[0].id);
  assert.equal(found.find(x=>x.code==='figure-scope').paragraphId,result.value.paragraphs[0].id);
  assert.ok(!found.some(x=>x.id===evidence.id&&x.code==='figure-evidence'));
  f.w.save(p,evidence.id,{panels:[{...panel,readout:'quantitative',n:'N/A'}]});
  assert.match(audit(f.w,p).issues.find(x=>x.id===evidence.id).message,/样本数与独立重复单位/);
  f.w.save(p,'project',{declarations:{data:'The processed data are available from the institutional repository.'}});
  assert.ok(!audit(f.w,p).issues.some(x=>x.code==='statement-data'));
  const target=path.join(f.root,'reporting.docx');
  await exportWriting(f.w,p,target,{format:'docx'});
  const xml=strFromU8(unzipSync(fs.readFileSync(target))['word/document.xml']);
  assert.ok(xml.includes('Data availability')&&xml.includes('institutional repository'));
  await assert.rejects(()=>exportWriting(f.w,p,target,{format:'docx',clean:true,authorConfirmed:true}),/阻断/);
 }finally{f.close();}
});

test('GEO and figure review use live-source contracts, bind findings to exact saved text, and report incomplete batches',async()=>{
 const f=fixture();
 try{
  const p=f.w.create({title:'HCC research'}).projectId,asset=makeAsset(f.w,p);
  const section=f.w.require(p,'result:'+asset.value.assetId),methods=f.w.require(p,'section:methods');
  const resultText='The GSE122707 knockdown experiment confirmed this mechanism in HCC ({{fig:'+asset.value.assetId+'|F}}).';
  f.w.save(p,section.id,{paragraphs:[{...section.value.paragraphs[0],text:resultText}]});
  f.w.save(p,methods.id,{paragraphs:[{...methods.value.paragraphs[0],text:'The study tested whether the manipulation altered gene expression.'}]});
  const requests=[],checkpoints=[];
  const fetcher=async url=>{
    requests.push(url);
    return new Response(JSON.stringify(url.includes('esearch')?{esearchresult:{idlist:['200122707']}}:
      {result:{200122707:{accession:'GSE122707',title:'SREBF1 depletion in human melanoma cells',summary:'Human melanoma HT-144 model'}}}));
  };
  const ai={request:async(raw,images)=>{
    const input=JSON.parse(raw);
    if(input.section==='methods')return JSON.stringify({issues:[{paragraph:'P1',kind:'scope',excerpt:'a made-up passage',issue:'无效',fix:'无效'}]});
    assert.equal(input.sources[0].summary,'Human melanoma HT-144 model');
    assert.equal(images.length,1);
    return JSON.stringify({issues:[{paragraph:'P1',kind:'dataset',excerpt:'The GSE122707 knockdown experiment confirmed this mechanism in HCC',
      issue:'原始 GEO 数据来自黑色素瘤细胞',fix:'注明癌种，作为跨癌种旁证',source:'GSE122707'}]});
  }};
  const report=await reviewManuscript({w:f.w,project:p,ai,fetcher,signal:new AbortController().signal,checkpoint:r=>checkpoints.push(r.reviewed)});
  assert.ok(requests.every(url=>url.startsWith('https://eutils.ncbi.nlm.nih.gov/')&&!url.includes('HCC')));
  assert.equal(requests.length,2);assert.ok(checkpoints.includes(1));assert.equal(report.reviewed,1);assert.equal(report.total,2);
  assert.equal(report.failed.length,1);assert.equal(report.findings[0].paragraphId,section.value.paragraphs[0].id);
  assert.match(report.findings[0].source,/GSE122707$/);
  const key=report.key;
  assert.equal(reviewSnapshot(f.w,p).key,key);
  f.w.save(p,section.id,{paragraphs:[{...section.value.paragraphs[0],text:'The source experiment was performed in melanoma.'}]});
  assert.notEqual(reviewSnapshot(f.w,p).key,key);
 }finally{f.close();}
});

test('the primary-source exception does not waive bibliographic verification or article alerts',()=>{
 const ref={identity:'verified',date:'2019-02-02',journal:'Methods Journal',sourceException:'Original assay description',warnings:[]};
 const p={journals:['Nature'],allowClassics:false};
 assert.equal(eligibility(ref,p).eligible,true);
 assert.equal(eligibility({...ref,sourceException:''},p).eligible,false);
 assert.equal(eligibility({...ref,identity:'unverified'},p).eligible,false);
 assert.equal(eligibility({...ref,warnings:['retraction']},p).eligible,false);
});

test('style extraction samples the Results section and excludes later Discussion',()=>{

 const {styleExcerpt}=require('../electron/writing-style-source.cjs');const text='Introduction\n'+('background '.repeat(80))+'\nResults\n'+('early observation. '.repeat(220))+('middle observation. '.repeat(220))+'\nDiscussion\n'+('discussion only '.repeat(300));const result=styleExcerpt(text,'results');assert.equal(result.sectionMatched,true);assert.ok(result.text.length<=6000);assert.ok(result.text.includes('early observation'));assert.ok(result.text.includes('middle observation'));assert.ok(!result.text.includes('discussion only'));assert.equal(styleExcerpt('A PDF without the requested section. '.repeat(10),'methods').sectionMatched,false);

});

test('a broad panel range receives a bounded rewrite and retained warning if it remains broad',async()=>{

 const f=fixture();let calls=0,id='';const ai={config:()=>({model:'fixture'}),request:async()=>{calls++;const paragraph=calls===1?`Several observations ({{fig:${id}|A-F}}).`:`Observation one ({{fig:${id}|A}}). Observation two ({{fig:${id}|B}}).`;return JSON.stringify({paragraph,outline:'',reason:'展开不同观察',gaps:[],claims:[]});}},tasks=new WritingTasks({writing:f.w,ai});try{const p=f.w.create({title:'Panel detail'}).projectId,a=makeAsset(f.w,p);id=a.value.assetId;const s=f.w.require(p,'result:'+id),t=await tasks.run(p,{sectionId:s.id,paragraphId:s.value.paragraphs[0].id,direct:true});assert.equal(calls,2);assert.ok(t.value.adoptedAt);assert.ok(t.value.previousAttempts[0].reason.includes('较宽'));assert.ok(f.w.require(p,s.id).value.paragraphs[0].text.includes('|B'));}finally{tasks.close();f.close();}

});

test('exact short source aliases map to this request only and unknown identifiers trigger a bounded retry',async()=>{

 const f=fixture();let calls=0,alwaysBad=false;const ai={config:()=>({model:'fixture'}),request:async(prompt)=>{calls++;assert.ok(prompt.includes('"alias":"F1"'));const token=alwaysBad||calls===1?'not-a-real-figure':'F1';return JSON.stringify({paragraph:`Observation ({{fig:${token}|A-B}}).`,outline:'',reason:'测试',gaps:[],claims:[]});}},tasks=new WritingTasks({writing:f.w,ai});

 try{const p=f.w.create({title:'Short aliases'}).projectId,a=makeAsset(f.w,p),s=f.w.require(p,'result:'+a.value.assetId),pid=s.value.paragraphs[0].id;const ok=await tasks.run(p,{sectionId:s.id,paragraphId:pid,direct:true});assert.equal(calls,2);assert.equal(ok.value.previousAttempts.length,1);assert.ok(ok.value.previousAttempts[0].content.includes('not-a-real-figure'));assert.equal(f.w.require(p,s.id).value.paragraphs[0].text,`Observation ({{fig:${a.value.assetId}|A-B}}).`);

  f.w.save(p,s.id,{paragraphs:[{id:pid,text:''}]});calls=0;alwaysBad=true;await assert.rejects(()=>tasks.run(p,{sectionId:s.id,paragraphId:pid,direct:true}),/不属于本次资料/);assert.equal(calls,2);assert.equal(f.w.require(p,s.id).value.paragraphs[0].text,'');const failed=f.w.entities(p,'task').find(t=>t.value.status==='error'&&t.value.error.includes('不属于本次资料'));assert.ok(failed.value.content.includes('not-a-real-figure'));assert.equal(failed.value.previousAttempts.length,1);

 }finally{tasks.close();f.close();}

});

test('first mentions follow panel order independently per figure and allow repeated references',()=>{

 const {panelOrderWarnings}=require('../electron/writing-tasks.cjs'),assets=[{id:'main',label:'Figure 1'},{id:'supp',label:'Figure S1'}];

 assert.equal(panelOrderWarnings('({{fig:main|A-B,E}}). ({{fig:main|C-D}}).',assets).length,1);

 assert.equal(panelOrderWarnings('({{fig:supp|A-C}}). ({{fig:main|A-B}}). ({{fig:main|C-D}}). ({{fig:supp|D}}). ({{fig:main|E}}).',assets).length,0);

 assert.equal(panelOrderWarnings('({{fig:main|A-C}}). ({{fig:main|A-B}}). ({{fig:main|D}}).',assets).length,0);

 assert.equal(panelOrderWarnings('({{fig:main|E}}). ({{fig:main|A}}).',assets,'({{fig:main|A-D}}).').length,0);

 assert.equal(panelOrderWarnings('({{fig:main|D-A}}).',assets).length,1);

});

test('rewriting a Results unit uses linked figures, retries omitted panels and replaces the unit reversibly',async()=>{
 const f=fixture();
 const prompts=[];
 const tasks=new WritingTasks({writing:f.w,ai:{config:()=>({model:'fixture'}),request:async(prompt,images)=>{
   prompts.push(prompt);
   assert.equal(images.length,2);
   assert.match(prompt,/Draft the complete Results unit/);
   assert.doesNotMatch(prompt,/Unrelated figure finding/);
   const text=prompts.length===1?'Two distinct findings ({{fig:F1|A-B}}).':
     'Batch mixing improved after Harmony ({{fig:F2|A}}).\n\nClusters separated ({{fig:F1|A}}). Cell proportions varied ({{fig:F1|B}}). Enrichment differed ({{fig:F1|C}}).';
   return JSON.stringify({paragraph:text,outline:'',reason:'核对',gaps:[]});
 }}});
 try{
   const p=f.w.create({title:'Results unit'}).projectId;
   const a=makeAsset(f.w,p),other=makeAsset(f.w,p,'main',Buffer.from('other figure'));
   makeAsset(f.w,p,'supp',Buffer.from('linked supplement'),[a.value.assetId]);
   const evidence=f.w.require(p,'evidence:'+a.value.assetId),panel=evidence.value.panels[0];
   f.w.save(p,evidence.id,{panels:['A','B','C'].map(label=>({...panel,id:require('node:crypto').randomUUID(),label,deleted:false}))});
   const unrelated=f.w.require(p,'result:'+other.value.assetId);
   f.w.save(p,unrelated.id,{paragraphs:[{...unrelated.value.paragraphs[0],text:'Unrelated figure finding.'}]});
   const section=f.w.require(p,'result:'+a.value.assetId),first=section.value.paragraphs[0];
   const current=f.w.save(p,section.id,{paragraphs:[{...first,text:'Old paragraph.'},{id:require('node:crypto').randomUUID(),text:'Old tail.'}]});
   const task=await tasks.run(p,{sectionId:section.id,paragraphId:first.id,action:'revise',wholeChapter:true});
   assert.equal(prompts.length,2);
   assert.match(prompts[1],/C 尚未写入/);
   assert.match(prompts[1],/合并子图引用/);
   assert.equal(task.value.proposal.qualityWarnings.length,0);
   assert.equal(f.w.require(p,section.id).revision,current.revision);
   const written=tasks.adopt(p,task.id);
   assert.equal(written.value.paragraphs.length,2);
   assert.match(written.value.paragraphs[1].text,/\|C}}/);
   assert.doesNotMatch(written.value.paragraphs[1].text,/Old tail/);
   assert.deepEqual(tasks.undoAdoption(p,task.id).value,current.value);
   const methods=f.w.require(p,'section:methods');
   f.w.save(p,methods.id,{paragraphs:[{...methods.value.paragraphs[0],text:'New evidence.'}]});
   assert.throws(()=>tasks.adopt(p,task.id),/依据已变化/);
 }finally{tasks.close();f.close();}
});

test('late supplementary quality control is flagged without treating independent figure sequences as one',()=>{

 const {workflowOrderWarnings}=require('../electron/writing-tasks.cjs'),assets=[{id:'main',type:'main'},{id:'supp',type:'supp'}];

 assert.equal(workflowOrderWarnings('Clustering was performed ({{fig:main|A-B}}). Harmony corrected batch effects ({{fig:supp|A-C}}).',assets).length,1);

 assert.equal(workflowOrderWarnings('Harmony corrected batch effects ({{fig:supp|A-C}}). Clustering was performed ({{fig:main|A-B}}).',assets).length,0);

 assert.equal(workflowOrderWarnings('A later finding ({{fig:main|C}}).',assets,'Clustering ({{fig:main|A-B}}). Harmony ({{fig:supp|A-C}}).').length,0);

});

test('out-of-order Results are retried once, retain the first output and are never directly applied if still out of order',async()=>{

 const f=fixture();let calls=0,alwaysWrong=false,failRetry=false,id='';const ai={config:()=>({model:'fixture'}),request:async(prompt)=>{calls++;if(calls%2===0&&failRetry)throw Error('network interruption');const wrong=alwaysWrong||calls%2===1;const paragraph=wrong?`Clusters ({{fig:${id}|A-B,E}}). Composition ({{fig:${id}|C-D}}).`:`Clusters ({{fig:${id}|A-B}}). Composition ({{fig:${id}|C-D}}). Markers ({{fig:${id}|E}}).`;if(calls%2===0)assert.ok(prompt.includes('ascending first-mention panel order'));return JSON.stringify({paragraph,outline:'',reason:'顺序核对',gaps:[],claims:[]});}},tasks=new WritingTasks({writing:f.w,ai});

 try{const p=f.w.create({title:'Panel order'}).projectId,a=makeAsset(f.w,p);id=a.value.assetId;const s=f.w.require(p,'result:'+id),pid=s.value.paragraphs[0].id;const good=await tasks.run(p,{sectionId:s.id,paragraphId:pid,direct:true});assert.equal(calls,2);assert.equal(good.value.previousAttempts.length,1);assert.ok(good.value.previousAttempts[0].content.includes('|A-B,E'));assert.ok(good.value.adoptedAt);assert.ok(f.w.require(p,s.id).value.paragraphs[0].text.includes('|C-D'));

  f.w.save(p,s.id,{paragraphs:[{id:pid,text:''}]});calls=0;alwaysWrong=true;const bad=await tasks.run(p,{sectionId:s.id,paragraphId:pid,direct:true});assert.equal(calls,2);assert.equal(f.w.require(p,s.id).value.paragraphs[0].text,'');assert.ok(bad.value.proposal.qualityWarnings.some(w=>w.includes('顺序出现跳跃')));assert.equal(bad.value.previousAttempts.length,1);

  calls=0;alwaysWrong=false;failRetry=true;await assert.rejects(()=>tasks.run(p,{sectionId:s.id,paragraphId:pid,direct:true}),/network interruption/);const failed=f.w.entities(p,'task').find(t=>t.value.status==='error'&&t.value.error==='network interruption');assert.equal(failed.value.previousAttempts.length,1);assert.ok(failed.value.previousAttempts[0].content.includes('|A-B,E'));assert.equal(f.w.require(p,s.id).value.paragraphs[0].text,'');

 }finally{tasks.close();f.close();}

});

test('a misplaced foundational supplementary QC passage receives one targeted retry',async()=>{

 const f=fixture();let calls=0,mainId='',suppId='';const ai={config:()=>({model:'fixture'}),request:async()=>{calls++;return JSON.stringify({paragraph:calls===1?`Clusters ({{fig:${mainId}|A}}). Harmony quality control ({{fig:${suppId}|A}}).`:`Harmony quality control ({{fig:${suppId}|A}}). Clusters ({{fig:${mainId}|A}}).`,outline:'',reason:'保持分析顺序',gaps:[],claims:[]});}},tasks=new WritingTasks({writing:f.w,ai});

 try{const p=f.w.create({title:'Workflow order'}).projectId,main=makeAsset(f.w,p),supp=makeAsset(f.w,p,'supp',Buffer.from('supplement'),[main.value.assetId]);mainId=main.value.assetId;suppId=supp.value.assetId;const s=f.w.require(p,'result:'+mainId);const t=await tasks.run(p,{sectionId:s.id,paragraphId:s.value.paragraphs[0].id,direct:true});assert.equal(calls,2);assert.ok(t.value.adoptedAt);assert.ok(t.value.previousAttempts[0].reason.includes('质控'));assert.ok(f.w.require(p,s.id).value.paragraphs[0].text.startsWith('Harmony'));}finally{tasks.close();f.close();}

});

test('legend warnings keep unsupported workflow commentary and markdown out of direct insertion',()=>{

 const {qualityWarnings}=require('../electron/writing-tasks.cjs');const warnings=qualityWarnings('**Figure 1.** (A) Plot. The image does not specify sample sizes.',{legends:true});assert.ok(warnings.some(w=>w.includes('Markdown')));assert.ok(warnings.some(w=>w.includes('缺失资料')));

 assert.deepEqual(qualityWarnings('Cell landscape. (A,B) Cell clusters and annotations.',{legends:true}),[]);

});

test('PDF style samples are isolated from study evidence, selected per project and guide multi-paragraph Results',async()=>{

 const {WritingService}=require('../electron/writing-service.cjs');const f=fixture();let captured='',instructions='',calls=0,mainId='';

 const ai={config:()=>({model:'test'}),request:async(prompt,_images,_signal,_delta,opts)=>{captured=prompt;instructions=opts.instructions;calls++;return JSON.stringify({paragraph:`Study setup ({{fig:${mainId}|A}}).\n\nA visible group pattern ({{fig:${mainId}|B}}).\n\nA bounded follow-up observation ({{fig:${mainId}|C}}).`,outline:'',reason:'按研究流程组织',gaps:['样本量待核对'],claims:[]});}};

 const service=new WritingService({root:f.root,store:f.store,ai,worker:async req=>{fs.mkdirSync(path.dirname(req.out),{recursive:true});fs.writeFileSync(req.out,png);return {text:'Introduction\nBackground.\nResults\nA STYLE EXAMPLE ONLY. '.repeat(20),pages:1};}});

 try{const p=service.w.create({title:'Style project'}).projectId,other=service.w.create({title:'Another project'}).projectId,asset=makeAsset(service.w,p);mainId=asset.value.assetId;const section=service.w.require(p,'result:'+mainId),old=service.w.sourceSignature(p,section.id),sample=path.join(f.root,'sample.pdf');fs.writeFileSync(sample,Buffer.from('%PDF sample'));

  const report=await service.import(p,{paths:[sample],type:'style'});assert.equal(report.added.length,1);const style=service.w.asset(p,report.added[0].id);assert.equal(style.value.source,'paperdesk-style-reference-v1');assert.equal(style.value.styleEnabled,true);assert.equal(service.w.entity(p,'evidence:'+style.value.assetId),null);assert.equal(service.w.entities(other,'asset').length,0);assert.notEqual(service.w.sourceSignature(p,section.id),old);

  const ctx=service.tasks.context(p,section.id,section.value.paragraphs[0].id);assert.equal(ctx.styleReferences.length,1);assert.ok(ctx.styleReferences[0].text.includes('STYLE EXAMPLE ONLY'));assert.ok(!ctx.assets.some(x=>x.id===style.value.assetId));

  const record=await service.tasks.run(p,{sectionId:section.id,paragraphId:section.value.paragraphs[0].id,action:'draft',direct:true});assert.ok(record.value.adoptedAt);assert.equal(record.value.styleReferencesUsed.length,1);assert.equal(record.value.styleReferencesUsed[0].sectionMatched,true);assert.equal(service.w.require(p,section.id).value.paragraphs.length,3);assert.ok(instructions.includes('not a figure inventory'));assert.ok(instructions.includes('do not copy distinctive wording'));assert.ok(captured.includes('styleReferences'));assert.equal(calls,1);

  service.w.save(p,style.id,{styleEnabled:false});assert.equal(service.tasks.context(p,section.id,section.value.paragraphs[0].id).styleReferences.length,0);assert.equal(service.w.sourceSignature(p,section.id),old);

  assert.equal((await service.import(p,{paths:[sample],type:'style'})).duplicates.length,1);

 }finally{service.close();f.close();}

});

test('a figure legend uses only associated Results and detects later changes to its source',async()=>{

 const f=fixture();let prompt='',instructions='';const ai={config:()=>({model:'fixture'}),request:async(p,_images,_signal,_delta,opts)=>{prompt=p;instructions=opts.instructions;return JSON.stringify({paragraph:'(A) Synthetic plot of the stated groups.',outline:'',reason:'已根据已提供资料起草',gaps:['sample size'],claims:[]});}},tasks=new WritingTasks({writing:f.w,ai});

 try{const p=f.w.create({title:'Legend context'}).projectId,m=makeAsset(f.w,p),other=makeAsset(f.w,p,'main',Buffer.from('other figure')),supp=makeAsset(f.w,p,'supp',Buffer.from('supplement'),[m.value.assetId]);const result=f.w.require(p,'result:'+m.value.assetId),unrelated=f.w.require(p,'result:'+other.value.assetId);f.w.save(p,result.id,{paragraphs:[{id:result.value.paragraphs[0].id,text:'Linked main result.'}]});f.w.save(p,unrelated.id,{paragraphs:[{id:unrelated.value.paragraphs[0].id,text:'Unrelated result.'}]});const lid='legend:'+supp.value.assetId,legend=f.w.require(p,lid),pid=legend.value.paragraphs[0].id,signature=f.w.sourceSignature(p,lid);const ctx=tasks.context(p,lid,pid);assert.deepEqual(ctx.relatedResults.map(x=>x.id),[result.id]);assert.equal(ctx.acceptedSections.some(x=>x.id===unrelated.id),false);assert.equal(ctx.acceptedSections.some(x=>x.id==='legend:'+other.value.assetId),false);const t=await tasks.run(p,{sectionId:lid,paragraphId:pid,action:'draft'});assert.ok(prompt.includes('Linked main result.'));assert.ok(!prompt.includes('Unrelated result.'));assert.ok(instructions.includes('self-contained figure legend'));assert.ok(instructions.includes('Avoid semicolons, colons'));f.w.save(p,unrelated.id,{notes:'Unrelated edit'});assert.equal(f.w.sourceSignature(p,lid),signature);f.w.save(p,result.id,{paragraphs:[{id:result.value.paragraphs[0].id,text:'Author revised linked result.'}]});assert.notEqual(f.w.sourceSignature(p,lid),signature);assert.throws(()=>tasks.adopt(p,t.id),/依据已变化/);assert.equal(f.w.require(p,lid).value.paragraphs[0].text,'');

 }finally{tasks.close();f.close();}

});

test('complete suggestions with extra output remain reviewable; ambiguous or incomplete output is rejected',async()=>{

 const {parseWritingProposal}=require('../electron/writing-proposal.cjs');

 const result={paragraph:'A result containing {literal braces} and \\"quoted\\" text.',outline:'',reason:'核对',gaps:[],claims:[]};const json=JSON.stringify(result);

 assert.deepEqual(parseWritingProposal('```json\n'+json+'\n```'),{proposal:result,recovered:false});

 assert.deepEqual(parseWritingProposal(json+'"}'),{proposal:result,recovered:true});

 assert.deepEqual(parseWritingProposal(json+'\nAdditional explanatory text.'),{proposal:result,recovered:true});

 assert.throws(()=>parseWritingProposal(json+'\n'+json),/多个版本/);

 assert.throws(()=>parseWritingProposal(json+'\n{"partial":'),/不完整/);

 assert.throws(()=>parseWritingProposal(json.slice(0,-3)),/不完整/);
 const detached=json+',"claims":[{"text":"metadata","sources":["R1"]}]}';
 assert.deepEqual(parseWritingProposal(detached,{manuscript:true}),{proposal:result,recovered:true});
 assert.throws(()=>parseWritingProposal(detached),/多个版本/);
 assert.throws(()=>parseWritingProposal(json+'\n'+json,{manuscript:true}),/多个版本/);

 const f=fixture();let calls=0,raw=json+'"}';const ai={config:()=>({model:'fixture'}),request:async()=>{calls++;return raw;}},tasks=new WritingTasks({writing:f.w,ai});

 try{const p=f.w.create({title:'Recovery'}).projectId,s=f.w.require(p,'section:intro'),id=s.value.paragraphs[0].id;const t=await tasks.run(p,{sectionId:s.id,paragraphId:id,direct:true});assert.equal(t.value.status,'done');assert.equal(t.value.recoveredOutput,true);assert.ok(t.value.proposal.qualityWarnings.length);assert.equal(f.w.require(p,s.id).value.paragraphs[0].text,'');assert.equal(t.value.content,raw);

  const failed=f.w.put(p,'task:'+require('node:crypto').randomUUID(),'task',{...t.value,status:'error',proposal:null,error:'Unexpected non-whitespace character after JSON',recoveredOutput:false});const restored=tasks.recover(p,failed.id);assert.equal(calls,1);assert.equal(restored.value.status,'done');assert.equal(restored.value.content,raw);assert.equal(f.w.require(p,s.id).value.paragraphs[0].text,'');tasks.adopt(p,failed.id);assert.equal(f.w.require(p,s.id).value.paragraphs[0].text,result.paragraph);

 }finally{tasks.close();f.close();}

});

test('a failed format retry preserves the last evaluated chapter and its audit',async()=>{
 const f=fixture(),calls=[];
 const text=Array.from({length:4},()=>Array(105).fill('evidence').join(' ')+'.').join('\n\n');
 const content=JSON.stringify({paragraph:text,outline:'',reason:'核对',gaps:[]});
 const partial='{"paragraph":"truncated';
 let reply=[content,partial];
 const tasks=new WritingTasks({writing:f.w,ai:{config:()=>({model:'fixture'}),request:async(prompt,images,signal,delta,{instructions})=>{
   if(instructions.startsWith('Check every citation'))return JSON.stringify({checked:[],issues:[{citation:'uncited',reason:'核对具体论点'}]});
   calls.push(prompt);
   return reply.shift();
 }}});
 try{
   const project=f.w.create({title:'Format retry'}).projectId;
   const section=f.w.require(project,'section:intro');
   const run=()=>tasks.run(project,{sectionId:section.id,paragraphId:section.value.paragraphs[0].id,wholeChapter:true});
   const kept=await run();
   assert.equal(kept.value.status,'done');
   assert.equal(kept.value.content,content);
   assert.equal(kept.value.previousAttempts.at(-1).content,partial);
   assert.match(kept.value.citationAudit.issues[0],/核对具体论点/);
   assert.throws(()=>tasks.adopt(project,kept.id),/引文依据/);
   reply=[partial,content];
   const formatted=await run();
   assert.equal(formatted.value.status,'done');
   assert.match(calls.at(-1),/Return exactly one JSON object/);
   assert.equal(f.w.require(project,section.id).revision,section.revision);
 }finally{tasks.close();f.close();}
});

test('recognition previews visible labels and adds selected missing cards without overwriting evidence',async()=>{

 const f=fixture();let receivedImage=false;const ai={config:()=>({model:'fixture'}),request:async(prompt,image)=>{assert.match(prompt,/不要根据顺序补全/);receivedImage=!!image;return JSON.stringify({labels:['A','B','D'],uncertainty:'C 无法辨认'});}};const {PanelRecognition,emptyPanel}=require('../electron/writing-panel-recognition.cjs'),r=new PanelRecognition({writing:f.w,ai});

 try{const p=f.w.create({title:'Recognition'}).projectId,a=makeAsset(f.w,p),id='evidence:'+a.value.assetId,e=f.w.require(p,id);f.w.save(p,id,{panels:[{...emptyPanel('A'),observation:'Existing author evidence'}]});const before=f.w.require(p,id);const result=await r.run(p,a.value.assetId);assert.ok(receivedImage);assert.deepEqual(result.labels,['A','B','D']);assert.equal(f.w.require(p,id).revision,before.revision);r.apply(p,a.value.assetId,['A','B'],result.revision);let after=f.w.require(p,id);assert.deepEqual(after.value.panels.map(x=>x.label),['A','B']);assert.equal(after.value.panels[0].observation,'Existing author evidence');assert.throws(()=>r.apply(p,a.value.assetId,['D'],result.revision),/已修改/);assert.equal(f.w.require(p,id).value.panels.length,2);

  const previous=after.revision;f.w.save(p,id,{panels:[]});assert.equal(f.w.assetView(f.w.require(p,id)).value.panels.length,0);f.w.restore(p,id,previous);assert.equal(f.w.require(p,id).value.panels[0].observation,'Existing author evidence');

 }finally{r.close();f.close();}

});

test('recognition handles malformed replies and persists its review result separately',async()=>{

 const f=fixture();const {WritingService}=require('../electron/writing-service.cjs');let raw='not json';const service=new WritingService({root:f.root,store:f.store,ai:{config:()=>({model:'test'}),request:async()=>raw}});

 try{const p=service.w.create({title:'Recognition review'}).projectId,a=makeAsset(service.w,p),h=service.handlers(),id='evidence:'+a.value.assetId;await assert.rejects(()=>h.writingRecognizePanels(p,a.value.assetId),/格式不完整/);raw=JSON.stringify({labels:['A','B'],uncertainty:'核对 B'});const result=await h.writingRecognizePanels(p,a.value.assetId);assert.deepEqual(h.writingGet(p).drafts[id].panelRecognition,result);assert.deepEqual(h.writingGet(p).entities.find(e=>e.id===id).value.panels,[]);h.writingApplyPanelRecognition(p,a.value.assetId,['A','B'],result.revision);assert.deepEqual(service.w.require(p,id).value.panels.map(x=>x.label),['A','B']);

 }finally{service.close();f.close();}

});

test('subfigure citations follow main and supplement numbering, including exported manuscripts',async()=>{

 const f=fixture();try{const p=f.w.create({title:'Panel citations'}).projectId,m1=makeAsset(f.w,p),m2=makeAsset(f.w,p,'main',Buffer.from('second')),supp=makeAsset(f.w,p,'supp',Buffer.from('supplement'),[m1.value.assetId]);

  const figures=require('../electron/writing-figures.mjs'),a=m1.value.assetId,b=supp.value.assetId;

  const text='A result ('+figures.figureReference(a,'A-C')+'; '+figures.figureReference(b,'B,D')+').';

  const section=f.w.require(p,'result:'+a);f.w.save(p,section.id,{paragraphs:[{id:section.value.paragraphs[0].id,text}]});

  assert.equal(model(f.w,p).render(text),'A result (Figure 1A–C; Supplementary Figure S1B,D).');

  f.w.save(p,m1.id,{order:10});f.w.save(p,m2.id,{order:0});assert.match(model(f.w,p).render(text),/Figure 2A–C; Supplementary Figure S1B,D/);

  const target=path.join(f.root,'panels.docx');await exportWriting(f.w,p,target,{format:'docx'});const xml=strFromU8(unzipSync(fs.readFileSync(target))['word/document.xml']);assert.ok(xml.includes('Figure 2A–C; Supplementary Figure S1B,D'));assert.ok(!xml.includes('{{fig:'));

  assert.throws(()=>figures.figureReference(a,'A; wrong'),/子图标签/);assert.equal(figures.renderFigureReferences('{{fig:missing|A}}',{}),'[REMOVED FIGURE]');

 }finally{f.close();}

});

test('AI uses panel-level references for main and linked supplement and preserves invalid suggestions for review',async()=>{

 const f=fixture();let prompt='',reply='';const ai={config:()=>({model:'fixture'}),request:async(p,_images,_s,_d,opts)=>{prompt=p;assert.match(opts.instructions,/visible subpanel/);return JSON.stringify({paragraph:reply,outline:'',reason:'测试',gaps:[],claims:[]})}};const tasks=new WritingTasks({writing:f.w,ai});

 try{const p=f.w.create({title:'Panels'}).projectId,m=makeAsset(f.w,p),sup=makeAsset(f.w,p,'supp',Buffer.from('supplement'),[m.value.assetId]),id='result:'+m.value.assetId,pid=f.w.require(p,id).value.paragraphs[0].id;

  reply='The groups were profiled ({{fig:'+m.value.assetId+'|A-C}}; {{fig:'+sup.value.assetId+'|B}}).';const good=await tasks.run(p,{sectionId:id,paragraphId:pid,direct:true});assert.ok(good.value.adoptedAt);assert.match(prompt,/actual letters visible/);assert.match(model(f.w,p).render(f.w.require(p,id).value.paragraphs[0].text),/Figure 1A–C; Supplementary Figure S1B/);

  f.w.save(p,id,{paragraphs:[{id:pid,text:''}]});reply='A figure-level description. {{fig:'+m.value.assetId+'}}';const weak=await tasks.run(p,{sectionId:id,paragraphId:pid,direct:true});assert.equal(f.w.require(p,id).value.paragraphs[0].text,'');assert.ok(weak.value.proposal.qualityWarnings.some(x=>x.includes('整图引用')));assert.ok(weak.value.proposal.qualityWarnings.some(x=>x.includes('脱离')));

  reply='Result ({{fig:'+m.value.assetId+'|A;B}}).';await assert.rejects(()=>tasks.run(p,{sectionId:id,paragraphId:pid}),/子图引用格式/);

 }finally{tasks.close();f.close();}

});

test('manuscripts isolate assets, evidence, edits and search; duplicates reuse content and removal restores stable figure IDs',()=>{const f=fixture();try{const {w}=f,a=w.create({title:'A'}).projectId,b=w.create({title:'B'}).projectId,aa=makeAsset(w,a),bb=makeAsset(w,b),main=aa.value.assetId;assert.notEqual(main,bb.value.assetId);assert.equal(w.addAsset(a,{bytes:png,ext:'png',name:'alias.png',type:'main'}).duplicate,true);assert.throws(()=>w.save(b,'asset:'+main,{deleted:true}),/不存在/);assert.throws(()=>w.save(b,bb.id,{links:[main]}),/不存在/);w.save(a,aa.id,{deleted:true});assert.equal(w.asset(a,main).value.deleted,true);w.save(a,aa.id,{deleted:false});assert.equal(w.asset(a,main).value.file,aa.value.file);const section=w.require(a,'result:'+main);w.save(a,section.id,{notes:'重要中文科研背景',paragraphs:[{...section.value.paragraphs[0],text:'Draft unique to A'}]});assert.equal(w.search('科研背景',a)[0].id,section.id);assert.equal(w.search('unique',b).length,0);const backup=w.history(a,section.id)[1];w.restore(a,section.id,backup.revision);assert.equal(w.require(a,section.id).value.paragraphs[0].text,'');assert.ok(w.history(a,section.id).length>=3);assert.equal(w.require(b).value.title,'B');const bad={...w.record(aa.revision),value:{...aa.value,file:'../../credentials/api-key.bin'}};assert.throws(()=>validateRecord(bad),/素材/);}finally{f.close();}});

test('AI saves partials and user request, isolates late responses, rejects stale adoption and flushes on close',async()=>{const f=fixture();let finish,start,calls=0;const ready=new Promise(r=>start=r),ai={config:()=>({model:'synthetic'}),request:async(prompt,images,signal,onDelta,options)=>{assert.ok(options.instructions.includes('English'));onDelta('{"paragraph":"partial');if(++calls===1){start();await new Promise(r=>finish=r);}return JSON.stringify({paragraph:'Supported observation [TO COMPLETE: n].',outline:'Question → observation',reason:'合成验证',gaps:['n'],claims:[]});}};const tasks=new WritingTasks({writing:f.w,ai});try{const a=f.w.create({title:'A'}).projectId,b=f.w.create({title:'B'}).projectId,asset=makeAsset(f.w,a),id='result:'+asset.value.assetId,s=f.w.require(a,id),paragraphId=s.value.paragraphs[0].id;f.w.save(a,id,{outline:'Question → result'});f.w.save(a,id,{outlineApproved:true});const pending=tasks.run(a,{sectionId:id,paragraphId,instruction:'请说明限制'});await ready;const task=f.w.entities(a,'task')[0];assert.ok(task.value.content.includes('partial'));assert.equal(task.value.instruction,'请说明限制');assert.equal(f.w.entities(b,'task').length,0);f.w.save(a,id,{paragraphs:[{id:paragraphId,text:'Author newer edit'}]});finish();await pending;assert.throws(()=>tasks.adopt(a,task.id),/已变化/);assert.equal(f.w.require(a,id).value.paragraphs[0].text,'Author newer edit');assert.equal(f.w.require(b).value.title,'B');const good=await tasks.run(a,{sectionId:id,paragraphId,action:'outline'});tasks.adopt(a,good.id);assert.equal(f.w.require(a,id).value.outlineApproved,false);

  }finally{tasks.close();f.close();}});



test('workflow disclaimers and duplicate figure labels are retained as reviewable suggestions, not auto-inserted',async()=>{

 const f=fixture();let instructions='';const ai={config:()=>({model:'fixture'}),request:async(_p,_i,_s,_d,options)=>{instructions=options.instructions;return JSON.stringify({paragraph:'These figure-level descriptions require author confirmation.',outline:'',reason:'需要核对',gaps:['样本设计'],claims:[]});}};

 const tasks=new WritingTasks({writing:f.w,ai});try{const p=f.w.create({title:'Style'}).projectId,s=f.w.require(p,'section:intro'),pid=s.value.paragraphs[0].id;

  const result=await tasks.run(p,{sectionId:s.id,paragraphId:pid,direct:true});assert.equal(f.w.require(p,s.id).value.paragraphs[0].text,'');assert.match(result.value.autoApplyReason,/核对提示/);assert.ok(result.value.proposal.qualityWarnings.length);assert.ok(instructions.includes('not the manuscript paragraph')||instructions.includes('in the manuscript paragraph'));

  const {qualityWarnings}=require('../electron/writing-tasks.cjs');assert.ok(qualityWarnings('Figure 1 {{fig:abc}}').length);assert.deepEqual(qualityWarnings('The observed cells formed distinct clusters ({{fig:abc}}).'),[]);

 }finally{tasks.close();f.close();}

});

test('bibliographic verification is independent of claim support, fulltext cannot be asserted without a source, unified citations and Word export retain editable text',async()=>{const f=fixture();try{const p=f.w.create({title:'Citation fixture'}).projectId;f.w.save(p,'project',{journals:[]});const m={DOI:'10.1234/test',title:['A real source in a synthetic response'],author:[{given:'Test',family:'Author'}],'container-title':['Test Journal'],ISSN:['0000-0001'],published:{'date-parts':[[2026,5,2]]},abstract:'<p>This abstract supports the observed association, not causation.</p>',volume:'2',page:'1-9'};const refs=new WritingReferences(f.w,async()=>new Response(JSON.stringify({message:m})));await assert.rejects(()=>refs.verify(p,{doi:m.DOI,title:'Wrong title'}),/不一致/);const r=await refs.verify(p,{doi:m.DOI,title:m.title[0]});assert.equal(r.value.identity,'verified');assert.equal(r.value.confirmed,false);assert.throws(()=>f.w.save(p,r.id,{scope:'fulltext',confirmed:true}),/全文/);assert.throws(()=>f.w.save(p,r.id,{quote:'invented nonexisting evidence',claim:'x',confirmed:true}),/片段/);f.w.save(p,r.id,{quote:'This abstract supports the observed association',claim:'An association was observed.',locator:'Abstract',confirmed:true});const a=makeAsset(f.w,p),s=f.w.require(p,'section:intro');f.w.save(p,s.id,{paragraphs:[{id:s.value.paragraphs[0].id,text:'An association was observed {{cite:'+r.value.refId+'}}; see {{fig:'+a.value.assetId+'}}.'}]});const r2=refs.addEvidence(p,r.id);f.w.save(p,r2.id,{quote:'This abstract supports the observed association',claim:'A second use of the same source.',locator:'Abstract',confirmed:true});let view=model(f.w,p);assert.equal(view.render('{{cite:'+r.value.refId+'}} {{cite:'+r2.value.refId+'}}'),'[1]');assert.equal(view.numbers.size,1);assert.ok(view.render(f.w.require(p,s.id).value.paragraphs[0].text).includes('[1]; see Figure 1'));f.w.save(p,'project',{citationStyle:'superscript'});view=model(f.w,p);assert.ok(view.render(f.w.require(p,s.id).value.paragraphs[0].text).includes('¹;'));f.w.save(p,'project',{journals:['Other Journal']});assert.ok(model(f.w,p).render('{{cite:'+r.value.refId+'}}').includes('[?]'));f.w.save(p,'project',{journals:[]});const target=path.join(f.root,'manuscript.docx');await exportWriting(f.w,p,target,{format:'docx'});const xml=strFromU8(unzipSync(fs.readFileSync(target))['word/document.xml']);assert.ok(xml.includes('An association was observed'));assert.ok(xml.includes('A real source'));assert.ok(!xml.includes('{{cite:'));await assert.rejects(()=>exportWriting(f.w,p,target,{format:'docx',clean:true,authorConfirmed:true}),/阻断/);assert.equal(eligibility({date:'2021',identity:'verified',journal:'Test'},f.w.require(p).value).datePending,true);}finally{f.close();}});

async function dav(){const files=new Map(),dirs=new Set();const server=http.createServer((req,res)=>{const chunks=[];req.on('data',c=>chunks.push(c));req.on('end',()=>{const key=req.url;if(req.method==='MKCOL'){dirs.add(key);res.writeHead(201);res.end();}else if(req.method==='PUT'){files.set(key,Buffer.concat(chunks));res.writeHead(201);res.end();}else if(req.method==='PROPFIND'){const names=[...files.keys(),...dirs].filter(x=>x.startsWith(key)&&!x.slice(key.length).replace(/\/$/,'').includes('/'));res.writeHead(207,{'Content-Type':'application/xml'});res.end('<d:multistatus xmlns:d="DAV:">'+[key,...names].map(x=>'<d:response><d:href>'+x+'</d:href><d:status>HTTP/1.1 200 OK</d:status></d:response>').join('')+'</d:multistatus>');}else if(files.has(key)){res.writeHead(200);res.end(req.method==='HEAD'?undefined:files.get(key));}else{res.writeHead(404);res.end();}});});await new Promise(r=>server.listen(0,'127.0.0.1',r));return {files,url:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(r=>{server.closeAllConnections();server.close(r);})};}

test('multiple project-scoped PDF style samples and their selection survive WebDAV sync',async()=>{

 const remote=await dav(),a=fixture(),b=fixture(),transport=()=>({config:()=>({url:remote.url,remoteFolder:'PaperDesk'}),request:(...args)=>fetch(...args),publish:()=>{},controller:new AbortController()}),sa=new WritingSync(a.w,transport()),sb=new WritingSync(b.w,transport());

 try{const p=a.w.create({title:'Style sync'}).projectId;const assets=['one','two'].map((n,i)=>a.w.addAsset(p,{bytes:Buffer.from('%PDF-'+n),ext:'pdf',name:n+'.pdf',type:'reference',styleSample:true,content:'Results\n'+('Sample style '+i+' sentence. ').repeat(10)}).asset);await sa.sync();await sb.sync();assert.equal(b.w.entities(p,'asset').filter(x=>x.value.source==='paperdesk-style-reference-v1').length,2);assert.ok(assets.every(x=>fs.existsSync(b.w.file(p,x.value.file))));b.w.save(p,assets[0].id,{styleEnabled:false});await sb.sync();await sa.sync();assert.equal(a.w.require(p,assets[0].id).value.styleEnabled,false);assert.equal(a.w.require(p,assets[1].id).value.styleEnabled,true);

 }finally{await remote.close();a.close();b.close();}

});

test('writing sync batches historical checks, falls back on listing failure and restores remotely missing immutable objects',async()=>{

 const remote=await dav(),f=fixture(),requests=[];let refuseLists=false;

 const transport={config:()=>({url:remote.url,remoteFolder:'PaperDesk'}),publish:()=>{},controller:new AbortController(),request:async(url,opts={})=>{const method=opts.method||'GET';requests.push({method,url});if(refuseLists&&method==='PROPFIND'&&/\/(?:objects|commits)\/$/.test(url))return new Response('',{status:405});return fetch(url,opts);}};

 const sync=new WritingSync(f.w,transport);

 try{const p=f.w.create({title:'Many historical edits'}).projectId;const section=f.w.require(p,'section:intro');for(let i=0;i<50;i++)f.w.save(p,section.id,{notes:'revision '+i});const asset=makeAsset(f.w,p);await sync.sync();requests.length=0;const second=await sync.sync();assert.equal(second.uploaded,0);assert.equal(requests.filter(x=>x.method==='HEAD'&&x.url.includes('/commits/')).length,0);assert.equal(requests.filter(x=>x.method==='HEAD'&&x.url.includes('/objects/')).length,0);

  remote.files.delete('/PaperDesk/manuscripts/v1/objects/'+asset.value.file);requests.length=0;await sync.sync();assert.ok(remote.files.has('/PaperDesk/manuscripts/v1/objects/'+asset.value.file));

  refuseLists=true;requests.length=0;await sync.sync();assert.ok(requests.filter(x=>x.method==='HEAD'&&x.url.includes('/commits/')).length>=50);

 }finally{await remote.close();f.close();}

});

test('writing sync skips legacy non-head task streaming revisions so sync stays fast',async()=>{
 const remote=await dav(),f=fixture(),requests=[];
 const transport={config:()=>({url:remote.url,remoteFolder:'PaperDesk'}),publish:()=>{},controller:new AbortController(),request:async(url,opts={})=>{requests.push({method:opts.method||'GET',url});return fetch(url,opts);}};
 const sync=new WritingSync(f.w,transport);
 try{
  const p=f.w.create({title:'Legacy task bloat'}).projectId;
  const sec=f.w.require(p,'section:intro');
  const pid=sec.value.paragraphs[0].id;
  for(let i=0;i<60;i++)f.w.put(p,'task:legacy1','task',{paragraphId:pid,sectionId:sec.id,instruction:'draft',status:'streaming',content:'tick '+i});
  f.w.put(p,'task:legacy1','task',{paragraphId:pid,sectionId:sec.id,instruction:'draft',status:'done',content:'final answer'});
  requests.length=0;
  const res=await sync.sync();
  const putCommits=requests.filter(x=>x.method==='PUT'&&x.url.includes('/commits/')).length;
  // Must upload only the current head of task:legacy1 (plus project/sections), NOT all 60 intermediate ticks!
  assert.ok(putCommits<20,`expected <20 commit PUTs, got ${putCommits}`);
  assert.ok(res.uploaded<20);
 }finally{await remote.close();f.close();}
});

test('writing sync resumes truncated object downloads via HTTP 206 Range and deduplicates across projects',async()=>{
 const remote=await dav(),a=fixture(),b=fixture();
 const transportA={config:()=>({url:remote.url,remoteFolder:'PaperDesk'}),publish:()=>{},controller:new AbortController(),request:(u,o)=>fetch(u,o)};
 const sa=new WritingSync(a.w,transportA);
 let objectGets=0;
 const transportB={
  config:()=>({url:remote.url,remoteFolder:'PaperDesk'}),
  publish:()=>{},
  controller:new AbortController(),
  request:async(u,o={})=>{
   const res=await fetch(u,o);
   if((o.method||'GET')==='GET'&&u.includes('/objects/')&&res.ok){
    objectGets++;
    const full=Buffer.from(await res.arrayBuffer());
    // First GET simulates mid-stream truncation at 40%
    if(objectGets===1){
     const cut=Math.max(1,Math.floor(full.length*0.4));
     return new Response(full.subarray(0,cut),{status:200,headers:{'content-length':String(full.length)}});
    }
    const range=String(o.headers?.Range||'');
    const m=range.match(/^bytes=(\d+)-$/);
    if(m){
     const start=Number(m[1]);
     return new Response(full.subarray(start),{status:206,headers:{'content-range':`bytes ${start}-${full.length-1}/${full.length}`}});
    }
    return new Response(full,{status:200,headers:{'content-length':String(full.length)}});
   }
   return res;
  }
 };
 const sb=new WritingSync(b.w,transportB);
 try{
  const p1=a.w.create({title:'Project One'}).projectId;
  const p2=a.w.create({title:'Project Two'}).projectId;
  const asset1=makeAsset(a.w,p1);
  // Same binary asset in second project
  const bytes=fs.readFileSync(a.w.file(p1,asset1.value.file));
  a.w.addAsset(p2,{bytes,ext:'png',name:'same.png',type:'main'});
  await sa.sync();
  await sb.sync();
  assert.ok(fs.existsSync(b.w.file(p1,asset1.value.file)));
  assert.ok(fs.existsSync(b.w.file(p2,asset1.value.file)));
  // Object was resumed on attempt 2 and deduplicated for p2 (only 2 GETs total for the shared object, not 3+!)
  assert.equal(objectGets,2);
 }finally{await remote.close();a.close();b.close();}
});

test('writing sync auto-detects truncated remote object via PROPFIND size and self-heals overwrite on original device',async()=>{
 const remote=await dav(),a=fixture(),b=fixture();
 const wrapSizePropfind=async(u,o={})=>{
  const res=await fetch(u,o);
  if((o.method||'GET')==='PROPFIND'&&u.includes('/objects/')&&res.ok){
   let xml=await res.text();
   // Inject <d:getcontentlength> for each stored remote object file like Jianguoyun/Nextcloud WebDAV
   for(const [k,buf] of remote.files.entries()){
    if(!k.includes('/objects/'))continue;
    xml=xml.replace(`<d:href>${k}</d:href>`,`<d:href>${k}</d:href><d:propstat><d:prop><d:getcontentlength>${buf.length}</d:getcontentlength></d:prop></d:propstat>`);
   }
   return new Response(xml,{status:207,headers:{'Content-Type':'application/xml'}});
  }
  return res;
 };
 const sa=new WritingSync(a.w,{config:()=>({url:remote.url,remoteFolder:'PaperDesk'}),publish:()=>{},controller:new AbortController(),request:wrapSizePropfind});
 const sb=new WritingSync(b.w,{config:()=>({url:remote.url,remoteFolder:'PaperDesk'}),publish:()=>{},controller:new AbortController(),request:wrapSizePropfind});
 try{
  const p=a.w.create({title:'Corrupted remote test'}).projectId;
  const asset=makeAsset(a.w,p);
  await sa.sync();
  const objKey='/PaperDesk/manuscripts/v1/objects/'+asset.value.file;
  const fullBytes=remote.files.get(objKey);
  // Simulate half-uploaded corrupted file sitting on WebDAV (e.g. 14.68 MB vs 28.72 MB!)
  remote.files.set(objKey,fullBytes.subarray(0,Math.floor(fullBytes.length/2)));
  assert.notEqual(remote.files.get(objKey).length,fullBytes.length);
  // Original device syncs -> must automatically detect wrong remote size and overwrite with valid full file!
  const healed=await sa.sync();
  assert.ok(healed.uploaded>=1,'expected original device to re-upload truncated object');
  assert.deepEqual(remote.files.get(objKey),fullBytes);
  // Second device now syncs cleanly with zero hash errors!
  await sb.sync();
  assert.deepEqual(fs.readFileSync(b.w.file(p,asset.value.file)),fullBytes);
 }finally{await remote.close();a.close();b.close();}
});

test('no-ETag WebDAV synchronizes originals, independent chapters and recoverable same-paragraph conflicts without mixing projects',async()=>{const remote=await dav(),a=fixture(),b=fixture();const transport=()=>({config:()=>({url:remote.url,remoteFolder:'PaperDesk'}),request:(...args)=>fetch(...args),publish:()=>{},controller:new AbortController()});const sa=new WritingSync(a.w,transport()),sb=new WritingSync(b.w,transport());try{const p=a.w.create({title:'A manuscript'}).projectId,second=a.w.create({title:'B manuscript'}).projectId,asset=makeAsset(a.w,p);await sa.sync();await sb.sync();assert.equal(b.w.require(p).value.title,'A manuscript');assert.ok(fs.existsSync(b.w.file(p,asset.value.file)));const intro=a.w.require(p,'section:intro'),methods=b.w.require(p,'section:methods');a.w.save(p,intro.id,{paragraphs:[{id:intro.value.paragraphs[0].id,text:'Device A introduction'}]});b.w.save(p,methods.id,{paragraphs:[{id:methods.value.paragraphs[0].id,text:'Device B methods'}]});await sa.sync();await sb.sync();await sa.sync();assert.equal(a.w.require(p,methods.id).value.paragraphs[0].text,'Device B methods');assert.equal(b.w.require(p,intro.id).value.paragraphs[0].text,'Device A introduction');a.w.save(p,intro.id,{notes:'A concurrent thought'});b.w.save(p,intro.id,{notes:'B concurrent thought'});await sa.sync();const result=await sb.sync();assert.ok(result.conflicts>=1);assert.equal(b.w.require(p,intro.id).heads.length,2);assert.equal(b.w.require(p,intro.id).value.notes,'B concurrent thought');assert.throws(()=>b.w.save(p,intro.id,{notes:'overwrite'}),/同步冲突/);const remoteHead=b.w.require(p,intro.id).heads.find(h=>b.w.record(h).value.notes==='A concurrent thought');b.w.restore(p,intro.id,remoteHead);await sb.sync();await sa.sync();assert.equal(a.w.require(p,intro.id).heads.length,1);assert.equal(a.w.require(p,intro.id).value.notes,'A concurrent thought');assert.equal(a.w.require(second).value.title,'B manuscript');const files=[...remote.files.keys()];assert.ok(files.every(k=>k.includes('/manuscripts/v1/')));assert.ok(files.some(k=>k.endsWith('/objects/'+asset.value.file)));}finally{await remote.close();a.close();b.close();}});



test('closing persists the latest unfinished answer and local editor drafts gate synchronization without being destroyed',async()=>{

 const f=fixture();let started;const ready=new Promise(r=>started=r);const ai={config:()=>({model:'synthetic'}),request:async(p,i,signal,delta)=>{delta('unfinished preserved output');started();await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('stopped')),{once:true}));}};

 const tasks=new WritingTasks({writing:f.w,ai});

 try{const p=f.w.create({title:'Interrupted manuscript'}).projectId,s=f.w.require(p,'section:intro');const work=tasks.run(p,{sectionId:s.id,paragraphId:s.value.paragraphs[0].id,action:'ask',instruction:'Explain the evidence boundary'});const rejected=assert.rejects(()=>work,/stopped/);await ready;tasks.close();const t=f.w.entities(p,'task')[0];assert.equal(t.value.content,'unfinished preserved output');assert.equal(t.value.status,'interrupted');await rejected;

  const {WritingService}=require('../electron/writing-service.cjs');const service=new WritingService({root:f.root,store:f.store,ai});const handlers=service.handlers();handlers.writingDraft(p,s.id,{editor:{revision:s.revision,patch:{notes:'local input not yet sent'}}});assert.equal(service.busy,true);handlers.writingDraft(p,s.id,{suspend:true});assert.equal(service.busy,false);assert.equal(handlers.writingGet(p).drafts[s.id].editor.patch.notes,'local input not yet sent');service.close();

 }finally{tasks.close();f.close();}

});



test('direct drafting writes only an unchanged empty paragraph and maps the selected main figure to its linked supplements',async()=>{

 const f=fixture();let release,start,call=0,lastPrompt,mainId;const ready=new Promise(r=>start=r);

 const ai={config:()=>({model:'fixture'}),request:async(prompt,images)=>{lastPrompt=prompt;assert.equal(images.length,2);if(++call===2){start();await new Promise(r=>release=r);}return JSON.stringify({paragraph:'Main observation and supporting supplementary evidence ({{fig:'+mainId+'|A}}).',outline:'',reason:'合成测试',gaps:[],claims:[]});}};

 const tasks=new WritingTasks({writing:f.w,ai});

 try{const p=f.w.create({title:'Main and supplement'}).projectId,main=makeAsset(f.w,p),other=makeAsset(f.w,p,'main',Buffer.from('another figure')),supp=makeAsset(f.w,p,'supp',Buffer.from('linked supplement'),[main.value.assetId]);makeAsset(f.w,p,'supp',Buffer.from('unrelated supplement'),[other.value.assetId]);mainId=main.value.assetId;const id='result:'+main.value.assetId,s=f.w.require(p,id),pid=s.value.paragraphs[0].id;

  const result=await tasks.run(p,{sectionId:id,paragraphId:pid,direct:true});assert.ok(result.value.adoptedAt);assert.equal(tasks.adopt(p,result.id).revision,f.w.require(p,id).revision);assert.equal(f.w.require(p,id).value.paragraphs[0].text,result.value.proposal.paragraph);assert.ok(lastPrompt.includes('"label":"Figure 1"'));assert.ok(lastPrompt.includes('"label":"Figure S1"'));assert.ok(!lastPrompt.includes('unrelated supplement'));assert.ok(lastPrompt.includes('specific supporting relationship'));

  await assert.rejects(()=>tasks.run(p,{sectionId:id,paragraphId:pid,direct:true}),/空白段落/);f.w.save(p,id,{paragraphs:[{id:pid,text:''}]});const pending=tasks.run(p,{sectionId:id,paragraphId:pid,direct:true});await ready;f.w.save(p,id,{paragraphs:[{id:pid,text:'Author edited during generation'}]});release();const later=await pending;assert.ok(later.value.autoApplyReason);assert.equal(f.w.require(p,id).value.paragraphs[0].text,'Author edited during generation');assert.equal(later.value.proposal.paragraph,'Main observation and supporting supplementary evidence ({{fig:'+mainId+'|A}}).');assert.ok(supp.value.links.includes(main.value.assetId));

 }finally{tasks.close();f.close();}

});



test('review metadata changes do not invalidate a suggestion; changed text can keep both versions',async()=>{

 const f=fixture(),ai={config:()=>({model:'fixture'}),request:async()=>JSON.stringify({paragraph:'Suggested result.',outline:'',reason:'test',gaps:[],claims:[]})},tasks=new WritingTasks({writing:f.w,ai});

 try{const p=f.w.create({title:'Review'}).projectId,s=f.w.require(p,'section:intro'),pid=s.value.paragraphs[0].id,t=await tasks.run(p,{sectionId:s.id,paragraphId:pid});f.w.put(p,s.id,'section',{...f.w.require(p,s.id).value,sourceSignature:'review only'});tasks.adopt(p,t.id);assert.equal(f.w.require(p,s.id).value.paragraphs[0].text,'Suggested result.');

 const t2=await tasks.run(p,{sectionId:s.id,paragraphId:pid});f.w.save(p,s.id,{paragraphs:[{id:pid,text:'Author revision'}]});assert.throws(()=>tasks.adopt(p,t2.id),/已变化/);tasks.adopt(p,t2.id,{insert:true});assert.deepEqual(f.w.require(p,s.id).value.paragraphs.map(x=>x.text),['Author revision','Suggested result.']);

 }finally{tasks.close();f.close();}

});

test('writing saves the destination and section atomically and undo preserves newer edits',async()=>{
 const f=fixture(),ai={config:()=>({model:'fixture'}),request:async()=>JSON.stringify({
   paragraph:'Revised text.',outline:'',reason:'test',gaps:[],claims:[]
 })},tasks=new WritingTasks({writing:f.w,ai});
 try{
   const project=f.w.create({title:'Adoption destinations'}).projectId;
   const id='section:methods',blank=f.w.require(project,id),first={...blank.value.paragraphs[0],text:'Original text.'};
   const initial=f.w.save(project,id,{paragraphs:[first]});
   const task=await tasks.run(project,{sectionId:id,paragraphId:first.id,action:'polish'});
   const state=tasks.adoptionState(project,task.id);
   assert.equal(state.targetNumber,1);
   assert.equal(state.replaceReason,'');
   assert.equal(state.insertReason,'');
   f.store.native.exec("CREATE TRIGGER abort_receipt BEFORE UPDATE ON writing_entities WHEN NEW.kind='task' BEGIN SELECT RAISE(ABORT,'receipt failure'); END");
   assert.throws(()=>tasks.adopt(project,task.id,{insert:true}),/receipt failure/);
   assert.equal(f.w.require(project,id).revision,initial.revision);
   assert.equal(tasks.adoptionState(project,task.id).receipt,null);
   f.store.native.exec('DROP TRIGGER abort_receipt');

   const inserted=tasks.adopt(project,task.id,{insert:true});
   assert.equal(inserted.value.paragraphs[0].text,'Original text.');
   const second=inserted.value.paragraphs[1];
   assert.deepEqual(tasks.adoptionState(project,task.id).receipt,
     {mode:'insert',destinations:[{id:second.id,number:2}],canUndo:true});
   tasks.undoAdoption(project,task.id);
   assert.deepEqual(f.w.require(project,id).value.paragraphs,[first]);
   assert.equal(tasks.adoptionState(project,task.id).receipt,null);

   tasks.adopt(project,task.id);
   assert.equal(tasks.adoptionState(project,task.id).receipt.destinations[0].id,first.id);
   f.w.save(project,id,{paragraphs:[{...first,text:'New author edit.'}]});
   assert.throws(()=>tasks.undoAdoption(project,task.id),/已有新编辑/);
   assert.equal(f.w.require(project,id).value.paragraphs[0].text,'New author edit.');
 }finally{tasks.close();f.close();}
});



test('manuscript trash is reversible, isolates projects and retains figures, history and archived state',()=>{

 const f=fixture();try{const a=f.w.create({title:'A'}).projectId,b=f.w.create({title:'B'}).projectId,asset=makeAsset(f.w,a);const s=f.w.require(a,'section:intro');f.w.save(a,s.id,{paragraphs:[{id:s.value.paragraphs[0].id,text:'Preserved manuscript'}]});f.w.save(a,'project',{archived:true});f.w.save(a,'project',{deleted:true});assert.deepEqual(f.w.list().map(x=>x.projectId),[b]);assert.deepEqual(f.w.list({archived:true}),[]);assert.deepEqual(f.w.list({trash:true}).map(x=>x.projectId),[a]);assert.equal(f.w.require(a,s.id).value.paragraphs[0].text,'Preserved manuscript');assert.ok(fs.existsSync(f.w.file(a,asset.value.file)));assert.throws(()=>f.w.save(a,'project',{deleted:'yes'}),/状态无效/);f.w.save(a,'project',{deleted:false});assert.deepEqual(f.w.list({archived:true}).map(x=>x.projectId),[a]);assert.equal(f.w.require(a,s.id).value.paragraphs[0].text,'Preserved manuscript');assert.ok(f.w.history(a,'project').length>=4);

 }finally{f.close();}

});

test('WebDAV propagates deletion and recovery without discarding edits from another device',async()=>{

 const remote=await dav(),a=fixture(),b=fixture();const transport=()=>({config:()=>({url:remote.url,remoteFolder:'PaperDesk'}),request:(...args)=>fetch(...args),publish:()=>{},controller:new AbortController()});const sa=new WritingSync(a.w,transport()),sb=new WritingSync(b.w,transport());

 try{const p=a.w.create({title:'Sync trash'}).projectId,s=a.w.require(p,'section:intro');makeAsset(a.w,p);await sa.sync();await sb.sync();a.w.save(p,'project',{deleted:true});await sa.sync();await sb.sync();assert.equal(b.w.list().length,0);assert.equal(b.w.list({trash:true}).length,1);b.w.save(p,s.id,{paragraphs:[{id:s.value.paragraphs[0].id,text:'Other device edit'}]});await sb.sync();b.w.save(p,'project',{deleted:false});await sb.sync();await sa.sync();assert.equal(a.w.list().length,1);assert.equal(a.w.require(p,s.id).value.paragraphs[0].text,'Other device edit');assert.equal(a.w.entities(p,'asset').length,1);

 }finally{await remote.close();a.close();b.close();}

});

test('deleting a manuscript waits for its active AI task and preserves the partial answer',async()=>{

 const f=fixture();let started;const ready=new Promise(r=>started=r),ai={config:()=>({model:'fixture'}),request:async(p,i,signal,onDelta)=>{onDelta('partial result');started();await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));}};

 const {WritingService}=require('../electron/writing-service.cjs'),service=new WritingService({root:f.root,store:f.store,ai});

 try{const p=service.w.create({title:'Active task'}).projectId,s=service.w.require(p,'section:intro'),handlers=service.handlers();const pending=service.tasks.run(p,{sectionId:s.id,paragraphId:s.value.paragraphs[0].id,action:'ask'}),rejected=assert.rejects(()=>pending,/cancelled/);await ready;assert.throws(()=>handlers.writingSave(p,'project',{deleted:true}),/等待/);service.tasks.cancel(p);await rejected;handlers.writingSave(p,'project',{deleted:true});assert.equal(service.w.list({trash:true}).length,1);assert.equal(service.w.entities(p,'task')[0].value.content,'partial result');handlers.writingSave(p,'project',{deleted:false});assert.equal(service.w.list().length,1);

 }finally{service.close();f.close();}

});

test('saving a supplementary association returns a working preview URL',()=>{

 const f=fixture(),{WritingService}=require('../electron/writing-service.cjs'),service=new WritingService({root:f.root,store:f.store,ai:{}});

 try{const p=service.w.create({title:'preview'}).projectId,m=makeAsset(service.w,p),s=makeAsset(service.w,p,'supp',Buffer.from('supplement'));const result=service.handlers().writingSave(p,s.id,{links:[m.value.assetId]});assert.ok(result.value.url.startsWith('paperdesk://manuscripts/'));assert.equal(result.value.preview,s.value.preview);assert.deepEqual(result.value.links,[m.value.assetId]);assert.equal(service.w.require(p,s.id).value.url,undefined);}

 finally{service.close();f.close();}

});

test('permanent local deletion removes project records and files, but preserves other projects',()=>{

 const f=fixture(),{WritingService}=require('../electron/writing-service.cjs'),service=new WritingService({root:f.root,store:f.store,ai:{}});

 try{const p=service.w.create({title:'Purge me'}).projectId,other=service.w.create({title:'Keep'}).projectId,a=makeAsset(service.w,p),s=service.w.require(p,'section:intro'),h=service.handlers();h.writingDraft(p,s.id,{instruction:'private draft'});assert.throws(()=>h.writingPurge(p),/回收站/);h.writingSave(p,'project',{deleted:true});h.writingPurge(p);assert.equal(service.w.entity(p,'project'),null);assert.equal(service.w.entities(p).length,0);assert.equal(service.w.store.query('SELECT * FROM writing_revisions WHERE project=?',[p]).length,0);assert.equal(service.w.search('Purge me').length,0);assert.equal(fs.existsSync(path.dirname(service.w.file(p,a.value.file))),false);assert.equal(fs.existsSync(path.join(f.root,'drafts','writing',p)),false);assert.equal(service.w.isPurged(p),true);assert.equal(service.w.require(other).value.title,'Keep');assert.doesNotThrow(()=>h.writingPurge(p));}

 finally{service.close();f.close();}

});

test('local purge remains suppressed on WebDAV resync, while remote and other devices retain their copies',async()=>{

 const remote=await dav(),a=fixture(),b=fixture(),transport=()=>({config:()=>({url:remote.url,remoteFolder:'PaperDesk'}),request:(...args)=>fetch(...args),publish:()=>{},controller:new AbortController()}),sa=new WritingSync(a.w,transport()),sb=new WritingSync(b.w,transport());

 try{const p=a.w.create({title:'Sync purge fixture'}).projectId,asset=makeAsset(a.w,p);await sa.sync();await sb.sync();assert.equal(b.w.require(p).value.title,'Sync purge fixture');a.w.save(p,'project',{deleted:true});a.w.purge(p);await sa.sync();assert.equal(a.w.entity(p,'project'),null);assert.equal(a.w.entities(p).length,0);assert.equal(fs.existsSync(a.w.file(p,asset.value.file)),false);await sb.sync();assert.equal(b.w.require(p).value.title,'Sync purge fixture');assert.ok([...remote.files.keys()].some(k=>k.includes('/objects/')));await sa.sync();assert.equal(a.w.entity(p,'project'),null);}

 finally{await remote.close();a.close();b.close();}

});

test('permanent deletion refuses a project directory redirected outside the expected data directory',t=>{

 const f=fixture(),p=f.w.create({title:'Junction'}).projectId,parent=path.join(f.root,'manuscripts'),external=path.join(f.root,'outside'),link=path.join(parent,p);fs.mkdirSync(parent,{recursive:true});fs.mkdirSync(external);fs.writeFileSync(path.join(external,'keep'),'safe');

 try{try{fs.symlinkSync(external,link,process.platform==='win32'?'junction':'dir');}catch(e){if(['EPERM','EACCES'].includes(e.code)){t.skip('Directory links unavailable');return;}throw e;}f.w.save(p,'project',{deleted:true});assert.throws(()=>f.w.purge(p),/之外/);assert.equal(fs.readFileSync(path.join(external,'keep'),'utf8'),'safe');assert.ok(f.w.require(p).value.deleted);}

 finally{if(fs.existsSync(link))fs.rmSync(link,{force:true});f.close();}

});





test('Methods integrates accepted Results, figure images and style examples, tracks dependencies and presents missing evidence safely',async()=>{

 const f=fixture();let request='',images=[],instructions='',empty=false;const ai={config:()=>({model:'fixture'}),request:async(prompt,imgs,_signal,_delta,opts)=>{request=prompt;images=imgs;instructions=opts.instructions;return JSON.stringify({paragraph:empty?'':'We analyzed the author-provided sequencing dataset using Harmony.',outline:'',reason:'依据已有结果整理',gaps:['具体软件版本待补充'],claims:[]});}},tasks=new WritingTasks({writing:f.w,ai});

 try{const p=f.w.create({title:'Methods integration'}).projectId;let first;for(let i=0;i<9;i++){const a=makeAsset(f.w,p,'main',Buffer.from('figure '+i));if(!i)first=a;}const result=f.w.require(p,'result:'+first.value.assetId);f.w.save(p,result.id,{paragraphs:[{id:result.value.paragraphs[0].id,text:'Author-reported sequencing data were processed using Harmony.'}]});const section=f.w.require(p,'section:methods'),pid=section.value.paragraphs[0].id,signature=f.w.sourceSignature(p,section.id);const t=await tasks.run(p,{sectionId:section.id,paragraphId:pid,direct:true});assert.equal(images.length,8);assert.equal(t.value.contextUsed.omittedImages,1);assert.equal(t.value.contextUsed.results,1);assert.ok(request.includes('Author-reported sequencing data'));assert.ok(request.includes('omittedImages'));assert.ok(request.includes('Draft a connected, organized methods narrative'));assert.ok(instructions.includes('Never invent methods or borrow research facts from style examples'));assert.ok(t.value.adoptedAt);f.w.save(p,result.id,{paragraphs:[{id:result.value.paragraphs[0].id,text:'Changed actual procedure.'}]});assert.notEqual(signature,f.w.sourceSignature(p,section.id));

 f.w.save(p,section.id,{paragraphs:[{id:pid,text:''}]});empty=true;const missing=await tasks.run(p,{sectionId:section.id,paragraphId:pid,direct:true});assert.equal(missing.value.status,'error');assert.equal(missing.value.needsInput,true);assert.equal(missing.value.proposal.gaps[0],'具体软件版本待补充');assert.equal(f.w.require(p,section.id).value.paragraphs[0].text,'');assert.throws(()=>tasks.adopt(p,missing.id),/完整建议/);

 }finally{tasks.close();f.close();}

});


test('Methods retries an empty answer using explicit Results and writes a provisional multi-section draft without protocol invention',async()=>{
 const f=fixture();let calls=0;const ai={config:()=>({model:'fixture'}),request:async(prompt,_images,_signal,_delta,opts)=>{calls++;assert.match(prompt,/cross-check it with source materials/);assert.match(opts.instructions,/Put every missing detail in gaps only/);if(calls===1)return JSON.stringify({paragraph:'',outline:'',reason:'参数未完整',gaps:['缺少操作条件'],claims:[]});assert.match(prompt,/Your prior answer returned no Methods text/);return JSON.stringify({paragraph:'Endothelial tube formation\n\nHUVEC tube formation was assessed under the stated SREBP1 and bevacizumab conditions. [TO CONFIRM: plating conditions and quantification method]\n\nCell migration\n\nScratch assays were performed in HUVECs under the reported SREBP1 conditions. [TO CONFIRM: imaging schedule]',outline:'',reason:'按已有结果组织，缺失条件留待补充',gaps:['补充铺板和成像条件'],claims:[]});}},tasks=new WritingTasks({writing:f.w,ai});
 try{const p=f.w.create({title:'Actual author Results'}).projectId,a=makeAsset(f.w,p),result=f.w.require(p,'result:'+a.value.assetId);f.w.save(p,result.id,{paragraphs:[{id:result.value.paragraphs[0].id,text:'HUVEC tube-formation images were obtained for oeSREBP1, shSREBP1 and bevacizumab conditions. Scratch images showed wound closure.'}]});const section=f.w.require(p,'section:methods'),pid=section.value.paragraphs[0].id;const t=await tasks.run(p,{sectionId:section.id,paragraphId:pid,direct:true});assert.equal(calls,2);assert.equal(t.value.previousAttempts.length,1);assert.ok(t.value.previousAttempts[0].content.includes('参数未完整'));assert.ok(t.value.adoptedAt);assert.match(f.w.require(p,section.id).value.paragraphs.map(x=>x.text).join('\n'),/HUVEC/);assert.doesNotMatch(t.value.proposal.paragraph,/TO CONFIRM/);assert.ok(t.value.proposal.gaps.includes('imaging schedule'));assert.ok(t.value.proposal.gaps.includes('plating conditions and quantification method'));assert.equal(tasks.context(p,section.id,pid).conversation.some(x=>x.partial&&x.partial.includes('参数未完整')),false);
 }finally{tasks.close();f.close();}
});


test('Introduction and Discussion search PubMed, keep exact-source citations provisional, and draft connected chapters',async()=>{
 const {provisional,usable}=await import('../electron/writing-policy.mjs');
 const f=fixture(),quote='Published evidence supports the specific biological association.',now='2025-04-21';let searched=0,verified=0,calls=0;const statuses=[];
 const refs={search:async(_p,q,source)=>{assert.equal(source,'pubmed');assert.ok(q.length<120);searched++;return [{pmid:'12345678',doi:'10.1000/example',title:'Study title',journal:'Nature',date:now,abstract:quote,filter:{recent:true,journalAllowed:true},warnings:[]},{pmid:'87654321',doi:'10.1000/fake',title:'Bad quote',journal:'Nature',date:now,abstract:'Different source evidence.',filter:{recent:true,journalAllowed:true},warnings:[]}]},verify:async(p,{pmid})=>{verified++;assert.equal(pmid,'12345678');const refId=require('node:crypto').randomUUID();return f.w.put(p,'reference:'+refId,'reference',{refId,doi:'10.1000/example',title:'Study title',authors:['Researcher'],issn:[],warnings:[],journal:'Nature',date:now,abstract:quote,source:'PubMed',identity:'verified',claim:'',quote:'',scope:'abstract',locator:'Abstract',confirmed:false,deleted:false});},addEvidence:(p,id)=>{const e=f.w.require(p,id),refId=require('node:crypto').randomUUID();return f.w.put(p,'reference:'+refId,'reference',{...e.value,refId,claim:'',quote:'',confirmed:false});}};
 const ai={config:()=>({model:'fixture'}),request:async(prompt,_images,_signal,_delta,opts)=>{calls++;if(opts.instructions.startsWith('Generate')){
   assert.match(JSON.parse(prompt).results,/Observed tumor-endothelial changes/);
   return JSON.stringify({points:[
     {paragraph:1,kind:'literature',point:'The association with vascular invasion.',anchor:'The manuscript compares tumor-endothelial states.',queries:['hepatocellular carcinoma microvascular invasion']},
     {paragraph:2,kind:'literature',point:'Evidence for a specific mechanism.',anchor:'Relevant to the proposed explanation.',queries:['liver cancer vascular niche']},
     {paragraph:4,kind:'study',point:'We characterize the observed changes.',anchor:'The accepted Results document changes.',queries:[]}
   ]});
 }if(opts.instructions.startsWith('Select'))return JSON.stringify({selections:[
   {pointId:'P1',sourceId:'PMID:12345678',claim:'The biological association was reported.',quote},
   {pointId:'P2',sourceId:'PMID:87654321',claim:'unjustified',quote:'a fabricated quotation that is absent'}
 ]});return JSON.stringify({paragraph:'Clinical context ({{cite:R1}}).\n\nPrior evidence ({{cite:R1}}).\n\nBiological context ({{cite:R1}}).\n\nResearch gap.\n\nStudy objective.',outline:'',reason:'组织章节论证',gaps:[],claims:[]});}};
 const tasks=new WritingTasks({writing:f.w,refs,ai,onEvent:e=>statuses.push(e.status)});try{const p=f.w.create({title:'Literature study'}).projectId,asset=makeAsset(f.w,p),result=f.w.require(p,'result:'+asset.value.assetId);f.w.save(p,result.id,{paragraphs:[{id:result.value.paragraphs[0].id,text:'Observed tumor-endothelial changes.'}]});for(const name of ['intro','discussion']){const section=f.w.require(p,'section:'+name),t=await tasks.run(p,{sectionId:section.id,paragraphId:section.value.paragraphs[0].id,direct:true});assert.equal(t.value.status,'done');assert.equal(t.value.adoptedAt,undefined);assert.equal(t.value.citationCoverage.distinct,1);assert.equal(t.value.citationCoverage.minimum,name==='intro'?10:15);assert.ok(t.value.proposal.qualityWarnings.some(x=>x.includes('低于最低目标')));assert.throws(()=>tasks.adopt(p,t.id),/未达到最低要求/);assert.equal(f.w.require(p,section.id).value.paragraphs.length,1);f.w.save(p,section.id,{paragraphs:[{id:section.value.paragraphs[0].id,text:t.value.proposal.paragraph}]});assert.ok(t.value.literature.available);assert.ok(t.value.literature.provisional);assert.equal(t.value.literature.points[0].references.length,1);assert.equal(t.value.literature.points[1].references.length,0);assert.equal(t.value.literature.points[2].kind,'study');assert.ok(t.value.proposal.gaps.some(gap=>gap.includes('Evidence for a specific mechanism')));}
 const references=f.w.entities(p,'reference');assert.ok(references.length);const project=f.w.require(p).value,selectedRef=references.find(e=>provisional(e.value,project)),r=selectedRef.value;assert.equal(provisional(r,project),true);assert.equal(usable(r,project),false);assert.equal(verified,2);assert.equal(searched,4);const draft=model(f.w,p);assert.ok(draft.render(f.w.require(p,'section:intro').value.paragraphs[0].text).includes('[1]'));assert.ok(audit(f.w,p).issues.some(i=>i.message.includes('引文')));f.w.save(p,selectedRef.id,{confirmed:true});assert.ok(usable(f.w.require(p,selectedRef.id).value,project));assert.ok(model(f.w,p).render(f.w.require(p,'section:intro').value.paragraphs[0].text).includes('[1]'));assert.ok(calls>=6);
 }finally{tasks.close();f.close();}
});

test('whole-chapter drafting continues after an invalid search plan and preserves concurrent edits',async()=>{
 const f=fixture();
 const p=f.w.create({title:'Tumor and vascular states'}).projectId;
 const section=f.w.require(p,'section:intro');
 const [first]=section.value.paragraphs;
 const second={id:require('node:crypto').randomUUID(),text:'Original second paragraph.'};
 f.w.save(p,section.id,{paragraphs:[{...first,text:'Original first paragraph.'},second]});
 let plans=0,drafts=0;
 const ai={config:()=>({model:'fixture'}),request:async(prompt,_images,_signal,_delta,opts)=>{
   if(opts.instructions.startsWith('Generate')){plans++;return '{"points":[';}
   if(opts.instructions.startsWith('Check every citation'))return '{"checked":[],"issues":[]}';
   drafts++;
   assert.match(prompt,/Rewrite the full chapter/);
   assert.match(prompt,/Original second paragraph/);
   return JSON.stringify({paragraph:'Clinical context.\n\nBiology.\n\nOpen question.\n\nStudy aim.',reason:'整章草稿',gaps:[]});
 }};
 const refs={search:async()=>assert.fail('An invalid plan must not send arbitrary search queries')};
 const tasks=new WritingTasks({writing:f.w,refs,ai});
 try{
   const task=await tasks.run(p,{sectionId:section.id,paragraphId:first.id,wholeChapter:true,action:'revise'});
   assert.equal(plans,2);
   assert.equal(drafts,2);
   assert.equal(task.value.status,'done');
   assert.match(task.value.literature.warnings[0],/已继续/);
   assert.match(task.value.proposal.paragraph,/Study aim/);
   assert.equal(task.value.citationCoverage.distinct,0);
   assert.throws(()=>tasks.adopt(p,task.id),/未达到最低要求/);
   f.w.save(p,section.id,{paragraphs:[{...first,text:'Original first paragraph.'},{...second,text:'New second paragraph.'}]});
   assert.throws(()=>tasks.adopt(p,task.id),/章节正文已变化/);
 }finally{tasks.close();f.close();}
});

test('whole-chapter generation rewrites citation clusters and checks exact cited passages before adoption',async()=>{
 const f=fixture(),p=f.w.create({title:'Tumor vascular study'}).projectId;
 const section=f.w.require(p,'section:intro'),target=section.value.paragraphs[0];
 const quote='The study directly tested endothelial migration and measured a change.';
 for(let n=1;n<=10;n++){
   const refId=require('node:crypto').randomUUID();
   f.w.put(p,'reference:'+refId,'reference',{refId,doi:'10.1000/study'+n,title:'Study '+n,authors:['Researcher'],
     issn:[],warnings:[],journal:'Nature',date:'2025-04-21',abstract:quote,identity:'verified',
     claim:'Measured endothelial migration.',quote,scope:'abstract',locator:'Abstract',confirmed:true,deleted:false});
 }
 let drafts=0,audits=0;
 const ai={config:()=>({model:'fixture'}),request:async(prompt,_images,_signal,_delta,opts)=>{
   if(opts.instructions.startsWith('Generate'))return 'Here is the plan.\n'+JSON.stringify({points:[
     {paragraph:1,kind:'literature',point:'Endothelial migration',anchor:'The study question',queries:['vascular endothelial migration']}
   ]});
   if(opts.instructions.startsWith('Select')){
     return JSON.stringify({selections:JSON.parse(prompt).existing.slice(0,3).map(ref=>({
       pointId:'P1',sourceId:ref.sourceId,claim:'Measured endothelial migration.',quote
     }))});
   }
   if(opts.instructions.startsWith('Check every citation')){
     audits++;
     const input=JSON.parse(prompt);
     assert.equal(input.occurrences.length,10);
     assert.ok(input.occurrences.every(x=>x.excerpt===quote));
     return JSON.stringify({checked:input.occurrences.map(x=>x.label),issues:audits===1?
       [{citation:'C1',reason:'第一处引文需要更准确地放在对应论点后'}]:[]});
   }
   drafts++;
   const clauses=Array.from({length:10},(_,i)=>'Finding '+(i+1)+' {{cite:R'+(i+1)+'}}.');
   const paragraph=[clauses.slice(0,3).join(' '),clauses.slice(3,6).join(' '),
     clauses.slice(6).join(' '),'Open question.','Study aim.'].join('\n\n');
   if(drafts===2){assert.match(prompt,/连排引文/);assert.match(prompt,/第一处引文/);assert.match(prompt,/priorDraft/);}
   return JSON.stringify({paragraph:drafts===1?paragraph.replace('Finding 1 {{cite:R1}}. Finding 2 {{cite:R2}}.','Findings {{cite:R1}}, {{cite:R2}}.'):paragraph,reason:'Draft',gaps:[]})+(drafts===1?'\nExtra text following the JSON.':'');
 }};
 const refs={search:async()=>[]};
 const tasks=new WritingTasks({writing:f.w,refs,ai});
 try{
   const task=await tasks.run(p,{sectionId:section.id,paragraphId:target.id,wholeChapter:true});
   assert.equal(drafts,2);
   assert.equal(audits,2);
   assert.equal(task.value.citationAudit.checked,true);
   assert.equal(task.value.citationCoverage.distinct,10);
   const existing=f.w.entities(p,'reference')[0];
   const extra=require('node:crypto').randomUUID();
   f.w.put(p,'reference:'+extra,'reference',{...existing.value,refId:extra,doi:'10.1000/unrelated'});
   const adopted=tasks.adopt(p,task.id);
   assert.equal(adopted.value.paragraphs.length,5);
   assert.equal(adopted.value.paragraphs[0].id,target.id);
 }finally{tasks.close();f.close();}
});

test('PubMed uses the indexed Advanced Science name and preserves exact journal eligibility',async()=>{
 const {eligibility}=await import('../electron/writing-policy.mjs');
 const f=fixture(),p=f.w.create({title:'Journal matching'}).projectId;
 const record={journal:'Advanced science (Weinheim, Baden-Wurttemberg, Germany)',issn:['2198-3844'],
   date:'2025-04-21',identity:'verified',warnings:[]};
 const project=f.w.require(p).value;
 assert.equal(eligibility(record,project).eligible,true);
 assert.equal(eligibility({...record,journal:'Advanced Science Letters',issn:[]},project).eligible,false);
 let term='';
 const refs=new WritingReferences(f.w,async url=>{
   term=new URL(url).searchParams.get('term');
   return new Response(JSON.stringify({esearchresult:{idlist:[]}}));
 });
 try{
   await refs.search(p,'hepatocellular carcinoma AND lipogenesis','pubmed');
   assert.match(term,/"Adv Sci \(Weinh\)"\[Journal\]/);
   assert.doesNotMatch(term,/"Advanced Science"\[Journal\]/);
 }finally{f.close();}
});

test('complete Introductions retry once when too short or too long and count prose without citation tokens',async()=>{
 const {manuscriptWordCount}=require('../electron/writing-policy.mjs');
 assert.equal(manuscriptWordCount('HCC-associated signaling at 1.5 h {{cite:abc}} ({{fig:asset|A-C}}).'),5);
 const f=fixture(),requests=[];
 const prose=count=>Array.from({length:4},()=>Array(count/4).fill('evidence').join(' ')+'.').join('\n\n');
 let responses;
 const tasks=new WritingTasks({writing:f.w,ai:{config:()=>({model:'fixture'}),request:async(prompt)=>{
   if(prompt.startsWith('{'))return JSON.stringify({checked:[],issues:[]});
   requests.push(prompt);
   return JSON.stringify({paragraph:responses.shift(),reason:'test',gaps:[],claims:[]});
 }}});
 try{
   const project=f.w.create({title:'Introduction length'}).projectId;
   const section=f.w.require(project,'section:intro');
   const run=()=>tasks.run(project,{sectionId:section.id,paragraphId:section.value.paragraphs[0].id,wholeChapter:true});
   responses=[prose(320),prose(448)];
   const within=await run();
   assert.match(requests[0],/400–500 English prose words/);
   assert.match(requests[1],/320 个英文词/);
   assert.equal(manuscriptWordCount(within.value.proposal.paragraph),448);
   assert.deepEqual(within.value.proposal.qualityWarnings,[]);
   responses=[prose(560),prose(520)];
   const long=await run();
   assert.equal(requests.length,4);
   assert.match(requests[3],/560 个英文词/);
   assert.ok(long.value.proposal.qualityWarnings.some(w=>w.includes('520 个英文词')));
   tasks.adopt(project,long.id);
   assert.equal(f.w.require(project,section.id).value.paragraphs.length,4);
 }finally{tasks.close();f.close();}
});

test('a blocked chapter can surface a valid earlier draft or repair its citations in place',async()=>{
 const f=fixture(),requests=[];
 const {randomUUID}=require('node:crypto');
 const text=Array.from({length:4},()=>Array(105).fill('evidence').join(' ')+'.').join('\n\n');
 const tasks=new WritingTasks({writing:f.w,ai:{config:()=>({model:'fixture'}),request:async(prompt,images,signal,delta,{instructions})=>{
   requests.push(prompt);
   if(instructions.startsWith('Check every citation')){
     assert.match(JSON.parse(prompt).studyEvidence,/recorded assay/);
     assert.match(instructions,/authors’ own aims, design and findings/);
     return JSON.stringify({checked:[],issues:[]});
   }
   assert.match(prompt,/Repair the citation issues/);
   assert.match(prompt,/Narrow the opening claim/);
   return JSON.stringify({paragraph:text,reason:'test',gaps:[],claims:[]});
 }}});
 try{
   const project=f.w.create({title:'Chapter alternatives'}).projectId;
   const methods=f.w.require(project,'section:methods');
   f.w.save(project,methods.id,{paragraphs:[{...methods.value.paragraphs[0],text:'The authors used a recorded assay.'}]});
   const section=f.w.require(project,'section:intro'),target=section.value.paragraphs[0];
   const draft={sectionId:section.id,paragraphId:target.id,action:'draft',wholeChapter:true,status:'done',
     instruction:'',content:text,baseChapter:hash(JSON.stringify(section.value.paragraphs)),baseRevision:section.revision,
     baseParagraph:target.text,baseNotes:section.value.notes,baseOutline:section.value.outline,
     sourceSignature:f.w.sourceSignature(project,section.id),proposal:{paragraph:text,outline:'',reason:'test',gaps:[]}};
   const ready=f.w.put(project,'task:'+randomUUID(),'task',{...draft,created:1,citationAudit:{checked:true,issues:[]}});
   const blocked=f.w.put(project,'task:'+randomUUID(),'task',{...draft,created:2,citationAudit:{checked:true,issues:['Narrow the opening claim.']}});
   const plan=tasks.adoptionState(project,blocked.id,{findAlternative:true});
   assert.equal(plan.alternative.taskId,ready.id);
   assert.equal(plan.alternative.plan.replaceReason,'');
   assert.equal(plan.repairable,true);
   assert.throws(()=>tasks.adopt(project,blocked.id),/引文依据/);
   const repair=await tasks.run(project,{sectionId:section.id,paragraphId:target.id,wholeChapter:true,retryTask:blocked.id,repairCitations:true});
   assert.equal(requests.length,2);
   assert.equal(repair.value.citationAudit.issues.length,0);
   assert.equal(f.w.require(project,section.id).revision,section.revision);
   f.w.save(project,section.id,{paragraphs:[{...target,text:'Author has edited this paragraph.'}]});
   assert.equal(tasks.adoptionState(project,blocked.id,{findAlternative:true}).alternative,undefined);
   await assert.rejects(()=>tasks.run(project,{sectionId:section.id,paragraphId:target.id,wholeChapter:true,retryTask:blocked.id,repairCitations:true}),/稿件已更新/);
 }finally{tasks.close();f.close();}
});

test('proposed chapters renumber as if inserted, with clean labels and one number per DOI',()=>{
 const {createCitationView,previewCitationSections}=require('../electron/writing-citations.mjs');
 const quote='The same exact excerpt appears in the source abstract.';
 const ref={journal:'Nature',identity:'verified',date:'2024-05-01',warnings:[],claim:'Claim',locator:'Abstract',
   scope:'abstract',quote,abstract:quote,confirmed:false,autoProposed:true};
 const refs=new Map(['a','b','c','d','uncited'].map(id=>[id,{...ref,doi:'10.1000/'+id}]));
 refs.set('d2',{...refs.get('d'),claim:'Another passage from the same article'});
 const section=(id,text)=>({id,value:{paragraphs:[{id:'p',text}]}});
 const manuscript=[section('abstract','{{cite:a}}'),section('intro','{{cite:b}}. {{cite:c}}.'),section('results','{{cite:d}}')];
 const project={journals:['Nature']},before=createCitationView(project,refs,manuscript,[]);
 const paragraph='First ({{cite:d}}). Next ({{cite:c}}; {{cite:d2}}). Finally {{cite:b}}.';
 const projected=previewCitationSections(manuscript,'intro',{wholeChapter:true,proposal:{paragraph}});
 const after=createCitationView(project,refs,projected,[]);
 assert.equal(before.render(paragraph),'First [4]. Next [3, 4]. Finally [2].');
 assert.equal(after.render(paragraph),'First [2]. Next [2, 3]. Finally [4].');
 assert.deepEqual([...after.numbers.keys()],['10.1000/a','10.1000/d','10.1000/c','10.1000/b']);
 assert.equal(after.render('{{cite:unknown}}'),'[?]');
 assert.equal(after.render('{{cite:d}} {{cite:d2}}'),'[2]');
 assert.deepEqual(after.referencesFor([paragraph,'Repeated source {{cite:d2}}.']).map(e=>[e.number,e.reference.doi]),
   [[2,'10.1000/d'],[3,'10.1000/c'],[4,'10.1000/b']]);
 const discussion=section('discussion','First {{cite:d}}. Next {{cite:b}}. Again {{cite:d2}}.');
 const full=createCitationView(project,refs,[...manuscript,discussion],[]);
 const local=createCitationView(project,refs,[discussion],[]);
 const [text]=discussion.value.paragraphs.map(p=>p.text);
 assert.equal(full.render(text),'First [4]. Next [2]. Again [4].');
 assert.equal(local.render(text),'First [1]. Next [2]. Again [1].');
 assert.deepEqual(local.referencesFor([text]).map(e=>[e.number,e.reference.doi]),[[1,'10.1000/d'],[2,'10.1000/b']]);
 assert.equal(full.render('{{cite:uncited}}'),'[?]');
 assert.equal(full.numbers.size,4);
 const proposal={paragraphId:'p',proposal:{paragraph:'Inserted {{cite:c}}. Repeated {{cite:d2}}.'}};
 const [inserted]=previewCitationSections([discussion],'discussion',proposal,{insert:true});
 assert.deepEqual(inserted.value.paragraphs.map(p=>p.text),[text,proposal.proposal.paragraph]);
 const proposed=createCitationView(project,refs,[inserted],[]);
 assert.equal(proposed.render(proposal.proposal.paragraph),'Inserted [3]. Repeated [1].');
});

test('supplement and combined Markdown place matching reference lists after the text',async()=>{
 const f=fixture();
 try{
   const p=f.w.create({title:'Supplement citation list'}).projectId;
   const quote='This journal article supports the stated observation.';
   const makeRef=title=>{
     const refId=require('node:crypto').randomUUID();
     f.w.put(p,'reference:'+refId,'reference',{refId,doi:'10.1234/'+title,title,authors:['Author A'],
       journal:'Nature',date:'2024-07-11',abstract:quote,identity:'verified',scope:'abstract',
       quote,claim:'Observed result.',locator:'Abstract',issn:[],warnings:[],confirmed:false,autoProposed:true});
     return '{{cite:'+refId+'}}';
   };
   const first=makeRef('Primary'),second=makeRef('Supplement');
   const asset=makeAsset(f.w,p,'supp');
   const setText=(id,text)=>{
     const section=f.w.require(p,id);
     f.w.save(p,id,{paragraphs:[{...section.value.paragraphs[0],text}]});
   };
   setText('section:intro','Primary text '+first+'.');
   setText('legend:'+asset.value.assetId,'Supplement text '+second+'.');
   const doc=path.join(f.root,'supplement.docx'),md=path.join(f.root,'manuscript.md');
   await exportWriting(f.w,p,doc,{format:'suppdocx'});
   let xml=strFromU8(unzipSync(fs.readFileSync(doc))['word/document.xml']);
   assert.ok(xml.indexOf('Supplement text [2].')<xml.indexOf('Supplementary references'));
   assert.match(xml,/2\. Author A\. Supplement\. Nature/);
   assert.doesNotMatch(xml,/Author A\. Primary/);
   f.w.save(p,'project',{suppNumbering:'independent'});
   await exportWriting(f.w,p,md,{format:'markdown'});
   const text=fs.readFileSync(md,'utf8');
   assert.match(text,/Primary text \[1\]\./);
   assert.match(text,/Supplement text \[1\]\./);
   assert.match(text,/## References\n1\. Author A\. Primary\./);
   assert.match(text,/## Supplementary references\n1\. Author A\. Supplement\./);
   assert.ok(text.indexOf('Supplement text')<text.indexOf('## References'));
 }finally{f.close();}
});

test('Discussion reviews inference and interpretation against study facts and retries a Results recap',async()=>{
 const f=fixture(),p=f.w.create({title:'Vascular interpretation'}).projectId;
 const asset=makeAsset(f.w,p),result=f.w.require(p,'result:'+asset.value.assetId);
 f.w.save(p,result.id,{paragraphs:[{...result.value.paragraphs[0],text:'The inhibitor was tested in the network assay only.'}]});
 const section=f.w.require(p,'section:discussion');
 let reviews=0,drafts=0;
 const ai={config:()=>({model:'fixture'}),request:async(prompt,_images,_signal,_delta,opts)=>{
   if(opts.instructions.startsWith('Check every citation')){
     assert.match(JSON.parse(prompt).studyEvidence,/network assay only/);
     assert.match(opts.instructions,/stand-alone restatements/);
     reviews++;
     return JSON.stringify({checked:[],issues:[],discussionIssues:reviews===1?
       [{paragraph:2,reason:'需要解释成管实验与通透性推断的区别。'}]:[]});
   }
   drafts++;
   if(drafts===2)assert.match(prompt,/成管实验与通透性推断的区别/);
   const middle=drafts===1?'The network experiment was conducted.':'The inhibitor result supports a contribution to network formation. Its relevance to permeability needs a direct test.';
   return JSON.stringify({paragraph:['Vascular effects were assessed.',middle,'An independent assay could distinguish these outcomes.','The model bounds the clinical inference.'].join('\n\n'),reason:'组织讨论论点',gaps:[]});
 }};
 const tasks=new WritingTasks({writing:f.w,ai});
 try{
   const record=await tasks.run(p,{sectionId:section.id,paragraphId:section.value.paragraphs[0].id,wholeChapter:true,direct:true});
   assert.equal(reviews,2);
   assert.equal(drafts,2);
   assert.equal(record.value.discussionAudit.checked,true);
   assert.deepEqual(record.value.discussionAudit.issues,[]);
   assert.ok(record.value.adoptedAt);
   assert.match(f.w.require(p,section.id).value.paragraphs[1].text,/relevance to permeability/);
 }finally{tasks.close();f.close();}
});

test('Discussion retries successive panel-by-panel result sentences even when the model audit passes',async()=>{
 const f=fixture(),p=f.w.create({title:'Barrier interpretation'}).projectId;
 const asset=makeAsset(f.w,p),section=f.w.require(p,'section:discussion');
 let drafts=0;
 const ai={config:()=>({model:'fixture'}),request:async(prompt,_images,_signal,_delta,opts)=>{
   if(opts.instructions.startsWith('Check every citation'))return JSON.stringify({checked:[],issues:[],discussionIssues:[]});
   drafts++;
   if(drafts===2)assert.match(prompt,/逐项复述本研究结果/);
   const body=drafts===1?'The inhibitor attenuated network formation {{fig:F1|A-C}}. Conditioned medium showed a change in dextran passage {{fig:F1|I}}. This suggests distinct mechanisms.':
     'Inhibitor sensitivity supports a contribution to network formation {{fig:F1|A-C}}. Its role in barrier permeability remains unresolved.';
   return JSON.stringify({paragraph:['Endothelial phenotypes may have distinct mediators.',body,
     'Identifying each mediator would clarify the relationship.','A direct barrier test would distinguish the possibilities.'].join('\n\n'),reason:'Discussion',gaps:[]});
 }};
 const tasks=new WritingTasks({writing:f.w,ai});
 try{
   assert.equal(asset.value.type,'main');
   const record=await tasks.run(p,{sectionId:section.id,paragraphId:section.value.paragraphs[0].id,wholeChapter:true,direct:true});
   assert.equal(drafts,2);
   assert.match(record.value.previousAttempts[0].reason,/2 句逐项复述/);
   assert.deepEqual(record.value.discussionAudit.issues,[]);
   assert.ok(record.value.adoptedAt);
 }finally{tasks.close();f.close();}
});


test('Results batch saves each figure and keeps going after a model failure',async()=>{
  const f=fixture();
  const {WritingService}=require('../electron/writing-service.cjs');
  const calls=[],opened=[];
  let fail=true,release;
  const first=new Promise(resolve=>{release=resolve;});
  const ai={config:()=>({model:'fixture'}),request:async(prompt)=>{
    const ctx=JSON.parse(prompt.slice(prompt.indexOf('{"project"')).split('\n')[0]);
    const figure=ctx.assets.find(a=>a.type==='main');
    calls.push(figure.label);
    if(calls.length===1)await first;
    if(figure.label==='Figure 2'&&fail)throw Error('synthetic network failure');
    return JSON.stringify({paragraph:'The tumor profile differed ({{fig:F1|A}}).',outline:'',reason:'测试',gaps:[]});
  }};
  const service=new WritingService({root:f.root,store:f.store,ai,onEvent:()=>{},shell:{openExternal:async url=>opened.push(url)}});
  const h=service.handlers();
  async function waitDone(project){
    for(let i=0;i<100;i++){
      if(h.writingGet(project).batch.status==='done')return h.writingGet(project).batch;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    throw Error('Batch failed to finish');
  }
  try{
    const project=f.w.create({title:'Batch test'}).projectId;
    const assets=[0,1,2].map(i=>makeAsset(f.w,project,'main',Buffer.concat([png,Buffer.from([i])])));
    const last=f.w.require(project,'result:'+assets[2].value.assetId);
    f.w.save(project,last.id,{paragraphs:[{...last.value.paragraphs[0],text:'Original author text.'}]});
    h.writingBatchStart(project);
    assert.equal(service.busy,true);
    assert.throws(()=>h.writingRun(project,{}),/正在按顺序/);
    release();
    const finished=await waitDone(project);
    assert.deepEqual(finished.items.map(i=>i.status),['written','failed','ready']);
    assert.deepEqual(calls,['Figure 1','Figure 2','Figure 3']);
    assert.equal(f.w.require(project,last.id).value.paragraphs[0].text,'Original author text.');
    fail=false;
    h.writingBatchStart(project,'retry');
    const retried=await waitDone(project);
    assert.deepEqual(retried.items.map(i=>i.status),['written','written','ready']);
    assert.deepEqual(calls,['Figure 1','Figure 2','Figure 3','Figure 2']);
    await h.writingOpenReference({doi:'10.1234/example',pmid:'37258682'});
    assert.deepEqual(opened,['https://pubmed.ncbi.nlm.nih.gov/37258682/']);
    await assert.rejects(()=>h.writingOpenReference({doi:'file:///private',pmid:'123/../../'}),/没有可打开/);
  }finally{release();service.close();f.close();}
});

test('whole Results polishing keeps numbers, citations and paragraphs and main-only drafting sends one figure',async()=>{
  const f=fixture(),inputs=[];
  const ai={config:()=>({model:'fixture'}),request:async(prompt,images)=>{
    const ctx=JSON.parse(prompt.slice(prompt.indexOf('{"project"')).split('\n')[0]);
    inputs.push({ctx,images:images.length});
    const paragraph=prompt.startsWith('Task: polish')
      ?ctx.polishOriginal.replace('The cells increased','Cell counts increased')
      :'The main observation ({{fig:F1|A}}).';
    return JSON.stringify({paragraph,outline:'',reason:'测试',gaps:[]});
  }};
  const tasks=new WritingTasks({writing:f.w,ai});
  try{
    const project=f.w.create({title:'Scoped figure work'}).projectId;
    const main=makeAsset(f.w,project),supp=makeAsset(f.w,project,'supp',png,[main.value.assetId]);
    const section=f.w.require(project,'result:'+main.value.assetId),paragraphId=section.value.paragraphs[0].id;
    const text='The cells increased by 20% ({{fig:'+main.value.assetId+'|A}}).';
    const supplement='Additional measurements supported this observation ({{fig:'+supp.value.assetId+'|B}}).';
    f.w.save(project,section.id,{paragraphs:[{id:paragraphId,text},{id:require('node:crypto').randomUUID(),text:supplement}]});
    const options={sectionId:section.id,paragraphId,mainOnly:true,wholeChapter:true};
    const draft=await tasks.run(project,{...options,action:'revise'});
    assert.equal(inputs[0].images,1);
    assert.equal(inputs[0].ctx.assets.some(a=>a.type==='supp'),false);
    assert.equal(draft.value.status,'done');
    const polished=await tasks.run(project,{...options,action:'polish'});
    assert.equal(inputs[1].images,1);
    assert.equal(tasks.adoptionState(project,polished.id).replaceReason,'');
    tasks.adopt(project,polished.id);
    const paragraphs=f.w.require(project,section.id).value.paragraphs;
    assert.match(paragraphs[0].text,/^Cell counts increased by 20%/);
    assert.equal(paragraphs[1].text,supplement);
  }finally{tasks.close();f.close();}
});

test('polishing distinguishes repeated identifiers from measurements and protects paragraph scope',()=>{
  const main='{{fig:main|A-B}}',supp='{{fig:supp|C}}';
  const first='SREBP1 expression rose by 20%. Its activity was higher in GSE116174 (P < 0.022) '+main+'.';
  const next='The increase in SREBP1 expression was 20%. SREBP1 activity was higher in GSE116174 (P<0.022) {{fig:main|A–B}}.';
  const second='An independent dataset showed a 10% change '+supp+'.';
  assert.equal(polishIssue(first+'\n\n'+second,next+'\n\n'+second), '');
  assert.match(polishIssue(first,next.replace('20%','21%')),/数值/);
  assert.match(polishIssue(first,next.replace('20%','20')),/数值/);
  assert.match(polishIssue(first,next.replace('<','>')),/比较符号/);
  assert.match(polishIssue(first,next.replaceAll('SREBP1','SREBP2')),/标识/);
  assert.match(polishIssue(first,next.replace('GSE116174','GSE116175')),/标识/);
  assert.match(polishIssue(first,next.replace('|A–B','|A–C')),/引用/);
  assert.match(polishIssue(first+'\n\n'+second,next+' '+second),/段落数量/);
  assert.match(polishIssue(first+'\n\n'+second,next+'\n\n'+second.replace('showed','indicated'),['supp']),/补图句/);
});

test('previously blocked polishing can be written with existing paragraph IDs and undone',async()=>{
  const f=fixture();
  let calls=0;
  const ai={config:()=>({model:'fixture'}),request:async(prompt)=>{
    calls++;
    const ctx=JSON.parse(prompt.slice(prompt.indexOf('{"project"')).split('\n')[0]);
    return JSON.stringify({paragraph:ctx.polishOriginal.replace('Its activity','SREBP1 activity'),reason:'重述主语',outline:'',gaps:[]});
  }};
  const tasks=new WritingTasks({writing:f.w,ai});
  try{
    const project=f.w.create({title:'Legacy polishing'}).projectId;
    const main=makeAsset(f.w,project);
    const section=f.w.require(project,'result:'+main.value.assetId),paragraphId=section.value.paragraphs[0].id;
    const text='SREBP1 expression rose. Its activity was higher ({{fig:'+main.value.assetId+'|A}}).';
    const paragraphs=[
      {id:paragraphId,text:text+'\n\nThe difference was 20%.'},
      {id:require('node:crypto').randomUUID(),text:''},
      {id:require('node:crypto').randomUUID(),text:'A second experiment confirmed the observation.'}
    ];
    f.w.save(project,section.id,{paragraphs});
    const generated=await tasks.run(project,{sectionId:section.id,paragraphId,action:'polish',wholeChapter:true});
    assert.equal(calls,1);
    f.w.put(project,generated.id,'task',{...generated.value,polishIssue:'旧版通用错误'});
    assert.equal(tasks.adoptionState(project,generated.id).replaceReason,'');
    const adopted=tasks.adopt(project,generated.id).value.paragraphs;
    assert.deepEqual(adopted,paragraphs.map(p=>({...p,text:p.text.replace('Its activity','SREBP1 activity')})));
    assert.equal(tasks.adoptionState(project,generated.id).receipt.canUndo,true);
    tasks.undoAdoption(project,generated.id);
    assert.deepEqual(f.w.require(project,section.id).value.paragraphs,paragraphs);
    const task=f.w.require(project,generated.id);
    f.w.put(project,task.id,'task',{...task.value,proposal:{...task.value.proposal,paragraph:task.value.proposal.paragraph.replace('20%','21%')}});
    assert.throws(()=>tasks.adopt(project,task.id),/数值/);
  }finally{tasks.close();f.close();}
});


test('Methods reduces large image uploads and can finish using all textual evidence after a transport failure',async()=>{
  const f=fixture();
  const calls=[];
  const response=JSON.stringify({paragraph:'We integrated the reported RNA sequencing datasets with Harmony.',outline:'',reason:'已按作者资料起草',gaps:[]});
  let mode='before_response';
  const tasks=new WritingTasks({writing:f.w,reducePreview:bytes=>bytes.subarray(0,600000),ai:{
    config:()=>({model:'fixture'}),
    request:async(prompt,images,signal,delta)=>{
      calls.push({prompt,images:images.map(image=>image.length)});
      const failure=Object.assign(Error('Synthetic network failure'),{code:'network_error',requestStage:'before_response'});
      if(mode==='partial'){delta('{"paragraph":"partial');throw failure;}
      if(mode==='limit')throw Object.assign(Error('Synthetic quota failure'),{status:429});
      if(images.length)throw failure;
      return response;
    }
  }});
  try{
    const project=f.w.create({title:'Methods transport'}).projectId;
    for(let i=0;i<4;i++){
      const asset=f.w.addAsset(project,{bytes:Buffer.from('Figure '+i),ext:'png',name:'Figure '+i,type:'main',preview:Buffer.alloc(1300000,i)}).asset;
      const result=f.w.require(project,'result:'+asset.value.assetId);
      f.w.save(project,result.id,{paragraphs:[{...result.value.paragraphs[0],text:'Author confirmed Harmony was used.'}]});
    }
    const section=f.w.require(project,'section:methods');
    const input={sectionId:section.id,paragraphId:section.value.paragraphs[0].id,wholeChapter:true};
    const task=await tasks.run(project,input);
    assert.equal(calls.length,2);
    assert.equal(calls[0].images.length,4);
    assert.ok(calls[0].images.reduce((sum,n)=>sum+n,0)<=4*1024*1024);
    assert.deepEqual(calls[1].images,[]);
    assert.match(calls[1].prompt,/Author confirmed Harmony was used/);
    assert.match(calls[1].prompt,/"imageOrder":\[\]/);
    assert.deepEqual(task.value.imageFallback,{images:4,code:'network_error'});
    assert.deepEqual(task.value.contextUsed,{results:4,images:0,omittedImages:4,materials:0});
    assert.equal(task.value.status,'done');
    for(const [variant,expected] of [['partial','Synthetic network failure'],['limit','Synthetic quota failure']]){
      mode=variant;
      const before=calls.length;
      await assert.rejects(()=>tasks.run(project,input),new RegExp(expected));
      assert.equal(calls.length,before+1);
    }
    assert.ok(f.w.entities(project,'task').some(e=>e.value.content.includes('partial')));
  }finally{tasks.close();f.close();}
});


test('citation review records exact sentence and evidence, and leaves other claims unverified',async()=>{
  const f=fixture();
  const {citationOccurrences,occurrenceReviewed,usable}=require('../electron/writing-policy.mjs');
  const tasks=new WritingTasks({writing:f.w,ai:{config:()=>({model:'fixture'}),request:async prompt=>{
    const input=JSON.parse(prompt);
    assert.equal(input.length,2);
    return JSON.stringify({checks:input.map((row,i)=>({label:row.label,supported:i===0,reason:i===0?'摘要支持':'该表述超出摘要'}))});
  }}});
  try{
    const p=f.w.create({title:'Citation review'}).projectId;
    const id=require('node:crypto').randomUUID(),date=new Date().getUTCFullYear()-1+'-07-01';
    const ref=f.w.put(p,'reference:'+id,'reference',{refId:id,doi:'10.1000/supported',title:'Test evidence',authors:[],
      journal:'Nature',issn:[],warnings:[],date,identity:'verified',scope:'abstract',locator:'Abstract',confirmed:false,deleted:false,
      quote:'The reported group had lower expression.',abstract:'The reported group had lower expression.',claim:'Expression was lower.'});
    const s=f.w.require(p,'section:intro'),paragraph=s.value.paragraphs[0];
    f.w.save(p,s.id,{paragraphs:[{...paragraph,text:'Expression was lower {{cite:'+id+'}}. Survival was higher {{cite:'+id+'}}.'}]});
    const baseline=f.w.sourceSignature(p,s.id);
    const result=await tasks.reviewCitations(p);
    assert.equal(result.reviewed,1);
    assert.equal(result.issues.length,1);
    const updated=f.w.require(p,ref.id);
    const occurrences=citationOccurrences(f.w.require(p,s.id).value.paragraphs);
    assert.equal(updated.value.confirmed,false);
    assert.ok(usable(updated.value,f.w.require(p).value));
    assert.ok(occurrenceReviewed(updated.value,f.w.require(p).value,occurrences[0]));
    assert.equal(occurrenceReviewed(updated.value,f.w.require(p).value,occurrences[1]),false);
    assert.equal(f.w.sourceSignature(p,s.id),baseline);
    f.w.save(p,ref.id,{claim:'Updated underlying claim'});
    assert.notEqual(f.w.sourceSignature(p,s.id),baseline);
  }finally{tasks.close();f.close();}
});

test('glossary extracts defined terms and known abbreviations present in the manuscript only',()=>{
  const {collectTerms}=require('../electron/writing-terms.mjs');
  const input=[{kind:'section',value:{section:'intro',paragraphs:[{text:'HCC with MVI. The method used spatial transcriptomics (ST). Compare VEGFA.'}]}},
    {kind:'term',value:{name:'HCC',preferred:'Existing label'}}];
  assert.deepEqual(collectTerms(input).map(({name,preferred})=>[name,preferred]),[
    ['MVI','microvascular invasion'],['ST','spatial transcriptomics'],['VEGFA','vascular endothelial growth factor A']
  ]);
});


test('abstract rewrites a defensive ending while preserving substantive negative findings',async()=>{
  const f=fixture(),prompts=[];
  const body='We profiled tumor and adjacent tissues. Tumor cells had higher SREBP1 activity. The groups did not differ in overall copy-number burden.';
  const cautious=body+' These findings implicate SREBP1, but do not establish the direction of the relationship in human tumors.';
  const revised=body+' Tumor-cell SREBP1 was associated with the invasive phenotype in the sampled tumors.';
  const tasks=new WritingTasks({writing:f.w,ai:{config:()=>({model:'fixture'}),request:async(prompt,_images,_signal,_delta,options)=>{
    prompts.push(prompt);
    assert.match(options.instructions,/End with a single sentence that states the study's contribution/);
    return JSON.stringify({paragraph:prompts.length===1?cautious:revised,outline:'',reason:'概括主要发现',gaps:[]});
  }}});
  try{
    const project=f.w.create({title:'Abstract synthesis'}).projectId,section=f.w.require(project,'section:abstract');
    const task=await tasks.run(project,{sectionId:section.id,paragraphId:section.value.paragraphs[0].id,wholeChapter:true,direct:true});
    assert.equal(prompts.length,2);
    assert.match(prompts[1],/摘要结尾应点明本研究的具体发现或贡献/);
    assert.equal(task.value.proposal.paragraph,revised);
    assert.deepEqual(task.value.proposal.qualityWarnings,[]);
    assert.match(task.value.previousAttempts[0].reason,/摘要结尾/);
    assert.ok(task.value.adoptedAt);
  }finally{tasks.close();f.close();}
});
