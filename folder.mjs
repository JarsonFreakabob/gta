export async function fileAt(root, path) {
  const parts=path.split('/');
  for(const part of parts.slice(0,-1)) root=await root.getDirectoryHandle(part);
  return (await root.getFileHandle(parts.at(-1))).getFile();
}
export async function findRoot(chosen) {
  for(const path of ['', 'playgta5.com','mirror/playgta5.com','GrandV-assets/mirror/playgta5.com','mirror/mirror/playgta5.com']) {
    try {
      let root=chosen;
      for(const part of path.split('/').filter(Boolean)) root=await root.getDirectoryHandle(part);
      await root.getFileHandle('index.html'); await root.getDirectoryHandle('b'); await root.getDirectoryHandle('data');
      return root;
    } catch(error) {if(!['NotFoundError','TypeMismatchError'].includes(error.name)) throw error;}
  }
  throw new Error('Choose GrandV-assets, its parent gta folder, or the inner mirror/playgta5.com folder.');
}
export async function inspectRoot(root) {
  const rootNames=[]; for await(const name of root.keys()) rootNames.push(name);
  const gamePage=rootNames.includes('game.html')?'game.html':'index.html';
  const page=await fileAt(root,gamePage);
  if(page.size>5*1024*1024) throw new Error('Unexpectedly large game page.');
  const html=await page.text(), build=html.match(/\/b\/([a-zA-Z0-9_-]+)/)?.[1];
  if(!build) throw new Error('Cannot identify the browser engine in '+gamePage+'.');
  const prefix=`b/${build}/`;
  const loader=await (await fileAt(root,prefix+'loader.js')).text();
  const required=['loader.js','io_worker.js','wgpu_worker.js','game.js','game.wasm'];
  const movie=loader.includes('loader.movie.js');
  if(movie) required.push('loader.movie.js','game.movie.js','game.movie.wasm');
  for(const filename of required) {
    let file;
    try {file=await fileAt(root,prefix+filename);} catch(error) {throw new Error(`Missing ${filename.includes('movie')?'Story runtime':'engine'} file: ${prefix+filename}`);}
    if(!file.size) throw new Error('Empty engine file: '+filename);
    if(filename.endsWith('.wasm') && new Uint8Array(await file.slice(0,4).arrayBuffer()).join(',')!=='0,97,115,109') throw new Error('Invalid WebAssembly file: '+filename);
  }
  const manifestFile=await fileAt(root,'data/manifest.json');
  const manifest=JSON.parse(await manifestFile.text());
  const archivePath='x64/levels/gta5/script/script.rpf';
  const entry=manifest.files?.find(item=>item[0]===archivePath);
  if(entry) {
    const expected=entry[1];
    for(let attempt=1;attempt<=2;attempt++) {
      const archive=await fileAt(root,'data/'+archivePath);
      if(archive.size!==expected) throw new Error(`Archive access check failed (${attempt}/2): ${archivePath}. Manifest: ${expected} bytes; browser: ${archive.size} bytes. The selected folder does not expose the expected file. This alone does not identify Google Drive as the cause. Try the same folder copied to USB or Downloads.`);
      for(const offset of [0,Math.max(0,expected-4096)]) {
        const wanted=Math.min(4096,expected-offset);
        const bytes=await archive.slice(offset,offset+wanted).arrayBuffer();
        if(bytes.byteLength!==wanted)throw new Error(`Archive access check failed: ${archivePath}, offset ${offset}, expected ${wanted} bytes, read ${bytes.byteLength}. Compare with a USB or Downloads copy.`);
      }
    }
  }
  let bcFallback = false;
  try {
    const helper=await fileAt(root,prefix+'bc_fallback.js');
    const decoder=await fileAt(root,prefix+'bc_decoder.wasm');
    const gpu=await (await fileAt(root,prefix+'wgpu_worker.js')).text();
    bcFallback=helper.size>0 && gpu.includes('bc_fallback.js') && new Uint8Array(await decoder.slice(0,4).arrayBuffer()).join(',')==='0,97,115,109';
  } catch(error) { if(error.name!=='NotFoundError') throw error; }
  return {gamePage,entryPage:gamePage==='game.html' && rootNames.includes('launcher.html')?'launcher.html':gamePage,build,rootNames,movie,bcFallback};
}
