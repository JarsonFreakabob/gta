const http=require('node:http');
const fs=require('node:fs/promises');
const path=require('node:path');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.join(__dirname,'..');
let origin, actualWorker, patchRuntime;
const requests=[];
const manifest={version:'fixture-1',files:[['one.bin',1048576],['two.bin',1048576]]};
const server=http.createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,origin);
  if(url.pathname==='/gta/'){
   res.writeHead(200,{'Content-Type':'text/html'});return res.end('<!doctype html><title>Startup loading verification</title>');
  }
  if(url.pathname==='/gta/startup-loading.mjs'){
   res.writeHead(200,{'Content-Type':'text/javascript'});return res.end(await fs.readFile(path.join(root,'startup-loading.mjs')));
  }
  if(url.pathname==='/userdata_persistence.js'){
   res.writeHead(200,{'Content-Type':'text/javascript'});return res.end('self.GTAUserdataPersistence={};');
  }
  if(url.pathname==='/worker.js'&&actualWorker){
   const options={fast:url.searchParams.get('fast')==='1',cache:url.searchParams.get('cache')==='1',namespace:'actual-worker-fixture',databaseName:'actual-worker-cache',expiresAt:Date.now()+60000};
   const source=patchRuntime(actualWorker,'b/8b0b5899ed/io_worker.js',options);
   const harness=`self.onmessage=async({data:m})=>{if(!m.test)return;try{await init({base:${JSON.stringify(origin+'/data/')},noStore:true,bootset:m.bootset||'',ioParallel:4});const out=[];for(const block of m.blocks||[])out.push(Array.from((await getMemBlock(0,block)).subarray(0,4)));await new Promise(r=>setTimeout(r,200));self.postMessage({test:true,out});}catch(e){self.postMessage({test:true,error:e.message});}};`;
   res.writeHead(200,{'Content-Type':'text/javascript'});return res.end(source+'\n'+harness);
  }
  if(url.pathname==='/data/manifest.json'){
   res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify(manifest));
  }
  if(url.pathname==='/data/bootset_low.json'){
   res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify([['one.bin',[[0,262143],[0,262143],[262144,524287]]],['two.bin',[[0,262143]]]]));
  }
  if(['/data/one.bin','/data/two.bin'].includes(url.pathname)){
   const match=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range||'');assert.ok(match);
   const start=+match[1],end=+match[2];assert.ok(end-start<262144);
   requests.push({file:url.pathname,start,end});
   const bytes=Buffer.alloc(end-start+1,1+Math.floor(start/262144));
   res.writeHead(206,{'Content-Range':`bytes ${start}-${end}/1048576`,'Content-Length':bytes.length});return res.end(bytes);
  }
  res.writeHead(404);res.end();
 }catch(error){res.writeHead(500);res.end(error.message)}
});
(async()=>{
 if(process.env.GTA_IO_WORKER){actualWorker=await fs.readFile(process.env.GTA_IO_WORKER,'utf8');({patchRuntime}=await import(pathToFileURL(path.join(root,'runtime-patches.mjs'))));}
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage();await page.goto(origin+'/gta/');
  const setup=()=>page.evaluate(async()=>{
   globalThis.lib=await import('/gta/startup-loading.mjs');
   globalThis.make=(extra={},environment={})=>lib.createStartupLoader({cache:true,fast:false,namespace:'fixture',databaseName:'helper-cache',expiresAt:Date.now()+60000,manifest:{version:'v1',files:[['one',4],['two',4],['three',4]]},...extra},{files:[{path:'one',size:4},{path:'two',size:4},{path:'three',size:4}],pathIndex:new Map([['one',0],['two',1],['three',2]]),...environment});
  });
  await setup();
  await page.evaluate(async()=>{await lib.clearStartupCache('helper-cache');await make().readBlock('one',0,4,async()=>new Uint8Array([1,2,3,4]));});
  await page.reload();await setup();
  const cached=await page.evaluate(async()=>Array.from(await make().readBlock('one',0,4,()=>{throw Error('Unexpected network after reload')})));
  assert.deepEqual(cached,[1,2,3,4]);
  const isolated=await page.evaluate(async()=>{
   let calls=0;const network=async()=>{calls++;return new Uint8Array([5,6,7,8])};
   await make({cache:false}).readBlock('one',0,4,network);
   await make({manifest:{version:'v2',files:[['one',4]]}}).readBlock('one',0,4,network);
   let expired=false;try{await make({expiresAt:0}).readBlock('one',0,4,()=>{throw Error('Expired network session')})}catch{expired=true}
   await lib.clearStartupCache('helper-cache');await make().readBlock('one',0,4,network);
   return {calls,expired};
  });
  assert.deepEqual(isolated,{calls:3,expired:true});
  const quota=await page.evaluate(async()=>{
   const reader=make({databaseName:'quota-cache'},{indexedDB:{open(){throw new DOMException('Full','QuotaExceededError')}}});
   return Array.from(await reader.readBlock('one',0,4,async()=>new Uint8Array([9,8,7,6])));
  });assert.deepEqual(quota,[9,8,7,6]);
  const bounded=await page.evaluate(async()=>{
   let count=0,active=0,peak=0;
   const reader=make({fast:true,cache:false},{files:[{path:'large',size:67108864}],pathIndex:new Map([['large',0]]),fetchBootset:async()=>[['large',[[0,67108863],[0,67108863]]]],readBlock:async()=>{count++;active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,1));active--;}});
   await reader.prefetch('bootset_low.json');return {count,peak};
  });assert.deepEqual(bounded,{count:128,peak:2});
  const lru=await page.evaluate(async()=>{
   await lib.clearStartupCache('lru-cache');let calls=0;
   const reader=make({databaseName:'lru-cache'},{cacheLimitBytes:8});
   const get=name=>reader.readBlock(name,0,4,async()=>{calls++;return new Uint8Array([1,2,3,4])});
   await get('one');await get('two');await get('one');await get('three');await get('one');const before=calls;await get('two');return {before,calls};
  });assert.deepEqual(lru,{before:3,calls:4});
  const clearRace=await page.evaluate(async()=>{
   await lib.clearStartupCache('race-cache');
   let release,started;const gate=new Promise(r=>release=r),entered=new Promise(r=>started=r);
   const reader=make({databaseName:'race-cache'});let calls=0;
   const pending=reader.readBlock('one',0,4,async()=>{calls++;started();await gate;return new Uint8Array([1,2,3,4])});
   await entered;await lib.clearStartupCache('race-cache');release();await pending;
   await reader.readBlock('one',0,4,async()=>{calls++;return new Uint8Array([1,2,3,4])});return calls;
  });assert.equal(clearRace,2);
  const short=await page.evaluate(async()=>{
   const reader=make({databaseName:'short-cache'});let calls=0;
   const network=async()=>{calls++;return new Uint8Array([1,2])};
   await reader.readBlock('one',0,4,network);await reader.readBlock('one',0,4,network);return calls;
  });assert.equal(short,2);
  const saves=await page.evaluate(async()=>{
   const request=indexedDB.open('gta5-userdata-fixture',1);request.onupgradeneeded=()=>request.result.createObjectStore('files');
   const db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
   await new Promise((resolve,reject)=>{const tx=db.transaction('files','readwrite');tx.objectStore('files').put('fixture-save','save');tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});
   await lib.clearStartupCache('helper-cache');
   const saved=await new Promise((resolve,reject)=>{const q=db.transaction('files').objectStore('files').get('save');q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error)});db.close();return saved;
  });assert.equal(saves,'fixture-save');
  console.log(JSON.stringify({cacheSurvivesReload:true,manifestIsolation:true,disabledCacheBypass:true,expiry:true,clear:true,clearDuringDownload:true,shortBytesNotCached:true,savesPreserved:true,quotaFallback:true,lruCap:true,prefetch:bounded}));
  if(actualWorker){
   const run=(fast,cache,blocks,bootset='')=>page.evaluate(({fast,cache,blocks,bootset})=>new Promise((resolve,reject)=>{
    const worker=new Worker('/worker.js?fast='+Number(fast)+'&cache='+Number(cache));const timer=setTimeout(()=>{worker.terminate();reject(Error('Worker fixture timed out'))},15000);
    worker.onerror=e=>{clearTimeout(timer);worker.terminate();reject(Error(e.message))};
    worker.onmessage=e=>{if(e.data.test){clearTimeout(timer);worker.terminate();e.data.error?reject(Error(e.data.error)):resolve(e.data.out)}};
    worker.postMessage({test:true,blocks,bootset});
   }),{fast,cache,blocks,bootset});
   await page.evaluate(()=>lib.clearStartupCache('actual-worker-cache'));
   requests.length=0;assert.deepEqual(await run(false,true,[0]),[[1,1,1,1]]);assert.equal(requests.length,1);
   assert.deepEqual(await run(false,true,[0]),[[1,1,1,1]]);assert.equal(requests.length,1);
   await run(false,false,[0]);assert.equal(requests.length,2);
   requests.length=0;await run(true,false,[],'bootset_low.json');assert.equal(requests.length,3);
   requests.length=0;await run(false,false,[],'bootset_low.json');assert.equal(requests.length,0);
   console.log(JSON.stringify({actualWorker:true,networkAvoidedAfterReload:true,prefetchActuallyFetched:true,prefetchDisabled:true}));
  }
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);server.close();process.exitCode=1});
