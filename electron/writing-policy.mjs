export const clean=s=>String(s||'').replace(/<[^>]*>/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
export const norm=s=>clean(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
// PubMed uses the indexed title or abbreviation. Keep matching exact even for
// journals whose display titles differ between Crossref and PubMed.
const journalNames=[
  ['Advanced Science','Adv Sci (Weinh)','Advanced science (Weinheim, Baden-Wurttemberg, Germany)','2198-3844'],
  ['Science','Science (New York, N.Y.)','0036-8075','1095-9203'],
  ['Nature Medicine','Nat Med','1078-8956','1546-170X'],
  ['Nature Genetics','Nat Genet','1061-4036','1546-1718'],
  ['Nature Biotechnology','Nat Biotechnol','1087-0156','1546-1696'],
  ['Science Translational Medicine','Sci Transl Med','1946-6234','1946-6242'],
];
const journalByName=new Map(journalNames.flatMap(names=>names.map(name=>[norm(name),names])));
const journalKey=name=>norm(journalByName.get(norm(name))?.[0]||name);
export const pubmedJournal=name=>journalByName.get(norm(name))?.[1]||name;

export function cutoff(now=new Date()){const d=new Date(now);d.setUTCFullYear(d.getUTCFullYear()-5);return d.toISOString().slice(0,10);}
export function eligibility(reference,project,now=new Date()) {
  const today=now.toISOString().slice(0,10),date=reference.date||'',start=cutoff(now);
  const precise=/^\d{4}-\d{2}-\d{2}$/.test(date),year=Number(date.slice(0,4));
  const recent=precise?date>=start&&date<=today:year>Number(start.slice(0,4))&&year<Number(today.slice(0,4));
  const classic=project.allowClassics&&reference.classicReason?.trim(),journals=project.journals||[];
  const journalAllowed=!journals.length||journals.some(j=>[reference.journal,...(reference.issn||[])].some(v=>journalKey(v)===journalKey(j)));
  const sourceException=typeof reference.sourceException==='string'&&reference.sourceException.trim().length>0;
  return {recent:!!recent,datePending:!precise&&(year===Number(start.slice(0,4))||year===Number(today.slice(0,4))),journalAllowed,sourceException,window:[start,today],eligible:!!(((recent||classic)&&journalAllowed||sourceException)&&reference.identity==='verified'&&!reference.warnings?.length)};
}
export function hasQuote(r){const source=r.scope==='fulltext'?r.fullText?.text:r.abstract;const normalize=s=>String(s||'').replace(/\s+/g,' ').trim();return normalize(source).includes(normalize(r.quote))&&normalize(r.quote).length>=12;}
const hasEvidence=(r,project)=>!r.deleted&&['abstract','fulltext'].includes(r.scope)&&
  r.quote?.trim()&&r.claim?.trim()&&r.locator?.trim()&&eligibility(r,project).eligible&&hasQuote(r);
const evidenceKey=r=>JSON.stringify([r.doi,r.scope,r.quote,r.locator,r.scope==='fulltext'?r.fullText?.file:r.abstractSource]);
export const reviewMatchesSource=(review,r)=>review?.evidence===evidenceKey(r)&&['assistant','ai'].includes(review.by);
export function usable(r,project){return hasEvidence(r,project)&&!!(r.confirmed||r.citationReviews?.some(review=>reviewMatchesSource(review,r)));}
export function provisional(r,project){return !usable(r,project)&&r.autoProposed===true&&r.scope==='abstract'&&!!hasEvidence(r,project);}

const sentences=new Intl.Segmenter('en',{granularity:'sentence'});
const citationPattern=/\{\{cite:([^{}]+)\}\}/g;
export function citationOccurrences(paragraphs){
  return paragraphs.flatMap(({text},i)=>Array.from(sentences.segment(text)).flatMap(({segment})=>{
    const citations=[...segment.matchAll(citationPattern)];
    const context=clean(segment.replace(citationPattern,'').replace(/\{\{fig:([^{}]+)\}\}/g,'').replace(/\s+([,.;!?])/g,'$1'));
    return citations.map((match,j)=>({
      id:match[1],paragraph:i+1,
      context,
      position:j
    }));
  }));
}
export function occurrenceReviewed(ref,project,occurrence){
  return !!hasEvidence(ref,project)&&!!(ref.confirmed||ref.citationReviews?.some(review=>
    reviewMatchesSource(review,ref)&&review.context===occurrence.context&&review.position===occurrence.position));
}
export function evidenceReview(ref,occurrence,by,note){
  return {context:occurrence.context,position:occurrence.position,by,note,evidence:evidenceKey(ref),at:new Date().toISOString()};
}
export const MIN_REFERENCES=Object.freeze({intro:10,discussion:15});
export const INTRODUCTION_WORD_TARGET=Object.freeze({min:400,max:500});

export function manuscriptWordCount(text){
  const prose=text.replace(/\{\{(?:cite|fig):[^{}]+\}\}/g,' ');
  return prose.match(/[\p{L}\p{N}]+(?:[’'\-\u2010\u2011][\p{L}\p{N}]+|(?<=\p{N})[.,]\p{N}+)*/gu)?.length||0;
}

export function countCitedDois(paragraphs,references){
  const doiById=new Map(references.map(ref=>[ref.id,ref.doi?.trim().toLowerCase()]));
  const cited=new Set();
  for(const text of paragraphs){
    for(const match of text.matchAll(/\{\{cite:([^}]+)\}\}/g)){
      const doi=doiById.get(match[1]);
      if(doi)cited.add(doi);
    }
  }
  return cited.size;
}
export function compareWritingSections(a,b,assets){const order=['abstract','intro','results','discussion','methods','legends'],aa=assets.find(x=>x.value.assetId===a.value.assetId)?.value,bb=assets.find(x=>x.value.assetId===b.value.assetId)?.value;const rank=x=>x?({main:0,supp:1,reference:2,material:3}[x.type]??4):-1;return order.indexOf(a.value.section)-order.indexOf(b.value.section)||rank(aa)-rank(bb)||(aa?.order||0)-(bb?.order||0)||a.id.localeCompare(b.id);}


export function stripMethodPlaceholders(text, onGap=()=>{}){
  const marker=/[ \t]*\[\s*TO\s+CONFIRM\b\s*[:：]?\s*((?:[^\[\]]|\[[^\[\]]*\])*)\][ \t]*/gi;
  return text.replace(marker,(match,detail,index)=>{
    if(detail.trim())onGap(detail.trim());
    const before=text[index-1],after=text[index+match.length];
    return before&&after&&/\S/.test(before)&&/[A-Za-z0-9]/.test(after)?' ':'';
  }).replace(/^[ \t]*\.[ \t]*$/gm,'').replace(/([.!?])\.(?=\s|$)/g,'$1').trim();
}


export function referenceUrl({doi,pmid}){
  if(typeof pmid==='string'&&/^\d{1,12}$/.test(pmid))return 'https://pubmed.ncbi.nlm.nih.gov/'+pmid+'/';
  if(typeof doi==='string'&&/^10\.\d{4,9}\/[^\s\x00-\x1F]+$/.test(doi)){
    // Preserve DOI path components and encode URL delimiters in the identifier.
    return 'https://doi.org/'+encodeURIComponent(doi).replace('%2F','/');
  }
  return '';
}
