import test from 'node:test';
import assert from 'node:assert/strict';
import {installFailureNotice} from '../failure-ui.mjs';
test('fatal worker and GPU errors remain visible after loading screen removal',()=>{
 const handlers={},nodes=[];
 const env={BroadcastChannel:class{constructor(name){this.name=name}addEventListener(_,fn){handlers[this.name]=fn}},document:{body:{append(node){nodes.push(node)}},createElement(){return {style:{},setAttribute(){}}}}};
 installFailureNotice(env);
 handlers['game-progress']({data:{pct:100}});assert.equal(nodes.length,0);
 handlers['game-progress']({data:{gpuLost:'device reset'}});assert.equal(nodes.length,1);assert.match(nodes[0].textContent,/device reset/);
 handlers['game-crash']({data:{text:'later error'}});assert.equal(nodes.length,1);assert.doesNotMatch(nodes[0].textContent,/later error/);
});
