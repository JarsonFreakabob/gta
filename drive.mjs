import {fileResponse} from './core.mjs?v=24';
import {createRangeReader} from './range-reader.mjs?v=24';
import {oauthOrigin,assertDriveSession} from './drive-auth.mjs?v=24';
import {serverOrigin,assertServerSession} from './server-auth.mjs?v=24';

const identifier = /^[A-Za-z0-9_-]+$/;
const folderMime = 'application/vnd.google-apps.folder';
const chunkSize = 4 * 1024 * 1024;
const memoryLimit = 64 * 1024 * 1024;
const jsonLimit = 8 * 1024 * 1024;
const timeoutMs = 30000;
const fileReaders = new WeakMap();
const metadataFields = 'id,name,mimeType,size,resourceKey,capabilities(canDownload)';

function failure(message, status = 502) {
  return Object.assign(new Error(message), {status});
}
function safeName(name) {
  if (typeof name !== 'string' || !name || name === '.' || name === '..' || /[\\/\u0000-\u001f\u007f]/.test(name)) {
    throw failure('The asset folder contains an unsafe file or folder name. Rename it before connecting.');
  }
  return name;
}
function checkMetadata(item, expectedId) {
  if (!item || typeof item.id !== 'string' || !identifier.test(item.id) || (expectedId && item.id !== expectedId) || typeof item.mimeType !== 'string' || !item.mimeType) {
    throw failure('The asset source returned incomplete file metadata. Reconnect the shared folder.');
  }
  safeName(item.name);
  if (item.resourceKey !== undefined && (typeof item.resourceKey !== 'string' || !identifier.test(item.resourceKey))) throw failure('The asset source returned an invalid resource key.');
  return item;
}
function checkBlob(item) {
  if (item.mimeType.startsWith('application/vnd.google-apps.')) {
    throw failure(item.mimeType.endsWith('.shortcut') ? 'Google Drive shortcuts are unsupported. Select the actual game folder.' : 'Google Workspace documents are unsupported game assets. Upload the original binary files.');
  }
  if (item.capabilities?.canDownload === false) throw failure('Google Drive file downloads are disabled. Enable downloads for the shared game files.', 403);
  const size = typeof item.size === 'string' && /^\d+$/.test(item.size) ? Number(item.size) : item.size;
  if (!Number.isSafeInteger(size) || size < 0) throw failure('The asset source returned a missing or unsafe file size. Upload the original game file again.');
  return size;
}
async function cancelBody(response) {
  try { await response.body?.cancel(); } catch { /* Preserve the useful validation error. */ }
}
async function readBody(response, limit, exact = false) {
  const reader = response.body?.getReader();
  if (!reader) {
    if (exact && limit) throw failure('The asset source returned a short range body. Retry the file.');
    return new Uint8Array();
  }
  const parts = [];
  let length = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) throw failure('The asset source returned more bytes than the requested range or metadata limit.');
      parts.push(value);
    }
    if (exact && length !== limit) throw failure('The asset source returned a short range body. Retry the file.');
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) { bytes.set(part,offset); offset += part.byteLength; }
    return bytes;
  } catch (error) {
    try { await reader.cancel(); } catch { /* Preserve the original failure. */ }
    throw error;
  } finally {
    reader.releaseLock();
  }
}
function apiError(status) {
  const advice = status === 403 ? 'Allow anyone with the link to view and download the folder; check the API key restrictions and Drive API quota.' :
    status === 404 ? 'Check the folder link, resource key and public sharing settings.' :
    status === 429 ? 'Drive quota is exhausted. Wait before retrying, or use the Files picker with an offline copy.' :
    status >= 500 ? 'Google Drive is temporarily unavailable. Retry later or use an offline copy.' :
    'Check that the browser API key is valid and the Google Drive API is enabled.';
  return failure(`Google Drive request failed (${status}). ${advice}`, status);
}
function resourceHeader(keys, item) {
  const values = new Map(keys);
  if (item?.resourceKey) values.set(item.id,item.resourceKey);
  return [...values].map(([id,key]) => `${id}/${key}`).join(',');
}
function busyDelay(response, attempt) {
  const retryAfter=response.headers.get('Retry-After');
  const requested=retryAfter===null?0:/^\d+$/.test(retryAfter)?Number(retryAfter)*1000:Date.parse(retryAfter)-Date.now();
  const bounded=Number.isNaN(requested)?0:Math.max(0,Math.min(requested,5000));
  return Math.max(bounded,250*2**attempt)+Math.floor(Math.random()*251);
}
function waitForRetry(ms, signal) {
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted();
    const abort=()=>{clearTimeout(timer);reject(signal.reason);};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);
    signal.addEventListener('abort',abort,{once:true});
  });
}
function apiClient(config, fetchImpl) {
  return async function request(path, params, keys, consume, range, sharedReadId) {
    assertDriveSession(config);assertServerSession(config);
    const server=config.auth==='server',oauth=config.auth==='oauth',authenticated=server||oauth;
    const url = new URL((server?serverOrigin+'/assets/v1/':(oauth?oauthOrigin:'https://www.googleapis.com')+'/drive/v3/') + path);
    for (const [key,value] of Object.entries({...params,...(!authenticated?{key:config.apiKey}:{})})) url.searchParams.set(key,String(value));
    const headers = new Headers();
    if(authenticated)headers.set('Authorization','Bearer '+config.sessionToken);
    if (keys&&!server) headers.set('X-Goog-Drive-Resource-Keys',keys);
    if (range) headers.set('Range',range);
    const sharedRead = server && typeof sharedReadId === 'string';
    if (sharedRead) headers.set('Content-Type','application/json');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(),timeoutMs);
    try {
      let response;
      // Busy responses may recover as other players finish their transfers. All
      // five attempts, backoff, and body reads share the original deadline.
      for(let attempt=0;;attempt++) {
        controller.signal.throwIfAborted();
        assertServerSession(config);
        response = await fetchImpl(url.href,{method:sharedRead?'POST':'GET',body:sharedRead?JSON.stringify({id:sharedReadId}):undefined,mode:'cors',credentials:'omit',redirect:'error',cache:sharedRead?'default':'no-store',headers,signal:controller.signal});
        if(!server||response.status!==503||attempt>=4)break;
        const delay=busyDelay(response,attempt);
        await cancelBody(response);
        await waitForRetry(delay,controller.signal);
      }
      if (!response.ok) {
        await cancelBody(response);
        if(oauth&&response.status===401)throw failure('Google Drive sign-in expired. Return to the launcher and reconnect Google Drive.',401);
        if(oauth&&response.status===403)throw failure('This signed-in connection cannot read that game file. Check the selected account and folder access, then reconnect.',403);
        if(server)throw failure(response.status===401?'Server connection expired. Return to the launcher and enter the server password to reconnect.':`Game server request failed (${response.status}). Check that the server is online and reconnect.`,response.status);
        throw apiError(response.status);
      }
      return await consume(response);
    } catch (error) {
      if(server) {
        if(controller.signal.aborted)throw failure('Game server timed out. Check the connection and retry.',504);
        if(Number.isInteger(error?.status))throw failure(error.message.replaceAll('Google Drive','Game server'),error.status);
        throw failure('Could not read the game server response. Check that the server is online and reconnect.');
      }
      if (controller.signal.aborted) throw failure('Google Drive timed out. Check the connection or use the Files picker with an offline copy.',504);
      if (Number.isInteger(error?.status)) throw error;
      if(oauth)throw failure('Could not reach the Google Drive sign-in server on the 1660. Check that the server is online, then reconnect.');
      throw failure('The browser could not read Google Drive’s response. Google may be temporarily blocking downloads from your network, or a network/browser filter may be interfering. Wait before reconnecting. If you use a VPN, check Google access with it disconnected. For reliable offline access, make the files available offline and use Choose game folder.');
    } finally { clearTimeout(timeout); }
  };
}
async function readJSON(response) {
  const bytes = await readBody(response,jsonLimit);
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw failure('The asset source returned invalid metadata. Retry connecting the folder.'); }
}

export function parseDriveFolder(input) {
  if (typeof input !== 'string') throw new Error('Enter a Google Drive folder link or folder ID.');
  const value = input.trim();
  if (identifier.test(value)) return {folderId:value};
  let url;
  try { url = new URL(value); } catch { throw new Error('Enter a valid Google Drive folder link.'); }
  const match = /^\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]+)\/?$/.exec(url.pathname);
  if (url.protocol !== 'https:' || url.hostname !== 'drive.google.com' || url.port || url.username || url.password || !match) {
    throw new Error('Use an HTTPS Google Drive folder link from drive.google.com.');
  }
  const resourceKey = url.searchParams.get('resourcekey');
  if (resourceKey !== null && !identifier.test(resourceKey)) throw new Error('Invalid Google Drive folder resource key.');
  return {folderId:match[1], ...(resourceKey ? {resourceKey} : {})};
}

export async function createDriveDirectory(config, {fetchImpl = fetch} = {}) {
  const server=config?.auth==='server',oauth=config?.auth==='oauth',authenticated=server||oauth;
  if(oauth)assertDriveSession(config);
  if(server)assertServerSession(config);
  if (!config || typeof config.folderId !== 'string' || !identifier.test(config.folderId) ||
      (!authenticated&&(typeof config.apiKey !== 'string' || !config.apiKey.trim() || /[\u0000-\u001f\u007f]/.test(config.apiKey))) ||
      (config.resourceKey !== undefined && (typeof config.resourceKey !== 'string' || !identifier.test(config.resourceKey)))) {
    throw new Error('Enter a valid Google Drive folder link and browser API key.');
  }
  const saved = {folderId:config.folderId,...(authenticated?{auth:config.auth,sessionToken:config.sessionToken,expiresAt:config.expiresAt}:{apiKey:config.apiKey.trim()}),...(config.resourceKey ? {resourceKey:config.resourceKey} : {})};
  const request = apiClient(saved,fetchImpl);
  const readRanges = createRangeReader((read,start,end)=>read(start,end));
  const directories = new Map(), files = new Map();
  const initialKeys = saved.resourceKey ? new Map([[saved.folderId,saved.resourceKey]]) : new Map();
  const metadata = checkMetadata(await request('files/'+saved.folderId,{fields:metadataFields,supportsAllDrives:true},resourceHeader(initialKeys),readJSON),saved.folderId);
  if (metadata.mimeType !== folderMime) throw failure('The connection must select the actual game folder, not a file or shortcut.',400);
  if (!metadata.resourceKey && saved.resourceKey) metadata.resourceKey = saved.resourceKey;

  function directory(item, ancestorKeys) {
    if (directories.has(item.id)) return directories.get(item.id);
    const keys = new Map(ancestorKeys);
    if (item.resourceKey) keys.set(item.id,item.resourceKey);
    const directoryConfig = {...saved,folderId:item.id,...(item.resourceKey ? {resourceKey:item.resourceKey} : {})};
    let listing;
    async function children() {
      if (!listing) listing = (async () => {
        const entries = new Map(), tokens = new Set();
        let pageToken;
        do {
          const page = await request('files',{q:`'${item.id}' in parents and trashed = false`,fields:`nextPageToken,incompleteSearch,files(${metadataFields})`,pageSize:1000,supportsAllDrives:true,includeItemsFromAllDrives:true,...(pageToken ? {pageToken} : {})},resourceHeader(keys),readJSON);
          if (!page || !Array.isArray(page.files) || page.incompleteSearch === true) throw failure('The asset source returned an incomplete folder listing. Retry connecting the folder.');
          for (const raw of page.files) {
            const child = checkMetadata(raw);
            if (entries.has(child.name)) throw failure('The asset folder contains duplicate or ambiguous child names. Keep one file or folder per name.');
            entries.set(child.name,child);
          }
          if (page.nextPageToken !== undefined && (typeof page.nextPageToken !== 'string' || !page.nextPageToken)) throw failure('The asset source returned an incomplete pagination token.');
          pageToken = page.nextPageToken;
          if (pageToken && tokens.has(pageToken)) throw failure('Google Drive repeated a page token; the folder listing is incomplete.');
          if (pageToken) tokens.add(pageToken);
        } while (pageToken);
        return entries;
      })();
      return listing;
    }
    async function childNamed(name) {
      safeName(name);
      const child = (await children()).get(name);
      if (!child) throw new DOMException('Asset file or folder was not found.','NotFoundError');
      return child;
    }
    const result = {
      kind:'drive',name:item.name,config:directoryConfig,
      async *keys() { yield* (await children()).keys(); },
      async getDirectoryHandle(name) {
        const child = await childNamed(name);
        if (child.mimeType !== folderMime) {
          if (child.mimeType.startsWith('application/vnd.google-apps.')) checkBlob(child);
          throw new DOMException('Asset entry is not a directory.','TypeMismatchError');
        }
        return directory(child,keys);
      },
      async getFileHandle(name) {
        const child = await childNamed(name);
        if (child.mimeType === folderMime) throw new DOMException('Asset entry is not a file.','TypeMismatchError');
        const size = checkBlob(child);
        if (!files.has(child.id)) files.set(child.id,remoteFile(child,size,request,resourceHeader(keys,child),readRanges,server,metadata.sharedRanges===true));
        return {kind:'file',name:child.name,async getFile() { return files.get(child.id); }};
      },
    };
    directories.set(item.id,result);
    return result;
  }
  return directory(metadata,initialKeys);
}

function relativeOffset(value, size, fallback) {
  if (value === undefined) return fallback;
  const number = Number(value);
  const integer = Number.isNaN(number) ? 0 : Math.trunc(number);
  return integer < 0 ? Math.max(size+integer,0) : Math.min(integer,size);
}
// Keep at most two requested chunks buffered/in flight. Settled outcomes prevent
// an unconsumed lookahead failure from becoming an unhandled rejection.
function chunkQueue(readRange,start,end) {
  let offset=start,stopped=false;
  const pending=[];
  function stop() { stopped=true;pending.length=0; }
  return {
    stop,
    async next() {
      if(stopped)return null;
      while(pending.length<2 && offset<end) {
        const a=offset,b=Math.min(a+chunkSize,end);offset=b;
        pending.push(readRange(a,b).then(bytes=>({bytes}),error=>({error})));
      }
      if(!pending.length)return null;
      const result=await pending.shift();
      if(stopped)return null;
      if(result.error){stop();throw result.error;}
      return result.bytes;
    },
  };
}
function remoteFile(item, size, request, keys, readRanges, server, sharedRanges) {
  const readRange=(start,end)=>readRanges(readDirect,start,end);
  async function readDirect(start, end) {
    if (end <= start) return new Uint8Array();
    const sharedRead = server && sharedRanges;
    return request(sharedRead?'read':'files/'+item.id,sharedRead?{}:{alt:'media',supportsAllDrives:true},keys,async response => {
      if (response.status !== 206) { await cancelBody(response); throw failure('Google Drive ignored the requested byte range. Use the Files picker with an offline copy.'); }
      const rangeHeader = response.headers.get('Content-Range');
      const contentRange = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(rangeHeader || '');
      // Drive does not expose Content-Range through CORS. Keep checking every
      // readable header, require 206 above, and verify the exact byte count below.
      const hiddenByCORS = rangeHeader === null && response.type === 'cors';
      if (!hiddenByCORS && (!contentRange || Number(contentRange[1]) !== start || Number(contentRange[2]) !== end-1 || Number(contentRange[3]) !== size)) {
        await cancelBody(response); throw failure('The asset source returned a mismatched Content-Range. The file may have changed; reconnect the folder.');
      }
      const contentLength = response.headers.get('Content-Length');
      if (contentLength !== null && (!/^\d+$/.test(contentLength) || Number(contentLength) !== end-start)) {
        await cancelBody(response); throw failure('The asset source returned an incorrect range length. Retry the file.');
      }
      return readBody(response,end-start,true);
    },`bytes=${start}-${end-1}`,sharedRead?item.id:undefined);
  }
  async function readSlice(start,end) {
    if (end-start > memoryLimit) throw failure('Remote text and in-memory reads are limited to 64 MiB. Stream this asset instead.',413);
    const bytes = new Uint8Array(end-start);
    const chunks=chunkQueue(readRange,start,end);
    for (let offset=0; offset<bytes.length;) {
      const part=await chunks.next();bytes.set(part,offset);offset+=part.byteLength;
    }
    return bytes.buffer;
  }
  function slice(start=0,end=size) {
    const a = relativeOffset(start,size,0), b = Math.max(a,relativeOffset(end,size,size));
    return {
      size:b-a,
      arrayBuffer:() => readSlice(a,b),
      async text() { return new TextDecoder().decode(await readSlice(a,b)); },
      async blob() { return new Blob([await readSlice(a,b)]); },
    };
  }
  const file = {kind:'drive',name:item.name,size,type:item.mimeType,slice,async text() { return slice().text(); }};
  if (server && item.packedEngine === true && item.name.endsWith('.wasm')) {
    file.openEngine = () => request('files/'+item.id, {alt:'engine'}, keys, response => {
      if (response.status !== 200 || response.headers.get('Content-Type') !== 'application/wasm') {
        throw failure('Unexpected game engine response');
      }
      return response.body;
    });
  }
  fileReaders.set(file,readRange);
  return file;
}

export async function driveAssetResponse(file, request, type = 'application/octet-stream') {
  const readRange = fileReaders.get(file);
  if (!readRange) throw new TypeError('Expected a Google Drive file.');
  const metadata = fileResponse({size:file.size},{method:'HEAD',headers:request.headers},type);
  if (request.method === 'HEAD' || metadata.status === 416 || file.size === 0) return metadata;
  if (file.openEngine && !request.headers.has('Range')) {
    try {
      return new Response(await file.openEngine(), {headers:metadata.headers});
    } catch (error) {
      if (![404,503].includes(error.status)) throw error;
      // Use the ordinary bounded range path if the packed copy is unavailable.
    }
  }
  const range = metadata.headers.get('Content-Range');
  const match = range && /^bytes (\d+)-(\d+)\//.exec(range);
  const start = match ? Number(match[1]) : 0, end = match ? Number(match[2])+1 : file.size;
  let offset = start;
  // Validate the first API response before returning HTTP headers to the engine.
  let first = await readRange(offset,Math.min(offset+chunkSize,end));
  const chunks=chunkQueue(readRange,start+first.byteLength,end);
  let cancelled=false;
  const body = new ReadableStream({
    async pull(controller) {
      try {
        const bytes = first || await chunks.next();
        if(cancelled)return;
        first = null;
        offset += bytes.byteLength;
        controller.enqueue(bytes);
        if (offset >= end) controller.close();
      } catch (error) { chunks.stop();if(!cancelled)controller.error(error); }
    },
    cancel() { cancelled=true;first=null;chunks.stop(); },
  },{highWaterMark:0});
  return new Response(body,{status:metadata.status,headers:metadata.headers});
}
