import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync,backup} from 'node:sqlite';
const from=path.resolve(process.argv[2]),to=path.resolve(process.argv[3]);
const encryptionSource=process.argv[4]?path.resolve(process.argv[4]):from;
const localState=path.join(encryptionSource,'runtime','Local State');
const hasCredentials=['chatgpt/chatgpt-auth.json','api-key.bin','webdav.bin'].some(file=>fs.existsSync(path.join(from,'credentials',file)));
if(hasCredentials&&!fs.existsSync(localState))throw Error('发现加密凭据但缺少配套加密配置；迁移未开始，原凭据保持不变');
if(from===to||fs.existsSync(to))throw Error('目标资料目录必须是新的空目录，避免覆盖现有资料');
if(!fs.existsSync(path.join(from,'library.sqlite')))throw Error('没有找到原文献库');
fs.mkdirSync(to,{recursive:true});
const db=new DatabaseSync(path.join(from,'library.sqlite'),{readOnly:true});
try{
 await backup(db,path.join(to,'library.sqlite'));
 for(const folder of ['library','manuscripts','credentials','sync','recovery','drafts'])if(fs.existsSync(path.join(from,folder)))fs.cpSync(path.join(from,folder),path.join(to,folder),{recursive:true,filter:source=>!source.endsWith('.lock')&&!source.endsWith('.tmp')&&path.basename(source)!=='staging'});
 // Windows safeStorage credentials require the matching Chromium key wrapper.
 // Never copy credentials without this configuration during an in-place-machine upgrade.
 if(fs.existsSync(localState)){
   fs.mkdirSync(path.join(to,'runtime'),{recursive:true});
   fs.copyFileSync(localState,path.join(to,'runtime','Local State'));
 }else if(fs.existsSync(path.join(from,'credentials','chatgpt','chatgpt-auth.json'))||fs.existsSync(path.join(from,'credentials','api-key.bin'))){
   throw Error('发现加密凭据但缺少配套加密配置；原文件已保留，请从原程序的数据目录恢复 runtime/Local State');
 }
 console.log('文献库副本已创建；原目录保持不变。');
}finally{db.close();}
