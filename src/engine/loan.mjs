
import { Frac } from './fraction.mjs';
import { POLICY, monthlyPayment } from './assess.mjs';
import { addDays, isIsoDate, toDay } from './dates.mjs';

export const OFFER_VALID_DAYS = 14;

const fail = msg => { throw new RangeError(msg); };
const wholePence = (v, what) => { if (!Number.isSafeInteger(v) || v <= 0) fail(`${what} must be a positive whole number of pence`); };
const realDate = (v, what) => { if (!isIsoDate(v)) fail(`${what} must be a real date (YYYY-MM-DD)`); };
const term = v => { if (!Number.isSafeInteger(v) || v < 1) fail('term must be a whole number of months, at least 1'); };

export function offerTerms({ amount, term: months, issuedOn }) {
  wholePence(amount, 'amount');
  term(months);
  realDate(issuedOn, 'issue date');
  return {
    amount, term: months, rate: POLICY.monthlyRate, payment: monthlyPayment(amount, months),
    issued_on: issuedOn, last_valid_on: addDays(issuedOn, OFFER_VALID_DAYS), expires_on: addDays(issuedOn, OFFER_VALID_DAYS + 1),
  };
}

export function mayAccept(offer, today) {
  realDate(today, 'date');
  return toDay(today) >= toDay(offer.issued_on) && toDay(today) <= toDay(offer.last_valid_on);
}

export function offerStatus(offer, today, acceptedOn = null) {
  realDate(today, 'date');
  if (toDay(today) < toDay(offer.issued_on)) fail('the date is before the offer was issued');
  if (acceptedOn !== null) {
    realDate(acceptedOn, 'acceptance date');
    if (!mayAccept(offer, acceptedOn)) fail('the offer could not have been accepted on that date');
    if (toDay(acceptedOn) > toDay(today)) fail('the acceptance date is after the date');
    return 'accepted';
  }
  return toDay(today) <= toDay(offer.last_valid_on) ? 'issued' : 'expired';
}

export function dueDate(paidOutOn, k) {
  realDate(paidOutOn, 'payout date');
  if (!Number.isSafeInteger(k) || k < 1) fail('instalment number must be a whole number, at least 1');
  const y = +paidOutOn.slice(0, 4), m = +paidOutOn.slice(5, 7) - 1 + k, d = +paidOutOn.slice(8, 10);
  const year = y + Math.floor(m / 12), month = (m % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

export function repaymentSchedule({ amount, term: months, paidOutOn }) {
  wholePence(amount, 'amount');
  term(months);
  realDate(paidOutOn, 'payout date');
  const payment = monthlyPayment(amount, months);
  const rows = [];
  let balance = amount;
  for (let no = 1; no <= months; no++) {
    const interest = Number(Frac.of(balance).mul(POLICY.monthlyRate).round());
    const principal = no === months ? balance : payment - interest;
    if (principal <= 0 || principal > balance) fail(`instalment ${no} would not reduce the principal`);
    rows.push({ no, due_on: dueDate(paidOutOn, no), opening: balance, interest, principal, payment: interest + principal, closing: balance - principal });
    balance -= principal;
  }
  return { amount, term: months, payment, paid_out_on: paidOutOn, rows };
}

export function allocate(instalment, amount) {
  wholePence(amount, 'payment');
  if (amount > instalment.payment) fail(`the payment is more than instalment ${instalment.no} asks for`);
  const interest = Math.min(amount, instalment.interest);
  return { interest, principal: amount - interest };
}

export function loanPosition(schedule, payments) {
  const problems = [];
  const byNo = new Map(schedule.rows.map(r => [r.no, r]));
  const received = new Map();
  let principal = 0, interest = 0, total = 0;
  for (const p of payments) {
    const row = byNo.get(p.no);
    if (!row) { problems.push(`instalment ${p.no} is not in the schedule`); continue; }
    if (received.has(p.no)) { problems.push(`instalment ${p.no} is paid twice`); continue; }
    if (!Number.isSafeInteger(p.amount) || p.amount <= 0 || p.amount > row.payment) { problems.push(`instalment ${p.no} receives ${p.amount}p of ${row.payment}p`); continue; }
    const split = allocate(row, p.amount);
    received.set(p.no, { ...split, amount: p.amount });
    principal += split.principal; interest += split.interest; total += p.amount;
  }
  const remaining = schedule.amount - principal;
  if (principal + interest !== total) problems.push('principal and interest received do not add up to the total received');
  if (remaining < 0) problems.push('more principal received than was paid out');
  const paidInFull = schedule.rows.filter(r => received.get(r.no)?.amount === r.payment).length;
  const settled = paidInFull === schedule.rows.length && remaining === 0;
  if (paidInFull === schedule.rows.length && remaining !== 0) problems.push('every instalment is paid but principal remains');
  const next = schedule.rows.find(r => received.get(r.no)?.amount !== r.payment) || null;
  return {
    paid_out: schedule.amount, principal_received: principal, interest_received: interest, total_received: total,
    remaining_principal: remaining, instalments_paid: paidInFull, settled,
    next: next && { no: next.no, due_on: next.due_on, payment: next.payment }, problems,
  };
}

export function arrearsOn(schedule, payments, today) {
  realDate(today, 'date');
  const paid = new Set(payments.map(p => p.no));
  const unpaid = schedule.rows.filter(r => !paid.has(r.no));
  const overdue = unpaid.filter(r => toDay(r.due_on) < toDay(today));
  const dueToday = unpaid.find(r => r.due_on === today) ?? null;
  const sum = (rows, k) => rows.reduce((t, r) => t + r[k], 0);
  return {
    standing: unpaid.length === 0 ? 'settled' : overdue.length ? 'overdue' : dueToday ? 'due_today' : 'current',
    days_past_due: overdue.length ? toDay(today) - toDay(overdue[0].due_on) : 0,
    overdue: overdue.map(({ no, due_on, interest, principal, payment }) => ({ no, due_on, interest, principal, payment })),
    count: overdue.length, total: sum(overdue, 'payment'), principal: sum(overdue, 'principal'), interest: sum(overdue, 'interest'),
    due_today: dueToday && { no: dueToday.no, due_on: dueToday.due_on, payment: dueToday.payment },
    remaining_principal: sum(unpaid, 'principal'),
  };
}

export const daysLate = (dueOn, paidOn) => toDay(paidOn) - toDay(dueOn);
