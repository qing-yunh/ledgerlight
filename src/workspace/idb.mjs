
export const DB_NAME = 'ledgerlight-workspace';
export const DB_VERSION = 1;
const STORES = ['meta', 'commands', 'events'];

const request = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

export async function openStore({ indexedDB = globalThis.indexedDB, onVersionChange = () => {} } = {}) {
  if (!indexedDB) throw new Error('this browser does not allow pages to store data');
  const open = indexedDB.open(DB_NAME, DB_VERSION);
  open.onupgradeneeded = () => {
    const db = open.result;
    if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    if (!db.objectStoreNames.contains('commands')) db.createObjectStore('commands', { keyPath: 'command_id' });
    if (!db.objectStoreNames.contains('events')) db.createObjectStore('events', { keyPath: 'seq' }).createIndex('command_part', ['command_id', 'part'], { unique: true });
  };
  const db = await new Promise((resolve, reject) => {
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error('another page is holding an older version of the workspace open'));
  });
  db.onversionchange = () => { db.close(); onVersionChange(); };

  return {
    transaction(mode, fn) {
      const tx = db.transaction(STORES, mode);
      const finished = new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve('complete');
        tx.onabort = () => resolve('abort');
        tx.onerror = e => { e.preventDefault(); };
      });
      const api = {
        get: (store, key) => request(tx.objectStore(store).get(key)),
        getAll: store => request(tx.objectStore(store).getAll()),
        add: (store, value, key) => request(key === undefined ? tx.objectStore(store).add(value) : tx.objectStore(store).add(value, key)),
        put: (store, value, key) => request(key === undefined ? tx.objectStore(store).put(value) : tx.objectStore(store).put(value, key)),
        clear: store => request(tx.objectStore(store).clear()),
      };
      return (async () => {
        let outcome;
        try {
          outcome = await fn(api);
        } catch (e) {
          try { tx.abort(); } catch {   }
          await finished;
          throw e;
        }
        if (outcome && outcome.abort === true) {
          try { tx.abort(); } catch {   }
          await finished;
          return outcome.result;
        }
        const end = await finished;
        if (end !== 'complete') throw new Error(tx.error ? `${tx.error.name}: ${tx.error.message}` : 'the browser did not save the change');
        return outcome;
      })();
    },
    close() { db.close(); },
  };
}

export function deleteWorkspaceDatabase({ indexedDB = globalThis.indexedDB } = {}) {
  return new Promise(resolve => {
    const r = indexedDB.deleteDatabase(DB_NAME);
    let settled = false;
    const end = v => { if (!settled) { settled = true; resolve(v); } };
    r.onsuccess = () => end({ status: 'deleted' });
    r.onerror = () => end({ status: 'failed', message: r.error ? r.error.message : 'unknown error' });
    r.onblocked = () => end({ status: 'blocked', message: 'close the other open pages of this site, then try again' });
  });
}
