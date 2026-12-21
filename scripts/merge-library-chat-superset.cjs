// Merge only a proven strict superset of chat records into a new migration copy.
// Source libraries are read-only; no private message content is printed.
const {DatabaseSync}=require('node:sqlite'),{Store}=require('../electron/core.cjs');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const [older,newer,target]=process.argv.slice(2).map(x=>path.resolve(x));
if(!older||!newer||!target||new Set([older,newer,target]).size!==3)throw Error('必须指定三个不同的数据目录');
function docs(root){const db=new DatabaseSync(path.join(root,'library.sqlite'),{readOnly:true});try{return db.prepare('SELECT id,body FROM documents ORDER BY id').all().map(r=>({id:r.id,body:JSON.parse(r.body)}));}finally{db.close();}}
const old=docs(older),base=docs(newer),copy=docs(target);assert.deepStrictEqual(copy,base,'目标数据库与迁移来源不一致');assert.deepStrictEqual(old.map(x=>x.id),base.map(x=>x.id),'两边文献列表不同，不能自动合并');
const digest=b=>crypto.createHash('sha256').update(b).digest('hex'),files=new Map(),patches=[];let messages=0;
for(let i=0;i<base.length;i++){
 const x=old[i].body,y=base[i].body;assert.ok(/^[a-f0-9-]{36}$/.test(x.id));const {figures:xf,...xd}=x,{figures:yf,...yd}=y;assert.deepStrictEqual(xd,yd,'文献信息不同，不能自动合并');assert.equal(xf.length,yf.length);
 const next=structuredClone(y);
 for(let j=0;j<xf.length;j++){
  const {chat:xc=[],...xr}=xf[j],{chat:yc=[],...yr}=yf[j];assert.deepStrictEqual(xr,yr,'图件的非对话信息不同，不能自动合并');let previous=-1;
  for(const message of yc){const index=xc.findIndex(m=>m.id===message.id);assert.ok(index>previous,'对话不是按顺序包含关系');assert.deepStrictEqual(xc[index],message,'相同对话的内容不一致');previous=index;}
  if(JSON.stringify(xc)===JSON.stringify(yc))continue;
  messages+=xc.length-yc.length;next.figures[j].chat=xc;
  for(const message of xc)for(const version of [message,...(message.versions||[])])for(const attachment of version.attachments||[]){const name=attachment.name;assert.ok(/^chat-[a-f0-9]{64}\.png$/.test(name),'对话图片名称无效');const from=path.join(older,'library',x.id,name),to=path.join(target,'library',x.id,name),bytes=fs.readFileSync(from);assert.equal(digest(bytes),name.slice(5,-4),'对话图片校验失败');if(fs.existsSync(to))assert.equal(digest(fs.readFileSync(to)),digest(bytes),'目标对话图片冲突');else files.set(to,bytes);}
 }
 if(JSON.stringify(next)!==JSON.stringify(y))patches.push(next);
}
for(const [file,bytes] of files){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,bytes,{flag:'wx'});}
const store=new Store(target);try{for(const doc of patches)store.put(doc);store.flush();}finally{store.close();}
console.log(JSON.stringify({documentsUpdated:patches.length,additionalMessages:messages,attachmentsCopied:files.size,sourceLibrariesUnchanged:true}));
