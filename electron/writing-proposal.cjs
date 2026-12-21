function formatError(message){
  const error=Error(message);
  error.code='writing_format';
  return error;
}

function isDetachedClaims(text){
  if(!/^\s*,\s*"claims"\s*:/.test(text))return false;
  try{
    const value=JSON.parse('{'+text.replace(/^\s*,/,''));
    return Object.keys(value).length===1&&Array.isArray(value.claims)&&value.claims.every(claim=>
      typeof claim?.text==='string'&&Array.isArray(claim.sources)&&claim.sources.every(source=>typeof source==='string'));
  }catch{return false;}
}

// Recover only complete JSON objects; never guess missing text or combine alternatives.
function parseWritingProposal(content,{manuscript=false}={}){
  const raw=String(content||'').trim().replace(/^\uFEFF/,'');
  const fenced=raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const text=fenced?fenced[1]:raw;
  try{return {proposal:JSON.parse(text),recovered:false};}catch{}
  const objects=[];let start=-1,depth=0,quoted=false,escaped=false;
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(start<0){if(ch==='{'){start=i;depth=1;quoted=false;escaped=false;}continue;}
    if(quoted){if(escaped)escaped=false;else if(ch==='\\')escaped=true;else if(ch==='"')quoted=false;continue;}
    if(ch==='"')quoted=true;else if(ch==='{')depth++;else if(ch==='}'&&!--depth){
      try{
        const value=JSON.parse(text.slice(start,i+1));
        if(manuscript&&start===0&&typeof value?.paragraph==='string'&&isDetachedClaims(text.slice(i+1))){
          return {proposal:value,recovered:true};
        }
        objects.push(value);
      }catch{}
      start=-1;
    }
  }
  if(objects.length!==1||start!==-1)throw formatError('AI 返回的草稿结构不完整或包含多个版本，原始输出已保留。');
  const found=objects[0];
  if(!found||typeof found!=='object'||Array.isArray(found))throw formatError('AI 返回格式不完整，已保留原始输出。');
  return {proposal:found,recovered:true};
}
module.exports={parseWritingProposal,formatError};
