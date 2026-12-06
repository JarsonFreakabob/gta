export function validateRelay(value){
 const url=new URL(value);
 const direct=url.href==='wss://72.80.69.98:19191/relay';
 const legacy=!url.port&&/^[-a-z0-9]+\.trycloudflare\.com$/.test(url.hostname);
 if(url.protocol!=='wss:'||url.username||url.password||url.pathname!=='/relay'||url.search||url.hash||(!direct&&!legacy))throw new Error('Invalid relay address');
 return url.href;
}
export async function loadRelay(fetcher=fetch){
 const res=await fetcher(new URL('./relay.json',import.meta.url),{cache:'no-store',signal:AbortSignal.timeout(8000)});
 if(!res.ok)throw new Error('Relay address is unavailable. The host may still be starting.');
 return validateRelay((await res.json()).url);
}
