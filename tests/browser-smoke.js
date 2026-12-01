async (page) => {
  const base = new URL('./', page.url()).href;
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const fixture = await root.getDirectoryHandle('gta-local-smoke', {create:true});
    const files = {
      'index.html': `<!doctype html><html><head><title>Local game fixture</title></head><body><pre id="result">Running</pre><script type="module">
        async function dropOldCache() { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); }
        await dropOldCache();
        const worker = new Worker('/b/test/loader.js');
        worker.onmessage = e => { document.getElementById('result').textContent = JSON.stringify({pageIsolation:crossOriginIsolated,...e.data}); };
        worker.onerror = e => { document.getElementById('result').textContent = 'ERROR: '+e.message; };
      </script></body></html>`,
      'b/test/loader.js': `
        (async()=>{
          const range = await fetch('/data/one.bin', {headers:{Range:'bytes=2-5'}});
          const batch = await fetch('/data/batch?gz=1', {method:'POST',body:JSON.stringify([['one.bin',1,3],['one.bin',8,99]])});
          const nested = await new Promise((resolve,reject)=>{const w=new Worker('/b/test/io_worker.js'); w.onmessage=e=>resolve(e.data); w.onerror=reject;});
          const head = await fetch('/data/one.bin', {method:'HEAD'});
          const missing = await fetch('/data/missing.bin');
          const wasm = await WebAssembly.compileStreaming(fetch('/b/test/game.wasm'));
          const request = new XMLHttpRequest(); request.open('GET',self.location.origin + '/data/manifest.json',false); request.send();
          postMessage({workerIsolation:crossOriginIsolated,rangeStatus:range.status,range:await range.text(),batch:await batch.text(),nested,headSize:head.headers.get('Content-Length'),missing:missing.status,wasm:wasm instanceof WebAssembly.Module,syncXHR:request.status});
        })().catch(e=>postMessage({error:e.stack}));`,
      'b/test/io_worker.js': `postMessage({isolation:crossOriginIsolated,shared:typeof SharedArrayBuffer!=='undefined',url:location.pathname});`,
      'b/test/wgpu_worker.js': '/* test fixture */',
      'b/test/game.js': '/* test fixture */',
      'b/test/game.wasm': new Uint8Array([0,97,115,109,1,0,0,0]),
      'data/manifest.json': '{}',
      'data/one.bin': '0123456789',
    };
    for (const [path, body] of Object.entries(files)) {
      const parts = path.split('/'); let dir = fixture;
      for (const part of parts.slice(0,-1)) dir = await dir.getDirectoryHandle(part,{create:true});
      const file = await dir.getFileHandle(parts.at(-1),{create:true});
      const stream = await file.createWritable(); await stream.write(body); await stream.close();
    }
    // A real FileSystemDirectoryHandle exercises persistence and SW reads; avoids automating the OS picker.
    window.showDirectoryPicker = async () => fixture;
  });
  await page.getByRole('button',{name:'Choose game folder',exact:true}).click();
  await page.getByText('Folder ready. Press Play to start reading assets locally.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Play from this folder'}).click();
  await page.waitForFunction(() => document.getElementById('result')?.textContent.startsWith('{'));
  const result = JSON.parse(await page.locator('#result').textContent());
  const checks = {
    pageIsolation:result.pageIsolation === true,
    workerIsolation:result.workerIsolation === true,
    nestedIsolation:result.nested?.isolation === true && result.nested?.shared === true,
    nestedScope:result.nested?.url.startsWith(new URL(base).pathname + 'game/'),
    range:result.rangeStatus === 206 && result.range === '2345',
    batch:result.batch === '12389',
    head:result.headSize === '10',
    missing:result.missing === 404,
    wasm:result.wasm === true,
    synchronousWorkerXHR:result.syncXHR === 200,
  };
  if (Object.values(checks).some(value => !value)) throw new Error(JSON.stringify({checks,result}));
  await page.reload();
  await page.waitForFunction(() => document.getElementById('result')?.textContent.startsWith('{'));
  const reloaded = JSON.parse(await page.locator('#result').textContent());
  if (reloaded.range !== '2345') throw new Error('Mount did not survive game reload');
  const gameURL = page.url();
  await page.goto(base);
  await page.getByText('Ready. Reconnect your saved folder or choose another folder.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Disconnect folder',exact:true}).click();
  await page.getByText('Folder disconnected. Your local files and browser saves have not been deleted.',{exact:true}).waitFor();
  const stale = await page.evaluate(async url => (await fetch(url)).status, gameURL);
  if (stale !== 410) throw new Error('Disconnected mount remained accessible');
  const report = {checks,reload:true,rememberedFolder:true,disconnect:true,staleStatus:stale};
  await page.evaluate(report => { window.__smokeResult = report; }, report);
  return report;
}
