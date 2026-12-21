import fs from 'node:fs';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import yazl from 'yazl';
const base=path.resolve('.'), release=path.join(base,'release');
const version=JSON.parse(fs.readFileSync('package.json','utf8')).version;
const source=path.join(release,`PaperDesk-${version}-source.zip`);
async function archive(target,entries){
 const zip=new yazl.ZipFile();
 const done=pipeline(zip.outputStream,fs.createWriteStream(target));
 zip.on('error',e=>zip.outputStream.destroy(e));
 for(const [file,name] of entries)zip.addFile(file,name,{compressionLevel:6});
 zip.end();await done;
}
function files(dir,prefix='',exclude=()=>false){
 const result=[];
 for(const e of fs.readdirSync(dir,{withFileTypes:true})){
  const file=path.join(dir,e.name),name=prefix+e.name;
  if(e.isSymbolicLink()||exclude(name,e.name))continue;
  if(e.isDirectory())result.push(...files(file,name+'/',exclude));
  else result.push([file,name]);
 }
 return result;
}
const entries=[];
for(const dir of ['src','electron','worker','scripts','tests','assets','licenses','vendor','docs']){
 entries.push(...files(path.join(base,dir),dir+'/',name=>/^(worker\/(build|dist)|tests\/output)\//.test(name)||/^worker\/(build|dist)$/.test(name)));
}
for(const file of ['README.md','package.json','package-lock.json','index.html','vite.config.mjs','.gitignore'])entries.push([path.join(base,file),file]);
await archive(source,entries);
const portable=path.join(release,`v${version}`,'win-unpacked');
fs.copyFileSync('README.md',path.join(portable,'使用说明.md'));
fs.copyFileSync(source,path.join(portable,'PaperDesk-source.zip'));
fs.cpSync('licenses',path.join(portable,'licenses'),{recursive:true});
fs.cpSync('docs',path.join(portable,'docs'),{recursive:true});
const zipPath=path.join(release,`PaperDesk-${version}-Windows-x64.zip`);
await archive(zipPath,files(portable,`PaperDesk-${version}/`,(name,basename)=>basename==='data'||basename==='runtime'||basename==='credentials'));
console.log(JSON.stringify({portableZIP:zipPath,sourceZIP:source,portableMB:Math.round(fs.statSync(zipPath).size/1024/1024),sourceFiles:entries.length},null,2));
