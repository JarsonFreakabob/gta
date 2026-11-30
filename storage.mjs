// Namespace the database by deployment path so multiple Pages repositories do not share a mount.
const name = 'gta-local-folder:' + new URL('.', import.meta.url).pathname;
function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('mounts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function readMount() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('mounts');
    const request = tx.objectStore('mounts').get('active');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    tx.oncomplete = () => db.close();
    tx.onabort = () => { db.close(); reject(tx.error); };
  });
}
export async function saveMount(value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('mounts', 'readwrite');
    const store = tx.objectStore('mounts');
    if (value) store.put(value, 'active'); else store.delete('active');
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
