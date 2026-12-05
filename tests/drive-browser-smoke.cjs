const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash}=require('node:crypto');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const repo = path.join(__dirname,'..');
const files = {
  'index.html': `<!doctype html><html><head><title>Drive game fixture</title></head><body><pre id="result">Running</pre><script>
    const BASE='/b/test'; const worker=new Worker('/b/test/loader.js');
    worker.onmessage=e=>document.getElementById('result').textContent=JSON.stringify({pageIsolation:crossOriginIsolated,...e.data});
    worker.onerror=e=>document.getElementById('result').textContent='ERROR: '+e.message;
  </script></body></html>`,
  'b/test/loader.js': `(async()=>{
    const range=await fetch('/data/one.bin',{headers:{Range:'bytes=2-5'}});
    const batch=await fetch('/data/batch',{method:'POST',body:JSON.stringify([['one.bin',1,3],['one.bin',8,99]])});
    const nested=await new Promise((resolve,reject)=>{const w=new Worker('/b/test/io_worker.js');w.onmessage=e=>resolve(e.data);w.onerror=reject;});
    const head=await fetch('/data/one.bin',{method:'HEAD'}), missing=await fetch('/data/missing.bin');
    const wasm=await WebAssembly.compileStreaming(fetch('/b/test/game.wasm'));
    const xhr=new XMLHttpRequest();xhr.open('GET',self.location.origin+'/data/manifest.json',false);xhr.send();
    postMessage({workerIsolation:crossOriginIsolated,rangeStatus:range.status,range:await range.text(),batch:await batch.text(),nested,headSize:head.headers.get('Content-Length'),missing:missing.status,wasm:wasm instanceof WebAssembly.Module,syncXHR:xhr.status});
  })().catch(e=>postMessage({error:e.stack}));`,
  'b/test/io_worker.js': `postMessage({isolation:crossOriginIsolated,shared:typeof SharedArrayBuffer!=='undefined',url:location.pathname});`,
  'b/test/wgpu_worker.js':'/* test */','b/test/game.js':'/* test */',
  'b/test/game.wasm':Buffer.from([0,97,115,109,1,0,0,0]),
  'data/manifest.json':'{}','data/one.bin':'0123456789','data/uncached.bin':'0123456789'
};
const mimeFolder='application/vnd.google-apps.folder';
const nodes=new Map([['root',{id:'root',name:'Shared upload',mimeType:mimeFolder,resourceKey:'root-key',children:[]}]]);
let serial=0;
for(const [relative,body] of Object.entries(files)) {
  let parent=nodes.get('root');
  const parts=('GrandV-assets/mirror/playgta5.com/'+relative).split('/');
  for(const name of parts.slice(0,-1)) {
    let child=parent.children.map(id=>nodes.get(id)).find(item=>item.name===name);
    if(!child){child={id:'id'+(++serial),name,mimeType:mimeFolder,resourceKey:'key'+serial,children:[]};nodes.set(child.id,child);parent.children.push(child.id)}
    parent=child;
  }
  const bytes=Buffer.from(body),child={id:'id'+(++serial),name:parts.at(-1),mimeType:'application/octet-stream',resourceKey:'key'+serial,size:String(bytes.length),capabilities:{canDownload:true},bytes};
  nodes.set(child.id,child);parent.children.push(child.id);
}
const media=[];
let ignoredRange=false;
let origin;
let challenge,folderId,resourceKey,disconnected=false;
const sessionToken='test-session-'.padEnd(43,'x');
const redirectFetch = `const originalFetch=globalThis.fetch.bind(globalThis);globalThis.fetch=(input,options)=>{const url=new URL(typeof input==='string'?input:input.url||input.href,globalThis.location.href);if(url.origin==='https://1660-super-pc.taila0c968.ts.net'){url.protocol='http:';url.host=new URL(${JSON.stringify('ORIGIN')}).host;url.pathname='/__drive'+url.pathname;return originalFetch(url,options)}if(url.origin==='https://www.googleapis.com')throw new Error('Anonymous Drive request must not be used');return originalFetch(input,options)};`;
function json(res,value,status=200){res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value))}
const server=http.createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,origin);
    if(url.pathname==='/__drive/session/exchange'){
      let body='';for await(const part of req)body+=part;const data=JSON.parse(body);
      assert.equal(createHash('sha256').update(data.verifier).digest('base64url'),challenge);challenge=null;disconnected=false;
      return json(res,{folderId,resourceKey,sessionToken,expiresAt:Date.now()+3600000});
    }
    if(url.pathname==='/__drive/session/disconnect'){assert.equal(req.headers.authorization,'Bearer '+sessionToken);disconnected=true;res.writeHead(204);return res.end()}
    if(url.pathname.startsWith('/__drive/drive/v3/files')) {
      assert.equal(url.searchParams.has('key'),false);assert.equal(req.headers.authorization,'Bearer '+sessionToken);
      if(disconnected)return json(res,{error:'expired'},401);
      const header=req.headers['x-goog-drive-resource-keys']||'';
      const clean=node=>Object.fromEntries(Object.entries(node).filter(([key])=>!['bytes','children'].includes(key)));
      if(url.pathname==='/__drive/drive/v3/files') {
        const id=/^'([\w-]+)' in parents and trashed = false$/.exec(url.searchParams.get('q'))?.[1],node=nodes.get(id);
        assert.ok(node);assert.ok(header.includes(id+'/'+node.resourceKey));
        const offset=Number(url.searchParams.get('pageToken')||0),page=node.children.slice(offset,offset+2);
        return json(res,{files:page.map(id=>clean(nodes.get(id))),...(offset+2<node.children.length?{nextPageToken:String(offset+2)}:{})});
      }
      const node=nodes.get(url.pathname.split('/').at(-1));
      if(!node)return json(res,{error:{}},404);
      if(url.searchParams.get('alt')!=='media')return json(res,clean(node));
      assert.ok(header.includes(node.id+'/'+node.resourceKey));
      const match=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range||'');assert.ok(match);
      const a=Number(match[1]),b=Number(match[2]);media.push({name:node.name,a,b});
      if(ignoredRange&&node.name==='uncached.bin'){res.writeHead(200);return res.end(node.bytes)}
      res.writeHead(206,{'Content-Range':`bytes ${a}-${b}/${node.size}`,'Content-Length':String(b-a+1)});return res.end(node.bytes.subarray(a,b+1));
    }
    if(!url.pathname.startsWith('/gta/')){res.writeHead(404);return res.end()}
    const relative=decodeURIComponent(url.pathname.slice(5))||'index.html';
    if(relative==='drive-config.json')return json(res,{apiKey:'browser-test-key'});
    if(relative.split('/').includes('..')){res.writeHead(400);return res.end()}
    let body=await fs.readFile(path.join(repo,relative));
    if(relative==='sw.js')body=Buffer.from(redirectFetch.replace('ORIGIN',origin)+'\n'+body);
    const ext=path.extname(relative),type={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.wasm':'application/wasm'}[ext]||'application/octet-stream';
    res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'});res.end(body);
  } catch(error){if(error.code==='ENOENT'){res.writeHead(404);res.end()}else{console.error(error);res.writeHead(500);res.end(String(error))}}
});
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE ? {executablePath:process.env.BROWSER_EXECUTABLE} : {channel:'msedge'}),args:['--enable-unsafe-webgpu','--ignore-gpu-blocklist']});
  try {
    const context=await browser.newContext({viewport:{width:1280,height:1000}});
    await context.route('https://1660-super-pc.taila0c968.ts.net/connect?**',async route=>{
      const url=new URL(route.request().url());challenge=url.searchParams.get('challenge');folderId=url.searchParams.get('folderId');resourceKey=url.searchParams.get('resourceKey');
      assert.equal(challenge.length,43);assert.equal(url.searchParams.has('verifier'),false);
      await route.fulfill({status:302,headers:{location:origin+'/gta/#drive-code='+'c'.repeat(43)}});
    });
    await context.addInitScript(({redirect})=>{
      (0,eval)(redirect);
      if(navigator.gpu)navigator.gpu.requestAdapter=async()=>({features:new Set(['texture-compression-bc'])});
    },{redirect:redirectFetch.replace('ORIGIN',origin)});
    const page=await context.newPage();
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin+'/gta/');
    await page.waitForFunction(()=>document.getElementById('status').textContent.startsWith('Ready.'),{timeout:25000});
    const localSmoke=eval('('+await fs.readFile(path.join(repo,'tests/browser-smoke.js'),'utf8')+')');
    const local=await localSmoke(page);console.log(JSON.stringify({local}));
    await page.locator('#drive-source>summary').click();
    await page.locator('#drive-link').fill('https://drive.google.com/drive/folders/root?resourcekey=root-key');
    assert.equal(await page.locator('#drive-key').count(),0,'players are never asked for a key');
    await page.getByRole('button',{name:'Sign in with Google & connect',exact:true}).click();
    await page.getByText('Google Drive ready. Press Play to stream your game files.',{exact:true}).waitFor();
    if(process.env.BROWSER_SCREENSHOT)await page.screenshot({path:process.env.BROWSER_SCREENSHOT,fullPage:true});
    await page.getByRole('button',{name:'Play from Google Drive'}).click();
    async function result(){await page.waitForFunction(()=>document.getElementById('result')?.textContent.startsWith('{'));return JSON.parse(await page.locator('#result').textContent())}
    const drive=await result();
    assert.equal(drive.range,'2345');assert.equal(drive.batch,'12389');assert.equal(drive.rangeStatus,206);assert.equal(drive.headSize,'10');assert.equal(drive.missing,404);assert.equal(drive.wasm,true);assert.equal(drive.syncXHR,200);assert.equal(drive.pageIsolation,true);assert.equal(drive.workerIsolation,true);assert.equal(drive.nested.shared,true);
    await page.reload();assert.equal((await result()).range,'2345');
    const cdp=await context.newCDPSession(page);await cdp.send('ServiceWorker.enable');await cdp.send('ServiceWorker.stopAllWorkers');
    await page.reload();assert.equal((await result()).batch,'12389');
    ignoredRange=true;
    const rangeFailure=await page.evaluate(async()=>{const response=await fetch('./data/uncached.bin',{headers:{Range:'bytes=1-2'}});return {status:response.status,text:await response.text()}});
    assert.equal(rangeFailure.status,502);assert.match(rangeFailure.text,/ignored/);ignoredRange=false;
    disconnected=true;
    const expired=await page.evaluate(async()=>{const response=await fetch('./data/uncached.bin',{headers:{Range:'bytes=1-2'}});return {status:response.status,text:await response.text()}});
    assert.equal(expired.status,401);assert.match(expired.text,/sign-in expired/);disconnected=false;
    const gameURL=page.url();await page.goto(origin+'/gta/');
    await page.getByRole('button',{name:'Reconnect folder',exact:true}).waitFor();
    await page.getByRole('button',{name:'Reconnect folder',exact:true}).click();
    await page.getByText('Google Drive ready. Press Play to stream your game files.',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Disconnect folder',exact:true}).click();
    assert.equal(await page.evaluate(async url=>(await fetch(url)).status,gameURL),410);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({drive,driveReload:true,serviceWorkerRestart:true,reconnect:true,disconnect:true,ignoredRangeStatus:rangeFailure.status,mediaRequests:media.length,maxMediaBytes:Math.max(...media.map(({a,b})=>b-a+1)),pageErrors:errors}));
    await context.close();
  } finally {await browser.close();await new Promise(resolve=>server.close(resolve))}
})().catch(error=>{console.error(error);server.close();process.exitCode=1});
