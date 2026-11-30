import {readMount, saveMount} from './storage.mjs';
const $ = id => document.getElementById(id);
const base = new URL('./', import.meta.url);
let current, capabilitiesOK = false, busy = false;
function status(text, error = false) { $('status').textContent = text; $('status').classList.toggle('error', error); }
function update() {
  $('play').disabled = busy || !capabilitiesOK || !current;
  $('choose').disabled = busy || !window.showDirectoryPicker || !crossOriginIsolated;
  $('forget').hidden = !current;
  $('forget').disabled = busy;
  $('reconnect').disabled = busy;
  $('folder').textContent = current ? `Connected: ${current.name} · read-only` : 'No folder connected';
}
async function fileAt(root, path) {
  const parts = path.split('/');
  for (const part of parts.slice(0,-1)) root = await root.getDirectoryHandle(part);
  return (await root.getFileHandle(parts.at(-1))).getFile();
}
async function findRoot(chosen) {
  for (const path of ['', 'playgta5.com', 'mirror/playgta5.com', 'mirror/mirror/playgta5.com']) {
    try {
      let root = chosen;
      for (const part of path.split('/').filter(Boolean)) root = await root.getDirectoryHandle(part);
      await root.getFileHandle('index.html');
      await root.getDirectoryHandle('b');
      await root.getDirectoryHandle('data');
      return root;
    } catch (error) { if (!['NotFoundError','TypeMismatchError'].includes(error.name)) throw error; }
  }
  throw new Error('Choose the extracted project folder containing index.html, b/ and data/. A normal GTA V installation is not compatible.');
}
async function validateRoot(root) {
  const index = await fileAt(root, 'index.html');
  if (index.size > 5 * 1024 * 1024) throw new Error('Unexpectedly large index.html; select the browser game folder.');
  const html = await index.text();
  const build = html.match(/\/b\/([a-zA-Z0-9_-]+)/)?.[1];
  if (!build) throw new Error('This index.html does not reference a supported versioned browser build.');
  for (const filename of ['loader.js','io_worker.js','wgpu_worker.js','game.js','game.wasm']) {
    const file = await fileAt(root, `b/${build}/${filename}`);
    if (!file.size) throw new Error(`Empty engine file: ${filename}`);
    if (filename === 'game.wasm') {
      const magic = new Uint8Array(await file.slice(0,4).arrayBuffer());
      if (magic.join(',') !== '0,97,115,109') throw new Error('game.wasm is not a valid WebAssembly file. Extract all release archives.');
    }
  }
  await fileAt(root, 'data/manifest.json');
}
async function connect(handle) {
  busy = true; update(); status('Checking the game folder and engine files…');
  try {
    const root = await findRoot(handle);
    await validateRoot(root);
    const record = {id:crypto.randomUUID(), handle:root, name:root.name};
    await saveMount(record);
    current = record;
    $('reconnect').hidden = true;
    status(capabilitiesOK ? 'Folder ready. Press Play to start reading assets locally.' : 'Folder connected. Resolve the browser checks below before playing.', !capabilitiesOK);
  } catch (error) { status(error.message, true); }
  finally { busy = false; update(); }
}
$('choose').addEventListener('click', async () => {
  try { await connect(await showDirectoryPicker({id:'gta-browser-assets', mode:'read'})); }
  catch (error) { if (error.name !== 'AbortError') status(error.message, true); }
});
let remembered;
$('reconnect').addEventListener('click', async () => {
  try {
    if (await remembered.handle.requestPermission({mode:'read'}) !== 'granted') throw new Error('Read access was not granted. Choose the folder again.');
    await connect(remembered.handle);
  } catch (error) { status(error.message, true); }
});
$('forget').addEventListener('click', async () => {
  try { await saveMount(null); current = remembered = null; $('reconnect').hidden = true; update(); status('Folder disconnected. Your local files and browser saves have not been deleted.'); }
  catch (error) { status(error.message, true); }
});
$('play').addEventListener('click', async () => {
  if (!current || !capabilitiesOK) return;
  try {
    if (await current.handle.requestPermission({mode:'read'}) !== 'granted') throw new Error('Read permission is required. Reconnect the folder.');
    // noStore avoids duplicating already-local game archives into the engine's OPFS cache.
    location.href = new URL(`game/${current.id}/?${$('preset').value}&nocache=1`, base).href;
  } catch (error) { status(error.message, true); }
});
async function boot() {
  if (!isSecureContext || !('serviceWorker' in navigator) || !window.showDirectoryPicker) {
    status('Open this website over HTTPS in desktop Chrome or Edge. Local-folder access and service workers are required.', true); return;
  }
  await navigator.serviceWorker.register(new URL('sw.js', base), {scope:base.pathname, type:'module', updateViaCache:'none'});
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    await new Promise((resolve, reject) => {
      const done = () => {
        if (!navigator.serviceWorker.controller) return;
        clearTimeout(timer); navigator.serviceWorker.removeEventListener('controllerchange', done); resolve();
      };
      const timer = setTimeout(() => {
        navigator.serviceWorker.removeEventListener('controllerchange', done);
        reject(new Error('Service worker did not take control. Reload this page.'));
      }, 10000);
      navigator.serviceWorker.addEventListener('controllerchange', done);
      done();
    });
  }
  if (!navigator.serviceWorker.controller || !crossOriginIsolated) {
    const reloadKey = 'gta-isolation-reload:' + base.pathname;
    if (!sessionStorage.getItem(reloadKey)) {
      sessionStorage.setItem(reloadKey, '1'); location.reload(); return;
    }
    status('Shared memory could not be enabled. Close other tabs for this site, reload, and allow service workers/site storage in your browser.', true); return;
  }
  sessionStorage.removeItem('gta-isolation-reload:' + base.pathname);
  const results = [ ['Secure connection',isSecureContext], ['Local folder access',!!window.showDirectoryPicker],
    ['Shared memory',crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined'],
    ['Offscreen canvas',typeof OffscreenCanvas !== 'undefined'],
    ['WebAssembly memory64',typeof WebAssembly !== 'undefined' && WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,5,4,1,7,0,1]))] ];
  let adapter = null;
  try { adapter = await navigator.gpu?.requestAdapter({powerPreference:'high-performance'}); } catch {}
  results.push(['WebGPU adapter',!!adapter], ['BC texture compression',!!adapter?.features.has('texture-compression-bc')]);
  for (const [label, passed] of results) { const li = document.createElement('li'); li.textContent = `${passed ? '✓' : '✕'} ${label}`; $('checks').append(li); }
  capabilitiesOK = results.every(([,passed]) => passed);
  remembered = await readMount();
  if (remembered) {
    if (await remembered.handle.queryPermission({mode:'read'}) === 'granted') current = remembered;
    else { $('reconnect').hidden = false; $('folder').textContent = `Reconnect: ${remembered.name}`; }
  }
  update();
  if (capabilitiesOK) status(current ? 'Your folder is connected. Press Play to continue.' : 'Ready. Choose the folder containing your extracted browser game.');
  else { status('This browser or GPU is missing: ' + results.filter(([,passed]) => !passed).map(([label]) => label).join(', ') + '. See browser checks below.', true); document.querySelector('details').open = true; }
}
boot().catch(error => { status('Could not prepare local playback: ' + error.message, true); });
