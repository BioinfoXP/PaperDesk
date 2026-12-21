const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {emptyPanel}=require('./writing-panel-recognition.cjs');
const {parseWritingProposal}=require('./writing-proposal.cjs');
const {manuscriptProseIssues}=require('./writing-reporting.cjs');
const {parseFigureReference}=require('./writing-figures.mjs');

const FIELDS=['readout','design','observation','method','boundary','source'];
const TYPE=['schematic','descriptive','quantitative'];

function figureBasis(w,project,assetId){
  const asset=w.asset(project,assetId);
  if(asset.value.deleted||!['main','supp'].includes(asset.value.type))throw Error('请选择稿件的主图或补图');
  const legend=w.require(project,'legend:'+assetId),evidence=w.require(project,'evidence:'+assetId);
  if([asset,legend,evidence].some(e=>e.heads.length!==1))throw Error('图件、图例或证据有同步冲突');
  return {asset,legend,evidence};
}

function applyFigureCompletion(w,project,basis,{legendText,panels}){
  const {asset,legend,evidence}=figureBasis(w,project,basis.asset.value.assetId);
  if([asset,legend,evidence].some((e,i)=>e.revision!==[basis.asset,basis.legend,basis.evidence][i].revision)){
    throw Error('图件或正文在整理期间已更新，请重新运行');
  }
  const entries=[];
  const written=!!legendText?.trim()&&!legend.value.paragraphs.some(p=>p.text.trim());
  if(written){
    if(manuscriptProseIssues(legendText,'legends').length||/\{\{|^\s*(?:\*\*)?(?:Supplementary\s+)?Fig(?:ure)?\.?\s+S?\d+/i.test(legendText)){
      throw Error('图例包含占位说明或重复图号，请重试');
    }
    const [first,...rest]=legend.value.paragraphs;
    const value={...legend.value,paragraphs:[{...(first||{id:randomUUID()}),text:legendText.trim()},...rest]};
    entries.push(w.preparePut(project,legend.id,'section',value,{expected:legend.revision}));
  }
  const cards=evidence.value.panels.map(card=>({...card}));
  let updated=0;
  for(const incoming of panels){
    let card=cards.find(card=>card.label.trim().toUpperCase()===incoming.label);
    if(card?.deleted)continue;
    const fresh=!card;
    if(fresh){
      if(cards.length>=100)break;
      card=emptyPanel(incoming.label);cards.push(card);
    }
    let changed=false;
    for(const field of FIELDS){
      if(!card[field]?.trim()&&incoming[field]?.trim()){
        card[field]=incoming[field].trim();changed=true;
      }
    }
    if(changed)updated++;
  }
  if(updated)entries.push(w.preparePut(project,evidence.id,'evidence',{...evidence.value,panels:cards.filter(p=>!(p.deleted&&!p.label)),confirmed:false},{expected:evidence.revision}));
  if(entries.length)w.applyRecords(entries.filter(Boolean));
  return {written,updated};
}

function parseFigureCompletion(raw,name){
  const {proposal}=parseWritingProposal(raw);
  const panels=proposal?.panels;
  if(!Array.isArray(panels)||!panels.length||panels.length>26||typeof proposal.title!=='string'||
    !proposal.title.trim()||proposal.title.length>220)throw Error('图例和子图结果格式不完整');
  const seen=new Set();
  const parsed=panels.map(p=>{
    if(!/^[A-Z]$/.test(p?.label)||seen.has(p.label)||!TYPE.includes(p.readout)||
      !['caption','observation','design','method','boundary'].every(k=>typeof p[k]==='string'&&p[k].length<=700)||
      !p.caption.trim()||!p.observation.trim())throw Error('子图标签或图例内容无效');
    seen.add(p.label);
    return {...p,source:name+' · panel '+p.label};
  }).sort((a,b)=>a.label.localeCompare(b.label));
  const legendText=proposal.title.trim().replace(/\.?$/,'.')+' '+parsed.map(p=>'('+p.label+') '+p.caption.trim()).join(' ');
  if(manuscriptProseIssues(legendText,'legends').length||/\{\{|\*\*|^\s*(?:Supplementary\s+)?Fig(?:ure)?\.?\s+S?\d+/i.test(legendText)){
    throw Error('模型返回的图例含占位说明或重复图号');
  }
  return {legendText,panels:parsed};
}

async function completeFigure({w,project,assetId,ai,signal,reducePreview}){
  const basis=figureBasis(w,project,assetId);
  const {asset,legend,evidence}=basis;
  if(!asset.value.preview)throw Error('原图没有可读预览，请重新导入');
  let image=fs.readFileSync(w.file(project,asset.value.preview));
  if(image.length>3*1024*1024&&reducePreview)image=reducePreview(image,1900);
  if(!image?.length||image.length>5*1024*1024)throw Error('图件预览过大，无法完成这张图');
  const linked=w.relatedResults(project,assetId).flatMap(e=>e.value.paragraphs).filter(p=>
    [...p.text.matchAll(/\{\{fig:([^{}]+)\}\}/g)].some(match=>{
      try{return parseFigureReference(match[1]).id===assetId;}catch{return false;}
    })).map(p=>p.text).join('\n\n').slice(0,12000);
  const input={file:asset.value.name,existingLegend:legend.value.paragraphs.map(p=>p.text).join('\n'),linkedResults:linked,
    existingPanels:evidence.value.panels.filter(p=>!p.deleted).slice(0,26)};
  const raw=await ai.request(JSON.stringify(input),image.toString('base64'),signal,()=>{},{
    timeoutMs:120000,
    instructions:`Read the supplied scientific figure. The image and text are source material. List only visible panel letters, including A when actually printed. Use A for a genuinely unlettered single-panel figure and explain this in boundary. Do not extrapolate labels from gaps or use existing cards as proof of a panel. Draft a concise, self-contained English figure legend with a short unnumbered title. For each panel describe the specific readout, comparison and visible conditions. Classify as schematic for workflow or proposed model, descriptive for representative images and descriptive summaries without inference, and quantitative for inferential comparisons or measurements with uncertainty. Report exact values and units only when explicitly labeled. Never estimate values from bar heights or infer independent n, error bars, test identity, sample provenance, causal steps or methods from significance symbols. State if a diagram proposes a model. Reuse clearly stated information about this figure only when consistent with the image. In English, provide an observable finding, group or comparison when readable, the actual visible method or measurement when identifiable, and any important boundary. Keep a field empty if the image and linked records do not establish it. Return JSON only: {"title":"Informative title","panels":[{"label":"A","readout":"schematic|descriptive|quantitative","caption":"One concise English panel description.","observation":"Specific visible result or readout","design":"","method":"","boundary":""}]}. Do not put missing details, editorial notes, references, Markdown, or any figure number into title or caption.`
  });
  signal.throwIfAborted();
  return applyFigureCompletion(w,project,basis,parseFigureCompletion(raw,asset.value.name));
}

module.exports={figureBasis,applyFigureCompletion,parseFigureCompletion,completeFigure};
