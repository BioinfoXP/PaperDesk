// Common terminology is suggested only when its spelling occurs in the manuscript.
const standardTerms={
  HCC:'hepatocellular carcinoma',
  MVI:'microvascular invasion',
  'scRNA-seq':'single-cell RNA sequencing',
  CNA:'copy-number alteration',
  UMAP:'uniform manifold approximation and projection',
  LSEC:'liver sinusoidal endothelial cell',
  HUVEC:'human umbilical vein endothelial cell',
  LISI:'local inverse Simpson’s index',
  kBET:'k-nearest neighbor batch-effect test',
  EndMT:'endothelial-to-mesenchymal transition',
  GEO:'Gene Expression Omnibus',
  'TCGA-LIHC':'The Cancer Genome Atlas Liver Hepatocellular Carcinoma cohort',
  'FITC-dextran':'fluorescein isothiocyanate–labeled dextran',
  'Ro/e':'observed-to-expected ratio',
  SREBP1:'sterol regulatory element-binding protein 1',
  Gal3:'galectin-3',
  LGALS3:'galectin 3 gene',
  SREBF1:'sterol regulatory element binding transcription factor 1 gene',
  'TCGA_LIHC':'The Cancer Genome Atlas Liver Hepatocellular Carcinoma cohort',
  'VE-cadherin':'vascular endothelial cadherin',
  VEGFA:'vascular endothelial growth factor A',
  VEGF:'vascular endothelial growth factor',
  VEGFR2:'vascular endothelial growth factor receptor 2',
  FGF2:'fibroblast growth factor 2',
  ETV5:'ETS variant transcription factor 5',
  CLTB:'clathrin light chain B',
  'PD-L1':'programmed death ligand 1',
  MAIT:'mucosal-associated invariant T',
  vWF:'von Willebrand factor',
  TIMES:'tumor immune microenvironment spatial score'
};
const tokenPattern=/[\p{L}\d]+(?:[/_-][\p{L}\d]+)*/gu;
const key=s=>s.trim().toLowerCase();
const heading={intro:'引言',results:'结果',methods:'材料与方法',discussion:'讨论',abstract:'摘要',legends:'图例'};

export function collectTerms(entities){
  const saved=new Set(entities.filter(e=>e.kind==='term').map(e=>key(e.value.name)));
  const sections=entities.filter(e=>e.kind==='section');
  const activeAssets=new Set(entities.filter(e=>e.kind==='asset'&&!e.value.deleted).map(e=>e.value.assetId));
  const found=new Map();
  const standard=new Map(Object.entries(standardTerms).map(([name,preferred])=>[key(name),{name,preferred}]));
  for(const {value} of sections){
    if(value.assetId&&!activeAssets.has(value.assetId))continue;
    for(const paragraph of value.paragraphs){
      const text=paragraph.text.replace(/\{\{[^{}]+\}\}/g,' ');
      const used=new Set([...text.matchAll(tokenPattern)].map(m=>key(m[0])));
      for(const token of [...used])if(/-positive$|-negative$|-associated$|-enriched$/.test(token))used.add(token.slice(0,token.lastIndexOf('-')));
      for(const match of text.matchAll(/([A-Za-z][A-Za-z0-9 /’'-]{3,180})\s+\(([A-Z][A-Z0-9]{1,9})\)/g)){
        const name=match[2],id=key(name);
        if(saved.has(id)||found.get(id)?.note.startsWith('正文已定义'))continue;
        const words=match[1].trim().split(/[\s-]+/);
        const initials=name.replace(/\d/g,'');
        if(initials.length<2||words.length<initials.length)continue;
        const expansion=words.slice(-initials.length);
        if(expansion.map(word=>word[0].toUpperCase()).join('')!==initials)continue;
        found.set(id,{name,preferred:expansion.join(' '),note:'正文已定义 · '+heading[value.section]});
      }
      for(const [id,term] of standard){
        if(!used.has(id)||saved.has(id)||found.has(id))continue;
        found.set(id,{...term,note:'识别位置 · '+heading[value.section]});
      }
    }
  }
  return [...found.values()].sort((a,b)=>a.name.localeCompare(b.name,'en'));
}
