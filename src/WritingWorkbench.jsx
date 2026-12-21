import React,{useState,useEffect,useLayoutEffect,useRef} from 'react';
import {ArrowLeft,Plus,Upload,Image,FileText,Layers,BookOpen,Search,Sparkles,History,Check,Download,X,ChevronRight,ChevronUp,ChevronDown,Trash2,Copy,Square,FolderOpen,PanelRightClose,PanelRightOpen,RotateCcw,Archive,Settings,AlertCircle,GripVertical,ExternalLink} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {ManuscriptEditor} from './ManuscriptEditor.jsx';
import {diffWords} from 'diff';
import './writing.css';
import {usable,provisional,eligibility,compareWritingSections,INTRODUCTION_WORD_TARGET,manuscriptWordCount,referenceUrl,stripMethodPlaceholders,citationOccurrences,occurrenceReviewed,reviewMatchesSource} from '../electron/writing-policy.mjs';
import {createCitationView,previewCitationSections,referenceDetails} from '../electron/writing-citations.mjs';
import {collectTerms} from '../electron/writing-terms.mjs';
import {figureReference,renderFigureReferences} from '../electron/writing-figures.mjs';
const api=window.paperdesk;
const labels={intro:'引言',results:'结果',methods:'材料与方法',discussion:'讨论',abstract:'摘要',legends:'图例'};
const order=['abstract','intro','results','discussion','methods','legends'];
const hints={intro:'背景、科学问题、假设、文献缺口与本研究贡献。区分作者设想与已有事实。',results:'AI 根据主图与已关联补图组织结果，缺失的数据会提示你核对。',methods:'实际操作、参数、材料和软件版本。共享方法写入图件证据卡，在此组织为可复现的流程。',discussion:'结合已有研究解释本稿发现，比较可能机制，交代证据能支持的结论。',abstract:'综合本稿件已采纳的结果和材料与方法，不增加正文未报告的结果。',legends:'复用右侧证据卡中的组别、n、统计、误差条与比例尺，不猜测缺失值。'};
function savedMissingEvidence(task){if(task?.value?.proposal||task?.value?.error!=='模型没有返回正文，原始输出已保存，可重试')return null;try{const value=JSON.parse(task.value.content);return typeof value.reason==='string'&&Array.isArray(value.gaps)&&value.gaps.every(x=>typeof x==='string')?value:null;}catch{return null;}}
const introTargetLabel=INTRODUCTION_WORD_TARGET.min+'–'+INTRODUCTION_WORD_TARGET.max+' 词';
const errorText=e=>String(e?.message||e).replace(/^Error invoking remote method '[^']+': Error: /,'');
function citationRenderer(data){
  const entities=data?.entities||[];
  const project=entities.find(e=>e.kind==='project')?.value||{};
  const assets=entities.filter(e=>e.kind==='asset'&&!e.value.deleted&&e.value.source!=='paperdesk-style-reference-v1');
  const refs=new Map(entities.filter(e=>e.kind==='reference').map(e=>[e.value.refId,e.value]));
  const sections=entities.filter(e=>e.kind==='section'&&(!e.value.assetId||assets.some(a=>a.value.assetId===e.value.assetId)))
    .sort((a,b)=>compareWritingSections(a,b,assets));
  const figs={};
  for(const type of ['main','supp','reference'])assets.filter(e=>e.value.type===type)
    .sort((a,b)=>a.value.order-b.value.order||a.id.localeCompare(b.id))
    .forEach((a,i)=>{figs[a.value.assetId]=(type==='supp'?'Figure S':type==='reference'?'Reference image ':'Figure ')+(i+1);});
  const view=createCitationView(project,refs,sections,assets);
  const render=(text,scope=view,supp=false)=>scope.render(renderFigureReferences(text||'',figs,'[图件已移除]'),supp);
  const forSection=(section,numbering)=>{
    const supp=view.isSupplement(section);
    const select=all=>numbering==='section'?all.filter(e=>e.id===section.id):all;
    const current=numbering==='section'?createCitationView(project,refs,[section],assets):view;
    const references=(scope,texts)=>scope.referencesFor(texts,supp);
    return {
      render:text=>render(text,current,supp),
      references:references(current,section.value.paragraphs.map(p=>p.text)),
      preview:(task,insert)=>{
        const text=task.proposal.paragraph;
        const projected=previewCitationSections(sections,section.id,task,{insert});
        const hasTarget=task.wholeChapter||section.value.paragraphs.some(p=>p.id===task.paragraphId);
        const scope=task.adoptedAt?current:createCitationView(project,refs,
          hasTarget?select(projected):[{...section,value:{...section.value,paragraphs:[{text}]}}],assets);
        return {text:render(text,scope,supp),references:references(scope,[text])};
      }
    };
  };
  const historical=(record,numbering)=>{
    const display=sections.map(e=>e.id===record.id?record:e);
    const scope=createCitationView(project,refs,numbering==='section'?[record]:display,assets);
    return record.value.paragraphs.map(p=>render(p.text,scope,scope.isSupplement(record))).join('\n\n');
  };
  return {render,forSection,historical,figs,numbers:view.numbers};
}
function ReferenceLink({reference,children}){
  const href=referenceUrl(reference);
  const [error,setError]=useState('');
  if(!href)return children;
  return <><a className="w-reference-link" href={href} title="在浏览器中打开原文" onClick={event=>{
    event.preventDefault();
    event.stopPropagation();
    api.writingOpenReference({doi:reference.doi,pmid:reference.pmid}).catch(e=>setError(errorText(e)));
  }}>{children}</a>{error&&<small role="alert">{error}</small>}</>;
}
function SectionReferences({entries,label='本节参考文献'}){
  if(!entries.length)return null;
  return <section className="w-section-references" aria-label={label}>
    <h3>参考文献 <small>{entries.length}</small></h3>
    <ol>{entries.map(({number,reference})=><li key={reference.doi} value={number}>
      <ReferenceLink reference={reference}>{referenceDetails(reference)}</ReferenceLink>
    </li>)}</ol>
  </section>;
}
export function WritingWorkbench({onClose,dataDir='',initialTarget=null}){
  const [projects,setProjects]=useState([]),[projectShelf,setProjectShelf]=useState('active'),[data,setData]=useState(null),[projectId,setProjectId]=useState(''),[view,setView]=useState('figures'),[sectionId,setSectionId]=useState(''),[paragraphId,setParagraphId]=useState(''),[side,setSide]=useState('ai'),[sideOpen,setSideOpen]=useState(true),[sideWidth,setSideWidth]=useState(360),[notice,setNotice]=useState(''),[busy,setBusy]=useState(''),[saveState,setSaveState]=useState('已保存'),[newProject,setNewProject]=useState(false),[projectTitle,setProjectTitle]=useState(''),[projectType,setProjectType]=useState('experimental'),[selectedAsset,setSelectedAsset]=useState(''),[unitId,setUnitId]=useState(''),[checks,setChecks]=useState(null),[showExport,setShowExport]=useState(false),[showSettings,setShowSettings]=useState(false),[showStyle,setShowStyle]=useState(false),[linkManager,setLinkManager]=useState(false),[purgeTarget,setPurgeTarget]=useState(null),[showSearch,setShowSearch]=useState(false),[searchQuery,setSearchQuery]=useState(''),[searchHits,setSearchHits]=useState([]),[recovery,setRecovery]=useState([]);
  const [numbering,setNumbering]=useState('section'),[resultsScope,setResultsScope]=useState('group');
  const [landing,setLanding]=useState(null),[committing,setCommitting]=useState(false);
  const workspace=useRef(null),commitLock=useRef(false),main=useRef(null);
  const shelfRef=useRef(projectShelf);shelfRef.current=projectShelf;
  const cache=useRef(null),active=useRef(''),pending=useRef(new Map()),pumping=useRef(false),saveTimer=useRef(null),failed=useRef(null),mounted=useRef(true),rootKey='paperdesk-writing:'+dataDir+':';
  const show=e=>setNotice(errorText(e));
  const list=async(shelf=shelfRef.current)=>{const rows=await api.writingList({archived:shelf==='archived',trash:shelf==='trash'});if(shelf===shelfRef.current)setProjects(rows);};
  const load=async(id)=>{const next=await api.writingGet(id);if(active.current!==id)return;for(const [key,item] of pending.current){if(item.projectId===id){const e=next.entities.find(e=>e.id===key);if(e)e.value={...e.value,...item.patch};}}cache.current=next;setData(next);return next;};
  const pump=async()=>{if(pumping.current)return;pumping.current=true;failed.current=null;setSaveState('正在保存…');try{while(pending.current.size){const [key,item]=pending.current.entries().next().value;pending.current.delete(key);try{const saved=await api.writingSave(item.projectId,key,item.patch,item.revision);const newer=pending.current.get(key);if(newer)newer.revision=saved.revision;if(active.current===item.projectId&&cache.current){cache.current={...cache.current,entities:cache.current.entities.map(e=>e.id===key?{...saved,value:{...saved.value,...(newer?.patch||{})}}:e)};if(mounted.current)setData(cache.current);}if(!pending.current.has(key)){localStorage.removeItem(rootKey+item.projectId+':'+key);await api.writingDraft(item.projectId,key,{editor:null});}}catch(e){const newer=pending.current.get(key);pending.current.set(key,{...item,patch:{...item.patch,...(newer?.patch||{})}});throw e;}}if(mounted.current)setSaveState('已保存');}catch(e){failed.current=e;if(mounted.current){setSaveState('保存失败 · 本机草稿已保留');show(e);}}finally{pumping.current=false;}};
  const flush=async()=>{clearTimeout(saveTimer.current);if(!pumping.current&&pending.current.size)await pump();while(pumping.current)await new Promise(r=>setTimeout(r,20));if(failed.current)throw failed.current;};
  const edit=(id,patch)=>{const p=active.current,e=cache.current?.entities.find(e=>e.id===id);if(!e||commitLock.current&&e.kind==='section')return;const queued=pending.current.get(id);const item={projectId:p,revision:queued?.revision||e.revision,patch:{...(queued?.patch||{}),...patch}};localStorage.setItem(rootKey+p+':'+id,JSON.stringify(item));api.writingDraft(p,id,{editor:item}).catch(show);pending.current.set(id,item);cache.current={...cache.current,entities:cache.current.entities.map(x=>x.id===id?{...x,value:{...x.value,...patch}}:x)};setData(cache.current);setSaveState('正在保存…');clearTimeout(saveTimer.current);saveTimer.current=setTimeout(pump,600);};
  const act=async(fn,label='处理中…')=>{setBusy(label);try{await flush();return await fn();}catch(e){show(e);return null;}finally{setBusy('');}};
  const open=async(id)=>{await flush();active.current=id;setProjectId(id);setView('figures');setSectionId('');setParagraphId('');setSelectedAsset('');setUnitId('');setChecks(null);const next=await load(id),restore=[];for(const [entityId,draft] of Object.entries(next?.drafts||{}))if(draft.editor)restore.push({key:rootKey+id+':'+entityId,...draft.editor});for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(key.startsWith(rootKey+id+':')&&!restore.some(x=>x.key===key)){try{restore.push({key,...JSON.parse(localStorage.getItem(key))});}catch{}}}setRecovery(restore);};
  useEffect(()=>{mounted.current=true;list().catch(show);return()=>{mounted.current=false;};},[projectShelf]);
  useEffect(()=>{if(initialTarget?.projectId)act(async()=>{await open(initialTarget.projectId);const e=cache.current?.entities.find(x=>x.id===initialTarget.entityId);if(e?.kind==='section'){setSectionId(e.id);setParagraphId(e.value.paragraphs[0]?.id||'');setSelectedAsset(e.value.assetId||'');setView('section');}else if(e?.kind==='reference')setView('references');else if(e?.value.assetId)setSelectedAsset(e.value.assetId);});},[initialTarget?.projectId,initialTarget?.entityId]);
  useEffect(()=>{let timer;const off=api.onEvent(e=>{if(e.type==='writingTask'&&e.projectId===active.current&&!timer){const p=e.projectId;timer=setTimeout(()=>{timer=null;load(p).catch(show);},150);}if(e.type==='syncStatus'&&e.status==='done'){list().catch(show);if(active.current)load(active.current).catch(show);}});return()=>{off();clearTimeout(timer);};},[]);
  const entities=data?.entities||[],project=entities.find(e=>e.kind==='project'),styleSamples=entities.filter(e=>e.kind==='asset'&&e.value.source==='paperdesk-style-reference-v1'),assets=entities.filter(e=>e.kind==='asset'&&!e.value.deleted&&e.value.source!=='paperdesk-style-reference-v1').sort((a,b)=>a.value.order-b.value.order||a.id.localeCompare(b.id)),section=entities.find(e=>e.id===sectionId),paragraph=section?.value.paragraphs.find(p=>p.id===paragraphId),currentAsset=assets.find(e=>e.value.assetId===(selectedAsset||section?.value.assetId)),tasks=entities.filter(e=>e.kind==='task'&&!e.value.deleted&&e.value.sectionId===sectionId).sort((a,b)=>b.updated-a.updated),running=entities.find(e=>e.kind==='task'&&['streaming','waiting'].includes(e.value.status)),renderer=citationRenderer(data);
  const sectionCitations=section?renderer.forSection(section,numbering):null;
  const sectionWords=section?.value.paragraphs.reduce((count,p)=>count+manuscriptWordCount(p.text),0)??0;
  const goto=(s,id)=>{
    const activeMain=assets.find(a=>a.value.type==='main'&&a.value.assetId===unitId)||
      assets.find(a=>a.value.type==='main');
    const next=id||(s==='results'?(activeMain?'result:'+activeMain.value.assetId:''):
      entities.find(e=>e.kind==='section'&&e.value.section===s&&(!e.value.assetId||assets.some(a=>a.value.assetId===e.value.assetId)))?.id);if(!next){setView('figures');setNotice('请先上传主图，再开始 Results 或 图例s。');return;}const target=entities.find(e=>e.id===next);if(s==='results')setUnitId(target?.value.assetId||'');if(s==='legends'){const asset=assets.find(a=>a.value.assetId===target?.value.assetId);setUnitId(asset?.value.type==='main'?asset.value.assetId:asset?.value.links.includes(unitId)?unitId:asset?.value.links[0]||'');}setSectionId(next);setParagraphId(target?.value.paragraphs[0]?.id||'');setSelectedAsset(target?.value.assetId||'');setView('section');setSide('ai');};
  useEffect(()=>{
    if(section&&!paragraph&&section.value.paragraphs.length)setParagraphId(section.value.paragraphs[0].id);
  },[section,paragraph]);
  workspace.current={projectId,sectionId,view};
  const locateSection=(targetSection,id)=>{
    if(active.current!==projectId||workspace.current.sectionId!==targetSection||workspace.current.view!=='section')return;
    if(id)setParagraphId(id);
    setLanding({projectId,sectionId:targetSection,id});
  };
  const [focusPanel,setFocusPanel]=useState(null);
  const openFinding=finding=>{
    const entity=entities.find(e=>e.id===finding.id);
    if(entity?.kind==='section'){
      goto(entity.value.section,entity.id);
      if(finding.paragraphId&&entity.value.paragraphs.some(p=>p.id===finding.paragraphId)){
        setParagraphId(finding.paragraphId);
        setLanding({projectId,sectionId:entity.id,id:finding.paragraphId});
      }
    }else if(entity?.kind==='project')setShowSettings(true);
    else if(finding.assetId||entity?.kind==='asset'||entity?.kind==='evidence'){
      const assetId=finding.assetId||entity.value.assetId;
      setSelectedAsset(assetId);setFocusPanel({assetId,label:finding.panel});
      setSide('evidence');setSideOpen(true);setView('figures');
    }else if(entity?.kind==='reference')setView('references');
  };
  const locate=(state)=>{
    const id=state?.receipt?.destinations[0]?.id;
    if(id||state?.receipt?.mode==='outline')locateSection(state.sectionId,id);
  };
  useLayoutEffect(()=>{
    if(!landing||landing.projectId!==projectId||landing.sectionId!==sectionId||view!=='section')return;
    const element=landing.id?document.getElementById('writing-paragraph-'+landing.id):main.current?.querySelector('[data-writing-outline]');
    if(!element)return;
    if(element instanceof HTMLDetailsElement)element.open=true;
    element.scrollIntoView({block:'start'});
    const timeout=setTimeout(()=>setLanding(current=>current===landing?null:current),2200);
    return()=>clearTimeout(timeout);
  },[landing,projectId,sectionId,view]);
  const saveSuggestion=(task,{insert=false,undo=false}={})=>{
    if(commitLock.current)return;
    commitLock.current=true;
    setCommitting(true);
    setNotice('');
    return act(async()=>{
      if(undo){
        const restored=await api.writingUndoAdoption(projectId,task.id);
        await load(projectId);
        if(active.current===projectId&&workspace.current.sectionId===restored.id)setNotice('已撤销本次写入，正文已恢复。');
        return;
      }
      await api.writingAdopt(projectId,task.id,{insert});
      const state=await api.writingAdoptionState(projectId,task.id);
      await load(projectId);
      locate(state);
    },undo?'正在恢复上一版本…':'正在写入正文…').finally(()=>{
      commitLock.current=false;
      setCommitting(false);
    });
  };
  const wholeChapter=['intro','discussion'].includes(section?.value.section);
  const chapterTools=['methods','abstract'].includes(section?.value.section);
  const batch=data?.batch,batchRunning=batch?.status==='running';
  const resultsUnit=section?.value.section==='results';
  const hasSectionText=section?.value.paragraphs.some(p=>p.text.trim());
  const runWriting=({action,paragraphId:requestedId,instruction,wholeUnit=false,...options}={})=>{
    setNotice('');
    setSide('ai');setSideOpen(true);
    const isChapter=(wholeChapter&&['draft','revise'].includes(action)||(resultsUnit||chapterTools)&&wholeUnit&&['draft','revise','polish'].includes(action));
    const target=isChapter?section.value.paragraphs[0]:
      section.value.paragraphs.find(p=>p.id===(requestedId||paragraphId));
    if(!target){show('原段落已删除。请选择当前段落后再生成。');return;}
    const empty=isChapter?!hasSectionText:!target.text.trim();
    return act(async()=>{
      let task;
      try{
        const draft=instruction===undefined?await api.writingDraft(projectId,sectionId):null;
        task=await api.writingRun(projectId,{...options,sectionId,paragraphId:target.id,
          action:isChapter&&hasSectionText&&action==='draft'?'revise':action,instruction:instruction??draft?.instruction??'',
          direct:!options.repairCitations&&action==='draft'&&empty,wholeChapter:isChapter});
      }finally{await load(projectId);}
      if(task.value.adoptedAt)locate(await api.writingAdoptionState(projectId,task.id));
    },options.repairCitations?'正在修正引文…':isChapter&&!resultsUnit?'正在结合稿件检索文献并撰写…':'正在根据资料撰写…');
  };
  const generateText=()=>runWriting({action:(chapterTools?hasSectionText:paragraph?.text.trim())?'revise':'draft',wholeUnit:chapterTools});
  const runResults=action=>runWriting({
    action:action==='polish'?'polish':(resultsScope==='paragraph'?paragraph?.text.trim():hasSectionText)?'revise':'draft',
    wholeUnit:resultsScope!=='paragraph',
    mainOnly:resultsScope==='main'
  });
  const startBatch=mode=>act(async()=>{
    await api.writingBatchStart(projectId,mode);
    await load(projectId);
  });
  const removeParagraph=id=>{
    const remaining=section.value.paragraphs.filter(p=>p.id!==id);
    const paragraphs=remaining.length?remaining:[{id:crypto.randomUUID(),text:''}];
    edit(sectionId,{paragraphs});
    if(paragraphId===id)setParagraphId(paragraphs[0].id);
  };
  const currentFigure=assets.find(a=>a.value.assetId===section?.value.assetId),unitMain=assets.find(a=>a.value.type==='main'&&a.value.assetId===(section?.value.section==='results'?section.value.assetId:unitId||((currentFigure?.value.type==='main'?currentFigure.value.assetId:currentFigure?.value.links?.[0])||''))),relatedSupp=assets.filter(a=>a.value.type==='supp'&&unitMain&&a.value.links.includes(unitMain.value.assetId));
  const upload=async(type,links=[])=>act(async()=>{const r=await api.writingChooseUpload(projectId,type,links);if(r){await load(projectId);setNotice(`已导入 ${r.added.length} 份；重复 ${r.duplicates.length} 份${r.errors.length?'；失败：'+r.errors.map(x=>x.name+'：'+x.error).join('；'):''}`);}},'正在生成图件预览与索引…');
  const changeProject=(item,patch)=>act(async()=>{const current=cache.current?.projectId===item.projectId?cache.current.entities.find(e=>e.id==='project'):null;await api.writingSave(item.projectId,'project',patch,current?.revision||item.revision);if(active.current===item.projectId){active.current='';setProjectId('');setData(null);}await list();setNotice(patch.deleted===true?'稿件已移入回收站，可随时恢复。':patch.deleted===false?'稿件已恢复。':patch.archived?'稿件已归档。':'稿件已从归档恢复。');});
  const close=()=>act(async()=>{await list();onClose();});
  const token=t=>{if(!section||!paragraph){show('请先选择一个正文段落');return;}const paragraphs=section.value.paragraphs.map(p=>p.id===paragraphId?{...p,text:p.text+(p.text?' ':'')+t}:p);edit(sectionId,{paragraphs});};
  const move=(a,delta)=>{const same=assets.filter(x=>x.value.type===a.value.type),n=same.indexOf(a),other=same[n+delta];if(!other)return;edit(a.id,{order:other.value.order});edit(other.id,{order:a.value.order});};
  const resized=e=>{const start=e.clientX,width=sideWidth;const onMove=x=>setSideWidth(Math.max(300,Math.min(600,width+start-x.clientX)));const stop=()=>{window.removeEventListener('pointermove',onMove);window.removeEventListener('pointerup',stop);};window.addEventListener('pointermove',onMove);window.addEventListener('pointerup',stop);};
  return <div className="writing-app" role="dialog" aria-label="文章写作工作台" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();e.stopPropagation();if(!projectId)return;const paths=Array.from(e.dataTransfer.files).map(f=>api.filePath(f));if(paths.length)act(async()=>{const r=await api.writingImport(projectId,{paths,type:view==='materials'?'material':'main'});await load(projectId);setNotice(`导入 ${r.added.length}，重复 ${r.duplicates.length}${r.errors.length?'；'+r.errors.map(x=>x.error).join('；'):''}`);},'正在导入…');}}>
    <header className="writing-header"><button className="w-icon" title="返回文献阅读" onClick={close}><ArrowLeft size={20}/></button><div className="w-brand"><FileText size={22}/><strong>PaperDesk <small>写作</small></strong></div><select aria-label="切换稿件" value={projectId} onChange={e=>{const id=e.target.value;act(()=>open(id));}}><option value="" disabled>选择一篇稿件</option>{projects.filter(p=>projectShelf!=='trash'||p.projectId===projectId).map(p=><option key={p.projectId} value={p.projectId}>{p.value.title}</option>)}</select><button title="新建稿件" aria-label="新建稿件" className="w-icon" onClick={()=>setNewProject(true)}><Plus size={19}/></button><span className="w-save" role="status">{saveState}</span>{project&&<><label className="w-style">引文<select aria-label="稿件引文样式" value={project.value.citationStyle} onChange={e=>edit('project',{citationStyle:e.target.value})}><option value="numeric">数字 [1]</option><option value="superscript">数字上标 ¹</option><option value="author-year">作者-年份 (Smith et al., 2024)</option></select></label><button className="w-primary" onClick={()=>{setView('figures');upload('main');}}><Upload size={17}/>上传图片</button><button className="w-outline" onClick={()=>act(async()=>{setChecks(await api.writingAudit(projectId));setView('audit');})}><Check size={17}/>整稿检查</button><button className="w-outline" onClick={()=>setShowExport(true)}><Download size={17}/>导出 Word</button></>}</header>
    {!!notice&&<div className={'w-notice '+(/稿件已移入|稿件已恢复|稿件已归档|稿件已从归档恢复/.test(notice)?'success':'')} role="alert"><AlertCircle size={17}/><span>{notice}</span><button className="w-icon" aria-label="关闭提示" onClick={()=>setNotice('')}><X size={17}/></button></div>}
    {!batchRunning&&(busy||running)&&<div className="w-progress" role="status"><span className="w-spin"/>{running?.value.retryReason||busy||'AI 正在生成正文…'}</div>}
    {batchRunning&&<div className="w-progress" role="status"><span className="w-spin"/>
      批量写作 · {batch.items.filter(item=>['ready','written','failed'].includes(item.status)).length}/{batch.items.length}
      {batch.items.find(item=>item.status==='running')?.label&&' · '+batch.items.find(item=>item.status==='running').label}
    </div>}
    {!project?<main className="w-projects"><div className="w-project-head"><div><h1>我的稿件</h1><p>管理你的写作项目，继续完成每一篇研究。</p></div><button className="w-primary" onClick={()=>setNewProject(true)}><Plus size={18}/>新建稿件</button></div><div className="w-project-tabs" role="tablist" aria-label="稿件管理">{[['active','全部稿件'],['archived','已归档'],['trash','回收站']].map(([id,label])=><button role="tab" aria-selected={projectShelf===id} key={id} onClick={()=>setProjectShelf(id)}>{label}</button>)}</div>{!projects.length?<div className="w-project-empty"><FileText size={30}/><h2>{projectShelf==='trash'?'回收站是空的':projectShelf==='archived'?'暂无归档稿件':'还没有稿件'}</h2><p>{projectShelf==='trash'?'删除的稿件可以在这里恢复。':projectShelf==='archived'?'归档的稿件会显示在这里。':'创建项目后，上传图件即可开始写作。'}</p>{projectShelf==='active'&&<button className="w-outline" onClick={()=>setNewProject(true)}><Plus size={16}/>新建稿件</button>}</div>:<div className="w-project-grid">{projects.map(p=><article className="w-project-card" key={p.projectId}><button className="w-project-open" disabled={projectShelf==='trash'&&p.heads.length<2} onClick={()=>act(async()=>{await open(p.projectId);if(p.heads.length>1)setSide('history');})} aria-label={'打开稿件 '+p.value.title}><span className="w-project-icon"><FileText size={22}/></span><h2>{p.value.title}</h2><p>{{experimental:'基础实验',omics:'组学 / 生信',clinical:'临床研究',general:'通用 / 多学科'}[p.value.type]}</p><small>更新于 {new Date(p.updated).toLocaleString('zh-CN')}</small>{p.heads.length>1&&<span className="w-warning">存在同步冲突，点击查看历史</span>}</button><div className="w-project-actions">{projectShelf==='trash'?<><button title={'恢复稿件 '+p.value.title} aria-label={'恢复稿件 '+p.value.title} onClick={()=>changeProject(p,{deleted:false})}><RotateCcw size={16}/>恢复</button><button className="w-delete" aria-label={'永久删除稿件 '+p.value.title} onClick={()=>setPurgeTarget(p)}><Trash2 size={16}/>永久删除</button></>:<><button title={(p.value.archived?'取消归档 ':'归档 ')+p.value.title} onClick={()=>changeProject(p,{archived:!p.value.archived})}><Archive size={16}/>{p.value.archived?'取消归档':'归档'}</button><button className="w-delete" title={'删除稿件 '+p.value.title} aria-label={'删除稿件 '+p.value.title} onClick={()=>changeProject(p,{deleted:true})}><Trash2 size={16}/>删除</button></>}</div></article>)}</div>}</main>:<div className={'writing-layout '+(!sideOpen?'w-focus':'')} style={{'--w-side':sideWidth+'px'}}>
      <nav className="writing-nav" aria-label="稿件模块"><span className="w-eyebrow">当前稿件</span><h2 title={project.value.title}>{project.value.title}</h2><button className={view==='figures'?'active':''} onClick={()=>setView('figures')}><Image size={18}/>主图与补充图<span>{assets.filter(a=>a.value.type!=='material').length}</span></button><button className={view==='materials'?'active':''} title="结果表与方法资料" onClick={()=>setView('materials')}><FolderOpen size={18}/>结果与方法</button><button aria-label="写作风格范文" onClick={()=>setShowStyle(true)}><BookOpen size={18}/>风格范文<span>{styleSamples.filter(a=>!a.value.deleted&&a.value.styleEnabled).length||''}</span></button><span className="w-nav-label">章节写作</span>{['results','methods','intro','discussion','abstract'].map(s=><button key={s} className={view==='section'&&(section?.value.section===s||s==='results'&&section?.value.section==='legends')?'active':''} onClick={()=>goto(s)}><FileText size={17}/>{s==='results'?'结果与图例':labels[s]}</button>)}<span className="w-nav-label">依据与输出</span><button className={view==='references'?'active':''} onClick={()=>setView('references')}><BookOpen size={18}/>参考文献<span>{new Set(entities.filter(e=>e.kind==='reference'&&!e.value.deleted).map(e=>e.value.doi)).size}</span></button><button className={view==='terms'?'active':''} onClick={()=>setView('terms')}><Layers size={18}/>术语表</button><button onClick={()=>setShowSearch(true)}><Search size={18}/>搜索本稿件</button><div className="w-nav-bottom"><button onClick={()=>setShowSettings(true)}><Settings size={17}/>稿件设置</button><button onClick={()=>changeProject(project,{archived:!project.value.archived})}><Archive size={17}/>{project.value.archived?'恢复稿件':'归档稿件'}</button><button className="w-delete" onClick={()=>changeProject(project,{deleted:true})}><Trash2 size={17}/>删除稿件</button><small>本地保存 · 每篇稿件独立<br/>自动同步沿用设置（默认30分钟）</small></div></nav>
      <main ref={main} className="writing-main">
        {saveState.startsWith('保存失败')&&<div className="w-recovery"><strong>输入已保存在本机草稿，当前版本尚未写入。</strong><p>可保留输入并载入最新版本，先在历史中处理冲突，再从草稿恢复。</p><button className="w-outline" onClick={async()=>{const drafts=[];for(const [id,item] of pending.current){drafts.push({key:rootKey+projectId+':'+id,...item});await api.writingDraft(projectId,id,{suspend:true});}pending.current.clear();failed.current=null;clearTimeout(saveTimer.current);await load(projectId);setRecovery(drafts);setSaveState('已载入最新版本 · 草稿可恢复');}}>保留草稿并载入最新版本</button></div>}
        {recovery.length>0&&<div className="w-recovery"><strong>发现未完成保存的本机输入</strong>{recovery.map(item=><details key={item.key}><summary>{item.key.split(projectId+':')[1]}</summary><pre>{JSON.stringify(item.patch,null,2)}</pre><button onClick={()=>{const id=item.key.split(projectId+':')[1];edit(id,item.patch);setRecovery(r=>r.filter(x=>x.key!==item.key));}}>恢复到当前版本（历史保留）</button><button onClick={()=>{localStorage.removeItem(item.key);api.writingDraft(projectId,item.key.split(projectId+':')[1],{editor:null}).catch(show);setRecovery(r=>r.filter(x=>x.key!==item.key));}}>保留服务器版本</button></details>)}</div>}
        {['figures','materials'].includes(view)&&<><div className="w-page-title"><div><h1>{view==='figures'?'主图与补充图':'结果表与方法资料'}</h1><p>{view==='figures'?'上传完整组合图；每张主图默认对应一个 结果小节。补图显式关联，不会自动混入其他稿件。':'保存 CSV / XLSX 结果表、TXT 方法记录或 PDF 全文。章节内复用这些来源。'}</p></div><div className="w-actions">{view==='figures'?<><button className="w-primary" onClick={()=>upload('main')}><Upload size={17}/>上传主图</button><button className="w-outline" onClick={()=>upload('supp')}><Plus size={17}/>上传补充图</button><button className="w-quiet" onClick={()=>upload('reference')}>添加参考图</button></>:<button className="w-primary" onClick={()=>upload('material')}><Upload size={17}/>导入资料</button>}</div></div><div className="w-upload-hint">{view==='figures'?'支持 PNG、JPEG、WebP、TIFF、PDF、SVG；保留原件。按研究内容勾选主图与补图的对应关系；可用 ↑↓ 调整图号，不会改变已有关系。':'支持 TXT、CSV、XLSX、PDF；文字提取最多20万字符，PDF最多200页。更长资料请拆分后导入。'}</div>
          {!assets.filter(a=>(a.value.type==='material')===(view==='materials')).length&&<div className="w-empty"><Image size={42}/><h3>{view==='figures'?'先上传自己的研究图':'还没有研究资料'}</h3><p>也可以将文件拖入此区域。请核对顶部的稿件名称。</p></div>}
          {['main','supp','reference','material'].filter(t=>(t==='material')===(view==='materials')).map(type=><section key={type} className="w-asset-section"><h3>{{main:'主图',supp:'补充图',reference:'参考图（非原创结果）',material:'研究资料'}[type]} <small>{assets.filter(a=>a.value.type===type).length}</small></h3><div className="w-asset-grid">{assets.filter(a=>a.value.type===type).map(a=><article key={a.id} className={'w-asset-card '+(selectedAsset===a.value.assetId?'selected':'')}><button className="w-asset-preview" onClick={()=>{setSelectedAsset(a.value.assetId);setSide('evidence');setSideOpen(true);}}>{a.value.url?<img src={a.value.url} alt={a.value.name}/>:<FileText size={48}/>}</button><div className="w-asset-info"><strong>{renderer.figs[a.value.assetId]||'资料'}</strong><span title={a.value.name}>{a.value.name}</span>{type==='supp'&&<details className="w-links"><summary>关联主图 · {a.value.links.length?`已关联 ${a.value.links.length} 张`:'尚未关联'}</summary><p>勾选补图实际支持的主图，可多选；文件名与编号不会自动匹配。</p>{assets.filter(x=>x.value.type==='main').map(x=><label className="w-link-option" key={x.id}><input type="checkbox" aria-label={'关联 '+renderer.figs[x.value.assetId]+' 到 '+renderer.figs[a.value.assetId]} checked={a.value.links.includes(x.value.assetId)} onChange={e=>edit(a.id,{links:e.target.checked?[...new Set([...a.value.links,x.value.assetId])]:a.value.links.filter(id=>id!==x.value.assetId)})}/>{x.value.url&&<img src={x.value.url} alt=""/>}<span>{renderer.figs[x.value.assetId]}<small title={x.value.name}>{x.value.name}</small></span></label>)}</details>}{type==='reference'&&<input aria-label="参考图来源" placeholder="填写 DOI 或出处" value={a.value.source} onChange={e=>edit(a.id,{source:e.target.value})}/>}<div className="w-actions"><button title="打开原件" onClick={()=>act(()=>api.writingOpenAsset(projectId,a.value.assetId))}><FolderOpen size={16}/>原件</button>{type==='main'&&<button onClick={()=>goto('results','result:'+a.value.assetId)}>撰写结果 <ChevronRight size={15}/></button>}{['main','supp'].includes(type)&&<button onClick={()=>goto('legends','legend:'+a.value.assetId)}>写图例</button>}<button className="w-icon" title="上移图号" onClick={()=>move(a,-1)}><ChevronUp size={16}/></button><button className="w-icon" title="下移图号" onClick={()=>move(a,1)}><ChevronDown size={16}/></button><button className="w-icon" title="移除图件（可恢复）" onClick={()=>edit(a.id,{deleted:true})}><Trash2 size={16}/></button></div></div></article>)}</div></section>)}
          <details className="w-removed"><summary>已移除的素材（可恢复）</summary>{entities.filter(e=>e.kind==='asset'&&e.value.deleted).map(e=><div key={e.id}>{e.value.name}<button onClick={()=>edit(e.id,{deleted:false})}><RotateCcw size={15}/>恢复</button></div>)}</details></>}
        {view==='section'&&section&&<><div className="w-page-title"><div><h1>{labels[section.value.section]}</h1><p>{hints[section.value.section]}</p></div><button className="w-icon" title={sideOpen?'收起协作面板':'展开协作面板'} onClick={()=>setSideOpen(x=>!x)}>{sideOpen?<PanelRightClose size={21}/>:<PanelRightOpen size={21}/>}</button></div>
          {['results','legends'].includes(section.value.section)&&<><div className="w-units" aria-label="主图写作单元">{assets.filter(a=>a.value.type==='main').map(a=><button key={a.id} className={unitMain?.value.assetId===a.value.assetId?'active':''} onClick={()=>goto('results','result:'+a.value.assetId)}>{renderer.figs[a.value.assetId]}</button>)}<button className="w-quiet" onClick={()=>upload('main')}><Plus size={15}/>主图</button></div>
          {unitMain?<><div className="w-source-strip"><span><Layers size={16}/>{renderer.figs[unitMain.value.assetId]} + {relatedSupp.map(a=>renderer.figs[a.value.assetId]).join('、')||'暂无关联补图'}</span><button onClick={()=>upload('supp',[unitMain.value.assetId])}><Plus size={15}/>添加关联补图</button><button onClick={()=>setLinkManager(true)}>管理关联</button></div><div className="w-writing-parts" aria-label="结果与图例"><button className={section.value.section==='results'?'active':''} onClick={()=>goto('results','result:'+unitMain.value.assetId)}>结果正文</button>{[unitMain,...relatedSupp].map(a=><button key={a.id} className={section.value.section==='legends'&&section.value.assetId===a.value.assetId?'active':''} onClick={()=>goto('legends','legend:'+a.value.assetId)}>{renderer.figs[a.value.assetId]} 图例</button>)}</div></>:<p className="w-muted">此补图尚未关联主图，可在图件管理中添加关联。当前图例仍可单独编辑。</p>}</>}
          <details className="w-prep w-compact-prep" data-writing-outline><summary>资料与大纲（可选）</summary><label>本节资料与思路<textarea aria-label="本节资料与思路" rows={3} placeholder="写下研究背景、观察结果或希望强调的思路…" value={section.value.notes} onChange={e=>edit(sectionId,{notes:e.target.value})}/></label><details><summary>章节大纲 <span className={'w-badge '+(section.value.outlineApproved?'confirmed':'')}>{section.value.outlineApproved?'已确认':'可选'}</span></summary><textarea aria-label="章节大纲" rows={3} value={section.value.outline} placeholder="可填写希望强调的故事线，AI 会结合图件和资料起草。" onChange={e=>edit(sectionId,{outline:e.target.value,outlineApproved:false})}/><button className="w-outline" disabled={!section.value.outline.trim()||!!busy} onClick={()=>edit(sectionId,{outlineApproved:true})}><Check size={16}/>确认大纲</button></details><button title="核对当前事实与引用后确认复核" onClick={()=>act(async()=>{await api.writingMarkReviewed(projectId,sectionId);await load(projectId);})}><Check size={15}/>标记依据已复核</button></details>
          {resultsUnit&&<div className="w-results-tools" aria-label="结果写作操作">
            <div className="w-results-scope" role="group" aria-label="写作范围">
              {[['group','主图和补图'],['main','仅主图'],['paragraph','当前段']].map(([key,label])=>
                <button type="button" key={key} aria-pressed={resultsScope===key} onClick={()=>setResultsScope(key)}>{label}</button>
              )}
            </div>
            <button className="w-primary" disabled={!!busy||!!running||batchRunning} onClick={()=>runResults('write')}><Sparkles size={16}/>AI 写作</button>
            <button className="w-outline" disabled={!!busy||!!running||batchRunning||!(resultsScope==='paragraph'?paragraph?.text.trim():hasSectionText)} onClick={()=>runResults('polish')}>润色</button>
            <button className="w-outline w-write-all" disabled={!!busy||!!running||batchRunning} onClick={()=>startBatch(batch?.status==='paused'?'resume':'start')}>
              {batch?.status==='paused'?'继续批量写作':'写所有主图'}
            </button>
          </div>}
          {resultsUnit&&batch&&<details className="w-batch-status">
            <summary>{batchRunning?'批量进度':batch.status==='paused'?'批量写作已暂停':'批量写作记录'} · {batch.items.filter(item=>['written','ready'].includes(item.status)).length}/{batch.items.length} 张已生成{batch.items.some(item=>item.status==='failed')&&' · 有失败项'}</summary>
            {batch.error&&batch.status==='paused'&&<p role="alert">{batch.error}</p>}
            <ul>{batch.items.map(item=><li key={item.sectionId}>
              <button onClick={()=>{goto('results',item.sectionId);setSide('ai');setSideOpen(true);}}>{item.label}</button>
              <span>{{written:'已写入',ready:'草稿待采纳',failed:item.error,running:'生成中',pending:'排队中'}[item.status]}</span>
            </li>)}</ul>
            {batch.status==='done'&&batch.items.some(item=>item.status==='failed')&&<button className="w-outline" disabled={!!busy||!!running} onClick={()=>startBatch('retry')}>重试失败项</button>}
          </details>}
          <div className="w-editor-title"><h3>{section.value.section==='legends'?'图例段落':'正文段落'} <small>{!hasSectionText&&section.value.paragraphs.length===1?0:section.value.paragraphs.length} 段</small></h3><span className="w-word-count" aria-label="正文词数">{sectionWords} 英文词{section.value.section==='intro'?' · 常规目标 '+introTargetLabel:''}</span>{sectionCitations.references.length>0&&<select className="w-citation-numbering" aria-label="引文编号视图" title="全文编号按导出顺序显示" value={numbering} onChange={e=>setNumbering(e.target.value)}><option value="section">本节编号</option><option value="manuscript">全文编号</option></select>}{resultsUnit?null:wholeChapter?(!sideOpen||side!=='ai')&&<button className="w-outline" onClick={()=>{setSide('ai');setSideOpen(true);}}><Sparkles size={16}/>AI 协作</button>:
          <button className="w-primary" disabled={!paragraph||!!running||!!busy||batchRunning} onClick={generateText}><Sparkles size={16}/>{chapterTools?(hasSectionText?'AI 重写本节':'AI 起草本节'):paragraph?.text.trim()?'AI 生成修改建议':'AI 写入正文'}</button>}<button disabled={committing} onClick={()=>act(async()=>{const s=await api.writingNewParagraph(projectId,sectionId);await load(projectId);setParagraphId(s.value.paragraphs.at(-1).id);})}><Plus size={16}/>添加段落</button>{section.value.section==='methods'&&section.value.paragraphs.some(p=>/\[\s*TO\s+CONFIRM\b/i.test(p.text))&&<button className="w-outline" onClick={()=>{
            const paragraphs=section.value.paragraphs.map(p=>({...p,text:stripMethodPlaceholders(p.text)}));
            edit(sectionId,{paragraphs});
          }}>清理旧占位</button>}</div>
          <div className="w-paragraphs">{section.value.paragraphs.map((p,i)=><article key={p.id} id={'writing-paragraph-'+p.id} className={'w-paragraph '+(paragraphId===p.id?'selected':'')+(landing?.id===p.id?' w-written':'')} onClick={()=>setParagraphId(p.id)}><div className="w-paragraph-bar"><span>¶ {String(i+1).padStart(2,'0')}</span><div><button title="复制段落" onClick={()=>api.copyText(sectionCitations.render(p.text))}><Copy size={15}/></button><button title="上移段落" disabled={!i||committing} onClick={()=>{const next=[...section.value.paragraphs];[next[i-1],next[i]]=[next[i],next[i-1]];edit(sectionId,{paragraphs:next});}}><ChevronUp size={16}/></button><button title="删除段落（可从历史恢复）" disabled={committing||section.value.paragraphs.length===1&&!p.text} onClick={e=>{e.stopPropagation();removeParagraph(p.id);}}><Trash2 size={15}/></button></div></div><ManuscriptEditor value={p.text} readOnly={committing} label={'正文段落 '+(i+1)} render={sectionCitations.render} onFocus={()=>setParagraphId(p.id)} onChange={text=>edit(sectionId,{paragraphs:section.value.paragraphs.map(x=>x.id===p.id?{...x,text}:x)})}/>{p.text&&<details><summary>格式与引文预览</summary><div className="w-prose"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{img:()=>null,a:({children})=><span>{children}</span>}}>{sectionCitations.render(p.text)}</ReactMarkdown></div></details>}</article>)}</div>
          <SectionReferences entries={sectionCitations.references}/></>}
        {view==='references'&&<ReferenceWorkspace projectId={projectId} project={project} entities={entities} renderer={renderer} act={act} reload={()=>load(projectId)} edit={edit} insert={token} busy={!!busy||!!running||batchRunning} goToSection={(id,number)=>{const e=entities.find(item=>item.id===id);if(e){goto(e.value.section,id);const p=e.value.paragraphs[number-1];if(p)locateSection(id,p.id);}}} onWrite={()=>{if(sectionId)setView('section');else goto('intro');}}/>}
        {view==='terms'&&<TermWorkspace entities={entities} edit={edit} busy={!!busy} collect={()=>act(async()=>{await api.writingCollectTerms(projectId);await load(projectId);})} add={v=>act(async()=>{await api.writingNewTerm(projectId,v);await load(projectId);})}/>}
        {view==='audit'&&<ManuscriptReview key={projectId} projectId={projectId} checks={checks} busy={!!busy||!!running||batchRunning}
          refresh={()=>act(async()=>setChecks(await api.writingAudit(projectId)))}
          run={()=>act(async()=>{await api.writingReview(projectId);setChecks(await api.writingAudit(projectId));},'正在进行整稿核对…')}
          complete={id=>act(async()=>{const report=await api.writingCompleteFigures(projectId,id);await load(projectId);setChecks(await api.writingAudit(projectId));return report;},'正在补写图例和证据…')}
          stop={()=>api.writingCancel(projectId).catch(show)} openFinding={openFinding} entities={entities}/>}
      </main>
      {sideOpen&&<><div className="w-resizer" role="separator" aria-label="调整协作面板宽度" aria-orientation="vertical" onPointerDown={resized}><GripVertical size={13}/></div><aside className="writing-assistant"><div className="w-side-tabs">{[['evidence','证据',Layers],['references','引文',BookOpen],['ai','AI 协作',Sparkles],['history','历史',History]].map(([id,name,Icon])=><button key={id} className={side===id?'active':''} onClick={()=>setSide(id)}><Icon size={16}/>{name}</button>)}</div><div className="w-side-content">
        {view!=='section'&&<div className="w-context"><span>当前稿件</span><strong>{project.value.title}</strong></div>}
        {side==='evidence'&&<EvidencePanel assets={view==='section'&&['results','legends'].includes(section?.value.section)?assets.filter(a=>unitMain?(a.value.assetId===unitMain.value.assetId||(a.value.type==='supp'&&a.value.links.includes(unitMain.value.assetId))):a.value.assetId===section.value.assetId):assets} entities={entities} currentAsset={currentAsset} focusPanel={focusPanel} projectId={projectId} renderer={renderer} edit={edit} select={setSelectedAsset} insert={token} act={act} reload={()=>load(projectId)} notice={show}/>}
        {side==='references'&&<><h3>插入已确认论据</h3><p className="w-muted">选择正文段落后插入引用；所有章节共享当前稿件的格式。</p>{entities.filter(e=>e.kind==='reference'&&usable(e.value,project.value)).map(e=><div className="w-card" key={e.id}><strong><ReferenceLink reference={e.value}>{e.value.title}</ReferenceLink></strong><p>{e.value.claim}</p><small>{e.value.scope==='fulltext'?'全文定位':'仅摘要'} · {e.value.locator}</small><button className="w-outline" onClick={()=>token('{{cite:'+e.value.refId+'}}')}>插入当前段落</button></div>)}<button className="w-outline" onClick={()=>setView('references')}><Search size={16}/>检索与核验文献</button></>}
        {side==='ai'&&<AIPanel key={projectId+':'+sectionId} projectId={projectId} section={view==='section'?section:null} paragraph={paragraph} tasks={tasks} removedTasks={entities.filter(e=>e.kind==='task'&&e.value.deleted&&e.value.sectionId===sectionId)} running={running} batchRunning={batchRunning} busy={busy} act={act} reload={()=>load(projectId)} edit={edit} citations={sectionCitations} notice={show} run={runWriting} saveSuggestion={saveSuggestion} locate={locate} onLocateSaved={()=>locateSection(sectionId,section.value.paragraphs[0]?.id)} onOpenHistory={()=>setSide('history')} evidenceVersion={entities.filter(e=>e.kind!=='task').map(e=>e.revision+e.heads.length).join(',')} onOpenStyle={()=>setShowStyle(true)} onOpenReferences={()=>setView('references')}/>}
        {side==='history'&&<HistoryPanel key={projectId+sectionId} projectId={projectId} entities={entities} entity={view==='section'?section:(currentAsset||project)} reload={()=>load(projectId)} act={act} renderVersion={record=>renderer.historical(record,numbering)}/>}
      </div></aside></>}
    </div>}
    {linkManager&&section&&unitMain&&<WDialog title={'管理 '+(renderer.figs[unitMain.value.assetId]||'主图')+' 的补充图'} close={()=>setLinkManager(false)}><p>勾选实际支持这张主图的补充图。关联仅由你选择，软件不会根据文件名推测对应关系。</p><div className="w-link-manager">{assets.filter(a=>a.value.type==='supp').length?assets.filter(a=>a.value.type==='supp').map(a=><label className="w-link-option" key={a.id}><input type="checkbox" aria-label={'关联 '+renderer.figs[a.value.assetId]+' 到 '+renderer.figs[unitMain.value.assetId]} checked={a.value.links.includes(unitMain.value.assetId)} onChange={e=>edit(a.id,{links:e.target.checked?[...new Set([...a.value.links,unitMain.value.assetId])]:a.value.links.filter(id=>id!==unitMain.value.assetId)})}/>{a.value.url&&<img src={a.value.url} alt=""/>}<span>{renderer.figs[a.value.assetId]}<small title={a.value.name}>{a.value.name}</small></span></label>):<p>尚未上传补充图。可在图件页上传，或关闭后点击“添加关联补图”。</p>}</div><button className="w-primary" onClick={()=>setLinkManager(false)}>完成</button></WDialog>}
    {purgeTarget&&<WDialog title="永久删除稿件" close={()=>setPurgeTarget(null)}><p className="w-purge-warning">此操作无法撤销。将永久删除此设备上的稿件正文、图件、引用与历史。</p><p>已同步到 WebDAV 的历史和其他设备上的副本不会被自动清除；当前数据目录后续同步时也不会重新导入该稿件。已有的外部备份不受影响。</p><p>即将删除：<strong>{purgeTarget.value.title}</strong></p><div className="w-actions"><button className="w-outline" onClick={()=>setPurgeTarget(null)}>取消</button><button className="w-danger" onClick={()=>act(async()=>{await api.writingPurge(purgeTarget.projectId);const prefix=rootKey+purgeTarget.projectId+':';for(const key of Object.keys(localStorage))if(key.startsWith(prefix))localStorage.removeItem(key);setPurgeTarget(null);await list();setNotice('已永久删除此设备上的稿件。');},'正在删除本机稿件…')}>确认永久删除本机稿件</button></div></WDialog>}
    {newProject&&<WDialog title="新建稿件" close={()=>setNewProject(false)}><form onSubmit={e=>{e.preventDefault();act(async()=>{const p=await api.writingCreate({title:projectTitle,type:projectType});setNewProject(false);setProjectTitle('');setProjectShelf('active');await list('active');await open(p.projectId);});}}><label>稿件名称<input autoFocus aria-label="稿件名称" value={projectTitle} onChange={e=>setProjectTitle(e.target.value)} required maxLength={300}/></label><label>研究类型<select value={projectType} onChange={e=>setProjectType(e.target.value)}><option value="experimental">基础实验</option><option value="omics">组学 / 生物信息学</option><option value="clinical">临床研究</option><option value="general">通用 / 其他学科（跨学科 Crossref）</option></select></label><p>英文正文 + 中文协作。图件和资料可在项目创建后逐步加入。</p><button className="w-primary" type="submit" disabled={!!busy}>创建独立写作项目</button></form></WDialog>}
      {showStyle&&project&&<WDialog title="写作风格范文" close={()=>setShowStyle(false)}><p>为当前稿件添加一篇或多篇含可选文字的 PDF。写作时会将每篇至多 6000 字符的章节片段发送给所选 AI 服务，只借鉴组织和表达，不作为研究证据或参考文献。每次最多启用 8 篇；范文及选择随稿件同步。</p><div className="w-actions"><button className="w-primary" onClick={()=>upload('style')}><Upload size={16}/>上传 PDF 范文</button></div>{styleSamples.filter(a=>!a.value.deleted).length?styleSamples.filter(a=>!a.value.deleted).map(a=><div className="w-style-sample" key={a.id}><label><input type="checkbox" aria-label={'启用范文 '+a.value.name} checked={!!a.value.styleEnabled} onChange={e=>edit(a.id,{styleEnabled:e.target.checked})}/><span title={a.value.name}>{a.value.name}</span></label><button onClick={()=>act(()=>api.writingOpenAsset(projectId,a.value.assetId))}>打开</button><button aria-label={'移除范文 '+a.value.name} onClick={()=>edit(a.id,{deleted:true})}>移除</button></div>):<p>尚未添加范文。未添加时使用 PaperDesk 默认科研写作规范。</p>}{styleSamples.some(a=>a.value.deleted)&&<details><summary>已移除范文（可恢复）</summary>{styleSamples.filter(a=>a.value.deleted).map(a=><div className="w-style-sample" key={a.id}><span>{a.value.name}</span><button onClick={()=>edit(a.id,{deleted:false,styleEnabled:false})}>恢复</button></div>)}</details>}</WDialog>}
    {showSettings&&project&&<WDialog title="稿件设置" close={()=>setShowSettings(false)}><label>稿件名称<input value={project.value.title} onChange={e=>edit('project',{title:e.target.value})}/></label><label>引文样式<select aria-label="设置稿件引文样式" value={project.value.citationStyle} onChange={e=>edit('project',{citationStyle:e.target.value})}><option value="numeric">数字 [1]</option><option value="superscript">数字上标 ¹</option><option value="author-year">作者-年份 (Smith et al., 2024)</option></select></label><label>自动检索文献源<select aria-label="自动检索文献源" value={project.value.searchSource||'pubmed'} onChange={e=>edit('project',{searchSource:e.target.value})}><option value="pubmed">PubMed（生物医学推荐）</option><option value="crossref">Crossref（通用 / 跨学科）</option></select></label><div className="w-actions"><label style={{flex:1}}>引言最低文献目标（0 为不限）<input type="number" min={0} max={100} value={project.value.minIntroRefs??10} onChange={e=>edit('project',{minIntroRefs:Math.max(0,Math.min(100,Math.trunc(Number(e.target.value)||0)))})}/></label><label style={{flex:1}}>讨论最低文献目标（0 为不限）<input type="number" min={0} max={100} value={project.value.minDiscussionRefs??15} onChange={e=>edit('project',{minDiscussionRefs:Math.max(0,Math.min(100,Math.trunc(Number(e.target.value)||0)))})}/></label></div><label>目标期刊 / 写作配置<input value={project.value.journal} onChange={e=>edit('project',{journal:e.target.value})}/></label><p>默认采用证据导向科研写作。选定期刊后，请核对其正式投稿要求。</p><label>论文作者与单位<textarea value={project.value.authors} onChange={e=>edit('project',{authors:e.target.value})}/></label><label>研究简报<textarea value={project.value.brief} onChange={e=>edit('project',{brief:e.target.value})}/></label><label>补充材料引用编号<select value={project.value.suppNumbering} onChange={e=>edit('project',{suppNumbering:e.target.value})}><option value="continuous">与主稿连续编号</option><option value="independent">补充材料独立编号</option></select></label><details className="w-prep"><summary>投稿声明</summary><p>填写适用的英文声明，导出主稿时会一并列出。</p>
      {Object.entries({ethics:'伦理声明',data:'数据可用性',code:'代码可用性',funding:'经费来源',contributions:'作者贡献',interests:'利益冲突',ai:'AI 使用说明'}).map(([key,label])=><label key={key}>{label}<textarea rows={2} maxLength={10000} value={project.value.declarations?.[key]||''}
        onChange={e=>edit('project',{declarations:{...project.value.declarations,[key]:e.target.value}})}/></label>)}</details></WDialog>}
    {showExport&&project&&<ExportDialog projectId={projectId} act={act} close={()=>setShowExport(false)} notify={setNotice}/>}
    {showSearch&&<WDialog title="搜索本稿件" close={()=>setShowSearch(false)}><form onSubmit={e=>{e.preventDefault();act(async()=>setSearchHits(await api.writingSearch(searchQuery,projectId)));}} className="w-search-form"><input autoFocus aria-label="写作搜索" value={searchQuery} onChange={e=>setSearchQuery(e.target.value)} placeholder="章节、证据、图件、笔记、引用…"/><button className="w-primary">搜索</button></form>{searchHits.map((h,i)=><button className="w-search-hit" key={i} onClick={()=>{const e=entities.find(x=>x.id===h.id);if(e?.kind==='section')goto(e.value.section,e.id);else if(e?.kind==='reference')setView('references');else{setView('figures');setSelectedAsset(e?.value.assetId||'');}setShowSearch(false);}}><strong>{h.id}</strong><span>{renderer.render(h.snippet)}</span></button>)}</WDialog>}
  </div>;
}
function WDialog({title,close,children}){return <div className="w-dialog-backdrop"><section className="w-dialog" role="dialog" aria-label={title}><header><h2>{title}</h2><button className="w-icon" title="关闭" onClick={close}><X size={21}/></button></header><div>{children}</div></section></div>;}
function EvidencePanel({assets,entities,currentAsset,projectId,renderer,edit,select,insert,act,reload,notice,focusPanel}){
  const a=assets.find(x=>x.value.assetId===currentAsset?.value.assetId)||assets.find(x=>x.value.type==='main')||assets[0],e=entities.find(x=>x.id==='evidence:'+a?.value.assetId);
  const [panelIndex,setPanelIndex]=useState(0),[proposal,setProposal]=useState(null),[selected,setSelected]=useState([]),[recognizing,setRecognizing]=useState(false),[removeId,setRemoveId]=useState(''),scope=useRef(''),resultRef=useRef(null);
  useEffect(()=>{const key=projectId+':'+(a?.value.assetId||'');scope.current=key;setPanelIndex(0);setProposal(null);setSelected([]);setRemoveId('');setRecognizing(false);if(a&&e)api.writingDraft(projectId,e.id).then(d=>{if(scope.current===key&&d.panelRecognition){setProposal(d.panelRecognition);setSelected(d.panelRecognition.labels);}}).catch(notice);return()=>{if(scope.current===key)scope.current='';};},[projectId,a?.id]);
  useEffect(()=>{if(proposal)resultRef.current?.scrollIntoView({block:'nearest',behavior:'smooth'});},[proposal]);
  useEffect(()=>{if(focusPanel?.assetId!==a?.value.assetId||!focusPanel?.label)return;const index=e?.value.panels.findIndex(p=>p.label===focusPanel.label)??-1;if(index>=0)setPanelIndex(index);},[focusPanel,a?.id,e?.id]);
  if(!a)return <div className="w-empty small"><Layers size={30}/><p>选择一张图件或 结果小节，查看与本稿件绑定的证据。</p></div>;
  const focusedCard=e?.value.panels.find(p=>p.label===focusPanel?.label&&focusPanel?.assetId===a.value.assetId)?.id;
  const card=e?.value.panels[panelIndex],update=(field,value)=>edit(e.id,{panels:e.value.panels.map((p,i)=>i===panelIndex?{...p,[field]:value}:p),confirmed:false});
  const recognize=async()=>{const key=scope.current,id=a.value.assetId;setRecognizing(true);const result=await act(()=>api.writingRecognizePanels(projectId,id),'');if(scope.current===key){setRecognizing(false);if(result){setProposal(result);setSelected(result.labels);}}};
  const apply=()=>act(async()=>{const result=await api.writingApplyPanelRecognition(projectId,a.value.assetId,selected,proposal.revision);await api.writingDraft(projectId,e.id,{panelRecognition:null});setProposal(null);setSelected([]);await reload();notice(result.added.length?'已添加子图 '+result.added.join('、')+'；已有证据未覆盖。':'选中的子图均已存在，未改动证据。');});
  const remove=e?.value.panels.find(p=>p.id===removeId);
  const unused='ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').find(x=>!e?.value.panels.some(p=>p.label.trim().toUpperCase()===x));
  return <>{assets.length>1?<select aria-label="查看图件" value={a.value.assetId} onChange={x=>select(x.target.value)}>{assets.map(x=><option key={x.id} value={x.value.assetId}>{renderer.figs[x.value.assetId]||'资料'} · {x.value.name}</option>)}</select>:<strong className="w-selected-figure">{renderer.figs[a.value.assetId]||'资料'} · {a.value.name}</strong>}{a.value.url&&<button className="w-evidence-image" title="打开高清原件" onClick={()=>act(()=>api.writingOpenAsset(projectId,a.value.assetId))}><img src={a.value.url} alt={a.value.name}/></button>}<div className="w-actions">{card&&<button onClick={()=>act(()=>insert('('+figureReference(a.value.assetId,card.label)+')'))}>插入子图 {card.label}</button>}<button onClick={()=>insert('('+figureReference(a.value.assetId)+')')}>插入整图</button><button onClick={()=>act(()=>api.writingOpenAsset(projectId,a.value.assetId))}>打开原件</button></div>{a.value.type==='reference'&&<p className="w-warning">参考图仅作比较，不能作为你自己的实验结果。来源：{a.value.source||'待填写'}</p>}{a.value.type==='material'&&<pre className="w-source-text">{a.value.content||'未提取到文字，请打开原件核对。'}</pre>}
    {e&&<><div className="w-panel-heading"><strong>子图证据卡</strong>{['main','supp'].includes(a.value.type)&&(recognizing?<button className="w-quiet" onClick={()=>api.writingCancelPanelRecognition(projectId)}>停止识别</button>:<button className="w-outline" onClick={recognize}><Sparkles size={15}/>AI 识别子图</button>)}</div><p className="w-muted">按当前图件识别字母；结果先供核对，已有卡片和正文不会被覆盖。</p>{recognizing&&<div className="w-ai-status" role="status"><span className="w-spin"/>正在识别当前图中的子图标签…</div>}
    {proposal&&<div className="w-recognition" ref={resultRef}><strong>识别结果 · 请核对</strong><p>{proposal.uncertainty||'请结合原图检查标签是否完整。'}</p>{proposal.labels.length?<div className="w-recognition-options">{proposal.labels.map(label=><label key={label}><input type="checkbox" checked={selected.includes(label)} onChange={ev=>setSelected(xs=>ev.target.checked?[...xs,label]:xs.filter(x=>x!==label))}/>{label}{e.value.panels.some(p=>p.label.trim().toUpperCase()===label)&&<small>已存在</small>}</label>)}</div>:<p>没有识别到清晰的子图字母，可重试或手动添加。</p>}<div className="w-actions"><button className="w-primary" disabled={!selected.length} onClick={apply}>添加选中子图</button><button onClick={()=>act(async()=>{await api.writingDraft(projectId,e.id,{panelRecognition:null});setProposal(null);})}>关闭结果</button></div></div>}
    <div className="w-panel-selector">{e.value.panels.map((p,i)=><button className={i===panelIndex?'active':''} key={p.id} onClick={()=>setPanelIndex(i)}>{p.label}</button>)}<button title="添加子图证据卡" disabled={!unused||e.value.panels.length>=100} onClick={()=>{edit(e.id,{confirmed:false,panels:[...e.value.panels,{id:crypto.randomUUID(),label:unused,purpose:'',design:'',n:'',statistics:'',observation:'',method:'',boundary:'',source:''}]});setPanelIndex(e.value.panels.length);}}><Plus size={15}/></button></div>{card?<><div className="w-panel-actions"><span>当前子图 {card.label}</span><button className="w-delete-panel" aria-label={'删除子图卡 '+card.label} onClick={()=>setRemoveId(card.id)}><Trash2 size={15}/>删除子图卡</button></div><details className="w-facts" open={card.id===focusedCard}><summary>补充或核对证据</summary><p className="w-muted">AI 会先根据已提供的图件和资料起草，缺失或不确定的信息会提示核对。</p><label>子图标签<input aria-label="子图标签" value={card.label} onChange={x=>update('label',x.target.value)}/></label><label>证据类型<select value={card.readout||''} onChange={x=>update('readout',x.target.value)}><option value="">选择类型</option><option value="quantitative">定量与统计</option><option value="descriptive">描述性观察</option><option value="schematic">流程或拟议模型</option></select></label>{[['purpose','实验目的 / 问题'],['design','组别、处理与对照'],['n','n、实验单位与重复'],['statistics','统计、数值、单位、p / CI、误差条'],['observation','直接观察与结果'],['method','实际方法、参数与版本'],['boundary','解释、替代解释与结论边界'],['source','来源定位（表格、页码、记录）']].map(([key,name])=><label key={key}>{name}<textarea rows={key==='statistics'||key==='observation'?3:2} value={card[key]} onChange={x=>update(key,x.target.value)}/></label>)}</details></>:<p className="w-muted">暂无子图卡。可用 AI 识别或点击 + 手动添加。</p>}
    <label className="w-confirm"><input type="checkbox" disabled={!e.value.panels.length} checked={!!e.value.confirmed} onChange={x=>edit(e.id,{confirmed:x.target.checked})}/>我已按证据类型核对已录入的事实</label><span className={'w-badge '+(e.value.confirmed?'confirmed':'')}>{e.value.confirmed?'作者已确认':'待作者确认'}</span></>}
    {remove&&<WDialog title="删除子图卡" close={()=>setRemoveId('')}><p>删除子图 {remove.label} 的证据卡及其中填写的内容？可从右侧“历史”恢复，原图和正文不会删除。</p><div className="w-actions"><button onClick={()=>setRemoveId('')}>取消</button><button className="w-primary" onClick={()=>{edit(e.id,{confirmed:false,panels:e.value.panels.filter(p=>p.id!==removeId)});setPanelIndex(0);setRemoveId('');}}>确认删除</button></div></WDialog>}
  </>;
}
function ManuscriptReview({projectId,checks,busy,refresh,run,complete,stop,openFinding,entities}){
  const [reviewing,setReviewing]=useState(false),[progress,setProgress]=useState('');
  const [completing,setCompleting]=useState(false),[completed,setCompleted]=useState(null);
  useEffect(()=>api.onEvent(event=>{
    if(['writingReviewProgress','writingCompletionProgress'].includes(event.type)&&event.projectId===projectId)setProgress(event.message);
  }),[projectId]);
  const start=async()=>{
    setReviewing(true);setProgress('正在读取已保存正文…');
    try{await run();}finally{setReviewing(false);}
  };
  const fill=async(id='')=>{
    setCompleting(true);setCompleted(null);setProgress('正在读取原图和已保存结果…');
    try{setCompleted(await complete(id));}finally{setCompleting(false);}
  };
  const issues=checks?.issues||[],blocking=issues.filter(item=>item.level==='block');
  const warnings=issues.filter(item=>item.level!=='block');
  const report=checks?.review;
  const fillable=item=>item.assetId&&(item.code==='missing-legend'||item.canComplete);
  const recordChecks=blocking.filter(item=>item.code==='figure-evidence'&&!item.canComplete);
  const otherChecks=blocking.filter(item=>item.code!=='figure-evidence'||item.canComplete);
  const labelFor=issue=>{
    const entity=entities.find(e=>e.id===issue.id);
    if(entity?.kind==='section')return [labels[entity.value.section],issue.paragraph?'第 '+issue.paragraph+' 段':null].filter(Boolean).join(' · ');
    if(entity?.kind==='project')return '稿件设置';
    return issue.assetId?'图件与证据':'查看记录';
  };
  const rows=items=>items.map((item,i)=><div className="w-review-item" key={item.id+':'+i}>
    <button className={'w-check '+item.level} onClick={()=>openFinding(item)}>
      <AlertCircle size={17}/><span>{item.message}<small>{labelFor(item)}</small></span><ChevronRight size={16}/>
    </button>
    {item.excerpt&&<blockquote lang="en">{item.excerpt.replace(/\{\{(?:fig|cite):[^{}]+\}\}/g,'').trim()}</blockquote>}
    {item.fix&&<p>{item.fix}</p>}
    {fillable(item)&&!(item.canComplete&&blocking.some(issue=>issue.assetId===item.assetId&&issue.code==='missing-legend'))&&
      <button className="w-quiet" disabled={busy||completing} onClick={()=>fill(item.assetId)}>补写这张图</button>}
    {item.source&&<button className="w-quiet" onClick={()=>api.writingOpenReviewSource(item.source).catch(()=>{})}>
      <ExternalLink size={14}/>{item.sourceTitle||'查看核查依据'}
    </button>}
  </div>);
  return <section className="w-manuscript-review">
    <div className="w-page-title"><div><h1>整稿检查</h1><p>核对研究依据、图文对应和投稿材料。</p></div>
      <button className="w-outline" disabled={busy||reviewing} onClick={refresh}>重新检查</button>
    </div>
    {(blocking.some(fillable)||completing||completed)&&<section className="w-audit-group">
      <div className="w-audit-heading"><h2>补写图例与证据</h2>{completing?
        <button className="w-outline" onClick={stop}>停止补写</button>:
        <button className="w-primary" disabled={busy||!blocking.some(fillable)} onClick={()=>fill()}><Sparkles size={16}/>补齐可读内容</button>}
      </div>
      <p className="w-muted">根据原图和对应结果补写图例及子图记录，保留已有编辑。</p>
      {completing&&<p className="w-ai-status" role="status"><span className="w-spin"/>{progress}</p>}
      {completed&&<p role="status">已保存 {completed.legends} 张图例、{completed.panels} 张子图证据卡{completed.stopped?' · 已停止':''}。</p>}
      {completed?.failed.length>0&&<details><summary>未处理成功 · {completed.failed.length} 张</summary>
        {completed.failed.map(item=><p key={item.name}>{item.name} · {item.message}</p>)}
      </details>}
    </section>}
    <section className="w-audit-group">
      <h2>投稿前必修 <small>{blocking.length} 项</small></h2>
      {otherChecks.length?rows(otherChecks):!blocking.length&&<p className="w-muted">当前本地检查未发现阻断项。</p>}
      {recordChecks.length>0&&<details><summary>图件实验记录与确认 · {recordChecks.length} 项</summary>{rows(recordChecks)}</details>}
    </section>
    {warnings.length>0&&<details className="w-audit-group"><summary>编辑建议 · {warnings.length} 项</summary>{rows(warnings)}</details>}
    <section className="w-audit-group">
      <div className="w-audit-heading"><h2>AI 图文与来源核对</h2>
        {reviewing?<button className="w-outline" onClick={stop}>停止核对</button>:
          <button className="w-primary" disabled={busy} onClick={start}><Sparkles size={16}/>开始核对</button>}
      </div>
      <p className="w-muted">用已选 AI 服务核对稿件、相关图件及研究资料。GEO 只接收公开数据集编号。</p>
      {reviewing&&<p className="w-ai-status" role="status"><span className="w-spin"/>{progress}</p>}
      {report&&<><p className="w-muted" role="status">已核对 {report.reviewed} / {report.total} 段 · {report.sources.length} 个 GEO 来源{report.interrupted?' · 已保存部分核对':''}
        {report.stale?' · 正文或证据已更新，以下为上次结果':''}</p>
        {report.findings.length?rows(report.findings):report.reviewed>0&&<p className="w-muted">本次已核对的段落未返回具体问题。</p>}
        {report.sources.length>0&&<details><summary>GEO 来源 · {report.sources.length} 项</summary>
          {report.sources.map(source=><button key={source.accession} className="w-quiet" onClick={()=>api.writingOpenReviewSource(source.url).catch(()=>{})}>
            <ExternalLink size={14}/>{source.accession} · {source.title}
          </button>)}
        </details>}
        {(report.failed.length>0||report.unavailable.length>0||report.missingImages.length>0||report.omittedDatasets.length>0||report.longParagraphs?.length>0)&&
          <details><summary>本次未完成的核对</summary>
            {report.failed.map((item,i)=><p key={i}>{item.section} · {item.message}</p>)}
            {report.unavailable.length>0&&<p>GEO 未取到记录 · {report.unavailable.join('、')}</p>}
            {report.omittedDatasets.length>0&&<p>超出本次检索范围 · {report.omittedDatasets.join('、')}</p>}
            {report.missingImages.length>0&&<p>有部分批次未附这些图件 · {report.missingImages.join('、')}</p>}
            {report.longParagraphs?.length>0&&<p>仅核对了这些长段落的开头 · {report.longParagraphs.join('、')}</p>}
          </details>}
      </>}
    </section>
    <details className="w-audit-group"><summary>作者终审</summary>{checks?.manual.map(item=><p key={item}>{item}</p>)}</details>
  </section>;
}
function CitationIssues({task}){
  const issues=task.value.citationAudit?.issues||[];
  if(!issues.length)return null;
  const segmenter=new Intl.Segmenter('en',{granularity:'sentence'});
  const passages=task.value.proposal.paragraph.split(/\r?\n\s*\r?\n/).flatMap((paragraph,index)=>
    Array.from(segmenter.segment(paragraph),({segment})=>segment).flatMap(sentence=>
      Array.from(sentence.matchAll(/\{\{cite:[^{}]+\}\}/g),()=>({
        paragraph:index+1,text:sentence.replace(/\s*(?:\(\s*)?\{\{(?:cite|fig):[^{}]+\}\}(?:\s*\))?/g,'').trim()
      }))));
  return <details className="w-citation-issues">
    <summary>{issues.length} 处引文问题</summary>
    <ol>{issues.map((issue,i)=>{
      const index=Number(issue.match(/^引文 C(\d+)/)?.[1])-1;
      const passage=passages[index];
      return <li key={i}>{passage&&<blockquote lang="en">第 {passage.paragraph} 段 · {passage.text}</blockquote>}<p>{issue.split(' · ').slice(1).join(' · ')||issue}</p></li>;
    })}</ol>
  </details>;
}
function AIPanel({projectId,section,paragraph,tasks,removedTasks,running,batchRunning,busy,act,reload,edit,citations,notice,onOpenStyle,onOpenReferences,run,saveSuggestion,locate,onLocateSaved,onOpenHistory,evidenceVersion}){
  const [instruction,setInstruction]=useState(''),[action,setAction]=useState('draft'),[selected,setSelected]=useState('');
  const [assessment,setAssessment]=useState(null);
  const key=section?.id;
  useEffect(()=>{
    if(!key)return;
    let current=true;
    api.writingDraft(projectId,key).then(v=>{if(current)setInstruction(v.instruction||'');}).catch(e=>{if(current)notice(e);});
    return()=>{current=false;};
  },[projectId,key]);
  const newest=tasks[0],newestTaskId=newest?.id,newestStatus=newest?.value.status;
  const previousNewest=useRef({id:newestTaskId,status:newestStatus}),result=useRef(null),settings=useRef(null);
  useEffect(()=>{
    const previous=previousNewest.current;
    previousNewest.current={id:newestTaskId,status:newestStatus};
    if(previous.id!==newestTaskId)setSelected('');
    if(newestTaskId&&(previous.id!==newestTaskId||previous.status!==newestStatus)&&
      ['done','error','interrupted'].includes(newestStatus)){
      if(settings.current)settings.current.open=false;
      requestAnimationFrame(()=>result.current?.scrollIntoView({block:'start'}));
    }
  },[newestTaskId,newestStatus]);
  const requested=tasks.find(t=>t.id===selected)||newest;
  const assessmentKey=requested&&section&&['done','error','interrupted'].includes(requested.value.status)?
    [projectId,requested.id,requested.revision,requested.heads.length,evidenceVersion].join('|'):'';
  useEffect(()=>{
    if(!assessmentKey)return;
    let current=true;
    api.writingAdoptionState(projectId,requested.id,{findAlternative:true}).then(plan=>{
      if(current)setAssessment({key:assessmentKey,plan});
    }).catch(e=>{
      if(current)setAssessment({key:assessmentKey,error:errorText(e)});
    });
    return()=>{current=false;};
  },[assessmentKey]);
  if(!section||!paragraph)return <p className="w-muted">进入章节并选择段落后开始协作。</p>;
  const assessmentCurrent=assessmentKey&&assessment?.key===assessmentKey?assessment:null;
  const alternative=assessmentCurrent?.plan?.alternative;
  const readyTask=tasks.find(t=>t.id===alternative?.taskId);
  const showingReady=!selected&&!!readyTask;
  const task=showingReady?readyTask:requested;
  const checkedPlan=assessmentCurrent?.plan;
  const plan=showingReady?alternative.plan:checkedPlan?.scope?checkedPlan:null;
  const canRecover=!showingReady&&checkedPlan?.canRecover;
  const savedGaps=savedMissingEvidence(task);
  const oldText=task?.value.wholeChapter?section.value.paragraphs.map(p=>p.text).join('\n\n'):
    section.value.paragraphs.find(p=>p.id===task?.value.paragraphId)?.text||'';
  const blocked=plan?.replaceReason;
  const citationIssues=task?.value.citationAudit?.issues||[];
  const receipt=plan?.receipt;
  const destination=receipt?.destinations[0];
  const draft=task?.value.proposal?.paragraph?citations.preview(task.value,!!blocked&&plan.insertReason===''):null;
  const preview=draft?.text||'';
  const oldPreview=citations.render(oldText);
  const resultsUnit=section.value.section==='results';
  const chapterSection=['intro','discussion','methods','abstract'].includes(section.value.section)||resultsUnit;
  const chapterAction=chapterSection&&(['draft','revise'].includes(action)||['methods','abstract'].includes(section.value.section)&&action==='polish');
  const chapterHasText=chapterSection&&section.value.paragraphs.some(p=>p.text.trim());
  const retry=(repairCitations=false)=>{
    run({action:task.value.action,instruction:task.value.instruction,
      paragraphId:task.value.paragraphId,retryTask:task.id,wholeUnit:task.value.wholeChapter,mainOnly:task.value.mainOnly,repairCitations});
  };
  const locked=!!running||!!busy||batchRunning;
  const recover=()=>act(async()=>{
    await api.writingRecoverTask(projectId,task.id);
    await reload();
  },'正在恢复草稿…');
  const hasSavedChapter=task?.value.wholeChapter&&oldText.trim();
  const alternatives=readyTask&&!showingReady&&<button className="w-primary" onClick={()=>setSelected(task.id===newest?.id?'':readyTask.id)}>切换到可写稿</button>;
  const reviewWarnings=task?.value.proposal?.qualityWarnings?.filter(message=>!citationIssues.includes(message))||[];
  const canInsert=plan?.scope==='paragraph'&&plan.targetNumber>0&&!plan.insertReason&&oldText.trim();
  return <>
    <details ref={settings} className="w-ai-settings" open={!task&&!running}>
      <summary>{resultsUnit?'写作要求（可选）':task?'调整写作要求':'AI 写作'}</summary>
      {!resultsUnit&&<label>任务<select aria-label="AI写作任务" value={action} onChange={e=>setAction(e.target.value)}>
        <option value="draft">{resultsUnit?'起草本组结果':chapterSection?'起草整章':'起草当前段落'}</option><option value="revise">{resultsUnit?'重写本组结果':chapterSection?'重写整章':'修改段落'}</option>
        
        <option value="outline">整理大纲</option><option value="polish">学术润色</option><option value="ask">提问</option>
      </select></label>}
      <textarea aria-label="写作协作要求" rows={3} value={instruction} placeholder="补充写作要求（可选）" onChange={e=>{setInstruction(e.target.value);api.writingDraft(projectId,section.id,{instruction:e.target.value}).catch(notice);}}/>
      <div className="w-actions">{!resultsUnit&&<button className={task?'w-outline':'w-primary'} disabled={locked} onClick={()=>run({action,instruction,wholeUnit:chapterAction})}><Sparkles size={16}/>{chapterAction?(resultsUnit?(chapterHasText?'AI 重写本组结果':'AI 起草本组结果'):(chapterHasText?'AI 重写整章':'AI 起草整章')):'发送给 AI'}</button>}{resultsUnit&&<><button disabled={locked} onClick={()=>run({action:'outline',instruction})}>整理大纲</button><button disabled={locked||!instruction.trim()} onClick={()=>run({action:'ask',instruction})}>提问</button></>}<button onClick={onOpenStyle}>风格范文</button></div>
    </details>
    {running&&<div className="w-ai-status" role="status"><span className="w-spin"/>{running.value.retryReason||(running.value.status==='waiting'?'正在准备…':'正在生成…')}{!batchRunning&&<button onClick={()=>api.writingCancel(projectId)}><Square size={15}/>停止生成</button>}</div>}
    {task&&<div className="w-ai-result" ref={result}><div className="w-result-bar"><strong>{task.value.status==='done'?(task.value.wholeChapter?(resultsUnit?'本组结果 草稿':'整章草稿'):'AI 建议'):task.value.needsInput?'需要补充资料':task.value.status==='error'?'生成未完成':task.value.status==='interrupted'?'生成已中断':'正在生成'}</strong><button title="移除此轮对话（可撤销）" disabled={!!running} onClick={()=>edit(task.id,{deleted:true})}><Trash2 size={15}/></button><button title="复制建议" onClick={()=>api.copyText(preview||task.value.content)}><Copy size={16}/></button></div>
      {assessmentKey&&!assessmentCurrent&&<p className="w-muted" role="status">正在核对草稿…</p>}
      {assessmentCurrent?.error&&<p className="w-warning">{assessmentCurrent.error}</p>}
      {showingReady&&<div className="w-draft-fallback">
        <span>{requested.value.citationAudit?.issues?.length?'新稿有 '+requested.value.citationAudit.issues.length+' 处引文问题':'新稿暂不能写入'}，已显示可写稿。</span>
        <button onClick={()=>setSelected(requested.id)}>查看新稿</button>
      </div>}
      {plan&&!receipt&&task.value.action!=='ask'&&<div className="w-write-controls">
        <div className="w-actions w-draft-action">
          {!blocked&&<button className="w-primary" disabled={locked} onClick={()=>saveSuggestion(task)}>
            <Check size={16}/>{plan.scope==='outline'?'采纳到大纲':plan.scope==='chapter'?(resultsUnit?'写入本组结果':'写入整章'):'写入第 '+plan.targetNumber+' 段'}
          </button>}
          {canInsert&&<button className={blocked?'w-primary':'w-outline'} disabled={locked} onClick={()=>saveSuggestion(task,{insert:true})}>
            <Plus size={15}/>插入到第 {plan.targetNumber} 段之后
          </button>}
          {blocked&&!canInsert&&(alternatives||(blocked.includes('同步冲突')?<button className="w-primary" onClick={onOpenHistory}>查看版本历史</button>:
            <button className="w-primary" disabled={locked} onClick={()=>retry(plan.repairable)}>{task.value.recoveredAuditRequired&&plan.repairable?'核对并修订':plan.repairable?'修正引文':'重新生成'}</button>))}
          {blocked&&alternatives&&plan.repairable&&<button disabled={locked} onClick={()=>retry(true)}>修正引文</button>}
        </div>
        {blocked&&(citationIssues.length?<CitationIssues task={task}/>:<p className="w-write-block">{blocked}</p>)}
        {blocked&&hasSavedChapter&&<button className="w-quiet" onClick={onLocateSaved}>定位已保存正文</button>}
      </div>}
      {receipt&&<div className="w-write-receipt" role="status">
        <strong><Check size={15}/>{receipt.mode==='outline'?'已更新本节大纲':
          receipt.mode==='chapter'?(resultsUnit?'已写入本组结果':'已写入整章'):destination?'已'+(receipt.mode==='insert'?'插入为':'写入')+'第 '+destination.number+' 段':'此建议曾写入正文'}</strong>
        <div className="w-actions">
          {(destination||receipt.mode==='outline')&&<button className="w-outline" onClick={()=>locate(plan)}>{receipt.mode==='outline'?'定位到大纲':'定位到第 '+destination.number+' 段'}</button>}
          {receipt.canUndo?<button disabled={!!busy||!!running} onClick={()=>saveSuggestion(task,{undo:true})}><RotateCcw size={15}/>撤销本次写入</button>:
            <button onClick={onOpenHistory}><History size={15}/>查看版本历史</button>}
        </div>
      </div>}
      {task.value.wholeChapter&&preview&&<><p className="w-word-count" aria-label="草稿词数">{manuscriptWordCount(task.value.proposal.paragraph)} 英文词{section.value.section==='intro'?' · 常规目标 '+introTargetLabel:''}</p><div className="w-diff" aria-label={resultsUnit?'图组正文草稿':'整章正文草稿'}>{preview}</div></>}{!!draft?.references.length&&<details className="w-draft-references"><summary>草稿参考文献 · {draft.references.length}</summary><SectionReferences entries={draft.references} label="草稿参考文献"/></details>}{task.value.error&&<div className="w-warning">
        <p>{savedGaps?'已有资料不足以起草正文。':canRecover?'已找到可恢复的草稿。':task.value.error}</p>
        {alternatives||(assessmentCurrent&&<button className="w-primary" disabled={locked} onClick={canRecover?recover:()=>retry()}>{canRecover?'恢复草稿':'重试'}</button>)}
        {hasSavedChapter&&<button onClick={onLocateSaved}>定位已保存正文</button>}
      </div>}{(task.value.proposal||savedGaps)&&<details className="w-ai-draft-details"><summary>写作详情</summary>{task.value.imageFallback&&<p className="w-muted">附图请求未完成，本稿使用已采纳正文和文字资料生成。</p>}{task.value.contextUsed&&<p className="w-muted">本次参考：{task.value.contextUsed.results} 个有正文的 结果小节、{task.value.contextUsed.images} 张图、{task.value.contextUsed.materials} 份结果与方法资料{task.value.contextUsed.omittedImages>0?`；另有 ${task.value.contextUsed.omittedImages} 张图未附图，对应文字资料仍已提供`:''}。</p>}{savedGaps&&<><p className="w-reason">{savedGaps.reason}</p>{savedGaps.gaps.length>0&&<div className="w-gaps"><strong>资料与依据缺口</strong><ul>{savedGaps.gaps.map((x,i)=><li key={i}>{x}</li>)}</ul></div>}</>}{task.value.literature?.points?.length>0&&<details className="w-gaps">
      <summary>论点与文献依据 · {task.value.literature.points.filter(point=>point.kind==='literature'&&!point.references.length).length} 处待补</summary>
      <ol>{task.value.literature.points.map(point=><li key={point.id}>
        <strong>第 {point.paragraph} 段 · {point.kind==='study'?'本稿资料':'需文献支撑'}</strong>
        <p>{point.point}</p>
        {point.anchor&&<p className="w-muted">{point.anchor}</p>}
        {point.kind==='literature'&&(point.references.length?<ul>{point.references.map(ref=><li key={ref.id}>
          {ref.title} · DOI {ref.doi}{ref.reviewed?'':''}<p className="w-muted">{ref.claim}</p>
        </li>)}</ul>:<p className="w-warning">尚缺直接文献依据</p>)}
      </li>)}</ol>
    </details>}{task.value.literature?.minimum&&<div className="w-gaps"><strong>PubMed 检索与引文核对</strong><p>检索候选 {task.value.literature.found} 篇，符合筛选的独立文献 {task.value.literature.available} 篇，其中 {task.value.literature.provisional} 篇候选论据。{task.value.literature.minimum?` 本章最低目标 ${task.value.literature.minimum} 篇。`:''}</p>{task.value.literature.warnings?.map(message=><p key={message} className="w-warning">{message}</p>)}<details><summary>查看本次检索词</summary><ul>{task.value.literature.queries.map((q,i)=><li key={i}>{q}</li>)}</ul></details>{task.value.literature.failedQueries?.length>0&&<p className="w-warning">有 {task.value.literature.failedQueries.length} 条检索请求失败，可重试。</p>}<button onClick={onOpenReferences}>查看文献与摘要原文</button></div>}{task.value.citationCoverage&&<p className={task.value.citationCoverage.distinct<task.value.citationCoverage.minimum?'w-warning':'w-positive'}>本章实际引用 {task.value.citationCoverage.distinct} / {task.value.citationCoverage.minimum} 篇不同文献；不相关或未能核实的文献不会计入。</p>}{task.value.styleReferencesUsed?.length>0&&<details><summary>本次提供的风格范文 · {task.value.styleReferencesUsed.length}</summary>{task.value.styleReferencesUsed.map((sample,i)=><p key={i} className="w-muted">{sample.name} · {sample.sectionMatched?"已定位对应章节":"未定位对应章节，使用开头片段"} · {sample.characters} 字符</p>)}<p className="w-muted">片段已发送给模型作为写作风格参考；请核对实际生成效果。</p></details>}{task.value.previousAttempts?.length>0&&<details className="w-previous-attempts"><summary>查看自动重试前的原始建议 · {task.value.previousAttempts.length}</summary>{task.value.previousAttempts.map((attempt,i)=><div key={i}><p>{attempt.reason}</p><pre className="w-raw-output">{attempt.content}</pre><button onClick={()=>api.copyText(attempt.content)}>复制原始建议</button></div>)}</details>}{task.value.autoApplyReason&&!task.value.adoptedAt&&!blocked&&<p className="w-warning">正文未自动覆盖：{task.value.autoApplyReason}</p>}{task.value.proposal&&<><p className="w-reason">{task.value.proposal.reason}</p>{reviewWarnings.length>0&&<div className="w-gaps"><strong>写作提醒</strong><ul>{reviewWarnings.map((x,i)=><li key={i}>{x}</li>)}</ul></div>}{task.value.wholeChapter&&oldText&&!task.value.adoptedAt&&<details><summary>与当前正文比较</summary><div className="w-diff">{diffWords(oldPreview,preview).map((x,i)=>x.added?<ins key={i}>{x.value}</ins>:x.removed?<del key={i}>{x.value}</del>:<span key={i}>{x.value}</span>)}</div></details>}{task.value.recoveredOutput&&<details><summary>查看完整原始输出（含额外内容）</summary><pre className="w-raw-output">{task.value.content}</pre></details>}{task.value.proposal.gaps.length>0&&<div className="w-gaps"><strong>资料与依据缺口</strong><ul>{task.value.proposal.gaps.map((x,i)=><li key={i}>{x}</li>)}</ul></div>}</>}</details>}{task.value.action==='outline'&&task.value.proposal&&<pre>{task.value.proposal.outline}</pre>}
      {!task.value.wholeChapter&&task.value.action!=='outline'&&preview&&<div className="w-diff">{diffWords(oldPreview,preview).map((x,i)=>x.added?<ins key={i}>{x.value}</ins>:x.removed?<del key={i}>{x.value}</del>:<span key={i}>{x.value}</span>)}</div>}
      {!task.value.proposal&&task.value.content&&['error','interrupted'].includes(task.value.status)&&
        <details className="w-ai-draft-details"><summary>查看收到的原始内容</summary><pre className="w-raw-output">{task.value.content}</pre></details>}
    </div>}
    {(tasks.length>1||removedTasks?.length>0)&&<details className="w-ai-history"><summary>协作记录 · {tasks.length+removedTasks.length}</summary>{tasks.length>1&&<div>{tasks.map(t=><button className="w-task-item" key={t.id} onClick={()=>setSelected(t.id)}>{new Date(t.value.created).toLocaleString('zh-CN')} · {{outline:'大纲',draft:'起草',revise:'修改',polish:'润色',ask:'提问'}[t.value.action]}<small>{t.value.instruction||'无额外要求'} · {{waiting:'等待中',streaming:'生成中',done:'已完成',error:'未完成',interrupted:'已中断'}[t.value.status]}</small></button>)}</div>}{removedTasks?.length>0&&<details><summary>已移除 · {removedTasks.length}（可恢复）</summary>{removedTasks.map(t=><button className="w-task-item" key={t.id} onClick={()=>edit(t.id,{deleted:false})}>恢复 · {t.value.instruction||{outline:'大纲',draft:'起草',revise:'修改',polish:'润色',ask:'提问'}[t.value.action]}</button>)}</details>}</details>}
  </>;
}
function HistoryPanel({projectId,entity,entities,reload,act,renderVersion}){
  const [history,setHistory]=useState([]),[chosen,setChosen]=useState(null),[target,setTarget]=useState(entity?.id||'');
  const [hidden,setHidden]=useState([]),[expanded,setExpanded]=useState(false),[error,setError]=useState('');
  const actual=entities.find(e=>e.id===target)||entity;
  useEffect(()=>{setTarget(entity?.id||'');},[entity?.id]);
  useEffect(()=>{
    let current=true;
    setChosen(null);setHistory([]);setHidden([]);setExpanded(false);setError('');
    if(actual)Promise.all([api.writingHistory(projectId,actual.id),api.writingDraft(projectId,actual.id)]).then(([records,prefs])=>{
      if(current){setHistory(records);setHidden(prefs.hiddenHistory||[]);}
    }).catch(e=>{if(current)setError(errorText(e));});
    return()=>{current=false;};
  },[projectId,actual?.id,actual?.revision]);
  const hiddenIds=new Set(hidden);
  const heads=new Set(actual?.heads||[]);
  const visible=history.filter(record=>heads.has(record.revision)||!hiddenIds.has(record.revision));
  const ordered=[...visible.filter(record=>heads.has(record.revision)),...visible.filter(record=>!heads.has(record.revision))];
  const cleanup=restore=>act(async()=>{
    const ids=restore?[]:[...new Set([...hidden,...history.filter(record=>!heads.has(record.revision)).map(record=>record.revision)])];
    await api.writingDraft(projectId,actual.id,{hiddenHistory:ids});
    setHidden(ids);setChosen(null);setExpanded(false);
  });
  return <>
    <h3>版本与恢复</h3>
    <select aria-label="查看记录历史" value={actual?.id||''} onChange={e=>setTarget(e.target.value)}>
      {entities.filter(e=>e.kind!=='task').map(e=><option key={e.id} value={e.id}>
        {{project:'稿件设置',section:labels[e.value.section]||'章节',evidence:'子图证据',asset:'素材',reference:'引用',term:'术语'}[e.kind]} · {e.value.title||e.value.name||entities.find(a=>a.kind==='asset'&&a.value.assetId===e.value.assetId)?.value.name||e.id}
      </option>)}
    </select>
    <div className="w-actions w-history-actions">
      <button className="w-outline" title="清理本节的旧版本列表，当前和冲突版本保留" disabled={!visible.some(record=>!heads.has(record.revision))} onClick={()=>cleanup(false)}><Trash2 size={15}/>清理旧版本</button>
      {hidden.length>0&&<button onClick={()=>cleanup(true)}>恢复已清理记录</button>}
    </div>
    {error&&<p role="alert">{error}</p>}
    {actual?.heads.length>1&&<p className="w-warning">有 {actual.heads.length} 个并发版本，请核对后选择。</p>}
    {(expanded?ordered:ordered.slice(0,Math.max(6,heads.size))).map(record=><button className={'w-history-item '+(heads.has(record.revision)?'head':'')} key={record.revision} onClick={()=>setChosen(record)}>
      <History size={16}/><span>{new Date(record.at).toLocaleString('zh-CN')}<small>{actual?.revision===record.revision?'当前版本':heads.has(record.revision)?'同步冲突版本':record.revision.slice(0,12)}</small></span>
    </button>)}
    {ordered.length>Math.max(6,heads.size)&&<button onClick={()=>setExpanded(!expanded)}>{expanded?'收起旧版本':'显示其余 '+(ordered.length-Math.max(6,heads.size))+' 个版本'}</button>}
    {chosen&&<div className="w-card"><pre>{chosen.value.paragraphs?renderVersion(chosen):JSON.stringify(chosen.value,null,2)}</pre>
      <button className="w-primary" onClick={()=>act(async()=>{await api.writingRestore(projectId,actual.id,chosen.revision);await reload();})}>恢复此版本</button>
    </div>}
  </>;
}
function ReferenceWorkspace({projectId,project,entities,renderer,act,reload,edit,insert,onWrite,busy,goToSection}){
  const [query,setQuery]=useState(''),[source,setSource]=useState('pubmed'),[candidates,setCandidates]=useState([]);
  const [doi,setDoi]=useState(''),[library,setLibrary]=useState(null),[review,setReview]=useState(null);
  const references=entities.filter(e=>e.kind==='reference'&&!e.value.deleted);
  const materials=entities.filter(e=>e.kind==='asset'&&e.value.type==='material'&&!e.value.deleted);
  const byId=new Map(references.map(ref=>[ref.value.refId,ref]));
  const citations=new Map();
  for(const section of entities.filter(e=>e.kind==='section')){
    if(section.value.assetId&&!entities.some(e=>e.kind==='asset'&&!e.value.deleted&&e.value.assetId===section.value.assetId))continue;
    for(const item of citationOccurrences(section.value.paragraphs)){
      const ref=byId.get(item.id);
      if(!ref)continue;
      const key=ref.value.doi;
      const record={...item,section,verified:occurrenceReviewed(ref.value,project.value,item)};
      if(!citations.has(key))citations.set(key,[]);
      citations.get(key).push(record);
    }
  }
  const groups=Map.groupBy(references,ref=>ref.value.doi);
  const used=[...groups].filter(([key])=>citations.has(key)).sort(([a],[b])=>(renderer.numbers.get(a)??Infinity)-(renderer.numbers.get(b)??Infinity));
  const unused=[...groups].filter(([key])=>!citations.has(key));
  const count=[...citations.values()].flat();
  const reviewAll=()=>act(async()=>{
    const next=await api.writingReviewCitations(projectId);
    await reload();setReview(next);
  },'正在逐条核对正文引文与来源…');
  const renderGroup=([doi,items])=>{
    const occurrences=citations.get(doi)||[];
    const matching=items.find(e=>occurrences.some(o=>o.id===e.value.refId))||items[0];
    const ref=matching.value,number=renderer.numbers.get(doi),verified=occurrences.filter(item=>item.verified).length;
    const corrections=items.flatMap(e=>e.value.citationCorrections||[]).filter((item,i,all)=>all.findIndex(c=>c.pmid===item.pmid)===i);
    return <details className="w-reference" key={doi}>
      <summary><span>{number?'['+number+'] ':''}<ReferenceLink reference={ref}>{ref.title}</ReferenceLink>
        <small>{ref.journal} · {ref.date} · {doi}</small>
      </span><span className={'w-badge '+(verified&&verified===occurrences.length?'confirmed':'')}>
        {occurrences.length?(verified===occurrences.length?'引文已核对':'已核对 '+verified+'/'+occurrences.length):'未引用'}
      </span></summary>
      {corrections.map(c=><p className="w-muted" key={c.pmid}>{c.note} <ReferenceLink reference={c}>查看更正</ReferenceLink></p>)}
      {occurrences.map((item,i)=><div className="w-citation-check" key={i}>
        <button onClick={()=>goToSection(item.section.id,item.paragraph)}>{labels[item.section.value.section]} · 第 {item.paragraph} 段</button>
        <p lang="en">{item.context}</p>
        {item.verified&&<small>{byId.get(item.id).value.scope==='fulltext'?'全文核对':'摘要核对'}{byId.get(item.id).value.confirmed?' · 作者确认':''}</small>}
      </div>)}
      {items.map((entry,i)=>{
        const value=entry.value;
        return <details className="w-citation-evidence" key={entry.id}>
          <summary>论据 {i+1} · {value.scope==='fulltext'?'全文':'摘要'}{value.citationReviews?.some(r=>reviewMatchesSource(r,value))?' · 已核对':''}</summary>
          {value.claim&&<p>{value.claim}</p>}
          {value.quote&&<blockquote lang="en">{value.quote}</blockquote>}
          {value.citationReviews?.filter(r=>reviewMatchesSource(r,value)).map((r,index)=><p className="w-muted" key={index}>{r.note}</p>)}
          <details><summary>编辑论据</summary>
            {value.warnings?.length>0&&<p className="w-warning">出版记录有更新，请查看文献详情。</p>}
            <label>证据来源<select value={value.scope} onChange={e=>edit(entry.id,{scope:e.target.value,confirmed:false})}><option value="abstract">摘要</option>{value.fullText&&<option value="fulltext">全文</option>}</select></label>
            <pre className="w-source-text">{value.scope==='fulltext'?value.fullText?.text:value.abstract||'此来源没有提供摘要。'}</pre>
            <label>关联全文<select value="" onChange={e=>{const id=e.target.value;if(id)act(async()=>{await api.writingAttachFullText(projectId,entry.id,id);await reload();});}}>
              <option value="">选择本稿件资料</option>{materials.map(a=><option key={a.id} value={a.value.assetId}>{a.value.name}</option>)}
            </select></label>
            <label>所支持的论断<textarea value={value.claim} onChange={e=>edit(entry.id,{claim:e.target.value,confirmed:false})}/></label>
            <label>来源片段<textarea value={value.quote} onChange={e=>edit(entry.id,{quote:e.target.value,confirmed:false})}/></label>
            <label>位置<input value={value.locator} onChange={e=>edit(entry.id,{locator:e.target.value,confirmed:false})}/></label>
            {project.value.allowClassics&&<label>经典文献例外理由<input value={value.classicReason} onChange={e=>edit(entry.id,{classicReason:e.target.value,confirmed:false})}/></label>}
            <label>原始数据或关键方法来源例外<input maxLength={1000} placeholder="填写为何必须引用此来源" value={value.sourceException||''} onChange={e=>edit(entry.id,{sourceException:e.target.value,confirmed:false})}/></label>
            <label className="w-confirm"><input type="checkbox" checked={value.confirmed} onChange={e=>edit(entry.id,{confirmed:e.target.checked})}/>作者确认这条论据</label>
            <div className="w-actions">
              <button className="w-outline" disabled={!usable(value,project.value)} onClick={()=>{insert('{{cite:'+value.refId+'}}');onWrite();}}>插入当前段落</button>
              <button className="w-quiet" onClick={()=>edit(entry.id,{deleted:true})}><Trash2 size={16}/>移除论据</button>
            </div>
          </details>
        </details>;
      })}
      <button className="w-quiet" onClick={()=>act(async()=>{await api.writingAddCitationEvidence(projectId,matching.id);await reload();})}><Plus size={15}/>添加论据</button>
    </details>;
  };
  return <>
    <div className="w-page-title"><div><h1>参考文献</h1><p>正文引用 {used.length} 篇 · 已核对 {count.filter(item=>item.verified).length}/{count.length} 处</p></div>
      <button className="w-primary" disabled={busy||!count.some(item=>!item.verified)} onClick={reviewAll}><Check size={17}/>核对正文引文</button>
    </div>
    {review&&<div className="w-card" role="status">本次完成 {review.reviewed} 处核对。{review.issues.length>0&&<ul>{review.issues.map((item,i)=><li key={i}><button onClick={()=>goToSection(item.section,item.paragraph)}>{item.paragraph?'定位第 '+item.paragraph+' 段':'打开章节'}</button> {item.reason}</li>)}</ul>}</div>}
    {used.map(renderGroup)}
    {unused.length>0&&<details className="w-prep"><summary>候选文献 · {unused.length} 篇</summary>{unused.map(renderGroup)}</details>}
    <details className="w-prep">
      <summary>检索与添加文献</summary>
      <form className="w-reference-search" onSubmit={e=>{e.preventDefault();act(async()=>setCandidates(await api.writingSearchReferences(projectId,query,source)),'正在检索文献…');}}>
        <select aria-label="文献检索来源" value={source} onChange={e=>setSource(e.target.value)}><option value="pubmed">PubMed</option><option value="crossref">Crossref</option></select>
        <input aria-label="文献检索关键词" value={query} onChange={e=>setQuery(e.target.value)} placeholder="研究主题或关键词"/>
        <button className="w-primary"><Search size={17}/>检索</button>
      </form>
      <form className="w-reference-search" onSubmit={e=>{e.preventDefault();act(async()=>{await api.writingVerifyReference(projectId,{doi});await reload();setDoi('');});}}>
        <input aria-label="添加 DOI" value={doi} onChange={e=>setDoi(e.target.value)} placeholder="输入 DOI"/>
        <button className="w-outline">核验并纳入</button>
        <button type="button" onClick={()=>act(async()=>setLibrary(await api.writingLibrary()))}>从文献库关联</button><button type="button" onClick={()=>act(async()=>{const file=await api.importBibliography();if(!file)return;if(!file.entries.length)throw Error('未在文件中识别到 BibTeX/RIS 或 DOI 条目');setCandidates(file.entries.map(x=>({...x,date:x.year||'',authors:x.authors?x.authors.split(/,\s*/):[],source:file.name})));},'正在解析书目文件…')}>导入 BibTeX / RIS</button>
      </form>
      {library&&<div className="w-card">{library.map(d=><button className="w-library-ref" key={d.id} disabled={!d.doi} onClick={()=>act(async()=>{await api.writingLinkLibrary(projectId,d.id);await reload();setLibrary(null);})}>{d.title}</button>)}<button onClick={()=>setLibrary(null)}>收起</button></div>}
      {candidates.map((ref,i)=><article className="w-card" key={ref.doi||i}>
        <ReferenceLink reference={ref}>{ref.title}</ReferenceLink><p>{ref.journal} · {ref.date}</p>
        <button className="w-outline" disabled={!ref.doi} onClick={()=>act(async()=>{await api.writingVerifyReference(projectId,{doi:ref.doi,title:ref.title,pmid:ref.pmid||''});await reload();})}>核验并纳入稿件</button>
      </article>)}
    </details>
    <details className="w-prep"><summary>期刊筛选</summary>
      <label>期刊名或 ISSN，每行一项<textarea value={project.value.journals.join('\n')} onChange={e=>edit('project',{journals:e.target.value.split('\n').filter(Boolean)})}/></label>
      <label className="w-confirm"><input type="checkbox" checked={project.value.allowClassics} onChange={e=>edit('project',{allowClassics:e.target.checked})}/>允许加入五年以前的经典文献</label>
    </details>
    {entities.some(e=>e.kind==='reference'&&e.value.deleted)&&<details className="w-removed"><summary>已移除论据</summary>{entities.filter(e=>e.kind==='reference'&&e.value.deleted).map(e=><div key={e.id}>{e.value.title}<button onClick={()=>edit(e.id,{deleted:false})}>恢复</button></div>)}</details>}
  </>;
}
function TermWorkspace({entities,edit,add,busy,collect}){
  const [name,setName]=useState(''),[preferred,setPreferred]=useState('');
  const candidates=collectTerms(entities);
  const terms=entities.filter(e=>e.kind==='term'&&!e.value.deleted).sort((a,b)=>a.value.name.localeCompare(b.value.name));
  return <>
    <div className="w-page-title"><div><h1>术语与缩写</h1><p>已保存 {terms.length} 项{candidates.length>0?' · 从正文识别 '+candidates.length+' 项':''}</p></div>
      <button className="w-primary" disabled={busy||!candidates.length} onClick={collect}><Plus size={17}/>保存识别项</button>
    </div>
    {candidates.length>0&&<ul className="w-term-list">{candidates.map(term=><li key={term.name}><strong lang="en">{term.name}</strong><span lang="en">{term.preferred}</span><small>{term.note}</small></li>)}</ul>}
    {terms.map(e=><details className="w-term" key={e.id}><summary><strong lang="en">{e.value.name}</strong><span lang="en">{e.value.preferred}</span></summary>
      <label>术语<input value={e.value.name} onChange={x=>edit(e.id,{name:x.target.value})}/></label>
      <label>英文全称<input value={e.value.preferred} onChange={x=>edit(e.id,{preferred:x.target.value})}/></label>
      <label>使用说明<textarea value={e.value.note} onChange={x=>edit(e.id,{note:x.target.value})}/></label>
      <button onClick={()=>edit(e.id,{deleted:true})}><Trash2 size={16}/>移除</button>
    </details>)}
    {!terms.length&&!candidates.length&&<p className="w-muted">写入正文后，识别结果会显示在这里。</p>}
    <details className="w-prep"><summary>手动添加</summary><form className="w-reference-search" onSubmit={e=>{e.preventDefault();add({name,preferred});setName('');setPreferred('');}}>
      <input required value={name} onChange={e=>setName(e.target.value)} placeholder="术语或缩写"/>
      <input required value={preferred} onChange={e=>setPreferred(e.target.value)} placeholder="英文全称或规范写法"/>
      <button className="w-primary"><Plus size={17}/>添加</button>
    </form></details>
  </>;
}
function ExportDialog({projectId,act,close,notify}){const [format,setFormat]=useState('docx'),[clean,setClean]=useState(false),[confirmed,setConfirmed]=useState(false);return <WDialog title="导出稿件" close={close}><label>格式<select aria-label="稿件导出格式" value={format} onChange={e=>setFormat(e.target.value)}><option value="docx">Word 主稿（.docx）</option><option value="bundle">完整资料包（.zip）</option><option value="suppdocx">Word 补充材料</option><option value="markdown">Markdown</option><option value="bib">BibTeX</option><option value="ris">RIS</option></select></label><label className="w-confirm"><input type="checkbox" checked={clean} onChange={e=>setClean(e.target.checked)}/>导出清洁稿（需通过阻断项检查）</label>{clean&&<label className="w-confirm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>我已核对结论、数字、统计、来源与各章一致性</label>}<p>草稿的参考文献按正文首次出现的顺序编号。引文证据与其他问题可在整稿检查中查看。Word 正文可直接编辑。</p><button className="w-primary" onClick={()=>act(async()=>{const r=await api.writingExport(projectId,{format,clean,authorConfirmed:confirmed});if(r){notify('已导出：'+r.target);close();}},'正在生成可编辑稿件…')}><Download size={17}/>选择保存位置并导出</button></WDialog>;}
