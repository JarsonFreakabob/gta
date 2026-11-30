import test from 'node:test';
import assert from 'node:assert/strict';
import {texturePolicy} from '../textures.mjs';
test('Auto permits existing decoder without hardware BC',()=>{
  assert.deepEqual(texturePolicy(false,true,'auto'),{allowed:true,fallback:true});
});
test('Auto prefers native BC while force selects the decoder',()=>{
  assert.deepEqual(texturePolicy(true,true,'auto'),{allowed:true,fallback:false});
  assert.deepEqual(texturePolicy(true,true,'force'),{allowed:true,fallback:true});
});
test('required hardware and unavailable decoder remain blocked',()=>{
  assert.equal(texturePolicy(false,true,'off').allowed,false);
  assert.equal(texturePolicy(false,false,'auto').allowed,false);
  assert.equal(texturePolicy(true,false,'force').allowed,false);
  assert.equal(texturePolicy(true,false,'auto').allowed,true);
});
