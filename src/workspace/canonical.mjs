
export const hasLoneSurrogate = s => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v === null || typeof v !== 'object') {
    if (typeof v === 'number' && !Number.isSafeInteger(v)) throw new TypeError('only whole numbers are allowed in canonical JSON');
    if (v === undefined) throw new TypeError('undefined is not allowed in canonical JSON');
    return v;
  }
  const out = {};
  for (const k of Object.keys(v).sort()) {
    if (!/^[\x20-\x7e]+$/.test(k)) throw new TypeError(`field name ${JSON.stringify(k)} is not plain ASCII`);
    out[k] = sortKeys(v[k]);
  }
  return out;
}

export const canonicalJson = v => JSON.stringify(sortKeys(v));

export function identity(command) {
  const { type, workspace_id: workspace, payload } = command;
  if ('type' in payload || 'workspace_id' in payload) throw new TypeError('payload fields cannot be named type or workspace_id');
  return { ...payload, type, workspace_id: workspace };
}

const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(value) {
  return hex(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalJson(value))));
}
