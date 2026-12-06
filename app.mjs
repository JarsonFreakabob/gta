import {prepareMultiplayer} from './multiplayer.mjs?v=24';
import {launchSettings} from './performance.mjs?v=24';
import {readMount, saveMount} from './storage.mjs?v=24';
import {findRoot, inspectRoot} from './folder.mjs?v=24';
import {texturePolicy} from './textures.mjs?v=24';
import {createDriveDirectory} from './drive.mjs?v=24.1';
import {beginServerSession,disconnectServer,assertServerSession} from './server-auth.mjs?v=24';
import {clearStartupCache} from './startup-loading.mjs?v=24';
const remote=kind=>kind==='server';
const $ = id => document.getElementById(id);
const base = new URL('./', import.meta.url);
let current, remembered, capabilitiesOK = false, busy = true, nativeBC = false;
const loadingPreferenceKey = 'gta-loading-preferences:' + base.pathname;
const normalizeLoading = value => ({fast:typeof value?.fast === 'boolean' ? value.fast : true,cache:value?.cache === true});
let loadingPreferences = normalizeLoading(), savedLoadingPreferences = false;
try {
  const stored = JSON.parse(localStorage.getItem(loadingPreferenceKey));
  if (stored && typeof stored.fast === 'boolean' && typeof stored.cache === 'boolean') {
    loadingPreferences = normalizeLoading(stored); savedLoadingPreferences = true;
  }
} catch {} // Storage restrictions must not prevent streaming.
function supportsLoading(mount) { return mount?.kind === 'server' && mount.build === '8b0b5899ed'; }
function mountLoading(mount) { return supportsLoading(mount) ? {...loadingPreferences} : {fast:false,cache:false}; }
function rememberLoading() {
  loadingPreferences = {fast:$('loading-fast').checked,cache:$('loading-cache').checked};
  persistLoadingPreferences();
}
function persistLoadingPreferences() {
  savedLoadingPreferences = true;
  try { localStorage.setItem(loadingPreferenceKey,JSON.stringify(loadingPreferences)); } catch {}
}
function status(text, error = false) { $('status').textContent = text; $('status').classList.toggle('error', error); }
async function stage(label, operation, timeout = 15000) {
  status(label + '...');
  let timer;
  try {
    return await Promise.race([Promise.resolve().then(operation), new Promise((_, reject) => {
      timer=setTimeout(() => reject(new Error(label + ' timed out. Reload to retry; close other game tabs if this repeats.')), timeout);
    })]);
  } finally { clearTimeout(timer); }
}
function update() {
  const source = current || remembered;
  const loadingAvailable = !source || supportsLoading(source);
  for (const [id,key] of [['loading-fast','fast'],['loading-cache','cache']]) {
    $(id).disabled = busy || !loadingAvailable;
    $(id).checked = loadingAvailable && loadingPreferences[key];
  }
  $('loading-clear').disabled = busy;
  $('loading-info').textContent = source?.kind === 'local'
    ? 'Local folders read directly from your files. Faster loading and downloaded chunk caching are off.'
    : source && !loadingAvailable ? 'This engine build does not support faster loading or downloaded chunk caching.'
    : 'Server streaming: Faster loading reads ahead up to 32 MiB of startup chunks. Keep downloaded chunks is optional and uses up to 1 GiB of device storage. No full installation is required.';
  const texture = texturePolicy(nativeBC,current?.bcFallback,$('texture-mode').value);
  $('play').disabled = busy || !capabilitiesOK || !current || !texture.allowed;
  $('texture-info').textContent = !current ? 'Auto uses native BC when available, otherwise the game’s existing local decoder.'
    : !texture.allowed ? 'This texture setting is unavailable: choose Auto with supported fallback assets, or use a GPU with native BC.'
    : texture.fallback ? 'Local texture decoding enabled. It can use more RAM/GPU memory and load more slowly.'
    : 'Native BC texture compression will be used.';
  $('choose').disabled = busy || !window.showDirectoryPicker || !crossOriginIsolated;
  $('server-connect').disabled = busy || !crossOriginIsolated;
  $('server-password').disabled = busy;
  $('forget').hidden = !current && !remembered;
  $('forget').disabled = busy;
  $('reconnect').disabled = busy;
  $('folder').textContent = current ? `Connected: ${current.name} · ${current.kind === 'server' ? 'Server · ' : ''}read-only` : remembered ? `Saved folder: ${remembered.name}. Reconnect to check access.` : 'No folder connected';
  $('play').textContent = current?.kind === 'server' ? 'Play from server ↗' : 'Play from this folder ↗';
}
$('texture-mode').addEventListener('change', update);
for (const id of ['loading-fast','loading-cache']) $(id).addEventListener('change', () => {
  if (busy || ((current || remembered) && !supportsLoading(current || remembered))) return;
  rememberLoading(); update();
});
$('loading-clear').addEventListener('click', async () => {
  if (busy) return;
  busy = true; update(); status('Clearing downloaded chunks. Close all game tabs first…');
  try {
    await clearStartupCache();
    status('Downloaded cache cleared. Game saves and folder connections are untouched.');
  } catch (error) { status(error.message, true); }
  finally { busy = false; update(); }
});
const performanceKeys=['render','cores','texturequality','drawdistance','density','lodscale','shadows','postfx','reflectionquality','grassquality','low'];
$('reset-performance').addEventListener('click',()=>{for(const key of performanceKeys)$('perf-'+key).value='';});
async function connect(handle, kind = 'local') {
  busy = true; update(); status('Checking the game folder and engine files…');
  try {
    const timeout = remote(kind) ? 60000 : 30000;
    const root = await stage('Finding the game folder', () => findRoot(handle), timeout);
    const info = await stage('Checking engine files and archive access', () => inspectRoot(root), timeout);
    const record = {id:crypto.randomUUID(), kind, name:root.name, ...info,
      ...(remote(kind) ? {drive:root.config} : {handle:root})};
    record.loading = mountLoading(record);
    await saveMount(record);
    current = remembered = record;
    $('reconnect').hidden = true;
    status(capabilitiesOK ? remote(kind) ? `Server ready. Press Play to stream your game files.` : 'Folder ready. Press Play to start reading assets locally.' : 'Folder connected. Resolve the browser checks below before playing.', !capabilitiesOK);
  } catch (error) { status(error.message, true); }
  finally { busy = false; update(); }
}
$('choose').addEventListener('click', async () => {
  try { await connect(await showDirectoryPicker({id:'gta-browser-assets', mode:'read'})); }
  catch (error) { if (error.name !== 'AbortError') status(error.message, true); }
});
async function connectServer(config) {
  busy = true; update();
  try {
    const root = await stage('Connecting to game server', () => createDriveDirectory(config), 30000);
    await connect(root, 'server');
  } catch (error) { status(error.message, true); }
  finally { busy = false; update(); }
}
$('server-form').addEventListener('submit', async event => {
  event.preventDefault();
  if(busy)return;
  const password=$('server-password').value;
  $('server-password').value='';
  try {
    busy=true;update();status('Connecting to game server…');
    await connectServer(await beginServerSession(password));
  } catch(error){status(error.message,true);}
  finally{busy=false;update();}
});
$('reconnect').addEventListener('click', async () => {
  try {
    if(remembered.kind==='server'){
      $('server-source').open=true;$('server-password').value='';$('server-password').focus();
      status('Enter the server password to reconnect your saved game folder.');return;
    }
    if (await remembered.handle.requestPermission({mode:'read'}) !== 'granted') throw new Error('Read access was not granted. Choose the folder again.');
    await connect(remembered.handle);
  } catch (error) { status(error.message, true); }
});
$('forget').addEventListener('click', async () => {
  try {
    const config=(current||remembered)?.drive;
    await saveMount(null);current=remembered=null;$('reconnect').hidden=true;update();
    if(config?.auth==='server')await disconnectServer(config);
    status('Folder disconnected. Your local files and browser saves have not been deleted.');
  }
  catch (error) { status(error.message, true); }
});
$('play').addEventListener('click', async () => {
  if (!current || !capabilitiesOK || !texturePolicy(nativeBC,current.bcFallback,$('texture-mode').value).allowed) return;
  try {
    if(current.kind==='server')assertServerSession(current.drive);
    const record = {...current,loading:mountLoading(current)};
    await saveMount(record);
    current = remembered = record;
    if (!await prepareMultiplayer(current.build)) return;
    if (!remote(current.kind) && await current.handle.requestPermission({mode:'read'}) !== 'granted') throw new Error('Read permission is required. Reconnect the folder.');
    // noStore avoids duplicating already-local game archives into the engine's OPFS cache.
    location.href = new URL(`game/${current.id}/${current.entryPage || "index.html"}?${launchSettings($('preset').value,Object.fromEntries(performanceKeys.map(key=>[key,$('perf-'+key).value])))}&nocache=1&bcfallback=${$('texture-mode').value}`, base).href;
  } catch (error) { status(error.message, true); }
});
async function boot() {
  if (!isSecureContext || !('serviceWorker' in navigator)) {
    status('Open this website over HTTPS in desktop Chrome or Edge. Service workers are required.', true); return;
  }
  await stage('Registering local file support', () => navigator.serviceWorker.register(new URL('sw.js?v=24.1', base), {scope:base.pathname, type:'module', updateViaCache:'none'}));
  await stage('Activating local file support', () => navigator.serviceWorker.ready);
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
  const results = [ ['Secure connection',isSecureContext],
    ['Shared memory',crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined'],
    ['Offscreen canvas',typeof OffscreenCanvas !== 'undefined'],
    ['WebAssembly memory64',typeof WebAssembly !== 'undefined' && WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,5,4,1,7,0,1]))] ];
  let adapter = null;
  adapter = await stage('Checking WebGPU support', () => navigator.gpu?.requestAdapter({powerPreference:'high-performance'}));
  nativeBC = !!adapter?.features.has('texture-compression-bc');
  results.push(['WebGPU adapter',!!adapter]);
  for (const [label, passed] of results) { const li = document.createElement('li'); li.textContent = `${passed ? '✓' : '✕'} ${label}`; $('checks').append(li); }
  capabilitiesOK = results.every(([,passed]) => passed);
  const bcRow=document.createElement('li');
  bcRow.textContent=nativeBC ? '✓ Native BC texture compression' : '↪ No native BC: use Auto or Local decoding with fallback assets.';
  $('checks').append(bcRow);
  remembered = await stage('Reading saved folder connection', () => readMount());
  if (remembered?.kind === 'drive') {
    await saveMount(null); remembered = null;
  }
  if (!savedLoadingPreferences && remembered?.kind === 'server' && remembered.loading) {
    loadingPreferences = normalizeLoading(remembered.loading);
    persistLoadingPreferences();
  }
  // Do not wake a cloud file provider while preparing the launcher.
  if (remembered) $('reconnect').hidden = false;
  update();
  if (capabilitiesOK) status(remembered ? 'Ready. Reconnect your saved folder or choose another folder.' : 'Ready. Choose your game folder or stream from the server.');
  else { status('This browser or GPU is missing: ' + results.filter(([,passed]) => !passed).map(([label]) => label).join(', ') + '. See browser checks below.', true); document.querySelector('details').open = true; }
}
update();
boot().catch(error => { status('Could not prepare local playback: ' + error.message, true); }).finally(() => { busy=false; update(); });
