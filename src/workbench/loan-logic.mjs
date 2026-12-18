
import { assessmentDates } from '../engine/versions.mjs';
import { loanPosition, mayAccept } from '../engine/loan.mjs';
import { plan, Refusal } from '../lender/model.mjs';
import { applicationStatus } from '../lender/status.mjs';
import { itemText, itemsFor, noticeText, offerRate, optionOf } from './review-logic.mjs';
import { canApplyText, nextInstalment } from './rows.mjs';
import { fmtDate, gbp, money, plural } from './ui.mjs';

export function stageOf(status) {
  return { deciding: 2, ready_to_pay_out: 4, repaying: 5, settled: 6 }[status] ?? 3;
}

export function loanOf(state, applicationId) {
  const app = Object.hasOwn(state.apps, applicationId) ? state.apps[applicationId] : null;
  const offer = app?.offer_id ? state.offers[app.offer_id] : null;
  const loan = offer?.loan_id ? state.loans[offer.loan_id] : null;
  return { app, offer, loan, status: app ? applicationStatus(state, app.id) : null };
}

const dateOf = (events, applicationId, type) => events.find(e => e.application_id === applicationId && e.type === type)?.date ?? null;

const pence = n => (n === 1 ? 'a penny' : `${n} pence`);

export function scheduleSummary(rows, principal, instalment) {
  const last = rows.at(-1), total = rows.reduce((t, r) => t + r.payment, 0);
  const lastDiffers = last.payment !== instalment;
  const regular = lastDiffers ? rows.length - 1 : rows.length;
  const diff = instalment - last.payment;
  return {
    first: rows[0], last, total, interest: total - principal,
    repayments: lastDiffers ? `${regular} × ${gbp(instalment)}, last ${gbp(last.payment)}` : `${rows.length} × ${gbp(instalment)}`,
    lastNote: !lastDiffers ? '' : `The last repayment is ${pence(Math.abs(diff))} ${diff > 0 ? 'less' : 'more'}, so the total comes out exact.`,
  };
}

export async function payoutView(ctx, state, events, applicationId) {
  const { app, offer, loan } = loanOf(state, applicationId);
  if (!loan) return null;
  const version = app.versions[loan.terms_version], c = ctx.cases.get(loan.merchant_id);
  const rate = offerRate(loan.terms);
  const checks = [
    { ok: mayAccept({ issued_on: offer.issued_on, last_valid_on: offer.valid_until }, offer.accepted_on), title: 'Offer accepted within its validity',
      text: `Accepted ${fmtDate(offer.accepted_on)} (simulated); valid until ${fmtDate(offer.valid_until)}.` },
    { ok: app.decision?.decision === 'approve' && app.decision.terms_version === loan.terms_version && version.amount === loan.terms.amount && version.term === loan.terms.term
        && Number(version.flat.F7) === loan.terms.instalment,
      title: `Contract matches approved version ${loan.terms_version}`,
      text: `${money(loan.terms.amount)} · ${loan.terms.term} months · ${rate ?? 'monthly rate not readable'} · ${gbp(loan.terms.instalment)} a month.` },
    { ok: !loan.disbursed_on, title: 'Not paid out before', text: loan.disbursed_on ? `Paid out on ${fmtDate(loan.disbursed_on)}.` : 'No payout is recorded for this loan.' },
  ];
  const account = `${c.display_name} · statement ${fmtDate(c.bank.statement_start)} – ${fmtDate(c.bank.statement_end)} · opening balance ${fmtDate(c.bank.opening_balance_date)} (synthetic)`;
  let planned = null, refusal = null;
  try { planned = await plan(ctx, state, 'disburse', { loan_id: loan.loan_id, account_confirmed: true }); } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    refusal = e.message;
  }
  const body = planned?.[0].body ?? null;
  return { app, offer, loan, version, checks, account, refusal, body,
    summary: body ? scheduleSummary(body.schedule, body.principal, loan.terms.instalment) : null,
    asked: app.versions[0], approvedOn: dateOf(events, app.id, 'decision_recorded') };
}

const rowState = (row, paid, today, next) => (paid.has(row.no) ? 'paid' : next && row.no === next.no ? (row.due_on === today ? 'due' : 'next') : 'later');

export function loanView(state, events, applicationId) {
  const { app, loan, status } = loanOf(state, applicationId);
  if (!loan?.schedule) return null;
  const pos = loanPosition(loan.schedule, loan.payments);
  const paid = new Set(loan.payments.map(p => p.no));
  const rows = loan.schedule.rows.map(r => ({ ...r, state: rowState(r, paid, state.clock, pos.next) }));
  return { app, loan, status, pos, rows, settledOn: dateOf(events, app.id, 'loan_settled'),
    summary: scheduleSummary(loan.schedule.rows, loan.schedule.amount, loan.terms.instalment) };
}

export function endingOf(ctx, state, events, applicationId) {
  const { app, offer, loan, status } = loanOf(state, applicationId);
  if (!app) return null;
  const c = ctx.cases.get(app.merchant_id), name = `${c.display_name}, ${app.id}`;
  const decided = events.find(e => e.application_id === app.id && e.type === 'decision_recorded');
  const again = `${canApplyText(state, app.merchant_id)}.`;
  const offerWords = offer ? `${money(offer.amount)} over ${offer.term} months` : '';
  switch (status) {
    case 'declined':
      return { kind: status, final: true, title: 'Declined by you', who: `${name} · declined ${fmtDate(decided.date)}`,
        saved: 'Your decision, your opinion and the notice to the business with the main reason (simulated, not sent).', notice: noticeText(decided.body.notice),
        not: 'No offer was made. Nobody was contacted for real.',
        next: `${again}${/^Can apply/.test(again) ? ` A new application is assessed on the same records, fixed to ${fmtDate(assessmentDates(c).data_to)}.` : ''}` };
    case 'closed': {
      const asked = decided.body.notice.values.items;
      const required = new Set(itemsFor(optionOf(ctx, app, decided.body.terms_version)).filter(x => x.required).map(x => x.id));
      const missing = asked.filter(x => required.has(x.id));
      return { kind: status, final: true, title: 'Information requested, then closed',
        who: `${name} · requested ${fmtDate(decided.date)}, closed ${fmtDate(dateOf(events, app.id, 'application_closed'))}`,
        saved: `The list of what was asked for: ${asked.map(itemText).join('; ')}. The closure.`, notice: noticeText(decided.body.notice),
        not: 'The business was not contacted and no documents were received. This demo does not receive documents or assess again.',
        next: `${again}${/^Can apply/.test(again) ? (missing.length
          ? ` A new application uses the same frozen records, so ${missing.length === 1 ? 'this is' : 'these are'} still missing: ${missing.map(itemText).join('; ')}.`
          : ' A new application uses the same frozen records; nothing asked for here is added to them.') : ''}` };
    }
    case 'offer_declined':
      return { kind: status, final: true, title: 'The business declined the offer', who: `${name} · declined by the business ${fmtDate(offer.declined_on)} (simulated)`,
        saved: `Your approval, the offer of ${offerWords} and the business's decline (simulated).`, not: 'No contract and no payout.', next: again };
    case 'offer_expired':
      return { kind: status, final: true, title: 'The offer expired', who: `${name} · offer valid until ${fmtDate(offer.valid_until)}, no reply`,
        saved: `Your approval and the offer of ${offerWords}. It shows as expired because the simulated date, ${fmtDate(state.clock)}, is after its last valid day.`,
        not: 'No reply, no contract and no payout. The offer is not extended.', next: again };
    case 'repaying': {
      const pos = loanPosition(loan.schedule, loan.payments);
      return { kind: status, final: false, title: 'Paid out and being repaid', who: `${name} · paid out ${fmtDate(loan.disbursed_on)}`,
        saved: `The payout of ${money(loan.schedule.amount)}, the repayment schedule and ${pos.instalments_paid} of ${plural(loan.schedule.rows.length, 'instalment', 'instalments')} received on ${pos.instalments_paid === 1 ? 'its' : 'their'} due date (simulated).`,
        not: `No real money moved. The loan is not finished: ${gbp(pos.remaining_principal)} principal is still owed.`,
        next: `The business pays instalment ${pos.next.no}, ${gbp(pos.next.payment)}, on ${fmtDate(pos.next.due_on)} (simulated). Late, partial or early payments are not in this version.` };
    }
    case 'settled': {
      const pos = loanPosition(loan.schedule, loan.payments);
      return { kind: status, final: true, title: 'Repaid in full', who: `${name} · last instalment received ${fmtDate(dateOf(events, app.id, 'loan_settled'))}`,
        saved: `Every instalment, ${loan.schedule.rows.length} in all: ${gbp(pos.total_received)}, of which ${gbp(pos.interest_received)} interest. The loan is marked repaid.`,
        not: 'This is a simulated path. The data has no real repayment or default outcomes, so a repaid loan here says nothing about real loan quality.',
        next: `${again} Start a new scenario to try again.` };
    }
    default: return null;
  }
}

export function dueFirst(state, loanId) {
  const mine = nextInstalment(state.loans[loanId]);
  if (!mine) return null;
  let first = null;
  for (const loan of Object.values(state.loans)) {
    if (loan.loan_id === loanId || !loan.disbursed_on || loan.settled) continue;
    const row = nextInstalment(loan);
    if (row && row.due_on < mine.due_on && (!first || row.due_on < first.row.due_on)) first = { loan_id: loan.loan_id, merchant_id: loan.merchant_id, application_id: loan.application_id, row };
  }
  return first;
}
