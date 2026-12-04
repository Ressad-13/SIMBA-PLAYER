// Stockage local des titres importés (fichiers audio compris) dans IndexedDB.
const DB_NAME = 'simba-player';
const STORE = 'tracks';
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function run(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const allTracks = () => run('readonly', (s) => s.getAll());
export const putTrack = (track) => run('readwrite', (s) => s.put(track));
export const deleteTrack = (id) => run('readwrite', (s) => s.delete(id));
