import test from 'node:test';
import assert from 'node:assert/strict';
const module = await import('../drive-config.mjs').catch(error=>{if(error.code!=='ERR_MODULE_NOT_FOUND')throw error;return {}});
test('loads the deployed site key without a stale cached response',async()=>{
 assert.equal(typeof module.loadDriveConfig,'function');
 const config=await module.loadDriveConfig({fetchImpl:async(url,options)=>{
   assert.match(String(url),/\/drive-config\.json$/);
   assert.equal(options.cache,'no-store');
   assert.equal(options.redirect,'error');
   return Response.json({apiKey:'  site-owned-key  '});
 }});
 assert.deepEqual(config,{apiKey:'site-owned-key'});
});
test('missing config supports local-only development and malformed config cannot become a key',async()=>{
 assert.equal(typeof module.loadDriveConfig,'function');
 assert.equal(await module.loadDriveConfig({fetchImpl:async()=>new Response(null,{status:404})}),null);
 for(const body of [{}, {apiKey:''},{apiKey:12},{apiKey:'key\nwrong'},[]]){
   await assert.rejects(()=>module.loadDriveConfig({fetchImpl:async()=>Response.json(body)}));
 }
 await assert.rejects(()=>module.loadDriveConfig({fetchImpl:async()=>new Response(null,{status:500})}));
});
