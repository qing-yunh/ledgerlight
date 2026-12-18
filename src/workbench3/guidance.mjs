
import { POLICY } from '../engine/assess.mjs';
import { percentText, poundsText, ratioText } from '../engine/display.mjs';
import { explain } from '../engine/explain.mjs';
import { Frac } from '../engine/fraction.mjs';
import { assessmentDates, informationItems, informationRequestProblems, mayRequestInformation } from '../engine/versions.mjs';
import { AMOUNT_RANGE, LAST_INTAKE_DATE, MAX_CANDIDATES, TERM_RANGE } from '../lender/model.mjs';
import { currentDataVersion } from '../lender/v3/model.mjs';
import { applicationStatus, decisionIn, roundOf } from '../lender/v3/status.mjs';
import { arrearsOn } from '../engine/loan.mjs';
import { SUPPORT, isSupported } from '../lender/v3/supplements.mjs';
import { dateLabel, monthLabel } from '../ui/view.mjs';
import { REASON_WORDS, flowOf } from './flow.mjs';
import { conditionLines, engineMet, withOpinion } from './review-logic.mjs';
import { approvedBy, lastDecision, verOf, versionWords } from './rows.mjs';
import { badge, esc, fmtDate, gbp, money as pence, suggestWords } from './ui.mjs';

export const vkey = version => `${version.data_version}:${version.terms_version}`;
const sameV = (a, b) => a && b && a.data_version === b.data_version && a.terms_version === b.terms_version;

const num = f => (f === null || f === undefined ? null : typeof f === 'number' ? f : Number(f.n) / Number(f.d));
export const pounds = v => {
  if (v === null || v === undefined) return 'Unknown';
  const f = typeof v === 'number' ? Frac.of(v) : v;
  return poundsText(f, f.d === 1n && f.n % 100n === 0n ? 0 : 2);
};
const pct = f => `${Number(f.n * 100n) / Number(f.d)}%`;
const list = items => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const WORD = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const say = n => WORD[n] ?? String(n);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const STRESS = pct(POLICY.stressFall);
const REVIEW_CHECKS = ['Q3', 'Q4', 'Q5'];
const CHECK_WHY = { Q3: "settlements don't match", Q4: "month-end balances don't add up", Q5: "declared debts don't match" };
export const CHECK_WHAT = { Q3: 'settlements', Q4: 'month-end balances', Q5: 'declared debts' };


export function reasonOf(snap) {
  if (!snap) return '';
  if (snap.step === 3) return list(REVIEW_CHECKS.filter(q => snap.flat[`${q}.result`] === 'review').map(q => CHECK_WHY[q]));
  if (snap.step === 7) return `score tier ${snap.tier}`;
  if (snap.step === 2) return list([snap.flat['Q1.result'] === 'insufficient' && 'card sales reports missing', snap.flat['Q2.result'] === 'insufficient' && 'bank statements incomplete'].filter(Boolean));
  return '';
}
export const engBadge = snap => {
  const why = reasonOf(snap);
  return `${badge(snap.recommendation)}${why ? `<span class="eng-why">${esc(why.charAt(0).toUpperCase() + why.slice(1))}</span>` : ''}`;
};


const dateOf = (events, id, type) => events.find(e => e.application_id === id && e.type === type)?.date ?? null;
const recd = (cls, t) => `<span class="badge ${cls}">${esc(t)}</span>`;
const line = t => `<span class="v">${t}</span>`;
const notYet = () => '<b>—</b>';
const off = why => ({ off: true, html: `<b>Won't happen on this path</b>${line(why)}` });

export function statusSummary(state, events, id) {
  const app = state.apps[id], status = applicationStatus(state, id), d = lastDecision(app), round1 = decisionIn(app, 1);
  const offer = app.offer_id ? state.offers[app.offer_id] : null;
  const loan = offer?.loan_id ? state.loans[offer.loan_id] : null;
  const decidedOn = d?.date ?? dateOf(events, id, 'decision_recorded');
  const v = d ? verOf(app, d.version) : null;
  const vText = v ? `${versionWords(d.version).replace(/^./, ch => ch.toUpperCase())} · ${pounds(v.amount)} · ${v.term} months` : '';
  const r2 = d?.round === 2 ? ' (round 2)' : '';
  const auto = approvedBy(app) === 'auto';
  const approved = `${recd('b-ok', `${auto ? 'Auto-approved' : 'Approved by you'}${r2}`)}${line(`${auto ? 'On arrival (AUTO-v1) · ' : ''}${fmtDate(decidedOn ?? state.clock)} · ${vText}`)}`;
  const accepted = offer?.accepted_on ? `${recd('b-ok', 'Accepted')}${line(fmtDate(offer.accepted_on))}` : '';
  const received = app.supplied ? `${recd('b-ok', 'Information received')}${line(`${fmtDate(app.supplied.received_on)}`)}` : null;
  const f = flowOf(state, id);
  let dec, reply, pay, who;
  switch (status) {
    case 'deciding':
      dec = { html: '<b>Pending</b>' };
      reply = { html: notYet() }; pay = { html: notYet() }; who = 'You'; break;
    case 'awaiting_information':
      dec = { html: `${recd('b-wait', 'Information requested by you')}${line(fmtDate(round1.date))}` };
      reply = f.phase === 'waiting_for_business' ? { html: `<b>Waiting for the business</b>${line(`Simulated · it can send the supported items until ${fmtDate(LAST_INTAKE_DATE)}`)}` }
        : off(f.phase === 'nothing_can_arrive' ? 'Items not supported in this demo' : `Closed ${fmtDate(LAST_INTAKE_DATE)}`);
      pay = off('No offer'); who = f.who; break;
    case 'information_received':
      dec = { html: `${recd('b-wait', 'Information requested by you')}${line(fmtDate(round1.date))}` };
      reply = { html: received }; pay = { html: notYet() }; who = f.who; break;
    case 'round2_deciding':
      dec = { html: `<b>Round 1: information requested · Round 2: not recorded yet</b>${line(`Round 2 started ${fmtDate(dateOf(events, id, 'round_started') ?? state.clock)}`)}` };
      reply = { html: received }; pay = { html: notYet() }; who = f.who; break;
    case 'closed':
      dec = { html: `${recd('b-wait', `Closed by you · ${REASON_WORDS[app.closed.reason] ?? app.closed.reason}`)}${line(`Requested ${fmtDate(round1.date)} · closed ${fmtDate(dateOf(events, id, 'application_closed'))}`)}` };
      reply = received ? { html: received } : off('None received'); pay = off('No offer'); who = null; break;
    case 'declined':
      dec = { html: `${recd('b-bad', `Declined by you${r2}`)}${line(fmtDate(decidedOn))}` };
      reply = received ? { html: received } : off('No offer'); pay = off('No offer'); who = null; break;
    case 'offer_waiting':
      dec = { html: approved }; reply = { html: `<b>Waiting for the business</b>${line(`Simulated · offer valid until ${fmtDate(offer.valid_until)}`)}` };
      pay = { html: notYet() }; who = 'Business'; break;
    case 'offer_expired':
      dec = { html: approved }; reply = { html: `${recd('b-wait', 'Offer expired')}${line(`Not accepted by ${fmtDate(offer.valid_until)}`)}` };
      pay = off('The offer expired'); who = null; break;
    case 'offer_declined':
      dec = { html: approved }; reply = { html: `${recd('b-bad', 'Declined by the business')}${line(fmtDate(offer.declined_on))}` };
      pay = off('The business declined the offer'); who = null; break;
    case 'ready_to_pay_out':
      dec = { html: approved }; reply = { html: accepted }; pay = { html: `<b>Waiting for you</b>${line('Prepare the payout')}` }; who = 'You'; break;
    case 'repaying': {
      const paid = new Set(loan.payments.map(p => p.no)), next = loan.schedule.rows.find(r => !paid.has(r.no));
      dec = { html: approved }; reply = { html: accepted };
      const a = arrearsOn(loan.schedule, loan.payments, state.clock);
      pay = { html: a.standing === 'overdue'
        ? `${recd('b-bad', `Overdue · ${a.days_past_due} ${a.days_past_due === 1 ? 'day' : 'days'} past due`)}${line(`Paid out ${fmtDate(loan.disbursed_on)} · ${loan.payments.length} of ${loan.schedule.rows.length} instalments received · ${a.count} overdue, ${gbp(a.total)}`)}`
        : `${recd('b-ok', `Paid out ${fmtDate(loan.disbursed_on)}`)}${line(`${loan.payments.length} of ${loan.schedule.rows.length} instalments received${next ? ` · ${loan.payments.length === 0 ? 'first' : 'next'} due ${fmtDate(next.due_on)}` : ''}`)}` };
      who = 'The business'; break;
    }
    case 'settled':
      dec = { html: approved }; reply = { html: accepted };
      pay = { html: `${recd('b-ok', 'Repaid in full')}${line(`Paid out ${fmtDate(loan.disbursed_on)} · ${loan.schedule.rows.length} of ${loan.schedule.rows.length} received, last due ${fmtDate(loan.schedule.rows.at(-1).due_on)}`)}` };
      who = null; break;
    default: throw new Error(`unknown status ${status}`);
  }
  return { status, cells: [['Credit decision', dec], ["Business's reply", reply], ['Payout', pay]], who };
}


export const needsCard = f => {
  if (['score', 'unknown'].includes(f.ref)) return false;
  const pts = /^(\d+) of (\d+) points$/.exec(f.res.text);
  if (/^S\d$/.test(f.ref)) return pts !== null && Number(pts[1]) < Number(pts[2]);
  return ['warn', 'bad'].includes(f.res.kind);
};

function settlementTable(r) {
  const rows = r.settlements.filter(s => s.used && s.difference !== 0);
  const H = ['Settlement', 'Card sales week', 'Paid by the acquirer', 'Settlement net amount', 'Bank credits matched', 'Difference'];
  const td = (v, i) => `<td data-k="${H[i]}"${i > 2 ? ' class="num"' : ''}>${v}</td>`;
  return `<table class="mini stack"><thead><tr>${H.map((h, i) => `<th scope="col"${i > 2 ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(s =>
    `<tr>${[esc(s.settlement_id), `${dateLabel(s.period_start)} – ${dateLabel(s.period_end)}`, dateLabel(s.payout_date), pounds(s.net), pounds(s.received), pounds(s.difference)].map(td).join('')}</tr>`).join('')}</tbody></table>`;
}

function cashFlowTable(r) {
  const need = num(r.need) / 100;
  const H = ['Month', 'Operating cash flow', `Against ${pounds(r.need)} repayments`];
  return `<table class="mini stack"><thead><tr><th scope="col">${H[0]}</th><th scope="col" class="num">${H[1]}</th><th scope="col">${H[2]}</th></tr></thead><tbody>${r.cash_flow.monthly.map((v, i) => {
    const k = v < 0 ? 'neg' : v / 100 < need ? 'below' : '';
    return `<tr${k ? ' class="flag"' : ''}><td data-k="${H[0]}">${monthLabel(r.months[i].month)}</td><td class="num" data-k="${H[1]}">${pounds(v)}</td><td data-k="${H[2]}">${k === 'neg' ? '<b>Below · negative</b>' : k ? '<b>Below</b>' : 'Above'}</td></tr>`;
  }).join('')}</tbody></table>`;
}

export function riskCard(f, r, c) {
  const F = r.features, possible = t => `<h5>Possible explanations, not checked</h5><p>${t}</p>`;
  switch (f.ref) {
    case 'Q3': {
      const q = r.checks.Q3, diff = r.settlements.filter(s => s.used && s.difference !== 0), short = diff.every(s => s.difference < 0), n = diff.length;
      const { base_date: base, data_to: to } = assessmentDates(c);
      return {
        means: `The supplied records show ${short ? `${pounds(diff.reduce((a, s) => a - s.difference, 0))} less in bank credits matched to these ${say(n)} ${n === 1 ? 'settlement' : 'settlements'} than their settlement net amounts` : `bank credits matched to ${plural(n, 'settlement', 'settlements')} that differ from their settlement net amounts`}. The difference is not explained here. This does not establish the cause or prove that money was permanently lost.`,
        check: `For each of the ${say(n)}, what explains the difference between the settlement net amount and the bank credits matched here?`,
        details: `<h5>How the match is made</h5><p>Bank credits are matched to a settlement by the settlement payment category and the same settlement reference. Only records with data to ${dateLabel(to)} (inclusive) are used. The application is assessed as at ${dateLabel(base)}; receiving it later does not add later bank records. Settlement amounts are already net of the acquirer's fees and refunds.</p>
          <h5>The ${say(n)} settlements</h5>${settlementTable(r)}<p>${q.count - n} other settlements match exactly. Every settlement is in the records: use “${esc(f.links[0]?.label ?? 'the settlements')}” above.</p>
          <h5>Why it matters</h5><p>Under the policy, differences above ${pct(POLICY.settlementTolerance)} mean the settlement records can't be reconciled with the bank credits supplied, so the policy asks for your review before any approval. It limits how far these records can be relied on to agree with each other; it does not show that the business's cash flow is overstated.</p>
          <h5>Questions to answer and the evidence for them</h5><ol><li>What does the acquirer's statement show for each settlement: the net amount, any later adjustment, any hold or reserve?</li><li>Was any part paid on another date, under another reference or into another account?</li><li>Does one cause explain all of them, or are they different?</li></ol><p>Evidence: the acquirer's settlement statements and adjustment notices for these weeks; statements for any other account the acquirer pays into.</p>
          ${possible("A later chargeback or reserve taken from the payout; part of the payout made on another date or with another reference; a payment into another account; a recording error. Because the settlement amount is already net, ordinary fees and refunds should not by themselves explain a difference: any further deduction would have to show on the acquirer's statement.")}<p>This demo can't obtain any of this evidence. A review you record says what you judged, not what was verified.</p>`,
      };
    }
    case 'Q1': {
      const q = r.checks.Q1, low = q.months.filter(m => Frac.of(m.reported, m.days).lt(POLICY.posCoverageMonth));
      const names = list(low.map(m => monthLabel(m.month)));
      return {
        means: `Two reporting conditions are checked: at least ${pct(POLICY.posCoverageOverall)} of days over the year, and at least ${pct(POLICY.posCoverageMonth)} in every month. ${low.length ? `${names} ${low.length === 1 ? 'falls' : 'fall'} short of the monthly one. ` : ''}Separately, net card sales, steadiness, the refund rate and the recent trend need a report for every day, so they can't be worked out, and neither can the amount limit or a score. Unknown is not zero and not a pass. The missing reports do not by themselves show that sales were low.`,
        check: low.length ? `Why are there no reports for ${names}?` : 'Which days are missing, and why?',
        details: `<h5>Three separate conditions</h5><ul><li><b>Over the year:</b> at least ${pct(POLICY.posCoverageOverall)} of days reported. ${q.reported_days} of ${q.window_days} days, ${percentText(q.coverage, [POLICY.posCoverageOverall])}: ${q.result === 'usable' ? 'enough' : 'not enough'}.</li><li><b>Every month:</b> at least ${pct(POLICY.posCoverageMonth)} of its days reported. ${low.length ? `${low.map(m => `${monthLabel(m.month)} (${m.reported} of ${m.days})`).join(', ')}: not enough` : 'Every month is enough'}.</li><li><b>Every day:</b> net card sales, steadiness, the refund rate and the recent trend need a report for every day. ${q.complete ? 'Every day is reported.' : 'They are unknown, so the amount limit and the scored measures that use them are unknown too.'}</li></ul>
          <h5>What is known</h5><p>Trading ${F.F11} months (needs ${POLICY.minTradingMonths}): ${r.requirements.H1 ? 'met' : 'not met'}. ${F.F8 === null ? 'Repayment cover: unknown.' : `Repayment cover ${ratioText(F.F8, [POLICY.minCover])}: ${r.requirements.H3 ? 'met' : 'not met'}.`}</p>
          <h5>Questions to answer and the evidence for them</h5><p>The card sales daily reports for the missing days; whether the business was trading then, and whether it changed card acquirer.</p>${possible('A closure for refurbishment; a change of terminal or acquirer; a reporting fault.')}`,
      };
    }
    case 'H2': {
      if (!r.limits.within || r.limits.amount_cap === null) return null;
      const cap = r.limits.amount_cap, gap = Frac.of(c.requested_amount).sub(cap);
      return {
        means: `Under the current rules the limit for this business is ${pounds(cap)}, so ${pounds(c.requested_amount)} is ${pounds(gap)} over. It is a requirement: points can't outweigh it. It does not say the business is a poor risk.`,
        check: `Does the purpose need the full ${pounds(c.requested_amount)}?`,
        details: `<h5>The figures</h5><table class="mini"><tbody><tr><th scope="row">Current limit</th><td class="num">${pounds(cap)}</td></tr><tr><th scope="row">Applied for</th><td class="num">${pounds(c.requested_amount)}</td></tr><tr><th scope="row">Over the limit by</th><td class="num">${pounds(gap)}</td></tr></tbody></table><p>The limit is ${Number(POLICY.amountMultiple.n) / Number(POLICY.amountMultiple.d)} × average monthly net card sales of ${pounds(F.F1)}. ${pounds(cap)} is the current limit, shown with the amount applied for and the gap. It is not a suggested amount.</p>`,
      };
    }
    case 'H3': {
      const short = r.need.sub(F.F5), existingMost = num(F.F6) > num(F.F7);
      return {
        means: `On the 12-month average, operating cash flow is ${pounds(short)} a month less than the existing and new repayments together.${existingMost ? ` Most of the gap comes from existing debts (${pounds(F.F6)} a month, the higher of declared and seen in the bank).` : ''} It is a requirement: points can't outweigh it.`,
        check: `Are the existing debt repayments of ${pounds(F.F6)} a month going to continue at that level?`,
        details: `<h5>The figures</h5><p>Average monthly operating cash flow ${pounds(F.F5)}. Existing repayments ${pounds(F.F6)} a month. New repayment ${pounds(F.F7)} a month. Each month's figures are in the evidence below.</p>`,
      };
    }
    case 'S5': {
      const neg = (r.cash_flow.monthly || []).map((v, i) => (v < 0 ? monthLabel(r.months[i].month) : null)).filter(Boolean);
      const below = num(F.F10) < 1;
      return {
        means: `On the 12-month average the business covers its repayments (${ratioText(F.F8, [POLICY.minCover])}).${neg.length ? ` The margin is thin: in ${plural(neg.length, 'month', 'months')} operating cash flow was negative${below ? ', and' : '.'}` : ''}${below ? ` a ${STRESS} fall in sales would leave less than the repayments.` : ''} This is a what-if, not a forecast or a missed payment.`,
        check: neg.length ? `Is the dip in ${list(neg)} seasonal and expected every year, and is there cash to carry repayments through it?` : `How would repayments be met if sales fell by ${STRESS}?`,
        details: `<h5>Month by month, against the repayments for this option</h5><p>Monthly repayments: ${pounds(r.need)} (${pounds(F.F6)} existing + ${pounds(F.F7)} new). The 12 months average ${pounds(F.F5)}. The chart “Operating cash flow and repayments” in the evidence below shows the same months.</p>${r.cash_flow.monthly ? cashFlowTable(r) : ''}
          <h5>Evidence that would help</h5><p>Recent management accounts or a cash flow forecast; an explanation of the yearly sales pattern.</p>`,
      };
    }
    case 'S2':
      return {
        means: 'Monthly card sales moved a long way around their average through the year. This is a score measure, not a requirement, and it doesn\'t block approval on its own. It does not show that sales are falling.',
        check: 'Why do monthly sales move so far from their average?',
        details: '<h5>Evidence that would help</h5><p>An explanation of the yearly sales pattern. Each month\'s sales are in the evidence below (“Net card sales”).</p>',
      };
    case 'S4':
      return {
        means: `This is a score gap, not a requirement, and it doesn't block approval on its own. The lowest balance in the records covered ${ratioText(F.F9)} months of repayments, short of the top band. It describes a past low point; it does not show that the business is short of cash now or will miss payments.`,
        check: `What took the balance down to ${pounds(r.buffer.lowest_balance)} around ${dateLabel(r.buffer.lowest_day)}?`,
        details: '<h5>Evidence that would help</h5><p>An explanation of the bank account around the lowest point. The 8 lowest days are in the records (“End-of-day balances”).</p>',
      };
    case 'S3':
      return {
        means: 'This is a score gap, not a requirement, and it doesn\'t block approval on its own.',
        check: 'What explains this figure, and is it expected to continue?',
        details: '<h5>Evidence</h5><p>The figure and its records are in the evidence below.</p>',
      };
    default: return null;
  }
}


const FIRST = { Q3: "Card settlements don't reconcile with the bank", Q4: "Month-end balances don't add up", Q5: "Declared debts don't match the bank" };
const FAILED = { H1: 'The business has not traded long enough', H2: 'The amount is above the limit', H3: 'Repayments are not covered' };

export function headlineFor(snap, headline, r) {
  switch (snap.step) {
    case 3: {
      const ids = REVIEW_CHECKS.filter(q => snap.flat[`${q}.result`] === 'review');
      return `${FIRST[ids[0]]}${ids.length > 1 ? `, and ${ids.length - 1} other data ${ids.length === 2 ? 'check needs' : 'checks need'} review` : ''}: further review before scoring.`;
    }
    case 4: {
      const failed = ['H1', 'H2', 'H3'].filter(h => r?.requirements[h] === false);
      return failed.length ? `Decline. ${FAILED[failed[0]]}; a failed hard rule can't be offset by score.` : headline;
    }
    case 6: return `Approve. All 3 hard rules passed; score ${snap.total}/100 (tier ${snap.tier}).`;
    case 7: return `Further review. All 3 hard rules passed; score ${snap.total}/100 (tier ${snap.tier}).`;
    case 8: return `Decline. All 3 hard rules passed, but score ${snap.total}/100 (tier ${snap.tier}).`;
    default: return headline;
  }
}

export function judgementFor(snap, judgement) {
  const words = { 2: 'Insufficient data: missing data first', 3: 'Data needs review: further review',
    4: 'Hard rule failed: decline', 5: 'Unknown value: missing data first',
    6: 'Tier A: approve', 7: 'Tier B: further review', 8: 'Tier C: decline' }[snap.step];
  if (!words) return judgement;
  const at = snap.step === 3 ? 1 : judgement.length - 1;
  return judgement.map((j, i) => (i === at ? [j[0], words] : j));
}

export function noteFor(snap, note, r, c) {
  if (snap.step === 6) return 'The credit decision is recorded separately.';
  if (snap.step === 7) return `Approval available with a credit note; tier A (${explain(r, c).main.gap} points away) not required.`;
  return note;
}
export const effectFor = (snap, f) => (snap.step === 3 && f.ref === 'H' && f.res.kind === 'ok' ? 'Met. Approval also needs your review of the data recorded as explained.' : f.effect);


export function parseTerms(amountText, termText) {
  const amount = /^\s*\d+\s*$/.test(amountText) ? Number(amountText) * 100 : NaN;
  const term = /^\s*\d+\s*$/.test(termText) ? Number(termText) : NaN;
  if (!Number.isSafeInteger(amount)) return { ok: false, field: 'amount' };
  if (!Number.isSafeInteger(term)) return { ok: false, field: 'term' };
  return { ok: true, amount, term };
}


export const SUBMIT_YES = 'Yes. Before anything is saved it is checked again on a frozen copy and shown to you to confirm.';
export const NOTE_LIMITS = [20, 1000];
const chars = s => Array.from(String(s ?? '').trim()).length;
const DECISION_WORDS = { approve: 'Approved', decline: 'Declined', request_information: 'Information requested' };

const reviewDate = (x, q) => { const e = x.events.find(y => y.application_id === x.id && y.type === 'review_recorded' && y.body.check === q); return e ? ` on ${fmtDate(e.date)}` : ''; };
const reviewOf = (x, v, q) => x.state.apps[x.id].reviews.find(y => y.check === q && y.basis_sha256 === x.versions[vkey(v)].bases[q].sha256) ?? null;
const opinionOk = fields => withOpinion([{ id: 'A7' }], fields)[0].status === 'met';
const canApprove = (x, v) => engineMet(x.versions[vkey(v)].conds) && x.state.clock <= LAST_INTAKE_DATE;
const canAsk = (x, v) => roundOf(x.state.apps[x.id]) === 1 && mayRequestInformation(x.versions[vkey(v)].result);
const itemsOf = o => informationItems(o.result, o.application);

export function carriedReview(x, v, q) {
  const app = x.state.apps[x.id], o = x.versions[vkey(v)];
  if (o.result.checks[q].result !== 'review') return null;
  const mine = app.reviews.filter(y => y.check === q);
  if (!mine.length) return null;
  return mine.some(y => y.basis_sha256 === o.bases[q].sha256) ? 'carried' : 'again';
}

export function riskOptionLine(f, x, v) {
  const app = x.state.apps[x.id], round = roundOf(app), dec = decisionIn(app, round);
  if (dec) return `Your decision is recorded: ${DECISION_WORDS[dec.decision].toLowerCase()} (${versionWords(dec.version)}).`;
  const o = x.versions[vkey(v)];
  if (REVIEW_CHECKS.includes(f.ref)) {
    const done = reviewOf(x, v, f.ref), what = CHECK_WHAT[f.ref];
    if (!done) return `Approval needs your review of the ${what} recorded as <i>explained</i> first. You can record that review once.`;
    return done.outcome === 'explained'
      ? `You recorded the review as <i>explained</i>${reviewDate(x, f.ref)}. ${canApprove(x, v) ? 'Approval is now available with your credit note' : 'Approval still needs every other condition'}; the difference stays on record.`
      : `You recorded the review as <i>not explained</i>${reviewDate(x, f.ref)}. Approval is not available for options with these ${what}; you can still decline${canAsk(x, v) ? ' or request information' : ''}.`;
  }
  if (f.ref === 'Q1' || f.ref === 'Q2') return `Approval is not available while these are unknown.${!canAsk(x, v) ? ''
    : pastDeadline(x.state) ? ` A request for information lists what is missing, but the deadline (${fmtDate(LAST_INTAKE_DATE)}) has passed: the business cannot send anything, and the application can only be closed afterwards.`
      : ' A request for information lists what is missing; the business can send the items marked as supported in this demo.'}`;
  if (f.ref === 'H2') return `This amount can't be approved. You can record another amount, up to the ${pence(app.versions.d0[0].amount)} applied for; each is assessed in full, and ${pounds(o.result.limits.amount_cap)} is the current limit, not a recommended amount or a promise of approval.`;
  if (f.ref === 'H3') return `This amount and term can't be approved. You can record another amount or term; each is assessed in full${o.result.tier === 'C' ? ', and approval also needs the score tier to be A or B' : ''}.`;
  return canApprove(x, v) ? `Approval is available with your credit note${o.result.tier === 'B' ? '; tier A is not needed' : ''}; this gap doesn't change that.` : 'This score measure does not by itself block approval.';
}

export function optionsFor(x) {
  const app = x.state.apps[x.id], round = roundOf(app), dv = currentDataVersion(app), f = flowOf(x.state, x.id);
  const v = x.chosen, vv = v ?? { data_version: dv, terms_version: 0 }, o = x.versions[vkey(vv)];
  const left = MAX_CANDIDATES - (app.versions[dv].length - 1), open = x.state.clock <= LAST_INTAKE_DATE;
  const words = vv.data_version === 'd1' ? `${versionWords(vv)}` : `version ${vv.terms_version}`;
  const bound = x.forVersion && x.forVersion.round === round ? x.forVersion : null;
  const mismatch = v !== null && x.forVersion !== null && !(bound && sameV(bound, v));
  const decide = v === null ? { ok: false, cause: 'local_gate', text: 'Select a version first.' }
    : mismatch ? { ok: false, cause: 'local_gate', text: `Not yet: confirm your credit note applies to ${words}${round === 2 ? ' in round 2' : ''}.` }
      : !opinionOk(x.fields) ? { ok: false, cause: 'precondition', text: 'Credit note incomplete: risks, mitigants and a recommendation of 20+ characters.' }
        : { ok: true, cause: null, text: SUBMIT_YES };
  const rows = [];
  for (const q of REVIEW_CHECKS.filter(y => o.result.checks[y].result === 'review')) {
    const done = reviewOf(x, vv, q);
    if (done) {
      rows.push({ key: `review:${q}`, path: 'recorded', name: `Review the ${CHECK_WHAT[q]}`, tag: `Recorded: ${done.outcome === 'explained' ? 'explained' : 'not explained'}${reviewDate(x, q)}`, no: true,
        why: carriedReview(x, vv, q) === 'carried' && round === 2 ? 'Carried over from round 1 — the evidence is the same. It can\'t be changed.' : 'It can\'t be changed. The original differences and “needs review” stay on record.' });
      continue;
    }
    const rf = x.reviewForms[`${vkey(vv)}:${q}`] ?? { outcome: '', note: '' }, n = chars(rf.note), ok = !!rf.outcome && n >= NOTE_LIMITS[0] && n <= NOTE_LIMITS[1];
    rows.push({ key: `review:${q}`, path: 'allowed', name: `Review the ${CHECK_WHAT[q]}`, tag: carriedReview(x, vv, q) === 'again' ? 'Needs review again — the evidence changed' : 'Allowed · once only',
      needs: `A finding (explained or not explained) and a note of ${NOTE_LIMITS[0]} to ${NOTE_LIMITS[1].toLocaleString('en-GB')} characters`,
      current: { ok, cause: ok ? null : 'invalid' },
      submit: ok ? 'Yes, in the review form under Data and terms.' : 'Choose a finding and write the note under Data and terms.',
      after: 'Finding recorded with your note. It can\'t be changed later.' });
  }
  if (!open && round === 2) rows.push({ key: 'approve', path: 'not_available', name: 'Approve', tag: 'Not available', no: true, why: `Approval was possible until ${fmtDate(LAST_INTAKE_DATE)}.` });
  else if (v === null) rows.push({ key: 'approve', path: 'local_gate', name: 'Approve', tag: 'Not allowed yet', no: true, why: 'Select a version first.' });
  else if (canApprove(x, v)) rows.push({ key: 'approve', path: 'allowed', name: `Approve ${words}`, tag: 'Allowed', needs: 'Your credit note', current: decide, submit: decide.text,
    after: `Offer of ${pence(verOf(app, v).amount)} over ${verOf(app, v).term} months, valid to ${fmtDate(x.offerUntil)}. Demo only: the offer is not sent and no money moves until the business accepts and you pay out.` });
  else rows.push({ key: 'approve', path: open ? 'not_allowed' : 'not_available', name: `Approve ${words}`, tag: open ? 'Not allowed' : 'Not available', no: true,
    why: open ? `${conditionLines(x.versions[vkey(v)].conds.filter(c => c.id !== 'A7')).filter(c => c.status !== 'met').map(c => c.note || c.text).join('; ')}.` : `Approval was possible until ${fmtDate(LAST_INTAKE_DATE)}.` });
  rows.push({ key: 'decline', path: 'allowed', name: 'Decline', tag: 'Allowed', needs: v === null ? 'The option you are deciding on, and your credit note' : 'Your credit note', current: decide, submit: decide.text,
    after: `Application closed; decline notice drafted. Can reapply until ${fmtDate(LAST_INTAKE_DATE)}.` });
  if (round === 2) {
    rows.push({ key: 'request_information', path: 'not_allowed', name: 'Request information', tag: 'Not allowed', no: true, why: 'Only round 1 can ask for information.' });
  } else if (canAsk(x, vv)) {
    let info = decide;
    const items = itemsOf(o), picked = x.decision === 'request_information' && x.info.for === vkey(v) && x.info.picked ? x.info.picked : new Set(items.filter(i => i.required).map(i => i.id));
    const chosenIds = items.filter(i => picked.has(i.id)).map(i => i.id);
    const late = pastDeadline(x.state);
    const outlook = chosenIds.length === 0 ? 'none' : late ? 'late' : chosenIds.every(id => !isSupported(id)) ? 'close_only' : 'send';
    if (decide.ok) {
      const problems = informationRequestProblems(o.result, o.application, items.filter(i => picked.has(i.id)).map(i => i.id), x.info.note ?? '');
      info = !problems.length ? decide : { ok: false, cause: 'precondition',
        text: picked.size === 0 ? 'Not yet: no item is selected. Choose Request information under Decide and tick at least one item to ask for.' : `Not yet: ${problems.join('; ')}.` };
    }
    rows.push({ key: 'request_information', path: 'allowed', name: 'Request information', tag: 'Allowed', outlook,
      needs: `Your credit note, and at least one item${itemsOf(o).some(i => i.required) ? ' (the missing records are listed for you and can\'t be removed)' : ''}`, current: info, submit: info.text,
      after: late ? `The deadline (${fmtDate(LAST_INTAKE_DATE)}) has passed: once recorded, the business cannot send anything and only you can close the application. Nobody is contacted.`
        : x.decision === 'request_information' && outlook === 'close_only'
        ? 'None of the items you picked can be sent in this demo: once recorded, the application can only be closed by you. Nobody is contacted.'
        : `On hold until information arrives or ${fmtDate(LAST_INTAKE_DATE)}. Round 2 is final. Unsupported items won't arrive in this demo.` });
  } else {
    rows.push({ key: 'request_information', path: 'not_allowed', name: 'Request information', tag: 'Not allowed', no: true,
      why: `Only when the engine recommends missing data first or further review. For ${v === null ? 'the request as made' : words} it suggests ${suggestWords(o.result.recommendation)}.` });
  }
  if (f.closeReasons.length) {
    rows.push({ key: 'close', path: 'allowed', name: 'Close the application', tag: 'Allowed', needs: 'A reason; a note is optional', current: { ok: true, cause: null },
      submit: 'Yes, with Close… under Decide.', after: 'The application ends with your reason. No notice is made for a closure. It can\'t be undone.' });
  }
  const terms = parseTerms(x.terms?.amount ?? '', x.terms?.term ?? '');
  const blankTerms = !String(x.terms?.amount ?? '').trim() && !String(x.terms?.term ?? '').trim();
  const maxAmount = app.versions.d0[0].amount;
  const termsNow = x.termsNeeds ? { ok: false, cause: 'local_gate', text: 'Not yet: confirm the typed terms for this round.' }
    : blankTerms ? { ok: false, cause: 'precondition', text: 'Not yet: enter an amount and a term.' }
      : !terms.ok ? { ok: false, cause: 'invalid', text: 'Not yet: the amount in whole pounds and the term in whole months.' }
        : terms.amount < AMOUNT_RANGE[0] || terms.amount > maxAmount || terms.term < TERM_RANGE[0] || terms.term > TERM_RANGE[1]
          ? { ok: false, cause: 'invalid', text: `Not yet: an amount from ${pence(AMOUNT_RANGE[0])} to ${pence(maxAmount)} and a term of ${TERM_RANGE[0]}–${TERM_RANGE[1]} months.` }
          : app.versions[dv].some(s => s.amount === terms.amount && s.term === terms.term) ? { ok: false, cause: 'precondition', text: 'Not yet: these terms are already recorded.' }
            : { ok: true, cause: null, text: 'Yes: Assess other terms, under Data and terms.' };
  if (left > 0 && open) {
    rows.push({ key: 'terms', path: 'allowed', name: `Record another amount or term${dv === 'd1' ? ' on the round 2 records' : ''}`, tag: 'Allowed',
      needs: `An amount from ${pence(AMOUNT_RANGE[0])} up to ${pence(app.versions.d0[0].amount)} and a term of ${TERM_RANGE[0]}–${TERM_RANGE[1]} months; ${plural(left, 'more option', 'more options')} can be recorded${dv === 'd1' ? ' on the round 2 records' : ''}; until ${fmtDate(LAST_INTAKE_DATE)}`,
      terms, left, current: termsNow, submit: termsNow.text,
      after: `New version assessed on the ${dv === 'd1' ? 'round 2 records' : 'same records'}.${REVIEW_CHECKS.some(y => o.result.checks[y].result === 'review') ? ' Reviews on these records apply to it.' : ''}` });
  } else {
    rows.push({ key: 'terms', path: 'not_available', name: 'Record another amount or term', tag: 'Not available', no: true, terms,
      why: open ? 'The most options allowed on these records are recorded.' : `Terms could be recorded until ${fmtDate(LAST_INTAKE_DATE)}.` });
  }
  return { version: v, rows };
}

export function allowedBasis(row) {
  if (row.key === 'approve') return 'approval conditions A1–A6 met';
  if (row.key === 'decline') return 'available';
  if (row.key === 'request_information') return 'data or review flagged (round 1 only)';
  if (row.key === 'terms') return `${row.left} of ${MAX_CANDIDATES} left`;
  if (row.key.startsWith('review:')) return row.tag.startsWith('Needs review again') ? 'the evidence changed' : 'this check needs a review';
  return '';
}

export const pastDeadline = state => state.clock > LAST_INTAKE_DATE;
export const itemSupportLabel = (id, late = false) => (late ? `Cannot be sent after ${fmtDate(LAST_INTAKE_DATE)}` : SUPPORT[id]?.supply === 'package' ? 'Can be sent in this demo' : SUPPORT[id]?.supply === 'receipt' ? 'Can be sent in this demo — as a receipt only' : 'Not supported in this demo');

const CHANGES = [['Q1.result', 'Card sales reports'], ['F1', 'Average monthly net card sales'], ['H2', 'Amount limit'], ['F8', 'Repayment cover'], ['S1', 'Repayment cover points'],
  ['S2', 'Steadiness points'], ['S3', 'Refund rate points'], ['S4', 'Balance buffer points'], ['S5', 'Cover if sales fall points'], ['total', 'Score'], ['tier', 'Tier'], ['step', 'Policy step'], ['recommendation', 'Engine recommends']];
export function changesBetween(a, b) {
  return CHANGES.filter(([k]) => String(a.flat[k]) !== String(b.flat[k])).map(([k, label]) => ({ key: k, label, from: String(a.flat[k]), to: String(b.flat[k]) }));
}

const AUTO_RULE = {
  AA1: 'Auto-approval switched on', AA2: 'Engine recommends approval', AA3: 'All data checks complete', AA4: 'Hard rules H1–H3 passed',
  AA5: 'Score of 80 or more', AA6: 'Stress repayment cover of 1.20× or more', AA7: 'Amount of £25,000 or less',
};
const AUTO_STATUS = { met: 'Met', not_met: 'Not met', unknown: 'Not available' };
const DATA_WORDS = { usable: 'complete', review: 'needs review', insufficient: 'incomplete', eligible: 'in scope', not_eligible: 'out of scope' };
function autoValue(c) {
  if (c.id === 'AA1') return c.value === 'on' ? 'On' : 'Off';
  if (c.id === 'AA2') { const w = suggestWords(c.value); return w[0].toUpperCase() + w.slice(1); }
  if (c.id === 'AA3') { const q = String(c.value).split(','); const bad = q.map((x, i) => [`Q${i + 1}`, x]).filter(([k, x]) => !(x === 'usable' || (k === 'Q6' && x === 'eligible'))); return bad.length ? bad.map(([k, x]) => `${k} ${DATA_WORDS[x] ?? x}`).join(', ') : 'All complete'; }
  if (c.id === 'AA4') { const h = String(c.value).split(','); const bad = h.map((x, i) => [`H${i + 1}`, x]).filter(([, x]) => x !== 'pass'); return bad.length ? bad.map(([k, x]) => `${k} ${x === 'fail' ? 'failed' : 'not available'}`).join(', ') : 'All passed'; }
  if (c.id === 'AA5') return c.value === 'unknown' ? 'Not available' : `${c.value} points`;
  if (c.id === 'AA6') { const f = exact(c.value); return f ? `${ratioText(f, Frac.of(6, 5))}×` : 'Not available'; }
  if (c.id === 'AA7') return pence(c.value);
  return String(c.value);
}
export const autoRows = auto => auto.conditions.map(c => ({ id: c.id, rule: AUTO_RULE[c.id], status: c.status, result: AUTO_STATUS[c.status], value: autoValue(c) }));
export function autoMisses(auto) {
  if (auto.outcome === 'off') return 'Auto-approval was off when it was received.';
  const why = {
    AA2: () => 'Engine did not recommend approval', AA3: r => `Data check ${r.value}`, AA4: r => `Hard rule ${r.value}`,
    AA5: r => (r.status === 'unknown' ? 'Score not available' : `Score ${r.value.replace(' points', '')}, below the minimum of 80`),
    AA6: r => (r.status === 'unknown' ? 'Stress cover not available' : r.value.startsWith('<') ? 'Stress cover just under the 1.20× minimum' : `Stress cover ${r.value}, below the 1.20× minimum`),
    AA7: r => `Requested amount ${r.value} exceeds the £25,000 auto-approval limit`,
  };
  const rows = autoRows(auto), notMet = rows.filter(r => r.status !== 'met'), missed = notMet.filter(r => why[r.id]).map(r => why[r.id](r));
  if (notMet.length === 1 && missed.length === 1) return `${missed[0]}.`;
  return `${notMet.length} of ${rows.length} auto-approval rules not met${missed.length ? `: ${missed.map(m => m[0].toLowerCase() + m.slice(1)).join('; ')}` : ''}.`;
}
export function autoReason(auto, { history = false } = {}) {
  const head = history ? 'Not auto-approved; sent to manual review.' : 'Manual review required.';
  if (!auto) return `${head} Received before auto-approval was available.`;
  if (auto.outcome === 'approved') return `Auto-approved: all ${auto.conditions.length} rules met.`;
  return `${head} ${autoMisses(auto)}`;
}

const CHECK_WORDS = { usable: 'Complete', review: 'Needs review', insufficient: 'Incomplete' };
const RULE_WORDS = { pass: 'Met', fail: 'Not met' };
const exact = v => { const m = /^(-?\d+)\/(\d+)$/.exec(v); return m ? Frac.of(m[1], m[2]) : null; };
export function changeText(key, v) {
  if (v === 'unknown' || v === 'null' || v === 'undefined') return 'Not available';
  if (key === 'F1') { const f = exact(v); return f ? `${poundsText(f, 0)} a month` : v; }
  if (key === 'F8') { const f = exact(v); return f ? `${ratioText(f)}×` : v; }
  if (key === 'Q1.result') return CHECK_WORDS[v] ?? v;
  if (key === 'H2') return RULE_WORDS[v] ?? v;
  if (/^S[1-5]$/.test(key) || key === 'total') return `${v} points`;
  if (key === 'step') return `Step ${v}`;
  if (key === 'recommendation') { const w = suggestWords(v); return w[0].toUpperCase() + w.slice(1); }
  return v;
}

export function roundComparison(app) {
  const dv = currentDataVersion(app), base = app.versions.d0[0], now = app.versions[dv][0];
  return { same: dv !== 'd1', base, now, changed: dv === 'd1' ? changesBetween(base, now) : [] };
}

export function candidatesOf(app) {
  const dv = currentDataVersion(app), mine = app.versions[dv], used = mine.length - 1;
  return { data_version: dv, choosable: mine.map(s => ({ data_version: dv, terms_version: s.terms_version })),
    history: dv === 'd1' ? app.versions.d0.map(s => ({ data_version: 'd0', terms_version: s.terms_version })) : [], used, left: MAX_CANDIDATES - used };
}
