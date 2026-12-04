export const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

export function pathParts(path) {
  const parts = path.split('/').map(decodeURIComponent);
  if (parts.some(p => !p || p === '.' || p === '..' || /[\\/\u0000]/.test(p))) {
    throw new Error('Invalid local asset path');
  }
  return parts;
}

export function rewriteSource(source, mount, rootNames = []) {
  // This engine cleanup predates our transport and unregisters every SW on the origin.
  source = source.replace(/await\s+dropOldCache\(\s*\)\s*;/g, '/* Local-folder transport must remain registered. */');
  // The upstream hosted build adds a network chunk transport. Local files do not need it.
  source = source.replace(/<script\b[^>]*\bsrc=["']\/(?:chunk-index|chunk-fetch)\.js["'][^>]*>\s*<\/script>/gi, '')
    .replace(/importScripts\(\s*['"]\/chunk-index\.js['"]\s*,\s*['"]\/chunk-fetch\.js['"]\s*\);?/g, '');
  // New player builds filter nocache out of the URL. Set the existing transport flag directly.
  source = source.replace(/noStore:\s*!!\(q\.get\('nocache'\)\s*\|\|\s*q\.get\('nosw'\)\)/g, 'noStore: true');
  // Scope HTTP backup calls, never the similarly named virtual filesystem / IndexedDB keys.
  source = source.replace(/(\bhttp\(\s*["'])\/userdata\//g, '$1' + mount + 'userdata/');
  const names=[...new Set(['b','data','__support','log','native_refresh.js','__lan','__local',...rootNames])];
  const escaped=names.map(name=>name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
  // Only actual root entries: worker suffixes like B + '/game.js' remain untouched.
  const pattern=new RegExp('(["\'`]|url\\(\\s*)/(' + escaped + ')(?=[/"\'`?#)\\s])','g');
  return source.replace(pattern,(_,lead,path)=>lead+mount+path);
}

export function mimeType(path) {
  const ext = path.split('.').pop().toLowerCase();
  return ({html:'text/html; charset=utf-8', js:'text/javascript; charset=utf-8', mjs:'text/javascript; charset=utf-8',
    wasm:'application/wasm', json:'application/json', css:'text/css', png:'image/png', jpg:'image/jpeg',
    jpeg:'image/jpeg', webp:'image/webp', svg:'image/svg+xml', woff:'font/woff', woff2:'font/woff2',
    ogg:'audio/ogg', mp3:'audio/mpeg', mp4:'video/mp4', m4a:'audio/mp4', webm:'video/webm', wav:'audio/wav', ico:'image/x-icon'})[ext] || 'application/octet-stream';
}

export function fileResponse(blob, request, type = 'application/octet-stream') {
  const headers = new Headers({...isolationHeaders, 'Content-Type':type, 'Accept-Ranges':'bytes'});
  const range = request.headers.get('Range');
  let start = 0, end = blob.size - 1;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    let valid = !!match && !!(match[1] || match[2]);
    if (valid) {
      const a = match[1] ? Number(match[1]) : null;
      const b = match[2] ? Number(match[2]) : null;
      valid = (a === null || Number.isSafeInteger(a)) && (b === null || Number.isSafeInteger(b));
      start = a === null ? Math.max(0, blob.size - b) : a;
      end = a !== null && b !== null ? Math.min(b, end) : end;
      valid = valid && start >= 0 && start <= end && start < blob.size;
    }
    if (!valid) {
      headers.set('Content-Range', `bytes */${blob.size}`);
      headers.set('Content-Length', '0');
      return new Response(null, {status:416, headers});
    }
    headers.set('Content-Range', `bytes ${start}-${end}/${blob.size}`);
  }
  headers.set('Content-Length', String(Math.max(0, end - start + 1)));
  return new Response(request.method === 'HEAD' ? null : blob.slice(start, end + 1), {status:range ? 206 : 200, headers});
}

export async function batchResponse(runs, getFile) {
  if (!Array.isArray(runs) || runs.length > 1000) throw new Error('Invalid batch size');
  const pieces = [], lengths = [];
  const files = new Map();
  let total = 0;
  for (const run of runs) {
    if (!Array.isArray(run) || run.length !== 3) throw new Error('Invalid batch entry');
    const [name, start, end] = run;
    if (typeof name !== 'string' || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) {
      throw new Error('Invalid batch range');
    }
    pathParts(name);
    if (!files.has(name)) files.set(name, await getFile(name));
    const file = files.get(name);
    const piece = file.slice(start, Math.min(end + 1, file.size));
    total += piece.size;
    if (total > 64 * 1024 * 1024) throw new Error('Batch exceeds 64 MiB');
    lengths.push(piece.size);
    pieces.push(piece);
  }
  // Remote files expose lazy slices; validate the entire batch before any downloads.
  let next=0, failed=false;
  await Promise.all(Array.from({length:Math.min(4,pieces.length)},async()=>{
    while(!failed&&next<pieces.length){
      const index=next++;
      try { if (!(pieces[index] instanceof Blob)) pieces[index] = await pieces[index].blob(); }
      catch(error){failed=true;throw error}
    }
  }));
  // Fetch consumers receive decoded bytes. Do not set Content-Encoding on synthetic responses.
  return new Response(new Blob(pieces), {headers:{...isolationHeaders,
    'Content-Type':'application/octet-stream', 'Content-Length':String(total), 'X-Run-Lengths':lengths.join(',')}});
}
