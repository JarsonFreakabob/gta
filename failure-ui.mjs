export function installFailureNotice(env=globalThis){
 let shown=false;
 function show(message){
  if(shown)return;shown=true;
  const notice=env.document.createElement('div');notice.setAttribute('role','alert');
  notice.style.cssText='position:fixed;top:12px;left:12px;right:12px;z-index:2147483647;padding:16px;background:#250e0e;color:#fff;border:2px solid #ff9999;font:16px system-ui;white-space:pre-wrap';
  notice.textContent='Game stopped: '+String(message).slice(0,700)+'\nUse Save diagnostics before reloading. Reloading can lose unsaved progress.';
  env.document.body.append(notice);
 }
 new env.BroadcastChannel('game-crash').addEventListener('message',event=>show(event.data?.text||'Engine worker failed'));
 new env.BroadcastChannel('game-progress').addEventListener('message',event=>{if(event.data?.gpuLost)show('Graphics device lost: '+event.data.gpuLost);else if(event.data?.error)show(event.data.error)});
}
