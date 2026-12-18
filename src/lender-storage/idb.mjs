
import { STATES } from '../lender/replay.mjs';
import { OPEN, applicationStatus } from '../lender/status.mjs';
import { load } from '../lender/workspace.mjs';
import { plainDataProblem } from '../lender/records.mjs';

export const WORKBENCH_NAMES = Object.freeze(['ledgerlight-wb-1', 'ledgerlight-wb-2', 'ledgerlight-wb-3']);
export const PRACTICE_NAME = 'ledgerlight-practice';
export const LEGACY_NAME = 'ledgerlight-workspace';
export const NAMES = Object.freeze([...WORKBENCH_NAMES, PRACTICE_NAME, LEGACY_NAME]);
export const STORE_NAMES = Object.freeze(['commands', 'drafts', 'events', 'meta']);
export const DB_VERSION = 1;

export const isName = name => typeof name === 'string' && NAMES.includes(name);

export function nameOf(kind, slot) {
  if (kind === 'workbench' && [1, 2, 3].includes(slot)) return WORKBENCH_NAMES[slot - 1];
  if (kind === 'practice' && slot === 0) return PRACTICE_NAME;
  throw new RangeError(`a ${String(kind)} workspace cannot use slot ${String(slot)}`);
}

const request = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const noStorage = () => new Error('this browser does not allow pages to store data');

function checkName(name) {
  if (!isName(name)) throw new RangeError(`${JSON.stringify(name)} is not a workspace name`);
}

export function openForRead(name, { indexedDB = globalThis.indexedDB } = {}) {
  checkName(name);
  if (!indexedDB) return Promise.reject(noStorage());
  return new Promise((resolve, reject) => {
    let missing = false;
    const r = indexedDB.open(name);
    r.onupgradeneeded = e => {
      if (e.oldVersion === 0) { missing = true; r.transaction.abort(); }
    };
    r.onsuccess = () => resolve({ status: 'open', db: r.result });
    r.onerror = e => {
      e.preventDefault?.();
      if (missing) resolve({ status: 'missing' }); else reject(r.error);
    };
  });
}

export function openForCreate(name, meta, { indexedDB = globalThis.indexedDB } = {}) {
  checkName(name);
  if (name === LEGACY_NAME) throw new RangeError('the workspace from an earlier version is never created here');
  if (!indexedDB) return Promise.reject(noStorage());
  return new Promise((resolve, reject) => {
    let created = false;
    const r = indexedDB.open(name, DB_VERSION);
    r.onupgradeneeded = e => {
      if (e.oldVersion !== 0) { r.transaction.abort(); return; }
      const db = r.result;
      db.createObjectStore('meta');
      db.createObjectStore('commands', { keyPath: 'command_id' });
      db.createObjectStore('events', { keyPath: 'seq' }).createIndex('command_part', ['command_id', 'part'], { unique: true });
      db.createObjectStore('drafts', { keyPath: ['application_id', 'form'] });
      r.transaction.objectStore('meta').put(meta, 'meta');
      created = true;
    };
    r.onsuccess = () => resolve({ status: created ? 'created' : 'existing', db: r.result });
    r.onerror = e => {
      e.preventDefault?.();
      if (r.error?.name === 'VersionError') resolve({ status: 'newer' }); else reject(r.error);
    };
  });
}

export const knownStructure = db => db.version === DB_VERSION && [...db.objectStoreNames].sort().join() === STORE_NAMES.join();

export function storeOver(db, { onVersionChange = () => {} } = {}) {
  db.onversionchange = () => { db.close(); onVersionChange(); };
  return {
    transaction(mode, fn) {
      const tx = db.transaction([...STORE_NAMES], mode);
      const finished = new Promise(resolve => {
        tx.oncomplete = () => resolve('complete');
        tx.onabort = () => resolve('abort');
        tx.onerror = e => { e.preventDefault(); };
      });
      const api = {
        get: (store, key) => request(tx.objectStore(store).get(key)),
        getAll: store => request(tx.objectStore(store).getAll()),
        add: (store, value, key) => request(key === undefined ? tx.objectStore(store).add(value) : tx.objectStore(store).add(value, key)),
        put: (store, value, key) => request(key === undefined ? tx.objectStore(store).put(value) : tx.objectStore(store).put(value, key)),
        delete: (store, key) => request(tx.objectStore(store).delete(key)),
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

export function readMeta(db) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['meta'], 'readonly');
    let value;
    tx.objectStore('meta').get('meta').onsuccess = e => { value = e.target.result; };
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(tx.error || new Error('the workspace record could not be read'));
  });
}

export const trustedMeta = m => m !== null && typeof m === 'object' && !Array.isArray(m) && plainDataProblem(m, 'meta') === null
  && typeof m.workspace_id === 'string' && m.workspace_id !== '' && STATES.includes(m.state);

export async function inspect(ctx, name, { indexedDB = globalThis.indexedDB } = {}) {
  const o = await openForRead(name, { indexedDB });
  if (o.status === 'missing') return { name, status: 'missing' };
  const db = o.db;
  try {
    const version = db.version, stores = [...db.objectStoreNames].sort();
    if (name === LEGACY_NAME) return { name, status: 'legacy', fingerprint: { version, stores, meta: 'not_read' } };
    if (version > DB_VERSION) return { name, status: 'newer', fingerprint: { version, stores, meta: 'not_read' } };
    const raw = stores.includes('meta') ? await readMeta(db) : undefined;
    const fingerprint = { version, stores, meta: stores.includes('meta') ? (raw === undefined ? { present: false } : { present: true, value: raw }) : 'no_meta_store' };
    const base = { name, fingerprint };
    if (!knownStructure(db)) return { ...base, status: 'unknown_structure' };
    if (raw === undefined) return { ...base, status: 'no_meta' };
    if (!trustedMeta(raw)) return { ...base, status: 'damaged_meta' };
    if (raw.state === 'deleting') return { ...base, status: 'deleting', workspace_id: raw.workspace_id };
    const loaded = await load(storeOver(db), ctx);
    if (loaded.status !== 'ok') return { ...base, status: 'unreadable', workspace_id: raw.workspace_id, reason: loaded.status, where: loaded.where, problem: loaded.problem };
    const open = loaded.state.order.filter(id => OPEN.has(applicationStatus(loaded.state, id))).length;
    return { ...base, status: 'scenario', workspace_id: raw.workspace_id, meta: raw, clock: loaded.state.clock, open };
  } finally {
    db.close();
  }
}

export async function listWorkspaces(ctx, { indexedDB = globalThis.indexedDB, onChange } = {}) {
  if (!indexedDB) throw noStorage();
  const names = typeof indexedDB.databases === 'function'
    ? (await indexedDB.databases()).map(d => d.name).filter(isName)
    : [...NAMES];
  const entries = new Map(NAMES.filter(n => names.includes(n)).map(name => [name, { name, status: 'reading' }]));
  const shown = () => [...entries.values()].filter(x => x.status !== 'missing');
  const tell = () => { if (typeof onChange === 'function') onChange(shown()); };
  tell();
  await Promise.all([...entries.keys()].map(async name => {
    let seen;
    try { seen = await inspect(ctx, name, { indexedDB }); } catch (e) { seen = { name, status: 'error', message: e?.message || String(e) }; }
    entries.set(name, seen);
    tell();
  }));
  return shown();
}

export async function openScenario(ctx, name, { indexedDB = globalThis.indexedDB, onVersionChange } = {}) {
  if (name === LEGACY_NAME) throw new RangeError('the workspace from an earlier version is not opened here');
  const o = await openForRead(name, { indexedDB });
  if (o.status === 'missing') return { status: 'missing' };
  if (!knownStructure(o.db)) { const version = o.db.version; o.db.close(); return { status: 'unreadable', version }; }
  const store = storeOver(o.db, { onVersionChange });
  return { status: 'opened', store, loaded: await load(store, ctx) };
}
