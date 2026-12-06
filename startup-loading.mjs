// This cache is deliberately separate from mounts, OPFS and game saves.
export function startupCacheDatabaseName(scope = new URL('.', import.meta.url).pathname) {
 return 'gta-startup-chunks:' + scope;
}

export async function clearStartupCache(databaseName = startupCacheDatabaseName()) {
 return createStartupLoader({cache:true,databaseName}).clear();
}

// Keep this function self-contained: the worker patch embeds its source, without imports.
export function createStartupLoader(options = {}, environment = {}) {
 const BLOCK=262144, BUDGET=32*1048576;
 const now=environment.now || Date.now;
 const crypto=environment.crypto || globalThis.crypto;
 const timeout=environment.ioTimeoutMs || 1500;
 const limit=Math.min(1073741824,environment.cacheLimitBytes || 1073741824);
 let dbPromise,namespacePromise,diskFailed=false,stamp=0;
 const valid=()=>options.expiresAt==null || now()<Number(options.expiresAt);
 function stampNow(){return stamp=Math.max(stamp+1,now());}
 function open() {
  if(dbPromise)return dbPromise;
  dbPromise=new Promise((resolve,reject)=>{
   const idb=environment.indexedDB || globalThis.indexedDB;
   if(!idb || !options.databaseName){reject(Error('Cache unavailable'));return;}
   let finished=false;
   const timer=setTimeout(()=>{finished=true;reject(Error('Cache open timed out'));},timeout);
   let request;
   try{request=idb.open(options.databaseName,1);}catch(error){clearTimeout(timer);reject(error);return;}
   request.onupgradeneeded=()=>{
    const db=request.result;
    if(!db.objectStoreNames.contains('blocks')){
     const store=db.createObjectStore('blocks',{keyPath:'key'});store.createIndex('used','used');
    }
    if(!db.objectStoreNames.contains('meta'))db.createObjectStore('meta',{keyPath:'key'});
   };
   request.onerror=()=>{clearTimeout(timer);reject(request.error);};
   request.onblocked=()=>{clearTimeout(timer);finished=true;reject(Error('Cache upgrade blocked'));};
   request.onsuccess=()=>{
    clearTimeout(timer);const db=request.result;
    if(finished){db.close();return;}
    db.onversionchange=()=>db.close();resolve(db);
   };
  });
  return dbPromise;
 }
 async function transaction(work) {
  const db=await open();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction(['blocks','meta'],'readwrite');let result;
   const timer=setTimeout(()=>{try{tx.abort();}catch{}reject(Error('Cache operation timed out'));},timeout);
   tx.oncomplete=()=>{clearTimeout(timer);resolve(result);};
   tx.onerror=tx.onabort=()=>{clearTimeout(timer);reject(tx.error || Error('Cache transaction aborted'));};
   try{work(tx.objectStore('blocks'),tx.objectStore('meta'),value=>{result=value;});}
   catch(error){try{tx.abort();}catch{}clearTimeout(timer);reject(error);}
  });
 }
 function namespace() {
  if(!namespacePromise)namespacePromise=(async()=>{
   if(!options.namespace || !options.manifest)throw Error('Cache namespace unavailable');
   const bytes=new TextEncoder().encode(JSON.stringify(options.manifest));
   const hash=await crypto.subtle.digest('SHA-256',bytes);
   return options.namespace+'|'+Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
  })();
  return namespacePromise;
 }
 function lookup(key,length) {
  return transaction((blocks,meta,done)=>{
   const a=blocks.get(key),b=meta.get('state');let ready=0;
   const finish=()=>{
    if(++ready!==2)return;
    const state=b.result || {key:'state',total:0,epoch:0},entry=a.result;
    let bytes=null;
    if(entry && entry.data instanceof Uint8Array && entry.data.byteLength===length && entry.size===length){
     bytes=entry.data;entry.used=stampNow();blocks.put(entry);
    }
    done({bytes,epoch:state.epoch});
   };a.onsuccess=b.onsuccess=finish;
  });
 }
 function save(key,data,epoch) {
  return transaction((blocks,meta)=>{
   const a=blocks.get(key),b=meta.get('state');let ready=0;
   const finish=()=>{
    if(++ready!==2)return;
    const state=b.result || {key:'state',total:0,epoch:0};
    // A clear during the network fetch invalidates its eventual cache write.
    if(state.epoch!==epoch)return;
    state.total=Math.max(0,state.total-(a.result?.size || 0))+data.byteLength;
    blocks.put({key,data,size:data.byteLength,used:stampNow()});
    if(state.total<=limit){meta.put(state);return;}
    const cursor=blocks.index('used').openCursor();
    cursor.onsuccess=()=>{
     const item=cursor.result;
     if(state.total>limit && item){state.total=Math.max(0,state.total-item.value.size);item.delete();item.continue();}
     else meta.put(state);
    };
   };a.onsuccess=b.onsuccess=finish;
  });
 }
 async function readBlock(path,block,length,network) {
  let key,epoch;
  if(options.cache && !diskFailed && valid()) {
   try{
    key=JSON.stringify([await namespace(),path,block,length]);
    if(valid()){
     const hit=await lookup(key,length);epoch=hit.epoch;
     if(hit.bytes && valid())return hit.bytes;
    }
   }catch{diskFailed=true;}
  }
  const data=await network();
  if(options.cache && !diskFailed && key && epoch!==undefined && valid() && data instanceof Uint8Array && data.byteLength===length) {
   try{await save(key,data,epoch);}catch{diskFailed=true;}
  }
  return data;
 }
 async function prefetch(name) {
  if(!options.fast || !name || !valid())return;
  try{
   const set=await environment.fetchBootset(name);
   if(!Array.isArray(set))return;
   const tasks=[],seen=new Set();let reserved=0;
   outer:for(const entry of set){
    if(!Array.isArray(entry) || !Array.isArray(entry[1]))continue;
    const id=environment.pathIndex.get(entry[0]),file=environment.files[id];
    if(!file || !Number.isSafeInteger(file.size) || file.size<=0 || file.resourcePatch)continue;
    const headerOnly=file.size>BLOCK && file.path.endsWith('.rpf') && entry[1].every(range =>
      Array.isArray(range) && range.length===2 && Number.isSafeInteger(range[0]) && Number.isSafeInteger(range[1]) &&
      range[0]>=0 && range[0]<=range[1] && range[1]<16384);
    for(const range of entry[1]){
     if(!Array.isArray(range))continue;
     const [start,end]=range;
     if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||start>=file.size)continue;
     const last=Math.floor(Math.min(end,file.size-1)/BLOCK);
     for(let block=Math.floor(start/BLOCK);block<=last;block++){
      const key=id+':'+block;if(seen.has(key))continue;
      // Reserve full blocks even for short tails, bounding both work and memory.
      if(reserved+BLOCK>BUDGET)break outer;
      seen.add(key);reserved+=BLOCK;tasks.push([id,block,headerOnly]);
     }
    }
   }
   let next=0;
   const lane=async()=>{while(next<tasks.length && valid()){const [id,block,headerOnly]=tasks[next++];try{await environment.readBlock(id,block,headerOnly);}catch{}}};
   await Promise.all([lane(),lane()]);
  }catch{} // Speculation is always optional, including malformed/missing bootsets.
 }
 async function clear() {
  try{
   await transaction((blocks,meta)=>{
    const request=meta.get('state');request.onsuccess=()=>{
     blocks.clear();meta.put({key:'state',total:0,epoch:(request.result?.epoch || 0)+1});
    };
   });
  }finally{if(dbPromise)try{(await dbPromise).close();}catch{}}
 }
 return {readBlock,prefetch,clear};
}
