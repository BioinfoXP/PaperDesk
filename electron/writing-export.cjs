const fs=require('node:fs');
const path=require('node:path');
const {Document,Packer,Paragraph,TextRun,HeadingLevel,ImageRun,ExternalHyperlink}=require('docx');
const {ZipFile}=require('yazl');
const {pipeline}=require('node:stream/promises');
const {LABELS}=require('./writing-store.cjs');
const {compareWritingSections,MIN_REFERENCES,referenceUrl,stripMethodPlaceholders,citationOccurrences,occurrenceReviewed}=require('./writing-policy.mjs');
const {createCitationView,referenceDetails}=require('./writing-citations.mjs');
const {renderFigureReferences}=require('./writing-figures.mjs');
const {parseInlineRuns}=require('./writing-richtext.mjs');
const {isStyleSample}=require('./writing-style-source.cjs');
const {DECLARATIONS,NATURE_INITIAL,evidenceGaps,needsFigureReading,hasDetail,reportingChecks}=require('./writing-reporting.cjs');
const ORDER=['abstract','intro','results','discussion','methods','legends'];
function model(w,project){const p=w.require(project).value,entities=w.entities(project),assets=entities.filter(e=>e.kind==='asset'&&!e.value.deleted),figs={};for(const type of ['main','supp','reference'])assets.filter(e=>e.value.type===type&&!isStyleSample(e.value)).sort((a,b)=>a.value.order-b.value.order||a.id.localeCompare(b.id)).forEach((e,i)=>figs[e.value.assetId]=(type==='supp'?'Figure S':type==='reference'?'Reference image ':'Figure ')+(i+1));const sections=entities.filter(e=>e.kind==='section'&&(!e.value.assetId||assets.some(a=>a.value.assetId===e.value.assetId))).sort((a,b)=>compareWritingSections(a,b,assets));const refs=new Map(entities.filter(e=>e.kind==='reference').map(e=>[e.value.refId,e.value]));const {render:renderCitations,numbers,suppNumbers,bibliographic,referencesFor,isSupplement}=createCitationView(p,refs,sections,assets);
  const render=(s,supp=false)=>renderCitations(renderFigureReferences(s,figs),supp);
  return {p,entities,assets,sections,figs,refs,numbers,suppNumbers,bibliographic,referencesFor,isSupplement,render};
}
function bibliography(ref,number){return number+'. '+referenceDetails(ref)+' https://doi.org/'+ref.doi;}
function audit(w,project){const m=model(w,project),issues=[],seen=new Set();const add=(id,message,level='block',details={})=>{
    const key=JSON.stringify([id,message,details.paragraphId]);if(seen.has(key))return;seen.add(key);issues.push({id,message,level,...details});
  };
  reportingChecks(m,add);
  const refTargets={
    intro:Number.isInteger(m.p.minIntroRefs)&&m.p.minIntroRefs>=0?m.p.minIntroRefs:MIN_REFERENCES.intro,
    discussion:Number.isInteger(m.p.minDiscussionRefs)&&m.p.minDiscussionRefs>=0?m.p.minDiscussionRefs:MIN_REFERENCES.discussion,
  };
  for(const [name,min] of Object.entries(refTargets)){
    if(min<=0)continue;
    const section=m.sections.find(e=>e.value.section===name);
    if(!section||!section.value.paragraphs.some(p=>p.text.trim()))continue;
    const distinct=new Set(citationOccurrences(section.value.paragraphs).filter(o=>m.refs.has(o.id)&&occurrenceReviewed(m.refs.get(o.id),m.p,o)).map(o=>m.refs.get(o.id).doi.toLowerCase())).size;
    if(distinct<min)add(section.id,LABELS[name]+' 已核对的不同文献 '+distinct+' 篇，低于最低目标 '+min+' 篇');
  }
  for(const section of ORDER.filter(s=>s!=='legends'))if(!m.sections.some(e=>e.value.section===section&&e.value.paragraphs.some(p=>p.text.trim())))add('section:'+section,`${LABELS[section]} 尚无正文`);
  for(const e of m.entities){if(e.heads.length>1)add(e.id,'有未解决的同步冲突');if(e.kind==='section'&&m.sections.some(s=>s.id===e.id)){
      const cited=new Set(citationOccurrences(e.value.paragraphs).map(o=>o.id));
      if(e.value.sourceSignature&&e.value.sourceSignature!==(e.value.sourceScope===2?w.sourceSignature(project,e.id,cited):w.sourceSignature(project,e.id)))add(e.id,'章节依据已更新，建议核对受影响的内容。','warning',{code:'changed-basis'});
      for(const [index,p] of e.value.paragraphs.entries()){
        const location={paragraphId:p.id,paragraph:index+1};
        if(/REMOVED FIGURE|INVALID FIGURE REFERENCE|\{\{/i.test(m.render(p.text,m.isSupplement(e))))add(e.id,'段落含失效图件或引用标记，请定位并修正。','block',location);
        if(/\[\d+(?:\s*[,–-]\s*\d+)*\]/.test(p.text))add(e.id,'发现固定引用编号，请从引文面板插入统一引用对象','block',location);
      }
      for(const occurrence of citationOccurrences(e.value.paragraphs)){
        const ref=m.refs.get(occurrence.id);
        if(!ref||!occurrenceReviewed(ref,m.p,occurrence))add(e.id,'引文需要核对证据'+(ref?'（'+ref.title+'）':''),'block',{paragraphId:e.value.paragraphs[occurrence.paragraph-1]?.id,paragraph:occurrence.paragraph});
      }
    }if(e.kind==='asset'&&!e.value.deleted&&['main','supp'].includes(e.value.type)){
      const {assetId}=e.value,figure=m.figs[assetId];
      const ev=w.entity(project,'evidence:'+assetId),cards=(ev?.value.panels||[]).filter(p=>!p.deleted);
      const gaps=cards.map(p=>({label:p.label,missing:evidenceGaps(p)})).filter(p=>p.missing.length);
      if(!cards.length||gaps.length||!ev?.value.confirmed){
        const canComplete=!cards.length||cards.some(needsFigureReading);
        const message=!cards.length?'尚无证据记录，可从原图补齐。':gaps.length?
          (canComplete?'证据记录缺项。':'剩余字段需查实验记录。')+gaps.slice(0,4).map(({label,missing})=>`${label || '未命名子图'} 缺${missing.join('、')}`).join('。')+(gaps.length>4?`等 ${gaps.length} 个子图。`:'。'):
          '证据已录入，等待作者确认。';
        add(ev?.id||e.id,`${figure} ${message}`,'block',{code:'figure-evidence',canComplete,assetId,panel:gaps[0]?.label,source:NATURE_INITIAL});
      }
      const legend=w.entity(project,'legend:'+assetId);
      if(!legend?.value.paragraphs.some(p=>p.text.trim()))add(legend?.id||e.id,`${figure} 尚无图例。`,'block',{code:'missing-legend',assetId,source:NATURE_INITIAL});
      if(e.value.type==='main'&&!w.entity(project,'result:'+assetId)?.value.paragraphs.some(p=>p.text.trim()))add('result:'+assetId,`${figure} 尚无结果段落。`,'block',{assetId});
      if(e.value.type==='supp'&&!e.value.links.length)add(e.id,`${figure} 尚未关联结果单元。`,'warning',{assetId});
    }
  }
  for(const e of m.entities.filter(e=>e.kind==='task'&&['streaming','waiting'].includes(e.value.status)))add(e.id,'生成尚未结束');
  return {issues,manual:['对照样本表和源数据核对分组、独立重复和统计值。','核对图文是否描述同一读数、比较与实验终点。','按目标期刊要求核对可用性、伦理、利益冲突和 AI 使用说明。'],at:Date.now()};
}
async function exportWriting(w,project,target,{format='bundle',clean=false,authorConfirmed=false}={}){
  const checks=audit(w,project);if(clean&&(!authorConfirmed||checks.issues.some(x=>x.level==='block')))throw Error('清洁稿需要处理阻断项，并由作者确认科学表述检查');const m=model(w,project);
  const paras=[],suppParas=[],lines=['# '+m.p.title,m.p.authors||''];
  const add=(arr,s,heading)=>{
    if(heading){arr.push(new Paragraph({text:s,heading}));return;}
    const runs=parseInlineRuns(s).map(r=>new TextRun({
      text:r.text,
      ...(r.bold?{bold:true}:{}),
      ...(r.italics?{italics:true}:{}),
      ...(r.superScript?{superScript:true}:{}),
      ...(r.subScript?{subScript:true}:{}),
    }));
    arr.push(new Paragraph({children:runs.length?runs:[new TextRun(s)],spacing:{after:180},keepNext:false}));
  };
  add(paras,m.p.title,HeadingLevel.TITLE);add(suppParas,m.p.title+' — Supplementary information',HeadingLevel.TITLE);if(m.p.authors)add(paras,m.p.authors);
  if(!clean){add(paras,'DRAFT');add(suppParas,'DRAFT');lines.push('DRAFT');}
  for(const e of m.sections){const asset=m.assets.find(a=>a.value.assetId===e.value.assetId),supp=asset?.value.type==='supp',arr=supp?suppParas:paras;const heading=LABELS[e.value.section]+(e.value.assetId?' — '+m.figs[e.value.assetId]:'');add(arr,heading,HeadingLevel.HEADING_1);lines.push('\n## '+heading);
    for(const p of e.value.paragraphs){const str=m.render(e.value.section==='methods'?stripMethodPlaceholders(p.text):p.text,supp);if(str.trim()){add(arr,str);lines.push(str+'\n');}}
    if(e.value.section==='legends'&&asset?.value.preview){try{const bytes=fs.readFileSync(w.file(project,asset.value.preview));const size=require('image-size').imageSize(bytes);const width=Math.min(550,size.width),height=width*size.height/size.width;arr.push(new Paragraph({children:[new ImageRun({data:bytes,type:'png',transformation:{width,height}})]}));}catch{checks.issues.push({id:asset.id,level:'warning',message:'Word 未能嵌入 '+m.figs[asset.value.assetId]+' 的预览'});}lines.push(`![${m.figs[asset.value.assetId]}](assets/${asset.value.file})`);}
  }
  for(const [key,heading] of Object.entries(DECLARATIONS)){
    const statement=m.p.declarations?.[key];
    if(!hasDetail(statement))continue;
    add(paras,heading,HeadingLevel.HEADING_1);
    for(const paragraph of statement.trim().split(/\n\s*\n/))add(paras,paragraph);
    lines.push('\n## '+heading,statement.trim(),'');
  }
  const bib=new Map();
  function appendReferences(entries,doc,heading,includeMarkdown){
    if(!entries.length)return;
    add(doc,heading,HeadingLevel.HEADING_1);
    if(includeMarkdown)lines.push('\n## '+heading);
    for(const {number,reference} of entries){
      if(!bib.has(reference.doi.toLowerCase()))bib.set(reference.doi.toLowerCase(),reference);
      const line=bibliography(reference,number);
      const link=referenceUrl(reference);
      if(link){
        doc.push(new Paragraph({children:[
          new TextRun(number+'. '+referenceDetails(reference)+' '),
          new ExternalHyperlink({link,children:[new TextRun({text:'https://doi.org/'+reference.doi,style:'Hyperlink'})]})
        ],spacing:{after:180}}));
      }else add(doc,line);
      if(includeMarkdown)lines.push(line);
    }
  }
  const mainEntries=[...m.numbers].map(([doi,number])=>({number,reference:m.bibliographic.get(doi)}));
  const supplement=m.sections.filter(m.isSupplement).flatMap(section=>section.value.paragraphs.map(p=>p.text));
  appendReferences(mainEntries,paras,'References',true);
  appendReferences(m.referencesFor(supplement,true),suppParas,'Supplementary references',m.p.suppNumbering==='independent');
  const esc=s=>String(s||'').replace(/[{}\\]/g,c=>'\\'+c).replace(/[\r\n]+/g,' ');
  const bibtex=[...bib.values()].map(r=>{
    const fields=[
      `  title={${esc(r.title)}}`,
      `  author={${r.authors.map(esc).join(' and ')}}`,
      `  journal={${esc(r.journal)}}`,
      `  year={${r.date.slice(0,4)}}`,
      ...(r.volume?[`  volume={${esc(r.volume)}}`]:[]),
      ...(r.issue?[`  number={${esc(r.issue)}}`]:[]),
      ...(r.pages?[`  pages={${esc(r.pages)}}`]:[]),
      ...(r.issn?.[0]?[`  issn={${esc(r.issn[0])}}`]:[]),
      ...(r.pmid?[`  pmid={${esc(r.pmid)}}`]:[]),
      `  doi={${esc(r.doi)}}`,
    ];
    return `@article{ref_${require('./writing-store.cjs').hash(r.doi).slice(0,20)},\n${fields.join(',\n')}\n}`;
  }).join('\n\n');
  const ris=[...bib.values()].map(r=>{
    const pageParts=String(r.pages||'').split(/\s*[-–—]\s*/).filter(Boolean);
    return [
      'TY  - JOUR',
      'TI  - '+r.title,
      ...r.authors.map(a=>'AU  - '+a),
      'JO  - '+r.journal,
      'PY  - '+r.date.slice(0,4),
      ...(r.volume?['VL  - '+r.volume]:[]),
      ...(r.issue?['IS  - '+r.issue]:[]),
      ...(pageParts[0]?['SP  - '+pageParts[0]]:[]),
      ...(pageParts[1]?['EP  - '+pageParts[1]]:[]),
      ...(r.issn?.[0]?['SN  - '+r.issn[0]]:[]),
      ...(r.pmid?['AN  - '+r.pmid]:[]),
      'DO  - '+r.doi,
      'ER  - ',
    ].join('\r\n');
  }).join('\r\n\r\n');
  const makeDoc=children=>Packer.toBuffer(new Document({creator:m.p.authors||'',title:m.p.title,styles:{default:{document:{run:{font:'Arial',size:22},paragraph:{spacing:{line:300}}}}},sections:[{properties:{page:{margin:{top:1440,bottom:1440,left:1440,right:1440}}},children}]}));
  let bytes;if(format==='docx')bytes=await makeDoc(paras);else if(format==='suppdocx')bytes=await makeDoc(suppParas);else if(format==='markdown'){const folder=path.basename(target,path.extname(target))+'-assets';fs.mkdirSync(path.join(path.dirname(target),folder),{recursive:true});for(const a of m.assets)fs.copyFileSync(w.file(project,a.value.file),path.join(path.dirname(target),folder,a.value.file));bytes=Buffer.from(lines.join('\n').replaceAll('](assets/',']('+encodeURI(folder)+'/'));}else if(format==='bib')bytes=Buffer.from(bibtex);else if(format==='ris')bytes=Buffer.from(ris);else if(format==='bundle'){
    const zip=new ZipFile();const partial=target+'.partial';const done=pipeline(zip.outputStream,fs.createWriteStream(partial));zip.on('error',e=>zip.outputStream.destroy(e));const revisions=w.store.query('SELECT record FROM writing_revisions WHERE project=?',[project]).map(r=>JSON.parse(r.record));zip.addBuffer(await makeDoc(paras),'manuscript.docx');zip.addBuffer(await makeDoc(suppParas),'supplement.docx');zip.addBuffer(Buffer.from(lines.join('\n')),'manuscript.md');zip.addBuffer(Buffer.from(bibtex),'references.bib');zip.addBuffer(Buffer.from(ris),'references.ris');zip.addBuffer(Buffer.from(JSON.stringify(checks,null,2)),'export-report.json');zip.addBuffer(Buffer.from(JSON.stringify({projectId:project,entities:m.entities,revisions},null,2)),'evidence-and-revisions.json');const originals=new Set(revisions.filter(r=>r.kind==='asset').flatMap(r=>[r.value.file,r.value.preview].filter(Boolean)));for(const name of originals)zip.addFile(w.file(project,name),'assets/'+name);zip.end();await done;fs.renameSync(partial,target);return {target,checks};
  }else throw Error('不支持的导出格式');
  require('./core.cjs').atomicWrite(target,bytes);return {target,checks};
}
module.exports={model,audit,exportWriting,bibliography};
