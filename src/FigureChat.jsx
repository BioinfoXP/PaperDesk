import React,{useEffect,useRef,useState} from 'react';
import {X,MessageCircle,Send,Square,Loader2,Copy,RotateCcw,Trash2,ImagePlus,Pencil,ChevronLeft,ChevronRight} from 'lucide-react';
import {RichText} from './ReadingTools.jsx';
import './figure-chat.css';
const api=window.paperdesk;
const errorText=e=>String(e.message||e).replace(/^Error invoking remote method '[^']+': Error: /,'');
const clean=d=>({question:d.question||'',attachments:(d.attachments||[]).map(a=>({name:a.name}))});
const same=(a,b)=>JSON.stringify(clean(a))===JSON.stringify(clean(b));
async function attachmentData(file){
 if(file.type!=='image/webp')return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('无法读取图片'));reader.readAsDataURL(file);});
 const url=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('无法读取 WebP 图片'));reader.readAsDataURL(file);}),image=new window.Image();
 try{
  image.src=url;
  try{await image.decode();}catch{throw Error('WebP 图片无法解码，请检查文件是否完整，或另存为 PNG 后重试');}
  const width=image.naturalWidth,height=image.naturalHeight;
  if(!width||!height)throw Error('WebP 图片没有有效的尺寸');
  if(width>16000||height>16000||width*height>40000000)throw Error('图片尺寸过大，请裁切至不超过 16000 像素、4000 万像素后重试');
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const context=canvas.getContext('2d');if(!context)throw Error('无法转换 WebP 图片，请另存为 PNG 后重试');
  context.drawImage(image,0,0);
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  canvas.width=0;canvas.height=0;
  if(!blob)throw Error('WebP 转换失败，请另存为 PNG 后重试');
  if(blob.size>10*1024*1024)throw Error('WebP 转换为 PNG 后超过 10 MB，请裁切或缩小图片后重试');
  return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('无法读取转换后的图片'));reader.readAsDataURL(blob);});
 }finally{image.src='';}
}

export function FigureChat({target,onClose,onNotesChanged}){
 const key=`paperdesk-chat-draft:${target.id}:${target.figureId}`;
 const [state,setState]=useState({messages:[],running:false,partial:''}),[draft,setDraft]=useState({question:'',attachments:[]}),[error,setError]=useState(''),[notice,setNotice]=useState(''),[uploading,setUploading]=useState(false),[sending,setSending]=useState(false),[undo,setUndo]=useState([]),[clock,setClock]=useState(Date.now());
 const [position,setPosition]=useState({left:Math.max(12,window.innerWidth-610),top:window.innerHeight<800?70:95});
 const alive=useRef(true),panel=useRef(null),body=useRef(null),input=useRef(null),fileInput=useRef(null),current=useRef(draft),timer=useRef(null),pending=useRef(null),saveChain=useRef(Promise.resolve()),loaded=useRef(false),dirty=useRef(false),uploadTask=useRef(null);
 const imageURL=a=>a.url||a.imageURL||`paperdesk://library/${target.id}/${a.name}`;
 const write=next=>{saveChain.current=saveChain.current.catch(()=>{}).then(()=>api.saveChatDraft(target.id,target.figureId,clean(next)));return saveChain.current;};
 const update=next=>{dirty.current=true;current.current=next;setDraft(next);try{localStorage.setItem(key,JSON.stringify(clean(next)));}catch{setError('本机草稿缓存空间不足，正在尝试保存到文献库');}clearTimeout(timer.current);timer.current=setTimeout(()=>write(next).catch(e=>alive.current&&setError('草稿已保留在本机，写入失败：'+errorText(e))),180);};
 const flush=()=>{clearTimeout(timer.current);return write(current.current);};
 const reload=()=>api.figureChatState(target.id,target.figureId).then(s=>{if(alive.current)setState(s);return s;});
 const accepted=()=>{if(!alive.current){try{const local=JSON.parse(localStorage.getItem(key));if(local&&pending.current&&same(local,pending.current.draft))localStorage.removeItem(key);}catch{}return;}if(pending.current&&!pending.current.accepted){pending.current.accepted=true;if(same(current.current,pending.current.draft))update({question:'',attachments:[]});}};
 useEffect(()=>{
  alive.current=true;loaded.current=false;dirty.current=false;
  let local=null;try{local=JSON.parse(localStorage.getItem(key));}catch{}
  if(local){current.current=clean(local);setDraft(current.current);}
  reload().then(s=>{if(!alive.current)return;if(!local&&!dirty.current){current.current=clean(s.draft||{});setDraft(current.current);}else write(current.current).catch(()=>{});if(s.draft?.warning)setError(s.draft.warning);loaded.current=true;}).catch(e=>setError(errorText(e)));
  const off=api.onEvent(e=>{
   if(e.type==='syncStatus'&&e.status==='done'){reload().catch(()=>{});return;}
   if(e.type!=='figureChat'||e.id!==target.id||e.figureId!==target.figureId)return;
   if(['accepted','waiting'].includes(e.status)){accepted();reload().catch(()=>{});}
   if(['done','error','idle'].includes(e.status)){reload().catch(()=>{});if(e.error)setError(e.error);}
   else setState(s=>({...s,running:true,partial:e.partial||'',startedAt:e.startedAt}));
  });
  return()=>{alive.current=false;off();clearTimeout(timer.current);if(loaded.current)write(current.current).catch(()=>{});};
 },[key]);
 useEffect(()=>{if(!state.running)return;const t=setInterval(()=>setClock(Date.now()),1000);return()=>clearInterval(t);},[state.running]);
 useEffect(()=>{body.current?.scrollTo({top:body.current.scrollHeight,behavior:'smooth'});},[state.messages.length,state.partial]);
 useEffect(()=>{const fit=()=>{const r=panel.current?.getBoundingClientRect();if(r)setPosition(p=>({left:Math.max(8,Math.min(p.left,window.innerWidth-r.width-8)),top:Math.max(8,Math.min(p.top,window.innerHeight-r.height-8))}));};window.addEventListener('resize',fit);return()=>window.removeEventListener('resize',fit);},[]);
 const drag=e=>{if(e.target.closest('button'))return;e.preventDefault();const start={...position},x=e.clientX,y=e.clientY;const move=ev=>{const r=panel.current.getBoundingClientRect();setPosition({left:Math.max(0,Math.min(window.innerWidth-r.width-8,start.left+ev.clientX-x)),top:Math.max(0,Math.min(window.innerHeight-r.height-8,start.top+ev.clientY-y))});};const stop=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',stop);};window.addEventListener('pointermove',move);window.addEventListener('pointerup',stop);};
 const close=async()=>{if(uploadTask.current)await uploadTask.current.catch(()=>{});await flush().catch(()=>{});onClose();};
 const run=async fn=>{try{setError('');const s=await fn();if(s?.messages)setState(s);}catch(e){setError(errorText(e));}};
 const addFiles=async files=>{
  const list=Array.from(files);if(!list.length)return;
  if(list.length+current.current.attachments.length>4){setError('每次最多附加 4 张图片，请先移除部分图片。');return;}
  if(list.some(f=>!['image/png','image/jpeg','image/webp'].includes(f.type)||f.size>10*1024*1024)){setError('支持 PNG、JPEG、WebP，每张图片不超过 10 MB。');return;}
  setUploading(true);setError('');
  try{for(const file of list){const data=await attachmentData(file);const a=await api.addChatAttachment(target.id,target.figureId,data);update({...current.current,attachments:[...current.current.attachments,a]});}}
  catch(e){setError('图片未全部添加：'+errorText(e));}finally{setUploading(false);}
 };
 const attach=files=>{if(uploadTask.current)return uploadTask.current;const task=addFiles(files);uploadTask.current=task;task.finally(()=>{if(uploadTask.current===task)uploadTask.current=null;});return task;};
 const send=async(replyTo=null)=>{
  if(sending||state.running||uploading||uploadTask.current)return;
  const user=replyTo&&state.messages.find(m=>m.id===replyTo),snapshot=user?{question:user.content,attachments:user.attachments||[]}:clean(current.current);
  if(!snapshot.question.trim()&&!snapshot.attachments.length)return;
  setSending(true);setError('');setNotice('');pending.current=replyTo?null:{draft:snapshot,accepted:false};
  try{await flush();await api.sendFigureChat(target.id,target.figureId,snapshot.question,snapshot.attachments,replyTo?{replyTo}:{});if(!replyTo)accepted();}
  catch(e){setError(errorText(e).includes('同步')?'同步进行中，草稿已保留，完成后可重试。':errorText(e));}
  finally{pending.current=null;if(alive.current){setSending(false);await reload().catch(()=>{});}}
 };
 const remove=async(messageId=null)=>{const ids=messageId?[messageId]:state.messages.filter(m=>!m.deleted).map(m=>m.id);if(!ids.length)return;await run(async()=>{const s=await api.editFigureChat(target.id,target.figureId,{action:messageId?'delete':'clear',messageId,ids});setUndo(s.affected||ids);return s;});};
 const messages=state.messages.filter(m=>!m.deleted),savedPartial=messages.some(m=>m.role==='assistant'&&m.status==='streaming');
 return <section ref={panel} className="figure-chat modern-chat" style={{...position,'--chat-left':position.left+'px','--chat-top':position.top+'px'}} role="dialog" aria-label={target.label+' AI 对话'} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();close();}}} onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();}} onDrop={e=>{e.preventDefault();if(!uploading)attach(e.dataTransfer.files);}}>
  <header onPointerDown={drag}><div><span className="chat-brand-icon"><MessageCircle size={18}/></span><strong>{target.label} · AI 对话</strong><span>独立记录 · 可拖动与调整大小</span></div><button title="关闭 AI 对话" onClick={close}><X size={20}/></button></header>
  <div className="chat-context" title={target.title}>{target.title}<small>已带入本图、图注、解读与相关正文</small><button type="button" title="清空本图聊天" disabled={state.running||sending||!messages.length} onClick={()=>remove()}><Trash2 size={14}/>清空</button></div>
  <div className="chat-messages" ref={body}>{!messages.length&&<div className="chat-empty"><MessageCircle size={32}/><h3>从这张图开始提问</h3><p>比如：B 子图比较了什么？<br/>也可以粘贴截图，结合图片追问。</p></div>}
   {messages.map((m,i)=>{const user=m.role==='user'?m:(m.replyTo?state.messages.find(u=>u.id===m.replyTo&&!u.deleted):[...messages.slice(0,i)].reverse().find(u=>u.role==='user'));const incomplete=['error','interrupted','streaming'].includes(m.status);return <article key={m.id} className={'chat-message '+m.role}><small>{m.role==='user'?'你':'AI'}{m.status==='streaming'&&<><Loader2 size={13} className="spin"/>正在回答</>}{m.model&&<span className="chat-model">{m.model}</span>}</small><RichText value={m.status==='streaming'?(state.partial||m.content||''):(m.content||'')}/>{!!m.attachments?.length&&<div className="chat-attachments sent">{m.attachments.map(a=><a key={a.name} href={imageURL(a)} onClick={e=>e.preventDefault()} title="已保存的提问图片"><img src={imageURL(a)} alt="提问附图"/></a>)}</div>}{incomplete&&<p className="chat-incomplete">{m.status==='streaming'?'已收到的内容正在持续保存':(m.error||'回答被中断，已收到的内容已保留')}{m.status!=='streaming'&&' · 可重新生成'}</p>}
    <div className="chat-message-actions"><button title="复制消息" onClick={()=>run(async()=>{await api.copyText(m.content||'');setNotice('已复制消息原文');})}><Copy size={13}/>复制</button>{m.role==='user'&&<button disabled={state.running||sending} onClick={()=>{update({question:m.content,attachments:m.attachments||[]});input.current?.focus();setNotice('已放入草稿，可修改问题和图片后发送');}}><Pencil size={13}/>编辑后重问</button>}{user&&m.role==='assistant'&&<button disabled={state.running||sending} onClick={()=>send(user.id)}><RotateCcw size={13}/>重新生成</button>}<button title="删除消息" disabled={state.running||sending} onClick={()=>remove(m.id)}><Trash2 size={13}/>删除</button>{m.role==='assistant'&&!incomplete&&<button className="text-link" onClick={()=>run(async()=>{await api.appendChatToNote(target.id,target.figureId,m.id);setNotice('已追加到这张 Figure 的笔记');onNotesChanged();})}>＋ 追加到本图笔记</button>}</div>
    {!!m.versions?.length&&<div className="chat-versions"><small>已保留 {m.versions.length} 个历史回答</small>{m.versions.map((v,j)=><button key={j} title={'切换历史回答 '+(j+1)} disabled={state.running||sending} onClick={()=>run(async()=>{const s=await api.editFigureChat(target.id,target.figureId,{action:'version',messageId:m.id,versionIndex:j});setNotice('已切换历史回答，再次点击可切回');return s;})}><RotateCcw size={12}/>历史 {j+1}</button>)}</div>}
   </article>})}
   {(state.running||sending)&&!savedPartial&&<div className="chat-message assistant"><small><Loader2 size={13} className="spin"/>{state.partial?'正在回答':'等待模型响应'} · {Math.max(0,Math.floor((clock-(state.startedAt||clock))/1000))} 秒</small>{state.partial&&<RichText value={state.partial}/>}</div>}
  </div>
  {error&&<p className="tool-error" role="alert">{error}</p>}{notice&&<p className="tool-notice" role="status">{notice}</p>}{!!undo.length&&<div className="chat-undo">已删除聊天内容<button onClick={()=>run(async()=>{const s=await api.editFigureChat(target.id,target.figureId,{action:'restore',ids:undo});setUndo([]);return s;})}><RotateCcw size={13}/>撤销删除</button></div>}
  <form className="chat-compose" onSubmit={e=>{e.preventDefault();send();}}><textarea ref={input} aria-label="Figure 提问内容" placeholder="输入问题，或粘贴截图…（Ctrl+Enter 发送）" value={draft.question} onChange={e=>update({...current.current,question:e.target.value})} maxLength={8000} onPaste={e=>{const files=Array.from(e.clipboardData.files);if(files.length){e.preventDefault();if(!uploading)attach(files);}}} onKeyDown={e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();send();}}}/>
   {!!draft.attachments.length&&<div className="chat-attachments draft">{draft.attachments.map((a,i)=><div key={a.name+':'+i}><img src={imageURL(a)} alt={'待发送图片 '+(i+1)}/><button type="button" title={'移除图片 '+(i+1)} onClick={()=>update({...current.current,attachments:current.current.attachments.filter((_,j)=>j!==i)})}><X size={13}/></button></div>)}</div>}
   <div className="chat-compose-controls"><input ref={fileInput} hidden type="file" accept="image/png,image/jpeg,image/webp" multiple onChange={e=>{attach(e.target.files);e.target.value='';}}/><button type="button" title="添加图片" disabled={uploading||draft.attachments.length>=4} onClick={()=>fileInput.current.click()}>{uploading?<Loader2 size={16} className="spin"/>:<ImagePlus size={16}/>}图片 {draft.attachments.length}/4</button><small>草稿自动保存在本机</small>{state.running?<button type="button" className="secondary small" onClick={()=>api.cancelFigureChat(target.id,target.figureId)}><Square size={13}/>停止回答</button>:<button className="primary small" disabled={sending||uploading||(!draft.question.trim()&&!draft.attachments.length)}><Send size={14}/>{sending?'提交中':'发送'}</button>}</div>
  </form>
 </section>;
}
