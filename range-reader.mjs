// One instance per connected Drive mount. Completed bytes are memory-only and
// discarded on reconnect/SW restart; no speculative archive downloads.
export function createRangeReader(fetchRange, {
  maxBytes=16*1024*1024, maxEntries=128, concurrency=4,
  maxRange=4*1024*1024, maxGap=16*1024,
}={}) {
  const cache=new Map(), pending=new Set(), waiting=[];
  let bytes=0,active=0,scheduled=false;
  const covers=(entry,key,start,end)=>entry.key===key&&entry.start<=start&&entry.end>=end;
  function remember(job,data) {
    if(data.byteLength>maxBytes)return;
    cache.set(job,data);bytes+=data.byteLength;
    while(bytes>maxBytes||cache.size>maxEntries){const oldest=cache.keys().next().value;bytes-=cache.get(oldest).byteLength;cache.delete(oldest)}
  }
  function pump() {
    while(active<concurrency&&waiting.length){
      const job=waiting.shift();active++;
      Promise.resolve().then(()=>fetchRange(job.key,job.start,job.end)).then(data=>{
        if(!(data instanceof Uint8Array)||data.byteLength!==job.end-job.start)throw new Error('Invalid downloaded range length');
        remember(job,data);job.resolve(data);
      }).catch(job.reject).finally(()=>{pending.delete(job);active--;pump()});
    }
  }
  function flush() {
    scheduled=false;
    const groups=new Map();
    for(const job of pending)if(!job.queued){const list=groups.get(job.key)||[];list.push(job);groups.set(job.key,list)}
    for(const list of groups.values()){
      list.sort((a,b)=>a.start-b.start);
      let merged;
      for(const job of list){
        if(merged&&job.start<=merged.end+maxGap&&Math.max(merged.end,job.end)-merged.start<=maxRange){
          merged.end=Math.max(merged.end,job.end);pending.delete(job);
          const target=merged;
          target.promise.then(data=>job.resolve(data.slice(job.start-target.start,job.end-target.start)),job.reject);
        }else{merged=job;job.queued=true;waiting.push(job)}
      }
    }
    pump();
  }
  return function read(key,start,end){
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||end-start>maxRange)return Promise.reject(new Error('Invalid requested range'));
    if(end===start)return Promise.resolve(new Uint8Array());
    for(const [entry,data] of cache)if(covers(entry,key,start,end)){
      cache.delete(entry);cache.set(entry,data);return Promise.resolve(data.slice(start-entry.start,end-entry.start));
    }
    for(const job of pending)if(covers(job,key,start,end))return job.promise.then(data=>data.slice(start-job.start,end-job.start));
    const job={key,start,end,queued:false};
    job.promise=new Promise((resolve,reject)=>{job.resolve=resolve;job.reject=reject});pending.add(job);
    if(!scheduled){scheduled=true;queueMicrotask(flush)}
    return job.promise.then(data=>data.slice(0,end-start));
  };
}
