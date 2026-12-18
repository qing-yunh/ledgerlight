
import { deleteWorkspaceDatabase } from '../workspace/idb.mjs';
import { LEGACY_NAME, inspect, isName, knownStructure, nameOf, openForCreate, openForRead, readMeta, trustedMeta } from './idb.mjs';
import { copyFingerprint, sameFingerprint } from './fingerprint.mjs';
import { newMeta } from '../lender/workspace.mjs';

export const lockName = name => `ledgerlight-slot:${name}`;

const UNAVAILABLE = { status: 'unavailable', message: 'this browser cannot keep tabs from changing the same scenario at once, so scenarios cannot be made or deleted here' };
const env = ({ indexedDB = globalThis.indexedDB, locks = globalThis.navigator?.locks } = {}) => ({ indexedDB, locks });

function withLock(locks, name, fn) {
  if (!locks || typeof locks.request !== 'function') return Promise.resolve(UNAVAILABLE);
  return locks.request(lockName(name), { mode: 'exclusive' }, () => fn());
}

function requestDelete(indexedDB, name) {
  return new Promise(resolve => {
    const r = indexedDB.deleteDatabase(name);
    let settled = false;
    const end = v => { if (!settled) { settled = true; resolve(v); } };
    r.onsuccess = () => end({ status: 'deleted' });
    r.onerror = () => end({ status: 'failed', message: r.error ? r.error.message : 'unknown error' });
    r.onblocked = () => end({ status: 'blocked', message: 'close the other pages that have this scenario open; it will then be deleted' });
  });
}

async function metaOf(db) {
  try {
    if (!knownStructure(db)) return undefined;
    return await readMeta(db);
  } finally {
    db.close();
  }
}

export async function createScenario(ctx, { kind = 'workbench', slot }, deps) {
  const { indexedDB, locks } = env(deps);
  let name, meta;
  try {
    name = nameOf(kind, slot);
    meta = newMeta(ctx, crypto.randomUUID(), { kind, slot });
  } catch (e) {
    if (e instanceof RangeError) return { status: 'refused', code: 'invalid', message: e.message };
    throw e;
  }
  return withLock(locks, name, async () => {
    const o = await openForCreate(name, meta, { indexedDB });
    if (o.status === 'created') { o.db.close(); return { status: 'created', name, meta }; }
    if (o.status === 'newer') return { status: 'occupied', name, message: 'this slot holds a scenario made by a later version' };
    const found = await metaOf(o.db);
    if (trustedMeta(found) && found.state === 'active') return { status: 'taken', name, meta: found };
    return { status: 'occupied', name, message: 'this slot holds a scenario that is being deleted or cannot be read' };
  });
}

export function firstFreeSlot(listing) {
  const used = new Set(listing.map(x => x.name));
  for (const slot of [1, 2, 3]) if (!used.has(nameOf('workbench', slot))) return slot;
  return null;
}

function markDeleting(db, workspaceId) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['meta'], 'readwrite');
    const store = tx.objectStore('meta');
    let outcome = 'marked';
    const r = store.get('meta');
    r.onsuccess = () => {
      const m = r.result;
      if (!trustedMeta(m) || m.workspace_id !== workspaceId) { outcome = 'replaced'; tx.abort(); return; }
      if (m.state !== 'deleting') store.put({ ...m, state: 'deleting' }, 'meta');
    };
    tx.oncomplete = () => resolve(outcome);
    tx.onabort = () => (outcome === 'replaced' ? resolve('replaced') : reject(tx.error || new Error('the scenario could not be marked for deletion')));
  });
}

async function deleteBound(indexedDB, name, workspaceId) {
  const o = await openForRead(name, { indexedDB });
  if (o.status === 'missing') return { status: 'deleted', name, already: true };
  const db = o.db;
  let marked;
  try {
    if (!knownStructure(db)) return { status: 'replaced', name, message: 'this scenario was replaced; nothing was deleted' };
    marked = await markDeleting(db, workspaceId);
  } finally {
    db.close();
  }
  if (marked === 'replaced') return { status: 'replaced', name, message: 'this scenario was replaced; nothing was deleted' };
  return { name, ...(await requestDelete(indexedDB, name)) };
}

export async function deleteScenario({ name, workspace_id: workspaceId }, deps) {
  const { indexedDB, locks } = env(deps);
  if (!isName(name) || name === LEGACY_NAME) return { status: 'refused', code: 'invalid', message: 'not a scenario name' };
  if (typeof workspaceId !== 'string' || workspaceId === '') return { status: 'refused', code: 'invalid', message: 'no confirmed workspace' };
  return withLock(locks, name, () => deleteBound(indexedDB, name, workspaceId));
}

export async function finishDeletion({ name }, deps) {
  const { indexedDB, locks } = env(deps);
  if (!isName(name) || name === LEGACY_NAME) return { status: 'refused', code: 'invalid', message: 'not a scenario name' };
  return withLock(locks, name, async () => {
    const o = await openForRead(name, { indexedDB });
    if (o.status === 'missing') return { status: 'deleted', name, already: true };
    const m = await metaOf(o.db);
    if (!trustedMeta(m) || m.state !== 'deleting') return { status: 'replaced', name, message: 'this scenario is no longer being deleted; nothing was deleted' };
    return deleteBound(indexedDB, name, m.workspace_id);
  });
}

export async function deleteUnreadable(ctx, target, deps) {
  const name = target?.name;
  const confirmed = copyFingerprint(target?.fingerprint);
  const { indexedDB, locks } = env(deps);
  if (!isName(name) || name === LEGACY_NAME) return { status: 'refused', code: 'invalid', message: 'not a scenario name' };
  if (!confirmed.ok && confirmed.reason === 'invalid') return { status: 'refused', code: 'invalid', message: 'no confirmed storage to compare with' };
  if (!confirmed.ok) return { status: 'cannot_compare', name, message: 'what was shown cannot be compared safely, so it was not deleted' };
  return withLock(locks, name, async () => {
    const now = await inspect(ctx, name, { indexedDB });
    if (now.status === 'missing') return { status: 'deleted', name, already: true };
    if (!['newer', 'unknown_structure', 'no_meta', 'damaged_meta'].includes(now.status)) return { status: 'replaced', name, message: 'this storage was replaced; nothing was deleted' };
    const same = sameFingerprint(confirmed.copy, now.fingerprint);
    if (same === null) return { status: 'cannot_compare', name, message: 'what is stored cannot be compared safely, so it was not deleted' };
    if (!same) return { status: 'replaced', name, message: 'this storage changed after it was shown; nothing was deleted' };
    return { name, ...(await requestDelete(indexedDB, name)) };
  });
}

export async function deleteLegacy({ confirmed }, deps) {
  const { indexedDB, locks } = env(deps);
  if (confirmed !== true) return { status: 'refused', code: 'invalid', message: 'deleting the old workspace needs a confirmation' };
  return withLock(locks, LEGACY_NAME, async () => {
    const o = await openForRead(LEGACY_NAME, { indexedDB });
    if (o.status === 'missing') return { status: 'deleted', name: LEGACY_NAME, already: true };
    o.db.close();
    return { name: LEGACY_NAME, ...(await deleteWorkspaceDatabase({ indexedDB })) };
  });
}

export async function recheck({ name, workspace_id: workspaceId }, deps) {
  const { indexedDB } = env(deps);
  const o = await openForRead(name, { indexedDB });
  if (o.status === 'missing') return { status: 'deleted' };
  const m = await metaOf(o.db);
  if (!trustedMeta(m)) return { status: 'replaced' };
  if (m.state === 'deleting') return { status: 'deleted' };
  return m.workspace_id === workspaceId ? { status: 'ok' } : { status: 'replaced' };
}
