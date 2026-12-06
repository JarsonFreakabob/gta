import {loadRelay} from './relay-config.mjs?v=24';
import {localAssetResponse} from './local-response.mjs?v=24';
import {patchRuntime} from './runtime-patches.mjs?v=24';
import {createLocalReader} from './local-reader.mjs?v=24';
import {isolationHeaders, pathParts, rewriteSource, mimeType, fileResponse, batchResponse} from './core.mjs?v=24';
import {readMount} from './storage.mjs?v=24';
import {createDriveDirectory, driveAssetResponse} from './drive.mjs?v=24.1';

import {assertServerSession, serverOrigin} from './server-auth.mjs?v=24';
import {startupCacheDatabaseName} from './startup-loading.mjs?v=24';
const remote=kind=>kind==='server';
const scope = new URL(self.registration.scope).pathname;
let relayOrigin='', relayChecked=0;
async function currentRelayOrigin(){
 if(Date.now()-relayChecked>30000){try{relayOrigin=new URL(await loadRelay()).origin}catch{relayOrigin=''}relayChecked=Date.now();}
 return relayOrigin;
}
const gamePrefix = scope + 'game/';
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

let readerId, reader;
function assetFile(record, path) {
  if (readerId !== record.id) {
    readerId = record.id;
    reader = remote(record.kind) ? createDriveDirectory(record.drive).then(root => createLocalReader(root)) : Promise.resolve(createLocalReader(record.handle));
    const pending = reader;
    pending.catch(() => { if (reader === pending) readerId = null; });
  }
  return reader.then(read => read(path));
}
function errorResponse(status, message) {
  return new Response(message, {status, headers:{...isolationHeaders, 'Content-Type':'text/plain; charset=utf-8'}});
}
async function serveGame(request, url) {
  const remaining = url.pathname.slice(gamePrefix.length);
  const slash = remaining.indexOf('/');
  if (slash < 0) return errorResponse(404, 'Invalid game URL. Return to the launcher.');
  const id = remaining.slice(0, slash);
  let path = remaining.slice(slash + 1) || 'index.html';
  if (path === '__support/') path = '__support/index.html';
  const mountPath = gamePrefix + id + '/';
  try {
    pathParts(path);
    const record = await readMount();
    if (!record || record.id !== id) return errorResponse(410, 'Folder disconnected or changed. Return to ' + scope + ' and select it again.');
    if(record.kind==='drive')return errorResponse(410, 'Google Drive loading has been removed. Return to ' + scope + ' and choose a local folder or stream from the server.');
    if(record.kind==='server')assertServerSession(record.drive);
    if (!remote(record.kind) && await record.handle.queryPermission({mode:'read'}) !== 'granted') {
      return errorResponse(403, 'Folder permission expired. Return to ' + scope + ' and reconnect the folder.');
    }
    if (path.startsWith('userdata/') || path.startsWith('__lan/') || path.startsWith('__local/')) {
      return errorResponse(501, 'Desktop server features are unavailable here. Game saves remain in browser storage.');
    }
    if (path === 'native_refresh.js' && !(record.rootNames || []).includes(path)) {
      return new Response('// Optional native monitor refresh helper is unavailable on GitHub Pages.', {headers:{...isolationHeaders,'Content-Type':'text/javascript'}});
    }
    if (path === 'log' && request.method === 'POST') return new Response(null, {status:204, headers:isolationHeaders});
    if (path === 'data/batch' && request.method === 'POST') {
      if (Number(request.headers.get('Content-Length')) > 1024 * 1024) return errorResponse(413, 'Batch request too large');
      const body = await request.text();
      if (body.length > 1024 * 1024) return errorResponse(413, 'Batch request too large');
      return await batchResponse(JSON.parse(body), name => assetFile(record, 'data/' + name));
    }
    if (!['GET','HEAD'].includes(request.method)) return errorResponse(405, 'Unsupported local request method');
    // Upstream support tools are bundled as static files, then scoped to this local game.
    let file;
    if (path.startsWith('__support/')) {
      const supportPath = path === '__support/' ? '__support/index.html' : path;
      const response = await fetch(new URL(scope + supportPath, self.location.origin));
      if (!response.ok) return errorResponse(404, 'Support file missing');
      file = await response.blob();
    } else {
      file = await assetFile(record, path);
    }
    if (/\.(?:html|js|mjs|css)$/.test(path) || path === '__support/') {
      const loading = record.kind === 'server' && record.drive?.auth === 'server' && record.build === '8b0b5899ed'
        ? {fast:record.loading?.fast !== false, cache:record.loading?.cache === true,
          namespace:serverOrigin + '/assets/v1/|' + record.build, databaseName:startupCacheDatabaseName(), expiresAt:record.drive.expiresAt}
        : {};
      let source = rewriteSource(patchRuntime(await file.text(), path, loading), mountPath, record.rootNames || []);
      if (path.startsWith('__support/')) {
        source = source.replace(/(["'])\/(?=\?|["'])/g, '$1' + mountPath);
      }
      if (path.endsWith('.html')) {
        const guard = `<script>if(!crossOriginIsolated){location.replace(${JSON.stringify(scope)}+'?isolation=failed');}</script>`;
        source = source.replace(/<head(?:\s[^>]*)?>/i, head => head + guard);
      }
      file = new Blob([source]);
    }
    const type = mimeType(path === '__support/' ? 'index.html' : path);
    const response = file.kind === 'drive' ? await driveAssetResponse(file, request, type) : await localAssetResponse(file, request, type, !remote(record.kind) && path.startsWith('data/') ? async () => {
      // Bypass cached handles for one fresh provider snapshot; never fabricate missing bytes.
      const parts=pathParts(path); let directory=record.handle;
      for(const part of parts.slice(0,-1))directory=await directory.getDirectoryHandle(part);
      return (await directory.getFileHandle(parts.at(-1))).getFile();
    } : null);
    // Selected asset code can run locally but cannot send game data to third-party services.
    response.headers.set('Content-Security-Policy', "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: " + await currentRelayOrigin() + "; object-src 'none'");
    return response;
  } catch (error) {
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status <= 599 ? error.status : error.name === 'NotFoundError' ? 404 : error.name === 'NotAllowedError' ? 403 : 400;
    return errorResponse(status, `Cannot read game asset ${path}: ${error.message}. Return to ${scope} to reconnect your game folder.`);
  }
}
async function withIsolation(request) {
  const response = await fetch(request, {cache:'no-store'});
  if (response.type === 'opaque' || response.status === 0) return response;
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(isolationHeaders)) headers.set(key, value);
  return new Response(response.body, {status:response.status, statusText:response.statusText, headers});
}
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith(gamePrefix)) event.respondWith(serveGame(event.request, url));
  else if (url.pathname.startsWith(scope)) event.respondWith(withIsolation(event.request));
});
