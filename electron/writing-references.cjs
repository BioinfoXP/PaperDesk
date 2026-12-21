const {randomUUID}=require('node:crypto');
const {DOMParser}=require('@xmldom/xmldom');
const {hash,boundedBody}=require('./writing-store.cjs');
const {clean,norm,cutoff,eligibility,usable,pubmedJournal}=require('./writing-policy.mjs');
function crossref(m) {
  const dates=[m['published-online'],m['published-print'],m.published].map(d=>d?.['date-parts']?.[0]).filter(Boolean).map(p=>p.map((v,i)=>i?String(v).padStart(2,'0'):String(v)).join('-')).sort();
  return {doi:String(m.DOI||'').toLowerCase(),title:clean(m.title?.[0]),authors:(m.author||[]).map(a=>[a.given,a.family].filter(Boolean).join(' ')),journal:clean(m['container-title']?.[0]),issn:m.ISSN||[],date:dates[0]||'',volume:m.volume||'',issue:m.issue||'',pages:m.page||m['article-number']||'',abstract:clean(m.abstract),type:m.type||'',url:m.URL||'',warnings:(m['update-to']||[]).map(x=>`${x.type||'update'}: ${x.DOI||''}`),source:'Crossref',sourceURL:'https://api.crossref.org/works/'+encodeURIComponent(m.DOI||''),snapshot:m,checkedAt:new Date().toISOString()};
}
class WritingReferences {
  constructor(writing,fetcher=(...a)=>fetch(...a)){this.w=writing;this.fetcher=fetcher;}
  async json(url){const r=await this.fetcher(url,{headers:{Accept:'application/json','User-Agent':'PaperDesk/0.7 (local academic writing; contact: xp294053@163.com)'},signal:AbortSignal.timeout(30000),redirect:'error'});if(!r.ok)throw Error(`文献服务请求失败（HTTP ${r.status}）`);const body=(await boundedBody(r,12000000)).toString('utf8');return JSON.parse(body);}
  async search(project,query,source='crossref') {
    const p=this.w.require(project).value,q=String(query||'').trim().slice(0,500);if(q.length<2)throw Error('请填写检索词');
    if(source==='pubmed')return this.pubmed(q,p);
    const filter=p.allowClassics?'type:journal-article':`type:journal-article,from-pub-date:${cutoff()},until-pub-date:${new Date().toISOString().slice(0,10)}`;
    const data=await this.json('https://api.crossref.org/works?rows=20&query.bibliographic='+encodeURIComponent(q)+'&filter='+encodeURIComponent(filter));
    return (data.message?.items||[]).map(crossref).map(r=>({...r,filter:eligibility(r,p)}));
  }
  async pubmed(q,p){
    const base='https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
    const journals=(p.journals||[]).slice(0,100).map(j=>String(pubmedJournal(j)).replace(/["\\]/g,' ').trim()).filter(Boolean);
    const journalFilter=journals.length?' AND ('+journals.map(j=>'"'+j+'"[Journal]').join(' OR ')+')':'';
    const term='('+q+')'+(p.allowClassics?'':` AND ("${cutoff().replaceAll('-','/')}"[Date - Publication] : "${new Date().toISOString().slice(0,10).replaceAll('-','/')}"[Date - Publication])`)+journalFilter;
    const ids=(await this.json(base+'esearch.fcgi?db=pubmed&retmode=json&retmax=35&sort=relevance&term='+encodeURIComponent(term))).esearchresult?.idlist||[];
    if(!ids.length)return [];
    // E-utilities permits three unauthenticated requests per second; space this pair.
    await new Promise(r=>setTimeout(r,400));
    const response=await this.fetcher(base+'efetch.fcgi?db=pubmed&retmode=xml&id='+ids.join(','),{signal:AbortSignal.timeout(30000),redirect:'error'});if(!response.ok)throw Error('PubMed 读取失败');const xml=await response.text();if(xml.length>12000000||/<!ENTITY/i.test(xml))throw Error('PubMed 响应无效');
    const dom=new DOMParser().parseFromString(xml.replace(/<!DOCTYPE[^>]*>/g,''),'text/xml');
    return Array.from(dom.getElementsByTagName('PubmedArticle')).map(node=>{const get=(tag,root=node)=>root.getElementsByTagName(tag)[0]?.textContent||'',journal=node.getElementsByTagName('Journal')[0],date=journal?.getElementsByTagName('PubDate')[0],doi=Array.from(node.getElementsByTagName('ArticleId')).find(x=>x.getAttribute('IdType')==='doi')?.textContent||'';return {doi,title:get('ArticleTitle'),authors:Array.from(node.getElementsByTagName('Author')).map(a=>[get('ForeName',a),get('LastName',a)].filter(Boolean).join(' ')),journal:journal?get('Title',journal):'',issn:journal?[get('ISSN',journal)]:[],date:date?get('Year',date)||get('MedlineDate',date).slice(0,4):'',abstract:Array.from(node.getElementsByTagName('AbstractText')).map(x=>x.textContent).join('\n'),pmid:get('PMID'),source:'PubMed',sourceURL:'https://pubmed.ncbi.nlm.nih.gov/'+get('PMID')+'/',checkedAt:new Date().toISOString(),identity:'candidate',warnings:Array.from(node.getElementsByTagName('PublicationType')).map(x=>x.textContent).filter(x=>/retract|expression of concern/i.test(x))};}).map(r=>({...r,filter:eligibility(r,p)}));
  }
  async verify(project,{doi,title='',pmid=''}) {
    this.w.require(project);doi=String(doi||'').trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'').toLowerCase();if(!/^10\.\d{4,9}\/\S+$/.test(doi))throw Error('请输入有效 DOI');
    const data=await this.json('https://api.crossref.org/works/'+encodeURIComponent(doi)),r=crossref(data.message||{});
    if(r.doi!==doi||!r.title)throw Error('DOI 返回信息不匹配');if(title&&norm(title)!==norm(r.title))throw Error('DOI 对应题名与所选文献不一致，未纳入稿件');
    if(pmid){if(!/^\d{1,12}$/.test(pmid))throw Error('PMID 无效');const found=await this.pubmed(pmid+'[PMID]',{allowClassics:true,journals:[]});const source=found.find(x=>x.pmid===pmid&&x.doi.toLowerCase()===doi);if(!source)throw Error('PubMed 与 DOI 书目不匹配');r.warnings=[...new Set([...r.warnings,...source.warnings])];if(source.abstract){r.abstract=source.abstract;r.pmid=pmid;r.abstractSource=source.sourceURL;r.pubmedSnapshot=source;}}
    const previous=this.w.entities(project,'reference').find(e=>e.value.doi===doi);
    if(previous){
      // Refresh bibliography and PubMed evidence while retaining the author's review and attached text.
      if(!pmid||previous.value.deleted)return previous;
      const evidence={pmid,abstract:r.abstract,abstractSource:r.abstractSource,pubmedSnapshot:r.pubmedSnapshot,
        warnings:[...new Set([...(previous.value.warnings||[]),...r.warnings])]};
      if(previous.value.pmid===pmid&&previous.value.abstract===r.abstract&&
        JSON.stringify(previous.value.warnings||[])===JSON.stringify(evidence.warnings))return previous;
      return this.w.put(project,previous.id,'reference',{...previous.value,...evidence});
    }
    const id=randomUUID();return this.w.put(project,'reference:'+id,'reference',{...r,refId:id,identity:'verified',claim:'',quote:'',scope:'abstract',locator:'Abstract',confirmed:false,deleted:false,classicReason:'',sourceDigest:hash(JSON.stringify(data.message))});
  }
  addEvidence(project,id){const e=this.w.require(project,id);if(e.kind!=='reference')throw Error('请选择已核验文献');const next=randomUUID();return this.w.put(project,'reference:'+next,'reference',{...e.value,refId:next,claim:'',quote:'',confirmed:false,citationReviews:[],deleted:false});}
  attachFullText(project,id,assetId){const a=this.w.asset(project,assetId);if(a.value.type!=='material'||!a.value.content)throw Error('请选择已提取文字的本稿件资料');const e=this.w.require(project,id);if(e.kind!=='reference')throw Error('引用不存在');const front=norm(a.value.content.slice(0,20000));if(!front.includes(norm(e.value.doi))&&!front.includes(norm(e.value.title)))throw Error('全文前部未检出匹配 DOI 或题名，请核对并提供该文献的完整原文');return this.w.put(project,id,'reference',{...e.value,confirmed:false,citationReviews:[],fullText:{assetId,file:a.value.file,text:a.value.content,name:a.value.name},scope:'fulltext',locator:''});}
  fromLibrary(project,docId){const d=this.w.store.get(docId);if(!d.doi)throw Error('该文献缺少 DOI，请先补充 DOI 再核验');return this.verify(project,{doi:d.doi}).then(e=>{const fs=require('node:fs'),path=require('node:path');const file=path.join(this.w.root,'library',d.id,'extracted.json');const pages=JSON.parse(fs.readFileSync(file,'utf8')).pages||[];const anns=Array.isArray(d.annotations)?d.annotations:[];const annBlock=anns.length?'[User Highlighted Passages]\n'+anns.map(a=>`[PDF page ${a.page||1}] ${a.quote}${a.translation?' | 中文译文：'+a.translation:''}${a.comment||a.note?' | 批注：'+(a.comment||a.note):''}`).join('\n')+'\n\n':'';const overviewBlock=d.overview?.['核心结论']?`[PaperDesk AI Overview]\n核心结论：${d.overview['核心结论']}\n\n`:'';const content=overviewBlock+annBlock+pages.map(p=>`[PDF page ${p.page}]\n${p.text}`).join('\n');const asset=this.w.addAsset(project,{bytes:fs.readFileSync(path.join(this.w.root,'library',d.id,'original.pdf')),ext:'pdf',name:d.title+'.pdf',type:'material',content});const attached=this.attachFullText(project,e.id,asset.asset.value.assetId);if(anns.length&&!attached.value.quote){const first=anns[0];return this.w.put(project,attached.id,'reference',{...attached.value,quote:first.quote.slice(0,1200),locator:`PDF page ${first.page||1} (高亮标注)`,libraryHighlights:anns.slice(0,20).map(a=>({page:a.page||1,quote:a.quote,translation:a.translation||'',color:a.color||'yellow'}))});}return attached;});}
}
module.exports={WritingReferences,eligibility,usable,crossref,cutoff};
