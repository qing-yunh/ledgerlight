
import { knownStructure, openForRead, storeOver } from '../idb.mjs';
import { load } from '../../lender/workspace.mjs';
import { isOldName } from './names.mjs';

export class ReadOnlyError extends Error {
  constructor(message) { super(message); this.name = 'ReadOnlyError'; this.code = 'read_only'; }
}

export function readOnlyStore(inner) {
  const refuse = what => { throw new ReadOnlyError(`an earlier scenario is read-only: ${what} is not allowed`); };
  const allowed = store => (store === 'meta' || store === 'commands' || store === 'events' ? store : refuse(`reading ${String(store)}`));
  return Object.freeze({
    read_only: true,
    transaction(mode, fn) {
      if (mode !== 'readonly') return Promise.reject(new ReadOnlyError(`an earlier scenario is read-only: a ${String(mode)} transaction is not allowed`));
      return inner.transaction('readonly', tx => fn(Object.freeze({
        get: (store, key) => tx.get(allowed(store), key),
        getAll: store => tx.getAll(allowed(store)),
        add: () => refuse('adding a record'),
        put: () => refuse('writing a record'),
        delete: () => refuse('deleting a record'),
      })));
    },
    close() { inner.close(); },
  });
}

export async function openReadOnly(contexts, name, { indexedDB = globalThis.indexedDB, onVersionChange } = {}) {
  if (!isOldName(name)) throw new RangeError(`${JSON.stringify(name)} is not an earlier scenario name`);
  const o = await openForRead(name, { indexedDB });
  if (o.status === 'missing') return { status: 'missing' };
  if (!knownStructure(o.db)) { const version = o.db.version; o.db.close(); return { status: 'unreadable', version }; }
  const store = readOnlyStore(storeOver(o.db, { onVersionChange }));
  return { status: 'opened', read_only: true, store, loaded: await load(store, contexts.earlier) };
}
