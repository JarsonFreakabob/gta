import test from 'node:test';
import assert from 'node:assert/strict';
const auth=await import('../server-auth.mjs').catch(error=>{if(error.code==='ERR_MODULE_NOT_FOUND')return {};throw error;});
const session=()=>({sessionToken:'s'.repeat(43),expiresAt:Date.now()+6*3600000,folderId:'root'});
test('server login sends password only in POST body and returns only the scoped connection',async()=>{
 assert.equal(typeof auth.beginServerSession,'function');
 const data=session();
 const config=await auth.beginServerSession('test password',{fetchImpl:async(url,init)=>{
  assert.equal(url,'https://72.80.69.98:19191/assets/v1/session');assert.equal(init.method,'POST');
  assert.equal(init.credentials,'omit');assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');
  assert.deepEqual(JSON.parse(init.body),{password:'test password'});return Response.json({...data,password:'must not persist'});
 }});
 assert.deepEqual(config,{auth:'server',...data});
});
test('server login rejects wrong passwords, malformed or expired connections without exposing the password',async()=>{
 assert.equal(typeof auth.beginServerSession,'function');
 await assert.rejects(()=>auth.beginServerSession('',{fetchImpl:()=>assert.fail('empty password request')}),/password/i);
 for(const response of [new Response(null,{status:401}),new Response(null,{status:429}),Response.json({...session(),expiresAt:Date.now()-1}),Response.json({...session(),folderId:'other'}),Response.json({...session(),sessionToken:'bad'})]){
  await assert.rejects(()=>auth.beginServerSession('private password',{fetchImpl:async()=>response}),error=>{assert.doesNotMatch(error.message,/private password|Google/);return true});
 }
});
test('server expiry is checked before using cached assets and disconnect invalidates the bearer',async()=>{
 assert.equal(typeof auth.assertServerSession,'function');
 assert.throws(()=>auth.assertServerSession({auth:'server',...session(),expiresAt:0}),error=>error.status===401&&/server/i.test(error.message));
 assert.doesNotThrow(()=>auth.assertServerSession({auth:'server',...session()}));
 await auth.disconnectServer({auth:'server',...session()},{fetchImpl:async(url,init)=>{
  assert.equal(url,'https://72.80.69.98:19191/assets/v1/disconnect');assert.equal(init.method,'POST');
  assert.equal(init.headers.Authorization,'Bearer '+'s'.repeat(43));return new Response(null,{status:204});
 }});
});
