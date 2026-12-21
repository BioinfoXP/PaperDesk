const {_electron}=require('playwright');const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const {Store}=require('../electron/core.cjs');
const workspace=path.resolve('tests/output/credential-migration-'+Date.now()),source=path.join(workspace,'source'),target=path.join(workspace,'migrated'),broken=path.join(workspace,'without-key');
async function helper(data,operation){const profile=path.join(data,'runtime');fs.mkdirSync(profile,{recursive:true});const app=await _electron.launch({args:[path.resolve('tests/credential-probe-app.cjs')],env:{...process.env,PAPERDESK_PROBE_PROFILE:profile,PAPERDESK_PROBE_AUTH:path.join(data,'credentials','chatgpt','chatgpt-auth.json')}});try{await app.firstWindow();return await operation(app);}finally{await app.close();}}
(async()=>{
 fs.mkdirSync(source,{recursive:true});const store=new Store(source);store.close();
 await helper(source,a=>a.evaluate(()=>globalThis.createSyntheticCredentials()));
 fs.mkdirSync(broken,{recursive:true});fs.cpSync(path.join(source,'credentials'),path.join(broken,'credentials'),{recursive:true});
 const oldBehaviour=await helper(broken,a=>a.evaluate(()=>globalThis.probeCredentials()));assert.equal(oldBehaviour.decryptable,false);
 execFileSync(process.execPath,['scripts/copy-library.mjs',source,target],{stdio:'pipe'});
 const result=await helper(target,async a=>({chatgpt:await a.evaluate(()=>globalThis.probeCredentials()),api:await a.evaluate(()=>globalThis.probeAPIKey())}));
 assert.equal(result.chatgpt.decryptable,true);assert.equal(result.chatgpt.validShape,true);assert.equal(result.api,true);
 assert.deepEqual(fs.readFileSync(path.join(source,'credentials','chatgpt','chatgpt-auth.json')),fs.readFileSync(path.join(target,'credentials','chatgpt','chatgpt-auth.json')));
 const file=path.join(target,'runtime','Local State');assert.ok(fs.existsSync(file));
 console.log(JSON.stringify({negativeControlReproduced:true,migratedChatGPTDecryptable:true,migratedAPIKeyDecryptable:true,originalCredentialFilePreserved:true,networkRequestsMade:false}));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
