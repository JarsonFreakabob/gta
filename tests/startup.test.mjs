import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
async function run({ready=Promise.resolve(),record=null,gpuHang=false,storageHang=false,registerHang=false}={}) {
 const nodes=new Map(); const node=id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',value:'auto',hidden:true,disabled:true,classList:{toggle(){}},addEventListener(){},append(){}});return nodes.get(id)};
 let inspections=0;
 const ctx=vm.createContext({URL,URLSearchParams,Promise,Error,Set,Uint8Array,WebAssembly,SharedArrayBuffer,OffscreenCanvas:class{},isSecureContext:true,crossOriginIsolated:true,
 document:{getElementById:node,createElement:()=>node('li'),querySelector:()=>node('details')},window:{showDirectoryPicker(){}},
 navigator:{serviceWorker:{register:()=>registerHang?new Promise(()=>{}):Promise.resolve({}),ready,controller:{}},gpu:{requestAdapter:()=>gpuHang?new Promise(()=>{}):Promise.resolve({features:new Set(['texture-compression-bc'])})}},
 sessionStorage:{removeItem(){},getItem(){return null},setItem(){}},location:{reload(){}},setTimeout:(fn,ms)=>setTimeout(fn,Math.min(ms,10)),clearTimeout,
 readMount:()=>storageHang?new Promise(()=>{}):Promise.resolve(record),saveMount:async()=>{},inspectRoot:()=>{inspections++;return new Promise(()=>{})},findRoot:async h=>h,texturePolicy:()=>({allowed:true,fallback:false})});
 let source=readFileSync(new URL('../app.mjs',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'').replaceAll('import.meta.url',"'https://example.com/gta/app.mjs'").replace('boot().catch(', 'globalThis.bootResult=boot().catch(');
 vm.runInContext(source,ctx);
 const completed=await Promise.race([ctx.bootResult.then(()=>true),new Promise(r=>setTimeout(()=>r(false),100))]);
 return {completed,nodes,inspections};
}
test('service worker activation cannot leave startup pending forever',async()=>{
 const r=await run({ready:new Promise(()=>{})});assert.equal(r.completed,true);assert.match(r.nodes.get('status').textContent,/timed out/i);
});
test('saved Drive folder is not inspected automatically during startup',async()=>{
 const r=await run({record:{name:'Drive assets',handle:{queryPermission:async()=> 'granted'}}});
 assert.equal(r.completed,true);assert.equal(r.inspections,0);assert.equal(r.nodes.get('reconnect').hidden,false);assert.equal(r.nodes.get('choose').disabled,false);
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
