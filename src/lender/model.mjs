
import { trimText, countChars, opinionProblems, versionSnapshot, assessVersion, assessmentDates, reviewBasis, versionConditions,
  allMet, informationRequestProblems, noticeFor } from '../engine/versions.mjs';
import { isIsoDate, toDay } from '../engine/dates.mjs';
import { mayAccept, offerTerms, repaymentSchedule, loanPosition } from '../engine/loan.mjs';
import { hasLoneSurrogate, sha256Hex } from '../workspace/canonical.mjs';
import { applicationStatus, hasContractRecord, openApplicationOf, applicationsOf } from './status.mjs';

export const SCHEMA_VERSION = 2;
export const START_DATE = '2026-10-15';
export const LAST_INTAKE_DATE = '2026-11-13';
export const AMOUNT_RANGE = Object.freeze([500000, 5000000]);
export const TERM_RANGE = Object.freeze([6, 24]);
export const MAX_APPLICATIONS = 5;
export const MAX_CANDIDATES = 3;
export const MONTHLY_RATE_TEXT = '1/80';
export const CLOSE_REASON = 'documents_not_accepted_in_demo';
export const REVIEW_CHECKS = Object.freeze(['Q3', 'Q4', 'Q5']);
export const DECISIONS = Object.freeze(['approve', 'decline', 'request_information']);

export const SOURCES = Object.freeze({
  receive_application: 'external', assess_terms: 'lender', record_review: 'lender', record_decision: 'lender',
  close_application: 'lender', accept_offer: 'external', decline_offer: 'external', disburse: 'lender',
  receive_payment: 'external', advance_clock: 'demo',
});

export const PAYLOAD_FIELDS = Object.freeze({
  receive_application: { merchant_id: 's', amount: 'a', term: 'n', purpose: 's' },
  assess_terms: { application_id: 's', amount: 'a', term: 'n' },
  record_review: { application_id: 's', terms_version: 'v', check: 's', outcome: 's', note: 't' },
  record_decision: { application_id: 's', terms_version: 'v', decision: 's', risks: 't', mitigants: 't', recommendation: 't', info_items: 'l', info_note: 't' },
  close_application: { application_id: 's' },
  accept_offer: { offer_id: 's' },
  decline_offer: { offer_id: 's' },
  disburse: { loan_id: 's', account_confirmed: 'b' },
  receive_payment: { loan_id: 's', instalment_no: 'i', amount: 'i' },
  advance_clock: { to: 'd' },
});
const TEXT_LIMITS = { note: [20, 1000], info_note: [0, 500], risks: [0, 1000], mitigants: [0, 1000], recommendation: [0, 1000] };

export const entry = (table, key) => (typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined);
export const shown = v => (typeof v === 'string' ? JSON.stringify(v) : `of type ${typeof v}`);

export const applicationIdFor = (merchantId, no) => `APP-${merchantId.replace('-', '')}-${no}`;
export const offerIdFor = applicationId => `offer-${applicationId}`;
export const loanIdFor = applicationId => `loan-${applicationId}`;

export class Refusal extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const refuse = (code, message) => { throw new Refusal(code, message); };

const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);

export function normalisePayload(type, payload) {
  const fields = entry(PAYLOAD_FIELDS, type);
  if (!fields) refuse('invalid', `unknown operation type ${shown(type)}`);
  if (!isRecord(payload)) refuse('invalid', 'the operation has no payload');
  const keys = Object.keys(payload).sort(), want = Object.keys(fields).sort();
  if (keys.join() !== want.join()) refuse('invalid', `${type} needs exactly ${want.join(', ')}`);
  const out = {};
  for (const [k, kind] of Object.entries(fields)) {
    const v = payload[k];
    const shortText = x => typeof x === 'string' && x !== '' && x.length <= 100 && !hasLoneSurrogate(x);
    if (kind === 's' && !shortText(v)) refuse('invalid', `${k} must be a short text`);
    if ((kind === 'a' || kind === 'n' || kind === 'i') && (!Number.isSafeInteger(v) || v <= 0)) refuse('invalid', `${k} must be a positive whole number`);
    if (kind === 'v' && (!Number.isSafeInteger(v) || v < 0 || v > MAX_CANDIDATES)) refuse('invalid', `${k} must be a version number from 0 to ${MAX_CANDIDATES}`);
    if (kind === 'b' && typeof v !== 'boolean') refuse('invalid', `${k} must be true or false`);
    if (kind === 'd' && !isIsoDate(v)) refuse('invalid', `${k} must be a real date (YYYY-MM-DD)`);
    if (kind === 'l') {
      if (!Array.isArray(v) || v.length > 20 || !v.every(shortText)) refuse('invalid', `${k} must be a list of short texts`);
      out[k] = [...v];
      continue;
    }
    if (kind === 't') {
      if (typeof v !== 'string') refuse('invalid', `${k} must be text`);
      if (hasLoneSurrogate(v)) refuse('invalid', `${k} contains a character that cannot be stored`);
      const t = trimText(v), [min, max] = TEXT_LIMITS[k];
      if (countChars(t) > max) refuse('invalid', `${k} is longer than ${max} characters`);
      if (countChars(t) < min) refuse('invalid', `${k} needs at least ${min} characters`);
      out[k] = t;
      continue;
    }
    out[k] = v;
  }
  return out;
}

export function initialState() {
  return { clock: START_DATE, apps: {}, order: [], offers: {}, loans: {} };
}

const appOf = (state, id) => entry(state.apps, id) || refuse('precondition', `there is no application ${shown(id)}`);
const caseOf = (ctx, merchantId) => ctx.cases.get(merchantId) || refuse('precondition', `there is no business ${shown(merchantId)}`);
const onOrBefore = (a, b) => toDay(a) <= toDay(b);
const wholePounds = v => v % 100 === 0;

function versionOf(app, v) {
  if (!Number.isSafeInteger(v) || v < 0 || v >= app.versions.length) refuse('precondition', `${app.id} has no recorded version ${v}`);
  return app.versions[v];
}

function checkTerms(amount, term, maxAmount) {
  if (!wholePounds(amount)) refuse('precondition', 'the amount must be in whole pounds');
  if (amount < AMOUNT_RANGE[0] || amount > maxAmount) refuse('precondition', `the amount must be from ${AMOUNT_RANGE[0]}p to ${maxAmount}p`);
  if (term < TERM_RANGE[0] || term > TERM_RANGE[1]) refuse('precondition', `the term must be ${TERM_RANGE[0]} to ${TERM_RANGE[1]} months`);
}

function mustBe(state, app, status, doing) {
  const s = applicationStatus(state, app.id);
  if (s !== status) refuse('precondition', `${app.id} is ${s.replaceAll('_', ' ')}; ${doing} needs it to be ${status.replaceAll('_', ' ')}`);
}

function nextInstalment(loan) {
  const paid = new Set(loan.payments.map(p => p.no));
  return loan.schedule.rows.find(r => !paid.has(r.no)) || null;
}

const reviewsFor = app => app.reviews.map(r => ({ check: r.check, outcome: r.outcome, basis_sha256: r.basis_sha256 }));
const event = (type, merchantId, applicationId, body) => ({ type, merchant_id: merchantId, application_id: applicationId, body });

export async function plan(ctx, state, type, payload) {
  const p = normalisePayload(type, payload);
  const clock = state.clock;
  switch (type) {
    case 'receive_application': {
      const c = caseOf(ctx, p.merchant_id);
      checkTerms(p.amount, p.term, AMOUNT_RANGE[1]);
      if (!ctx.purposes.get(p.merchant_id).includes(p.purpose)) refuse('precondition', `${shown(p.purpose)} is not a purpose on the list`);
      if (!onOrBefore(clock, LAST_INTAKE_DATE)) refuse('precondition', `applications can be received until ${LAST_INTAKE_DATE}`);
      const open = openApplicationOf(state, p.merchant_id);
      if (open) refuse('precondition', `${p.merchant_id} already has an open application, ${open}`);
      if (hasContractRecord(state, p.merchant_id)) refuse('precondition', `${p.merchant_id} has a contract in this workspace and cannot apply again here`);
      const count = applicationsOf(state, p.merchant_id).length;
      if (count >= MAX_APPLICATIONS) refuse('precondition', `${p.merchant_id} already has ${MAX_APPLICATIONS} applications in this workspace`);
      const id = applicationIdFor(p.merchant_id, count + 1);
      const snapshot = await versionSnapshot(c, 0, p.amount, p.term);
      return [event('application_received', p.merchant_id, id, { application_id: id, amount: p.amount, term: p.term, purpose: p.purpose,
        received_on: clock, ...assessmentDates(c), snapshot })];
    }
    case 'assess_terms': {
      const app = appOf(state, p.application_id);
      mustBe(state, app, 'deciding', 'recording terms');
      if (!onOrBefore(clock, LAST_INTAKE_DATE)) refuse('precondition', `terms can be recorded until ${LAST_INTAKE_DATE}`);
      checkTerms(p.amount, p.term, app.versions[0].amount);
      if (app.versions.some(v => v.amount === p.amount && v.term === p.term)) refuse('precondition', 'these terms are already a recorded version');
      if (app.versions.length - 1 >= MAX_CANDIDATES) refuse('precondition', `${app.id} already has ${MAX_CANDIDATES} recorded candidate versions`);
      const snapshot = await versionSnapshot(caseOf(ctx, app.merchant_id), app.versions.length, p.amount, p.term);
      return [event('terms_assessed', app.merchant_id, app.id, { application_id: app.id, terms_version: snapshot.terms_version, amount: p.amount, term: p.term, snapshot })];
    }
    case 'record_review': {
      const app = appOf(state, p.application_id);
      mustBe(state, app, 'deciding', 'a review');
      const version = versionOf(app, p.terms_version);
      if (!REVIEW_CHECKS.includes(p.check)) refuse('invalid', 'the check must be Q3, Q4 or Q5');
      if (!['explained', 'not_explained'].includes(p.outcome)) refuse('invalid', 'the outcome must be explained or not_explained');
      const r = assessVersion(caseOf(ctx, app.merchant_id), version.amount, version.term);
      if (r.checks[p.check].result !== 'review') refuse('precondition', `${p.check} does not need a review for version ${p.terms_version}`);
      const basis = reviewBasis(r, p.check), basisSha = await sha256Hex(basis);
      if (app.reviews.some(x => x.check === p.check && x.basis_sha256 === basisSha)) refuse('precondition', `${p.check} has already been reviewed on this basis`);
      return [event('review_recorded', app.merchant_id, app.id, { application_id: app.id, terms_version: p.terms_version, check: p.check,
        outcome: p.outcome, note: p.note, basis, basis_sha256: basisSha })];
    }
    case 'record_decision': {
      const app = appOf(state, p.application_id);
      mustBe(state, app, 'deciding', 'a decision');
      if (!DECISIONS.includes(p.decision)) refuse('invalid', 'the decision must be approve, decline or request_information');
      const version = versionOf(app, p.terms_version);
      const opinion = { risks: p.risks, mitigants: p.mitigants, recommendation: p.recommendation };
      const problems = opinionProblems(opinion);
      if (problems.length) refuse('precondition', `every decision needs a valid opinion: ${problems.join('; ')}`);
      const c = caseOf(ctx, app.merchant_id), r = assessVersion(c, version.amount, version.term);
      const conditions = await versionConditions(r, { reviews: reviewsFor(app), opinion });
      if (p.decision !== 'request_information' && (p.info_items.length || p.info_note !== '')) refuse('precondition', 'information items and a note go only with a request for information');
      if (p.decision === 'approve') {
        if (!onOrBefore(clock, LAST_INTAKE_DATE)) refuse('precondition', `approval is available until ${LAST_INTAKE_DATE}`);
        if (!allMet(conditions)) refuse('precondition', `approval is not available: ${conditions.filter(x => x.status !== 'met').map(x => x.id).join(', ')} not met`);
      }
      if (p.decision === 'request_information') {
        const found = informationRequestProblems(r, c, p.info_items, p.info_note);
        if (found.length) refuse('precondition', `the request for information is not valid: ${found.join('; ')}`);
      }
      const notice = noticeFor({ decision: p.decision, version, request: { amount: app.versions[0].amount, term: app.versions[0].term }, r, c,
        issuedOn: clock, items: p.info_items, note: p.info_note });
      const events = [event('decision_recorded', app.merchant_id, app.id, { application_id: app.id, terms_version: version.terms_version,
        snapshot_sha256: version.sha256, decision: p.decision, opinion, gate: Object.fromEntries(conditions.map(x => [x.id, x.status])),
        info_items: p.info_items, info_note: p.info_note, notice })];
      if (p.decision === 'approve') {
        const o = offerTerms({ amount: version.amount, term: version.term, issuedOn: clock });
        if (o.payment !== Number(version.flat.F7)) refuse('damaged', 'the offer repayment differs from the version that was assessed');
        events.push(event('offer_issued', app.merchant_id, app.id, { offer_id: offerIdFor(app.id), application_id: app.id, terms_version: version.terms_version,
          amount: version.amount, term: version.term, monthly_rate: MONTHLY_RATE_TEXT, instalment: o.payment, issued_on: clock, valid_until: o.last_valid_on }));
      }
      return events;
    }
    case 'close_application': {
      const app = appOf(state, p.application_id);
      mustBe(state, app, 'awaiting_information', 'closing');
      return [event('application_closed', app.merchant_id, app.id, { application_id: app.id, reason: CLOSE_REASON })];
    }
    case 'accept_offer':
    case 'decline_offer': {
      const offer = entry(state.offers, p.offer_id) || refuse('precondition', `there is no offer ${shown(p.offer_id)}`);
      if (offer.accepted_on) refuse('precondition', 'the offer has already been accepted');
      if (offer.declined_on) refuse('precondition', 'the offer has already been declined');
      if (!mayAccept({ issued_on: offer.issued_on, last_valid_on: offer.valid_until }, clock)) refuse('precondition', `the offer expired after ${offer.valid_until}`);
      if (type === 'decline_offer') return [event('offer_declined', offer.merchant_id, offer.application_id, { offer_id: offer.offer_id, declined_on: clock })];
      return [event('offer_accepted', offer.merchant_id, offer.application_id, { offer_id: offer.offer_id, loan_id: loanIdFor(offer.application_id), terms_version: offer.terms_version,
        terms: { amount: offer.amount, term: offer.term, monthly_rate: offer.monthly_rate, instalment: offer.instalment } })];
    }
    case 'disburse': {
      const loan = entry(state.loans, p.loan_id) || refuse('precondition', `there is no contract ${shown(p.loan_id)}`);
      if (loan.disbursed_on) refuse('precondition', 'the loan has already been paid out');
      if (p.account_confirmed !== true) refuse('precondition', 'the payout account must be confirmed');
      const app = state.apps[loan.application_id], version = app.versions[loan.terms_version];
      if (version.amount !== loan.terms.amount || version.term !== loan.terms.term || Number(version.flat.F7) !== loan.terms.instalment) refuse('damaged', 'the contract differs from the approved version');
      const s = repaymentSchedule({ amount: loan.terms.amount, term: loan.terms.term, paidOutOn: clock });
      if (s.payment !== loan.terms.instalment) refuse('damaged', 'the schedule does not match the contract');
      const b = caseOf(ctx, loan.merchant_id).bank;
      return [event('loan_disbursed', loan.merchant_id, loan.application_id, { loan_id: loan.loan_id, terms_version: loan.terms_version, principal: s.amount, disbursed_on: clock,
        schedule: s.rows.map(({ no, due_on: due, interest, principal, payment }) => ({ no, due_on: due, interest, principal, payment })),
        account_confirmed: true, account_ref: { merchant_id: loan.merchant_id, statement_start: b.statement_start, statement_end: b.statement_end, opening_balance_date: b.opening_balance_date } })];
    }
    case 'receive_payment': {
      const loan = entry(state.loans, p.loan_id) || refuse('precondition', `there is no loan ${shown(p.loan_id)}`);
      if (!loan.disbursed_on) refuse('precondition', 'the loan has not been paid out');
      if (loan.settled) refuse('precondition', 'the loan is repaid in full');
      const next = nextInstalment(loan) || refuse('damaged', `${p.loan_id} has every instalment paid but is not settled`);
      if (loan.payments.some(x => x.no === p.instalment_no)) refuse('precondition', `instalment ${p.instalment_no} is already paid`);
      if (p.instalment_no !== next.no) refuse('precondition', `instalment ${next.no} is the next one due, not ${p.instalment_no}`);
      if (p.amount !== next.payment) refuse('precondition', `instalment ${next.no} is ${next.payment}p; only full payments are recorded in this version`);
      if (clock !== next.due_on) refuse('precondition', `instalment ${next.no} can be paid only on its due date, ${next.due_on}`);
      const after = loanPosition(loan.schedule, [...loan.payments, { no: next.no, amount: p.amount }]);
      const row = loan.schedule.rows[next.no - 1];
      const events = [event('payment_received', loan.merchant_id, loan.application_id, { loan_id: p.loan_id, instalment_no: p.instalment_no, amount: p.amount,
        allocated_interest: row.interest, allocated_principal: row.principal, principal_after: after.remaining_principal })];
      if (after.settled) events.push(event('loan_settled', loan.merchant_id, loan.application_id, { loan_id: p.loan_id, total_principal: after.principal_received, total_interest: after.interest_received }));
      return events;
    }
    case 'advance_clock': {
      if (toDay(p.to) <= toDay(clock)) refuse('precondition', `the date only moves forward from ${clock}`);
      for (const loan of Object.values(state.loans)) {
        if (!loan.disbursed_on || loan.settled) continue;
        const next = nextInstalment(loan);
        if (toDay(p.to) > toDay(next.due_on)) refuse('precondition', `${loan.merchant_id} has instalment ${next.no} due on ${next.due_on}; record it before moving past that date`);
      }
      return [event('clock_advanced', '', '', { from: clock, to: p.to })];
    }
    default: return refuse('invalid', `unknown operation type ${shown(type)}`);
  }
}

export function apply(state, ev) {
  const s = structuredClone(state), b = structuredClone(ev.body), m = ev.merchant_id;
  switch (ev.type) {
    case 'application_received': {
      const no = Number(b.application_id.split('-').at(-1));
      s.apps[b.application_id] = { id: b.application_id, merchant_id: m, no, purpose: b.purpose, received_on: b.received_on,
        versions: [b.snapshot], reviews: [], decision: null, closed: false, offer_id: null };
      s.order.push(b.application_id);
      break;
    }
    case 'terms_assessed': s.apps[b.application_id].versions.push(b.snapshot); break;
    case 'review_recorded': s.apps[b.application_id].reviews.push({ terms_version: b.terms_version, check: b.check, outcome: b.outcome,
      note: b.note, basis_sha256: b.basis_sha256, seq: ev.seq }); break;
    case 'decision_recorded': s.apps[b.application_id].decision = { terms_version: b.terms_version, decision: b.decision, info_items: b.info_items, seq: ev.seq }; break;
    case 'offer_issued':
      s.offers[b.offer_id] = { offer_id: b.offer_id, application_id: b.application_id, merchant_id: m, terms_version: b.terms_version, amount: b.amount,
        term: b.term, monthly_rate: b.monthly_rate, instalment: b.instalment, issued_on: b.issued_on, valid_until: b.valid_until,
        accepted_on: null, declined_on: null, loan_id: null };
      s.apps[b.application_id].offer_id = b.offer_id;
      break;
    case 'offer_accepted': {
      const offer = s.offers[b.offer_id];
      offer.accepted_on = ev.date; offer.loan_id = b.loan_id;
      s.loans[b.loan_id] = { loan_id: b.loan_id, offer_id: b.offer_id, application_id: offer.application_id, merchant_id: m, terms_version: b.terms_version,
        terms: b.terms, disbursed_on: null, schedule: null, payments: [], settled: false, account_ref: null };
      break;
    }
    case 'offer_declined': s.offers[b.offer_id].declined_on = b.declined_on; break;
    case 'application_closed': s.apps[b.application_id].closed = true; break;
    case 'loan_disbursed': {
      const loan = s.loans[b.loan_id];
      loan.disbursed_on = b.disbursed_on;
      loan.schedule = repaymentSchedule({ amount: loan.terms.amount, term: loan.terms.term, paidOutOn: b.disbursed_on });
      loan.account_ref = b.account_ref;
      break;
    }
    case 'payment_received': s.loans[b.loan_id].payments.push({ no: b.instalment_no, amount: b.amount }); break;
    case 'loan_settled': s.loans[b.loan_id].settled = true; break;
    case 'clock_advanced': s.clock = b.to; break;
    default: throw new TypeError(`unknown event type ${ev.type}`);
  }
  return s;
}

export function balanceProblems(state) {
  const out = [];
  for (const [id, loan] of Object.entries(state.loans)) {
    if (!loan.schedule) { if (loan.payments.length) out.push(`${id} has payments before it was paid out`); continue; }
    for (const x of loanPosition(loan.schedule, loan.payments).problems) out.push(`${id}: ${x}`);
  }
  return out;
}

export function stateProblems(state) {
  const out = [];
  for (const [id, loan] of Object.entries(state.loans)) {
    const derived = loan.schedule ? loanPosition(loan.schedule, loan.payments).settled : false;
    if (derived !== loan.settled) out.push(`${id} is ${loan.settled ? 'marked settled but is not repaid' : 'repaid but not marked settled'}`);
  }
  return out;
}
