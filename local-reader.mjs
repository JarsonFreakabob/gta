import {pathParts} from './core.mjs?v=16';
// Cache only handles, never archive contents. File snapshots stay fresh per request.
export function createLocalReader(root,{concurrency=4,maxHandles=256}={}) {
 const handles=new Map(), queue=[]; let active=0;
 function cached(key,open){
  if(handles.has(key)){const value=handles.get(key);handles.delete(key);handles.set(key,value);return value;}
  const value=Promise.resolve().then(open);handles.set(key,value);
  while(handles.size>maxHandles)handles.delete(handles.keys().next().value);
  value.catch(()=>{if(handles.get(key)===value)handles.delete(key)});return value;
 }
 async function lookup(path){
  const parts=pathParts(path);let directory=root, prefix='';
  for(const part of parts.slice(0,-1)){prefix+=part+'/';const parent=directory;directory=await cached('d:'+prefix,()=>parent.getDirectoryHandle(part));}
  const key='f:'+parts.join('/');
  const handle=await cached(key,()=>directory.getFileHandle(parts.at(-1)));
  try{return await handle.getFile()}catch(error){handles.delete(key);throw error}
 }
 function pump(){while(active<concurrency&&queue.length){const {path,resolve,reject}=queue.shift();active++;lookup(path).then(resolve,reject).finally(()=>{active--;pump()});}}
 return path=>new Promise((resolve,reject)=>{queue.push({path,resolve,reject});pump()});
}
