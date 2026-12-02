import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('8 GB Chromebook default explicitly limits render size, workers and graphics memory settings',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const value=html.match(/<select id="preset"><option value="([^"]+)"/)[1];
 const q=new URLSearchParams(value.replaceAll('&amp;','&'));
 for(const [key,expected] of Object.entries({res:'640x360',fps:'60',low:'1',cores:'2',shadows:'0',texturequality:'0',pedvariety:'0',vehiclevariety:'0',drawdistance:'200',postfx:'0',ssao:'0',dof:'0',flightstreaming:'0'}))assert.equal(q.get(key),expected,key);
 assert.match(html,/Chromebook 8 GB/);
 assert.match(html,/value="auto">Auto/);
});
