
import { canonicalJson } from '../workspace/canonical.mjs';
import { MEASURES, explain } from '../engine/explain.mjs';
import { assessVersion, versionSnapshot } from '../engine/versions.mjs';
import { Frac } from '../engine/fraction.mjs';
import { POLICY } from '../engine/assess.mjs';
import { cvText, percentText, poundsText, ratioText } from '../engine/display.mjs';

export const SECTIONS = Object.freeze(['main', 'others', 'also']);
const CITATION_KEYS = ['inserted_text', 'kind', 'ref', 'section', 'snapshot_sha256', 'version'];
const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);

export function citationProblem(c) {
  if (!isRecord(c) || Object.getPrototypeOf(c) !== Object.prototype) return 'the citation is not a record';
  if (Object.keys(c).sort().join() !== CITATION_KEYS.join() || Reflect.ownKeys(c).length !== CITATION_KEYS.length) return 'the citation has unexpected or missing fields';
  if (typeof c.version !== 'number' || !Number.isInteger(c.version) || c.version < 0 || c.version > 3) return 'the citation version is not a whole number from 0 to 3';
  if (typeof c.snapshot_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(c.snapshot_sha256)) return 'the citation has no snapshot hash';
  if (!SECTIONS.includes(c.section)) return 'the citation section is not main, others or also';
  for (const k of ['kind', 'ref', 'inserted_text']) if (typeof c[k] !== 'string' || c[k] === '') return `the citation ${k} is not text`;
  return null;
}

export function factsOf(x) {
  return [
    ...(x.main ? [{ section: 'main', fact: x.main }] : []),
    ...x.others.map(fact => ({ section: 'others', fact })),
    ...(x.also?.requirements ?? []).map(fact => ({ section: 'also', fact })),
  ];
}

export function repeatedFacts(x) {
  const seen = new Map();
  for (const { section, fact } of factsOf(x)) {
    const k = `${section}|${fact.kind}|${fact.ref}`;
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  return [...seen].filter(([, n]) => n > 1).map(([k]) => k);
}

export function limitNumber(value, dp = 0) {
  let d = value.d, places = 0;
  for (const f of [2n, 5n]) { let k = 0; while (d % f === 0n) { d /= f; k += 1; } places = Math.max(places, k); }
  if (d === 1n) return value.toFixed(Math.max(dp, places));
  const neg = value.n < 0n, n = neg ? -value.n : value.n, whole = n / value.d;
  return `${neg ? '-' : ''}${whole ? `${whole} ` : ''}${n % value.d}/${value.d}`;
}
export const limitPercent = (limit, dp = 0) => `${limitNumber(limit.mul(Frac.of(100)), dp)}%`;
export const STRESS_FALL = limitPercent(POLICY.stressFall);

const CHECK_NAMES = { Q1: 'card sales reports', Q2: 'bank statements', Q3: 'settlements', Q4: 'month-end balances', Q5: 'declared debts', Q6: 'legal form' };
const FEATURE_NAMES = { F1: 'average monthly net card sales', F2: 'steadiness of sales', F4: 'refund rate', F5: 'operating cash flow', F6: 'existing repayments',
  F8: 'repayment cover', F9: 'balance buffer', F10: `cover if sales fall ${STRESS_FALL}` };
const MEASURE_NAMES = { S1: 'repayment cover', S2: 'steadiness of sales (variation)', S3: 'refund rate', S4: 'balance buffer', S5: `cover if sales fall ${STRESS_FALL}` };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function pounds(p) {
  if (p === null || p === undefined) return 'unknown';
  const f = typeof p === 'number' ? Frac.of(p) : p;
  return poundsText(f, f.d === 1n && f.n % 100n === 0n ? 0 : 2);
}
function measureValue(ref, value) {
  if (value === null || value === undefined) return 'unknown';
  const bands = (MEASURES.find(m => m.id === ref)?.bands ?? []).map(([t]) => t);
  if (ref === 'S2') return cvText(value, bands);
  if (ref === 'S3') return percentText(value, bands);
  return ratioText(value, bands);
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const month = key => `${MON[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
const thresholdText = (ref, t) => (ref === 'S3' ? percentText(t) : ratioText(t));

function checkText(f) {
  const v = f.value;
  switch (f.ref) {
    case 'Q1': {
      const below = v.months_below.map(m => `${month(m.month)} ${m.reported} of ${m.days} days`).join(', '), month0 = limitPercent(f.requirement.every_month);
      return `card sales reported on ${v.reported_days} of ${v.window_days} days (${percentText(v.coverage, f.requirement.overall)}; the policy needs ${limitPercent(f.requirement.overall)} overall and ${month0} each month)${below ? `; below ${month0}: ${below}` : ''}`;
    }
    case 'Q2':
      return `bank statements ${v.statements_cover_window ? 'cover' : 'do not cover'} the 12 months; the opening balance is ${v.opening_balance ? 'given' : 'missing'}`;
    case 'Q3':
      if (f.result === 'unknown') return 'settlements can\'t be matched to the bank: the statements do not cover the 12 months';
      return `${plural(v.count, 'settlement', 'settlements')} in the 12 months, ${pounds(v.settled_total)} net; ${plural(v.differences ?? 0, 'differs', 'differ')} from the bank credits by ${pounds(v.difference_total)} in total (${percentText(v.ratio, f.requirement.tolerance, 2)} of the amount settled; up to ${limitPercent(f.requirement.tolerance, 2)} allowed)${v.multiple_credits ? `; ${plural(v.multiple_credits, 'settlement was', 'settlements were')} paid in more than one credit` : ''}`;
    case 'Q4':
      if (f.result === 'unknown') return 'month-end balances can\'t be checked: the statements or the opening balance are missing';
      return v.mismatched_months.length ? `${plural(v.mismatched_months.length, 'month-end balance does', 'month-end balances do')} not agree with the transactions: ${v.mismatched_months.map(m => month(typeof m === 'string' ? m : m.month)).join(', ')}` : 'every month-end balance agrees with the transactions';
    case 'Q5':
      if (f.result === 'unknown') return `declared debts ${pounds(v.declared)} a month; repayments seen in the bank can't be worked out`;
      if (v.special === 'none-declared-none-seen') return 'no debts declared and no repayments to other lenders seen in the bank';
      if (v.special === 'none-declared-some-seen') return `no debts declared, but the bank shows ${pounds(v.observed)} a month to other lenders`;
      return `declared debts ${pounds(v.declared)} a month; the bank shows ${pounds(v.observed)} a month (${percentText(v.relative, f.requirement.tolerance)} difference; up to ${limitPercent(f.requirement.tolerance)} allowed)`;
    case 'Q6':
      return v === 'limited_company' ? 'a UK limited company, so the policy applies' : 'not a UK limited company, so the policy does not apply';
    default:
      return `${CHECK_NAMES[f.ref] ?? f.ref}: ${f.result}`;
  }
}

function requirementText(f) {
  const v = f.value;
  if (f.ref === 'H1') {
    if (v === null || v === undefined) return 'time trading unknown';
    return `trading for ${plural(v, 'month', 'months')}; the policy needs ${f.requirement}${f.result === 'not_met' ? `, ${plural(f.gap, 'month', 'months')} short` : ''}`;
  }
  if (f.ref === 'H2') {
    if (!v.within_product_limits) return `${pounds(v.amount)} over ${v.term} months is outside the product limits (${pounds(f.requirement.amount_min)} to ${pounds(f.requirement.amount_max)}, ${f.requirement.term_min} to ${f.requirement.term_max} months)`;
    if (f.requirement.cap === null) return `amount limit unknown, because average card sales can't be worked out; asks ${pounds(v.amount)}`;
    const cap = f.requirement.cap, amount = Frac.of(v.amount);
    const where = amount.eq(cap) ? 'at the limit' : amount.lt(cap) ? `${pounds(cap.sub(amount))} under the limit` : `${pounds(amount.sub(cap))} over`;
    return `amount limit ${pounds(cap)} from card sales; asks ${pounds(v.amount)}, ${where}`;
  }
  if (f.ref === 'H3') {
    if (v.cover === null) return 'repayment cover unknown, because operating cash flow can\'t be worked out';
    return `repayment cover ${ratioText(v.cover, f.requirement)}: average monthly operating cash flow ${pounds(v.cash_flow)} ÷ repayments ${pounds(v.repayments)} a month; the policy needs ${ratioText(f.requirement)}${f.result === 'not_met' ? `, short by ${pounds(f.gap)} a month` : ''}`;
  }
  return `${f.ref}: ${f.result}`;
}

export function factText(version, fact) {
  let body;
  switch (fact.kind) {
    case 'check': body = checkText(fact); break;
    case 'requirement': body = requirementText(fact); break;
    case 'measure': {
      const n = fact.next;
      body = `${MEASURE_NAMES[fact.ref] ?? fact.ref} ${measureValue(fact.ref, fact.value)}, ${fact.points} of ${fact.max} points${n ? `; ${n.direction === 'at_least' ? 'at least' : 'at most'} ${thresholdText(fact.ref, n.threshold)} would score ${n.points}` : ''}`;
      break;
    }
    case 'score': body = fact.value.total === null ? 'policy score unknown' : `policy score ${fact.value.total} of 100, tier ${fact.value.tier}${fact.requirement ? `; ${plural(fact.gap, 'point', 'points')} below tier ${fact.requirement.tier}` : ''}`; break;
    case 'unknown': body = `${FEATURE_NAMES[fact.ref] ?? fact.ref} can't be worked out: it needs complete ${CHECK_NAMES[fact.cause] ?? fact.cause}`; break;
    default: body = `${fact.kind} ${fact.ref}: ${fact.result}`;
  }
  return `[Version ${version}: ${body}]`;
}

export function makeCitation(ctx, state, applicationId, version, { section, kind, ref }) {
  const app = Object.hasOwn(state.apps, applicationId) ? state.apps[applicationId] : null;
  if (!app || !Number.isInteger(version) || version < 0 || version >= app.versions.length) return { ok: false, problem: 'only a recorded version can be cited' };
  const snap = app.versions[version];
  const c = ctx.cases.get(app.merchant_id);
  const x = explain(assessVersion(c, snap.amount, snap.term), { ...c, requested_amount: snap.amount, requested_term: snap.term });
  const found = factsOf(x).filter(f => f.section === section && f.fact.kind === kind && f.fact.ref === ref);
  if (found.length !== 1) return { ok: false, problem: 'the fact is not in this version' };
  return { ok: true, citation: { version, snapshot_sha256: snap.sha256, section, kind, ref, inserted_text: factText(version, found[0].fact) } };
}

const NOT_FOUND = why => ({ status: 'not_found', why });

export async function rebuildCitation(ctx, meta, state, applicationId, citation) {
  const problem = citationProblem(citation);
  if (problem) return { status: 'damaged', why: problem };
  if (meta.assessment?.data_sha256 !== ctx.assessment_id.data_sha256 || canonicalJson(meta.lending_rules) !== canonicalJson(ctx.lending_rules)) return NOT_FOUND('the workspace was made under other data or rules');
  const app = Object.hasOwn(state.apps, applicationId) ? state.apps[applicationId] : null;
  if (!app || citation.version >= app.versions.length) return NOT_FOUND('the cited version is not recorded');
  const recorded = app.versions[citation.version];
  if (recorded.sha256 !== citation.snapshot_sha256) return NOT_FOUND('the cited snapshot is not the recorded one');
  const c = ctx.cases.get(app.merchant_id);
  if (!c) return NOT_FOUND('the business is not in the data file');
  const again = await versionSnapshot(c, citation.version, recorded.amount, recorded.term);
  if (again.sha256 !== recorded.sha256 || canonicalJson(again.flat) !== canonicalJson(recorded.flat)) return NOT_FOUND('the assessment no longer gives the recorded snapshot');
  const x = explain(assessVersion(c, recorded.amount, recorded.term), { ...c, requested_amount: recorded.amount, requested_term: recorded.term });
  const found = factsOf(x).filter(f => f.section === citation.section && f.fact.kind === citation.kind && f.fact.ref === citation.ref);
  if (found.length !== 1) return NOT_FOUND(found.length ? 'the fact appears more than once' : 'the fact is not in this version');
  const text = factText(citation.version, found[0].fact);
  return { status: 'found', text, same: text === citation.inserted_text };
}
