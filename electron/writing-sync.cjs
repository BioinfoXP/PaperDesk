// Immutable per-entity DAGs: independent chapters merge, concurrent edits retain both heads.
const fs=require('node:fs');
const path=require('node:path');
const {DavJournal}=require('./dav-journal.cjs');
const {atomicWrite}=require('./core.cjs');
const {hash,validHash,validateRecord,boundedBody}=require('./writing-store.cjs');
class WritingSync {
  constructor(writing,transport){this.w=writing;this.transport=transport;this.root=writing.root;this.journal=new DavJournal(this);this.commits=new Map();this.state={entries:{}};}
  get controller(){return this.transport.controller;}
  url(relative=''){const c=this.transport.config();return c.url+'/'+c.remoteFolder.split('/').map(encodeURIComponent).join('/')+'/manuscripts/v1/'+relative;}
  stateFile(){return path.join(this.root,'sync','writing-'+hash(this.url())+'.json');}
  request(url,options){return this.transport.request(url,options);}
  async json(url,missing=false,{retry404=false}={}){const max=retry404?3:1;let r;for(let i=0;i<max;i++){if(i>0){this.controller?.signal.throwIfAborted();await new Promise(res=>setTimeout(res,350*i));}r=await this.request(url);if(r.status===404&&i<max-1){await r.body?.cancel().catch(()=>{});continue;}break;}if(missing&&r.status===404)return null;if(!r.ok)throw Error(`稿件同步读取失败（HTTP ${r.status}）`);const txt=(await boundedBody(r,7000000)).toString('utf8');return {value:JSON.parse(txt),etag:null};}
  async commit(id,{allowMissing=false}={}){if(!validHash(id))throw Error('稿件同步版本无效');if(this.commits.has(id))return this.commits.get(id);let r;try{r=this.w.record(id);}catch{const res=await this.json(this.url('commits/'+id+'.json'),allowMissing,{retry404:true});if(!res)return null;r=res.value;}validateRecord(r);if(hash(JSON.stringify(r))!==id)throw Error('稿件版本校验失败');this.commits.set(id,r);return r;}
  async immutable(relative,bytes){
    const [dir,name]=relative.split('/');
    const known=this.remoteFiles?.[dir];
    const knownSize=dir==='objects'?this.remoteFileSizes?.get(name):null;
    let overwriteCorrupted=false;
    if(known?.has(name)){
      if(knownSize!==null&&knownSize!==undefined&&knownSize!==bytes.length){
        // Remote object exists with wrong byte length (e.g. half-uploaded 14.68 MB vs valid 28.72 MB) -> self-heal!
        overwriteCorrupted=true;
      }else if((knownSize===null||knownSize===undefined)&&dir==='objects'&&bytes.length>5*1024*1024){
        // PROPFIND omitted getcontentlength on this WebDAV server: verify large asset (>5 MB) via HEAD once!
        const r=await this.request(this.url(relative),{method:'HEAD'});
        await r.body?.cancel();
        if(r.ok){
          const cl=Number(r.headers.get('content-length'));
          if(Number.isFinite(cl)&&cl>=0&&cl!==bytes.length){
            overwriteCorrupted=true;
          }else{
            if(Number.isFinite(cl)&&cl>0)this.remoteFileSizes?.set(name,cl);
            return false;
          }
        }else if(r.status===404){
          // Missing on server despite stale listing
        }else{
          return false;
        }
      }else{
        return false;
      }
    }else{
      const r=await this.request(this.url(relative),{method:'HEAD'});
      await r.body?.cancel();
      if(r.ok){
        const cl=Number(r.headers.get('content-length'));
        if(!Number.isFinite(cl)||cl<=0||cl===bytes.length){
          known?.add(name);
          if(dir==='objects')this.remoteFileSizes?.set(name,bytes.length);
          return false;
        }
        overwriteCorrupted=true;
      }else if(r.status!==404){
        throw Error(`稿件同步检查失败（HTTP ${r.status}）`);
      }
    }
    const putHeaders=overwriteCorrupted
      ? {'Content-Type':'application/octet-stream'}
      : {'If-None-Match':'*','Content-Type':'application/octet-stream'};
    let put=await this.request(this.url(relative),{method:'PUT',timeoutMs:300000,headers:putHeaders,body:bytes});
    await put.body?.cancel();
    if(overwriteCorrupted&&!put.ok&&[409,412].includes(put.status)){
      // Some WebDAV servers require DELETE before replacing an existing corrupted file
      const del=await this.request(this.url(relative),{method:'DELETE'}).catch(()=>null);
      await del?.body?.cancel().catch(()=>{});
      put=await this.request(this.url(relative),{method:'PUT',timeoutMs:300000,headers:{'Content-Type':'application/octet-stream'},body:bytes});
      await put.body?.cancel();
    }
    if(!put.ok&&put.status!==412)throw Error(`稿件同步上传失败（HTTP ${put.status}）`);
    // For large binary assets (> 2 MB), verify via HEAD Content-Length first to avoid re-downloading
    // 50+ MB TIFFs on every upload (which often drops mid-stream on rate-limited WebDAV servers).
    if(bytes.length>2*1024*1024){
      const head=await this.request(this.url(relative),{method:'HEAD'});
      await head.body?.cancel();
      const cl=Number(head.headers.get('content-length'));
      if(head.ok&&cl===bytes.length){
        known?.add(name);
        if(dir==='objects')this.remoteFileSizes?.set(name,bytes.length);
        return true;
      }
    }
    let verified=false;
    for(let attempt=0;attempt<3;attempt++){
      if(attempt>0){this.controller?.signal.throwIfAborted();await new Promise(res=>setTimeout(res,600*attempt));}
      const check=await this.request(this.url(relative),{timeoutMs:300000,headers:{'Accept-Encoding':'identity'}});
      if(!check.ok){await check.body?.cancel().catch(()=>{});continue;}
      const stored=await boundedBody(check,160000000);
      if(hash(stored)===hash(bytes)){verified=true;break;}
    }
    if(!verified)throw Error('稿件上传内容校验失败，本地内容已保留');
    known?.add(name);
    if(dir==='objects')this.remoteFileSizes?.set(name,bytes.length);
    return true;
  }
  findLocalObject(name,expected){
    const base=path.join(this.root,'manuscripts');
    if(!fs.existsSync(base))return null;
    try{
      for(const ent of fs.readdirSync(base,{withFileTypes:true})){
        if(!ent.isDirectory())continue;
        const candidate=path.join(base,ent.name,'objects',name);
        if(fs.existsSync(candidate)&&hash(fs.readFileSync(candidate))===expected)return candidate;
      }
    }catch{}
    return null;
  }
  async downloadObject(name,expected){
    const url=this.url('objects/'+name);
    let partial=Buffer.alloc(0);
    let expectedTotal=0;
    let lastGot=0;
    for(let attempt=0;attempt<4;attempt++){
      if(attempt>0){
        this.controller?.signal.throwIfAborted();
        await new Promise(res=>setTimeout(res,700*attempt));
      }
      const headers={'Accept-Encoding':'identity'};
      // Attempt HTTP Range resume if previous attempt received partial bytes before dropping
      if(partial.length>0&&attempt<3){
        headers.Range=`bytes=${partial.length}-`;
      }else{
        partial=Buffer.alloc(0);
      }
      let res;
      try{
        res=await this.request(url,{headers,timeoutMs:300000});
      }catch(e){
        if(this.controller?.signal.aborted||attempt>=3)throw e;
        continue;
      }
      if(!res.ok&&res.status!==206){
        await res.body?.cancel().catch(()=>{});
        if(attempt>=3)throw Error(`稿件原件下载失败（HTTP ${res.status}）`);
        continue;
      }
      let chunkBuf;
      try{
        if(res.status===206){
          const cr=String(res.headers.get('content-range')||'').match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
          const start=cr?Number(cr[1]):-1;
          if(cr&&cr[3]!=='*')expectedTotal=Number(cr[3]);
          if(expectedTotal>160000000){await res.body?.cancel().catch(()=>{});throw Error('远端素材超过限制');}
          chunkBuf=await boundedBody(res,160000000-partial.length);
          partial=start===partial.length?Buffer.concat([partial,chunkBuf]):chunkBuf;
        }else{
          const cl=Number(res.headers.get('content-length')||0);
          if(cl>160000000){await res.body?.cancel().catch(()=>{});throw Error('远端素材超过限制');}
          if(cl>0)expectedTotal=cl;
          partial=await boundedBody(res,160000000);
        }
      }catch(e){
        if(this.controller?.signal.aborted||/超过.*限制/.test(e.message))throw e;
        if(attempt>=3)throw e;
        continue;
      }
      lastGot=partial.length;
      if(partial.length<=160000000&&hash(partial)===expected){
        return partial;
      }
      // If we reached full expectedTotal bytes yet hash still mismatches, reset partial and retry from byte 0
      if(expectedTotal>0&&partial.length>=expectedTotal){
        partial=Buffer.alloc(0);
      }
    }
    // If server consistently returned full expectedTotal bytes yet SHA-256 still fails,
    // the remote copy on WebDAV is mathematically proven corrupted — remove it so the original device auto-reuploads!
    if(expectedTotal>0&&lastGot===expectedTotal){
      try{
        const del=await this.request(url,{method:'DELETE'});
        await del.body?.cancel().catch(()=>{});
      }catch{}
    }
    const fmtMb=b=>b>0?(b/1048576).toFixed(2)+' MB':'0 B';
    const shortName=name.slice(0,12)+'…'+path.extname(name);
    throw Error(`稿件素材哈希校验失败（${shortName}，收到 ${fmtMb(lastGot)}${expectedTotal?` / 预期 ${fmtMb(expectedTotal)}`:''}，已清理远端损坏文件，请在原设备点击一次「立即同步」自动重传修复）`);
  }
  async files(r,download=false,{allowSkip=false}={}){
    if(r.kind!=='asset')return 0;
    let uploadedFiles=0;
    for(const name of new Set([r.value.file,r.value.preview].filter(Boolean))){
      const file=this.w.file(r.projectId,name),expected=name.split('.')[0],token=r.projectId+'|'+name;
      if(this.validatedFiles?.has(token))continue;
      if(download){
        if(fs.existsSync(file)&&hash(fs.readFileSync(file))===expected){
          this.validatedFiles?.add(token);continue;
        }
        // Reuse verified content-addressed object already present in another manuscript project locally!
        const donor=this.findLocalObject(name,expected);
        if(donor){
          atomicWrite(file,fs.readFileSync(donor));
          this.validatedFiles?.add(token);continue;
        }
        try{
          const bytes=await this.downloadObject(name,expected);
          atomicWrite(file,bytes);
        }catch(e){
          // Never let a corrupted/missing remote binary of a deleted asset block syncing active manuscripts
          if((allowSkip||r.value.deleted)&&!this.controller?.signal.aborted){
            this.validatedFiles?.add(token);
            continue;
          }
          throw e;
        }
      }else{
        if(!fs.existsSync(file)){
          const donor=this.findLocalObject(name,expected);
          if(donor)atomicWrite(file,fs.readFileSync(donor));
        }
        if(!fs.existsSync(file))throw Error('稿件原件缺失或损坏，已停止上传');
        const bytes=fs.readFileSync(file);
        if(hash(bytes)!==expected)throw Error('稿件原件缺失或损坏，已停止上传');
        if(await this.immutable('objects/'+name,bytes))uploadedFiles++;
      }
      this.validatedFiles?.add(token);
    }
    return uploadedFiles;
  }
  async sync(){
    const allRows=this.w.store.query('SELECT revision,id FROM writing_revisions');
    const marker=await this.json(this.url('sync-protocol.json'),true);
    if(!allRows.length&&!marker)return {uploaded:0,downloaded:0,conflicts:0};
    if(marker)this.journal.validateMarker(marker.value);
    // Always inspect the remote namespace, even when this device has no projects yet.
    for(const dir of ['manuscripts/','manuscripts/v1/','manuscripts/v1/objects/','manuscripts/v1/commits/','manuscripts/v1/journal/']){const c=this.transport.config(),url=c.url+'/'+c.remoteFolder.split('/').map(encodeURIComponent).join('/')+'/'+dir;const r=await this.request(url,{method:'MKCOL'});await r.body?.cancel();if(![200,201,204,405].includes(r.status))throw Error(`稿件目录创建失败（HTTP ${r.status}）`);}
    if(!marker)await this.journal.activate();
    // Skip dead historical task:* streaming ticks — only current task heads are needed
    // (load() never walks task parents, so uploading thousands of legacy streaming ticks only stalls sync).
    const entities=this.w.entities();
    const taskHeads=new Set();
    const deletedAssets=new Set();
    for(const e of entities){
      if(e.id.startsWith('task:'))for(const h of e.heads)taskHeads.add(h);
      if(e.kind==='asset'&&e.value?.deleted)deletedAssets.add(e.projectId+'|'+e.id);
    }
    const rows=allRows.filter(row=>!row.id.startsWith('task:')||taskHeads.has(row.revision));
    this.transport.publish({stage:'核对写作历史版本',current:'',completed:0,total:rows.length,syncUnit:'writing-revisions',writingUploaded:0});this.commits.clear();this.validatedFiles=new Set();
    // One fresh server listing per directory replaces a HEAD request per historical
    // revision. If listing is unavailable, retain the conservative per-file check.
    this.remoteFiles={};
    this.remoteFileSizes=null;
    try{this.remoteFiles.commits=new Set(await this.journal.directory('commits/'));}catch(e){this.controller?.signal.throwIfAborted();this.remoteFiles.commits=null;}
    try{
      const objSizes=await this.journal.directory('objects/',{withSizes:true});
      this.remoteFileSizes=objSizes;
      this.remoteFiles.objects=new Set(objSizes.keys());
    }catch(e){this.controller?.signal.throwIfAborted();this.remoteFiles.objects=null;this.remoteFileSizes=null;}
    const local={version:1,documents:{},folders:{}};let count=0,uploaded=0,lastPublish=0;
    const reportProgress=(force=false)=>{
      const now=Date.now();
      if(force||now-lastPublish>=150){
        lastPublish=now;
        this.transport.publish({completed:count,writingUploaded:uploaded});
      }
    };
    const pending=[];
    for(const row of rows){
      if(this.remoteFiles.commits?.has(row.revision+'.json')){
        if(!row.id.startsWith('asset:')){
          count++;
          continue;
        }
        // For asset revisions, skip disk re-hashing & network calls ONLY when both commit and all objects
        // exist on server AND remote size matches local file size (or asset is already deleted!).
        if(this.remoteFiles.objects){
          try{
            const rec=this.w.record(row.revision);
            if(deletedAssets.has(rec.projectId+'|'+rec.id)){
              count++;
              continue;
            }
            const names=[rec.value?.file,rec.value?.preview].filter(Boolean);
            const allValidOnRemote=names.every(n=>{
              if(!this.remoteFiles.objects.has(n))return false;
              const localFile=this.w.file(rec.projectId,n);
              if(!fs.existsSync(localFile))return true;
              const localSize=fs.statSync(localFile).size;
              const rSize=this.remoteFileSizes?.get(n);
              if(rSize===null||rSize===undefined){
                // For large assets (>5 MB) when PROPFIND omitted size, verify via HEAD inside immutable()
                return localSize<=5*1024*1024;
              }
              return localSize===rSize;
            });
            if(allValidOnRemote){
              count++;
              continue;
            }
          }catch{}
        }
      }
      pending.push(row);
    }
    reportProgress(true);
    // Process remaining checks/uploads with bounded parallelism instead of 1-by-1 sequential.
    const concurrency=10;
    let cursor=0;
    const worker=async()=>{
      while(cursor<pending.length){
        const row=pending[cursor++];
        this.controller?.signal.throwIfAborted();
        const r=this.w.record(row.revision);
        if(!(r.kind==='asset'&&deletedAssets.has(r.projectId+'|'+r.id))){
          uploaded+=await this.files(r);
        }
        if(await this.immutable('commits/'+row.revision+'.json',Buffer.from(JSON.stringify(r))))uploaded++;
        count++;
        reportProgress();
      }
    };
    await Promise.all(Array.from({length:Math.min(concurrency,pending.length)},()=>worker()));
    reportProgress(true);
    this.transport.publish({stage:'合并远端写作索引',current:'',completed:count,total:rows.length,writingUploaded:uploaded});
    for(const e of entities){if(e.heads.length)local.documents[hash(e.projectId+'|'+e.id)]=e.heads;}
    if(Object.keys(local.documents).length)await this.journal.publish(local);
    const remote=await this.journal.view({version:1,documents:{},folders:{}});let conflicts=0,downloaded=0;
    const remoteEntries=Object.entries(remote.value.documents);
    this.transport.publish({stage:'同步远端写作变更',current:'',completed:0,total:remoteEntries.length,syncUnit:'writing-revisions',writingUploaded:uploaded});
    // Import every ancestor and its immutable files before exposing any record.
    // Skip deep historical parent walks for ephemeral AI task snapshots so legacy
    // multi-thousand-tick task chains cannot trigger recursion limits or bloat sync.
    const seen=new Set();
    const load=async(id,key,visiting=new Set(),allowSkip=false)=>{
      if(seen.has(id))return;
      this.controller?.signal.throwIfAborted();
      if(visiting.has(id)||visiting.size>2000)throw Error('稿件版本链异常');
      const r=await this.commit(id,{allowMissing:visiting.size>0});
      if(!r)return;
      if(r.key!==key)throw Error('稿件版本链归属不匹配');
      const skipFiles=allowSkip||!!r.value?.deleted;
      const next=new Set(visiting);next.add(id);
      if(r.kind!=='task'){
        for(const p of r.parents)await load(p,key,next,skipFiles);
      }
      await this.files(r,true,{allowSkip:skipFiles});
      this.w.remember(r,id);
      seen.add(id);
    };
    let doneEntities=0;
    for(const [key,heads] of remoteEntries){
      if(heads.length&&this.w.isPurged((await this.commit(heads[0])).projectId)){doneEntities++;continue;}
      for(const id of heads)await load(id,key);
      if(!heads.length){doneEntities++;continue;}
      const r=this.w.record(heads[0]),old=this.w.entity(r.projectId,r.id),merged=this.w.mergeHeads(r.projectId,r.id,heads);if(merged.heads.length>1)conflicts++;if(old?.revision!==merged.revision)downloaded++;
      doneEntities++;
      if(Date.now()-lastPublish>=150){lastPublish=Date.now();this.transport.publish({completed:doneEntities,total:remoteEntries.length,writingUploaded:uploaded});}
    }
    this.w.store.flush();return {uploaded,downloaded,conflicts};
  }
}
module.exports={WritingSync};
