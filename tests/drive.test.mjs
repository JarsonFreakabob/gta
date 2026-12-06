import test from 'node:test';
import assert from 'node:assert/strict';
import {findRoot, inspectRoot, fileAt} from '../folder.mjs';
import {batchResponse} from '../core.mjs';

const drive = await import('../drive.mjs').catch(error => {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  return {};
});

const folderMime = 'application/vnd.google-apps.folder';
function fixture(files = {'data/archive.bin':'0123456789'}, options = {}) {
  const nodes = new Map([['root', {id:'root',name:'Shared game',mimeType:folderMime,resourceKey:'root-key',children:[]}]]);
  let serial = 0;
  for (const [path, content] of Object.entries(files)) {
    let parent = nodes.get('root'), parts = path.split('/');
    for (const name of parts.slice(0,-1)) {
      let child = parent.children.map(id => nodes.get(id)).find(node => node.name === name);
      if (!child) {
        child = {id:'node'+(++serial),name,mimeType:folderMime,resourceKey:'key'+serial,children:[]};
        nodes.set(child.id,child); parent.children.push(child.id);
      }
      parent = child;
    }
    const bytes = content instanceof Uint8Array ? content : new TextEncoder().encode(content);
    const child = {id:'node'+(++serial),name:parts.at(-1),mimeType:'application/octet-stream',size:String(bytes.length),capabilities:{canDownload:true},resourceKey:'key'+serial,bytes};
    nodes.set(child.id,child); parent.children.push(child.id);
  }
  const requests = [];
  const jsonNode = node => Object.fromEntries(Object.entries(node).filter(([key]) => !['bytes','children'].includes(key)));
  const fetchImpl = async (input, init) => {
    const url = new URL(input), headers = new Headers(init.headers);
    assert.equal(url.origin, 'https://www.googleapis.com');
    assert.equal(url.searchParams.get('key'), 'test-api-key');
    assert.equal(init.mode, 'cors'); assert.equal(init.credentials, 'omit'); assert.equal(init.cache, 'no-store'); assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    requests.push({url,headers});
    if (options.respond) {
      const response = await options.respond(url, init, nodes);
      if (response) return response;
    }
    if (url.pathname === '/drive/v3/files') {
      const parentId = /^'([\w-]+)' in parents and trashed = false$/.exec(url.searchParams.get('q'))?.[1];
      assert.ok(parentId, 'list only the selected parent');
      const parent = nodes.get(parentId);
      assert.ok(headers.get('X-Goog-Drive-Resource-Keys')?.includes(parentId+'/'+parent.resourceKey));
      const offset = Number(url.searchParams.get('pageToken') || 0), pageSize = options.pageSize || 1000;
      const page = parent.children.slice(offset, offset+pageSize).map(id => jsonNode(nodes.get(id)));
      return Response.json({files:page, ...(offset+pageSize < parent.children.length ? {nextPageToken:String(offset+pageSize)} : {}),incompleteSearch:false});
    }
    const id = url.pathname.split('/').at(-1), node = nodes.get(id);
    if (!node) return Response.json({error:{message:'missing'}},{status:404});
    if (url.searchParams.get('alt') !== 'media') return Response.json(jsonNode(node));
    assert.ok(headers.get('X-Goog-Drive-Resource-Keys')?.includes(id+'/'+node.resourceKey));
    const range = /^bytes=(\d+)-(\d+)$/.exec(headers.get('Range'));
    assert.ok(range, 'remote content always uses explicit bounded byte ranges');
    const start = Number(range[1]), end = Number(range[2]);
    assert.ok(end-start+1 <= 4*1024*1024, 'remote requests stay bounded');
    return new Response(node.bytes.slice(start,end+1), {status:206,headers:{'Content-Range':`bytes ${start}-${end}/${node.size}`,'Content-Length':String(end-start+1)}});
  };
  return {nodes,requests,fetchImpl,config:{folderId:'root',resourceKey:'root-key',apiKey:'test-api-key'}};
}
async function mount(source) {
  assert.equal(typeof drive.createDriveDirectory, 'function', 'Drive directory adapter must exist');
  return drive.createDriveDirectory(source.config, {fetchImpl:source.fetchImpl});
}
test('OAuth Drive requests use only the fixed server and keep the scoped bearer out of URLs',async()=>{
 const source=fixture();let requests=0;
 const config={folderId:'root',auth:'oauth',sessionToken:'s'.repeat(43),expiresAt:Date.now()+3600000};
 const root=await drive.createDriveDirectory(config,{fetchImpl:async(input,init)=>{
  requests++;const url=new URL(input);
  assert.equal(url.origin,'https://1660-super-pc.taila0c968.ts.net');
  assert.equal(url.searchParams.has('key'),false);assert.ok(!url.href.includes(config.sessionToken));
  assert.equal(new Headers(init.headers).get('Authorization'),'Bearer '+config.sessionToken);
  url.hostname='www.googleapis.com';url.searchParams.set('key','test-api-key');
  return source.fetchImpl(url,init);
 }});
 const file=await fileAt(root,'data/archive.bin');assert.equal(await file.slice(2,5).text(),'234');
 const nested=await root.getDirectoryHandle('data');assert.equal(nested.config.auth,'oauth');assert.equal(nested.config.apiKey,undefined);
 const count=requests;
 await assert.rejects(()=>drive.createDriveDirectory({...config,expiresAt:Date.now()-1},{fetchImpl:()=>requests++}),error=>error.status===401);
 assert.equal(requests,count);
});
function gameAssets() {
  return {
    'GrandV-assets/mirror/playgta5.com/index.html':"const BASE='/b/build1';",
    'GrandV-assets/mirror/playgta5.com/b/build1/loader.js':'// loader',
    'GrandV-assets/mirror/playgta5.com/b/build1/io_worker.js':'// worker',
    'GrandV-assets/mirror/playgta5.com/b/build1/wgpu_worker.js':'// gpu',
    'GrandV-assets/mirror/playgta5.com/b/build1/game.js':'// game',
    'GrandV-assets/mirror/playgta5.com/b/build1/game.wasm':new Uint8Array([0,97,115,109,1,0,0,0]),
    'GrandV-assets/mirror/playgta5.com/data/manifest.json':JSON.stringify({files:[['x64/levels/gta5/script/script.rpf',10]]}),
    'GrandV-assets/mirror/playgta5.com/data/x64/levels/gta5/script/script.rpf':'0123456789',
  };
}
test('paged Drive directories resolve the real game root and pass existing byte validation', async () => {
  const source = fixture(gameAssets(),{pageSize:1});
  const selected = await mount(source), root = await findRoot(selected);
  assert.equal(selected.name, 'Shared game');
  assert.equal(root.name, 'playgta5.com');
  assert.equal(root.config.apiKey, 'test-api-key');
  assert.notEqual(root.config.folderId, 'root');
  assert.deepEqual(JSON.parse(JSON.stringify(root.config)), root.config);
  const info = await inspectRoot(root);
  assert.equal(info.build, 'build1');
  assert.equal(info.gamePage, 'index.html');
  assert.ok(source.requests.some(({url})=>url.searchParams.has('pageToken')));
  assert.equal((await fileAt(root,'b/build1/game.wasm')).kind, 'drive');
});
test('Drive slices match Blob clipping semantics and supply byte arrays and blobs for batches', async () => {
  const source = fixture(), root = await mount(source), file = await fileAt(root,'data/archive.bin');
  assert.equal(file.size, 10);
  assert.equal(await file.text(), '0123456789');
  const piece = file.slice(2,5);
  assert.equal(piece.size, 3); assert.equal(await piece.text(), '234');
  assert.deepEqual([...new Uint8Array(await piece.arrayBuffer())], [50,51,52]);
  assert.equal(await (await piece.blob()).text(), '234');
  assert.equal(await file.slice(-3).text(), '789');
  assert.equal(file.slice(20,40).size,0);
  assert.equal(await file.slice(20,40).text(),'');
});
test('Drive batch combines nearby ranges and reuses bytes across reopened handles',async()=>{
 const source=fixture(),root=await mount(source);
 const response=await batchResponse([['archive.bin',1,3],['archive.bin',5,7]],name=>fileAt(root,'data/'+name));
 assert.equal(await response.text(),'123567');
 assert.equal(source.requests.filter(x=>x.url.searchParams.get('alt')==='media').length,1);
 assert.equal(await (await fileAt(root,'data/archive.bin')).slice(2,4).text(),'23');
 assert.equal(source.requests.filter(x=>x.url.searchParams.get('alt')==='media').length,1);
});

test('Drive CORS responses can hide Content-Range while exact partial bytes remain readable',async()=>{
 const source=fixture(undefined,{respond(url,init,nodes){
  if(url.searchParams.get('alt')!=='media')return;
  const node=nodes.get(url.pathname.split('/').at(-1));
  const [,a,b]=/^bytes=(\d+)-(\d+)$/.exec(new Headers(init.headers).get('Range'));
  const bytes=node.bytes.slice(Number(a),Number(b)+1);
  const response=new Response(bytes,{status:206,headers:{'Content-Length':String(bytes.length)}});
  Object.defineProperty(response,'type',{value:'cors'});
  return response;
 }});
 const file=await fileAt(await mount(source),'data/archive.bin');
 const response=await drive.driveAssetResponse(file,new Request('https://test/game',{headers:{Range:'bytes=2-5'}}));
 assert.equal(response.status,206);
 assert.equal(response.headers.get('Content-Range'),'bytes 2-5/10');
 assert.equal(await response.text(),'2345');
});
test('Drive responses preserve range, suffix, HEAD, 416 and empty-file metadata', async () => {
  const source = fixture({'data/archive.bin':'0123456789','empty.bin':''}), root = await mount(source), file = await fileAt(root,'data/archive.bin');
  assert.equal(typeof drive.driveAssetResponse, 'function', 'Drive response adapter must exist');
  for (const [range,want] of [['bytes=2-5','2345'],['bytes=-3','789'],['bytes=8-','89'],['bytes=7-99','789']]) {
    const response = await drive.driveAssetResponse(file,new Request('https://test/game',{headers:{Range:range}}),'application/test');
    assert.equal(response.status,206); assert.equal(await response.text(),want);
    assert.equal(response.headers.get('Content-Length'),String(want.length));
    assert.equal(response.headers.get('Content-Type'),'application/test');
    assert.equal(response.headers.get('Cross-Origin-Embedder-Policy'),'require-corp');
  }
  let reads = source.requests.filter(({url})=>url.searchParams.get('alt')==='media').length;
  const head = await drive.driveAssetResponse(file,new Request('https://test/game',{method:'HEAD',headers:{Range:'bytes=2-5'}}));
  assert.equal(head.status,206); assert.equal(head.headers.get('Content-Range'),'bytes 2-5/10'); assert.equal(await head.text(),'');
  for (const range of ['bytes=10-','bytes=5-2','bytes=-0','bytes=1-2,4-5','bytes=9007199254740992-']) {
    const response = await drive.driveAssetResponse(file,new Request('https://test/game',{headers:{Range:range}}));
    assert.equal(response.status,416); assert.equal(response.headers.get('Content-Range'),'bytes */10');
  }
  const empty = await drive.driveAssetResponse(await fileAt(root,'empty.bin'),new Request('https://test/empty'));
  assert.equal(empty.status,200); assert.equal(empty.headers.get('Content-Length'),'0'); assert.equal(await empty.text(),'');
  assert.equal(source.requests.filter(({url})=>url.searchParams.get('alt')==='media').length, reads, 'HEAD, rejected ranges and empty files do not fetch bytes');
});
test('large Drive content streams bounded requests and refuses unbounded text and slice reads', async () => {
  const source = fixture({'large.bin':'x'}), large = [...source.nodes.values()].find(node=>node.name==='large.bin');
  large.size=String(70*1024*1024);
  source.fetchImpl = async (input, init) => {
    const url = new URL(input);
    if (url.searchParams.get('alt') !== 'media') {
      if (url.pathname.endsWith('/root')) return Response.json({id:'root',name:'Shared game',mimeType:folderMime});
      return Response.json({files:[{id:large.id,name:large.name,mimeType:large.mimeType,size:large.size,resourceKey:large.resourceKey,capabilities:{canDownload:true}}]});
    }
    const [start,end] = new Headers(init.headers).get('Range').slice(6).split('-').map(Number);
    assert.ok(end-start+1<=4*1024*1024);
    source.requests.push({start,end});
    return new Response(new Uint8Array(end-start+1).fill(65), {status:206,headers:{'Content-Range':`bytes ${start}-${end}/${large.size}`}});
  };
  const file = await fileAt(await mount(source),'large.bin');
  await assert.rejects(()=>file.text(),/64 MiB|too large/i);
  await assert.rejects(()=>file.slice().arrayBuffer(),/64 MiB|too large/i);
  const response = await drive.driveAssetResponse(file,new Request('https://test/large'));
  assert.equal(source.requests.length,1,'first chunk validated before response resolves');
  const reader=response.body.getReader();
  assert.equal((await reader.read()).value.length,4*1024*1024);
  assert.equal((await reader.read()).value.length,4*1024*1024);
  await reader.cancel();
  assert.ok(source.requests.length<=3,'cancelling stops further chunks beyond the bounded lookahead');
});

test('large Drive reads overlap two chunks, preserve order and stop scheduling after cancellation',async()=>{
 const chunk=4*1024*1024;
 for(const streaming of [false,true]){
  let active=0,peak=0,calls=0;
  const source=fixture({'large.bin':'x'},{async respond(url,init){
   if(url.searchParams.get('alt')!=='media')return;
   const [start,end]=new Headers(init.headers).get('Range').slice(6).split('-').map(Number);
   calls++;active++;peak=Math.max(peak,active);
   await new Promise(resolve=>setTimeout(resolve,start% (2*chunk)===0?30:5));
   active--;
   return new Response(new Uint8Array(end-start+1).fill(start/chunk+1),{status:206,headers:{'Content-Range':`bytes ${start}-${end}/${5*chunk}`}});
  }});
  [...source.nodes.values()].find(node=>node.name==='large.bin').size=String(5*chunk);
  const file=await fileAt(await mount(source),'large.bin');
  if(streaming){
   const response=await drive.driveAssetResponse(file,new Request('https://test/large'));
   assert.equal(calls,1,'only first chunk fetched before the body is consumed');
   const reader=response.body.getReader();
   assert.equal((await reader.read()).value[0],1);
   assert.equal((await reader.read()).value[0],2);
   await reader.cancel();
   await new Promise(resolve=>setTimeout(resolve,50));
   assert.equal(calls,3,'cancellation does not schedule the rest of the file');
  }else{
   const bytes=new Uint8Array(await file.slice(0,3*chunk+7).arrayBuffer());
   assert.equal(bytes.length,3*chunk+7);
   for(let i=0;i<bytes.length;i++)assert.equal(bytes[i],Math.floor(i/chunk)+1);
  }
  assert.equal(peak,2,'two chunks overlap, with no unbounded fan-out');
 }
});
test('Drive lookahead handles early rejection and cancellation during an outstanding read',async()=>{
 const chunk=4*1024*1024;
 for(const cancel of [false,true]){
  let calls=0;
  const source=fixture({'large.bin':'x'},{async respond(url,init){
   if(url.searchParams.get('alt')!=='media')return;
   const [start,end]=new Headers(init.headers).get('Range').slice(6).split('-').map(Number);calls++;
   if(start)await new Promise(resolve=>setTimeout(resolve,start===chunk?30:5));
   if(start && !cancel)return new Response('',{status:503});
   return new Response(new Uint8Array(end-start+1),{status:206,headers:{'Content-Range':`bytes ${start}-${end}/${5*chunk}`}});
  }});
  [...source.nodes.values()].find(node=>node.name==='large.bin').size=String(5*chunk);
  const response=await drive.driveAssetResponse(await fileAt(await mount(source),'large.bin'),new Request('https://test/large'));
  const reader=response.body.getReader();await reader.read();
  const next=reader.read();
  if(cancel){
   await new Promise(resolve=>setTimeout(resolve,10));
   await reader.cancel();assert.equal((await next).done,true);
  }else await assert.rejects(next,/Drive/);
  await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(calls,3,'no additional work after cancellation or failure');
 }
});

test('Drive rejects ignored, mismatched, short and oversized upstream range bodies before responding', async () => {
  for (const kind of ['ignored','mismatch','short','oversized']) {
    const source = fixture({'file.bin':'0123456789'},{respond:(url)=> {
      if(url.searchParams.get('alt')!=='media')return;
      if(kind==='ignored')return new Response('0123456789',{status:200});
      return new Response(kind==='short'?'2':kind==='oversized'?'2345':'23',{status:206,headers:{'Content-Range':kind==='mismatch'?'bytes 2-3/99':'bytes 2-3/10'}});
    }});
    const file=await fileAt(await mount(source),'file.bin');
    await assert.rejects(()=>drive.driveAssetResponse(file,new Request('https://test/file',{headers:{Range:'bytes=2-3'}})),/range|bytes|length/i,kind);
  }
});
test('Drive errors preserve useful HTTP status without exposing API keys or remote error messages', async () => {
  for(const status of [403,404,429,500,503]) {
    const source=fixture({}, {respond:()=>Response.json({error:{message:'secret test-api-key'}},{status})});
    await assert.rejects(()=>mount(source),error=>error.status===status && !error.message.includes('test-api-key') && /Drive/i.test(error.message));
  }
});
test('Drive refuses ambiguous, incomplete, unsafe, undownloadable and unsupported entries', async () => {
  for(const kind of ['duplicate','incomplete','unsafe','bad-size','denied','shortcut','workspace']) {
    const source=fixture({'file.bin':'abc'}), node=[...source.nodes.values()].find(node=>node.name==='file.bin');
    if(kind==='duplicate')source.nodes.get('root').children.push(node.id);
    if(kind==='unsafe')node.name='../file.bin';
    if(kind==='bad-size')node.size='9007199254740992';
    if(kind==='denied')node.capabilities.canDownload=false;
    if(kind==='shortcut')node.mimeType='application/vnd.google-apps.shortcut';
    if(kind==='workspace')node.mimeType='application/vnd.google-apps.document';
    if(kind==='incomplete')source.fetchImpl=async(input)=>new URL(input).pathname.endsWith('/root')?Response.json({id:'root',name:'root',mimeType:folderMime}):Response.json({files:[],incompleteSearch:true});
    const root=await mount(source);
    await assert.rejects(async()=>{for await(const name of root.keys())await root.getFileHandle(name);},/duplicate|ambiguous|incomplete|name|size|download|shortcut|Workspace/i,kind);
  }
});
test('Drive rejects non-string IDs and resource keys before constructing child URLs or persisted mounts', async () => {
  for(const field of ['id','resourceKey']) {
    const source=fixture({'file.bin':'abc'}), node=[...source.nodes.values()].find(node=>node.name==='file.bin');
    node[field]=123;
    if(field==='id') { source.nodes.delete('node1'); source.nodes.set(123,node); source.nodes.get('root').children=[123]; }
    const root=await mount(source);
    await assert.rejects(async()=>{for await(const name of root.keys())await root.getFileHandle(name);},/metadata|resource key/i,field);
  }
});

test('Drive folder parsing accepts supported Google links and refuses foreign or unsafe inputs', () => {
  assert.equal(typeof drive.parseDriveFolder, 'function', 'Drive folder parser must exist');
  const {parseDriveFolder} = drive;
  assert.deepEqual(parseDriveFolder('folder_123-abc'), {folderId:'folder_123-abc'});
  assert.deepEqual(parseDriveFolder(' https://drive.google.com/drive/u/0/folders/folder_123-abc?usp=sharing&resourcekey=key_456 '), {folderId:'folder_123-abc',resourceKey:'key_456'});
  assert.deepEqual(parseDriveFolder('https://drive.google.com/drive/folders/folder_123-abc'), {folderId:'folder_123-abc'});
  for (const input of ['', '../folder', 'http://drive.google.com/drive/folders/abc', 'https://evil.example/drive/folders/abc', 'https://drive.google.com.evil.example/drive/folders/abc', 'https://user@drive.google.com/drive/folders/abc', 'https://drive.google.com/file/d/abc/view', 'https://drive.google.com/drive/folders/a%2Fb']) {
    assert.throws(() => parseDriveFolder(input), /folder|Drive|Google/i, input);
  }
});

test('server adapter preserves streaming, pagination, and cache with no Google requests or password persistence',async()=>{
 const source=fixture({'data/archive.bin':'0123456789'},{pageSize:1});let requests=0;
 const config={folderId:'root',auth:'server',sessionToken:'s'.repeat(43),expiresAt:Date.now()+6*3600000,password:'discard',origin:'https://evil.example'};
 const root=await drive.createDriveDirectory(config,{fetchImpl:async(input,init)=>{
  requests++;const url=new URL(input),headers=new Headers(init.headers);
  assert.equal(url.origin,'https://72.80.69.98:19191');assert.ok(url.pathname.startsWith('/assets/v1/files'));
  assert.equal(url.searchParams.has('key'),false);assert.equal(headers.has('X-Goog-Drive-Resource-Keys'),false);
  assert.equal(headers.get('Authorization'),'Bearer '+config.sessionToken);
  assert.ok(!url.href.includes(config.sessionToken));
  // Reuse the fixture's directory tree while checking the server wire contract above.
  url.protocol='https:';url.host='www.googleapis.com';url.port='';url.pathname=url.pathname.replace('/assets/v1/','/drive/v3/');url.searchParams.set('key','test-api-key');
  headers.set('X-Goog-Drive-Resource-Keys',[...source.nodes.values()].map(n=>n.id+'/'+n.resourceKey).join(','));
  return source.fetchImpl(url.href,{...init,headers});
 }});
 assert.equal(root.config.auth,'server');assert.equal(root.config.password,undefined);assert.equal(root.config.origin,undefined);
 const file=await fileAt(root,'data/archive.bin');
 assert.equal(await file.slice(2,6).text(),'2345');const count=requests;
 assert.equal(await file.slice(2,6).text(),'2345');assert.equal(requests,count);
 assert.equal(await (await batchResponse([['archive.bin',1,3],['archive.bin',8,99]],()=>file)).text(),'12389');
});
test('server expiry fails before network access and server failures have server-specific advice',async()=>{
 const config={auth:'server',folderId:'root',sessionToken:'s'.repeat(43),expiresAt:0};
 await assert.rejects(()=>drive.createDriveDirectory(config,{fetchImpl:()=>assert.fail('expired request')}),e=>e.status===401&&/server/i.test(e.message));
 for(const status of [401,403,404,429])await assert.rejects(()=>drive.createDriveDirectory({...config,expiresAt:Date.now()+3600000},{fetchImpl:async()=>new Response(null,{status})}),e=>e.status===status&&/server/i.test(e.message)&&!/Google/.test(e.message));
});


const serverConfig=()=>({auth:'server',folderId:'root',sessionToken:'s'.repeat(43),expiresAt:Date.now()+3600000});
function quickRetryClock(t){
 const original=globalThis.setTimeout,delays=[];let deadline;
 t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>{
  if(ms===30000){deadline=fn;return original(fn,ms,...args);}
  if(ms>=250){delays.push(ms);return original(fn,0,...args);}
  return original(fn,ms,...args);
 });
 return {delays,expire:()=>deadline()};
}
test('server 503 retry honors Retry-After and preserves the exact successful byte range',async t=>{
 const clock=quickRetryClock(t);let attempts=0,cancelled=false;
 const fileNode={id:'archive',name:'archive.bin',mimeType:'application/octet-stream',size:'10'};
 const root=await drive.createDriveDirectory(serverConfig(),{fetchImpl:async(input,init)=>{
  const url=new URL(input);
  if(url.pathname.endsWith('/root'))return Response.json({id:'root',name:'Game',mimeType:folderMime});
  if(!url.searchParams.has('alt'))return Response.json({files:[fileNode]});
  attempts++;assert.equal(new Headers(init.headers).get('Range'),'bytes=2-5');
  if(attempts===1)return new Response(new ReadableStream({cancel(){cancelled=true}}),{status:503,headers:{'Retry-After':'1'}});
  return new Response('2345',{status:206,headers:{'Content-Range':'bytes 2-5/10','Content-Length':'4'}});
 }});
 assert.equal(await (await fileAt(root,'archive.bin')).slice(2,6).text(),'2345');
 assert.equal(attempts,2);assert.equal(cancelled,true);assert.equal(clock.delays.length,1);assert.ok(clock.delays[0]>=1000&&clock.delays[0]<=1250);
});
test('sustained server 503 stops after four retries with bounded Retry-After delays',async t=>{
 const clock=quickRetryClock(t);let attempts=0;
 await assert.rejects(()=>drive.createDriveDirectory(serverConfig(),{fetchImpl:async()=>{attempts++;return new Response(null,{status:503,headers:{'Retry-After':'999999'}})}}),e=>e.status===503);
 assert.equal(attempts,5);assert.equal(clock.delays.length,4);assert.ok(clock.delays.every(ms=>ms>=5000&&ms<=5250));
});
test('server 503 backoff grows without Retry-After while Google Drive still fails immediately',async t=>{
 const clock=quickRetryClock(t);let serverAttempts=0,driveAttempts=0;
 await assert.rejects(()=>drive.createDriveDirectory(serverConfig(),{fetchImpl:async()=>{serverAttempts++;return new Response(null,{status:503})}}),e=>e.status===503);
 assert.equal(serverAttempts,5);for(const [i,ms] of clock.delays.entries())assert.ok(ms>=250*2**i&&ms<=250*2**i+250);
 await assert.rejects(()=>drive.createDriveDirectory({folderId:'root',apiKey:'test-api-key'},{fetchImpl:async()=>{driveAttempts++;return new Response(null,{status:503,headers:{'Retry-After':'1'}})}}),e=>e.status===503);
 assert.equal(driveAttempts,1);
});
test('server retry shares the original deadline and aborts an in-flight second attempt',async t=>{
 const clock=quickRetryClock(t);let attempts=0,firstSignal;
 await assert.rejects(()=>drive.createDriveDirectory(serverConfig(),{fetchImpl:async(_,init)=>{
  attempts++;if(attempts===1){firstSignal=init.signal;return new Response(null,{status:503,headers:{'Retry-After':'1'}});}
  assert.equal(init.signal,firstSignal);
  return new Promise((resolve,reject)=>{init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true});clock.expire();});
 }}),e=>e.status===504&&/timed out/.test(e.message));
 assert.equal(attempts,2);assert.equal(firstSignal.aborted,true);
});
test('deadline aborts a server retry wait without sending another request',async t=>{
 const original=globalThis.setTimeout;let deadline,attempts=0;
 t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>{if(ms===30000){deadline=fn;return original(fn,ms,...args);}if(ms>=250){queueMicrotask(deadline);return original(fn,5000,...args);}return original(fn,ms,...args);});
 await assert.rejects(()=>drive.createDriveDirectory(serverConfig(),{fetchImpl:async()=>{attempts++;return new Response(null,{status:503,headers:{'Retry-After':'1'}})}}),e=>e.status===504);
 assert.equal(attempts,1);
});


test('server retries stop immediately on authentication failure or invalid partial bytes',async t=>{
 const clock=quickRetryClock(t);
 for(const mode of ['auth','bytes']){
  let attempts=0;
  const root=await drive.createDriveDirectory(serverConfig(),{fetchImpl:async(input)=>{
   const url=new URL(input);
   if(url.pathname.endsWith('/root'))return Response.json({id:'root',name:'Game',mimeType:folderMime});
   if(!url.searchParams.has('alt'))return Response.json({files:[{id:'archive',name:'archive.bin',mimeType:'application/octet-stream',size:'10'}]});
   attempts++;
   if(attempts===1)return new Response(null,{status:503,headers:{'Retry-After':'1'}});
   return mode==='auth'?new Response(null,{status:401}):new Response('2',{status:206,headers:{'Content-Range':'bytes 2-5/10','Content-Length':'4'}});
  }});
  const file=await fileAt(root,'archive.bin');
  await assert.rejects(()=>file.slice(2,6).text(),e=>e.status===(mode==='auth'?401:502));assert.equal(attempts,2);
 }
 assert.equal(clock.delays.length,2);
});
