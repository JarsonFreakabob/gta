import test from 'node:test';import assert from 'node:assert/strict';import {validateRelay,loadRelay} from '../relay-config.mjs';
test('direct relay accepts only the fixed IP TLS port and exact relay path',()=>{
 assert.equal(validateRelay('wss://72.80.69.98:19191/relay'),'wss://72.80.69.98:19191/relay');
 for(const url of ['ws://72.80.69.98:19191/relay','wss://72.80.69.99:19191/relay','wss://72.80.69.98/relay','wss://72.80.69.98:19192/relay','wss://72.80.69.98:19191/relay/','wss://72.80.69.98:19191/relay?token=x','wss://user@72.80.69.98:19191/relay'])assert.throws(()=>validateRelay(url));
});
test('only generated Cloudflare WSS relay URLs accepted',()=>{assert.equal(validateRelay('wss://example-tunnel.trycloudflare.com/relay'),'wss://example-tunnel.trycloudflare.com/relay');for(const x of ['ws://x.trycloudflare.com/relay','wss://evil.example/relay','wss://x.trycloudflare.com.evil.example/relay','wss://x.trycloudflare.com:444/relay','wss://user:pass@x.trycloudflare.com/relay'])assert.throws(()=>validateRelay(x));});
test('reloads relay address without cached responses',async()=>{let count=0;const fetcher=async(_,options)=>{assert.equal(options.cache,'no-store');count++;return Response.json({url:`wss://server-${count}.trycloudflare.com/relay`})};assert.notEqual(await loadRelay(fetcher),await loadRelay(fetcher));});
