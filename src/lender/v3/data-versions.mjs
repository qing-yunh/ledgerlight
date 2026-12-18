
import { versionSnapshot } from '../../engine/versions.mjs';
import { sha256Hex } from '../../workspace/canonical.mjs';
import { supplyFor } from './supplements.mjs';

export const DATA_VERSIONS = Object.freeze(['d0', 'd1']);

function deepFreeze(v) {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}

export function mergeRecords(c, packages) {
  const days = [...c.pos_days];
  const have = new Set(days.map(d => d.business_date));
  for (const p of packages) {
    if (p.merchant_id !== c.merchant_id) throw new RangeError(`${p.package_id} is not ${c.merchant_id}'s package`);
    for (const r of p.records) {
      if (have.has(r.business_date)) throw new RangeError(`${r.business_date} would appear twice in ${c.merchant_id}'s card reports`);
      have.add(r.business_date);
      days.push(r);
    }
  }
  days.sort((a, b) => (a.business_date < b.business_date ? -1 : a.business_date > b.business_date ? 1 : 0));
  return deepFreeze(structuredClone({ ...c, pos_days: days }));
}

const made = new WeakMap();

export async function d1Of(ctx, merchantId, items) {
  const packages = [...items].sort().map(item => supplyFor(ctx.supplements, merchantId, item)).filter(s => s?.kind === 'package');
  if (!packages.length) return null;
  const key = `${merchantId}|${packages.map(p => p.package_id).join(',')}`;
  let byKey = made.get(ctx);
  if (!byKey) made.set(ctx, (byKey = new Map()));
  if (!byKey.has(key)) {
    const record = mergeRecords(ctx.cases.get(merchantId), packages);
    const identity = deepFreeze({ base: ctx.assessment_id.data_sha256, merchant_id: merchantId,
      packages: packages.map(p => ({ package_id: p.package_id, sha256: p.sha256 })), case_sha256: await sha256Hex(record) });
    byKey.set(key, Object.freeze({ record, identity }));
  }
  return byKey.get(key);
}

export async function snapshotOn(record, caseSha256, dataVersion, termsVersion, amount, term) {
  return { data_version: dataVersion, case_sha256: caseSha256, ...await versionSnapshot(record, termsVersion, amount, term) };
}

export const contextOf = snapshot => ({ data_version: snapshot.data_version, terms_version: snapshot.terms_version });
export const sameContext = (a, b) => a !== null && b !== null && typeof a === 'object' && typeof b === 'object'
  && a.data_version === b.data_version && a.terms_version === b.terms_version;
