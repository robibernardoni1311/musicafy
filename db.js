// db.js — archivio locale (IndexedDB): brani, file audio, copertine, playlist

const DB_NAME = 'musica';
const VERSION = 1;
let dbp = null;

export function openDB() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, VERSION);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
        if (!db.objectStoreNames.contains('covers')) db.createObjectStore('covers');
        if (!db.objectStoreNames.contains('playlists')) db.createObjectStore('playlists', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      r.onsuccess = () => {
        const db = r.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
      r.onerror = () => reject(r.error);
      r.onblocked = () => reject(new Error('Database bloccato: chiudi le altre finestre dell\'app'));
    });
  }
  return dbp;
}

const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = tx => new Promise((res, rej) => {
  tx.oncomplete = () => res();
  tx.onerror = () => rej(tx.error);
  tx.onabort = () => rej(tx.error || new Error('Operazione annullata'));
});

export async function get(store, key) {
  const db = await openDB();
  return req(db.transaction(store).objectStore(store).get(key));
}
export async function getAll(store) {
  const db = await openDB();
  return req(db.transaction(store).objectStore(store).getAll());
}
export async function getAllKeys(store) {
  const db = await openDB();
  return req(db.transaction(store).objectStore(store).getAllKeys());
}
export async function put(store, value, key) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  key === undefined ? tx.objectStore(store).put(value) : tx.objectStore(store).put(value, key);
  return done(tx);
}
export async function putMany(store, values) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  const os = tx.objectStore(store);
  for (const v of values) os.put(v);
  return done(tx);
}
export async function del(store, key) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(key);
  return done(tx);
}

/** Salva brano + file audio + (eventuale) copertina in un'unica operazione. */
export async function addTrack(track, blob, cover) {
  const db = await openDB();
  const tx = db.transaction(['tracks', 'files', 'covers'], 'readwrite');
  tx.objectStore('files').put(blob, track.id);
  if (cover) tx.objectStore('covers').put(cover.blob, cover.id);
  tx.objectStore('tracks').put(track);
  return done(tx);
}

export async function removeTrack(id, coverIdToDelete) {
  const db = await openDB();
  const tx = db.transaction(['tracks', 'files', 'covers'], 'readwrite');
  tx.objectStore('tracks').delete(id);
  tx.objectStore('files').delete(id);
  if (coverIdToDelete) tx.objectStore('covers').delete(coverIdToDelete);
  return done(tx);
}

export async function clearAll() {
  const db = await openDB();
  const names = ['tracks', 'files', 'covers', 'playlists', 'meta'];
  const tx = db.transaction(names, 'readwrite');
  for (const n of names) tx.objectStore(n).clear();
  return done(tx);
}
