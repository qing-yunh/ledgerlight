
import { Frac } from '../engine/fraction.mjs';
import { cvText, exactText, percentText, poundsText, ratioText } from '../engine/display.mjs';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const monthLabel = key => `${MONTHS[+key.slice(5, 7) - 1]} ${key.slice(0, 4)}`;
export const monthShort = key => MONTHS[+key.slice(5, 7) - 1];
export const monthLong = key => `${LONG[+key.slice(5, 7) - 1]} ${key.slice(0, 4)}`;
export function dateLabel(iso, { weekday = false, year = true } = {}) {
  const d = new Date(`${iso}T00:00:00Z`);
  return `${weekday ? `${DAYS[d.getUTCDay()]} ` : ''}${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year ? ` ${d.getUTCFullYear()}` : ''}`;
}
const longDate = iso => `${+iso.slice(8, 10)} ${LONG[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
const list = items => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

export const THRESHOLDS = {
  cover: [Frac.of(1), Frac.of(6, 5), Frac.of(3, 2), Frac.of(2)],
  buffer: [Frac.of(1), Frac.of(2)],
  stress: [Frac.of(1), Frac.of(6, 5)],
  refunds: [Frac.of(1, 50), Frac.of(1, 20)],
  coverage: [Frac.of(95, 100)],
  settlement: [Frac.of(5, 1000)],
  debt: [Frac.of(10, 100)],
};

export const OUTCOMES = {
  simulated_approval: 'approve', refer: 'refer', decline: 'decline', awaiting_information: 'wait', not_applicable: 'na',
};
const QUALITY = { usable: 'ok', review: 'warn', insufficient: 'bad' };

export const CATEGORY = {
  settlement_in: ['Card settlements received', 'Card sales paid out after refunds and fees'],
  other_operating_income: ['Other trading income', 'Cash takings paid in'],
  stock_purchase: ['Stock purchases', 'Rise and fall with sales'],
  fixed_operating: ['Fixed costs', 'Rent, wages and utilities'],
  tax_payment: ['Tax', 'VAT and corporation tax'],
  director_payment: ['Director payments', 'Salary and dividends'],
  existing_debt_repayment: ['Repayments to existing lenders', 'Counted separately, as existing repayments'],
  owner_injection: ['Money put in by the owners', 'Not trading income'],
  internal_transfer: ['Transfers to savings', "Money moved between the business's own accounts"],
};

function guardedFigure(text, value, thresholds, percent = false) {
  if (value === null || !/^[<>]/.test(text)) return { text, exact: null };
  const scale = Frac.of(percent ? 100 : 1), dp = percent ? 1 : 2;
  const t = thresholds.find(x => !value.eq(x) && value.mul(scale).toFixed(dp) === x.mul(scale).toFixed(dp));
  let places = 4;
  while (places < 12 && exactText(value.mul(scale), places) === exactText(t.mul(scale), places)) places += 1;
  const shown = `${t.mul(scale).toFixed(dp)}${percent ? '%' : ''}`;
  if (exactText(value.mul(scale), places) === exactText(t.mul(scale), places)) {
    return { text, exact: `exactly ${value.n}/${value.d}, ${value.lt(t) ? 'less' : 'more'} than ${shown}` };
  }
  return { text, exact: `${exactText(value.mul(scale), places)}${percent ? '%' : ''} against ${shown}` };
}

function settledShare(ratio) {
  const text = percentText(ratio, THRESHOLDS.settlement, 2);
  return text === '0.00%' && !ratio.isZero() ? '< 0.01%' : text;
}

export function summary(app) {
  const c = app.application;
  const base = {
    id: c.merchant_id, name: c.display_name, sector: c.sector, since: monthLabel(c.trading_start.slice(0, 7)),
    amount: c.requested_amount, term: c.requested_term, purpose: c.purpose,
  };
  if (app.error) return { ...base, error: app.error, quality: 'error', outcome: null };
  const r = app.result;
  return {
    ...base, error: null, quality: QUALITY[r.availability], outcome: OUTCOMES[r.recommendation], step: r.step,
    repayment: r.features.F7, cover: ratioText(r.features.F8, THRESHOLDS.cover), total: r.total, tier: r.tier,
  };
}

const missingMonths = r => r.checks.Q1.months.filter(m => m.reported === 0).map(m => monthLabel(m.month));

export function dataChecks(r) {
  const q = r.checks, rows = [];
  const missing = missingMonths(r), partial = q.Q1.months.filter(m => m.reported > 0 && m.reported < m.days);
  rows.push({
    name: 'Card sales reports', rule: 'At least 95% of days, and 80% in every month', result: QUALITY[q.Q1.result], records: 'pos',
    value: `${percentText(q.Q1.coverage, THRESHOLDS.coverage)} of days reported (${q.Q1.reported_days} of ${q.Q1.window_days})${missing.length ? `; none for ${list(missing)}` : partial.length ? `; ${q.Q1.window_days - q.Q1.reported_days} days missing` : '; every day reported'}`,
  });
  const q2 = q.Q2.result === 'usable' ? 'All 12 months, with an opening balance'
    : list([!q.Q2.statements_cover_window && 'Statements do not cover the 12 months', !q.Q2.opening_balance && 'no opening balance for 30 September 2025'].filter(Boolean));
  rows.push({ name: 'Bank statements', rule: 'The whole 12 months, with an opening balance', result: QUALITY[q.Q2.result], value: q2.charAt(0).toUpperCase() + q2.slice(1) });
  const diff = q.Q3.differences;
  rows.push({
    name: 'Settlements reconcile', rule: 'Each settlement paid in one bank credit; differences no more than 0.5% of the amount settled', records: q.Q3.result === 'unknown' ? null : 'settlements',
    result: q.Q3.result === 'unknown' ? 'unknown' : QUALITY[q.Q3.result],
    value: q.Q3.result === 'unknown' ? 'Cannot be checked without bank statements for the 12 months'
      : `${diff.length ? `${diff.length} of the ${q.Q3.count} settlements paid in the 12 months differ from the bank: ${poundsText(q.Q3.difference_total)} in total (${settledShare(q.Q3.ratio)}, ${q.Q3.reasons.includes('over_tolerance') ? 'above' : 'within'} the 0.5% allowed)` : `All ${q.Q3.count} settlements paid in the 12 months matched their amounts`}${q.Q3.multiple_credits.length ? `; ${q.Q3.multiple_credits.length} paid in more than one bank credit` : ''}`,
  });
  rows.push({
    name: 'Balances add up', rule: 'Every month-end balance agrees with the transactions', records: q.Q4.result === 'unknown' ? null : 'monthend',
    result: q.Q4.result === 'unknown' ? 'unknown' : QUALITY[q.Q4.result],
    value: q.Q4.result === 'unknown' ? 'Cannot be checked without an opening balance and statements for the 12 months'
      : q.Q4.mismatched_months.length ? `${q.Q4.mismatched_months.length} month-end balances do not agree: ${list(q.Q4.mismatched_months.map(monthLabel))}` : 'All 12 month-end balances agree',
  });
  const q5 = q.Q5;
  rows.push({
    name: 'Declared debts match the bank', rule: 'Within 10% of the declared amount', records: q5.result === 'unknown' ? null : 'debts',
    result: q5.result === 'unknown' ? 'unknown' : QUALITY[q5.result],
    value: q5.result === 'unknown' ? 'Cannot be checked without bank statements for the 12 months'
      : q5.special === 'none-declared-none-seen' ? 'None declared, and none seen in the bank'
        : q5.special === 'none-declared-some-seen' ? `None declared, but ${poundsText(q5.observed)} a month seen in the bank`
          : `Bank repayments differ from those declared by ${percentText(q5.relative, THRESHOLDS.debt)}`,
  });
  rows.push({ name: 'Eligible business', rule: 'UK limited companies only', result: q.Q6.result === 'eligible' ? 'ok' : 'bad', value: q.Q6.result === 'eligible' ? 'UK limited company' : 'Not a UK limited company' });
  return rows;
}

export function figures(r, c) {
  const f = r.features;
  const unknownSales = `Needs a report for every day; ${r.checks.Q1.reported_days} of ${r.checks.Q1.window_days} days reported`;
  const cover = guardedFigure(ratioText(f.F8, THRESHOLDS.cover), f.F8, THRESHOLDS.cover);
  const stress = guardedFigure(ratioText(f.F10, THRESHOLDS.stress), f.F10, THRESHOLDS.stress);
  const buffer = guardedFigure(ratioText(f.F9, THRESHOLDS.buffer), f.F9, THRESHOLDS.buffer);
  const refunds = guardedFigure(percentText(f.F4, THRESHOLDS.refunds), f.F4, THRESHOLDS.refunds, true);
  return [
    { label: 'Average monthly net card sales', value: poundsText(f.F1, 0), fn: 1, unknown: f.F1 === null,
      note: f.F1 === null ? `${unknownSales}.${r.sales.reported_month_average ? ` The ${r.sales.reported_months} months with reports average ${poundsText(r.sales.reported_month_average, 0)}, for information only` : ''}` : 'Gross card sales less refunds' },
    { label: 'Average monthly operating cash flow', value: poundsText(f.F5, 0), fn: 2, unknown: f.F5 === null, note: f.F5 === null ? 'Needs bank statements for the 12 months' : 'From the bank account, before debt repayments' },
    { label: 'Existing debt repayments', value: f.F6 === null ? 'Unknown' : `${poundsText(f.F6, 0)} a month`, fn: 3, unknown: f.F6 === null, note: 'The higher of declared and seen in the bank' },
    { label: 'New loan repayment', value: `${poundsText(f.F7)} a month`, fn: 4, note: `${poundsText(c.requested_amount, 0)} over ${c.requested_term} months at 1.25% a month` },
    { label: 'Debt service cover', value: cover.text, exact: cover.exact, fn: 5, unknown: f.F8 === null, note: f.F8 === null ? 'Needs operating cash flow' : `${poundsText(f.F5, 0)} ÷ ${poundsText(r.need)} needed each month` },
    { label: 'Cover if sales fall 20%', value: stress.text, exact: stress.exact, fn: 6, unknown: f.F10 === null, note: 'Stock purchases fall with sales; fixed costs stay' },
    { label: 'Cash buffer', value: buffer.text, exact: buffer.exact, fn: 7, unknown: f.F9 === null,
      note: f.F9 === null ? 'Needs an opening balance and statements for the 12 months' : `Lowest balance ${poundsText(r.buffer.lowest_balance, 0)} in the last 6 months ÷ monthly repayments` },
    { label: 'Steadiness of sales', value: cvText(f.F2), fn: 8, unknown: f.F2 === null, note: f.F2 === null ? unknownSales : 'How far monthly sales move around their average' },
    { label: 'Refund rate', value: refunds.text, exact: refunds.exact, fn: 9, unknown: f.F4 === null, note: f.F4 === null ? unknownSales : 'Refunds ÷ gross card sales (before refunds)' },
    { label: 'Recent trend (for context)', value: ratioText(f.F3), fn: 10, unknown: f.F3 === null, note: 'Last 3 months ÷ the previous 9; not scored' },
  ];
}

export function requirements(r, c) {
  const f = r.features;
  const cover = guardedFigure(ratioText(f.F8, THRESHOLDS.cover[0]), f.F8, [THRESHOLDS.cover[0]]);
  const limit = !r.limits.within ? `${poundsText(c.requested_amount, 0)} over ${c.requested_term} months; outside the product limits`
    : r.limits.amount_cap === null ? `${poundsText(c.requested_amount, 0)}; limit unknown` : `${poundsText(c.requested_amount, 0)}; limit ${poundsText(r.limits.amount_cap, 0)}`;
  return [
    { name: 'Time trading', value: `${f.F11} months`, rule: 'At least 24 months', pass: r.requirements.H1 },
    { name: 'Amount within limits', value: limit, rule: 'Up to 1.5 × average monthly net card sales; £5,000–£50,000 over 6–24 months', pass: r.requirements.H2 },
    { name: 'Repayments covered', value: cover.text, exact: cover.exact, rule: 'Debt service cover at least 1.00', pass: r.requirements.H3 },
  ];
}

export function scored(r) {
  const f = r.features, s = r.scores;
  const row = (name, text, value, thresholds, bands, pts, max, percent = false) => {
    const g = guardedFigure(text, value, thresholds, percent);
    return { name, value: g.text, exact: g.exact, bands, pts, max };
  };
  return [
    row('Debt service cover', ratioText(f.F8, THRESHOLDS.cover), f.F8, THRESHOLDS.cover, '2.00+: 30 · 1.50–1.99: 20 · 1.20–1.49: 10 · 1.00–1.19: 0', s.S1, 30),
    { name: 'Steadiness of sales', value: cvText(f.F2), exact: null, bands: 'up to 0.15: 20 · up to 0.30: 10 · above: 0', pts: s.S2, max: 20 },
    row('Refund rate', percentText(f.F4, THRESHOLDS.refunds), f.F4, THRESHOLDS.refunds, 'up to 2%: 10 · up to 5%: 5 · above: 0', s.S3, 10, true),
    row('Cash buffer', ratioText(f.F9, THRESHOLDS.buffer), f.F9, THRESHOLDS.buffer, '2.00+: 20 · 1.00–1.99: 10 · below: 0', s.S4, 20),
    row('Cover if sales fall 20%', ratioText(f.F10, THRESHOLDS.stress), f.F10, THRESHOLDS.stress, '1.20+: 20 · 1.00–1.19: 10 · below: 0', s.S5, 20),
  ];
}

export function reason(r) {
  const q = r.checks, f = r.features;
  switch (r.step) {
    case 1: return 'Ledgerlight assesses UK limited companies only, so this policy does not apply.';
    case 2: {
      const parts = [];
      if (q.Q1.result === 'insufficient') {
        const missing = missingMonths(r);
        parts.push(missing.length ? `card sales reports are missing for ${list(missing)}` : `card sales are reported for ${percentText(q.Q1.coverage, THRESHOLDS.coverage)} of days, below what the policy needs`);
      }
      if (!q.Q2.statements_cover_window) parts.push('the bank statements do not cover the 12 months');
      else if (!q.Q2.opening_balance) parts.push('the bank statements give no opening balance');
      const text = list(parts);
      return `${text.charAt(0).toUpperCase()}${text.slice(1)}, so there is not enough data to assess. Figures that depend on the missing records are unknown; missing records are not counted as good or bad. The next step would be to ask the business for them.`;
    }
    case 3: {
      const parts = [];
      const why = q.Q3.reasons;
      if (why.includes('multiple_credits')) parts.push(`${q.Q3.multiple_credits.length === 1 ? 'one settlement was' : `${q.Q3.multiple_credits.length} settlements were`} paid in more than one bank credit, where the policy expects one`);
      if (why.includes('over_tolerance')) parts.push(`weekly settlements and bank receipts differ by ${settledShare(q.Q3.ratio)} of the amount settled, above the 0.5% allowed`);
      if (why.includes('non_positive_net')) parts.push('a settlement paid in the 12 months has a net amount of zero or less');
      if (why.includes('nothing_settled')) parts.push('no card sales were settled in the 12 months');
      if (q.Q4.result === 'review') parts.push('month-end balances do not add up from the transactions');
      if (q.Q5.result === 'review') parts.push('declared debt repayments do not match those seen in the bank');
      const text = list(parts);
      return `${text.charAt(0).toUpperCase()}${text.slice(1)}.${r.total !== null ? ` The policy would score ${r.total}, but` : ''} data that needs review is never approved automatically; the next step would be for an analyst to check it.`;
    }
    case 4: {
      const failed = [];
      if (r.requirements.H1 === false) failed.push(`the business has traded for ${f.F11} months, below the minimum of 24`);
      if (r.requirements.H2 === false) failed.push(r.limits.within ? 'the amount is above 1.5 times average monthly net card sales' : 'the amount or term is outside the product limits');
      if (r.requirements.H3 === false) failed.push(`repayments are covered ${ratioText(f.F8, THRESHOLDS.cover[0])} times, below the minimum of 1.00`);
      const text = list(failed);
      return `${text.charAt(0).toUpperCase()}${text.slice(1)}. A score cannot outweigh a requirement that is not met.`;
    }
    case 5: {
      const unknown = [r.requirements.H2 === null && 'the amount limit', f.F2 === null && 'steadiness of sales', f.F4 === null && 'the refund rate',
        r.requirements.H3 === null && 'debt service cover', f.F9 === null && 'the cash buffer'].filter(Boolean);
      return `${list(unknown).replace(/^./, x => x.toUpperCase())} cannot be worked out from the records, so no recommendation or total score is given yet. The next step would be to ask the business for the missing records.`;
    }
    case 6: return `Every requirement is met and the policy score is ${r.total} (tier A). Repayments are covered ${ratioText(f.F8, THRESHOLDS.cover)} times, and ${ratioText(f.F10, THRESHOLDS.stress)} times if sales fall 20%.`;
    case 7: case 8: {
      const lost = scored(r).filter(s => s.pts < s.max).map(s => s.name.toLowerCase());
      return `Every requirement is met, but the score is ${r.total} (tier ${r.tier})${r.step === 8 ? ', below 50' : ''}. Points were lost on ${list(lost)}.${r.step === 7 ? ` Cover falls to ${ratioText(f.F10, THRESHOLDS.stress)} if sales drop 20%.` : ''}`;
    }
    default: return '';
  }
}

export function windowText(w) {
  const by = { business_date: 'business date', booking_date: 'the date each payment reaches the bank', payout_date: 'payout date' }[w.field];
  return `${longDate(w.from)} to ${longDate(w.to)}, by ${by}, before the application date ${longDate(w.before)}`;
}

export const pounds = poundsText;
export { longDate };
