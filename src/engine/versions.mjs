
import { assessCase, flatten, POLICY } from './assess.mjs';
import { approvalConditions, explain, MEASURES } from './explain.mjs';
import { addDays, dateRange } from './dates.mjs';
import { OFFER_VALID_DAYS } from './loan.mjs';
import { hasLoneSurrogate, sha256Hex } from '../workspace/canonical.mjs';

const REVIEW_CHECKS = ['Q3', 'Q4', 'Q5'];
const text = v => (v === null || v === undefined ? null : String(v));


export function assessVersion(c, amount, term) {
  return assessCase({ ...c, requested_amount: amount, requested_term: term });
}

export async function versionSnapshot(c, version, amount, term) {
  const r = assessVersion(c, amount, term);
  const flat = flatten(r);
  return { terms_version: version, amount, term, flat, sha256: await sha256Hex(flat),
    step: Number(flat.step), recommendation: flat.recommendation, total: flat.total, tier: flat.tier };
}

export const assessmentDates = c => ({ base_date: c.application_date, data_to: addDays(c.application_date, -1) });


export function reviewBasis(r, check) {
  const q = r.checks[check];
  switch (check) {
    case 'Q3': return {
      check, result: q.result, reasons: [...q.reasons], count: q.count, settled_total: q.settled_total, difference_total: q.difference_total,
      differences: q.differences === null ? null : q.differences.map(d => ({ settlement_id: d.settlement_id, net: d.net, received: d.received, difference: d.difference })),
      multiple_credits: q.multiple_credits === null ? null : [...q.multiple_credits],
    };
    case 'Q4': return {
      check, result: q.result,
      mismatches: q.months === null ? null : q.months.filter(m => !m.agrees).map(m => ({ month: m.month, stated: m.stated, rebuilt: m.rebuilt })),
    };
    case 'Q5': return { check, result: q.result, declared: q.declared, observed: text(q.observed), relative: text(q.relative), special: q.special };
    default: throw new RangeError(`${check} is not a check that can need review`);
  }
}

export async function reviewBases(r) {
  const out = {};
  for (const check of REVIEW_CHECKS) {
    const basis = reviewBasis(r, check);
    out[check] = { basis, sha256: await sha256Hex(basis) };
  }
  return out;
}


const TRIM = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005,
  0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]);

export function trimText(s) {
  const cps = Array.from(s);
  let a = 0, b = cps.length;
  while (a < b && TRIM.has(cps[a].codePointAt(0))) a++;
  while (b > a && TRIM.has(cps[b - 1].codePointAt(0))) b--;
  return cps.slice(a, b).join('');
}

export const countChars = s => Array.from(s).length;

export const OPINION_LIMITS = Object.freeze({ risks: [1, 1000], mitigants: [1, 1000], recommendation: [20, 1000] });

export function opinionProblems(opinion) {
  if (opinion === null || typeof opinion !== 'object') return ['no opinion'];
  const problems = [];
  for (const [field, [lo, hi]] of Object.entries(OPINION_LIMITS)) {
    const v = opinion[field];
    if (typeof v !== 'string') { problems.push(`${field} is not text`); continue; }
    if (hasLoneSurrogate(v)) { problems.push(`${field} has a character that cannot be stored`); continue; }
    const n = countChars(trimText(v));
    if (n < lo || n > hi) problems.push(`${field} has ${n} characters; it needs ${lo} to ${hi}`);
  }
  return problems;
}


export async function versionConditions(r, { reviews = [], opinion = null } = {}) {
  const base = approvalConditions(r, {});
  const bases = await reviewBases(r);
  const toReview = REVIEW_CHECKS.filter(id => r.checks[id].result === 'review');
  const notExplained = toReview.filter(id => !reviews.some(v => v.check === id && v.outcome === 'explained' && v.basis_sha256 === bases[id].sha256));
  const problems = opinionProblems(opinion);
  return [
    ...base.slice(0, 5),
    { id: 'A6', status: notExplained.length === 0 ? 'met' : 'unmet', detail: { needs_review: toReview, not_explained: notExplained } },
    { id: 'A7', status: problems.length === 0 ? 'met' : 'unmet', detail: { opinion: problems } },
  ];
}

export const allMet = conditions => conditions.length === 7 && conditions.every(x => x.status === 'met');


export function groupDates(dates) {
  const set = new Set(dates);
  const out = [];
  const months = [...new Set(dates.map(d => d.slice(0, 7)))].sort();
  for (const m of months) {
    const days = dateRange(`${m}-01`, monthEndOf(m));
    if (days.every(d => set.has(d))) { out.push({ month: m }); continue; }
    let run = null;
    for (const d of days) {
      if (set.has(d)) {
        if (run && addDays(run.to, 1) === d) run.to = d;
        else { run = { from: d, to: d }; out.push(run); }
      }
    }
  }
  return out;
}
const nextMonth = m => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
const monthEndOf = m => addDays(`${nextMonth(m)}-01`, -1);

export const mayRequestInformation = r => r.recommendation === 'awaiting_information' || r.recommendation === 'refer';

export function informationItems(r, c) {
  const items = [];
  const missingDays = r.trace.card_reports.missing;
  if (missingDays.length > 0 && (r.checks.Q1.result === 'insufficient' || r.features.F1 === null)) {
    items.push({ id: 'I-POS', required: true, values: { missing: groupDates(missingDays) } });
  }
  const q2 = r.checks.Q2;
  if (!q2.statements_cover_window) {
    const b = c.bank, from = POLICY.windowStart, to = POLICY.windowEnd, gaps = [];
    if (!b.statement_start || !b.statement_end) gaps.push({ from, to });
    else {
      if (b.statement_start > from) gaps.push({ from, to: addDays(b.statement_start, -1) < to ? addDays(b.statement_start, -1) : to });
      if (b.statement_end < to) gaps.push({ from: addDays(b.statement_end, 1) > from ? addDays(b.statement_end, 1) : from, to });
    }
    items.push({ id: 'I-STATEMENTS', required: true, values: { missing: gaps } });
  }
  if (!q2.opening_balance) items.push({ id: 'I-OPENING', required: true, values: { balance_on: addDays(POLICY.windowStart, -1) } });
  if (r.checks.Q3.result === 'review') {
    const q = r.checks.Q3;
    const ids = [...new Set([...(q.differences || []).map(d => d.settlement_id), ...(q.multiple_credits || [])])].sort();
    items.push({ id: 'I-SETTLEMENT', required: false, values: { settlements: ids, difference_total: q.difference_total } });
  }
  if (r.checks.Q4.result === 'review') items.push({ id: 'I-BALANCES', required: false, values: { months: [...r.checks.Q4.mismatched_months] } });
  if (r.checks.Q5.result === 'review') items.push({ id: 'I-DEBTS', required: false, values: { declared: r.checks.Q5.declared, observed: text(r.checks.Q5.observed) } });
  if (r.step === 7) {
    const lost = id => { const m = MEASURES.find(x => x.id === id); return r.scores[id] !== null && r.scores[id] < m.max; };
    if (lost('S1') || lost('S5')) items.push({ id: 'I-CASHFLOW', required: false, values: {} });
    if (lost('S2')) items.push({ id: 'I-SALES', required: false, values: {} });
    if (lost('S3')) items.push({ id: 'I-REFUNDS', required: false, values: {} });
    if (lost('S4')) items.push({ id: 'I-BALANCE-LOW', required: false, values: {} });
  }
  return items;
}

export function informationRequestProblems(r, c, selected, note = '') {
  if (!mayRequestInformation(r)) return ['information can be requested only when the engine says awaiting information or refer'];
  const items = informationItems(r, c), ids = new Set(items.map(x => x.id)), problems = [];
  if (!Array.isArray(selected) || selected.length === 0) problems.push('the request lists no items');
  else {
    if (new Set(selected).size !== selected.length) problems.push('an item is listed twice');
    for (const id of selected) if (!ids.has(id)) problems.push(`${id} does not apply to this version`);
  }
  for (const x of items) if (x.required && !(Array.isArray(selected) && selected.includes(x.id))) problems.push(`${x.id} is required`);
  if (typeof note !== 'string' || hasLoneSurrogate(note)) problems.push('the note is not valid text');
  else if (countChars(trimText(note)) > 500) problems.push('the note is longer than 500 characters');
  return problems;
}


const DECLINE_REASON = { H1: 'trading_history', H2: 'amount_over_limit', H3: 'repayments_not_covered', score: 'policy_score' };

export function noticeFor({ decision, version, request, r, c, issuedOn = null, items = [], note = '' }) {
  if (decision === 'approve') {
    const values = { amount: version.amount, term: version.term, instalment: Number(version.flat.F7), valid_until: addDays(issuedOn, OFFER_VALID_DAYS) };
    return version.terms_version === 0 ? { template: 'N-APPROVE', values }
      : { template: 'N-APPROVE-CHANGED', values: { ...values, requested_amount: request.amount, requested_term: request.term } };
  }
  if (decision === 'decline') {
    if (r.recommendation !== 'decline') return { template: 'N-DECLINE-REVIEW', values: {} };
    const ref = explain(r, c).main.ref;
    if (!(ref in DECLINE_REASON)) throw new RangeError(`no decline reason for ${ref}`);
    return { template: 'N-DECLINE-REASON', values: { reason: DECLINE_REASON[ref] } };
  }
  if (decision === 'request_information') {
    const all = informationItems(r, c);
    return { template: 'N-INFO', values: { items: all.filter(x => items.includes(x.id)).map(x => ({ id: x.id, values: x.values })), note: trimText(note) } };
  }
  throw new RangeError(`unknown decision ${decision}`);
}
