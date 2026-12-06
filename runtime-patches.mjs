import {installFailureNotice} from './failure-ui.mjs?v=24';
import {createStartupLoader, startupCacheDatabaseName} from './startup-loading.mjs?v=24';
// Compatibility changes to the inspected GrandV browser build; local assets stay read-only.
export function patchRuntime(source,path,loadingOptions={}) {
 if(path==='b/8b0b5899ed/io_worker.js'&&(loadingOptions.fast || loadingOptions.cache)&&!source.includes('local-startup-loading-v1')) {
  const options={fast:loadingOptions.fast===true,cache:loadingOptions.cache===true,namespace:loadingOptions.namespace,
   expiresAt:loadingOptions.expiresAt,databaseName:loadingOptions.databaseName || startupCacheDatabaseName()};
  const header='async function getMemBlock(id, block) {';
  const network='let got = await fetchRange(f, block * MBS, block * MBS + data.length - 1, (chunk, at) => data.set(chunk, at));';
  const demand='const data = await getMemBlock(id, block);';
  const allocation='let data = new Uint8Array(Math.min(MBS, f.size - block * MBS));';
  const initialization='async function init(m) {';
  const manifest='files.forEach((f, i) => pathIndex.set(f.path, i));';
  const bootset='if (sh && m.bootset && !m.record) prefetch(m.bootset);';
  for(const anchor of [header,network,allocation,demand,initialization,manifest,bootset]) {
   if(source.split(anchor).length!==2)throw new Error('Unsupported IO worker: startup loading patch anchor changed');
  }
  source=source.replace(header,()=>`// local-startup-loading-v1\n${createStartupLoader.toString()}\nlet startupLoading=null;\nasync function getMemBlock(id, block, low = false, headerOnly = false) {`);
  // Keep the small archive prefix separate from the full block. Prefer a full
  // block if another read has already downloaded it or is waiting for it.
  const keyPattern=/const key = id \* 1048576 \+ block;\s+const hit = memCache\.get\(key\);/g;
  if ([...source.matchAll(keyPattern)].length !== 1) throw new Error('Unsupported IO worker: archive key changed');
  source=source.replace(keyPattern, () => `const fullKey = id * 1048576 + block;
    headerOnly = headerOnly && block === 0 && !memCache.has(fullKey) && !inflight.has(fullKey);
    const key = headerOnly ? 'header:' + id : fullKey;
    const hit = memCache.get(key);`);
  source=source.replace(allocation, 'let data = new Uint8Array(Math.min(headerOnly ? 16384 : MBS, f.size - block * MBS));');
  source=source.replace(demand, `const headerOnly = off + len <= 16384 && files[id].size > MBS && files[id].path.endsWith('.rpf');
    const data = await getMemBlock(id, block, false, headerOnly);
    views(); // local-reader-memory-refresh-v1`);
  source=source.replace(network,()=>`const download = async () => {
    const count = await fetchRange(f, block * MBS, block * MBS + data.length - 1, (chunk, at) => data.set(chunk, at), false, low, !low);
    return data.subarray(0,count);
   };
   const bytes = startupLoading && !f.controlPatch ? await startupLoading.readBlock(f.path,block,data.length,download) : await download();
   data.set(bytes);
   let got = bytes.length;`);
  source=source.replace(initialization,()=>initialization+'\n m={...m,noStore:true,ioParallel:4};');
  source=source.replace(manifest,()=>manifest+`\n startupLoading=createStartupLoader({...${JSON.stringify(options)},manifest:j},{
  files,pathIndex,readBlock:(id,block,headerOnly)=>getMemBlock(id,block,true,headerOnly),
  fetchBootset:async name=>{const response=await fetchRetry(base+name,{cache:'no-store',priority:'low'});if(!response.ok)throw Error('Bootset unavailable');return response.json();}
 });`);
  source=source.replace(bootset,()=>bootset+'\n if (!sh && m.bootset && !m.record) void startupLoading.prefetch(m.bootset);');
 }
 if(path==='b/8b0b5899ed/io_worker.js'&&!source.includes('local-reader-memory-refresh-v1')) {
  const anchor='const data = await getMemBlock(id, block);';
  if(source.split(anchor).length!==2)throw new Error('Unsupported IO worker: memory-refresh patch anchor changed');
  source=source.replace(anchor,anchor+'\n\t\tviews(); // local-reader-memory-refresh-v1');
 }
 if(path==='b/8b0b5899ed/io_worker.js') {
  source=source.replace("throw new Error('HTTP ' + res.status + ' for ' + f.path);", "throw new Error('HTTP ' + res.status + ' for ' + f.path + ' [local-v7 requested=' + start + '-' + end + ', manifest=' + f.size + ', served=' + res.headers.get('Content-Range') + ']');");
 }
 if(path==='launcher_multiplayer.js'&&!source.includes('local-relay-menu-v1')) {
  source=source.replace('applyPreferences(stored);', `applyPreferences(stored);
    // local-relay-menu-v1: reuse the password entered on this origin's launcher.
    try { const pending=JSON.parse(sessionStorage.getItem(KEY)||'null');
      if(pending?.url && /^wss:\\/\\/[-a-z0-9]+\\.trycloudflare\\.com\\/relay$/.test(pending.url)) {
        $('mp-key').value=pending.key; $('mp-access').value=pending.key;
      }
    } catch {} `);
 }
 if(['game.html','game.movie.html'].includes(path)&&!source.includes('local-crash-report-v1')) {
  source=source.replace("const clientLog=q.get('clientlog')==='1';",'const clientLog=true; // Bounded diagnostics stay on this device.');
  const anchor='const progressTimer = setInterval(() => {';
  if(!source.includes(anchor))throw new Error('Unsupported game page: crash-report patch anchor changed');
  source=source.replace(anchor,`// local-crash-report-v1
 new BroadcastChannel('game-crash').addEventListener('message', event => {
  if(fatalLoadingError)return;
  fatalLoadingError=true;
  clearInterval(progressTimer);
  loadingIntro.stop(); loadingMusic.stop();
  label.textContent='Engine stopped: '+String(event.data?.text || 'Unknown worker error').split('\\n')[0].slice(0,240)+'. Save diagnostics before reloading.';
  pct.textContent='Stopped';
 });
 ${anchor}`);
 }
 if(['game.html','game.movie.html'].includes(path)&&!source.includes('local-failure-notice-v1')) {
  source=source.replace(/<body([^>]*)>/i, head=>head+'<script>/* local-failure-notice-v1 */('+installFailureNotice.toString()+')();</script>');
  source=source.replace("bcHalf:q.get('bchalf')==='1',", "bcHalf:q.get('bchalf')==='1'||(q.get('bchalf')!=='0'&&q.get('low')==='1'),");
 }
 return source;
}
