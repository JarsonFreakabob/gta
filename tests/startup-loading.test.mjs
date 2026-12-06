import test from 'node:test';
import assert from 'node:assert/strict';
import {createStartupLoader, startupCacheDatabaseName} from '../startup-loading.mjs';

function fixture(options={}, environment={}) {
 const files=[{path:'a.bin',size:100*1048576},{path:'small.bin',size:262145}];
 const calls=[];
 return {calls,loader:createStartupLoader(options,{files,pathIndex:new Map(files.map((f,i)=>[f.path,i])),fetchBootset:async()=>[['a.bin',[[0,100*1048576]]]],readBlock:async(id,block)=>calls.push([id,block]),...environment})};
}
test('disabled settings do not read the bootset or touch IndexedDB',async()=>{
 let opens=0,bootsets=0;
 const {loader,calls}=fixture({}, {indexedDB:{open(){opens++}},fetchBootset:async()=>{bootsets++;return []}});
 await loader.prefetch('bootset.json');
 assert.deepEqual([...await loader.readBlock('a.bin',0,3,async()=>new Uint8Array([4,5,6]))],[4,5,6]);
 assert.equal(opens,0);assert.equal(bootsets,0);assert.equal(calls.length,0);
});
test('prefetch spends at most 32 MiB in distinct 256 KiB blocks in boot order',async()=>{
 const {loader,calls}=fixture({fast:true},{fetchBootset:async()=>[['a.bin',[[0,524287],[0,100*1048576]]]]});
 await loader.prefetch('bootset.json');
 assert.equal(calls.length,128);assert.equal(new Set(calls.map(String)).size,128);
 assert.deepEqual(calls.slice(0,3),[[0,0],[0,1],[0,2]]);assert.deepEqual(calls.at(-1),[0,127]);
});
test('prefetch clamps file ranges and ignores malformed entries and unknown paths',async()=>{
 const {loader,calls}=fixture({fast:true},{fetchBootset:async()=>[null,['missing',[[0,1]]],['small.bin',[[0,99999999],[-1,4],[9,2],[NaN,8]]],['a.bin','bad']]});
 await loader.prefetch('bootset.json');
 assert.deepEqual(calls,[[1,0],[1,1]]);
});
test('prefetch has two lanes and failure does not prevent later blocks',async()=>{
 let active=0,max=0;
 const {loader}=fixture({fast:true},{fetchBootset:async()=>[['a.bin',[[0,1048575]]]],readBlock:async(_,block)=>{max=Math.max(max,++active);await new Promise(r=>setTimeout(r,2));active--;if(block===0)throw Error('offline')}});
 await loader.prefetch('bootset.json');assert.equal(max,2);assert.equal(active,0);
});
test('missing or malformed bootsets remain optional',async()=>{
 for(const fetchBootset of [async()=>{throw Error('404')},async()=>({bad:true})]){
  const {loader,calls}=fixture({fast:true},{fetchBootset});await loader.prefetch('missing');assert.equal(calls.length,0);
 }
});
test('unavailable disk cache and hash failures preserve demand errors and short bytes',async()=>{
 const {loader}=fixture({cache:true,namespace:'server|build',manifest:{files:[]}},{indexedDB:{open(){throw Error('denied')}},crypto:{subtle:{digest(){throw Error('unsupported')}}}});
 assert.deepEqual([...await loader.readBlock('a',0,4,async()=>new Uint8Array([1,2]))],[1,2]);
 await assert.rejects(loader.readBlock('a',1,4,async()=>{throw Error('network failure')}),/network failure/);
});
test('database names isolate deployment paths from each other and from saves',()=>{
 assert.notEqual(startupCacheDatabaseName('/one/'),startupCacheDatabaseName('/two/'));
 assert.match(startupCacheDatabaseName('/one/'),/^gta-startup-chunks:/);
});
test('an expired connection skips both persistent reads and prefetch',async()=>{
 let opens=0;
 const {loader,calls}=fixture({fast:true,cache:true,expiresAt:0,namespace:'server',manifest:{files:[]},databaseName:'fixture'}, {indexedDB:{open(){opens++;throw Error('unexpected')} }});
 await loader.prefetch('bootset.json');
 await assert.rejects(loader.readBlock('a.bin',0,2,async()=>{throw Error('session expired')}),/session expired/);
 assert.equal(opens,0);assert.equal(calls.length,0);
});
test('blocked IndexedDB access cannot fail worker initialization, including when caching is disabled',async()=>{
 for(const cache of [false,true]){
  const environment={get indexedDB(){throw Error('SecurityError')}};
  const loader=createStartupLoader({cache,databaseName:'blocked',namespace:'server',manifest:{files:[]}},environment);
  assert.deepEqual([...await loader.readBlock('a',0,2,async()=>new Uint8Array([8,9]))],[8,9]);
 }
});
test('a hung IndexedDB open falls back once and keeps later reads on the network',async()=>{
 let opens=0,network=0;
 const loader=createStartupLoader({cache:true,databaseName:'hung',namespace:'server',manifest:{files:[]}}, {indexedDB:{open(){opens++;return {}}},ioTimeoutMs:5});
 const read=()=>loader.readBlock('a',0,2,async()=>{network++;return new Uint8Array([8,9])});
 assert.deepEqual([...await read()],[8,9]);assert.deepEqual([...await read()],[8,9]);
 assert.equal(opens,1);assert.equal(network,2);
});
