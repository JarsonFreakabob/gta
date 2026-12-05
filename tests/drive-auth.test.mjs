import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {beginDriveSignIn,completeDriveSignIn,disconnectDrive,oauthOrigin} from '../drive-auth.mjs';
const memory=()=>{const data=new Map();return {getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}};
test('OAuth navigation uses a fixed server and keeps the verifier off the URL',async()=>{
 const storage=memory();let target;
 await beginDriveSignIn({folderId:'folder123',resourceKey:'resource123'},{storage,cryptoImpl:webcrypto,navigate:u=>target=new URL(u)});
 assert.equal(target.origin,oauthOrigin);assert.equal(target.pathname,'/connect');
 assert.equal(target.searchParams.get('folderId'),'folder123');assert.equal(target.searchParams.get('challenge').length,43);
 const state=JSON.parse(storage.getItem('gta-drive-oauth'));
 assert.ok(!target.href.includes(state.verifier));
 let cleared=false;
 const config=await completeDriveSignIn({hash:'#drive-code='+ 'c'.repeat(43),storage,clearHash:()=>cleared=true,fetchImpl:async(url,init)=>{
  assert.equal(cleared,true);assert.equal(url,oauthOrigin+'/session/exchange');assert.equal(init.credentials,'omit');
  assert.equal(JSON.parse(init.body).verifier,state.verifier);
  return Response.json({sessionToken:'s'.repeat(43),expiresAt:Date.now()+3600000,folderId:'folder123',resourceKey:'resource123'});
 }});
 assert.equal(config.auth,'oauth');assert.equal(config.apiKey,undefined);assert.equal(config.sessionToken,'s'.repeat(43));
 assert.equal(storage.getItem('gta-drive-oauth'),undefined);
});
test('OAuth callback rejects missing browser state and mismatched folder scope',async()=>{
 await assert.rejects(()=>completeDriveSignIn({hash:'#drive-code='+ 'c'.repeat(43),storage:memory(),clearHash(){}}),/Start|sign.in/i);
 const storage=memory();await beginDriveSignIn({folderId:'folder123'},{storage,cryptoImpl:webcrypto,navigate(){}});
 await assert.rejects(()=>completeDriveSignIn({hash:'#drive-code='+ 'c'.repeat(43),storage,clearHash(){},fetchImpl:async()=>Response.json({sessionToken:'s'.repeat(43),expiresAt:Date.now()+3600000,folderId:'different'})}),/connection/i);
});
test('disconnect sends only the folder connection bearer to the fixed server',async()=>{
 await disconnectDrive({auth:'oauth',sessionToken:'s'.repeat(43)},{fetchImpl:async(url,init)=>{
  assert.equal(url,oauthOrigin+'/session/disconnect');assert.equal(init.method,'POST');assert.equal(init.headers.Authorization,'Bearer '+'s'.repeat(43));
  return new Response(null,{status:204});
 }});
});
test('exchange network failures explain the server and local-network permission without exposing details',async()=>{
 for(const cause of [new TypeError('secret network details'),new DOMException('signal timed out','TimeoutError')]){
  const storage=memory();await beginDriveSignIn({folderId:'folder123'},{storage,cryptoImpl:webcrypto,navigate(){}});
  await assert.rejects(()=>completeDriveSignIn({hash:'#drive-code='+'c'.repeat(43),storage,clearHash(){},fetchImpl:async()=>{throw cause}}),error=>{
   assert.match(error.message,/1660/);assert.match(error.message,/Local network access/);assert.doesNotMatch(error.message,/secret network details|signal timed out/);return true;
  });
 }
});
