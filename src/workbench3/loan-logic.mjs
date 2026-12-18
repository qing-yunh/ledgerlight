
import { assessmentDates } from '../engine/versions.mjs';
import { addDays, toDay } from '../engine/dates.mjs';
import { arrearsOn, loanPosition, mayAccept } from '../engine/loan.mjs';
import { LAST_INTAKE_DATE } from '../lender/model.mjs';
import { newlyOverdue, plan, Refusal } from '../lender/v3/model.mjs';
import { applicationStatus } from '../lender/v3/status.mjs';
import { REASON_WORDS } from './flow.mjs';
import { conditionLines, conditionsFor, itemText, noticeText, offerRate, optionOf, requestedItemText } from './review-logic.mjs';
import { SUPPORT } from '../lender/v3/supplements.mjs';
import { afterText, approvedBy, canApplyText, lastDecision, verOf, versionWords } from './rows.mjs';
import { fmtDate, gbp, money, plural } from './ui.mjs';

export function stageOf(status) {
  return { deciding: 2, round2_deciding: 2, ready_to_pay_out: 4, repaying: 5, settled: 6 }[status] ?? 3;
}

export function loanOf(state, applicationId) {
  const app = Object.hasOwn(state.apps, applicationId) ? state.apps[applicationId] : null;
  const offer = app?.offer_id ? state.offers[app.offer_id] : null;
  const loan = offer?.loan_id ? state.loans[offer.loan_id] : null;
  return { app, offer, loan, status: app ? applicationStatus(state, app.id) : null };
}

const dateOf = (events, applicationId, type) => events.find(e => e.application_id === applicationId && e.type === type)?.date ?? null;
const eventOf = (events, applicationId, type, round) => events.find(e => e.application_id === applicationId && e.type === type && (round === undefined || e.body.round === round));
const sameV = (a, b) => a && b && a.data_version === b.data_version && a.terms_version === b.terms_version;

const pence = n => (n === 1 ? 'a penny' : `${n} pence`);

export function scheduleSummary(rows, principal, instalment) {
  const last = rows.at(-1), total = rows.reduce((t, r) => t + r.payment, 0);
  const lastDiffers = last.payment !== instalment;
  const regular = lastDiffers ? rows.length - 1 : rows.length;
  const diff = instalment - last.payment;
  return {
    first: rows[0], last, total, interest: total - principal,
    repayments: lastDiffers ? `${regular} × ${gbp(instalment)}, last ${gbp(last.payment)}` : `${rows.length} × ${gbp(instalment)}`,
    lastNote: !lastDiffers ? '' : `Final instalment ${gbp(last.payment)}.`,
  };
}

export async function payoutView(ctx, state, events, applicationId) {
  const { app, offer, loan } = loanOf(state, applicationId);
  if (!loan) return null;
  const version = verOf(app, loan.version), c = ctx.cases.get(loan.merchant_id), d = lastDecision(app);
  const rate = offerRate(loan.terms);
  const vw = versionWords(loan.version);
  const checks = [
    { ok: mayAccept({ issued_on: offer.issued_on, last_valid_on: offer.valid_until }, offer.accepted_on), title: 'Offer accepted in time',
      text: `Accepted ${fmtDate(offer.accepted_on)}; valid until ${fmtDate(offer.valid_until)}.` },
    { ok: d?.decision === 'approve' && sameV(d.version, loan.version) && version.amount === loan.terms.amount && version.term === loan.terms.term
        && Number(version.flat.F7) === loan.terms.instalment,
      title: `Contract matches approved ${vw}`,
      text: `${money(loan.terms.amount)} · ${loan.terms.term} months · ${rate ?? 'monthly rate not readable'} · ${gbp(loan.terms.instalment)} a month.` },
    { ok: !loan.disbursed_on, title: 'No previous payout', text: loan.disbursed_on ? `Paid out ${fmtDate(loan.disbursed_on)}.` : 'None recorded.' },
  ];
  const account = `${c.display_name} · statement ${fmtDate(c.bank.statement_start)} – ${fmtDate(c.bank.statement_end)} · opening balance ${fmtDate(c.bank.opening_balance_date)} (synthetic)`;
  let planned = null, refusal = null;
  try { planned = await plan(ctx, state, 'disburse', { loan_id: loan.loan_id, account_confirmed: true }); } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    refusal = e.message;
  }
  const body = planned?.[0].body ?? null;
  return { app, offer, loan, version, versionWords: vw, checks, account, refusal, body,
    summary: body ? scheduleSummary(body.schedule, body.principal, loan.terms.instalment) : null,
    asked: app.versions.d0[0], approvedOn: d?.date ?? dateOf(events, app.id, 'decision_recorded'), approvedBy: approvedBy(app) };
}

function rowState(row, paid, today, firstUpcoming) {
  if (paid.has(row.no)) return 'paid';
  if (toDay(row.due_on) < toDay(today)) return 'overdue';
  if (row.due_on === today) return 'due';
  return firstUpcoming && row.no === firstUpcoming.no ? 'next' : 'later';
}

export function paymentsOf(events, loanId) {
  const out = new Map();
  for (const e of events) {
    if (e.type !== 'payment_received' || e.body.loan_id !== loanId) continue;
    out.set(e.body.instalment_no, { no: e.body.instalment_no, paid_on: e.date, days_late: e.body.days_late ?? 0 });
  }
  return out;
}

export function loanView(state, events, applicationId) {
  const { app, loan, status } = loanOf(state, applicationId);
  if (!loan?.schedule) return null;
  const pos = loanPosition(loan.schedule, loan.payments);
  const arrears = arrearsOn(loan.schedule, loan.payments, state.clock);
  const paid = new Set(loan.payments.map(p => p.no)), recorded = paymentsOf(events, loan.loan_id);
  const firstUpcoming = loan.schedule.rows.find(r => !paid.has(r.no) && toDay(r.due_on) > toDay(state.clock)) ?? null;
  const rows = loan.schedule.rows.map(r => ({ ...r, state: rowState(r, paid, state.clock, firstUpcoming), payment_record: recorded.get(r.no) ?? null,
    days_past_due: !paid.has(r.no) && toDay(r.due_on) < toDay(state.clock) ? toDay(state.clock) - toDay(r.due_on) : 0 }));
  return { app, loan, status, pos, arrears, rows, firstUpcoming, settledOn: dateOf(events, app.id, 'loan_settled'),
    lateCount: [...recorded.values()].filter(p => p.days_late > 0).length,
    summary: scheduleSummary(loan.schedule.rows, loan.schedule.amount, loan.terms.instalment) };
}

export function standingWords(a) {
  if (a.standing === 'overdue') return `Overdue · ${plural(a.days_past_due, 'day', 'days')} past due`;
  return { due_today: 'Due today', current: 'Up to date', settled: 'Repaid in full' }[a.standing];
}

export function moveImpact(state, to) {
  const newly = newlyOverdue(state, to).map(x => ({ loan_id: x.loan.loan_id, merchant_id: x.loan.merchant_id, application_id: x.loan.application_id,
    instalments: x.instalments, days_past_due: x.after.days_past_due, overdue_count: x.after.count, overdue_total: x.after.total,
    already: x.after.count > x.instalments.length }));
  const newlyIds = new Set(newly.map(x => x.loan_id));
  const still = [];
  for (const id of Object.keys(state.loans).sort()) {
    const loan = state.loans[id];
    if (!loan.disbursed_on || loan.settled || newlyIds.has(id)) continue;
    const now = arrearsOn(loan.schedule, loan.payments, state.clock);
    if (now.standing !== 'overdue') continue;
    const then = arrearsOn(loan.schedule, loan.payments, to);
    still.push({ loan_id: id, merchant_id: loan.merchant_id, application_id: loan.application_id, days_past_due: then.days_past_due, overdue_count: then.count, overdue_total: then.total });
  }
  const offers = state.order.filter(id => applicationStatus(state, id) === 'offer_waiting').map(id => state.offers[state.apps[id].offer_id])
    .filter(o => toDay(o.valid_until) < toDay(to)).map(o => ({ offer_id: o.offer_id, application_id: o.application_id, merchant_id: o.merchant_id, valid_until: o.valid_until }));
  const intake = state.clock <= LAST_INTAKE_DATE && to > LAST_INTAKE_DATE;
  return { newly, still, offers, intake, any: newly.length > 0 || still.length > 0 || offers.length > 0 || intake };
}

export function missDate(state, loanId) {
  const loan = state.loans[loanId];
  if (!loan?.schedule || loan.settled) return null;
  const paid = new Set(loan.payments.map(p => p.no));
  const row = loan.schedule.rows.find(r => !paid.has(r.no) && toDay(r.due_on) >= toDay(state.clock));
  return row ? { row, to: addDays(row.due_on, 1) } : null;
}

const ITEM_NAME = { 'I-POS': 'card reports', 'I-CASHFLOW': 'cash flow receipt', 'I-SALES': 'sales receipt', 'I-REFUNDS': 'refunds receipt', 'I-BALANCE-LOW': 'balance receipt' };
const receivedItems = (ctx, app) => app.supplied.items.map(i => (ctx
  ? `${requestedItemText(ctx, app, i).replace(/^./, ch => ch.toLowerCase())}${SUPPORT[i]?.supply === 'receipt' ? ' (receipt only)' : ''}`
  : ITEM_NAME[i] ?? i)).join('; ');

export function closedSummary(state, events, applicationId, ctx = null) {
  const app = state.apps[applicationId];
  const lines = ['Round 1: information requested.'];
  lines.push(app.supplied ? `Received ${fmtDate(app.supplied.received_on)}: ${receivedItems(ctx, app)}.` : 'No information received.');
  if (app.round2) {
    lines.push(`Round 2 started ${fmtDate(dateOf(events, app.id, 'round_started'))}; no approval or decline recorded.`);
  } else {
    lines.push('Round 2 not started.');
  }
  lines.push('No offer, contract or payout.');
  return { lines, reason: REASON_WORDS[app.closed.reason] ?? app.closed.reason, note: app.closed.note,
    after: 'A new application from this business would start from the original demo data.' };
}

export async function unmetAtClose(ctx, state, applicationId) {
  const app = state.apps[applicationId], dv = app.round2?.data_version ?? 'd0';
  const options = [];
  for (const snap of app.versions[dv]) {
    const version = { data_version: dv, terms_version: snap.terms_version };
    const conds = await conditionsFor(optionOf(ctx, app, version), app, null);
    const unmet = conditionLines(conds.filter(c => c.id !== 'A7')).filter(c => c.status !== 'met').map(c => c.note || c.text);
    options.push({ words: versionWords(version), unmet });
  }
  return { allMet: options.some(o => o.unmet.length === 0), options };
}

export function endingOf(ctx, state, events, applicationId) {
  const { app, offer, loan, status } = loanOf(state, applicationId);
  if (!app) return null;
  const c = ctx.cases.get(app.merchant_id), name = `${c.display_name}, ${app.id}`;
  const d = lastDecision(app);
  const decided = d ? eventOf(events, app.id, 'decision_recorded', d.round) : null;
  const round2 = d?.round === 2 ? 'Decided in round 2, after information was received.' : null;
  const again = `${afterText(state, app)}.`;
  const offerWords = offer ? `${money(offer.amount)} over ${offer.term} months` : '';
  const received = app.supplied ? `Round 1: information requested. Received ${fmtDate(app.supplied.received_on)}: ${receivedItems(ctx, app)}.` : null;
  switch (status) {
    case 'declined':
      return { kind: status, final: true, title: `Declined by you${d.round === 2 ? ' in round 2' : ''}`, who: `${name} · declined ${fmtDate(decided.date)}`, round2, received,
        saved: 'Decision, credit note and decline notice with the main reason.', notice: noticeText(decided.body.notice),
        not: 'No offer. Notice not sent.',
        next: `${again}${/^Can reapply/.test(again) ? ` Reassessed on the same records (to ${fmtDate(assessmentDates(c).data_to)}).` : ''}` };
    case 'closed': {
      const asked = eventOf(events, app.id, 'decision_recorded', 1);
      const s = closedSummary(state, events, app.id, ctx);
      return { kind: status, final: true, title: 'Closed', who: `${name} · requested ${fmtDate(asked.date)}, closed ${fmtDate(dateOf(events, app.id, 'application_closed'))}`,
        summary: s, reasonCode: app.closed.reason,
        saved: `Items requested: ${asked.body.notice.values.items.map(itemText).join('; ')}. Closure and reason.`, notice: noticeText(asked.body.notice),
        not: 'No offer, contract or payout. No closure notice to the business.',
        next: `${again} ${s.after}` };
    }
    case 'offer_declined':
      return { kind: status, final: true, title: 'Offer declined by the business', who: `${name} · declined ${fmtDate(offer.declined_on)}`, round2, received,
        saved: `${approvedBy(app) === 'auto' ? 'Auto-approval' : 'Approval'}, offer of ${offerWords} and the decline.`, not: 'No contract or payout.', next: again };
    case 'offer_expired':
      return { kind: status, final: true, title: 'Offer expired', who: `${name} · valid until ${fmtDate(offer.valid_until)}; not accepted`, round2, received,
        saved: `${approvedBy(app) === 'auto' ? 'Auto-approval' : 'Approval'} and offer of ${offerWords}.`,
        not: 'No acceptance, contract or payout. Offers are not extended.', next: again };
    case 'repaying': {
      const pos = loanPosition(loan.schedule, loan.payments), a = arrearsOn(loan.schedule, loan.payments, state.clock);
      const late = [...paymentsOf(events, loan.loan_id).values()].filter(p => p.days_late > 0).length;
      return { kind: status, final: false, title: a.standing === 'overdue' ? 'Repaying · overdue' : 'Repaying', who: `${name} · paid out ${fmtDate(loan.disbursed_on)}`, round2, received,
        saved: `Payout of ${money(loan.schedule.amount)}, schedule, and ${pos.instalments_paid} of ${plural(loan.schedule.rows.length, 'instalment', 'instalments')} received${late ? ` (${late} late)` : ''}.`,
        not: `Not repaid: ${gbp(pos.remaining_principal)} principal outstanding.`,
        next: a.standing === 'overdue'
          ? `Arrears ${gbp(a.total)} (${plural(a.count, 'instalment', 'instalments')}), ${plural(a.days_past_due, 'day', 'days')} past due; cleared oldest first. No late fees or default interest.`
          : `Instalment ${pos.next.no}, ${gbp(pos.next.payment)}, due ${pos.next.due_on === state.clock ? 'today' : fmtDate(pos.next.due_on)}.` };
    }
    case 'settled': {
      const pos = loanPosition(loan.schedule, loan.payments);
      const late = [...paymentsOf(events, loan.loan_id).values()].filter(p => p.days_late > 0).length;
      return { kind: status, final: true, title: 'Repaid in full', who: `${name} · last instalment received ${fmtDate(dateOf(events, app.id, 'loan_settled'))}`, round2, received,
        saved: `All ${loan.schedule.rows.length} instalments: ${gbp(pos.total_received)}, interest ${gbp(pos.interest_received)}${late ? `; ${late} paid late, no fees` : ''}. Loan closed as repaid.`,
        not: 'Synthetic data has no real repayment outcomes; this says nothing about real credit quality.',
        next: again };
    }
    default: return null;
  }
}

export const NO_FEES = 'No late fees or default interest; the schedule does not change.';
