import {usable,provisional} from './writing-policy.mjs';

const cite=String.raw`\{\{cite:[^{}]+\}\}`;
const series=cite+String.raw`(?:(?:[ \t]*[,;][ \t]*|[ \t]+)`+cite+')*';
export const citationGroup=String.raw`\([ \t]*`+series+String.raw`[ \t]*\)|`+series;
const superscript='⁰¹²³⁴⁵⁶⁷⁸⁹';
const citationToken=/\{\{cite:([^{}]+)\}\}/g;
const normalizedDoi=ref=>ref.doi.trim().toLowerCase();

function authorSurname(author) {
  const clean = String(author || '').trim();
  if (!clean) return 'Unknown';
  if (clean.includes(',')) return clean.split(',')[0].trim() || 'Unknown';
  const parts = clean.split(/\s+/).filter(Boolean);
  return parts.at(-1) || clean;
}

function authorYearLabel(ref) {
  const authors = Array.isArray(ref?.authors) ? ref.authors.filter(Boolean) : [];
  const year = String(ref?.date || '').slice(0, 4) || 'n.d.';
  if (!authors.length) return `Unknown, ${year}`;
  if (authors.length === 1) return `${authorSurname(authors[0])}, ${year}`;
  if (authors.length === 2) return `${authorSurname(authors[0])} & ${authorSurname(authors[1])}, ${year}`;
  return `${authorSurname(authors[0])} et al., ${year}`;
}

export function createCitationView(project,references,sections,assets){
  const numbers=new Map(),suppNumbers=new Map(),bibliographic=new Map();
  const eligible=new Map([...references].filter(([,ref])=>usable(ref,project)||provisional(ref,project)));
  const numberMap=supplement=>supplement&&project.suppNumbering==='independent'?suppNumbers:numbers;
  const isSupplement=section=>assets.some(asset=>asset.value.assetId===section.value.assetId&&asset.value.type==='supp');
  for(const section of sections){
    const map=numberMap(isSupplement(section));
    for(const {text} of section.value.paragraphs){
      for(const [,id] of text.matchAll(citationToken)){
        const ref=eligible.get(id);
        if(!ref)continue;
        const doi=normalizedDoi(ref);
        if(!map.has(doi))map.set(doi,map.size+1);
        if(!bibliographic.has(doi))bibliographic.set(doi,ref);
      }
    }
  }
  function render(text,supplement=false){
    const map=numberMap(supplement);
    return String(text||'').replace(new RegExp(citationGroup,'g'),group=>{
      const labels=new Set();
      const authorLabels=new Map();
      let unavailable=false;
      for(const [,id] of group.matchAll(citationToken)){
        const ref=eligible.get(id);
        const doi=ref&&normalizedDoi(ref);
        const number=doi&&map.get(doi);
        if(number){
          labels.add(number);
          if(!authorLabels.has(doi))authorLabels.set(doi,authorYearLabel(bibliographic.get(doi)||ref));
        }else unavailable=true;
      }
      if(project.citationStyle==='author-year'){
        const joined=[...authorLabels.values()].join('; ');
        const formatted=joined?'('+joined+')':'';
        return formatted+(unavailable?(formatted?' ':'')+'[?]':'');
      }
      const label=[...labels].sort((a,b)=>a-b).join(', ');
      const numbered=label?(project.citationStyle==='superscript'
        ?label.replace(/\d/g,d=>superscript[d]):'['+label+']'):'';
      return numbered+(unavailable?(numbered?' ':'')+'[?]':'');
    });
  }
  function referencesFor(paragraphs,supplement=false){
    const map=numberMap(supplement),cited=new Set();
    for(const text of paragraphs){
      for(const [,id] of text.matchAll(citationToken)){
        const ref=eligible.get(id);
        if(ref)cited.add(normalizedDoi(ref));
      }
    }
    return [...cited].filter(doi=>map.has(doi)).map(doi=>({number:map.get(doi),reference:bibliographic.get(doi)}))
      .sort((a,b)=>a.number-b.number);
  }
  return {render,numbers,suppNumbers,bibliographic,referencesFor,isSupplement};
}

export function referenceDetails(ref){
  const volume=ref.volume?(ref.volume+(ref.issue?'('+ref.issue+')':'')):'';
  const location=[volume,ref.pages].filter(Boolean).join(', ');
  const publication=[ref.journal,location].filter(Boolean).join(' ');
  const year=ref.date.slice(0,4);
  return [ref.authors.join(', '),ref.title,publication+(year?' ('+year+')':'')]
    .filter(Boolean).map(part=>/[.!?]$/.test(part)?part:part+'.').join(' ');
}

export function previewCitationSections(sections,sectionId,task,{insert=false}={}){
  return sections.map(section=>{
    if(section.id!==sectionId)return section;
    const text=task.proposal.paragraph;
    const paragraphs=task.wholeChapter?[{text}]:
      section.value.paragraphs.flatMap(p=>p.id!==task.paragraphId?[p]:insert?[p,{text}]:[{...p,text}]);
    return {...section,value:{...section.value,paragraphs}};
  });
}
