
const kindOf = v => {
  const p = Object.getPrototypeOf(v);
  if (Array.isArray(v)) return p === Array.prototype ? 'list' : null;
  if (p === Object.prototype) return 'record';
  if (p === null) return 'bare';
  return null;
};

export function sameContent(a, b) {
  return compare(a, b, new Map(), new Map());
}

function compare(a, b, seenA, seenB) {
  if (typeof a !== typeof b) return false;
  if (typeof a === 'function' || typeof a === 'symbol') return null;
  if (a === null || typeof a !== 'object' || b === null) return Object.is(a, b);
  const ka = kindOf(a), kb = kindOf(b);
  if (ka === null || kb === null) return null;
  if (ka !== kb) return false;
  if (seenA.has(a) || seenB.has(b)) return seenA.get(a) === b && seenB.get(b) === a;
  seenA.set(a, b);
  seenB.set(b, a);
  const keysA = Reflect.ownKeys(a), keysB = Reflect.ownKeys(b);
  if (keysA.some(k => typeof k === 'symbol') || keysB.some(k => typeof k === 'symbol')) return null;
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!Object.hasOwn(b, k)) return false;
    const da = Object.getOwnPropertyDescriptor(a, k), db = Object.getOwnPropertyDescriptor(b, k);
    if (!('value' in da) || !('value' in db)) return null;
    if (da.enumerable !== db.enumerable || da.writable !== db.writable || da.configurable !== db.configurable) return false;
    const r = compare(da.value, db.value, seenA, seenB);
    if (r !== true) return r;
  }
  return true;
}

const META_MARKS = ['not_read', 'no_meta_store'];
const isStores = s => Array.isArray(s) && Object.getPrototypeOf(s) === Array.prototype && Reflect.ownKeys(s).length === s.length + 1
  && s.every((x, i) => Object.hasOwn(s, i) && typeof x === 'string');

export function copyFingerprint(fp) {
  const invalid = { ok: false, reason: 'invalid' };
  try {
    if (fp === null || typeof fp !== 'object' || Object.getPrototypeOf(fp) !== Object.prototype) return invalid;
    const keys = Reflect.ownKeys(fp);
    if (keys.length !== 3 || !['meta', 'stores', 'version'].every(k => keys.includes(k))) return invalid;
    if (Object.values(Object.getOwnPropertyDescriptors(fp)).some(d => !('value' in d))) return invalid;
    const { version, stores, meta } = fp;
    if (!Number.isSafeInteger(version) || version < 1 || !isStores(stores)) return invalid;
    if (typeof meta === 'string' ? !META_MARKS.includes(meta)
      : meta === null || typeof meta !== 'object' || Object.getPrototypeOf(meta) !== Object.prototype || typeof meta.present !== 'boolean'
        || Reflect.ownKeys(meta).length !== (meta.present ? 2 : 1) || (meta.present && !Object.hasOwn(meta, 'value'))) return invalid;
    const copy = structuredClone(fp);
    return sameContent(fp, copy) === true ? { ok: true, copy } : { ok: false, reason: 'cannot_compare' };
  } catch {
    return { ok: false, reason: 'cannot_compare' };
  }
}

export function sameFingerprint(a, b) {
  if (a.version !== b.version || a.stores.join() !== b.stores.join()) return false;
  if (typeof a.meta === 'string' || typeof b.meta === 'string') return a.meta === b.meta;
  if (a.meta.present !== b.meta.present) return false;
  return a.meta.present ? sameContent(a.meta.value, b.meta.value) : true;
}
