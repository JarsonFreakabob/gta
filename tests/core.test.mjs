import test from 'node:test';
import assert from 'node:assert/strict';
import { pathParts, rewriteSource, fileResponse, batchResponse, mimeType } from '../core.mjs';
test('newer Story and branding media use browser media content types',()=>{
  assert.equal(mimeType('intro.mp4'),'video/mp4');
  assert.equal(mimeType('voice.m4a'),'audio/mp4');
});

test('rejects traversal and encoded separators, preserving legitimate filenames', () => {
  assert.deepEqual(pathParts('data/a%20b.bin'), ['data', 'a b.bin']);
  for (const path of ['../secret', '%2e%2e/secret', 'data/%2fsecret', 'data/%5csecret', '/etc', 'data//x']) {
    assert.throws(() => pathParts(path));
  }
});
test('rewrites engine, nested workers, CSS and data URLs within repository scope', () => {
  const input = `const BASE='/b/build'; new Worker(BASE+'/loader.js'); base=self.location.origin + '/data/'; fetch('/log'); url('/b/font.woff'); href="/__support/";`;
  const result = rewriteSource(input, '/repo/game/session/');
  assert.match(result, /BASE='\/repo\/game\/session\/b\/build'/);
  assert.match(result, /origin \+ '\/repo\/game\/session\/data\//);
  assert.match(result, /url\('\/repo\/game\/session\/b\/font.woff'\)/);
  assert.match(result, /href="\/repo\/game\/session\/__support\//);
  assert.match(result, /BASE\+'\/loader.js'/);
});
test('disables hosted chunk transport while preserving local loader source', () => {
  const source = `<script src="/chunk-index.js"></script><script src="/chunk-fetch.js"></script>\nimportScripts('/chunk-index.js', '/chunk-fetch.js');\nimportScripts(B + '/game.js');`;
  const result = rewriteSource(source, '/game/id/');
  assert.doesNotMatch(result, /chunk-fetch|chunk-index/);
  assert.match(result, /importScripts\(B/);
});
test('preserves the local transport when upstream cleans up its old service worker', () => {
  const source = `async function dropOldCache() { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); }\nawait dropOldCache();\nnew Worker(BASE + '/loader.js');`;
  const result = rewriteSource(source, '/repo/game/id/');
  assert.doesNotMatch(result, /await dropOldCache\(\)/);
  assert.match(result, /new Worker/);
});
test('scopes newer root assets without corrupting engine suffixes or save filesystem paths',()=>{
  const source=`<script src="/launch_url.js?v=1"></script> url(/branding/logo.png) const x='/_movie/one'; B+'/game.js'; const path='/userdata/Documents/save'; http('/userdata/'+p); noStore: !!(q.get('nocache') || q.get('nosw')),`;
  const result=rewriteSource(source,'/repo/game/id/',['launch_url.js','branding','_movie']);
  assert.match(result,/src="\/repo\/game\/id\/launch_url.js/);
  assert.match(result,/url\(\/repo\/game\/id\/branding\/logo.png\)/);
  assert.match(result,/'\/repo\/game\/id\/_movie\/one'/);
  assert.match(result,/B\+'\/game.js'/);
  assert.match(result,/path='\/userdata\/Documents\/save'/);
  assert.match(result,/http\('\/repo\/game\/id\/userdata\//);
  assert.match(result,/noStore: true/);
});
test('range, suffix, open-ended, HEAD, invalid and empty file responses', async () => {
  const blob = new Blob(['0123456789']);
  for (const [range, expected] of [['bytes=2-5', '2345'], ['bytes=-3', '789'], ['bytes=8-', '89'], ['bytes=7-99', '789']]) {
    const res = fileResponse(blob, new Request('https://test/a', {headers:{Range:range}}), 'application/octet-stream');
    assert.equal(res.status, 206);
    assert.equal(await res.text(), expected);
    assert.equal(res.headers.get('Cross-Origin-Embedder-Policy'), 'require-corp');
  }
  for (const range of ['bytes=20-', 'bytes=-0', 'bytes=5-2', 'bytes=1-2,4-5', 'bytes=-', 'bytes=9007199254740992-']) {
    assert.equal(fileResponse(blob, new Request('https://test/a', {headers:{Range:range}})).status, 416);
  }
  const head = fileResponse(blob, new Request('https://test/a', {method:'HEAD'}));
  assert.equal(head.headers.get('Content-Length'), '10');
  assert.equal(await head.text(), '');
  assert.equal(await fileResponse(new Blob([]), new Request('https://test/a')).text(), '');
});
test('batch serves ordered inclusive slices, clipped at EOF without loading entire files', async () => {
  const res = await batchResponse([['one', 1, 3], ['two', 2, 99]], async name => new Blob([name === 'one' ? 'abcdef' : '01234']));
  assert.equal(await res.text(), 'bcd234');
  assert.equal(res.headers.get('X-Run-Lengths'), '3,3');
  assert.equal(res.headers.has('Content-Encoding'), false);
});
test('batch rejects invalid types, traversal and oversized output', async () => {
  for (const runs of [[['../x',0,1]], [['x',-1,2]], [['x',2,1]], [['x','0',1]], {}, Array(1001).fill(['x',0,1])]) {
    await assert.rejects(() => batchResponse(runs, async () => new Blob(['abc'])));
  }
  await assert.rejects(() => batchResponse([['x',0,70*1024*1024]], async () => new Blob([new Uint8Array(70*1024*1024)])));
});

test('batch reads lazy Drive slices in order and validates the size before downloading',async()=>{
 let reads=0;
 const file={size:10,slice(start,end){const piece=new Blob(['0123456789']).slice(start,end);return {size:piece.size,blob:async()=>{reads++;return piece}}}};
 const response=await batchResponse([['one',1,3],['one',8,99]],async()=>file);
 assert.equal(await response.text(),'12389');
 assert.equal(response.headers.get('X-Run-Lengths'),'3,2');
 assert.equal(reads,2);
 reads=0;
 const large={size:70*1024*1024,slice(){return {size:70*1024*1024,blob:async()=>{reads++;return new Blob()}}}};
 await assert.rejects(()=>batchResponse([['large',0,large.size-1]],async()=>large),/64 MiB/);
 assert.equal(reads,0);
});
