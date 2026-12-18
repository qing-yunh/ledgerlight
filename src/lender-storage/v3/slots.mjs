
import { knownStructure, readMeta, trustedMeta } from '../idb.mjs';
import { deleteScenario as deleteEarlier, deleteUnreadable as deleteUnreadableEarlier, finishDeletion as finishEarlier, lockName } from '../slots.mjs';
import { copyFingerprint, sameFingerprint } from '../fingerprint.mjs';
import { newMeta } from '../../lender/v3/workspace.mjs';
import { inspect, openForCreate, openForRead } from './idb.mjs';
import { GUIDED_NAME, NEW_NAMES, isNewName, isOldName, newNameOf } from './names.mjs';

export { lockName };

const UNAVAILABLE = { status: 'unavailable', message: 'this browser cannot keep tabs from changing the same scenario at once, so scenarios cannot be made or deleted here' };
const env = ({ indexedDB = globalThis.indexedDB, locks = globalThis.navigator?.locks } = {}) => ({ indexedDB, locks });
const notAName = { status: 'refused', code: 'invalid', message: 'not a scenario name' };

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

export async function createScenario(ctx, { slot }, deps) {
  const { indexedDB, locks } = env(deps);
  let name, meta;
  try {
    name = newNameOf(slot);
    meta = newMeta(ctx, crypto.randomUUID(), { kind: 'workbench', slot });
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
  for (const slot of [1, 2, 3]) if (!used.has(NEW_NAMES[slot - 1])) return slot;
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

export async function deleteScenario(target, deps) {
  const name = target?.name, workspaceId = target?.workspace_id;
  if (isOldName(name)) return deleteEarlier({ name, workspace_id: workspaceId }, deps);
  if (!isNewName(name)) return notAName;
  const { indexedDB, locks } = env(deps);
  if (typeof workspaceId !== 'string' || workspaceId === '') return { status: 'refused', code: 'invalid', message: 'no confirmed workspace' };
  return withLock(locks, name, () => deleteBound(indexedDB, name, workspaceId));
}

export async function finishDeletion(target, deps) {
  const name = target?.name;
  if (isOldName(name)) return finishEarlier({ name }, deps);
  if (!isNewName(name)) return notAName;
  const { indexedDB, locks } = env(deps);
  return withLock(locks, name, async () => {
    const o = await openForRead(name, { indexedDB });
    if (o.status === 'missing') return { status: 'deleted', name, already: true };
    const m = await metaOf(o.db);
    if (!trustedMeta(m) || m.state !== 'deleting') return { status: 'replaced', name, message: 'this scenario is no longer being deleted; nothing was deleted' };
    return deleteBound(indexedDB, name, m.workspace_id);
  });
}

export async function deleteUnreadable(contexts, target, deps) {
  const name = target?.name;
  if (isOldName(name)) return deleteUnreadableEarlier(contexts.earlier, target, deps);
  const confirmed = copyFingerprint(target?.fingerprint);
  if (!isNewName(name)) return notAName;
  if (!confirmed.ok && confirmed.reason === 'invalid') return { status: 'refused', code: 'invalid', message: 'no confirmed storage to compare with' };
  if (!confirmed.ok) return { status: 'cannot_compare', name, message: 'what was shown cannot be compared safely, so it was not deleted' };
  const { indexedDB, locks } = env(deps);
  return withLock(locks, name, async () => {
    const now = await inspect(contexts, name, { indexedDB });
    if (now.status === 'missing') return { status: 'deleted', name, already: true };
    if (!['newer', 'unknown_structure', 'no_meta', 'damaged_meta'].includes(now.status)) return { status: 'replaced', name, message: 'this storage was replaced; nothing was deleted' };
    const same = sameFingerprint(confirmed.copy, now.fingerprint);
    if (same === null) return { status: 'cannot_compare', name, message: 'what is stored cannot be compared safely, so it was not deleted' };
    if (!same) return { status: 'replaced', name, message: 'this storage changed after it was shown; nothing was deleted' };
    return { name, ...(await requestDelete(indexedDB, name)) };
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

export async function ensurePractice(ctx, deps) {
  const { indexedDB, locks } = env(deps);
  const meta = newMeta(ctx, crypto.randomUUID(), { kind: 'practice', slot: 1 });
  return withLock(locks, GUIDED_NAME, async () => {
    const o = await openForCreate(GUIDED_NAME, meta, { indexedDB });
    if (o.status === 'created') { o.db.close(); return { status: 'ready', name: GUIDED_NAME, created: true }; }
    if (o.status === 'newer') return { status: 'occupied', name: GUIDED_NAME };
    const found = await metaOf(o.db);
    if (trustedMeta(found) && found.state === 'active' && found.kind === 'practice') return { status: 'ready', name: GUIDED_NAME, created: false };
    return { status: 'occupied', name: GUIDED_NAME };
  });
}

export async function deletePractice(deps) {
  const { indexedDB, locks } = env(deps);
  return withLock(locks, GUIDED_NAME, async () => {
    const o = await openForRead(GUIDED_NAME, { indexedDB });
    if (o.status === 'missing') return { status: 'deleted', name: GUIDED_NAME, already: true };
    o.db.close();
    return { name: GUIDED_NAME, ...(await requestDelete(indexedDB, GUIDED_NAME)) };
  });
}
