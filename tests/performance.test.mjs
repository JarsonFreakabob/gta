import test from 'node:test';
import assert from 'node:assert/strict';
import {launchSettings} from '../performance.mjs';
test('render scale overrides switch to native size so scale takes effect',()=>{
 const q=launchSettings('fps=30&res=640x360&cores=2',{render:'scale:0.25',cores:'4',texturequality:'0',drawdistance:'100'});
 assert.equal(q.get('res'),'native');assert.equal(q.get('scale'),'0.25');assert.equal(q.get('fps'),'60');assert.equal(q.get('cores'),'4');
});
test('explicit resolution uses full scale and invalid advanced values cannot leak into URL',()=>{
 const q=launchSettings('fps=60&scale=0.25',{render:'960x540',cores:'999',drawdistance:'bad',anything:'secret'});
 assert.equal(q.get('res'),'960x540');assert.equal(q.get('scale'),'1');assert.equal(q.has('cores'),false);assert.equal(q.has('anything'),false);
});
test('empty overrides preserve the selected preset',()=>{
 assert.equal(launchSettings('fps=60&cores=2&res=640x360',{cores:''}).get('cores'),'2');
});
