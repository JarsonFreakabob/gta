export const oauthOrigin='https://1660-super-pc.taila0c968.ts.net';
const stateKey='gta-drive-oauth';
const identifier=/^[A-Za-z0-9_-]+$/;
const bearer=/^[A-Za-z0-9_-]{32,128}$/;
const encode=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');

export async function beginDriveSignIn(folder,{storage=sessionStorage,cryptoImpl=crypto,navigate=url=>location.assign(url)}={}) {
 if(!identifier.test(folder.folderId)|| (folder.resourceKey&&!identifier.test(folder.resourceKey)))throw new Error('Enter a valid Drive folder link.');
 const verifier=encode(cryptoImpl.getRandomValues(new Uint8Array(32)));
 const challenge=encode(new Uint8Array(await cryptoImpl.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
 storage.setItem(stateKey,JSON.stringify({...folder,verifier,createdAt:Date.now()}));
 const url=new URL('/connect',oauthOrigin);
 for(const [key,value] of Object.entries({...folder,challenge}))if(value)url.searchParams.set(key,value);
 navigate(url.href);
}

export async function completeDriveSignIn({hash=location.hash,storage=sessionStorage,fetchImpl=fetch,clearHash=()=>history.replaceState(null,'',location.pathname+location.search)}={}) {
 const params=new URLSearchParams(hash.replace(/^#/,''));
 if(!params.has('drive-code')&&!params.has('drive-error'))return null;
 clearHash();
 const raw=storage.getItem(stateKey);storage.removeItem(stateKey);
 if(params.has('drive-error'))throw new Error('Google sign-in was not completed. Connect Google Drive to try again.');
 let pending;try{pending=JSON.parse(raw)}catch{}
 const code=params.get('drive-code');
 if(!pending||!bearer.test(pending.verifier)||!bearer.test(code)||!Number.isFinite(pending.createdAt)||pending.createdAt>Date.now()||Date.now()-pending.createdAt>15*60*1000)throw new Error('Start Google sign-in again from this browser’s game launcher.');
 let response;
 try { response=await fetchImpl(oauthOrigin+'/session/exchange',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
  headers:{'Content-Type':'application/json'},body:JSON.stringify({code,verifier:pending.verifier}),signal:AbortSignal.timeout(20000)}); }
 catch { throw new Error('Could not reach the 1660 Google sign-in server. If this device uses Tailscale, check this site’s Local network access permission in your browser, then connect again. Also check that the server is online.'); }
 if(!response.ok)throw new Error('The Google sign-in connection expired or could not be exchanged. Connect Google Drive again.');
 const data=await response.json();
 if(!bearer.test(data.sessionToken)||!Number.isFinite(data.expiresAt)||data.expiresAt<=Date.now()||data.folderId!==pending.folderId)throw new Error('The server returned an invalid Google Drive connection. Please reconnect.');
 return {...(pending.resourceKey?{resourceKey:pending.resourceKey}:{}),folderId:pending.folderId,auth:'oauth',sessionToken:data.sessionToken,expiresAt:data.expiresAt};
}

export function assertDriveSession(config) {
 if(config?.auth==='oauth'&&(!bearer.test(config.sessionToken)||!Number.isFinite(config.expiresAt)||config.expiresAt<=Date.now()))
  throw Object.assign(new Error('Google Drive sign-in expired. Return to the launcher and reconnect Google Drive.'),{status:401});
}

export async function disconnectDrive(config,{fetchImpl=fetch}={}) {
 if(config?.auth!=='oauth')return;
 const response=await fetchImpl(oauthOrigin+'/session/disconnect',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
  headers:{Authorization:'Bearer '+config.sessionToken},signal:AbortSignal.timeout(10000)});
 if(!response.ok&&response.status!==401)throw new Error('The server could not confirm disconnection. The connection will expire automatically.');
}
