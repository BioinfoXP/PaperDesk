const fs = require('node:fs');
const path = require('node:path');
const {randomUUID,createHash} = require('node:crypto');
const {atomicWrite} = require('./core.cjs');
const {emptyPanel}=require('./writing-panel-recognition.cjs');
const {STYLE_SOURCE,MAX_STYLE_SAMPLES,isStyleSample}=require('./writing-style-source.cjs');
const {DECLARATIONS}=require('./writing-reporting.cjs');
const hash = x => createHash('sha256').update(x).digest('hex');
const uuid = x => typeof x === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const validHash = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const validFile = x => typeof x === 'string' && /^[a-f0-9]{64}\.(png|jpg|jpeg|webp|tif|tiff|pdf|svg|txt|csv|xlsx)$/.test(x);
const SECTIONS = ['intro','results','methods','discussion','abstract','legends'];
const LABELS = {intro:'Introduction',results:'Results',methods:'Materials and Methods',discussion:'Discussion',abstract:'Abstract',legends:'Figure legends'};
const KINDS = ['project','section','asset','evidence','reference','task','term'];
const clone = x => JSON.parse(JSON.stringify(x));
const text = (x,max=200000) => String(x ?? '').slice(0,max);
const JOURNALS=['Nature','Science','Cell','Nature Medicine','Nature Genetics','Nature Biotechnology','Nature Cancer','Cancer Cell','Cancer Discovery','Immunity','Science Translational Medicine','Advanced Science'];
async function boundedBody(response,limit){if(!response.body)return Buffer.alloc(0);const reader=response.body.getReader(),chunks=[];let size=0;try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw Error('来源响应超过大小限制');}chunks.push(Buffer.from(value));}return Buffer.concat(chunks);}finally{reader.releaseLock();}}
function validateRecord(r) {
  if(r?.version!==1 || !uuid(r.projectId) || typeof r.id!=='string' || !/^[a-z0-9:_-]{1,100}$/.test(r.id) || !KINDS.includes(r.kind) || r.key!==hash(r.projectId+'|'+r.id) || !r.value || typeof r.value!=='object' || Array.isArray(r.value) || !Array.isArray(r.parents) || r.parents.length>100 || r.parents.some(p=>!validHash(p)) || !Number.isSafeInteger(r.at) || JSON.stringify(r).length>6000000) throw Error('稿件版本数据无效');
  if(r.kind==='asset' && (!validFile(r.value.file) || r.value.preview && !validFile(r.value.preview) || !['main','supp','reference','material'].includes(r.value.type) || !Array.isArray(r.value.links) || r.value.links.some(x=>!uuid(x)) || !uuid(r.value.assetId) || r.id!=='asset:'+r.value.assetId || !Number.isFinite(r.value.order))) throw Error('稿件素材记录无效');
  if(r.kind==='evidence'&&(!uuid(r.value.assetId)||r.id!=='evidence:'+r.value.assetId||!Array.isArray(r.value.panels)||r.value.panels.length<1||r.value.panels.length>100||r.value.panels.some(p=>!uuid(p.id)||!['label','purpose','design','n','statistics','observation','method','boundary','source'].every(k=>typeof p[k]==='string'))))throw Error('子图证据数据无效');
  if(r.kind==='section' && (!SECTIONS.includes(r.value.section) || !Array.isArray(r.value.paragraphs) || r.value.paragraphs.some(p=>!uuid(p.id)||typeof p.text!=='string') || r.value.assetId && !uuid(r.value.assetId))) throw Error('章节数据无效');
  if(r.kind==='project'&&(r.id!=='project'||typeof r.value.title!=='string'||!['experimental','omics','clinical','general'].includes(r.value.type)||!['numeric','superscript','author-year'].includes(r.value.citationStyle)||!Array.isArray(r.value.journals)||r.value.journals.length>1000||r.value.journals.some(j=>typeof j!=='string')||typeof r.value.brief!=='string'||typeof r.value.authors!=='string'))throw Error('稿件设置数据无效');
  if(r.kind==='project'&&r.value.searchSource!==undefined&&!['pubmed','crossref'].includes(r.value.searchSource))throw Error('检索来源设置无效');
  if(r.kind==='project'&&r.value.declarations!==undefined&&(!r.value.declarations||typeof r.value.declarations!=='object'||Array.isArray(r.value.declarations)||Object.entries(r.value.declarations).some(([k,v])=>!Object.hasOwn(DECLARATIONS,k)||typeof v!=='string'||v.length>10000)))throw Error('投稿声明数据无效');
  if(r.kind==='evidence'&&r.value.panels.some(p=>p.readout!==undefined&&!['','schematic','descriptive','quantitative'].includes(p.readout)))throw Error('子图证据类型无效');
  if(r.kind==='section'&&(['notes','outline','sourceSignature'].some(k=>typeof r.value[k]!=='string')||typeof r.value.outlineApproved!=='boolean'||r.value.paragraphs.length>1000||new Set(r.value.paragraphs.map(p=>p.id)).size!==r.value.paragraphs.length))throw Error('章节结构无效');
  if(r.kind==='reference'&&(!uuid(r.value.refId)||r.id!=='reference:'+r.value.refId||typeof r.value.doi!=='string'||!/^10\.\d{4,9}\/\S+$/.test(r.value.doi)||typeof r.value.title!=='string'||!Array.isArray(r.value.authors)||r.value.authors.some(a=>typeof a!=='string')||!Array.isArray(r.value.issn)||!Array.isArray(r.value.warnings)||!['abstract','fulltext'].includes(r.value.scope)||['claim','quote','locator','date'].some(k=>typeof r.value[k]!=='string')))throw Error('引用数据无效');
  if(r.kind==='reference'&&r.value.sourceException!==undefined&&(typeof r.value.sourceException!=='string'||r.value.sourceException.length>1000))throw Error('原始来源例外理由无效');
  if(r.kind==='task'&&(!uuid(r.value.paragraphId)||typeof r.value.sectionId!=='string'||typeof r.value.content!=='string'||typeof r.value.instruction!=='string'||!['waiting','streaming','done','error','interrupted'].includes(r.value.status)))throw Error('协作记录无效');
  return r;
}
function newSection(section,assetId='') {return {section,assetId,notes:'',outline:'',outlineApproved:false,paragraphs:[{id:randomUUID(),text:''}],sourceSignature:''};}
class WritingStore {
  constructor({root,store,onEvent=()=>{}}) {
    Object.assign(this,{root,store,onEvent}); this.closed=false;
    store.db.run(`CREATE TABLE IF NOT EXISTS writing_entities(project TEXT,id TEXT,kind TEXT,body TEXT,revision TEXT,heads TEXT,updated INTEGER,PRIMARY KEY(project,id));
      CREATE TABLE IF NOT EXISTS writing_revisions(revision TEXT PRIMARY KEY,project TEXT,id TEXT,record TEXT);
      CREATE TABLE IF NOT EXISTS writing_purges(project TEXT PRIMARY KEY,at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS writing_revision_entity ON writing_revisions(project,id);
      CREATE VIRTUAL TABLE IF NOT EXISTS writing_search USING fts5(project UNINDEXED,id UNINDEXED,text,tokenize='unicode61');`);
    for(const e of this.entities(null,'task')) if(['waiting','streaming'].includes(e.value.status)) this.put(e.projectId,e.id,'task',{...e.value,status:'interrupted',error:'上次生成中断，已保留收到的内容；可重试。'});
  }
  entities(project,kind) {return this.store.query('SELECT * FROM writing_entities'+(project?' WHERE project=?':'')+(kind?(project?' AND':' WHERE')+' kind=?':''),[...(project?[project]:[]),...(kind?[kind]:[])]).map(r=>({projectId:r.project,id:r.id,kind:r.kind,value:JSON.parse(r.body),revision:r.revision,heads:JSON.parse(r.heads),updated:r.updated}));}
  entity(project,id) {if(!uuid(project)) throw Error('稿件标识无效');const r=this.store.query('SELECT * FROM writing_entities WHERE project=? AND id=?',[project,id])[0];return r?{projectId:project,id,kind:r.kind,value:JSON.parse(r.body),revision:r.revision,heads:JSON.parse(r.heads),updated:r.updated}:null;}
  require(project,id='project') {const e=this.entity(project,id);if(!e)throw Error('稿件或资料不存在');return e;}
  isPurged(project){if(!uuid(project))throw Error('稿件标识无效');return !!this.store.query('SELECT 1 AS n FROM writing_purges WHERE project=?',[project])[0];}
  purge(project){
    const already=this.isPurged(project);if(!already){const e=this.require(project);if(!e.value.deleted)throw Error('请先将稿件移入回收站');if(this.entities(project).some(x=>x.heads.length>1))throw Error('请先处理稿件同步冲突，避免删除未核对的版本');}
    // Validate the final targets and resolve junctions before touching either directory.
    const rootReal=fs.realpathSync(this.root),targets=['manuscripts',path.join('drafts','writing')].map(base=>{const parent=path.resolve(this.root,base),target=path.resolve(parent,project);if(!target.startsWith(parent+path.sep))throw Error('稿件目录无效');if(fs.existsSync(target)){const actual=fs.realpathSync(target),realParent=fs.realpathSync(parent);if(!realParent.startsWith(rootReal+path.sep)||!actual.startsWith(realParent+path.sep))throw Error('稿件目录指向数据目录之外，已停止删除');}return target;});
    this.store.native.exec('PRAGMA secure_delete=ON');
    if(!already){this.store.native.exec('BEGIN IMMEDIATE');try{this.store.db.run('INSERT OR IGNORE INTO writing_purges(project,at) VALUES(?,?)',[project,Date.now()]);this.store.db.run('DELETE FROM writing_search WHERE project=?',[project]);this.store.db.run('DELETE FROM writing_entities WHERE project=?',[project]);this.store.db.run('DELETE FROM writing_revisions WHERE project=?',[project]);this.store.native.exec('COMMIT');}catch(err){this.store.native.exec('ROLLBACK');throw err;}}
    const errors=[];for(const target of targets)try{fs.rmSync(target,{recursive:true,force:true});}catch(err){errors.push(err.message);}
    this.store.native.exec("INSERT INTO writing_search(writing_search) VALUES('optimize'); PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE)");
    if(errors.length)throw Error('稿件记录已移除，但部分本机文件未能删除：'+errors.join('；'));
    this.onEvent({type:'writingPurged',projectId:project});return true;
  }
  record(revision) {if(!validHash(revision))throw Error('版本标识无效');const r=this.store.query('SELECT record FROM writing_revisions WHERE revision=?',[revision])[0];if(!r)throw Error('稿件历史版本缺失');return validateRecord(JSON.parse(r.record));}
  remember(r,revision=hash(JSON.stringify(r))) {validateRecord(r);if(hash(JSON.stringify(r))!==revision)throw Error('稿件版本校验失败');for(const p of r.parents){const prior=this.store.query('SELECT project,id FROM writing_revisions WHERE revision=?',[p])[0];if(prior&&(prior.project!==r.projectId||prior.id!==r.id))throw Error('版本父节点归属不匹配');}this.store.db.run('INSERT OR IGNORE INTO writing_revisions VALUES(?,?,?,?)',[revision,r.projectId,r.id,JSON.stringify(r)]);return revision;}
  apply(r,revision,heads=[revision]) {
    this.applyRecords([{record:r,revision,heads}]);
    return this.entity(r.projectId,r.id);
  }
  applyRecords(entries) {
    this.store.native.exec('BEGIN IMMEDIATE');
    try{
      for(const {record:r,revision,heads=[revision]} of entries){
        this.remember(r,revision);
        const body=JSON.stringify(r.value);
        this.store.db.run('INSERT INTO writing_entities VALUES(?,?,?,?,?,?,?) ON CONFLICT(project,id) DO UPDATE SET kind=excluded.kind,body=excluded.body,revision=excluded.revision,heads=excluded.heads,updated=excluded.updated',[r.projectId,r.id,r.kind,body,revision,JSON.stringify(heads),r.at]);
        this.store.db.run('DELETE FROM writing_search WHERE project=? AND id=?',[r.projectId,r.id]);
        this.store.db.run('INSERT INTO writing_search VALUES(?,?,?)',[r.projectId,r.id,body]);
      }
      this.store.native.exec('COMMIT');
    }catch(e){this.store.native.exec('ROLLBACK');throw e;}
    for(const {record:r} of entries)this.onEvent({type:'writingChanged',projectId:r.projectId,id:r.id});
  }
  put(project,id,kind,value,{expected,resolve=false}={}) {
    // Do not spam immutable writing_revisions with intermediate AI streaming ticks.
    // writing_entities still persists immediately for crash safety; a single clean
    // revision is committed when the task finishes, errors, or interrupts.
    if(kind==='task'&&['waiting','streaming'].includes(value?.status)){
      if(this.closed)throw Error('写作服务已关闭');
      const old=this.entity(project,id);
      const body=JSON.stringify(clone(value));
      const at=Date.now();
      this.store.native.exec('BEGIN IMMEDIATE');
      try{
        this.store.db.run('INSERT INTO writing_entities VALUES(?,?,?,?,?,?,?) ON CONFLICT(project,id) DO UPDATE SET kind=excluded.kind,body=excluded.body,updated=excluded.updated',[project,id,kind,body,old?.revision||'',JSON.stringify(old?.heads||[]),at]);
        this.store.db.run('DELETE FROM writing_search WHERE project=? AND id=?',[project,id]);
        this.store.db.run('INSERT INTO writing_search VALUES(?,?,?)',[project,id,body]);
        this.store.native.exec('COMMIT');
      }catch(e){this.store.native.exec('ROLLBACK');throw e;}
      this.onEvent({type:'writingChanged',projectId:project,id});
      return this.entity(project,id);
    }
    const entry=this.preparePut(project,id,kind,value,{expected,resolve});
    if(entry)this.applyRecords([entry]);
    return this.entity(project,id);
  }
  preparePut(project,id,kind,value,{expected,resolve=false}={}) {
    if(this.closed)throw Error('写作服务已关闭');const old=this.entity(project,id);
    if(old?.heads.length>1&&!resolve)throw Error('此资料有同步冲突，请先在历史中选择保留版本；本机输入仍已保留');
    if(expected!==undefined && expected!==(old?.revision||'')) throw Error('资料已在其他窗口或同步中更新，请重新载入比较；当前输入已保留');
    if(old&&JSON.stringify(old.value)===JSON.stringify(value)&&!resolve)return null;
    const record={version:1,key:hash(project+'|'+id),projectId:project,id,kind,value:clone(value),parents:old?.heads||[],at:Date.now()};
    validateRecord(record);
    return {record,revision:hash(JSON.stringify(record))};
  }
  create({title,type='experimental'}) {
    if(!text(title,300).trim())throw Error('请填写稿件名称');if(!['experimental','omics','clinical','general'].includes(type))throw Error('研究类型无效');
    const id=randomUUID();this.put(id,'project','project',{title:text(title,300).trim(),type,language:'en',journal:'General evidence-led research',citationStyle:'numeric',suppNumbering:'continuous',searchSource:type==='general'?'crossref':'pubmed',journals:type==='general'?[]:[...JOURNALS],allowClassics:type==='general',authors:'',brief:'',archived:false,created:Date.now()});
    for(const s of SECTIONS.filter(s=>s!=='results'&&s!=='legends'))this.put(id,'section:'+s,'section',newSection(s));return this.get(id);
  }
  list({archived=false,trash=false,query=''}={}) {const activity=new Map(this.store.query('SELECT project,max(updated) AS updated FROM writing_entities GROUP BY project').map(r=>[r.project,r.updated]));return this.entities(null,'project').map(e=>({...e,updated:activity.get(e.projectId)||e.updated})).filter(e=>!!e.value.deleted===!!trash&&(trash||!!e.value.archived===!!archived)&&(!query||JSON.stringify(e.value).toLowerCase().includes(query.toLowerCase()))).sort((a,b)=>b.updated-a.updated);}
  assetView(e){if(e.kind==='evidence')return {...e,value:{...e.value,panels:e.value.panels.filter(p=>!p.deleted)}};return e.kind==='asset'?{...e,value:{...e.value,url:e.value.preview?`paperdesk://manuscripts/${e.projectId}/${e.value.preview}`:'',originalURL:`paperdesk://manuscripts/${e.projectId}/${e.value.file}`}}:e;}
  get(project) {this.require(project);return {projectId:project,entities:this.entities(project).map(e=>this.assetView(e))};}
  save(project,id,patch,expected) {
    this.require(project);const e=this.require(project,id);if(!patch||typeof patch!=='object'||Array.isArray(patch))throw Error('修改数据无效');
    if(e.kind==='task'&&['waiting','streaming'].includes(e.value.status))throw Error('请先停止生成再移除对话');
    const fields={task:['deleted'],project:['title','type','journal','citationStyle','suppNumbering','searchSource','minIntroRefs','minDiscussionRefs','journals','allowClassics','authors','brief','declarations','archived','deleted'],section:['notes','outline','outlineApproved','paragraphs'],asset:['name','type','links','deleted','order','source','panels','styleEnabled'],evidence:['panels','confirmed','confirmationNote'],reference:['claim','quote','scope','locator','confirmed','classicReason','sourceException','deleted'],term:['name','preferred','note','deleted']}[e.kind];
    if(!fields)throw Error('此记录不可直接修改');let value={...e.value};for(const [k,v] of Object.entries(patch)){if(!fields.includes(k))throw Error('不允许修改字段 '+k);value[k]=v;}
    if(e.kind==='project'&&(!text(value.title,300).trim()||!['numeric','superscript','author-year'].includes(value.citationStyle)))throw Error('稿件名称或引用样式无效');
    if(e.kind==='project'&&patch.deleted!==undefined&&typeof patch.deleted!=='boolean')throw Error('稿件删除状态无效');
    if(e.kind==='section'){if(value.paragraphs.length>1000||value.paragraphs.some(p=>p.text.length>200000))throw Error('章节内容过长');if(value.outline!==e.value.outline&&patch.outlineApproved!==true)value.outlineApproved=false;}
    if(e.kind==='evidence'&&!value.panels.length)value.panels=[{...emptyPanel(''),deleted:true}];
    if(e.kind==='asset') {for(const link of value.links)this.asset(project,link);if(!['main','supp','reference','material'].includes(value.type))throw Error('素材类型无效');if(value.type!==e.value.type)throw Error('图件类型不能直接改变，请重新导入以保留来源关系');}
    if(e.kind==='asset'&&isStyleSample(value)){if(typeof value.styleEnabled!=='boolean')throw Error('风格范文启用状态无效');if(value.styleEnabled&&!value.deleted&&this.entities(project,'asset').filter(a=>a.id!==id&&isStyleSample(a.value)&&!a.value.deleted&&a.value.styleEnabled).length>=MAX_STYLE_SAMPLES)throw Error('每次最多启用 8 篇风格范文，请先停用其他范文');}
    if(e.kind==='reference') {if(value.scope==='fulltext'&&!value.fullText)throw Error('请先关联可定位的全文来源');if(value.confirmed&&(!value.quote?.trim()||!value.claim?.trim()||!value.locator?.trim()||!this.sourceContains(value)))throw Error('请填写论断、原文片段及定位；片段必须存在于所选来源');}
    return this.put(project,id,e.kind,value,{expected});
  }
  asset(project,assetId) {if(!uuid(assetId))throw Error('图件标识无效');return this.require(project,'asset:'+assetId);}
  file(project,file) {if(!uuid(project)||!validFile(file))throw Error('素材路径无效');return path.join(this.root,'manuscripts',project,'objects',file);}
  writeFile(project,bytes,ext) {const file=hash(bytes)+'.'+ext;const target=this.file(project,file);if(!fs.existsSync(target))atomicWrite(target,bytes);return file;}
  addAsset(project,{bytes,ext,name,type='main',preview=null,links=[],content='',styleSample=false}) {
    this.require(project);if(!['main','supp','reference','material'].includes(type))throw Error('素材类型无效');for(const a of links)this.asset(project,a);
    if(styleSample&&(type!=='reference'||ext!=='pdf'))throw Error('风格范文仅支持 PDF');
    const nameHash=hash(bytes)+'.'+ext,duplicate=this.entities(project,'asset').find(e=>e.value.file===nameHash&&!e.value.deleted&&e.value.type===type&&isStyleSample(e.value)===styleSample);
    if(duplicate){const aliases=[...new Set([...(duplicate.value.aliases||[duplicate.value.name]),text(name,300)])];const asset=this.put(project,duplicate.id,'asset',{...duplicate.value,aliases});return {duplicate:true,asset};}
    if(styleSample&&this.entities(project,'asset').filter(a=>isStyleSample(a.value)&&!a.value.deleted&&a.value.styleEnabled).length>=MAX_STYLE_SAMPLES)throw Error('每次最多启用 8 篇风格范文，请先停用其他范文');
    const file=this.writeFile(project,bytes,ext);
    const assetId=randomUUID(),order=this.entities(project,'asset').filter(e=>e.value.type===type).length;
    const asset=this.put(project,'asset:'+assetId,'asset',{assetId,file,preview:preview?this.writeFile(project,preview,'png'):'',name:text(name,300),aliases:[text(name,300)],type,links,order,source:styleSample?STYLE_SOURCE:'',...(styleSample?{styleEnabled:true}:{}),panels:[],content:text(content),deleted:false});
    if(type!=='material'&&!styleSample){this.put(project,'evidence:'+assetId,'evidence',{assetId,confirmed:false,panels:[{...emptyPanel(''),deleted:true}]});this.put(project,'legend:'+assetId,'section',newSection('legends',assetId));}
    if(type==='main')this.put(project,'result:'+assetId,'section',newSection('results',assetId));return {duplicate:false,asset};
  }
  sourceContains(r) {const source=r.scope==='fulltext'?r.fullText?.text:r.abstract;const norm=s=>String(s||'').replace(/\s+/g,' ').trim();return norm(source).includes(norm(r.quote))&&norm(r.quote).length>=12;}
  relatedResults(project,assetId) {const asset=this.asset(project,assetId),ids=asset.value.type==='main'?[assetId]:asset.value.type==='supp'?asset.value.links:[];return ids.map(id=>this.entity(project,'result:'+id)).filter(Boolean);}
  referenceBasis(e) {
    const {citationReviews,citationCorrections,citationBase,...source}=e.value;
    return citationBase?.digest===hash(JSON.stringify(source))?citationBase.revision:e.revision;
  }
  reviewedReference(e,value) {
    const {citationReviews,citationCorrections,citationBase,...source}=value;
    return {...value,citationBase:{revision:this.referenceBasis(e),digest:hash(JSON.stringify(source))}};
  }
  sourceSignature(project,id,referenceIds=null) {const section=this.require(project,id),assets=this.contextAssets(project,section.value).sort((a,b)=>a.id.localeCompare(b.id)),p=this.require(project).value;const dependencies=['abstract','intro','discussion','methods'].includes(section.value.section)?this.entities(project,'section').filter(e=>e.id!==id&&(section.value.section==='methods'?e.value.section==='results':['results','methods'].includes(e.value.section))).sort((a,b)=>a.id.localeCompare(b.id)).map(e=>[e.id,e.value.paragraphs]):section.value.section==='legends'&&section.value.assetId?this.relatedResults(project,section.value.assetId).sort((a,b)=>a.id.localeCompare(b.id)).map(e=>[e.id,e.value.paragraphs]):[];const styles=this.entities(project,'asset').filter(e=>isStyleSample(e.value)&&!e.value.deleted&&e.value.styleEnabled).sort((a,b)=>a.id.localeCompare(b.id)).map(e=>[e.id,e.revision]);return hash(JSON.stringify([...assets.map(a=>[a.id,a.value.file,a.value.links,this.entity(project,'evidence:'+a.value.assetId)?.revision]),...(styles.length?[{styleReferences:styles}]:[]),...this.entities(project,'reference').filter(e=>!e.value.deleted&&(!referenceIds||referenceIds.has(e.value.refId))).sort((a,b)=>a.id.localeCompare(b.id)).map(e=>[e.id,this.referenceBasis(e)]),{type:p.type,brief:p.brief},dependencies]));}
  contextAssets(project,section) {const all=this.entities(project,'asset').filter(e=>!e.value.deleted&&e.value.type!=='reference');if(section.section==='results')return all.filter(a=>a.value.assetId===section.assetId||a.value.links.includes(section.assetId));if(section.section==='legends')return all.filter(a=>a.value.assetId===section.assetId);return all;}
  history(project,id) {this.require(project,id);return this.store.query('SELECT revision,record FROM writing_revisions WHERE project=? AND id=? ORDER BY rowid DESC LIMIT 100',[project,id]).map(r=>({revision:r.revision,...JSON.parse(r.record)}));}
  restore(project,id,revision) {const e=this.require(project,id),r=this.record(revision);if(r.projectId!==project||r.id!==id)throw Error('历史版本归属不匹配');return this.put(project,id,e.kind,r.value,{resolve:true});}
  isAncestor(a,b) {const seen=new Set(),q=[b];while(q.length){const r=q.pop();if(r===a)return true;if(seen.has(r))continue;seen.add(r);if(seen.size>50000)throw Error('稿件版本链过长');let rec;try{rec=this.record(r);}catch{continue;}q.push(...rec.parents);}return false;}
  mergeHeads(project,id,heads) {const old=this.entity(project,id),all=[...new Set([...(old?.heads||[]),...heads])];const remaining=all.filter(a=>!all.some(b=>a!==b&&this.isAncestor(a,b)));let chosen=remaining.includes(old?.revision)?old.revision:remaining.slice().sort()[0],finalHeads=remaining;const r0=this.record(chosen);if(r0.kind==='task'&&remaining.length>1){const ranked=remaining.map(rev=>({rev,rec:this.record(rev)})).sort((a,b)=>(Number(b.rec.value.status==='done')-Number(a.rec.value.status==='done'))||(b.rec.at-a.rec.at)||(Number(!b.rec.parents.length)-Number(!a.rec.parents.length))||b.rev.localeCompare(a.rev));chosen=ranked[0].rev;finalHeads=[chosen];}const r=this.record(chosen);if(r.projectId!==project||r.id!==id)throw Error('稿件版本归属不匹配');return this.apply(r,chosen,finalHeads);}
  search(query,project='') {const tokens=text(query,300).trim().split(/\s+/).filter(Boolean);if(!tokens.length)return [];const phrase=tokens.map(t=>'"'+t.replace(/"/g,'""')+'"*').join(' AND ');const found=this.store.query('SELECT project,id,snippet(writing_search,2,\'【\',\'】\',\'…\',25) AS snippet FROM writing_search WHERE writing_search MATCH ?'+(project?' AND project=?':'')+' LIMIT 50',[phrase,...(project?[project]:[])]);if(found.length)return found;return this.store.query('SELECT project,id,substr(text,max(1,instr(lower(text),lower(?))-40),180) AS snippet FROM writing_search WHERE instr(lower(text),lower(?))>0'+(project?' AND project=?':'')+' LIMIT 50',[tokens.join(' '),tokens.join(' '),...(project?[project]:[])]);}
  compact(){
    const orphans=this.store.query('SELECT COUNT(*) AS n FROM writing_revisions WHERE project NOT IN (SELECT DISTINCT project FROM writing_entities)')[0]?.n||0;
    let squashedTaskRevisions=0;
    this.store.native.exec('BEGIN IMMEDIATE');
    try{
      if(orphans){
        this.store.db.run('DELETE FROM writing_revisions WHERE project NOT IN (SELECT DISTINCT project FROM writing_entities)');
      }
      // Squash redundant intermediate AI streaming revisions for finished task records.
      const tasks=this.entities(null,'task').filter(e=>!['waiting','streaming'].includes(e.value?.status));
      for(const t of tasks){
        const count=this.store.query('SELECT COUNT(*) AS n FROM writing_revisions WHERE project=? AND id=?',[t.projectId,t.id])[0]?.n||0;
        if(count<=1)continue;
        const cleanRecord={version:1,key:hash(t.projectId+'|'+t.id),projectId:t.projectId,id:t.id,kind:'task',value:clone(t.value),parents:[],at:t.updated||Date.now()};
        validateRecord(cleanRecord);
        const rev=hash(JSON.stringify(cleanRecord));
        this.store.db.run('DELETE FROM writing_revisions WHERE project=? AND id=?',[t.projectId,t.id]);
        this.store.db.run('INSERT OR IGNORE INTO writing_revisions VALUES(?,?,?,?)',[rev,t.projectId,t.id,JSON.stringify(cleanRecord)]);
        this.store.db.run('UPDATE writing_entities SET revision=?,heads=? WHERE project=? AND id=?',[rev,JSON.stringify([rev]),t.projectId,t.id]);
        squashedTaskRevisions+=(count-1);
      }
      this.store.native.exec('COMMIT');
    }catch(e){this.store.native.exec('ROLLBACK');throw e;}
    try{this.store.native.exec("INSERT INTO writing_search(writing_search) VALUES('optimize')");}catch{}
    return {orphansRemoved:orphans,squashedTaskRevisions};
  }
  close(){this.closed=true;}
}
module.exports={WritingStore,SECTIONS,LABELS,newSection,hash,uuid,validHash,validFile,validateRecord,boundedBody,JOURNALS};
