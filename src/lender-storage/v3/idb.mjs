
import { DB_VERSION, STORE_NAMES, inspect as inspectEarlier, knownStructure, readMeta, storeOver, trustedMeta } from '../idb.mjs';
import { OPEN, applicationStatus } from '../../lender/v3/status.mjs';
import { load } from '../../lender/v3/workspace.mjs';
import { SCENARIO_NAMES, groupOf, isScenarioName, isWritableName } from './names.mjs';

export { STORE_NAMES, DB_VERSION };

const noStorage = () => new Error('this browser does not allow pages to store data');

function checkScenarioName(name) {
  if (!isScenarioName(name) && !isWritableName(name)) throw new RangeError(`${JSON.stringify(name)} is not a scenario name`);
}

export function openForRead(name, { indexedDB = globalThis.indexedDB } = {}) {
  checkScenarioName(name);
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
  if (!isWritableName(name)) throw new RangeError(`${JSON.stringify(name)} is not a new scenario name`);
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

async function inspectNew(ctx, name, indexedDB) {
  const o = await openForRead(name, { indexedDB });
  if (o.status === 'missing') return { name, group: 'new', status: 'missing' };
  const db = o.db;
  try {
    const version = db.version, stores = [...db.objectStoreNames].sort();
    if (version > DB_VERSION) return { name, group: 'new', status: 'newer', fingerprint: { version, stores, meta: 'not_read' } };
    const raw = stores.includes('meta') ? await readMeta(db) : undefined;
    const fingerprint = { version, stores, meta: stores.includes('meta') ? (raw === undefined ? { present: false } : { present: true, value: raw }) : 'no_meta_store' };
    const base = { name, group: 'new', fingerprint };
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

export async function inspect(contexts, name, { indexedDB = globalThis.indexedDB } = {}) {
  checkScenarioName(name);
  if (groupOf(name) === 'new') return inspectNew(contexts.v3, name, indexedDB);
  const seen = await inspectEarlier(contexts.earlier, name, { indexedDB });
  return { ...seen, group: 'old', status: seen.status === 'scenario' ? 'earlier_scenario' : seen.status };
}

export async function listScenarios(contexts, { indexedDB = globalThis.indexedDB, onChange } = {}) {
  if (!indexedDB) throw noStorage();
  const names = typeof indexedDB.databases === 'function'
    ? (await indexedDB.databases()).map(d => d.name).filter(isScenarioName)
    : [...SCENARIO_NAMES];
  const entries = new Map(SCENARIO_NAMES.filter(n => names.includes(n)).map(name => [name, { name, group: groupOf(name), status: 'reading' }]));
  const shown = () => [...entries.values()].filter(x => x.status !== 'missing');
  const tell = () => { if (typeof onChange === 'function') onChange(shown()); };
  tell();
  await Promise.all([...entries.keys()].map(async name => {
    let seen;
    try { seen = await inspect(contexts, name, { indexedDB }); } catch (e) { seen = { name, group: groupOf(name), status: 'error', message: e?.message || String(e) }; }
    entries.set(name, seen);
    tell();
  }));
  return shown();
}

export async function openScenario(ctx, name, { indexedDB = globalThis.indexedDB, onVersionChange } = {}) {
  if (!isWritableName(name)) throw new RangeError(`${JSON.stringify(name)} is not a new scenario name; an earlier scenario is opened read-only`);
  const o = await openForRead(name, { indexedDB });
  if (o.status === 'missing') return { status: 'missing' };
  if (!knownStructure(o.db)) { const version = o.db.version; o.db.close(); return { status: 'unreadable', version }; }
  const store = storeOver(o.db, { onVersionChange });
  return { status: 'opened', store, loaded: await load(store, ctx) };
}
