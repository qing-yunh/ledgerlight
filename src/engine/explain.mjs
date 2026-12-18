
import { Frac } from './fraction.mjs';
import { POLICY } from './assess.mjs';

const min = (a, b) => (a.le(b) ? a : b);

export const MEASURES = Object.freeze([
  { id: 'S1', feature: 'F8', max: 30, dir: 'least', bands: [[Frac.of(2), 30], [Frac.of(3, 2), 20], [Frac.of(6, 5), 10]] },
  { id: 'S2', feature: 'F2', max: 20, dir: 'most', bands: [[Frac.of(3, 20), 20], [Frac.of(3, 10), 10]] },
  { id: 'S3', feature: 'F4', max: 10, dir: 'most', bands: [[Frac.of(1, 50), 10], [Frac.of(1, 20), 5]] },
  { id: 'S4', feature: 'F9', max: 20, dir: 'least', bands: [[Frac.of(2), 20], [Frac.of(1), 10]] },
  { id: 'S5', feature: 'F10', max: 20, dir: 'least', bands: [[Frac.of(6, 5), 20], [Frac.of(1), 10]] },
].map(m => Object.freeze({ ...m, bands: Object.freeze(m.bands.map(b => Object.freeze(b))) })));

export const TIER_POINTS = Object.freeze({ A: 70, B: 50 });

const RULE_FEATURES = [['F1', 'Q1'], ['F2', 'Q1'], ['F4', 'Q1'], ['F5', 'Q2'], ['F6', 'Q2'], ['F8', 'Q2'], ['F9', 'Q2'], ['F10', 'Q2']];

const DATA_CHECKS = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'];
const REVIEW_CHECKS = ['Q3', 'Q4', 'Q5'];

function lostPoints(r) {
  const lost = [];
  for (const m of MEASURES) {
    const points = r.scores[m.id];
    if (points === null || points === m.max) continue;
    const next = m.bands.filter(([, p]) => p > points).at(-1);
    lost.push({ ref: m.id, feature: m.feature, value: r.features[m.feature], points, max: m.max,
      next: { threshold: next[0], direction: m.dir === 'least' ? 'at_least' : 'at_most', points: next[1] }, extra: next[1] - points,
      evidence: `figure:${m.feature}` });
  }
  return lost.sort((a, b) => b.extra - a.extra || a.ref.localeCompare(b.ref));
}

function checkReason(r, id) {
  const q = r.checks[id];
  const base = { ref: id, kind: 'check', result: q.result, evidence: `check:${id}` };
  switch (id) {
    case 'Q1': return { ...base,
      value: { reported_days: q.reported_days, window_days: q.window_days, coverage: q.coverage,
        months_below: q.months.filter(m => Frac.of(m.reported, m.days).lt(POLICY.posCoverageMonth)).map(m => ({ month: m.month, reported: m.reported, days: m.days })) },
      requirement: { overall: POLICY.posCoverageOverall, every_month: POLICY.posCoverageMonth },
      gap: q.coverage.lt(POLICY.posCoverageOverall) ? POLICY.posCoverageOverall.sub(q.coverage) : null };
    case 'Q2': return { ...base, value: { statements_cover_window: q.statements_cover_window, opening_balance: q.opening_balance },
      requirement: { statements_cover_window: true, opening_balance: true }, gap: null };
    case 'Q3': return { ...base,
      value: { count: q.count, differences: q.differences === null ? null : q.differences.length, difference_total: q.difference_total,
        settled_total: q.settled_total, ratio: q.ratio, multiple_credits: q.multiple_credits.length, reasons: q.reasons },
      requirement: { tolerance: POLICY.settlementTolerance, one_credit_each: true },
      gap: q.ratio !== null && q.ratio.gt(POLICY.settlementTolerance) ? q.ratio.sub(POLICY.settlementTolerance) : null };
    case 'Q4': return { ...base, value: { mismatched_months: q.mismatched_months }, requirement: { every_month_agrees: true }, gap: null };
    case 'Q5': return { ...base, value: { declared: q.declared, observed: q.observed, relative: q.relative, special: q.special },
      requirement: { tolerance: POLICY.debtTolerance },
      gap: q.relative !== null && q.relative.gt(POLICY.debtTolerance) ? q.relative.sub(POLICY.debtTolerance) : null };
    default: throw new RangeError(`no explanation for check ${id}`);
  }
}

function requirementReason(r, c, id) {
  const f = r.features, pass = r.requirements[id];
  const base = { ref: id, kind: 'requirement', result: pass === null ? 'unknown' : pass ? 'met' : 'not_met', evidence: `rule:${id}` };
  if (id === 'H1') return { ...base, value: f.F11, requirement: POLICY.minTradingMonths, gap: pass === false ? POLICY.minTradingMonths - f.F11 : null };
  if (id === 'H2') {
    const cap = f.F1 === null ? null : min(POLICY.amountMultiple.mul(f.F1), Frac.of(POLICY.amountMax));
    const over = cap !== null && Frac.of(c.requested_amount).gt(cap) ? Frac.of(c.requested_amount).sub(cap) : null;
    return { ...base, value: { amount: c.requested_amount, term: c.requested_term, within_product_limits: r.limits.within },
      requirement: { cap, amount_min: POLICY.amountMin, amount_max: POLICY.amountMax, term_min: POLICY.termMin, term_max: POLICY.termMax },
      gap: pass === false ? over : null };
  }
  const shortfall = pass === false ? r.need.sub(f.F5) : null;
  return { ...base, value: { cover: f.F8, cash_flow: f.F5, repayments: r.need }, requirement: POLICY.minCover, gap: shortfall };
}

function unknownReasons(r) {
  return RULE_FEATURES.filter(([f]) => r.features[f] === null).map(([f, cause]) => ({ ref: f, kind: 'unknown', result: 'unknown', cause, evidence: `figure:${f}` }));
}

function scoreReason(r) {
  const target = r.step === 7 ? { tier: 'A', points: TIER_POINTS.A } : r.step === 8 ? { tier: 'B', points: TIER_POINTS.B } : null;
  return { ref: 'score', kind: 'score', result: r.tier, value: { total: r.total, tier: r.tier },
    requirement: target, gap: target ? target.points - r.total : null, evidence: 'rules' };
}

function toCheck(r, reasons) {
  const keys = [];
  const add = k => { if (!keys.includes(k)) keys.push(k); };
  if (r.step === 2) reasons.filter(x => x.kind === 'check').forEach(x => add(x.ref));
  if (r.step === 3) reasons.filter(x => x.kind === 'check').forEach(x => add(x.ref));
  if (r.step === 5) reasons.filter(x => x.kind === 'unknown').forEach(x => add(x.cause));
  if (r.step === 7) {
    for (const x of reasons.filter(y => y.kind === 'measure').sort((a, b) => a.ref.localeCompare(b.ref))) add(x.ref === 'S1' || x.ref === 'S5' ? 'S1S5' : x.ref);
  }
  return keys;
}

export function explain(r, c) {
  let reasons = [], change, also = null;
  switch (r.step) {
    case 1:
      reasons = [{ ref: 'Q6', kind: 'check', result: r.checks.Q6.result, value: c.legal_form, requirement: 'limited_company', gap: null, evidence: 'check:Q6' }];
      change = { kind: 'not_applicable' };
      break;
    case 2:
      reasons = [...DATA_CHECKS.filter(id => r.checks[id].result === 'insufficient').map(id => checkReason(r, id)), ...unknownReasons(r)];
      change = { kind: 'supply_data' };
      break;
    case 3: {
      reasons = DATA_CHECKS.filter(id => r.checks[id].result === 'review').map(id => checkReason(r, id));
      const reqs = ['H1', 'H2', 'H3'].map(id => requirementReason(r, c, id));
      also = { requirements: reqs, total: r.total, tier: r.tier };
      const blocked = reqs.some(x => x.result !== 'met') || r.total === null || r.tier === 'C';
      change = { kind: 'review_then_conditions', score: { total: r.total, tier: r.tier }, approval_possible_after_review: !blocked };
      break;
    }
    case 4:
      reasons = ['H1', 'H2', 'H3'].filter(id => r.requirements[id] === false).map(id => requirementReason(r, c, id));
      change = { kind: 'gap_only' };
      break;
    case 5:
      reasons = [...['H1', 'H2', 'H3'].filter(id => r.requirements[id] === null).map(id => requirementReason(r, c, id)), ...unknownReasons(r)];
      change = { kind: 'supply_data' };
      break;
    case 6: case 7: case 8: {
      const lost = lostPoints(r).map(x => ({ ...x, kind: 'measure', result: `${x.points}/${x.max}` }));
      reasons = [scoreReason(r), ...lost];
      change = r.step === 6 ? { kind: 'none' } : { kind: 'points_available', measures: lost.map(x => ({ ref: x.ref, extra: x.extra })) };
      break;
    }
    default: throw new RangeError(`unknown step ${r.step}`);
  }
  const [main, ...others] = reasons;
  return { step: r.step, recommendation: r.recommendation, main, others, also, change, check: toCheck(r, reasons) };
}

const characters = s => Array.from(String(s ?? '').trim()).length;

export function approvalConditions(r, { reviews = {}, reason = '' } = {}) {
  const insufficient = DATA_CHECKS.filter(id => r.checks[id].result === 'insufficient');
  const failing = ['H1', 'H2', 'H3'].filter(id => r.requirements[id] !== true);
  const unknownScores = MEASURES.map(m => m.id).filter(id => r.scores[id] === null);
  const toReview = REVIEW_CHECKS.filter(id => r.checks[id].result === 'review');
  const notExplained = toReview.filter(id => reviews[id] !== 'explained');
  const reasonNeeded = r.recommendation !== 'simulated_approval';
  const length = characters(reason);
  const reasonOk = length >= 20 && length <= 1000;
  const status = ok => (ok ? 'met' : 'unmet');
  return [
    { id: 'A1', status: status(r.checks.Q6.result === 'eligible'), detail: { eligibility: r.checks.Q6.result } },
    { id: 'A2', status: status(insufficient.length === 0), detail: { insufficient } },
    { id: 'A3', status: status(failing.length === 0), detail: { not_met: failing.filter(id => r.requirements[id] === false), unknown: failing.filter(id => r.requirements[id] === null) } },
    { id: 'A4', status: status(unknownScores.length === 0 && r.total !== null && r.tier !== null), detail: { unknown: unknownScores } },
    { id: 'A5', status: r.tier === null ? 'unknown' : status(r.tier === 'A' || r.tier === 'B'), detail: { tier: r.tier } },
    { id: 'A6', status: status(notExplained.length === 0), detail: { needs_review: toReview, not_explained: notExplained } },
    { id: 'A7', status: status(!reasonNeeded || reasonOk), detail: { required: reasonNeeded, characters: length, min: 20, max: 1000 } },
  ];
}

export const mayApprove = conditions => conditions.length === 7 && conditions.every(x => x.status === 'met');
