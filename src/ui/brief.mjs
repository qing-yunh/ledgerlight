
import { POLICY } from '../engine/assess.mjs';
import { addDays } from '../engine/dates.mjs';
import { Frac } from '../engine/fraction.mjs';
import { MEASURES, TIER_POINTS, explain } from '../engine/explain.mjs';
import { cvText, percentText, poundsText, ratioText } from '../engine/display.mjs';
import { dateLabel, monthLabel, monthShort } from './view.mjs';

const MEASURE = Object.fromEntries(MEASURES.map(m => [m.id, m]));
const bandThresholds = id => MEASURE[id].bands.map(([t]) => t);
const GUARD = { cover: [POLICY.minCover, ...bandThresholds('S1')], buffer: bandThresholds('S4'), stress: bandThresholds('S5'),
  refunds: bandThresholds('S3'), coverage: [POLICY.posCoverageOverall], settlement: [POLICY.settlementTolerance] };
const pct = f => `${Number(f.n * 100n) / Number(f.d)}%`;
const ratio = f => f.toFixed(2);
const times = f => `${Number(f.n) / Number(f.d)}`;
const STRESS = pct(POLICY.stressFall);
const TIERS = { A: `${TIER_POINTS.A}+`, B: `${TIER_POINTS.B}–${TIER_POINTS.A - 1}`, C: `below ${TIER_POINTS.B}` };
const WINDOW = `${monthLabel(POLICY.windowStart.slice(0, 7))} to ${monthLabel(POLICY.windowEnd.slice(0, 7))}`;
const OPENING_DAY = dateLabel(addDays(POLICY.windowStart, -1));
const period = w => {
  const a = w.from.slice(0, 7), b = w.to.slice(0, 7);
  return a.slice(0, 4) === b.slice(0, 4) ? `${monthShort(a)}–${monthShort(b)} ${b.slice(0, 4)}` : `${monthLabel(a)}–${monthLabel(b)}`;
};

const money = v => {
  if (v === null || v === undefined) return 'Unknown';
  const f = typeof v === 'number' ? Frac.of(v) : v;
  const whole = f.d === 1n && f.n % 100n === 0n;
  return poundsText(f, whole ? 0 : 2);
};
const list = items => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

export const FIGURE = { F1: 1, F5: 2, F6: 3, F7: 4, F8: 5, F10: 6, F9: 7, F2: 8, F4: 9, F3: 10 };
const fig = (f, label) => ({ kind: 'figure', target: `fig-${FIGURE[f]}`, label });
const recs = (view, label) => ({ kind: 'records', view, label });
const rules = { kind: 'figure', target: 'ev-rules', label: 'Rules and score' };

const CHECK_NAME = { Q1: 'card sales reports', Q2: 'bank statements', Q3: 'settlements', Q4: 'month-end balances', Q5: 'declared debts' };

function negativeMonths(r) {
  return (r.cash_flow.monthly || []).map((v, i) => (v < 0 ? r.months[i].month : null)).filter(Boolean);
}

function stressed(r) {
  const left = r.features.F10.mul(r.need);
  return { varying: r.features.F5.sub(left).div(POLICY.stressFall), left };
}

function measureFact(r, c, id, { largest = false, step } = {}) {
  const f = r.features, pts = r.scores[id], max = MEASURE[id].max, bands = MEASURE[id].bands;
  const full = pts === max;
  const lost = max - pts;
  const effect = full ? 'Top band.' : largest ? 'The largest loss of points.' : `${lost} points below the top band.`;
  const res = { kind: full ? 'ok' : pts === 0 ? 'bad' : 'plain', text: `${pts} of ${max} points` };
  switch (id) {
    case 'S1': {
      const neg = negativeMonths(r);
      return {
        ref: 'S1', title: full ? 'Repayments are covered with room' : 'The assessment-period average covers the repayments',
        work: `${full ? '' : `Average monthly operating cash flow, ${WINDOW}: `}${money(f.F5)} ÷ (${money(f.F6)} existing + ${money(f.F7)} new) = <b>${ratioText(f.F8, GUARD.cover)}</b>. The requirement is ${ratio(POLICY.minCover)} or more${full ? '' : `; ${ratio(bands[0][0])} would score ${bands[0][1]}`}.`,
        res: { kind: full ? 'ok' : 'ok', text: `Met · ${pts} of ${max} points` },
        effect: full ? effect : `An average over the 12 months, not today's cash or every month${neg.length ? `: ${plural(neg.length, 'month was', 'months were')} negative` : ''}.`,
        links: [fig('F8', 'Cover figure'), recs('cashflow', 'Operating cash flow')],
      };
    }
    case 'S2': {
      const months = r.months.filter(m => m.reported);
      const lo = months.reduce((a, b) => (b.net < a.net ? b : a)), hi = months.reduce((a, b) => (b.net > a.net ? b : a));
      return {
        ref: 'S2', title: full ? 'Sales are steady through the year' : pts === 0 ? 'Sales swing widely through the year' : 'Sales vary through the year',
        work: `Monthly net card sales ran from <b>${poundsText(lo.net, 0)}</b> (${monthLabel(lo.month)}) to <b>${poundsText(hi.net, 0)}</b> (${monthLabel(hi.month)}). Steadiness <b>${cvText(f.F2)}</b>; ${[...bands].reverse().map(([t, p], i) => `${ratio(t)} or less ${i ? '' : 'would score '}${p}`).join(', ')}.`,
        res, effect, links: [fig('F2', 'Steadiness figure'), recs('pos', 'Sales by month')],
      };
    }
    case 'S3':
      return {
        ref: 'S3', title: full ? 'Refunds are low' : 'Refunds are high',
        work: `${money(r.sales.refund_total)} of refunds on ${money(r.sales.gross_total)} of gross card sales: <b>${percentText(f.F4, GUARD.refunds)}</b>. ${bands.map(([t, p], i) => `${pct(t)} or less ${i ? '' : 'scores '}${p}`).join(', ')}.`,
        res, effect, links: [fig('F4', 'Refund rate figure'), recs('pos', 'Sales by month')],
      };
    case 'S4':
      return {
        ref: 'S4', title: full ? 'The cash buffer is in the top band' : 'The cash buffer is below the top band',
        work: `Lowest balance <b>${money(r.buffer.lowest_balance)}</b> (${dateLabel(r.buffer.lowest_day)}) ÷ ${money(r.need)} = <b>${ratioText(f.F9, GUARD.buffer)}</b>. ${bands.map(([t, p], i) => `${ratio(t)} ${i ? 'scores' : 'would score'} ${p}`).join(', ')}.`,
        res, effect: full ? effect : step === 6 ? "Not a requirement; it doesn't block approval." : effect,
        links: [fig('F9', 'Cash buffer figure'), recs('balances', 'Lowest balance')],
      };
    case 'S5': {
      const s = stressed(r);
      return {
        ref: 'S5', title: full ? `Cover holds if sales fall ${STRESS}` : pts > 0 ? `Cover is thinner if sales fall ${STRESS}` : `If sales fell ${STRESS}, cash flow would not cover repayments`,
        work: `${money(f.F5)} − ${STRESS} × ${money(s.varying)} = <b>${money(s.left)}</b> a month, against <b>${money(r.need)}</b> of repayments: <b>${ratioText(f.F10, GUARD.stress)}</b>. ${[...bands].reverse().map(([t, p]) => `${ratio(t)} would score ${p}`).join(', ')}.`,
        res, effect: `${full ? 'Top band. ' : largest ? 'The largest loss of points. ' : ''}A what-if, not a forecast or a missed payment.`,
        links: [fig('F10', 'Stress figure'), recs('cashflow', 'Operating cash flow')],
      };
    }
    default: return null;
  }
}

function checkFact(r, id) {
  const q = r.checks[id];
  if (id === 'Q3') {
    const differing = r.settlements.filter(s => s.used && s.difference !== 0);
    const short = differing.length && differing.every(s => s.difference < 0);
    return {
      ref: 'Q3', title: "Settlements don't match the bank",
      work: `<b>${differing.length} of ${q.count}</b> settlements differ by <b>${poundsText(q.difference_total)}</b> in total: <b>${percentText(q.ratio, GUARD.settlement, 2)}</b> of ${poundsText(q.settled_total)} settled. The limit is ${pct(POLICY.settlementTolerance)}.${short ? ` In ${differing.length === 1 ? 'it' : `all ${differing.length === 5 ? 'five' : differing.length}`} the bank received less than was settled.` : ''}`,
      res: { kind: 'warn', text: 'Needs review' }, effect: 'Decides the recommendation.', links: [recs('settlements', `The ${differing.length === 5 ? 'five' : differing.length} settlements`)],
    };
  }
  if (id === 'Q4') return { ref: 'Q4', title: "Month-end balances don't add up", work: `<b>${q.mismatched_months.length}</b> month-end balances do not agree with the transactions: ${list(q.mismatched_months.map(monthLabel))}.`, res: { kind: 'warn', text: 'Needs review' }, effect: 'Decides the recommendation.', links: [recs('monthend', 'Month-end balances')] };
  if (id === 'Q5') return { ref: 'Q5', title: "Declared debts don't match the bank", work: `Declared ${poundsText(q.declared)} a month; the bank shows <b>${poundsText(q.observed)}</b> a month (${period(r.trace.debts.window)}). The limit is ${pct(POLICY.debtTolerance)} of the declared amount.`, res: { kind: 'warn', text: 'Needs review' }, effect: 'Decides the recommendation.', links: [recs('debts', 'Existing debts')] };
  if (id === 'Q1') {
    return { ref: 'Q1', title: 'Too few days reported', work: `<b>${q.reported_days} of ${q.window_days}</b> days: <b>${percentText(q.coverage, GUARD.coverage)}</b>. The check needs at least ${pct(POLICY.posCoverageOverall)}.`, res: { kind: 'bad', text: 'Not enough' }, effect: 'Decides the recommendation.', links: [recs('pos', 'Reports by month')] };
  }
  if (id === 'Q2') {
    const what = [!q.statements_cover_window && "The bank statements don't cover the 12 months", !q.opening_balance && `there is no opening balance for ${OPENING_DAY}`].filter(Boolean);
    return { ref: 'Q2', title: 'Bank statements are incomplete', work: `${cap(list(what))}.`, res: { kind: 'bad', text: 'Not enough' }, effect: 'Decides the recommendation.', links: [] };
  }
  if (id === 'Q6') return { ref: 'Q6', title: 'Not a UK limited company', work: 'Ledgerlight assesses UK limited companies only.', res: { kind: 'bad', text: 'Not applicable' }, effect: 'Decides the recommendation.', links: [] };
  return null;
}

function requirementsFact(r, c) {
  const f = r.features, req = r.requirements;
  const parts = [
    `Trading ${f.F11} months (needs ${POLICY.minTradingMonths})`,
    r.limits.amount_cap === null ? `${money(c.requested_amount)}; limit unknown` : `${money(c.requested_amount)} ${req.H2 ? 'within' : 'above'} the ${money(r.limits.amount_cap)} limit`,
    f.F8 === null ? 'cover unknown' : `Cover ${money(f.F5)} ÷ (${money(f.F6)} + ${money(f.F7)}) = <b>${ratioText(f.F8, [POLICY.minCover])}</b> (needs ${ratio(POLICY.minCover)})`,
  ];
  const all = req.H1 && req.H2 && req.H3;
  return { ref: 'H', title: all ? 'The three requirements are met' : 'Not every requirement is met', work: `${parts.join('. ')}.`,
    res: { kind: all ? 'ok' : 'bad', text: all ? 'All met' : 'Not all met' },
    effect: all ? 'Met, but data that needs review is never approved automatically.' : 'Approval is not possible even after a review.', links: [fig('F8', 'Cover figure'), recs('cashflow', 'Operating cash flow')] };
}

function failedRequirementFact(r, c, id) {
  const f = r.features;
  if (id === 'H3') {
    return { ref: 'H3', title: 'Repayments are not covered',
      work: `${money(f.F5)} ÷ (${money(f.F6)} existing + ${money(f.F7)} new) = <b>${ratioText(f.F8, [POLICY.minCover])}</b>. The requirement is ${ratio(POLICY.minCover)} or more: <b>${poundsText(r.need.sub(f.F5))}</b> short each month.`,
      res: { kind: 'bad', text: 'Not met' }, effect: 'Decides the recommendation.', links: [fig('F8', 'Cover figure'), recs('cashflow', 'Operating cash flow')] };
  }
  if (id === 'H1') return { ref: 'H1', title: 'Not trading long enough', work: `<b>${f.F11}</b> months of trading; the requirement is ${POLICY.minTradingMonths}.`, res: { kind: 'bad', text: 'Not met' }, effect: 'Decides the recommendation.', links: [rules] };
  return { ref: 'H2', title: 'The amount is above the limit', work: r.limits.within ? `${money(c.requested_amount)} against a limit of <b>${money(r.limits.amount_cap)}</b> (${times(POLICY.amountMultiple)} × average monthly net card sales).` : `${money(c.requested_amount)} over ${c.requested_term} months is outside ${money(POLICY.amountMin)}–${money(POLICY.amountMax)} over ${POLICY.termMin}–${POLICY.termMax} months.`, res: { kind: 'bad', text: 'Not met' }, effect: 'Decides the recommendation.', links: [rules] };
}

function debtsFact(r) {
  const q = r.checks.Q5;
  return { ref: 'Q5', title: 'Existing debts take most of the cash flow', work: `Declared ${poundsText(q.declared)} a month; the bank shows <b>${poundsText(q.observed)}</b> a month (${period(r.trace.debts.window)}). The higher is used.`,
    res: { kind: q.result === 'usable' ? 'ok' : 'warn', text: q.result === 'usable' ? 'Debt check usable' : 'Needs review' }, effect: 'Explains most of the shortfall.', links: [fig('F6', 'Existing repayments'), recs('debts', 'Existing debts')] };
}

export function brief(app) {
  const r = app.result, c = app.application, x = explain(r, c), f = r.features;
  let headline, facts = [], judgement, note;
  const reasons = [x.main, ...x.others].filter(Boolean);
  const q1MonthsBelow = reasons.find(y => y.ref === 'Q1')?.value.months_below ?? [];
  const lostOrder = () => MEASURES.map(m => m.id).filter(id => r.scores[id] !== null)
    .map(id => ({ id, lost: MEASURE[id].max - r.scores[id] })).filter(m => m.lost > 0)
    .sort((a, b) => b.lost - a.lost || a.id.localeCompare(b.id));
  switch (r.step) {
    case 1:
      headline = "Ledgerlight assesses UK limited companies only, so this policy doesn't apply.";
      facts = [checkFact(r, 'Q6')];
      judgement = [['bad', 'Not a UK limited company'], ['', 'Policy step 1: outside the policy']];
      note = 'Nothing is recommended for an application outside the policy.';
      break;
    case 2: {
      const ids = ['Q1', 'Q2'].filter(id => r.checks[id].result === 'insufficient');
      const missing = r.checks.Q1.months.filter(m => m.reported === 0).map(m => monthLabel(m.month));
      headline = `${ids.includes('Q1') && missing.length ? `Card sales reports are missing for ${list(missing)}` : `The ${list(ids.map(id => CHECK_NAME[id]))} are not enough`}, so there isn't enough data to assess. This is not a decline.`;
      if (ids.includes('Q1') && r.checks.Q1.coverage.lt(POLICY.posCoverageOverall)) facts.push(checkFact(r, 'Q1'));
      const below = q1MonthsBelow;
      if (ids.includes('Q1') && below.length) {
        facts.push({ ref: 'Q1', title: below.every(m => m.reported === 0) ? `${cap(plural(below.length, 'month has', 'months have'))} no reports` : `${cap(plural(below.length, 'month is', 'months are'))} below ${pct(POLICY.posCoverageMonth)}`,
          work: `${below.map(m => `${monthLabel(m.month)}: <b>${m.reported} of ${m.days}</b>`).join('. ')}. Every month needs at least ${pct(POLICY.posCoverageMonth)}.`,
          res: { kind: 'bad', text: 'Not enough' }, effect: 'Also fails the same check.', links: [recs('pos', 'Sales by month')] });
      }
      if (ids.includes('Q2')) facts.push(checkFact(r, 'Q2'));
      const unknown = [['F1', 'net card sales'], ['F2', 'steadiness'], ['F4', 'the refund rate'], ['F3', 'the recent trend'], ['F5', 'operating cash flow'], ['F9', 'the cash buffer']].filter(([k]) => f[k] === null);
      if (unknown.length) {
        const knock = [r.requirements.H2 === null && 'the amount limit', r.requirements.H3 === null && 'debt service cover'].filter(Boolean);
        const scores = Object.values(r.scores).filter(v => v === null).length;
        facts.push({ ref: 'unknown', title: `${cap(plural(unknown.length, 'measure', 'measures'))} can't be worked out`,
          work: `A separate condition: ${list(unknown.map(([, n]) => n))} need ${ids.includes('Q1') ? 'a report for every day' : 'complete bank records'}. So ${list([...knock, scores && plural(scores, 'scored measure', 'scored measures')].filter(Boolean))} ${knock.length + (scores ? 1 : 0) === 1 && scores <= 1 ? 'is' : 'are'} <b>unknown</b>.`,
          res: { kind: 'plain', text: 'Unknown' }, effect: 'Not counted as good or bad.', links: [rules] });
      }
      judgement = [['bad', `Data check: ${list(ids.map(id => CHECK_NAME[id]))} not enough`], ['', 'Policy step 2: not enough data means awaiting information']];
      note = 'Recording "information requested" doesn\'t contact the business. A new assessment is not part of this version.';
      break;
    }
    case 3: {
      const ids = reasons.filter(y => y.kind === 'check').map(y => y.ref);
      const first = { Q3: "Card settlements don't reconcile with the bank", Q4: "Month-end balances don't add up", Q5: "Declared debts don't match the bank" };
      headline = `${first[ids[0]]}${ids.length > 1 ? `, and ${ids.length - 1} other data ${ids.length === 2 ? 'check needs' : 'checks need'} review` : ''}, so the policy refers it to an analyst before any score is used.`;
      facts = ids.map(id => checkFact(r, id)).slice(0, 2);
      facts.push(requirementsFact(r, c));
      if (facts.length < 3 && r.total !== null) facts.push({ ref: 'score', title: `The score would be tier ${r.tier}`, work: `<b>${r.total} of 100</b> on the measures as calculated from the data supplied.`, res: { kind: 'plain', text: 'Shown, not used' }, effect: 'Not a reason to approve while the data needs review.', links: [rules] });
      judgement = [['warn', `Data check: ${list(ids.map(id => CHECK_NAME[id]))} need review`], ['', 'Policy step 3: data that needs review goes to an analyst'], ['', 'Score and tier are not used at this step']];
      note = x.change.approval_possible_after_review
        ? 'Recording a review keeps the original differences on record. Approval needs the review recorded as explained and every condition met.'
        : 'Recording a review keeps the original differences on record. Even after a review, approval is not possible: a requirement or the score does not allow it.';
      break;
    }
    case 4: {
      const failed = reasons.filter(y => y.kind === 'requirement').map(y => y.ref);
      const say = { H1: 'The business has not traded long enough', H2: 'The amount is above the limit', H3: 'Repayments are not covered' };
      headline = `${say[failed[0]]}, so the policy recommends decline. A requirement that isn't met can't be outweighed by points.`;
      facts = failed.map(id => failedRequirementFact(r, c, id));
      if (failed.includes('H3') && facts.length < 3 && r.checks.Q5.result !== 'unknown' && f.F6 !== null && f.F6.gt(Frac.of(f.F7))) facts.push(debtsFact(r));
      if (facts.length < 3 && r.total !== null) facts.push({ ref: 'score', title: `The score is tier ${r.tier}`, work: `<b>${r.total} of 100</b>.`, res: { kind: 'plain', text: 'Shown for reference' }, effect: 'Not used: the requirement above decides first.', links: [rules] });
      judgement = [...failed.map(id => ['bad', `${{ H1: 'Time trading', H2: 'Amount within limits', H3: 'Repayments covered' }[id]}: not met`]), ['', 'Policy step 4: a requirement not met means decline']];
      note = "The page shows the gap only. It doesn't suggest another amount or term.";
      break;
    }
    case 5:
      headline = "Some requirements or scored measures can't be worked out from the records, so no recommendation or score is given yet.";
      facts = x.others.length || x.main ? [x.main, ...x.others].filter(y => y.kind === 'requirement').map(y => ({ ref: y.ref, title: `${{ H1: 'Time trading', H2: 'Amount within limits', H3: 'Repayments covered' }[y.ref]} is unknown`, work: 'The records needed to work it out are missing.', res: { kind: 'plain', text: 'Unknown' }, effect: 'Decides the recommendation.', links: [rules] })) : [];
      judgement = [['', 'A requirement or measure is unknown'], ['', 'Policy step 5: awaiting information']];
      note = 'Unknown figures are never counted as good or bad.';
      break;
    default: {
      const order = lostOrder();
      const picks = r.step === 6 ? ['S1', 'S5', ...order.map(m => m.id)] : [...order.map(m => m.id), 'S1', 'S5'];
      const seen = [];
      for (const id of picks) if (!seen.includes(id) && r.scores[id] !== null) seen.push(id);
      facts = seen.slice(0, 3).map(id => measureFact(r, c, id, { largest: order.length && id === order[0].id && order[0].lost > (order[1]?.lost ?? 0) - 1, step: r.step }));
      const rec = { 6: 'so the policy recommends simulated approval', 7: 'so the policy refers it to an analyst instead of approving it automatically', 8: 'so the policy recommends decline' }[r.step];
      headline = `Every requirement is met${r.step === 6 ? ' and' : ', but'} the policy score is ${r.total}, tier ${r.tier}, ${rec}.`;
      judgement = [['ok', 'All 3 requirements met'], [r.tier === 'A' ? 'ok' : r.tier === 'B' ? 'warn' : 'bad', `Score ${r.total} of 100: tier ${r.tier} (${TIERS[r.tier]})`],
        ['', { 6: 'Policy step 6: tier A is recommended for simulated approval', 7: 'Policy step 7: tier B goes to an analyst', 8: 'Policy step 8: tier C means decline' }[r.step]]];
      note = r.step === 6 ? 'The decision is still recorded by the analyst, separately from the recommendation.'
        : r.step === 7 ? `Tier A is not needed for an analyst to approve. The ${x.main.gap} points to tier A are score detail, not a target.`
          : "The page shows the gap only. It doesn't suggest another amount or term.";
    }
  }
  facts = facts.filter(Boolean).slice(0, 3).map((fact, i) => ({ ...fact, no: i + 1 }));
  return { headline, facts, judgement, note, check: toCheck(r, x, facts, q1MonthsBelow), step: r.step, recommendation: r.recommendation };
}

function toCheck(r, x, facts, monthsBelow) {
  const refs = keys => facts.filter(f => keys.includes(f.ref)).map(f => f.no).join(', ');
  const neg = negativeMonths(r).map(monthLabel);
  const differing = r.settlements.filter(s => s.used && s.difference !== 0).length;
  const missing = monthsBelow.map(m => monthLabel(m.month));
  const text = {
    Q1: [`Ask for the card sales reports${missing.length ? ` for ${list(missing)}` : ' for the missing days'}.`, ['Q1']],
    Q2: ['Ask for the missing bank statements or the opening balance.', ['Q2', 'unknown']],
    Q3: [`Compare the acquirer's settlement statements with the bank statement for the ${differing === 5 ? 'five' : differing} settlements that differ. Were the shortfalls fees, chargebacks, holds or something else?`, ['Q3']],
    Q4: ["Check the month-end balances that don't agree with the transactions.", ['Q4']],
    Q5: ['Compare the declared debts with the repayments seen in the bank.', ['Q5']],
    S1S5: [`How seasonal are income and costs, and do repayments hold in the quiet months?${neg.length ? ` Operating cash flow was negative in ${list(neg)}.` : ''}`, ['S1', 'S5']],
    S2: ['Why do monthly sales move so far from their average?', ['S2']],
    S3: ['Why are refunds high?', ['S3']],
    S4: ['When and why does the balance run low?', ['S4']],
  };
  return x.check.filter(k => text[k]).map(k => ({ text: text[k][0], refs: refs(text[k][1]) }));
}
