
import { canonicalJson } from '../../workspace/canonical.mjs';
import { explain } from '../../engine/explain.mjs';
import { assessVersion } from '../../engine/versions.mjs';
import { SECTIONS, factText, factsOf } from '../citations.mjs';
import { d1Of, snapshotOn } from '../../lender/v3/data-versions.mjs';

export { SECTIONS };
const CITATION_KEYS = ['data_version', 'inserted_text', 'kind', 'ref', 'section', 'snapshot_sha256', 'version'];
const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isTermsVersion = v => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 3;

export function citationProblem(c) {
  if (!isRecord(c) || Object.getPrototypeOf(c) !== Object.prototype) return 'the citation is not a record';
  if (Object.keys(c).sort().join() !== CITATION_KEYS.join() || Reflect.ownKeys(c).length !== CITATION_KEYS.length) return 'the citation has unexpected or missing fields';
  if (c.data_version !== 'd0' && c.data_version !== 'd1') return 'the citation data version is not d0 or d1';
  if (!isTermsVersion(c.version)) return 'the citation version is not a whole number from 0 to 3';
  if (typeof c.snapshot_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(c.snapshot_sha256)) return 'the citation has no snapshot hash';
  if (!SECTIONS.includes(c.section)) return 'the citation section is not main, others or also';
  for (const k of ['kind', 'ref', 'inserted_text']) if (typeof c[k] !== 'string' || c[k] === '') return `the citation ${k} is not text`;
  return null;
}

export function factTextOn(dataVersion, termsVersion, fact) {
  const text = factText(termsVersion, fact), head = `[Version ${termsVersion}: `;
  if (!text.startsWith(head) || !text.endsWith(']')) throw new Error('the fact text does not have its expected form');
  const body = text.slice(head.length, -1);
  return dataVersion === 'd1' ? `[Version ${termsVersion}, round 2 records: ${body}]` : `${head}${body}]`;
}

async function recordOn(ctx, app, dataVersion) {
  if (dataVersion === 'd0') {
    const record = ctx.cases.get(app.merchant_id);
    return record ? { record, caseSha: ctx.case_sha256[app.merchant_id] } : null;
  }
  const d1 = app.supplied ? await d1Of(ctx, app.merchant_id, app.supplied.items) : null;
  return d1 ? { record: d1.record, caseSha: d1.identity.case_sha256 } : null;
}

const appIn = (state, id) => (Object.hasOwn(state.apps, id) ? state.apps[id] : null);
const recordedAt = (app, dv, tv) => {
  const list = Object.hasOwn(app.versions, dv) ? app.versions[dv] : null;
  return list && isTermsVersion(tv) && tv < list.length ? list[tv] : null;
};
const findFact = (x, { section, kind, ref }) => factsOf(x).filter(f => f.section === section && f.fact.kind === kind && f.fact.ref === ref);

export async function makeCitation(ctx, state, applicationId, version, { section, kind, ref }) {
  const app = appIn(state, applicationId);
  const dv = version?.data_version, tv = version?.terms_version;
  const snap = app && (dv === 'd0' || dv === 'd1') ? recordedAt(app, dv, tv) : null;
  if (!snap) return { ok: false, problem: 'only a recorded version can be cited' };
  const on = await recordOn(ctx, app, dv);
  if (!on) return { ok: false, problem: 'the records of this data version are not available' };
  const x = explain(assessVersion(on.record, snap.amount, snap.term), { ...on.record, requested_amount: snap.amount, requested_term: snap.term });
  const found = findFact(x, { section, kind, ref });
  if (found.length !== 1) return { ok: false, problem: 'the fact is not in this version' };
  return { ok: true, citation: { data_version: dv, version: tv, snapshot_sha256: snap.sha256, section, kind, ref, inserted_text: factTextOn(dv, tv, found[0].fact) } };
}

const NOT_FOUND = why => ({ status: 'not_found', why });

export async function rebuildCitation(ctx, meta, state, applicationId, citation) {
  const problem = citationProblem(citation);
  if (problem) return { status: 'damaged', why: problem };
  if (meta.assessment?.data_sha256 !== ctx.assessment_id.data_sha256 || canonicalJson(meta.lending_rules) !== canonicalJson(ctx.lending_rules)
    || meta.supplements?.manifest_sha256 !== ctx.supplements.manifest_sha256) return NOT_FOUND('the workspace was made under other data, rules or supplement files');
  const app = appIn(state, applicationId);
  const recorded = app ? recordedAt(app, citation.data_version, citation.version) : null;
  if (!recorded) return NOT_FOUND('the cited version is not recorded');
  if (recorded.sha256 !== citation.snapshot_sha256) return NOT_FOUND('the cited snapshot is not the recorded one');
  const on = await recordOn(ctx, app, citation.data_version);
  if (!on) return NOT_FOUND('the records of this data version are not available');
  const again = await snapshotOn(on.record, on.caseSha, citation.data_version, citation.version, recorded.amount, recorded.term);
  if (again.sha256 !== recorded.sha256 || again.case_sha256 !== recorded.case_sha256 || again.data_version !== recorded.data_version
    || canonicalJson(again.flat) !== canonicalJson(recorded.flat)) return NOT_FOUND('the assessment no longer gives the recorded snapshot');
  const x = explain(assessVersion(on.record, recorded.amount, recorded.term), { ...on.record, requested_amount: recorded.amount, requested_term: recorded.term });
  const found = findFact(x, citation);
  if (found.length !== 1) return NOT_FOUND(found.length ? 'the fact appears more than once' : 'the fact is not in this version');
  const text = factTextOn(citation.data_version, citation.version, found[0].fact);
  return { status: 'found', text, same: text === citation.inserted_text };
}
