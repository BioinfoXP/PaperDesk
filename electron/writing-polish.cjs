const {figureReference,parseFigureReference}=require('./writing-figures.mjs');

const referencePattern=/\{\{(?:fig|cite):[^{}]+\}\}/g;
const sentences=new Intl.Segmenter('en',{granularity:'sentence'});
const splitPolish=text=>text.split(/\r?\n\s*\r?\n/).map(p=>p.trim()).filter(Boolean);
const equal=(left,right)=>JSON.stringify(left)===JSON.stringify(right);

function references(text){
  return (text.match(referencePattern)||[]).map(token=>{
    if(!token.startsWith('{{fig:'))return token;
    try{
      const {id,panels}=parseFigureReference(token.slice(6,-2));
      return figureReference(id,panels);
    }catch{return token;}
  });
}

function facts(text){
  const prose=text.replace(referencePattern,' ');
  // Symbols and accessions are identities. Replacing a pronoun with the same
  // symbol is fine, but changing a digit in a symbol changes the identity.
  const identifiers=new Set();
  const quantitative=prose.replace(/(?<![\p{L}\p{N}_])[\p{L}_][\p{L}\p{N}_]*\d[\p{L}\p{N}_]*/gu,token=>{
    identifiers.add(token);
    return ' ';
  });
  const numbers=[...quantitative.matchAll(/(?:(?:[<>]=?|[≤≥])\s*|(?<![\p{L}\p{N}_]))[+−-]?\d+(?:[.,:]\d+)*(?:[eE][+−-]?\d+)?(?:\s*%)?/gu)]
    .map(([number])=>number.replace(/\s+/g,'').replaceAll('−','-').replace('≤','<=').replace('≥','>='));
  return {numbers,identifiers:[...identifiers].sort()};
}

function supplementSentences(text,supplements){
  const ids=new Set(supplements);
  return [...sentences.segment(text)].map(p=>p.segment.trim()).filter(sentence=>
    references(sentence).some(token=>token.startsWith('{{fig:')&&ids.has(token.slice(6,-2).split('|')[0])));
}

function polishIssue(before,after,supplements=[]){
  const original=splitPolish(before),revision=splitPolish(after);
  if(original.length!==revision.length)return '润色稿改变了段落数量。请保留原段落边界后重试。';
  for(const [index,paragraph] of original.entries()){
    const edited=revision[index],number=index+1;
    if(!equal(references(paragraph),references(edited)))return `第 ${number} 段的图件或文献引用有变化，请按原引用重试。`;
    const old=facts(paragraph),next=facts(edited);
    if(!equal(old.numbers,next.numbers))return `第 ${number} 段的数值或比较符号有变化，请按原数值重试。`;
    if(!equal(old.identifiers,next.identifiers))return `第 ${number} 段的基因名、数据编号或其他带数字标识有变化，请保留原标识后重试。`;
    if(supplements.length&&!equal(supplementSentences(paragraph,supplements),supplementSentences(edited,supplements))){
      return `第 ${number} 段的补图句被修改。可选择「主图和补图」，或保留原补图句后重试。`;
    }
  }
  return '';
}

module.exports={polishIssue,splitPolish};
