import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
async function run({ready=Promise.resolve(),record=null,gpuHang=false,storageHang=false,registerHang=false,driveRoot=null,inspectInfo=null,authResult=null,serverFailure=false}={}) {
 const nodes=new Map(); const node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',value:'auto',hidden:true,disabled:true,handlers:{},classList:{toggle(){}},addEventListener(type,handler){this.handlers[type]=handler},append(){},focus(){this.focused=true}});return nodes.get(id)};
 let inspections=0;
 const saved=[],signins=[],serverSignins=[];
 const ctx=vm.createContext({URL,URLSearchParams,Promise,Error,Set,Uint8Array,WebAssembly,SharedArrayBuffer,OffscreenCanvas:class{},isSecureContext:true,crossOriginIsolated:true,
 document:{getElementById:node,createElement:()=>node('li'),querySelector:()=>node('details')},window:{showDirectoryPicker(){}},
 navigator:{serviceWorker:{register:()=>registerHang?new Promise(()=>{}):Promise.resolve({}),ready,controller:{}},gpu:{requestAdapter:()=>gpuHang?new Promise(()=>{}):Promise.resolve({features:new Set(['texture-compression-bc'])})}},
 sessionStorage:{removeItem(){},getItem(){return null},setItem(){}},location:{reload(){}},setTimeout:(fn,ms)=>setTimeout(fn,Math.min(ms,10)),clearTimeout,crypto:{randomUUID:()=> 'new-session'},
 beginServerSession:async password=>{serverSignins.push(password);if(serverFailure)throw new Error("Server password rejected");return {auth:"server",folderId:"root",sessionToken:"s".repeat(43),expiresAt:Date.now()+6*3600000}},disconnectServer:async()=>{},assertServerSession(){},
 beginDriveSignIn:async config=>signins.push(config),completeDriveSignIn:async()=>authResult,disconnectDrive:async()=>{},assertDriveSession(){},
 createDriveDirectory:async config=>({...driveRoot,config}),parseDriveFolder:()=>({folderId:'drive-folder'}),
 readMount:()=>storageHang?new Promise(()=>{}):Promise.resolve(record),saveMount:async value=>saved.push(value),inspectRoot:()=>{inspections++;return inspectInfo?Promise.resolve(inspectInfo):new Promise(()=>{})},findRoot:async h=>h,texturePolicy:()=>({allowed:true,fallback:false})});
 let source=readFileSync(new URL('../app.mjs',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'').replaceAll('import.meta.url',"'https://example.com/gta/app.mjs'").replace('boot().catch(', 'globalThis.bootResult=boot().catch(');
 vm.runInContext(source,ctx);
 const completed=await Promise.race([ctx.bootResult.then(()=>true),new Promise(r=>setTimeout(()=>r(false),100))]);
 return {completed,nodes,inspections,saved,signins,serverSignins};
}
test('service worker activation cannot leave startup pending forever',async()=>{
 const r=await run({ready:new Promise(()=>{})});assert.equal(r.completed,true);assert.match(r.nodes.get('status').textContent,/timed out/i);
});
test('saved Drive folder is not inspected automatically during startup',async()=>{
 const r=await run({record:{name:'Drive assets',handle:{queryPermission:async()=> 'granted'}}});
 assert.equal(r.completed,true);assert.equal(r.inspections,0);assert.equal(r.nodes.get('reconnect').hidden,false);assert.equal(r.nodes.get('choose').disabled,false);
});

test('saved legacy Drive mount reconnects through sign-in without sending the old key',async()=>{
 const drive={folderId:'shared-folder',apiKey:'browser-key'};
 const r=await run({record:{kind:'drive',name:'Drive game',drive},driveRoot:{name:'Drive game',config:drive},inspectInfo:{build:'test',bcFallback:true}});
 assert.equal(r.completed,true);
 await r.nodes.get('reconnect').handlers.click();
 assert.equal(r.saved.length,0);
 assert.equal(r.signins[0].folderId,'shared-folder');
 assert.equal(r.signins[0].apiKey,undefined);
});

test('Drive button starts Google sign-in rather than attempting an anonymous connection',async()=>{
 const r=await run({driveRoot:{name:'Shared game'},inspectInfo:{build:'test',bcFallback:true}});
 assert.equal(r.nodes.get('drive-connect').disabled,false);
 await r.nodes.get('drive-form').handlers.submit({preventDefault(){}});
 assert.equal(r.saved.length,0);
 assert.equal(r.signins[0].folderId,'drive-folder');assert.equal(r.signins[0].apiKey,undefined);
});

test('successful OAuth callback validates and saves an authenticated mount',async()=>{
 const authResult={folderId:'folder',auth:'oauth',sessionToken:'s'.repeat(43),expiresAt:Date.now()+3600000};
 const r=await run({authResult,driveRoot:{name:'Signed-in game'},inspectInfo:{build:'test',bcFallback:true}});
 assert.equal(r.nodes.get('choose').disabled,false);
 assert.equal(r.nodes.get('drive-connect').disabled,false);
 assert.equal(r.saved[0].drive.sessionToken,authResult.sessionToken);
 assert.equal(r.saved[0].drive.apiKey,undefined);
 assert.match(r.nodes.get('status').textContent,/ready/i);
});
test('GPU detection timeout is reported instead of an endless preparing message',async()=>{
 const r=await run({gpuHang:true});assert.equal(r.completed,true);assert.match(r.nodes.get('status').textContent,/timed out/i);
});

test('registration and saved-storage stalls have a bounded error path',async()=>{
 for(const options of [{registerHang:true},{storageHang:true}]){
  const r=await run(options);assert.equal(r.completed,true);assert.match(r.nodes.get('status').textContent,/timed out/i);
 }
});
test('independent script watchdog reports a module load failure without overwriting progress',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const script=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1];
 for(const text of ['Preparing local file support...', 'Checking WebGPU support...']){
  const status={textContent:text,classList:{add(){}}};let callback;
  vm.runInNewContext(script,{setTimeout:f=>callback=f,document:{getElementById:()=>status}});callback();
  if(text.startsWith('Preparing'))assert.match(status.textContent,/scripts did not start/);else assert.equal(status.textContent,text);
 }
});


test('saved server mount reconnect asks for a password without attempting Google or reusing expired tokens',async()=>{
 const r=await run({record:{kind:'server',name:'Server assets',drive:{auth:'server',folderId:'root',expiresAt:0}}});
 await r.nodes.get('reconnect').handlers.click();
 assert.equal(r.nodes.get('server-source').open,true);assert.equal(r.nodes.get('server-password').focused,true);
 assert.equal(r.signins.length,0);assert.equal(r.serverSignins.length,0);assert.equal(r.inspections,0);
});
test('server form clears the password and saves a server mount with server playback labels',async()=>{
 const r=await run({driveRoot:{name:'Server game'},inspectInfo:{build:'test',bcFallback:true}});
 r.nodes.get('server-password').value='fixture password';
 await r.nodes.get('server-form').handlers.submit({preventDefault(){}});
 assert.equal(r.nodes.get('server-password').value,'');assert.equal(r.serverSignins[0],'fixture password');
 assert.equal(r.saved[0].kind,'server');assert.equal(r.saved[0].drive.auth,'server');
 assert.ok(!JSON.stringify(r.saved).includes('fixture password'));assert.match(r.nodes.get('play').textContent,/server/);
 assert.match(r.nodes.get('folder').textContent,/Server/);assert.doesNotMatch(r.nodes.get('status').textContent,/Google/);
});
test('server form clears rejected passwords and leaves no saved mount',async()=>{
 const r=await run({serverFailure:true});r.nodes.get('server-password').value='rejected password';
 await r.nodes.get('server-form').handlers.submit({preventDefault(){}});
 assert.equal(r.nodes.get('server-password').value,'');assert.equal(r.saved.length,0);assert.match(r.nodes.get('status').textContent,/rejected/);
});
