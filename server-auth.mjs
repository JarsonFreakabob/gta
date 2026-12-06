export const serverOrigin='https://72.80.69.98:19191';
const bearer=/^[A-Za-z0-9_-]{32,128}$/;
export function assertServerSession(config) {
 if(config?.auth==='server'&&(!bearer.test(config.sessionToken)||!Number.isFinite(config.expiresAt)||config.expiresAt<=Date.now()))
  throw Object.assign(new Error('Server connection expired. Return to the launcher and enter the server password to reconnect.'),{status:401});
}
export async function beginServerSession(password,{fetchImpl=fetch}={}) {
 if(typeof password!=='string'||!password)throw new Error('Enter the server password.');
 let response;
 try {
  response=await fetchImpl(serverOrigin+'/assets/v1/session',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
   headers:{'Content-Type':'application/json'},body:JSON.stringify({password}),signal:AbortSignal.timeout(20000)});
 } catch {throw new Error('Could not reach the game server. Check your connection and that the server is online.');}
 if(!response.ok)throw new Error(response.status===401?'The server password was not accepted. Try again.':response.status===429?'Too many server connection attempts. Wait before retrying.':'The game server could not connect. Try again later.');
 let data;try{data=await response.json();}catch{throw new Error('The game server returned an invalid connection. Please reconnect.');}
 if(!data||!bearer.test(data.sessionToken)||!Number.isFinite(data.expiresAt)||data.expiresAt<=Date.now()||data.expiresAt>Date.now()+6*3600000+60000||data.folderId!=='root')throw new Error('The game server returned an invalid connection. Please reconnect.');
 return {auth:'server',sessionToken:data.sessionToken,expiresAt:data.expiresAt,folderId:'root'};
}
export async function disconnectServer(config,{fetchImpl=fetch}={}) {
 if(config?.auth!=='server')return;
 const response=await fetchImpl(serverOrigin+'/assets/v1/disconnect',{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
  headers:{Authorization:'Bearer '+config.sessionToken},signal:AbortSignal.timeout(10000)});
 if(!response.ok&&response.status!==401)throw new Error('The game server could not confirm disconnection. The connection will expire automatically.');
}
