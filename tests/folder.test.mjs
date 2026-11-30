import test from 'node:test';
import assert from 'node:assert/strict';
import {findRoot, inspectRoot} from '../folder.mjs';
function directory(files, prefix='') {
  return {name:prefix.split('/').filter(Boolean).at(-1)||'root',
    async getDirectoryHandle(name) {
      const next=prefix+name+'/';
      if (!Object.keys(files).some(path=>path.startsWith(next))) throw new DOMException('Missing directory','NotFoundError');
      return directory(files,next);
    },
    async getFileHandle(name) {
      if (!(prefix+name in files)) throw new DOMException('Missing file','NotFoundError');
      return {getFile:async()=>new Blob([files[prefix+name]])};
    },
    async *keys() { yield* new Set(Object.keys(files).filter(path=>path.startsWith(prefix)).map(path=>path.slice(prefix.length).split('/')[0])); },
  };
}
function assets(modern=false) {
  const files={'index.html':modern?'location.replace("launcher.html")':"const BASE='/b/test';",'data/manifest.json':'{}'};
  for(const name of ['loader.js','io_worker.js','wgpu_worker.js','game.js']) files['b/test/'+name]='// engine';
  files['b/test/game.wasm']=new Uint8Array([0,97,115,109,1,0,0,0]);
  if(modern){files['game.html']="const BASE='/b/test';";files['launcher.html']='<h1>GrandV</h1>';}
  return files;
}
test('legacy index and modern redirect identify the real engine document',async()=>{
  assert.equal((await inspectRoot(directory(assets()))).gamePage,'index.html');
  const info=await inspectRoot(directory(assets(true)));
  assert.equal(info.gamePage,'game.html');
  assert.equal(info.entryPage,'launcher.html');
  assert.ok(info.rootNames.includes('launcher.html'));
});
test('selecting gta parent, GrandV-assets, or inner game folder resolves same root',async()=>{
  const files=Object.fromEntries(Object.entries(assets(true)).map(([path,value])=>['GrandV-assets/mirror/playgta5.com/'+path,value]));
  const parent=directory(files);
  assert.equal((await findRoot(parent)).name,'playgta5.com');
  assert.equal((await findRoot(await parent.getDirectoryHandle('GrandV-assets'))).name,'playgta5.com');
});
test('modern movie loader requires the story runtime',async()=>{
  const files=assets(true);files['b/test/loader.js']="importScripts(B+'/loader.movie.js');";
  await assert.rejects(()=>inspectRoot(directory(files)),/story|Story/);
});
