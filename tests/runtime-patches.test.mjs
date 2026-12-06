import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {patchRuntime} from '../runtime-patches.mjs';
const original=readFileSync(new URL('fixtures/read-without-store.js.txt',import.meta.url),'utf8');
test('local reader refreshes shared memory after an asynchronous block fetch',async()=>{
 const mem=new WebAssembly.Memory({initial:1,maximum:3,shared:true});
 const ctx=vm.createContext({MBS:262144,mem,HEAPU8:new Uint8Array(mem.buffer),getMemBlock:async()=>{mem.grow(1);return new Uint8Array([1,2,3,4])}});
 vm.runInContext('function views(){HEAPU8=new Uint8Array(mem.buffer)}',ctx);
 vm.runInContext(patchRuntime(original,'b/8b0b5899ed/io_worker.js'),ctx);
 assert.equal(await ctx.readWithoutStore(0,0,4,65536),4);
 assert.deepEqual([...new Uint8Array(mem.buffer,65536,4)],[1,2,3,4]);
});
test('patch is scoped, idempotent and preserves unrelated source',()=>{
 assert.equal(patchRuntime(original,'data/example.js'),original);
 const patched=patchRuntime(original,'b/8b0b5899ed/io_worker.js');
 assert.equal(patchRuntime(patched,'b/8b0b5899ed/io_worker.js'),patched);
});
test('startup loading refuses unknown worker anchors when enabled',()=>{
 assert.throws(()=>patchRuntime(original,'b/8b0b5899ed/io_worker.js',{fast:true}),/startup.*anchor/i);
 assert.equal(patchRuntime(original,'other/io_worker.js',{fast:true}),original);
});
test('actual external worker retains valid syntax and an idempotent startup patch',{skip:!process.env.GTA_IO_WORKER},()=>{
 const external=readFileSync(process.env.GTA_IO_WORKER,'utf8');
 const options={fast:true,cache:true,namespace:'fixture|8b0b5899ed',expiresAt:Date.now()+60000,databaseName:'fixture-cache'};
 const patched=patchRuntime(external,'b/8b0b5899ed/io_worker.js',options);
 new vm.Script(patched);
 assert.equal(patchRuntime(patched,'b/8b0b5899ed/io_worker.js',options),patched);
 const context=vm.createContext({importScripts(){},self:{postMessage(){}},BroadcastChannel:class{},performance,Map,Set,setTimeout,clearTimeout,setInterval(){}});
 vm.runInContext(patched,context);
 assert.equal(vm.runInContext('typeof createStartupLoader',context),'function');
});
test('game crash stops the progress timer and displays the first error safely',()=>{
 let listener,cleared=false;const label={textContent:''},pct={textContent:''};
 const source="const clientLog=q.get('clientlog')==='1';\nconst progressTimer = setInterval(() => {}, 200);";
 const ctx=vm.createContext({q:new URLSearchParams(),label,pct,fatalLoadingError:false,setInterval:()=>42,clearInterval:id=>{cleared=id===42},BroadcastChannel:class {addEventListener(_,f){listener=f}},loadingIntro:{stop(){}},loadingMusic:{stop(){}}});
 vm.runInContext(patchRuntime(source,'game.html'),ctx);
 listener({data:{text:'RuntimeError: null function\nstack'}});
 assert.equal(cleared,true);assert.equal(ctx.fatalLoadingError,true);assert.equal(pct.textContent,'Stopped');assert.match(label.textContent,/null function/);
 listener({data:{text:'later error'}});assert.doesNotMatch(label.textContent,/later error/);
 assert.equal(vm.runInContext('clientLog',ctx),true);
});
