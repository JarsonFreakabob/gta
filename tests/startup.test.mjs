import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
async function run({ready=Promise.resolve(),record=null,gpuHang=false,storageHang=false,registerHang=false,driveRoot=null,inspectInfo=null,authResult=null,serverFailure=false,preferences=new Map(),cacheError=null,multiplayerReady=true,localRoot=null}={}) {
 const nodes=new Map(); const node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',value:'auto',checked:false,hidden:true,disabled:true,handlers:{},classList:{toggle(){}},addEventListener(type,handler){this.handlers[type]=handler},append(){},focus(){this.focused=true}});return nodes.get(id)};
 let inspections=0;
 const saved=[],signins=[],serverSignins=[],playSnapshots=[],cacheClears=[];
 const location={reload(){}};
 const ctx=vm.createContext({URL,URLSearchParams,Promise,Error,Set,Uint8Array,WebAssembly,SharedArrayBuffer,OffscreenCanvas:class{},isSecureContext:true,crossOriginIsolated:true,
 document:{getElementById:node,createElement:()=>node('li'),querySelector:()=>node('details')},window:{showDirectoryPicker(){}},
 navigator:{serviceWorker:{register:()=>registerHang?new Promise(()=>{}):Promise.resolve({}),ready,controller:{}},gpu:{requestAdapter:()=>gpuHang?new Promise(()=>{}):Promise.resolve({features:new Set(['texture-compression-bc'])})}},
 sessionStorage:{removeItem(){},getItem(){return null},setItem(){}},localStorage:{getItem:key=>preferences.get(key)??null,setItem:(key,value)=>preferences.set(key,value)},location,setTimeout:(fn,ms)=>setTimeout(fn,Math.min(ms,10)),clearTimeout,crypto:{randomUUID:()=> 'new-session'},
 showDirectoryPicker:async()=>localRoot,prepareMultiplayer:async()=>{playSnapshots.push(saved.at(-1));return multiplayerReady},launchSettings:()=>'',clearStartupCache:async()=>{cacheClears.push(true);if(cacheError)throw cacheError},
 beginServerSession:async password=>{serverSignins.push(password);if(serverFailure)throw new Error("Server password rejected");return {auth:"server",folderId:"root",sessionToken:"s".repeat(43),expiresAt:Date.now()+6*3600000}},disconnectServer:async()=>{},assertServerSession(){},
 beginDriveSignIn:async config=>signins.push(config),completeDriveSignIn:async()=>authResult,disconnectDrive:async()=>{},assertDriveSession(){},
 createDriveDirectory:async config=>({...driveRoot,config}),parseDriveFolder:()=>({folderId:'drive-folder'}),
 readMount:()=>storageHang?new Promise(()=>{}):Promise.resolve(record),saveMount:async value=>saved.push(value),inspectRoot:()=>{inspections++;return inspectInfo?Promise.resolve(inspectInfo):new Promise(()=>{})},findRoot:async h=>h,texturePolicy:()=>({allowed:true,fallback:false})});
 let source=readFileSync(new URL('../app.mjs',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'').replaceAll('import.meta.url',"'https://example.com/gta/app.mjs'").replace('boot().catch(', 'globalThis.bootResult=boot().catch(');
 vm.runInContext(source,ctx);
 const completed=await Promise.race([ctx.bootResult.then(()=>true),new Promise(r=>setTimeout(()=>r(false),100))]);
 return {completed,nodes,inspections,saved,signins,serverSignins,preferences,location,playSnapshots,cacheClears};
}
test('service worker activation cannot leave startup pending forever',async()=>{
 const r=await run({ready:new Promise(()=>{})});assert.equal(r.completed,true);assert.match(r.nodes.get('status').textContent,/timed out/i);
});
test('saved Drive folder is not inspected automatically during startup',async()=>{
 const r=await run({record:{name:'Drive assets',handle:{queryPermission:async()=> 'granted'}}});
 assert.equal(r.completed,true);assert.equal(r.inspections,0);assert.equal(r.nodes.get('reconnect').hidden,false);assert.equal(r.nodes.get('choose').disabled,false);
});

test('removed Drive connections are cleared without inspecting files or signing in',async()=>{
 const r=await run({record:{kind:'drive',name:'Old Drive game',drive:{auth:'oauth',folderId:'folder',sessionToken:'old-token'}}});
 assert.equal(r.completed,true);assert.equal(r.inspections,0);assert.equal(r.signins.length,0);
 assert.deepEqual(r.saved,[null]);assert.equal(r.nodes.get('reconnect').hidden,true);
 assert.equal(r.nodes.get('choose').disabled,false);assert.equal(r.nodes.get('server-connect').disabled,false);
 assert.equal(r.nodes.has('drive-form'),false);assert.match(r.nodes.get('status').textContent,/stream from the server/);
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

const supportedInfo={build:'8b0b5899ed',bcFallback:true};
async function submitServer(r){r.nodes.get('server-password').value='fixture password';await r.nodes.get('server-form').handlers.submit({preventDefault(){}});}
function setLoading(r,fast,cache){for(const [id,value] of [['loading-fast',fast],['loading-cache',cache]]){const node=r.nodes.get(id);node.checked=value;node.handlers.change();}}
test('loading defaults are available before connecting and saved before multiplayer and navigation',async()=>{
 const r=await run({driveRoot:{name:'Server game'},inspectInfo:supportedInfo});
 assert.equal(r.nodes.get('loading-fast').checked,true);assert.equal(r.nodes.get('loading-cache').checked,false);
 assert.equal(r.nodes.get('loading-fast').disabled,false);
 await submitServer(r);setLoading(r,false,true);
 await r.nodes.get('play').handlers.click();
 assert.deepEqual(JSON.parse(JSON.stringify(r.playSnapshots[0].loading)),{fast:false,cache:true});
 assert.equal(r.saved.at(-1).id,r.saved[0].id);assert.match(r.location.href,/game\/new-session\//);
 assert.ok(!JSON.stringify([...r.preferences]).includes('fixture password'));
});
test('pre-connect preferences survive refresh and override older mount options on reconnect',async()=>{
 const initial=await run();setLoading(initial,false,true);
 const record={id:'active-server',kind:'server',name:'Server assets',...supportedInfo,drive:{auth:'server',folderId:'root'},loading:{fast:true,cache:false}};
 const r=await run({preferences:initial.preferences,record,driveRoot:{name:'Server game'},inspectInfo:supportedInfo});
 assert.equal(r.nodes.get('loading-fast').checked,false);assert.equal(r.nodes.get('loading-cache').checked,true);
 await submitServer(r);await r.nodes.get('play').handlers.click();
 assert.equal(r.saved[0].id,'new-session');assert.equal(r.saved.at(-1).id,r.saved[0].id);assert.deepEqual(JSON.parse(JSON.stringify(r.saved.at(-1).loading)),{fast:false,cache:true});
});
test('saved server loading settings hydrate without replacing its mount on launcher boot',async()=>{
 const r=await run({record:{id:'active-server',kind:'server',...supportedInfo,loading:{fast:false,cache:true}}});
 assert.equal(r.nodes.get('loading-fast').checked,false);assert.equal(r.nodes.get('loading-cache').checked,true);assert.equal(r.saved.length,0);
});
test('mount loading preferences are retained after switching to a local folder and refreshing',async()=>{
 const localRoot={name:'Local game',requestPermission:async()=> 'granted'};
 const r=await run({record:{id:'active-server',kind:'server',...supportedInfo,loading:{fast:false,cache:true}},localRoot,inspectInfo:supportedInfo});
 await r.nodes.get('choose').handlers.click();
 const reload=await run({preferences:r.preferences,record:r.saved.at(-1),driveRoot:{name:'Server game'},inspectInfo:supportedInfo});
 await submitServer(reload);
 assert.equal(reload.nodes.get('loading-fast').checked,false);assert.equal(reload.nodes.get('loading-cache').checked,true);
});
test('local and unsupported mounts force loading off without overwriting server preferences',async()=>{
 for(const kind of ['local','server']){
  const preferences=new Map([['gta-loading-preferences:/gta/',JSON.stringify({fast:true,cache:true})]]);
  const localRoot={name:'Local game',requestPermission:async()=> 'granted'};
  const r=await run({preferences,localRoot,driveRoot:{name:'Server game'},inspectInfo:kind==='local'?supportedInfo:{build:'unsupported'}});
  if(kind==='local')await r.nodes.get('choose').handlers.click();else await submitServer(r);
  assert.equal(r.nodes.get('loading-fast').disabled,true);assert.equal(r.nodes.get('loading-fast').checked,false);assert.equal(r.nodes.get('loading-cache').checked,false);
  await r.nodes.get('play').handlers.click();
  assert.deepEqual(JSON.parse(JSON.stringify(r.saved.at(-1).loading)),{fast:false,cache:false});
  assert.deepEqual(JSON.parse(preferences.get('gta-loading-preferences:/gta/')),{fast:true,cache:true});
 }
});
test('canceled multiplayer still persists the selected loading options without navigation',async()=>{
 const r=await run({driveRoot:{name:'Server game'},inspectInfo:supportedInfo,multiplayerReady:false});
 await submitServer(r);setLoading(r,true,true);await r.nodes.get('play').handlers.click();
 assert.equal(r.playSnapshots[0].loading.cache,true);assert.equal(r.location.href,undefined);
});
test('cache clearing is isolated from mount and preferences, and reports blocked failures',async()=>{
 for(const cacheError of [null,new Error('Close all game tabs before clearing the downloaded cache.')]){
  const r=await run({cacheError});setLoading(r,false,true);const before=JSON.stringify([...r.preferences]);
  await r.nodes.get('loading-clear').handlers.click();
  assert.equal(r.cacheClears.length,1);assert.equal(r.saved.length,0);assert.equal(JSON.stringify([...r.preferences]),before);
  assert.match(r.nodes.get('status').textContent,cacheError?/Close all game tabs/:/cache cleared.*saves.*untouched/i);
 }
});
