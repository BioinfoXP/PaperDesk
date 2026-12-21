// Local diagnostic helper. Never sends credentials over IPC or the network.
const {app,BrowserWindow,safeStorage}=require('electron');
const fs=require('node:fs'),path=require('node:path');
app.setName('PaperDesk');app.setPath('userData',path.resolve(process.env.PAPERDESK_PROBE_PROFILE));
app.whenReady().then(()=>{
 const w=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
 w.loadURL('about:blank');
 globalThis.probeCredentials=()=>{
  try{const record=JSON.parse(fs.readFileSync(process.env.PAPERDESK_PROBE_AUTH,'utf8'));const plain=safeStorage.decryptString(Buffer.from(record.ciphertext,'base64'));const state=JSON.parse(plain);return {decryptable:true,validShape:state.version===2&&Array.isArray(state.profiles),profileCount:state.profiles?.length||0};}
  catch{return {decryptable:false,validShape:false};}
 };
 globalThis.createSyntheticCredentials=()=>{
   const data=path.dirname(app.getPath('userData'));
   const file=path.join(data,'credentials','chatgpt','chatgpt-auth.json');fs.mkdirSync(path.dirname(file),{recursive:true});
   const state={version:2,activeProfileId:'test-profile',pendingRegistrations:[],profiles:[{id:'test-profile',label:'Test connection',version:1,clientId:'test_client',status:'connected',scopes:['chatgpt.tokens.use.direct'],savedAt:new Date().toISOString(),subject:'test-subject',identity:{email:'synthetic@example.invalid'},credentials:{accessToken:'synthetic-not-a-live-token',expiresAt:Date.now()+3600000}}]};
   fs.writeFileSync(file,JSON.stringify({version:3,provider:'electron-safe-storage-v1',ciphertext:safeStorage.encryptString(JSON.stringify(state)).toString('base64')}));
   fs.writeFileSync(path.join(data,'credentials','api-key.bin'),safeStorage.encryptString('synthetic-api-key'));
   return true;
 };
 globalThis.probeAPIKey=()=>{try{return safeStorage.decryptString(fs.readFileSync(path.join(path.dirname(app.getPath('userData')),'credentials','api-key.bin')))==='synthetic-api-key';}catch{return false;}};
});app.on('window-all-closed',()=>app.quit());
