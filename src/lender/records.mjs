
import { SOURCES, entry } from './model.mjs';

const RESERVED = new Set(['__proto__']);

export function plainDataProblem(value, path = 'record') {
  return check(value, path, new Set());
}

function check(value, path, ancestors) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return null;
  if (typeof value === 'number') return Number.isSafeInteger(value) ? null : `${path} is not a whole number`;
  if (typeof value !== 'object') return `${path} is ${typeof value}, not data`;
  if (ancestors.has(value)) return `${path} refers back to a record that contains it`;
  ancestors.add(value);
  try {
    return Array.isArray(value) ? checkList(value, path, ancestors) : checkObject(value, path, ancestors);
  } finally {
    ancestors.delete(value);
  }
}

function checkList(list, path, ancestors) {
  if (Object.getPrototypeOf(list) !== Array.prototype) return `${path} is not a plain list`;
  const n = list.length;
  for (const key of Reflect.ownKeys(list)) {
    if (typeof key !== 'string') return `${path} has a key that is not text`;
    if (key === 'length') continue;
    if (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= n) return `${path} has the extra key ${JSON.stringify(key)}`;
  }
  for (let i = 0; i < n; i++) {
    const d = Object.getOwnPropertyDescriptor(list, String(i));
    if (!d) return `${path}[${i}] is missing`;
    if (!('value' in d) || !d.enumerable) return `${path}[${i}] is not a plain value`;
    const p = check(d.value, `${path}[${i}]`, ancestors);
    if (p) return p;
  }
  return null;
}

function checkObject(object, path, ancestors) {
  const proto = Object.getPrototypeOf(object);
  if (proto !== Object.prototype && proto !== null) return `${path} is not a plain object`;
  for (const key of Reflect.ownKeys(object)) {
    if (typeof key !== 'string') return `${path} has a key that is not text`;
    if (RESERVED.has(key)) return `${path} has the reserved key ${JSON.stringify(key)}`;
    if (!/^[\x20-\x7e]+$/.test(key)) return `${path} has a key that is not plain ASCII`;
    const d = Object.getOwnPropertyDescriptor(object, key);
    if (!('value' in d) || !d.enumerable) return `${path}.${key} is not a plain value`;
    const p = check(d.value, `${path}.${key}`, ancestors);
    if (p) return p;
  }
  return null;
}

export const sourceOf = type => entry(SOURCES, type);

export function lenderIdentity(command) {
  const { type, workspace_id: workspace, source, payload } = command;
  for (const k of ['type', 'workspace_id', 'source']) if (Object.hasOwn(payload, k)) throw new TypeError(`payload fields cannot be named ${k}`);
  return { ...payload, type, workspace_id: workspace, source };
}
