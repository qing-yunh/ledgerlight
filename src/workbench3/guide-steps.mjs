
import { arrearsOn, loanPosition } from '../engine/loan.mjs';
import { addDays, toDay } from '../engine/dates.mjs';
import { LAST_INTAKE_DATE } from '../lender/model.mjs';
import { applicationStatus } from '../lender/v3/status.mjs';
import { autoRows } from './guidance.mjs';
import { fmtDate, gbp, money, plural } from './ui.mjs';

export const GUIDE_BUSINESS = 'M-01';

export function guideCase(view) {
  const { ctx, state, events } = view;
  const c = ctx.cases.get(GUIDE_BUSINESS);
  const id = state.order.find(x => state.apps[x].merchant_id === GUIDE_BUSINESS) ?? null;
  const app = id ? state.apps[id] : null;
  const offer = app?.offer_id ? state.offers[app.offer_id] : null;
  const loan = offer?.loan_id ? state.loans[offer.loan_id] : null;
  const mine = id ? events.filter(e => e.application_id === id) : [];
  return { c, id, app, offer, loan, clock: state.clock, status: id ? applicationStatus(state, id) : null, events: mine,
    request: { merchant_id: GUIDE_BUSINESS, amount: c.requested_amount, term: c.requested_term, purpose: c.purpose } };
}

const before = (a, b) => toDay(a) < toDay(b);
const row = (g, no) => g.loan?.schedule?.rows[no - 1] ?? null;
const unpaid = loan => { const paid = new Set(loan.payments.map(p => p.no)); return loan.schedule.rows.filter(r => !paid.has(r.no)); };
const payOp = r => ['receive_payment', { loan_id: null, instalment_no: r.no, amount: r.payment }];
const pay = (g, r) => { const op = payOp(r); op[1].loan_id = g.loan.loan_id; return op; };
const overdueAt = (g, no) => g.events.find(e => e.type === 'instalments_overdue' && e.body.instalments.some(i => i.no === no)) ?? null;
const paidAt = (g, no) => g.events.find(e => e.type === 'payment_received' && e.body.instalment_no === no) ?? null;
const STATUS_WORDS = { deciding: 'is waiting for an analyst decision (auto-approval was off or a rule was not met)', declined: 'was declined', closed: 'was closed',
  offer_declined: 'offer was declined', offer_expired: 'offer expired', awaiting_information: 'is waiting for information' };
export function repaymentWords(loan) {
  const rows = loan.schedule.rows, last = rows.at(-1), regular = loan.terms.instalment;
  return last.payment === regular ? `${rows.length} monthly payments of ${gbp(regular)}` : `${rows.length - 1} monthly payments of ${gbp(regular)}, then ${gbp(last.payment)}`;
}
function commonOffPath(g) {
  if (!g.id && before(LAST_INTAKE_DATE, g.clock)) return `Applications closed on ${fmtDate(LAST_INTAKE_DATE)} and the practice date is ${fmtDate(g.clock)}.`;
  if (g.id && STATUS_WORDS[g.status]) return `The application ${STATUS_WORDS[g.status]}.`;
  return null;
}
const autoValue = (g, id) => (g.app?.auto ? autoRows(g.app.auto).find(r => r.id === id)?.value ?? null : null);


const LIFECYCLE = {
  id: 'lifecycle',
  name: 'Follow one loan from start to finish',
  short: 'Application to final repayment',
  minutes: '3–4',
  about: 'A retailer applies for £25,000. Auto-approval decides on arrival, the offer is accepted, the loan is paid out and repaid.',
  shows: ['Auto-approval against seven rules', 'The decision basis and risk factors', 'Payout and repayment schedule', 'Loan repaid in full'],
  offPath: g => commonOffPath(g),
  steps: [
    { id: 'apply', kind: 'do', title: 'Receive the application',
      text: g => `${g.c.display_name} applies for ${money(g.request.amount)} over ${g.request.term} months to fund ${g.request.purpose.toLowerCase()}.`,
      where: () => ({ hash: '#/queue', selector: '#sim-btn', label: 'Scenario controls' }),
      done: g => Boolean(g.id),
      next: g => (g.id ? null : ['receive_application', g.request]) },
    { id: 'auto', kind: 'read', title: 'Auto-approved on arrival',
      text: g => (g.app?.auto?.outcome === 'approved'
        ? `Score ${autoValue(g, 'AA5')}, stress cover ${autoValue(g, 'AA6')}. All seven auto-approval rules met, so the offer was issued without manual review.`
        : 'The rule check shows which auto-approval rules were met.'),
      where: g => ({ hash: `#/app/${g.id}`, selector: '#auto-check details', open: '#auto-check details', label: 'Auto-approval check' }) },
    { id: 'basis', kind: 'read', title: 'Decision basis',
      text: () => 'The recommendation comes first, then the key facts: data checks, affordability and policy rules, each traced to the source records. Risk factors carry what to check next.',
      where: g => ({ hash: `#/app/${g.id}`, selector: '#brief', label: 'Engine recommendation' }) },
    { id: 'accept', kind: 'do', title: 'Accept the offer',
      text: g => `${money(g.offer?.amount ?? g.request.amount)} over ${g.offer?.term ?? g.request.term} months, ${gbp(g.offer?.instalment ?? 0)} a month. The business accepts the offer.`,
      where: g => ({ hash: `#/app/${g.id}`, selector: '#sim-btn', label: 'Scenario controls' }),
      done: g => Boolean(g.offer?.accepted_on),
      next: g => (g.offer?.accepted_on ? null : ['accept_offer', { offer_id: g.offer.offer_id }]) },
    { id: 'payout', kind: 'do', title: 'Pay out the loan',
      text: () => 'The account is confirmed from the bank statement used in the assessment and the schedule is checked before payout.',
      where: g => ({ hash: `#/payout/${g.id}`, selector: '#pay', label: 'Pay out' }),
      done: g => Boolean(g.loan?.disbursed_on),
      next: g => (g.loan.disbursed_on ? null : ['disburse', { loan_id: g.loan.loan_id, account_confirmed: true }]) },
    { id: 'first', kind: 'do', title: 'Receive the first repayment',
      text: g => { if (!g.loan?.schedule) return ''; const r = row(g, 1);
        return `${repaymentWords(g.loan)}, interest first. ${before(g.clock, r.due_on) ? `The date moves to ${fmtDate(r.due_on)} and the first payment is received.` : `First payment due ${fmtDate(r.due_on)}; it is received now.`}`; },
      where: g => ({ hash: `#/loan/${g.id}`, selector: '#next-due', label: 'Repayment actions' }),
      done: g => (g.loan?.payments.length ?? 0) >= 1,
      next: g => { if (g.loan.payments.length) return null; const r = row(g, 1); return before(g.clock, r.due_on) ? ['advance_clock', { to: r.due_on }] : pay(g, r); } },
    { id: 'rest', kind: 'do', title: 'Receive the remaining repayments',
      text: g => (g.loan?.schedule ? `${plural(unpaid(g.loan).length, 'repayment', 'repayments')} to go. Run this step receives each on its due date.` : ''),
      where: g => ({ hash: `#/loan/${g.id}`, selector: '#h-sched', label: 'Repayment schedule' }),
      done: g => Boolean(g.loan?.settled),
      next: g => { const r = unpaid(g.loan)[0]; if (!r) return null; return before(g.clock, r.due_on) ? ['advance_clock', { to: r.due_on }] : pay(g, r); } },
    { id: 'repaid', kind: 'read', title: 'Repaid in full',
      text: g => { if (!g.loan?.schedule) return ''; const p = loanPosition(g.loan.schedule, g.loan.payments); return `${gbp(p.total_received)} received, of which ${gbp(p.interest_received)} interest. Loan closed as repaid.`; },
      where: g => ({ hash: `#/end/${g.id}`, selector: '.ending', label: 'Outcome' }) },
  ],
};

export function missedPath(g) {
  const s = { miss1: false, miss2: false, catchup: false, normal: false, off: null };
  if (!g.loan?.schedule) return s;
  const o1 = overdueAt(g, 1), o2 = overdueAt(g, 2), o3 = overdueAt(g, 3), p1 = paidAt(g, 1), p2 = paidAt(g, 2);
  s.miss1 = Boolean(o1);
  if (p1 && (!o1 || p1.seq < o1.seq)) { s.off = 'Instalment 1 was paid on time, so there is no missed payment to follow.'; return s; }
  if (p1 && (!o2 || p1.seq < o2.seq)) { s.off = 'Instalment 1 was caught up before instalment 2 was missed.'; return s; }
  s.miss2 = Boolean(o2);
  s.catchup = Boolean(o2 && p1 && p1.seq > o2.seq);
  const back = p2 ? g.events.find(e => (e.type === 'arrears_cleared' || e.type === 'loan_settled') && e.command_id === p2.command_id) ?? null : null;
  if (o3 && (!back || o3.seq < back.seq)) { s.off = 'The date moved past the third due date before the loan was back to normal.'; return s; }
  s.normal = Boolean(s.catchup && back);
  return s;
}

const MISSED = {
  id: 'missed',
  name: 'Handle a missed payment',
  short: 'Arrears, days past due and catch-up',
  minutes: '3–4',
  about: 'The same £25,000 loan, paid out. Two payments are missed, arrears build, then the business catches up and the loan returns to normal.',
  shows: ['Days past due from the earliest missed payment', 'Arrears split into principal and interest', 'Catch-up in due-date order', 'No late fees; schedule unchanged'],
  offPath: g => commonOffPath(g) ?? missedPath(g).off,
  steps: [
    { id: 'setup', kind: 'do', title: 'Set up the loan',
      text: g => `${g.c.display_name}: ${money(g.request.amount)} over ${g.request.term} months, auto-approved, accepted and paid out. Run this step sets this up in one go.`,
      where: g => ({ hash: g.id ? `#/loan/${g.id}` : '#/queue', selector: g.id ? '#h-pos' : '#sim-btn', label: g.id ? 'Position' : 'Scenario controls' }),
      done: g => Boolean(g.loan?.disbursed_on),
      next: g => {
        if (!g.id) return ['receive_application', g.request];
        if (!g.offer?.accepted_on) return ['accept_offer', { offer_id: g.offer.offer_id }];
        if (!g.loan.disbursed_on) return ['disburse', { loan_id: g.loan.loan_id, account_confirmed: true }];
        return null;
      } },
    { id: 'miss1', kind: 'do', title: 'Miss the first payment',
      text: g => { const r = row(g, 1); return r ? `${gbp(r.payment)} due ${fmtDate(r.due_on)} is not paid. Overdue from the next day; no grace period.` : ''; },
      where: g => ({ hash: `#/loan/${g.id}`, selector: '#next-due', label: 'Repayment actions' }),
      done: g => missedPath(g).miss1,
      next: g => (missedPath(g).miss1 ? null : ['advance_clock', { to: addDays(row(g, 1).due_on, 1) }]) },
    { id: 'arrears', kind: 'read', title: 'Arrears',
      text: g => { if (!g.loan?.schedule) return ''; const a = arrearsOn(g.loan.schedule, g.loan.payments, g.clock);
        return a.standing === 'overdue' ? `${plural(a.days_past_due, 'day', 'days')} past due. Overdue ${gbp(a.total)}: principal ${gbp(a.principal)}, interest ${gbp(a.interest)}. Outstanding principal ${gbp(a.remaining_principal)}.` : 'Nothing is overdue.'; },
      where: g => ({ hash: `#/loan/${g.id}`, selector: '[data-standing]', label: 'Loan status' }) },
    { id: 'miss2', kind: 'do', title: 'Miss the second payment',
      text: g => { const r = row(g, 2); return r ? `${gbp(r.payment)} due ${fmtDate(r.due_on)} is missed too. Days past due still count from the first missed payment.` : ''; },
      where: g => ({ hash: `#/loan/${g.id}`, selector: '#next-due', label: 'Repayment actions' }),
      done: g => missedPath(g).miss2,
      next: g => (missedPath(g).miss2 ? null : ['advance_clock', { to: addDays(row(g, 2).due_on, 1) }]) },
    { id: 'catchup', kind: 'do', title: 'Make the catch-up payment',
      text: g => { if (!g.loan?.schedule) return ''; const a = arrearsOn(g.loan.schedule, g.loan.payments, g.clock);
        return a.count ? `${plural(a.count, 'instalment', 'instalments')} overdue, ${gbp(a.total)}. Payments clear the earliest first, in full.` : ''; },
      where: g => ({ hash: `#/loan/${g.id}`, selector: '#next-due', label: 'Repayment actions' }),
      done: g => missedPath(g).catchup,
      next: g => (missedPath(g).catchup ? null : pay(g, row(g, 1))) },
    { id: 'normal', kind: 'do', title: 'Bring the loan up to date',
      text: g => { if (!g.loan?.schedule) return ''; const a = arrearsOn(g.loan.schedule, g.loan.payments, g.clock);
        return a.count ? `Still ${plural(a.days_past_due, 'day', 'days')} past due, now counted from instalment ${a.overdue[0].no}. Paying it brings the loan up to date.` : 'Nothing is overdue.'; },
      where: g => ({ hash: `#/loan/${g.id}`, selector: '#next-due', label: 'Repayment actions' }),
      done: g => missedPath(g).normal,
      next: g => (missedPath(g).normal ? null : pay(g, row(g, 2))) },
    { id: 'learned', kind: 'read', title: 'Summary',
      text: () => 'Late payments keep their due date and days late. No late fees or default interest; the schedule does not change. Left unpaid, arrears grow at each missed due date; after the final one, only days past due increase.',
      where: g => ({ hash: `#/loan/${g.id}`, selector: '#h-sched', label: 'Repayment schedule' }) },
  ],
};

export const DEMOS = Object.freeze([LIFECYCLE, MISSED]);
export const demoById = id => DEMOS.find(d => d.id === id) ?? null;

export function progressOf(demo, view, seen = []) {
  const g = guideCase(view);
  const isDone = s => (s.kind === 'do' ? s.done(g) : seen.includes(s.id));
  let index = demo.steps.findIndex(s => !isDone(s));
  if (index < 0) index = demo.steps.length;
  const finished = index >= demo.steps.length;
  return { g, index, step: demo.steps[index] ?? null, finished, offPath: finished ? null : demo.offPath(g), total: demo.steps.length };
}

export function nextOp(step, view) {
  if (step.kind !== 'do') return null;
  const g = guideCase(view);
  return step.done(g) ? null : step.next(g);
}
