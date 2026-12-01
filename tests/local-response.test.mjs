import test from 'node:test';
import assert from 'node:assert/strict';
import {localAssetResponse} from '../local-response.mjs';
test('reopens a file once after a rejected range and serves a fresh snapshot',async()=>{
 let calls=0;
 const response=await localAssetResponse(new Blob([]),new Request('https://test/a',{headers:{Range:'bytes=2-4'}}),'application/octet-stream',async()=>{calls++;return new Blob(['abcdef'])});
 assert.equal(calls,1);assert.equal(response.status,206);assert.equal(await response.text(),'cde');
});
test('persistent invalid ranges stay 416 and successful reads do not reopen',async()=>{
 let calls=0;const reopen=async()=>{calls++;return new Blob(['abc'])};
 const bad=await localAssetResponse(new Blob(['abc']),new Request('https://test/a',{headers:{Range:'bytes=8-9'}}),'application/octet-stream',reopen);
 assert.equal(calls,1);assert.equal(bad.status,416);assert.equal(bad.headers.get('Content-Range'),'bytes */3');
 await localAssetResponse(new Blob(['abc']),new Request('https://test/a'),'application/octet-stream',reopen);assert.equal(calls,1);
});
