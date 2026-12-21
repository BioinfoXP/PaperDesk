const {manuscriptWordCount,INTRODUCTION_WORD_TARGET}=require('./writing-policy.mjs');
const {parseFigureReference}=require('./writing-figures.mjs');

const DECLARATIONS=Object.freeze({
  ethics:'Ethics statement',data:'Data availability',code:'Code availability',
  funding:'Funding',contributions:'Author contributions',interests:'Competing interests',ai:'AI use disclosure'
});
const NATURE_INITIAL='https://www.nature.com/nature/for-authors/initial-submission';
const REPORTING='https://www.nature.com/nature/editorial-policies/reporting-standards';
const ARRIVE='https://arriveguidelines.org/arrive-guidelines';
const REMARK='https://pubmed.ncbi.nlm.nih.gov/22642691/';
const GEO=/\bGSE\d{1,9}\b/gi;
const EDITORIAL_PLACEHOLDER=/\[\s*(?:TO\s+(?:CONFIRM|COMPLETE|VERIFY)|TBD|待补充|待核对)\b|\[(?:待补充|待核对)[^\]]*\]|\b(?:specific\s+)?(?:statistical\s+tests?|tests? and analysis procedures|protocol details|sample sizes?)\s+(?:used\s+)?(?:were|are|was|is)\s+(?:not available|not provided|not specified|to be confirmed)\b|\b(?:the\s+)?(?:image|figure|plot)\s+(?:does not|doesn['’]t|did not|cannot)\s+(?:specify|show|provide|state|indicate|reveal)\b/i;
const METHODS_TEST=/\b(?:Wilcoxon|Mann[– -]Whitney|Kruskal[– -]Wallis|ANOVA|analysis of variance|Fisher['’]s exact|chi[– -]squared?|t[– -]tests?|log[– -]rank|permutation test|Cox\s+(?:regression|proportional)|(?:logistic|linear|negative binomial|mixed[– -]effects)\s+(?:model|regression)|DESeq2|edgeR|limma|MAST|muscat|scCODA)\b|χ[²2]/i;
const ANIMAL=/\b(?:xenografts?|orthotopic|mice|murine|rodents?|animal model|mouse model)\b/i;
const HUMANS=/\b(?:patients?|participants?|human\s+(?:tissue|samples?|subjects?|cohorts?))\b/i;
const SURVIVAL=/\b(?:Kaplan[– -]Meier|hazard[– -]ratios?|survival curves|Cox regression)\b/i;
const MATERIAL_REQUIRED=Object.freeze({observation:'结果读数',source:'来源定位'});
const QUANTITATIVE_FIELDS=Object.freeze({design:'组别与对照',n:'样本数与独立重复单位',statistics:'统计与误差定义',method:'分析或实验方法'});
const hasDetail=text=>typeof text==='string'&&!!text.trim()&&!EDITORIAL_PLACEHOLDER.test(text);
const notApplicable=text=>/^(?:n\s*\/\s*a|not applicable|无|不适用)[.。]?$/i.test(text?.trim()||'');

function panelRequirements(panel){
  if(panel.readout==='schematic')return MATERIAL_REQUIRED;
  if(panel.readout==='descriptive')return {...MATERIAL_REQUIRED,design:'组别与对照',method:'观察或成像方法'};
  if(panel.readout==='quantitative')return {...MATERIAL_REQUIRED,...QUANTITATIVE_FIELDS};
  return MATERIAL_REQUIRED;
}
function evidenceGaps(panel){
  const fields=Object.entries(panelRequirements(panel)).filter(([key])=>!hasDetail(panel[key])||notApplicable(panel[key]));
  return [...(!panel.readout?['证据类型']:[]),...fields.map(([,label])=>label)];
}
function needsFigureReading(panel){
  return !panel.readout||Object.keys(MATERIAL_REQUIRED).some(key=>!hasDetail(panel[key])||notApplicable(panel[key]));
}
function manuscriptProseIssues(text,section){
  const issues=[];
  if(EDITORIAL_PLACEHOLDER.test(text))issues.push('正文含缺失资料说明或占位语，请补齐来源或把说明移到检查清单。');
  if(section==='abstract'&&/\{\{(?:fig|cite):/.test(text))issues.push('摘要含正文引用标记，请按期刊要求独立表述主要结果。');
  return issues;
}
function datasetOccurrences(sections){
  return sections.flatMap(section=>section.value.paragraphs.flatMap(paragraph=>
    [...new Set(Array.from(paragraph.text.matchAll(GEO),m=>m[0].toUpperCase()))].map(accession=>({
      accession,id:section.id,paragraphId:paragraph.id,text:paragraph.text
    }))));
}
function reportingChecks(model,add){
  const {p,sections,assets,figs}=model;
  const filled=sections.filter(e=>e.value.paragraphs.some(p=>p.text.trim()));
  const allText=filled.filter(e=>e.value.section!=='legends').flatMap(e=>e.value.paragraphs.map(p=>p.text)).join('\n');
  const methods=filled.find(e=>e.value.section==='methods');
  const methodsText=methods?.value.paragraphs.map(p=>p.text).join('\n')||'';
  const animalStudy=ANIMAL.test(allText)||/\btumou?r[– -]volume trajector/i.test(allText)&&/\b(?:knockdown|overexpression|shCtrl|oeCtrl)\b/i.test(allText);
  const issue=(code,id,message,options={})=>add(id,message,options.level||'block',{code,...options});
  if(!p.authors.trim())issue('authors','project','补充稿件作者与单位。');
  if(!p.journal?.trim()||p.journal==='General evidence-led research')issue('journal','project','当前使用通用写作配置。选定期刊后核对稿型、字数及声明要求。',{level:'warning'});
  const statements=p.declarations||{};
  const needed=['data',...(p.type==='omics'||/\b(?:custom code|scripts?|bioinformatic|scRNA-seq|RNA sequencing)\b/i.test(allText)?['code']:[]),...(HUMANS.test(allText)||animalStudy?['ethics']:[])];
  for(const field of needed){
    if(!hasDetail(statements[field])||notApplicable(statements[field]))issue('statement-'+field,'project',{
      data:'补充数据可用性声明，说明数据位置或访问条件。',code:'补充代码可用性声明，说明分析代码位置或访问条件。',ethics:'说明人体或动物研究的伦理依据，含适用的批准、豁免或公开数据使用情况。'
    }[field],{source:field==='ethics'&&animalStudy?ARRIVE:REPORTING});
  }
  const optional=['funding','contributions','interests'].filter(key=>!hasDetail(statements[key]));
  if(optional.length)issue('statement-other','project','按目标期刊补齐适用的经费、作者贡献和利益冲突声明。',{level:'warning'});
  if(model.entities.some(e=>e.kind==='task'&&e.value.adoptedAt)&&!hasDetail(statements.ai))issue('statement-ai','project','本稿有 AI 写入记录。按目标期刊政策核对并补充适用的 AI 使用说明。',{level:'warning',source:'https://www.nature.com/nature/editorial-policies/ai'});
  if(methods&&(/\b(?:significan\w*|statistical|p\s*(?:=|<|>|≤)|hazard[– -]ratio|odds ratio)\b/i.test(allText)||/\b(?:Statistical analysis|Statistics)\b/i.test(methodsText))&&!METHODS_TEST.test(methodsText)){
    const paragraph=methods.value.paragraphs.find(p=>/\bstatistic/i.test(p.text));
    issue('statistics',methods.id,'方法中未识别到具体统计检验。请对照源数据核对检验、独立重复单位、效应量和多重比较处理。',{paragraphId:paragraph?.id,source:NATURE_INITIAL,level:'warning'});
  }
  if(animalStudy&&!(/\b(?:mice|mouse|murine|rodents?|rats?)\b/i.test(methodsText)&&/\b(?:implant(?:ed|ation)?|inject(?:ed|ion)?|xenograft|orthotopic|allograft|transgenic|knockout|inoculat(?:ed|ion))\b/i.test(methodsText))){
    issue('animal-methods',methods?.id||'section:methods','核对动物实验方法，写明模型、品系、分组、重复单位和实验终点。',{source:ARRIVE,level:ANIMAL.test(allText)?'block':'warning'});
  }
  if(SURVIVAL.test(allText)&&!(/\b(?:overall survival|recurrence[– -]free survival|progression[– -]free survival|disease[– -]free survival|disease[– -]specific survival)\b/i.test(methodsText)&&/\b(?:cut[– -]?off|threshold|median split|continuous predictor|continuous variable|continuously)\b/i.test(methodsText))){
    issue('survival-methods',methods?.id||'section:methods','正文报告生存或风险比。请补充终点、分组阈值或连续建模方式、事件数与协变量。',{level:'warning',source:REMARK});
  }
  const figureAssets=new Map(assets.map(a=>[a.value.assetId,a.value]));
  const usedSupp=new Set();
  for(const e of filled){
    const {section,assetId,paragraphs}=e.value;
    const introWords=section==='intro'?manuscriptWordCount(paragraphs.map(p=>p.text).join('\n\n')):null;
    if(introWords!==null&&(introWords<INTRODUCTION_WORD_TARGET.min||introWords>INTRODUCTION_WORD_TARGET.max))issue('intro-length',e.id,`引言 ${introWords} 英文词。常规建议为 ${INTRODUCTION_WORD_TARGET.min}–${INTRODUCTION_WORD_TARGET.max} 词，定稿以期刊要求为准。`,{level:'warning'});
    for(const [index,paragraph] of paragraphs.entries()){
      const location={paragraphId:paragraph.id,paragraph:index+1};
      for(const message of manuscriptProseIssues(paragraph.text,section))issue('editorial-note',e.id,message,{...location,level:section==='abstract'&&!EDITORIAL_PLACEHOLDER.test(paragraph.text)?'warning':'block'});
      for(const match of paragraph.text.matchAll(/\{\{fig:([^{}]+)\}\}/g)){
        let figure;
        try{figure=parseFigureReference(match[1]);}catch{continue;}
        const asset=figureAssets.get(figure.id);
        if(!asset)continue;
        const label=figs[figure.id];
        if(section==='results'){
          if(asset.type==='supp')usedSupp.add(figure.id);
          if(asset.type==='reference'||asset.type==='supp'&&!asset.links.includes(assetId))issue('figure-scope',e.id,`${label} 不属于本结果单元的研究证据，请检查来源或补图关联。`,location);
          if(asset.type==='main'&&figure.id!==assetId)issue('cross-main',e.id,`本节引用了另一结果单元的 ${label}，请核对所指结果。`,{...location,level:'warning'});
        }
        if(section==='legends'&&figure.id===assetId)issue('legend-own-number',e.id,'本图图例中重复插入了自身图号。',{...location,level:'warning'});
      }
    }
  }
  for(const [id,asset] of figureAssets){
    if(asset.type==='supp'&&asset.links.length&&filled.some(e=>e.value.section==='results'&&asset.links.includes(e.value.assetId))&&!usedSupp.has(id)){
      issue('uncited-supplement','asset:'+id,`${figs[id]} 已关联主图但未在结果中引用。核对其实际支撑的论点或保留为独立补充资料。`,{level:'warning'});
    }
  }
}

module.exports={DECLARATIONS,NATURE_INITIAL,REPORTING,GEO,evidenceGaps,needsFigureReading,hasDetail,notApplicable,manuscriptProseIssues,datasetOccurrences,reportingChecks};
