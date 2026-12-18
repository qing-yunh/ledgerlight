
import { Frac, ZERO } from './fraction.mjs';
import { addDays, completeMonths, dateRange, isIsoDate, monthEnd, monthKeys } from './dates.mjs';

export const POLICY = Object.freeze({
  windowStart: '2025-10-01',
  windowEnd: '2026-09-30',
  monthlyRate: Frac.of(1, 80),
  amountMin: 500000,
  amountMax: 5000000,
  termMin: 6,
  termMax: 24,
  minTradingMonths: 24,
  amountMultiple: Frac.of(3, 2),
  minCover: Frac.of(1),
  posCoverageOverall: Frac.of(95, 100),
  posCoverageMonth: Frac.of(80, 100),
  settlementTolerance: Frac.of(5, 1000),
  debtTolerance: Frac.of(10, 100),
  stressFall: Frac.of(1, 5),
});

export const CASH_FLOW_IN = ['settlement_in', 'other_operating_income', 'stock_purchase', 'fixed_operating', 'tax_payment', 'director_payment'];
export const CASH_FLOW_OUT = ['existing_debt_repayment', 'owner_injection', 'internal_transfer'];
const CATEGORIES = new Set([...CASH_FLOW_IN, ...CASH_FLOW_OUT]);


export function monthlyPayment(amount, term, rate = POLICY.monthlyRate) {
  let growth = Frac.of(1);
  const step = Frac.of(1).add(rate);
  for (let i = 0; i < term; i++) growth = growth.mul(step);
  return Number(Frac.of(amount).mul(rate).mul(growth).div(growth.sub(Frac.of(1))).round());
}

export function operatingCashFlow(totals) {
  return Frac.of(CASH_FLOW_IN.reduce((a, k) => a + (totals[k] || 0), 0), 12);
}

export function stressedCover(totals, f5, need) {
  const varying = Frac.of((totals.settlement_in || 0) + (totals.other_operating_income || 0) + (totals.stock_purchase || 0), 12);
  return f5.sub(POLICY.stressFall.mul(varying)).div(need);
}

export function salesSpread(monthly) {
  const n = monthly.length, mean = Frac.of(monthly.reduce((a, b) => a + b, 0), n);
  const variance = monthly.reduce((a, x) => { const d = Frac.of(x).sub(mean); return a.add(d.mul(d)); }, ZERO).div(Frac.of(n));
  return { mean, variance };
}

export function refundRate(refunds, gross) {
  return gross > 0 ? Frac.of(refunds, gross) : null;
}

export function debtCheck(declared, observed) {
  const d = Frac.of(declared);
  if (declared === 0) {
    return observed.isZero()
      ? { result: 'usable', relative: null, special: 'none-declared-none-seen' }
      : { result: 'review', relative: null, special: 'none-declared-some-seen' };
  }
  const relative = observed.sub(d).cmp(ZERO) < 0 ? d.sub(observed).div(d) : observed.sub(d).div(d);
  return { result: relative.le(POLICY.debtTolerance) ? 'usable' : 'review', relative, special: observed.isZero() ? 'declared-none-seen' : null };
}

const atLeast = (v, bands) => { if (v === null) return null; for (const [threshold, points] of bands) if (v.ge(threshold)) return points; return 0; };
export const scoreCover = v => atLeast(v, [[Frac.of(2), 30], [Frac.of(3, 2), 20], [Frac.of(6, 5), 10]]);
export const scoreBuffer = v => atLeast(v, [[Frac.of(2), 20], [Frac.of(1), 10]]);
export const scoreStress = v => atLeast(v, [[Frac.of(6, 5), 20], [Frac.of(1), 10]]);
export const scoreRefunds = v => (v === null ? null : v.le(Frac.of(1, 50)) ? 10 : v.le(Frac.of(1, 20)) ? 5 : 0);
export function scoreSteadiness(spread) {
  if (spread === null) return null;
  const m2 = spread.mean.mul(spread.mean);
  return spread.variance.le(Frac.of(9, 400).mul(m2)) ? 20 : spread.variance.le(Frac.of(9, 100).mul(m2)) ? 10 : 0;
}

export function decide({ eligible, availability, requirements, scores }) {
  const known = scores.every(s => s !== null);
  const total = known ? scores.reduce((a, b) => a + b, 0) : null;
  const tier = total === null ? null : total >= 70 ? 'A' : total >= 50 ? 'B' : 'C';
  const pick = (step, recommendation) => ({ step, recommendation, total, tier });
  if (!eligible) return pick(1, 'not_applicable');
  if (availability === 'insufficient') return pick(2, 'awaiting_information');
  if (availability === 'review') return pick(3, 'refer');
  if (requirements.some(r => r === false)) return pick(4, 'decline');
  if (requirements.some(r => r === null) || !known) return { ...pick(5, 'awaiting_information'), total: null, tier: null };
  return tier === 'A' ? pick(6, 'simulated_approval') : tier === 'B' ? pick(7, 'refer') : pick(8, 'decline');
}


const POS_STATUS = new Set(['open', 'closed']);
const isMissing = v => v === undefined || v === null;

function validate(c) {
  const fail = msg => { throw new TypeError(`${c.merchant_id || 'case'}: ${msg}`); };
  const int = v => Number.isSafeInteger(v);
  const pence = v => int(v) && v >= 0;
  const date = (v, what) => { if (!isIsoDate(v)) fail(`${what} ${JSON.stringify(v ?? null)} is not a real date (YYYY-MM-DD)`); };
  const unique = (items, key, what) => {
    const seen = new Set();
    for (const x of items) {
      if (typeof x[key] !== 'string' || x[key] === '') fail(`a ${what} has no identifier`);
      if (seen.has(x[key])) fail(`two ${what}s share the identifier ${x[key]}`);
      seen.add(x[key]);
    }
  };
  if (!int(c.requested_amount) || !int(c.requested_term)) fail('request must be whole numbers');
  date(c.application_date, 'application date');
  date(c.trading_start, 'trading start');

  const seen = new Set();
  for (const d of c.pos_days) {
    date(d.business_date, 'a card report date');
    if (seen.has(d.business_date)) fail(`two card reports for ${d.business_date}`);
    seen.add(d.business_date);
    if (!POS_STATUS.has(d.status)) fail(`card report ${d.business_date} has an unknown status`);
    if (!pence(d.gross_sales) || !pence(d.refunds) || !pence(d.transaction_count)) fail(`card report ${d.business_date} is not whole non-negative numbers`);
    if (d.status === 'closed' && d.gross_sales !== 0) fail(`card report ${d.business_date} is closed but has sales`);
  }

  unique(c.settlements, 'settlement_id', 'settlement');
  for (const s of c.settlements) {
    for (const k of ['period_start', 'period_end', 'payout_date']) date(s[k], `${s.settlement_id} ${k}`);
    if (![s.gross, s.refunds, s.fee, s.net].every(int)) fail(`${s.settlement_id} is not whole pence`);
  }

  const b = c.bank;
  unique(b.transactions, 'bank_tx_id', 'bank transaction');
  for (const t of b.transactions) {
    date(t.booking_date, `${t.bank_tx_id} booking date`);
    if (!int(t.amount)) fail(`${t.bank_tx_id} is not whole pence`);
    if (!CATEGORIES.has(t.category)) fail(`${t.bank_tx_id} has an unknown category`);
    if (!isMissing(t.settlement_ref) && typeof t.settlement_ref !== 'string') fail(`${t.bank_tx_id} has an unreadable settlement reference`);
  }
  for (const k of ['statement_start', 'statement_end', 'opening_balance_date']) if (!isMissing(b[k])) date(b[k], `bank ${k}`);
  if (!isMissing(b.opening_balance) && !int(b.opening_balance)) fail('opening balance is not whole pence');
  for (const m of b.month_end_balances) {
    if (typeof m.month !== 'string' || !isIsoDate(`${m.month}-01`) || m.month.length !== 7) fail('a month-end balance has no real month');
    if (!int(m.balance)) fail(`month-end balance ${m.month} is not whole pence`);
  }

  unique(c.debts, 'debt_id', 'declared debt');
  if (!c.debts.every(d => pence(d.monthly_payment))) fail('debt payments must be whole non-negative pence');
}


export function assessCase(c) {
  validate(c);
  const P = POLICY, lastVisible = addDays(c.application_date, -1);
  const inWindow = iso => iso >= P.windowStart && iso <= P.windowEnd && iso <= lastVisible;
  const months = monthKeys(P.windowStart, P.windowEnd);
  const windowDays = dateRange(P.windowStart, P.windowEnd);

  const pos = c.pos_days.filter(d => inWindow(d.business_date));
  const reportedDays = new Set(pos.map(d => d.business_date));
  const monthCoverage = months.map(m => {
    const days = windowDays.filter(d => d.startsWith(m));
    return { month: m, days: days.length, reported: days.filter(d => reportedDays.has(d)).length };
  });
  const complete = windowDays.every(d => reportedDays.has(d));
  const q1 = Frac.of(reportedDays.size, windowDays.length).ge(P.posCoverageOverall) && monthCoverage.every(x => Frac.of(x.reported, x.days).ge(P.posCoverageMonth));

  const b = c.bank;
  const covered = !isMissing(b.statement_start) && !isMissing(b.statement_end) && b.statement_start <= P.windowStart && b.statement_end >= P.windowEnd;
  const opening = !isMissing(b.opening_balance) && b.opening_balance_date === addDays(P.windowStart, -1);
  const q2 = covered && opening;

  const visibleTx = b.transactions.filter(t => t.booking_date <= lastVisible);
  const paid = c.settlements.filter(s => inWindow(s.payout_date));
  const matches = paid.map(s => {
    const credits = visibleTx.filter(t => t.category === 'settlement_in' && t.settlement_ref === s.settlement_id);
    const received = credits.reduce((a, t) => a + t.amount, 0);
    return { settlement_id: s.settlement_id, net: s.net, received, difference: received - s.net, credits: credits.map(t => t.bank_tx_id) };
  });
  const settledTotal = paid.reduce((a, s) => a + s.net, 0);
  const differenceTotal = covered ? matches.reduce((a, m) => a + Math.abs(m.difference), 0) : null;
  const multipleCredits = covered ? matches.filter(m => m.credits.length > 1).map(m => m.settlement_id) : null;
  const nonPositive = paid.some(s => s.net <= 0);
  const q3Ratio = covered && settledTotal > 0 ? Frac.of(differenceTotal, settledTotal) : null;
  const q3 = !covered ? null : !nonPositive && multipleCredits.length === 0 && q3Ratio !== null && q3Ratio.le(P.settlementTolerance);
  const q3Reasons = !covered ? [] : [
    multipleCredits.length > 0 && 'multiple_credits',
    q3Ratio !== null && !q3Ratio.le(P.settlementTolerance) && 'over_tolerance',
    nonPositive && 'non_positive_net',
    settledTotal <= 0 && 'nothing_settled',
  ].filter(Boolean);

  const windowTx = visibleTx.filter(t => inWindow(t.booking_date));
  const daily = new Map();
  if (q2) {
    let running = b.opening_balance;
    for (const day of windowDays) {
      running += windowTx.filter(t => t.booking_date === day).reduce((a, t) => a + t.amount, 0);
      daily.set(day, running);
    }
  }
  const recorded = new Map(b.month_end_balances.map(m => [m.month, m.balance]));
  const q4Mismatches = q2 ? months.filter(m => recorded.get(m) !== daily.get(monthEnd(`${m}-01`))) : null;
  const q4 = q2 ? q4Mismatches.length === 0 : null;
  const q4Months = q2 ? months.map(m => {
    const stated = recorded.has(m) ? recorded.get(m) : null, rebuilt = daily.get(monthEnd(`${m}-01`));
    return {
      month: m, stated, rebuilt, difference: stated === null ? null : stated - rebuilt, agrees: stated === rebuilt,
      transactions: windowTx.filter(t => t.booking_date.startsWith(m)).map(t => t.bank_tx_id),
    };
  }) : null;

  const recentMonths = months.slice(9);
  const declared = c.debts.reduce((a, d) => a + d.monthly_payment, 0);
  const recentRepayments = windowTx.filter(t => t.category === 'existing_debt_repayment' && recentMonths.includes(t.booking_date.slice(0, 7)));
  const observed = covered ? Frac.of(recentRepayments.reduce((a, t) => a + Math.abs(t.amount), 0), 3) : null;
  const q5 = covered ? debtCheck(declared, observed) : { result: 'unknown', relative: null, special: null };

  const q6 = c.legal_form === 'limited_company';
  const availability = !q1 || !q2 ? 'insufficient' : !q3 || !q4 || q5.result === 'review' ? 'review' : 'usable';
  const result = (v, yes, no) => (v === null ? 'unknown' : v ? yes : no);

  const net = d => d.gross_sales - d.refunds;
  const monthlyNet = months.map(m => pos.filter(d => d.business_date.startsWith(m)).reduce((a, d) => a + net(d), 0));
  const netTotal = pos.reduce((a, d) => a + net(d), 0), grossTotal = pos.reduce((a, d) => a + d.gross_sales, 0), refundTotal = pos.reduce((a, d) => a + d.refunds, 0);
  const f1 = complete ? Frac.of(netTotal, 12) : null;
  let spread = complete ? salesSpread(monthlyNet) : null;
  if (spread && spread.mean.isZero()) spread = null;
  const firstNine = monthlyNet.slice(0, 9).reduce((a, b2) => a + b2, 0), lastThree = monthlyNet.slice(9).reduce((a, b2) => a + b2, 0);
  const f3 = complete && firstNine > 0 ? Frac.of(lastThree, 3).div(Frac.of(firstNine, 9)) : null;
  const f4 = complete ? refundRate(refundTotal, grossTotal) : null;

  const totals = {};
  windowTx.forEach(t => { totals[t.category] = (totals[t.category] || 0) + t.amount; });
  const f5 = covered ? operatingCashFlow(totals) : null;
  const f6 = !covered ? null : observed.gt(Frac.of(declared)) ? observed : Frac.of(declared);
  const f7 = monthlyPayment(c.requested_amount, c.requested_term);
  const need = f6 === null ? null : f6.add(Frac.of(f7));
  const f8 = need === null ? null : f5.div(need);
  const bufferDays = windowDays.filter(d => d >= `${months[6]}-01`);
  const lowestDay = q2 ? bufferDays.reduce((lo, d) => (daily.get(d) < daily.get(lo) ? d : lo), bufferDays[0]) : null;
  const f9 = q2 ? Frac.of(daily.get(lowestDay)).div(need) : null;
  const f10 = need === null ? null : stressedCover(totals, f5, need);
  const f11 = completeMonths(c.trading_start, c.application_date);

  const inMonth = (t, m) => t.booking_date.startsWith(m);
  const salesMonths = monthCoverage.map(x => {
    const rows = pos.filter(d => d.business_date.startsWith(x.month));
    return { ...x, gross: rows.reduce((a, d) => a + d.gross_sales, 0), refunds: rows.reduce((a, d) => a + d.refunds, 0), net: rows.reduce((a, d) => a + net(d), 0) };
  });
  const included = new Set(CASH_FLOW_IN);
  const cashFlowMonthly = covered ? months.map(m => windowTx.filter(t => included.has(t.category) && inMonth(t, m)).reduce((a, t) => a + t.amount, 0)) : null;
  const categoryTotals = [...CASH_FLOW_IN, ...CASH_FLOW_OUT].map(k => ({
    category: k, included: included.has(k), total: totals[k] || 0, records: windowTx.filter(t => t.category === k).map(t => t.bank_tx_id),
  }));
  const repaidByMonth = recentMonths.map(m => ({ month: m, total: recentRepayments.filter(t => inMonth(t, m)).reduce((a, t) => a + Math.abs(t.amount), 0) }));
  const bufferBalances = q2 ? bufferDays.map(d => ({ date: d, balance: daily.get(d) })) : null;
  const settlementStatus = c.settlements.map(s => ({
    settlement_id: s.settlement_id, period_start: s.period_start, period_end: s.period_end, payout_date: s.payout_date, net: s.net,
    used: inWindow(s.payout_date), side: s.payout_date < P.windowStart ? 'before' : inWindow(s.payout_date) ? 'in' : 'after',
  }));
  const matchById = new Map(matches.map(m => [m.settlement_id, m]));
  const posWindow = { field: 'business_date', from: P.windowStart, to: P.windowEnd, before: c.application_date };
  const bankWindow = { field: 'booking_date', from: P.windowStart, to: P.windowEnd, before: c.application_date };

  const withinLimits = c.requested_amount >= P.amountMin && c.requested_amount <= P.amountMax && c.requested_term >= P.termMin && c.requested_term <= P.termMax;
  const h1 = f11 >= P.minTradingMonths;
  const h2 = !withinLimits ? false : f1 === null ? null : Frac.of(c.requested_amount).le(P.amountMultiple.mul(f1));
  const h3 = f8 === null ? null : f8.ge(P.minCover);
  const scores = [scoreCover(f8), scoreSteadiness(spread), scoreRefunds(f4), scoreBuffer(f9), scoreStress(f10)];
  const decision = decide({ eligible: q6, availability, requirements: [h1, h2, h3], scores });

  return {
    merchant_id: c.merchant_id,
    checks: {
      Q1: { result: q1 ? 'usable' : 'insufficient', reported_days: reportedDays.size, window_days: windowDays.length, coverage: Frac.of(reportedDays.size, windowDays.length), complete, months: monthCoverage },
      Q2: { result: q2 ? 'usable' : 'insufficient', statements_cover_window: covered, opening_balance: opening },
      Q3: {
        result: result(q3, 'usable', 'review'), count: paid.length, settled_total: settledTotal, difference_total: differenceTotal, ratio: q3Ratio,
        differences: covered ? matches.filter(m => m.difference !== 0) : null, multiple_credits: multipleCredits, reasons: q3Reasons,
      },
      Q4: { result: result(q4, 'usable', 'review'), mismatched_months: q4Mismatches, months: q4Months },
      Q5: { result: q5.result, declared, observed, relative: q5.relative, special: q5.special },
      Q6: { result: q6 ? 'eligible' : 'not_applicable' },
    },
    availability,
    features: { F1: f1, F2: spread, F3: f3, F4: f4, F5: f5, F6: f6, F7: f7, F8: f8, F9: f9, F10: f10, F11: f11 },
    sales: {
      monthly_net: monthlyNet, gross_total: grossTotal, refund_total: refundTotal, net_total: netTotal, reported_months: monthCoverage.filter(x => x.reported > 0).length,
      reported_month_average: monthCoverage.some(x => x.reported > 0) ? Frac.of(netTotal, monthCoverage.filter(x => x.reported > 0).length) : null,
    },
    need,
    limits: { within: withinLimits, amount_cap: f1 === null ? null : P.amountMultiple.mul(f1) },
    buffer: { lowest_day: lowestDay, lowest_balance: q2 ? daily.get(lowestDay) : null },
    requirements: { H1: h1, H2: h2, H3: h3 },
    scores: { S1: scores[0], S2: scores[1], S3: scores[2], S4: scores[3], S5: scores[4] },
    ...decision,
    months: salesMonths,
    cash_flow: { monthly: cashFlowMonthly, categories: categoryTotals },
    debts_seen: { months: repaidByMonth },
    balances: bufferBalances,
    settlements: settlementStatus.map(s => ({ ...s, ...(matchById.has(s.settlement_id) ? { received: matchById.get(s.settlement_id).received, difference: matchById.get(s.settlement_id).difference, credits: matchById.get(s.settlement_id).credits } : {}) })),
    trace: {
      card_reports: {
        window: posWindow, condition: { records: 'pos_days', reported: true }, key: 'business_date',
        used: pos.map(d => d.business_date).sort(), missing: windowDays.filter(d => !reportedDays.has(d)),
        support: c.pos_days.filter(d => !inWindow(d.business_date)).map(d => d.business_date).sort(),
      },
      settlements: {
        window: { field: 'payout_date', from: P.windowStart, to: P.windowEnd, before: c.application_date }, key: 'settlement_id',
        condition: { credits: 'settlement_in with the same settlement_ref, booked before the application date' },
        used: matches.map(m => ({ settlement_id: m.settlement_id, credits: m.credits })), not_used: settlementStatus.filter(s => !s.used).map(s => s.settlement_id),
      },
      cash_flow: {
        window: bankWindow, key: 'bank_tx_id', condition: { categories: CASH_FLOW_IN, left_out: CASH_FLOW_OUT },
        records: Object.fromEntries(CASH_FLOW_IN.map(k => [k, windowTx.filter(t => t.category === k).map(t => t.bank_tx_id)])),
        left_out: Object.fromEntries(CASH_FLOW_OUT.map(k => [k, windowTx.filter(t => t.category === k).map(t => t.bank_tx_id)])),
      },
      debts: {
        key: 'debt_id / bank_tx_id', declared: c.debts.map(d => d.debt_id), observed: recentRepayments.map(t => t.bank_tx_id),
        window: { field: 'booking_date', from: `${recentMonths[0]}-01`, to: P.windowEnd, before: c.application_date }, condition: { categories: ['existing_debt_repayment'] },
      },
      balance: q2 ? {
        window: { field: 'booking_date', from: bufferDays[0], to: bufferDays.at(-1), before: c.application_date }, key: 'bank_tx_id',
        source: {
          opening_balance: b.opening_balance, opening_balance_date: b.opening_balance_date, lowest_day: lowestDay, lowest_balance: daily.get(lowestDay),
          transactions: windowTx.filter(t => t.booking_date <= lowestDay).map(t => t.bank_tx_id),
        },
      } : null,
      month_end: q2 ? {
        window: bankWindow, key: 'bank_tx_id', condition: { every_transaction: true },
        source: { opening_balance: b.opening_balance, opening_balance_date: b.opening_balance_date },
      } : null,
      features: {
        F1: ['card_reports'], F2: ['card_reports'], F3: ['card_reports'], F4: ['card_reports'], F5: ['cash_flow'], F6: ['debts'],
        F7: ['request'], F8: ['cash_flow', 'debts', 'request'], F9: ['balance', 'debts', 'request'], F10: ['cash_flow', 'debts', 'request'], F11: ['business'],
      },
    },
  };
}

export function assessApplications(dataset) {
  if (!dataset || !Array.isArray(dataset.cases)) throw new TypeError('the data file has no list of applications');
  const ids = dataset.cases.map(c => c && c.merchant_id);
  if (new Set(ids).size !== ids.length) throw new TypeError('two applications share a merchant identifier');
  return dataset.cases.map(c => {
    try {
      return { merchant_id: c.merchant_id, application: c, result: assessCase(c), error: null };
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      return { merchant_id: c.merchant_id, application: c, result: null, error: e.message };
    }
  });
}

export function assessDataset(dataset) {
  const ids = dataset.cases.map(c => c.merchant_id);
  if (new Set(ids).size !== ids.length) throw new TypeError('two applications share a merchant identifier');
  return dataset.cases.map(assessCase);
}

export function flatten(r) {
  const v = x => (x === null || x === undefined ? 'unknown' : typeof x === 'boolean' ? (x ? 'pass' : 'fail') : String(x));
  const f = r.features;
  return {
    'Q1.result': r.checks.Q1.result, 'Q1.reported_days': v(r.checks.Q1.reported_days), 'Q1.complete': v(r.checks.Q1.complete ? 'yes' : 'no'),
    'Q2.result': r.checks.Q2.result, 'Q2.statements_cover_window': v(r.checks.Q2.statements_cover_window), 'Q2.opening_balance': v(r.checks.Q2.opening_balance),
    'Q3.result': r.checks.Q3.result, 'Q3.count': v(r.checks.Q3.count), 'Q3.settled_total': v(r.checks.Q3.settled_total), 'Q3.difference_total': v(r.checks.Q3.difference_total),
    'Q3.differences': v(r.checks.Q3.differences && r.checks.Q3.differences.length), 'Q3.multiple_credits': v(r.checks.Q3.multiple_credits && r.checks.Q3.multiple_credits.length),
    'Q4.result': r.checks.Q4.result,
    'Q5.result': r.checks.Q5.result, 'Q5.declared': v(r.checks.Q5.declared), 'Q5.observed': v(r.checks.Q5.observed),
    'Q6.result': r.checks.Q6.result,
    availability: r.availability,
    F1: v(f.F1), 'F2.mean': v(f.F2 && f.F2.mean), 'F2.variance': v(f.F2 && f.F2.variance), F3: v(f.F3), F4: v(f.F4), F5: v(f.F5), F6: v(f.F6), F7: v(f.F7), F8: v(f.F8),
    F9: v(f.F9), 'F9.lowest_balance': v(r.buffer.lowest_balance), F10: v(f.F10), F11: v(f.F11),
    H1: v(r.requirements.H1), H2: v(r.requirements.H2), H3: v(r.requirements.H3),
    S1: v(r.scores.S1), S2: v(r.scores.S2), S3: v(r.scores.S3), S4: v(r.scores.S4), S5: v(r.scores.S5),
    total: v(r.total), tier: v(r.tier), step: v(r.step), recommendation: r.recommendation,
  };
}
