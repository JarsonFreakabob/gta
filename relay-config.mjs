export function validateRelay(value){
 const url=new URL(value);
 if(url.protocol!=='wss:'||url.username||url.password||url.port||url.pathname!=='/relay'||url.search||url.hash||!/^[-a-z0-9]+\.trycloudflare\.com$/.test(url.hostname))throw new Error('Invalid Cloudflare relay address');
 return url.href;
}
export async function loadRelay(fetcher=fetch){
 const res=await fetcher(new URL('./relay.json',import.meta.url),{cache:'no-store',signal:AbortSignal.timeout(8000)});
 if(!res.ok)throw new Error('Relay address is unavailable. The host may still be starting.');
 return validateRelay((await res.json()).url);
}
