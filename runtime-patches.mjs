// Compatibility changes to the inspected GrandV browser build; local assets stay read-only.
export function patchRuntime(source,path) {
 if(path==='b/8b0b5899ed/io_worker.js'&&!source.includes('local-reader-memory-refresh-v1')) {
  const anchor='const data = await getMemBlock(id, block);';
  if(source.split(anchor).length!==2)throw new Error('Unsupported IO worker: memory-refresh patch anchor changed');
  source=source.replace(anchor,anchor+'\n\t\tviews(); // local-reader-memory-refresh-v1');
 }
 if(path==='b/8b0b5899ed/io_worker.js') {
  source=source.replace("throw new Error('HTTP ' + res.status + ' for ' + f.path);", "throw new Error('HTTP ' + res.status + ' for ' + f.path + ' [local-v7 requested=' + start + '-' + end + ', manifest=' + f.size + ', served=' + res.headers.get('Content-Range') + ']');");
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
 return source;
}
