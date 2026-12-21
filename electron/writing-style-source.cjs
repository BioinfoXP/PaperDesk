// Style samples are project-scoped, represented as reference assets so that
// older clients never treat them as experimental evidence.
const STYLE_SOURCE='paperdesk-style-reference-v1';
const MAX_STYLE_SAMPLES=8;
function isStyleSample(asset){return asset?.type==='reference'&&asset.source===STYLE_SOURCE;}
function styleExcerpt(content,section){
  const text=String(content||'').replace(/\r\n?/g,'\n');
  const names={results:'results?',intro:'introduction',methods:'(?:materials?\\s+and\\s+methods?|methods?)',discussion:'discussion',abstract:'abstract',legends:'figure\\s+legends?'};
  const expression=names[section];
  if(expression){
    const match=new RegExp('(?:^|\\n)\\s*(?:\\d+[. ]+)?'+expression+'\\s*(?:\\n|$)','i').exec(text);
    if(match){
      const start=match.index+match[0].length, rest=text.slice(start);
      const end=/(?:^|\n)[ \t]*(?:discussion|materials?\s+and\s+methods?|methods?|references|conclusions?)[ \t]*(?:\n|$)/i.exec(rest);
      const sectionText=rest.slice(0,end?end.index:rest.length).trim();
      if(sectionText.replace(/\s/g,'').length>=80){
        if(sectionText.length<=6000)return {sectionMatched:true,text:sectionText};
        const first=sectionText.slice(0,3000),offset=Math.floor(sectionText.length/2),next=sectionText.indexOf('\n',offset),middle=next>=0&&next-offset<300?next+1:offset;
        return {sectionMatched:true,text:first+'\n\n[Later passage from the same section]\n'+sectionText.slice(middle,middle+2900).trim()};
      }
    }
  }
  return {sectionMatched:false,text:text.slice(0,4000).trim()};
}
module.exports={STYLE_SOURCE,MAX_STYLE_SAMPLES,isStyleSample,styleExcerpt};
