import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalReader} from '../local-reader.mjs';
import {batchResponse} from '../core.mjs';
test('reuses handles without caching file contents and limits concurrent reads', async()=>{
 let directories=0, handles=0, active=0, peak=0, reads=0;
 const root={async getDirectoryHandle(){directories++;return this},async getFileHandle(){handles++;return {async getFile(){reads++;active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,2));active--;return new Blob(['abc'])}}}};
 const read=createLocalReader(root,{concurrency:2,maxHandles:8});
 await Promise.all(Array.from({length:20},()=>read('data/a.bin')));
 assert.equal(directories,1);assert.equal(handles,1);assert.equal(reads,20);assert.ok(peak<=2);
 await assert.rejects(()=>read('../secret'));
});
test('failed handles retry and bounded cache evicts old entries',async()=>{
 let calls=0;
 const root={async getFileHandle(name){calls++;if(name==='bad'&&calls===1)throw Error('missing');return {getFile:async()=>new Blob([name])}}};
 const read=createLocalReader(root,{maxHandles:2});
 await assert.rejects(()=>read('bad'));await read('bad');await read('a');await read('b');await read('bad');assert.equal(calls,5);
});
test('batch opens each archive once and preserves ordered ranges',async()=>{
 let calls=0;const res=await batchResponse([['a',0,1],['a',3,4]],async()=>{calls++;return new Blob(['abcdef'])});
 assert.equal(await res.text(),'abde');assert.equal(calls,1);
});
