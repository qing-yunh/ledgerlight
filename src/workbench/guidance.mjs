
import { POLICY } from '../engine/assess.mjs';
import { percentText, poundsText, ratioText } from '../engine/display.mjs';
import { explain } from '../engine/explain.mjs';
import { Frac } from '../engine/fraction.mjs';
import { assessmentDates, informationItems, informationRequestProblems, mayRequestInformation } from '../engine/versions.mjs';
import { AMOUNT_RANGE, LAST_INTAKE_DATE, MAX_CANDIDATES, TERM_RANGE } from '../lender/model.mjs';
import { applicationStatus } from '../lender/status.mjs';
import { dateLabel, monthLabel } from '../ui/view.mjs';
import { conditionLines, engineMet, withOpinion } from './review-logic.mjs';
import { esc, fmtDate, money as pence, suggestWords } from './ui.mjs';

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
  return `<span class="badge b-eng">Engine suggests: ${esc(suggestWords(snap.recommendation))}</span>${why ? `<span class="eng-why">${esc(why.charAt(0).toUpperCase() + why.slice(1))}</span>` : ''}`;
};


const dateOf = (events, id, type) => events.find(e => e.application_id === id && e.type === type)?.date ?? null;
const recd = (cls, t) => `<span class="badge ${cls}">${esc(t)}</span>`;
const line = t => `<span class="v">${t}</span>`;
const notYet = why => `<b>Not yet</b>${line(why)}`;
const off = why => ({ off: true, html: `<b>Won't happen on this path</b>${line(why)}` });

export function statusSummary(state, events, id) {
  const app = state.apps[id], status = applicationStatus(state, id), d = app.decision;
  const offer = app.offer_id ? state.offers[app.offer_id] : null;
  const loan = offer?.loan_id ? state.loans[offer.loan_id] : null;
  const decidedOn = dateOf(events, id, 'decision_recorded');
  const v = d ? app.versions[d.terms_version] : null;
  const vText = v ? `Version ${v.terms_version} · ${pounds(v.amount)} · ${v.term} months` : '';
  const approved = `${recd('b-ok', 'Approved by you')}${line(`${fmtDate(decidedOn ?? state.clock)} · ${vText}`)}`;
  const accepted = offer?.accepted_on ? `${recd('b-ok', 'Accepted by the business')}${line(`${fmtDate(offer.accepted_on)} (simulated)`)}` : '';
  let dec, reply, pay, who;
  switch (status) {
    case 'deciding':
      dec = { html: `<b>Not made yet</b>${line('Every application waits for your decision')}` };
      reply = { html: notYet('Only after an approval') }; pay = { html: notYet('Only after the business accepts') }; who = 'You'; break;
    case 'awaiting_information':
      dec = { html: `${recd('b-wait', 'Information requested by you')}${line(fmtDate(decidedOn))}` };
      reply = off('This demo receives no documents'); pay = off('No offer was made'); who = 'You: close the application'; break;
    case 'closed':
      dec = { html: `${recd('b-wait', 'Information requested, then closed by you')}${line(`Requested ${fmtDate(decidedOn)} · closed ${fmtDate(dateOf(events, id, 'application_closed'))}`)}` };
      reply = off('No documents are received and no offer was made'); pay = off('No offer was made'); who = 'Nobody'; break;
    case 'declined':
      dec = { html: `${recd('b-bad', 'Declined by you')}${line(fmtDate(decidedOn))}` };
      reply = off('No offer was made'); pay = off('No offer was made'); who = 'Nobody'; break;
    case 'offer_waiting':
      dec = { html: approved }; reply = { html: `<b>Waiting for the business</b>${line(`Simulated · offer valid until ${fmtDate(offer.valid_until)}`)}` };
      pay = { html: notYet('Only after the business accepts') }; who = 'The business (simulated)'; break;
    case 'offer_expired':
      dec = { html: approved }; reply = { html: `${recd('b-wait', 'Offer expired')}${line(`No reply by ${fmtDate(offer.valid_until)}`)}` };
      pay = off('The offer expired'); who = 'Nobody'; break;
    case 'offer_declined':
      dec = { html: approved }; reply = { html: `${recd('b-bad', 'Declined by the business')}${line(`${fmtDate(offer.declined_on)} (simulated)`)}` };
      pay = off('The business declined the offer'); who = 'Nobody'; break;
    case 'ready_to_pay_out':
      dec = { html: approved }; reply = { html: accepted }; pay = { html: `<b>Waiting for you</b>${line('Prepare the payout')}` }; who = 'You'; break;
    case 'repaying': {
      const paid = new Set(loan.payments.map(p => p.no)), next = loan.schedule.rows.find(r => !paid.has(r.no));
      dec = { html: approved }; reply = { html: accepted };
      pay = { html: `${recd('b-ok', `Paid out ${fmtDate(loan.disbursed_on)}`)}${line(`${loan.payments.length} of ${loan.schedule.rows.length} instalments received${next ? ` · ${loan.payments.length === 0 ? 'first' : 'next'} due ${fmtDate(next.due_on)}` : ''}`)}` };
      who = 'The business (simulated)'; break;
    }
    case 'settled':
      dec = { html: approved }; reply = { html: accepted };
      pay = { html: `${recd('b-ok', 'Repaid in full')}${line(`Paid out ${fmtDate(loan.disbursed_on)} · ${loan.schedule.rows.length} of ${loan.schedule.rows.length} received, last due ${fmtDate(loan.schedule.rows.at(-1).due_on)}`)}` };
      who = 'Nobody'; break;
    default: throw new Error(`unknown status ${status}`);
  }
  return { status, cells: [['Your decision', dec], ["Business's reply", reply], ['Payout', pay]], who };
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
      return `${FIRST[ids[0]]}${ids.length > 1 ? `, and ${ids.length - 1} other data ${ids.length === 2 ? 'check needs' : 'checks need'} review` : ''}, so the engine suggests further review before any score is used.`;
    }
    case 4: {
      const failed = ['H1', 'H2', 'H3'].filter(h => r?.requirements[h] === false);
      return failed.length ? `${FAILED[failed[0]]}, so the engine suggests decline. A requirement that isn't met can't be outweighed by points.` : headline;
    }
    case 6: return `Every requirement is met and the policy score is ${snap.total}, tier ${snap.tier}, so the engine suggests approval.`;
    case 7: return `Every requirement is met, but the policy score is ${snap.total}, tier ${snap.tier}, so the engine suggests further review before you decide.`;
    case 8: return `Every requirement is met, but the policy score is ${snap.total}, tier ${snap.tier}, so the engine suggests decline.`;
    default: return headline;
  }
}

export function judgementFor(snap, judgement) {
  const words = { 2: 'Not enough data: the engine suggests missing data first', 3: 'Data that needs review: the engine suggests further review',
    4: 'A requirement not met: the engine suggests decline', 5: 'Something is unknown: the engine suggests missing data first',
    6: 'Tier A: the engine suggests approval', 7: 'Tier B: the engine suggests further review', 8: 'Tier C: the engine suggests decline' }[snap.step];
  if (!words) return judgement;
  const at = snap.step === 3 ? 1 : judgement.length - 1;
  return judgement.map((j, i) => (i === at ? [j[0], words] : j));
}

export function noteFor(snap, note, r, c) {
  if (snap.step === 6) return 'The decision is still recorded by you, separately from the suggestion.';
  if (snap.step === 7) return `Tier A is not needed for you to approve. The ${explain(r, c).main.gap} points to tier A are score detail, not a target.`;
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
const reviewOf = (x, v, q) => x.state.apps[x.id].reviews.find(y => y.check === q && y.basis_sha256 === x.versions[v].bases[q].sha256) ?? null;
const opinionOk = fields => withOpinion([{ id: 'A7' }], fields)[0].status === 'met';
const canApprove = (x, v) => engineMet(x.versions[v].conds) && x.state.clock <= LAST_INTAKE_DATE;
const canAsk = (x, v) => mayRequestInformation(x.versions[v].result);
const itemsOf = o => informationItems(o.result, o.application);

export function riskOptionLine(f, x, v) {
  const app = x.state.apps[x.id], dec = app.decision;
  if (dec) return `Your decision is recorded: ${DECISION_WORDS[dec.decision].toLowerCase()} (version ${dec.terms_version}).`;
  const o = x.versions[v];
  if (REVIEW_CHECKS.includes(f.ref)) {
    const done = reviewOf(x, v, f.ref), what = CHECK_WHAT[f.ref];
    if (!done) return `Approval needs your review of the ${what} recorded as <i>explained</i> first. You can record that review once.`;
    return done.outcome === 'explained'
      ? `You recorded the review as <i>explained</i>${reviewDate(x, f.ref)}. ${canApprove(x, v) ? 'Approval is now available with your opinion' : 'Approval still needs every other condition'}; the difference stays on record.`
      : `You recorded the review as <i>not explained</i>${reviewDate(x, f.ref)}. Approval is not available for options with these ${what}; you can still decline${canAsk(x, v) ? ' or request information' : ''}.`;
  }
  if (f.ref === 'Q1' || f.ref === 'Q2') return `Approval is not available while these are unknown.${canAsk(x, v) ? ' A request for information lists what is missing, but this demo receives no documents and does not assess again.' : ''}`;
  if (f.ref === 'H2') return `This amount can't be approved. You can record another amount, up to the ${pence(app.versions[0].amount)} applied for; each is assessed in full, and ${pounds(o.result.limits.amount_cap)} is the current limit, not a recommended amount or a promise of approval.`;
  if (f.ref === 'H3') return `This amount and term can't be approved. You can record another amount or term; each is assessed in full${o.result.tier === 'C' ? ', and approval also needs the score tier to be A or B' : ''}.`;
  return canApprove(x, v) ? `Approval is available with your opinion${o.result.tier === 'B' ? '; tier A is not needed' : ''}; this gap doesn't change that.` : 'This score measure does not by itself block approval.';
}

export function optionsFor(x) {
  const app = x.state.apps[x.id], v = x.chosen, vv = v ?? 0, o = x.versions[vv];
  const left = MAX_CANDIDATES - (app.versions.length - 1), open = x.state.clock <= LAST_INTAKE_DATE;
  const mismatch = v !== null && x.forVersion !== null && x.forVersion !== v;
  const decide = v === null ? { ok: false, cause: 'local_gate', text: 'Not yet: choose the option you are deciding on first.' }
    : mismatch ? { ok: false, cause: 'local_gate', text: `Not yet: confirm your opinion applies to version ${v}.` }
      : !opinionOk(x.fields) ? { ok: false, cause: 'precondition', text: 'Not yet: write your opinion (main risks, mitigants and a recommendation of at least 20 characters).' }
        : { ok: true, cause: null, text: SUBMIT_YES };
  const rows = [];
  for (const q of REVIEW_CHECKS.filter(y => o.result.checks[y].result === 'review')) {
    const done = reviewOf(x, vv, q);
    if (done) {
      rows.push({ key: `review:${q}`, path: 'recorded', name: `Review the ${CHECK_WHAT[q]}`, tag: `Recorded: ${done.outcome === 'explained' ? 'explained' : 'not explained'}${reviewDate(x, q)}`, no: true,
        why: 'It can\'t be changed. The original differences and “needs review” stay on record.' });
      continue;
    }
    const f = x.reviewForms[`${vv}:${q}`] ?? { outcome: '', note: '' }, n = chars(f.note), ok = !!f.outcome && n >= NOTE_LIMITS[0] && n <= NOTE_LIMITS[1];
    rows.push({ key: `review:${q}`, path: 'allowed', name: `Review the ${CHECK_WHAT[q]}`, tag: 'Allowed · once only',
      needs: `A finding (explained or not explained) and a note of ${NOTE_LIMITS[0]} to ${NOTE_LIMITS[1].toLocaleString('en-GB')} characters`,
      current: { ok, cause: ok ? null : 'invalid' },
      submit: ok ? 'Yes, in the review form under “Your work”.' : 'Not yet: choose a finding and write the note in the review form under “Your work”.',
      after: `Recorded with your note for these ${CHECK_WHAT[q]}. The differences and “needs review” stay on record. It can't be changed later.` });
  }
  if (v === null) rows.push({ key: 'approve', path: 'local_gate', name: 'Approve (simulated)', tag: 'Not allowed yet', no: true, why: 'Choose the option you are deciding on first (Compare the options).' });
  else if (canApprove(x, v)) rows.push({ key: 'approve', path: 'allowed', name: `Approve version ${v} (simulated)`, tag: 'Allowed', needs: 'Your opinion', current: decide, submit: decide.text,
    after: `An offer of ${pence(app.versions[v].amount)} over ${app.versions[v].term} months, valid until ${fmtDate(x.offerUntil)}. No money is paid out; next the business replies (simulated).` });
  else rows.push({ key: 'approve', path: open ? 'not_allowed' : 'not_available', name: `Approve version ${v} (simulated)`, tag: open ? 'Not allowed' : 'Not available', no: true,
    why: open ? `${conditionLines(x.versions[v].conds.filter(c => c.id !== 'A7')).filter(c => c.status !== 'met').map(c => c.note || c.text).join('; ')}.` : `Approval was possible until ${fmtDate(LAST_INTAKE_DATE)}.` });
  rows.push({ key: 'decline', path: 'allowed', name: 'Decline', tag: 'Allowed', needs: v === null ? 'The option you are deciding on, and your opinion' : 'Your opinion', current: decide, submit: decide.text,
    after: 'The application ends. A notice is prepared (simulated, not sent). The business can apply again while applications are open.' });
  if (canAsk(x, vv)) {
    let info = decide;
    if (decide.ok) {
      const items = itemsOf(o), picked = x.decision === 'request_information' && x.info.for === v && x.info.picked ? x.info.picked : new Set(items.filter(i => i.required).map(i => i.id));
      const problems = informationRequestProblems(o.result, o.application, items.filter(i => picked.has(i.id)).map(i => i.id), x.info.note ?? '');
      info = !problems.length ? decide : { ok: false, cause: 'precondition',
        text: picked.size === 0 ? 'Not yet: no item is selected. Choose Request information under Decide and tick at least one item to ask for.' : `Not yet: ${problems.join('; ')}.` };
    }
    rows.push({ key: 'request_information', path: 'allowed', name: 'Request information', tag: 'Allowed',
      needs: `Your opinion, and at least one item${itemsOf(o).some(i => i.required) ? ' (the missing records are listed for you and can\'t be removed)' : ''}`, current: info, submit: info.text,
      after: 'Saved as a request; nobody is contacted. This demo receives no documents and does not assess again; the application can then only be closed.' });
  } else {
    rows.push({ key: 'request_information', path: 'not_allowed', name: 'Request information', tag: 'Not allowed', no: true,
      why: `Only when the engine suggests missing data first or further review. For ${v === null ? 'the request as made' : `version ${v}`} it suggests ${suggestWords(o.result.recommendation)}.` });
  }
  const terms = parseTerms(x.terms?.amount ?? '', x.terms?.term ?? '');
  if (left > 0 && open) {
    rows.push({ key: 'terms', path: 'allowed', name: 'Record another amount or term', tag: 'Allowed',
      needs: `An amount from ${pence(AMOUNT_RANGE[0])} up to ${pence(app.versions[0].amount)} and a term of ${TERM_RANGE[0]}–${TERM_RANGE[1]} months; ${plural(left, 'more option', 'more options')} can be recorded; until ${fmtDate(LAST_INTAKE_DATE)}`,
      conditional: true, terms, submit: 'Yes, once the amount and term are filled in (Assess other terms, under “Your work”).',
      after: `Assessed in full on the same records, with its own suggestion and conditions.${REVIEW_CHECKS.some(y => o.result.checks[y].result === 'review') ? ' The same records mean the same review applies to it.' : ''}` });
  } else {
    rows.push({ key: 'terms', path: 'not_available', name: 'Record another amount or term', tag: 'Not available', no: true, terms,
      why: open ? 'The most options allowed for one application are recorded.' : `Terms could be recorded until ${fmtDate(LAST_INTAKE_DATE)}.` });
  }
  return { version: v, rows };
}
