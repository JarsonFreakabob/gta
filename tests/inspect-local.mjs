// Read-only validation against a real installed asset folder. No assets are modified.
import fs from 'node:fs/promises';
import path from 'node:path';
import {findRoot,inspectRoot} from '../folder.mjs';
function directory(location){
  return {name:path.basename(location),
    async *keys(){yield* await fs.readdir(location);},
    async getDirectoryHandle(name){
      const next=path.join(location,name);
      try{if(!(await fs.stat(next)).isDirectory())throw new Error();}catch{throw new DOMException('Missing directory','NotFoundError');}
      return directory(next);
    },
    async getFileHandle(name){
      const filename=path.join(location,name);let stat;
      try{stat=await fs.stat(filename);if(!stat.isFile())throw new Error();}catch{throw new DOMException('Missing file','NotFoundError');}
      return {getFile:async()=>({size:stat.size,text:()=>fs.readFile(filename,'utf8'),slice(start,end){return {async arrayBuffer(){const file=await fs.open(filename,'r');try{const bytes=Buffer.alloc(Math.max(0,Math.min(end,stat.size)-start));await file.read(bytes,0,bytes.length,start);return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length);}finally{await file.close();}}};}})};
    },
  };
}
if(!process.argv[2])throw new Error('Usage: node tests/inspect-local.mjs <asset folder>');
const root=await findRoot(directory(path.resolve(process.argv[2])));
const info=await inspectRoot(root);
console.log(JSON.stringify({folder:root.name,...info},null,2));
