// db.js: scripts, takes and settings, kept on this device only (IndexedDB).
// A take is saved in small pieces while it records, so a crash or a phone call does not lose it.

let db = null;
const done = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

export async function openStore() {
  const request = indexedDB.open('eyeline', 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('scripts', { keyPath: 'id' });
    request.result.createObjectStore('takes', { keyPath: 'id' });
    request.result.createObjectStore('pieces', { keyPath: ['take', 'part', 'n'] });
    request.result.createObjectStore('meta', { keyPath: 'key' });
  };
  db = await done(request);
  db.onversionchange = () => db.close();
}

/** Runs work on some stores and resolves once everything is really saved. */
function change(names, work) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error('Not saved'));
    work(...names.map((name) => tx.objectStore(name)));
  });
}
const read = (name, work) => done(work(db.transaction(name).objectStore(name)));
const piecesOf = (id, from = 0, to = Infinity) => IDBKeyRange.bound([id, from, 0], [id, to, Infinity]);

export const allScripts = async () => (await read('scripts', (s) => s.getAll())).sort((a, b) => b.updated - a.updated);
export const getScript = (id) => read('scripts', (s) => s.get(id));
export const putScript = (script) => change(['scripts'], (s) => s.put(script));
export const deleteScript = (id) => change(['scripts'], (s) => s.delete(id));

export const allTakes = async () => (await read('takes', (s) => s.getAll())).sort((a, b) => b.at - a.at);
export const getTake = (id) => read('takes', (s) => s.get(id));
export const putTake = (take) => change(['takes'], (s) => s.put(take));
export const putPiece = (take, part, n, blob) => change(['pieces'], (s) => s.put({ take, part, n, blob }));
export const deleteTake = (id) => change(['takes', 'pieces'], (t, p) => { t.delete(id); p.delete(piecesOf(id)); });
/** One piece of a recording as a video. */
export async function videoOf(take, part) {
  const pieces = await read('pieces', (s) => s.getAll(piecesOf(take.id, part, part)));
  return new Blob(pieces.map((piece) => piece.blob), { type: take.mime.split(';')[0] });
}
/** Finishes a recording that was cut off: keeps the parts that really have video. */
export async function recover(take) {
  const parts = [];
  for (const [i, part] of take.parts.entries()) {
    const { size } = await videoOf(take, i);
    if (size) parts.push({ ...part, bytes: size });
  }
  if (!parts.length) { await deleteTake(take.id); return null; }
  const whole = { ...take, parts, done: true, recovered: true };
  await putTake(whole);
  return whole;
}

export const getMeta = async (key) => (await read('meta', (s) => s.get(key)))?.value;
export const setMeta = (key, value) => change(['meta'], (s) => s.put({ key, value }));
