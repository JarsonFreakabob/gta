import {prepareMultiplayer} from './multiplayer.mjs?v=20';
import {launchSettings} from './performance.mjs?v=20';
import {readMount, saveMount} from './storage.mjs?v=20';
import {findRoot, inspectRoot} from './folder.mjs?v=20';
import {texturePolicy} from './textures.mjs?v=20';
import {parseDriveFolder, createDriveDirectory} from './drive.mjs?v=20';
import {beginDriveSignIn,completeDriveSignIn,disconnectDrive,assertDriveSession} from './drive-auth.mjs?v=20';
import {beginServerSession,disconnectServer,assertServerSession} from './server-auth.mjs?v=20';
const remote=kind=>kind==='drive'||kind==='server';
const $ = id => document.getElementById(id);
const base = new URL('./', import.meta.url);
let current, capabilitiesOK = false, busy = true, nativeBC = false;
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
  const texture = texturePolicy(nativeBC,current?.bcFallback,$('texture-mode').value);
  $('play').disabled = busy || !capabilitiesOK || !current || !texture.allowed;
  $('texture-info').textContent = !current ? 'Auto uses native BC when available, otherwise the game’s existing local decoder.'
    : !texture.allowed ? 'This texture setting is unavailable: choose Auto with supported fallback assets, or use a GPU with native BC.'
    : texture.fallback ? 'Local texture decoding enabled. It can use more RAM/GPU memory and load more slowly.'
    : 'Native BC texture compression will be used.';
  $('choose').disabled = busy || !window.showDirectoryPicker || !crossOriginIsolated;
  $('drive-connect').disabled = busy || !crossOriginIsolated;
  $('drive-link').disabled = busy;
  $('server-connect').disabled = busy || !crossOriginIsolated;
  $('server-password').disabled = busy;
  $('forget').hidden = !current && !remembered;
  $('forget').disabled = busy;
  $('reconnect').disabled = busy;
  $('folder').textContent = current ? `Connected: ${current.name} · ${current.kind === 'server' ? 'Server · ' : current.kind === 'drive' ? 'Google Drive · ' : ''}read-only` : remembered ? `Saved folder: ${remembered.name}. Reconnect to check access.` : 'No folder connected';
  $('play').textContent = current?.kind === 'server' ? 'Play from server ↗' : current?.kind === 'drive' ? 'Play from Google Drive ↗' : 'Play from this folder ↗';
}
$('texture-mode').addEventListener('change', update);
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
    await saveMount(record);
    current = remembered = record;
    $('reconnect').hidden = true;
    status(capabilitiesOK ? remote(kind) ? `${kind === 'server' ? 'Server' : 'Google Drive'} ready. Press Play to stream your game files.` : 'Folder ready. Press Play to start reading assets locally.' : 'Folder connected. Resolve the browser checks below before playing.', !capabilitiesOK);
  } catch (error) { status(error.message, true); }
  finally { busy = false; update(); }
}
$('choose').addEventListener('click', async () => {
  try { await connect(await showDirectoryPicker({id:'gta-browser-assets', mode:'read'})); }
  catch (error) { if (error.name !== 'AbortError') status(error.message, true); }
});
async function connectDrive(config) {
  const server=config.auth==='server';
  busy = true; update();
  try {
    const root = await stage(server?'Connecting to game server':'Connecting to Google Drive', () => createDriveDirectory(config), 30000);
    await connect(root, server?'server':'drive');
  } catch (error) { status(error.message, true); }
  finally { busy = false; update(); }
}
$('drive-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  try {
    busy=true;update();status('Opening Google sign-in on the game server…');
    await beginDriveSignIn(parseDriveFolder($('drive-link').value));
  } catch (error) { status(error.message, true); }
  finally {busy=false;update();}
});
$('server-form').addEventListener('submit', async event => {
  event.preventDefault();
  if(busy)return;
  const password=$('server-password').value;
  $('server-password').value='';
  try {
    busy=true;update();status('Connecting to game server…');
    await connectDrive(await beginServerSession(password));
  } catch(error){status(error.message,true);}
  finally{busy=false;update();}
});
let remembered;
$('reconnect').addEventListener('click', async () => {
  try {
    if(remembered.kind==='server'){
      $('server-source').open=true;$('server-password').value='';$('server-password').focus();
      status('Enter the server password to reconnect your saved game folder.');return;
    }
    if (remembered.kind === 'drive') {
      const {folderId,resourceKey}=remembered.drive;
      await beginDriveSignIn({folderId,...(resourceKey?{resourceKey}:{})});return;
    }
    if (await remembered.handle.requestPermission({mode:'read'}) !== 'granted') throw new Error('Read access was not granted. Choose the folder again.');
    await connect(remembered.handle);
  } catch (error) { status(error.message, true); }
});
$('forget').addEventListener('click', async () => {
  try {
    const config=(current||remembered)?.drive;
    await saveMount(null);current=remembered=null;$('reconnect').hidden=true;update();
    if(config?.auth==='server')await disconnectServer(config);else await disconnectDrive(config);
    status('Folder disconnected. Your local files and browser saves have not been deleted.');
  }
  catch (error) { status(error.message, true); }
});
$('play').addEventListener('click', async () => {
  if (!current || !capabilitiesOK || !texturePolicy(nativeBC,current.bcFallback,$('texture-mode').value).allowed) return;
  try {
    if(current.kind==='drive')assertDriveSession(current.drive);
    if(current.kind==='server')assertServerSession(current.drive);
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
  await stage('Registering local file support', () => navigator.serviceWorker.register(new URL('sw.js?v=20', base), {scope:base.pathname, type:'module', updateViaCache:'none'}));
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
  $('drive-availability').textContent = 'Paste your folder link, then sign in with Google. Files stream through the 1660 game server. No player API key is needed.';
  remembered = await stage('Reading saved folder connection', () => readMount());
  if (remembered?.kind === 'drive') {
    const link = new URL('https://drive.google.com/drive/folders/' + remembered.drive.folderId);
    if (remembered.drive.resourceKey) link.searchParams.set('resourcekey', remembered.drive.resourceKey);
    $('drive-link').value = link.href;
  }
  // Do not wake a cloud file provider while preparing the launcher.
  if (remembered) $('reconnect').hidden = false;
  update();
  if (capabilitiesOK) status(remembered ? 'Ready. Reconnect your saved folder or choose another folder.' : 'Ready. Choose the folder containing your extracted browser game.');
  else { status('This browser or GPU is missing: ' + results.filter(([,passed]) => !passed).map(([label]) => label).join(', ') + '. See browser checks below.', true); document.querySelector('details').open = true; }
  try {
    const authorized=await completeDriveSignIn();
    if(authorized){$('drive-link').value='https://drive.google.com/drive/folders/'+authorized.folderId;await connectDrive(authorized);}
  }catch(error){status(error.message,true);}
}
update();
boot().catch(error => { status('Could not prepare local playback: ' + error.message, true); }).finally(() => { busy=false; update(); });
