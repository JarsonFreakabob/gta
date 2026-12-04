import {installFailureNotice} from './failure-ui.mjs?v=18';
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
