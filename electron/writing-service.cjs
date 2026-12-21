const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {unzipSync,strFromU8}=require('fflate');
const {DOMParser}=require('@xmldom/xmldom');
const {WritingStore}=require('./writing-store.cjs');
const {WritingReferences}=require('./writing-references.cjs');
const {WritingTasks}=require('./writing-tasks.cjs');
const {PanelRecognition}=require('./writing-panel-recognition.cjs');
const {WritingSync}=require('./writing-sync.cjs');
const {audit,exportWriting}=require('./writing-export.cjs');
const {reviewSnapshot,reviewManuscript}=require('./writing-evidence-review.cjs');
const {completeFigure}=require('./writing-figure-completion.cjs');
const {safeName,atomicWrite}=require('./core.cjs');
const {referenceUrl,citationOccurrences}=require('./writing-policy.mjs');
const {collectTerms}=require('./writing-terms.mjs');
class WritingService {
  constructor(options){Object.assign(this,options);this.w=new WritingStore(options);this.refs=new WritingReferences(this.w,options.fetcher);this.dirtyDrafts=new Set();this.tasks=new WritingTasks({writing:this.w,refs:this.refs,ai:options.ai,onEvent:options.onEvent,reducePreview:options.reducePreview,getDatasetSources:p=>this.savedReview(p)?.sources||[],hasUnsaved:(p,id)=>[...this.dirtyDrafts].some(key=>key.startsWith(p+'|'))});this.recognition=new PanelRecognition({writing:this.w,ai:options.ai});this.importing=false;this.activeBatches=new Set();this.closed=false;}
  get busy(){return this.importing||this.activeBatches.size>0||this.tasks.jobs.size>0||this.recognition.jobs.size>0||this.dirtyDrafts.size>0;}
  attachSync(webdav){this.webdav=webdav;webdav.writingSync=new WritingSync(this.w,webdav);}
  async completeFigures(project,assetId=''){
    this.w.require(project);
    if(this.closed||this.webdav?.busy||this.importing||this.activeBatches.has(project)||this.tasks.jobs.has(project)||this.recognition.jobs.has(project)){
      throw Error('请等待当前稿件任务或同步完成');
    }
    if(!this.ai.config().model)throw Error('请先在 AI 设置中选择模型');
    const figures=this.w.entities(project,'asset').filter(e=>!e.value.deleted&&['main','supp'].includes(e.value.type)&&
      (!assetId||e.value.assetId===assetId)).sort((a,b)=>Number(a.value.type==='supp')-Number(b.value.type==='supp')||a.value.order-b.value.order);
    if(!figures.length)throw Error('没有可整理的稿件图件');
    const {issues}=audit(this.w,project);
    const wanted=new Set(issues.filter(e=>e.code==='missing-legend'||e.canComplete).map(e=>e.assetId));
    const pending=figures.filter(e=>wanted.has(e.value.assetId));
    const controller=new AbortController();
    this.tasks.jobs.set(project,{controller});
    const report={total:pending.length,processed:0,legends:0,panels:0,failed:[],stopped:false};
    try{
      for(const asset of pending){
        if(controller.signal.aborted){report.stopped=true;break;}
        this.onEvent({type:'writingCompletionProgress',projectId:project,message:
          '正在整理 '+asset.value.name+' · '+(report.processed+1)+' / '+report.total});
        try{
          const result=await completeFigure({w:this.w,project,assetId:asset.value.assetId,ai:this.ai,
            signal:controller.signal,reducePreview:this.reducePreview});
          report.legends+=Number(result.written);
          report.panels+=result.updated;
        }catch(error){
          if(controller.signal.aborted){report.stopped=true;break;}
          report.failed.push({name:asset.value.name,message:error.message});
          if([401,403,429].includes(error.status)||['reauth_required','quota_exceeded','not_connected'].includes(error.code))break;
        }
        report.processed++;
      }
      return report;
    }finally{this.tasks.jobs.delete(project);}
  }
  reviewFile(project){this.w.require(project);return path.join(this.root,'drafts','writing',project,'manuscript-review.json');}
  savedReview(project){
    try{
      const report=JSON.parse(fs.readFileSync(this.reviewFile(project),'utf8'));
      return {...report,stale:report.key!==reviewSnapshot(this.w,project).key};
    }catch(error){if(error.code==='ENOENT')return null;throw error;}
  }
  async review(project){
    if(this.closed||this.webdav?.busy||this.importing||this.activeBatches.has(project)||this.tasks.jobs.has(project)||this.recognition.jobs.has(project))throw Error('请等待当前稿件任务或同步完成');
    const controller=new AbortController();
    this.tasks.jobs.set(project,{controller});
    const progress=message=>this.onEvent({type:'writingReviewProgress',projectId:project,message});
    const file=this.reviewFile(project);
    try{
      const report=await reviewManuscript({w:this.w,project,ai:this.ai,fetcher:this.fetcher,
        reducePreview:this.reducePreview,signal:controller.signal,progress,
        checkpoint:report=>atomicWrite(file,JSON.stringify(report))});
      controller.signal.throwIfAborted();
      atomicWrite(file,JSON.stringify(report));
      return {...report,stale:report.key!==reviewSnapshot(this.w,project).key};
    }catch(error){
      if(controller.signal.aborted&&!this.closed)return this.savedReview(project);
      throw error;
    }finally{this.tasks.jobs.delete(project);}
  }
  batchFile(project){return path.join(this.root,'drafts','writing',project,'results-batch.json');}
  readBatch(project){
    this.w.require(project);
    let batch;
    try{batch=JSON.parse(fs.readFileSync(this.batchFile(project),'utf8'));}
    catch(error){if(error.code==='ENOENT')return null;throw error;}
    if(batch.status==='running'&&!this.activeBatches.has(project))batch.status='paused';
    return batch;
  }
  saveBatch(project,batch){
    atomicWrite(this.batchFile(project),JSON.stringify(batch));
    this.onEvent({type:'writingTask',projectId:project,status:'batch'});
  }
  startBatch(project,mode){
    if(this.activeBatches.has(project)||this.tasks.jobs.has(project)||this.recognition.jobs.has(project)||this.webdav?.busy)
      throw Error('请等待当前生成、子图识别或同步结束');
    let batch=this.readBatch(project);
    if(mode==='resume'&&batch?.status==='paused'){
      batch.items.forEach(item=>{if(item.status==='running')item.status='pending';});
    }else if(mode==='retry'&&batch?.status==='done'&&batch.items.some(item=>item.status==='failed')){
      batch.items.forEach(item=>{if(item.status==='failed'){item.status='pending';delete item.error;}});
    }else if(mode==='start'&&batch?.status!=='paused'){
      const main=this.w.entities(project,'asset').filter(e=>e.value.type==='main'&&!e.value.deleted)
        .sort((a,b)=>a.value.order-b.value.order||a.id.localeCompare(b.id));
      if(!main.length)throw Error('请先上传主图');
      batch={id:randomUUID(),items:main.map((asset,i)=>({
        sectionId:'result:'+asset.value.assetId,label:'Figure '+(i+1),status:'pending'
      }))};
    }else throw Error('请先继续已保存的批次');
    batch.status='running';
    this.activeBatches.add(project);
    try{this.saveBatch(project,batch);}catch(error){this.activeBatches.delete(project);throw error;}
    void this.runBatch(project,batch);
    return batch;
  }
  async runBatch(project,batch){
    try{
      for(const item of batch.items.filter(item=>item.status==='pending')){
        if(this.closed)break;
        item.status='running';
        this.saveBatch(project,batch);
        try{
          const section=this.w.require(project,item.sectionId);
          if(this.w.asset(project,section.value.assetId).value.deleted)throw Error('主图已移除');
          const existing=this.w.entities(project,'task').find(e=>e.value.batchId===batch.id&&e.value.sectionId===item.sectionId&&e.value.status==='done');
          const index=batch.items.indexOf(item);
          const previous=batch.items[index-1]?.taskId;
          const previousDraft=previous?this.w.entity(project,previous)?.value.proposal?.paragraph:'';
          const blank=!section.value.paragraphs.some(p=>p.text.trim());
          const draft=this.handlers().writingDraft(project,item.sectionId);
          const task=existing||await this.tasks.run(project,{sectionId:section.id,paragraphId:section.value.paragraphs[0].id,
            action:blank?'draft':'revise',instruction:draft.instruction,wholeChapter:true,direct:blank,batchId:batch.id,previousDraft});
          if(task.value.status!=='done')throw Error(task.value.error||'未得到可用正文');
          item.taskId=task.id;
          item.status=task.value.adoptedAt?'written':'ready';
        }catch(error){
          if(this.closed)break;
          item.status='failed';
          item.error=error.message;
        }
        if(!this.closed)this.saveBatch(project,batch);
      }
      if(!this.closed){batch.status='done';this.saveBatch(project,batch);}
    }catch(error){
      if(!this.closed){
        batch.status='paused';
        batch.error=error.message;
        try{this.saveBatch(project,batch);}catch{/* Last persisted progress remains resumable. */}
      }
    }finally{this.activeBatches.delete(project);}
  }
  async import(project,{paths,type='main',links=[]}={}){
    if(this.importing)throw Error('正在导入稿件素材');if(this.webdav?.busy)throw Error('同步进行中，请等待完成再导入');this.w.require(project);if(!Array.isArray(paths)||paths.length>50)throw Error('每批最多导入50份资料');this.importing=true;
    const report={added:[],duplicates:[],errors:[]};
    try{for(const source of paths){const name=path.basename(source);try{const stat=fs.statSync(source);if(!stat.isFile()||stat.size>150*1024*1024)throw Error('单个文件上限150 MB');const ext=path.extname(source).slice(1).toLowerCase();if(!(type==='style'?['pdf']:type==='material'?['txt','csv','xlsx','pdf']:['png','jpg','jpeg','webp','tif','tiff','pdf','svg']).includes(ext))throw Error('此类型暂不支持，请选择界面列出的格式');const bytes=fs.readFileSync(source);let preview=null,content='';
      if(['txt','csv'].includes(ext))content=bytes.toString('utf8').slice(0,200000);
      else if(ext==='xlsx'){
        const files=unzipSync(bytes,{filter:f=>/^xl\/(sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(f.name)&&f.originalSize<10000000});
        const parse=b=>{const s=strFromU8(b);if(/<!DOCTYPE|<!ENTITY/i.test(s))throw Error('表格 XML 不受支持');return new DOMParser().parseFromString(s,'text/xml');};
        const strings=files['xl/sharedStrings.xml']?Array.from(parse(files['xl/sharedStrings.xml']).getElementsByTagName('si')).map(x=>x.textContent):[];
        content=Object.entries(files).filter(([k])=>k.startsWith('xl/worksheets/')).map(([k,b])=>'['+k+']\n'+Array.from(parse(b).getElementsByTagName('row')).slice(0,3000).map(row=>Array.from(row.getElementsByTagName('c')).map(c=>{const v=c.getElementsByTagName('v')[0]?.textContent||c.textContent;return c.getAttribute('r')+'='+ (c.getAttribute('t')==='s'?strings[Number(v)]||v:v);}).join('\t')).join('\n')).join('\n').slice(0,200000);
      }else{
        const temporary=path.join(this.root,'runtime','writing-preview-'+randomUUID()+'.png');
        try{const result=await this.worker({op:'writing_preview',path:source,out:temporary});preview=fs.readFileSync(temporary);content=['material','style'].includes(type)?result.text:'';if(type==='style'&&String(content||'').replace(/\s/g,'').length<80)throw Error('PDF 可提取文字不足；请使用含可选文字的 PDF，扫描图片暂不支持');}finally{fs.rmSync(temporary,{force:true});}
      }
      const result=this.w.addAsset(project,{bytes,ext,name,type:type==='style'?'reference':type,preview,links,content,styleSample:type==='style'});(result.duplicate?report.duplicates:report.added).push({name,id:result.asset.value.assetId});
    }catch(e){report.errors.push({name,error:e.message});}}
    return report;}finally{this.importing=false;}
  }
  handlers(){return {
    writingDraft:(p,id,value)=>{this.w.require(p,id);if(!/^[a-z0-9:_-]{1,100}$/.test(id))throw Error('草稿标识无效');const file=path.join(this.root,'drafts','writing',p,id.replaceAll(':','_')+'.json');let old={};try{old=JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw Error('草稿文件无法读取，原文件已保留');}if(value===undefined)return old;if(JSON.stringify(value).length>3000000)throw Error('草稿内容过大');require('./core.cjs').atomicWrite(file,JSON.stringify({...old,...value}));if(value.suspend||value.editor===null)this.dirtyDrafts.delete(p+'|'+id);else if(value.editor)this.dirtyDrafts.add(p+'|'+id);return true;},
    writingList:options=>this.w.list(options),writingGet:p=>{const data=this.w.get(p);data.batch=this.readBatch(p);data.drafts={};for(const e of data.entities){const file=path.join(this.root,'drafts','writing',p,e.id.replaceAll(':','_')+'.json');if(fs.existsSync(file))data.drafts[e.id]=JSON.parse(fs.readFileSync(file,'utf8'));}return data;},writingCreate:v=>this.w.create(v),
    writingSave:(p,id,patch,expected)=>{if(id==='project'&&patch?.deleted!==undefined&&(this.webdav?.busy||this.importing||this.activeBatches.has(p)||this.tasks.jobs.has(p)||this.recognition.jobs.has(p)||[...this.dirtyDrafts].some(key=>key.startsWith(p+'|'))))throw Error('请等待该稿件的保存、导入、生成或同步结束后再操作');return this.w.assetView(this.w.save(p,id,patch,expected));},writingSearch:(q,p)=>this.w.search(q,p),
    writingPurge:p=>{if(this.webdav?.busy||this.importing||this.activeBatches.has(p)||this.tasks.jobs.has(p)||this.recognition.jobs.has(p)||[...this.dirtyDrafts].some(key=>key.startsWith(p+'|')))throw Error('请等待该稿件的保存、导入、生成或同步结束后再操作');return this.w.purge(p);},
    writingChooseUpload:async(p,type='main',links=[])=>{const r=await this.dialog.showOpenDialog(this.owner(),{title:type==='style'?'上传写作风格范文（PDF）':type==='material'?'导入结果表或方法资料':type==='supp'?'上传补充图':'上传主图',properties:['openFile','multiSelections'],filters:[{name:type==='style'?'PDF 风格范文':type==='material'?'研究资料':'研究图件',extensions:type==='style'?['pdf']:type==='material'?['txt','csv','xlsx','pdf']:['png','jpg','jpeg','webp','tif','tiff','pdf','svg']}]});if(r.canceled)return null;return this.import(p,{paths:r.filePaths,type,links});},
    writingImport:(p,v)=>this.import(p,v),
    writingOpenAsset:async(p,id)=>{const a=this.w.asset(p,id);const error=await this.shell.openPath(this.w.file(p,a.value.file));if(error)throw Error(error);return true;},
    writingNewParagraph:(p,id)=>{const s=this.w.require(p,id);if(s.kind!=='section')throw Error('请选择章节');return this.w.put(p,id,'section',{...s.value,paragraphs:[...s.value.paragraphs,{id:randomUUID(),text:''}]});},
    writingNewTerm:(p,value)=>{this.w.require(p);if(!String(value.name||'').trim())throw Error('请填写术语');return this.w.put(p,'term:'+randomUUID(),'term',{name:String(value.name).slice(0,300),preferred:String(value.preferred||'').slice(0,300),note:String(value.note||'').slice(0,3000),deleted:false});},
    writingCollectTerms:p=>{
      this.w.require(p);
      if(this.webdav?.busy)throw Error('请在同步结束后整理术语');
      const candidates=collectTerms(this.w.entities(p));
      const entries=candidates.map(term=>this.w.preparePut(p,'term:'+randomUUID(),'term',{...term,deleted:false}));
      this.w.applyRecords(entries);
      return {added:entries.length};
    },
    writingReviewCitations:p=>{
      if(this.webdav?.busy)throw Error('请在同步结束后核对引文');
      return this.tasks.reviewCitations(p);
    },
    writingHistory:(p,id)=>this.w.history(p,id),
    writingOpenReference:async({doi,pmid}={})=>{
      const url=referenceUrl({doi,pmid});
      if(!url)throw Error('该文献没有可打开的 DOI 或 PMID');
      await this.shell.openExternal(url);
      return true;
    },writingRestore:(p,id,r)=>this.w.restore(p,id,r),
    writingMarkReviewed:(p,id)=>{
      const e=this.w.require(p,id);if(e.kind!=='section')throw Error('请选择章节');
      const cited=new Set(citationOccurrences(e.value.paragraphs).map(o=>o.id));
      return this.w.put(p,id,'section',{...e.value,sourceScope:2,sourceSignature:this.w.sourceSignature(p,id,cited)});
    },
    writingSearchReferences:(p,q,source)=>this.refs.search(p,q,source),writingVerifyReference:(p,v)=>this.refs.verify(p,v),writingAddCitationEvidence:(p,id)=>this.refs.addEvidence(p,id),writingAttachFullText:(p,id,a)=>this.refs.attachFullText(p,id,a),writingLinkLibrary:(p,id)=>this.refs.fromLibrary(p,id),
    writingLibrary:()=>this.store.list({limit:200}).items.map(item=>{let highlights=[];let overview='';try{const full=this.store.get(item.id);highlights=(Array.isArray(full.annotations)?full.annotations:[]).slice(0,10).map(a=>({page:a.page||1,quote:a.quote,translation:a.translation||'',color:a.color||'yellow'}));overview=full.overview?.['核心结论']||'';}catch{}return {...item,highlights,overviewSummary:overview};}),
    writingRecognizePanels:async(p,id)=>{if(this.webdav?.busy||this.activeBatches.has(p)||this.tasks.jobs.has(p))throw Error('同步或写作任务进行中，请等待完成');const result=await this.recognition.run(p,id);const file=path.join(this.root,'drafts','writing',p,('evidence_'+id)+'.json');let old={};try{old=JSON.parse(fs.readFileSync(file,'utf8'));}catch(err){if(err.code!=='ENOENT')throw Error('子图识别结果无法保存，现有草稿已保留');}require('./core.cjs').atomicWrite(file,JSON.stringify({...old,panelRecognition:result}));return result;},
    writingApplyPanelRecognition:(p,id,labels,revision)=>this.recognition.apply(p,id,labels,revision),
    writingCancelPanelRecognition:p=>{this.recognition.cancel(p);return true;},
    writingBatchStart:(p,mode='start')=>this.startBatch(p,mode),
    writingRun:(p,v)=>{if(this.activeBatches.has(p))throw Error('正在按顺序写作所有主图');if(this.recognition.jobs.has(p))throw Error('子图识别进行中，请等待完成');if(this.webdav?.busy)throw Error('同步进行中，任务将保留输入，请同步完成后发送');return this.tasks.run(p,v);},
    writingCancel:p=>{if(this.activeBatches.has(p))throw Error('批量生成会继续处理其余主图');this.tasks.cancel(p);return true;},writingRecoverTask:(p,t)=>{if(this.webdav?.busy)throw Error('同步进行中，请等待完成后恢复');return this.tasks.recover(p,t);},
    writingAdoptionState:(p,t,options)=>this.tasks.adoptionState(p,t,options),
    writingAdopt:(p,t,options)=>{if(this.webdav?.busy)throw Error('同步进行中，建议已保存，同步完成后可写入正文。');return this.tasks.adopt(p,t,options);},
    writingUndoAdoption:(p,t)=>{if(this.webdav?.busy)throw Error('同步进行中，请在同步完成后撤销写入。');return this.tasks.undoAdoption(p,t);},
    writingAudit:p=>({...audit(this.w,p),review:this.savedReview(p)}),
    writingReview:p=>this.review(p),
    writingCompleteFigures:(p,id)=>this.completeFigures(p,id),
    writingOpenReviewSource:async url=>{
      if(typeof url!=='string'||!(/^(?:https:\/\/www\.ncbi\.nlm\.nih\.gov\/geo\/query\/acc\.cgi\?acc=GSE\d{1,9}|https:\/\/www\.nature\.com\/(?:nature|nature-portfolio)\/(?:editorial-policies\/(?:reporting-standards|ai)|for-authors\/initial-submission)|https:\/\/arriveguidelines\.org\/arrive-guidelines|https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/22642691\/)$/).test(url))throw Error('核查依据链接无效');
      await this.shell.openExternal(url);
      return true;
    },
    writingExport:async(p,options={})=>{if(this.busy)throw Error('请等待导入或生成完成再导出');const formats={bundle:'zip',docx:'docx',suppdocx:'docx',markdown:'md',bib:'bib',ris:'ris'},ext=formats[options.format||'docx'];if(!ext)throw Error('导出格式无效');const name=safeName(this.w.require(p).value.title);const r=await this.dialog.showSaveDialog(this.owner(),{title:'导出稿件',defaultPath:name+(options.clean?'':'-draft')+'.'+ext,filters:[{name:ext.toUpperCase(),extensions:[ext]}]});if(r.canceled)return null;const target=path.resolve(r.filePath);const rel=path.relative(this.root,target);if(rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel))throw Error('请将导出文件保存到 data 目录之外');return exportWriting(this.w,p,path.extname(target).toLowerCase()==='.'+ext?target:target+'.'+ext,{...options,format:options.format||'docx'});},
  };}
  close(){this.closed=true;this.recognition.close();this.tasks.close();this.w.close();}
}
module.exports={WritingService};
