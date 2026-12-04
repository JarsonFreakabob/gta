import test from 'node:test';
import assert from 'node:assert/strict';
const module=await import('../range-reader.mjs').catch(error=>{if(error.code!=='ERR_MODULE_NOT_FOUND')throw error;return {}});
const make=(...args)=>{assert.equal(typeof module.createRangeReader,'function');return module.createRangeReader(...args)};
test('merges nearby reads and deduplicates pending and cached ranges',async()=>{
 const calls=[];let release;
 const gate=new Promise(resolve=>release=resolve);
 const read=make(async(key,start,end)=>{calls.push([key,start,end]);await gate;return Uint8Array.from({length:end-start},(_,i)=>start+i)});
 const a=read('file',2,5),b=read('file',6,9);
 await new Promise(resolve=>setImmediate(resolve));
 const c=read('file',3,4);release();
 assert.deepEqual((await Promise.all([a,b,c])).map(x=>[...x]),[[2,3,4],[6,7,8],[3]]);
 assert.deepEqual(calls,[['file',2,9]]);
 const cached=await read('file',2,4);cached[0]=99;
 assert.deepEqual([...(await read('file',2,4))],[2,3]);
 assert.equal(calls.length,1);
});
test('bounds concurrency and does not merge distant ranges or different files',async()=>{
 let active=0,peak=0;const calls=[];
 const read=make(async(key,start,end)=>{active++;peak=Math.max(peak,active);calls.push([key,start,end]);await new Promise(r=>setImmediate(r));active--;return new Uint8Array(end-start)}, {concurrency:2,maxGap:1,maxRange:8});
 await Promise.all([read('a',0,4),read('a',20,24),read('b',0,4),read('c',0,4)]);
 assert.equal(peak,2);assert.equal(calls.length,4);
});
test('multiple merged groups preserve their own offsets and output ordering',async()=>{
 const read=make(async(key,start,end)=>Uint8Array.from({length:end-start},(_,i)=>start+i),{maxGap:1,maxRange:8});
 const result=await Promise.all([read('a',0,2),read('a',3,5),read('a',20,22),read('a',23,25)]);
 assert.deepEqual(result.map(x=>[...x]),[[0,1],[3,4],[20,21],[23,24]]);
});
test('evicts by byte and entry budgets and isolates files and new mounts',async()=>{
 let calls=0;const fetch=async(key,start,end)=>{calls++;return new Uint8Array(end-start).fill(key==='a'?1:2)};
 const read=make(fetch,{maxBytes:8,maxEntries:2,maxGap:0,maxRange:8});
 await read('a',0,4);await read('b',0,4);await read('a',0,4);await read('a',4,8);
 await read('b',0,4);assert.equal(calls,4);
 await read('a',8,9);await read('a',9,10);await read('b',0,4);assert.equal(calls,7);
 const fresh=make(fetch);assert.deepEqual([...(await fresh('a',0,4))],[1,1,1,1]);assert.equal(calls,8);
});
test('failed reads reject all waiters, are not cached, and release download slots',async()=>{
 let fail=true,calls=0;
 const read=make(async(key,start,end)=>{calls++;if(fail)throw new Error('blocked');return new Uint8Array(end-start)}, {concurrency:1});
 const results=await Promise.allSettled([read('a',0,2),read('a',1,3)]);
 assert.ok(results.every(x=>x.status==='rejected'));assert.equal(calls,1);
 fail=false;assert.equal((await read('a',0,2)).length,2);assert.equal(calls,2);
});
