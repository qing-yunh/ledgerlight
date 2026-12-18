
import { trimText, countChars, opinionProblems, assessVersion, assessmentDates, reviewBasis, versionConditions, allMet,
  informationRequestProblems, noticeFor } from '../../engine/versions.mjs';
import { isIsoDate, toDay } from '../../engine/dates.mjs';
import { mayAccept, offerTerms, repaymentSchedule, loanPosition, arrearsOn, daysLate } from '../../engine/loan.mjs';
import { hasLoneSurrogate, sha256Hex } from '../../workspace/canonical.mjs';
import { AMOUNT_RANGE, TERM_RANGE, MAX_APPLICATIONS, MAX_CANDIDATES, MONTHLY_RATE_TEXT, REVIEW_CHECKS, START_DATE, LAST_INTAKE_DATE,
  Refusal, entry, shown, applicationIdFor, offerIdFor, loanIdFor } from '../model.mjs';
import { applicationStatus, applicationsOf, decisionIn, hasContractRecord, openApplicationOf, roundOf } from './status.mjs';
import { DATA_VERSIONS, d1Of, snapshotOn } from './data-versions.mjs';
import { SUPPORT, isSupported, supplyFor } from './supplements.mjs';
import { autoCheck } from '../../engine/auto-approval.mjs';

export { Refusal, START_DATE, LAST_INTAKE_DATE, MAX_CANDIDATES, entry, shown };
export const SCHEMA_VERSION = 3;
export const DECISIONS = Object.freeze(['approve', 'decline', 'request_information']);
export const MAX_ROUNDS = 2;

export const CLOSE_REASONS = Object.freeze({
  awaiting_information: Object.freeze(['not_supplied', 'unsupported_only', 'past_deadline']),
  information_received: Object.freeze(['lender_stopped', 'past_deadline']),
  round2_deciding: Object.freeze(['final_round_no_approval', 'lender_stopped']),
});
export const ALL_CLOSE_REASONS = Object.freeze([...new Set(Object.values(CLOSE_REASONS).flat())]);

export const PAYLOAD_FIELDS = Object.freeze({
  receive_application: { merchant_id: 's', amount: 'a', term: 'n', purpose: 's' },
  assess_terms: { application_id: 's', data_version: 'v', amount: 'a', term: 'n' },
  record_review: { application_id: 's', version: 'x', check: 's', outcome: 's', note: 't' },
  record_decision: { application_id: 's', round: 'r', version: 'x', decision: 's', risks: 't', mitigants: 't', recommendation: 't', info_items: 'l', info_note: 't' },
  supply_information: { application_id: 's', items: 'l' },
  start_round: { application_id: 's' },
  close_application: { application_id: 's', reason: 's', note: 't' },
  accept_offer: { offer_id: 's' },
  decline_offer: { offer_id: 's' },
  disburse: { loan_id: 's', account_confirmed: 'b' },
  receive_payment: { loan_id: 's', instalment_no: 'i', amount: 'i' },
  advance_clock: { to: 'd' },
  set_auto_approval: { enabled: 'b' },
});
const TEXT_LIMITS = {
  record_review: { note: [20, 1000] },
  record_decision: { risks: [0, 1000], mitigants: [0, 1000], recommendation: [0, 1000], info_note: [0, 500] },
  close_application: { note: [0, 500] },
};

const refuse = (code, message) => { throw new Refusal(code, message); };
const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const shortText = x => typeof x === 'string' && x !== '' && x.length <= 100 && !hasLoneSurrogate(x);

export function normalisePayload(type, payload) {
  const fields = entry(PAYLOAD_FIELDS, type);
  if (!fields) refuse('invalid', `unknown operation type ${shown(type)}`);
  if (!isRecord(payload)) refuse('invalid', 'the operation has no payload');
  const keys = Object.keys(payload).sort(), want = Object.keys(fields).sort();
  if (keys.join() !== want.join()) refuse('invalid', `${type} needs exactly ${want.join(', ')}`);
  const out = {};
  for (const [k, kind] of Object.entries(fields)) {
    const v = payload[k];
    if (kind === 's' && !shortText(v)) refuse('invalid', `${k} must be a short text`);
    if ((kind === 'a' || kind === 'n' || kind === 'i') && (!Number.isSafeInteger(v) || v <= 0)) refuse('invalid', `${k} must be a positive whole number`);
    if (kind === 'b' && typeof v !== 'boolean') refuse('invalid', `${k} must be true or false`);
    if (kind === 'd' && !isIsoDate(v)) refuse('invalid', `${k} must be a real date (YYYY-MM-DD)`);
    if (kind === 'r' && v !== 1 && v !== 2) refuse('invalid', `${k} must be 1 or 2`);
    if (kind === 'v' && !DATA_VERSIONS.includes(v)) refuse('invalid', `${k} must be d0 or d1`);
    if (kind === 'x') {
      if (!isRecord(v) || Object.keys(v).sort().join() !== 'data_version,terms_version') refuse('invalid', `${k} must be { data_version, terms_version }`);
      if (!DATA_VERSIONS.includes(v.data_version)) refuse('invalid', `${k}.data_version must be d0 or d1`);
      if (!Number.isSafeInteger(v.terms_version) || v.terms_version < 0 || v.terms_version > MAX_CANDIDATES) refuse('invalid', `${k}.terms_version must be a version number from 0 to ${MAX_CANDIDATES}`);
      out[k] = { data_version: v.data_version, terms_version: v.terms_version };
      continue;
    }
    if (kind === 'l') {
      if (!Array.isArray(v) || v.length > 20 || !v.every(shortText)) refuse('invalid', `${k} must be a list of short texts`);
      out[k] = [...v];
      continue;
    }
    if (kind === 't') {
      if (typeof v !== 'string') refuse('invalid', `${k} must be text`);
      if (hasLoneSurrogate(v)) refuse('invalid', `${k} contains a character that cannot be stored`);
      const t = trimText(v), [min, max] = TEXT_LIMITS[type][k];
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
  return { clock: START_DATE, apps: {}, order: [], offers: {}, loans: {}, auto_approval: null };
}

const appOf = (state, id) => entry(state.apps, id) || refuse('precondition', `there is no application ${shown(id)}`);
const caseOf = (ctx, merchantId) => ctx.cases.get(merchantId) || refuse('precondition', `there is no business ${shown(merchantId)}`);
const onOrBefore = (a, b) => toDay(a) <= toDay(b);
const wholePounds = v => v % 100 === 0;
const said = s => (s === 'round2_deciding' ? 'round 2 deciding' : s.replaceAll('_', ' '));
const label = v => (Number.isSafeInteger(v) ? String(v) : shown(v));

export const currentDataVersion = app => (app.round2 ? app.round2.data_version : 'd0');

export function versionAt(app, version) {
  const list = entry(app.versions, version?.data_version);
  const v = version?.terms_version;
  if (!list || !Number.isSafeInteger(v) || v < 0 || v >= list.length) refuse('precondition', `${app.id} has no recorded version ${shown(version?.data_version)}/${label(v)}`);
  return list[v];
}

async function recordOn(ctx, app, dataVersion) {
  if (dataVersion === 'd0') return { record: caseOf(ctx, app.merchant_id), caseSha: ctx.case_sha256[app.merchant_id] };
  const d1 = app.supplied ? await d1Of(ctx, app.merchant_id, app.supplied.items) : null;
  if (!d1) refuse('precondition', `${app.id} has no data version d1`);
  return { record: d1.record, caseSha: d1.identity.case_sha256 };
}

function checkTerms(amount, term, maxAmount) {
  if (!wholePounds(amount)) refuse('precondition', 'the amount must be in whole pounds');
  if (amount < AMOUNT_RANGE[0] || amount > maxAmount) refuse('precondition', `the amount must be from ${AMOUNT_RANGE[0]}p to ${maxAmount}p`);
  if (term < TERM_RANGE[0] || term > TERM_RANGE[1]) refuse('precondition', `the term must be ${TERM_RANGE[0]} to ${TERM_RANGE[1]} months`);
}

function mustBeOneOf(state, app, statuses, doing) {
  const s = applicationStatus(state, app.id);
  if (!statuses.includes(s)) refuse('precondition', `${app.id} is ${said(s)}; ${doing} needs it to be ${statuses.map(said).join(' or ')}`);
  return s;
}

function nextInstalment(loan) {
  const paid = new Set(loan.payments.map(p => p.no));
  return loan.schedule.rows.find(r => !paid.has(r.no)) || null;
}

export function newlyOverdue(state, to) {
  const out = [];
  for (const id of Object.keys(state.loans).sort()) {
    const loan = state.loans[id];
    if (!loan.disbursed_on || loan.settled) continue;
    const paid = new Set(loan.payments.map(p => p.no));
    const rows = loan.schedule.rows.filter(r => !paid.has(r.no) && toDay(r.due_on) >= toDay(state.clock) && toDay(r.due_on) < toDay(to));
    if (rows.length) out.push({ loan, instalments: rows.map(({ no, due_on, payment }) => ({ no, due_on, payment })), after: arrearsOn(loan.schedule, loan.payments, to) });
  }
  return out;
}

export function requestSplit(app) {
  const d = decisionIn(app, 1);
  const items = d && d.decision === 'request_information' ? d.info_items.map(x => x.id) : [];
  return { supported: items.filter(isSupported), unsupported: items.filter(x => !isSupported(x)) };
}

const reviewsFor = app => app.reviews.map(r => ({ check: r.check, outcome: r.outcome, basis_sha256: r.basis_sha256 }));
const event = (type, merchantId, applicationId, body) => ({ type, merchant_id: merchantId, application_id: applicationId, body });
const DECIDING = ['deciding', 'round2_deciding'];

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
      const snapshot = await snapshotOn(c, ctx.case_sha256[p.merchant_id], 'd0', 0, p.amount, p.term);
      const events = [event('application_received', p.merchant_id, id, { application_id: id, amount: p.amount, term: p.term, purpose: p.purpose,
        received_on: clock, ...assessmentDates(c), snapshot })];
      if (state.auto_approval === null || state.auto_approval === undefined) return events;
      const check = autoCheck(snapshot.flat, p.amount, autoOn(state));
      events.push(event('auto_check_recorded', p.merchant_id, id, { application_id: id, ...check, snapshot_sha256: snapshot.sha256 }));
      if (check.outcome === 'approved') events.push(...await autoApproval(c, id, p, snapshot, clock));
      return events;
    }
    case 'assess_terms': {
      const app = appOf(state, p.application_id);
      mustBeOneOf(state, app, DECIDING, 'recording terms');
      if (!onOrBefore(clock, LAST_INTAKE_DATE)) refuse('precondition', `terms can be recorded until ${LAST_INTAKE_DATE}`);
      const dv = currentDataVersion(app);
      if (p.data_version !== dv) refuse('precondition', `terms can be recorded only on the data version of the current round, ${dv}`);
      const list = app.versions[dv];
      checkTerms(p.amount, p.term, app.versions.d0[0].amount);
      if (list.some(v => v.amount === p.amount && v.term === p.term)) refuse('precondition', `these terms are already a recorded version on ${dv}`);
      if (list.length - 1 >= MAX_CANDIDATES) refuse('precondition', `${app.id} already has ${MAX_CANDIDATES} recorded candidate versions on ${dv}`);
      const { record, caseSha } = await recordOn(ctx, app, dv);
      const snapshot = await snapshotOn(record, caseSha, dv, list.length, p.amount, p.term);
      return [event('terms_assessed', app.merchant_id, app.id, { application_id: app.id, version: { data_version: dv, terms_version: list.length },
        amount: p.amount, term: p.term, snapshot })];
    }
    case 'record_review': {
      const app = appOf(state, p.application_id);
      mustBeOneOf(state, app, DECIDING, 'a review');
      const version = versionAt(app, p.version);
      if (!REVIEW_CHECKS.includes(p.check)) refuse('invalid', 'the check must be Q3, Q4 or Q5');
      if (!['explained', 'not_explained'].includes(p.outcome)) refuse('invalid', 'the outcome must be explained or not_explained');
      const { record } = await recordOn(ctx, app, p.version.data_version);
      const r = assessVersion(record, version.amount, version.term);
      if (r.checks[p.check].result !== 'review') refuse('precondition', `${p.check} does not need a review for version ${p.version.data_version}/${p.version.terms_version}`);
      const basis = reviewBasis(r, p.check), basisSha = await sha256Hex(basis);
      if (app.reviews.some(x => x.check === p.check && x.basis_sha256 === basisSha)) refuse('precondition', `${p.check} has already been reviewed on this basis`);
      return [event('review_recorded', app.merchant_id, app.id, { application_id: app.id, version: p.version, check: p.check,
        outcome: p.outcome, note: p.note, basis, basis_sha256: basisSha })];
    }
    case 'record_decision': {
      const app = appOf(state, p.application_id);
      mustBeOneOf(state, app, DECIDING, 'a decision');
      const round = roundOf(app);
      if (p.round !== round) refuse('precondition', `${app.id} is in round ${round}, not round ${p.round}`);
      if (!DECISIONS.includes(p.decision)) refuse('invalid', 'the decision must be approve, decline or request_information');
      if (round === 2 && p.decision === 'request_information') refuse('precondition', 'information can be requested only in round 1');
      const version = versionAt(app, p.version);
      if (p.version.data_version !== currentDataVersion(app)) refuse('precondition', `a round ${round} decision must be on ${currentDataVersion(app)}, the data version of round ${round}`);
      const opinion = { risks: p.risks, mitigants: p.mitigants, recommendation: p.recommendation };
      const problems = opinionProblems(opinion);
      if (problems.length) refuse('precondition', `every decision needs a valid opinion: ${problems.join('; ')}`);
      const { record: c } = await recordOn(ctx, app, p.version.data_version);
      const r = assessVersion(c, version.amount, version.term);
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
      const notice = noticeFor({ decision: p.decision, version, request: { amount: app.versions.d0[0].amount, term: app.versions.d0[0].term }, r, c,
        issuedOn: clock, items: p.info_items, note: p.info_note });
      if (notice.template === 'N-INFO') notice.values.items = notice.values.items.map(x => ({ ...x, supported: isSupported(x.id) }));
      const events = [event('decision_recorded', app.merchant_id, app.id, { application_id: app.id, round, version: p.version,
        snapshot_sha256: version.sha256, decision: p.decision, opinion, gate: Object.fromEntries(conditions.map(x => [x.id, x.status])),
        info_items: p.info_items.map(id => ({ id, supported: isSupported(id) })), info_note: p.info_note, notice })];
      if (p.decision === 'approve') {
        const o = offerTerms({ amount: version.amount, term: version.term, issuedOn: clock });
        if (o.payment !== Number(version.flat.F7)) refuse('damaged', 'the offer repayment differs from the version that was assessed');
        events.push(event('offer_issued', app.merchant_id, app.id, { offer_id: offerIdFor(app.id), application_id: app.id, version: p.version,
          amount: version.amount, term: version.term, monthly_rate: MONTHLY_RATE_TEXT, instalment: o.payment, issued_on: clock, valid_until: o.last_valid_on }));
      }
      return events;
    }
    case 'supply_information': {
      const app = appOf(state, p.application_id);
      mustBeOneOf(state, app, ['awaiting_information'], 'sending information');
      const { supported, unsupported } = requestSplit(app);
      if (!supported.length) refuse('precondition', 'the request lists only items this demo does not support sending; the application can only be closed');
      if (new Set(p.items).size !== p.items.length) refuse('precondition', 'an item is listed twice');
      const notSendable = p.items.filter(x => !isSupported(x));
      if (notSendable.length) refuse('precondition', `this demo does not support sending ${notSendable.join(', ')}`);
      const missing = supported.filter(x => !p.items.includes(x)), extra = p.items.filter(x => !supported.includes(x));
      if (missing.length || extra.length) refuse('precondition', `the business sends every supported item of the request at once, ${supported.join(', ')}; ${[
        missing.length && `missing ${missing.join(', ')}`, extra.length && `not requested ${extra.join(', ')}`].filter(Boolean).join('; ')}`);
      if (!onOrBefore(clock, LAST_INTAKE_DATE)) refuse('precondition', `information can be sent until ${LAST_INTAKE_DATE}`);
      if (toDay(clock) < toDay(decisionIn(app, 1).date)) refuse('precondition', `information cannot be sent before the request, ${decisionIn(app, 1).date}`);
      const supplied = [...p.items].sort().map(item => {
        const s = supplyFor(ctx.supplements, app.merchant_id, item);
        if (!s) refuse('precondition', `the supplement files hold nothing ${app.merchant_id} can send for ${item}`);
        return { item, id: s.kind === 'package' ? s.package_id : s.note_id, sha256: s.sha256 };
      });
      return [event('information_supplied', app.merchant_id, app.id, { application_id: app.id, round: 1, supplied,
        not_supplied: [...unsupported].sort(), received_on: clock })];
    }
    case 'start_round': {
      const app = appOf(state, p.application_id);
      mustBeOneOf(state, app, ['information_received'], 'starting round 2');
      if (!onOrBefore(clock, LAST_INTAKE_DATE)) refuse('precondition', `round 2 can be started until ${LAST_INTAKE_DATE}`);
      const d1 = await d1Of(ctx, app.merchant_id, app.supplied.items);
      if (!d1) return [event('round_started', app.merchant_id, app.id, { application_id: app.id, round: 2, data_version: 'd0', data: null, snapshot: null, inputs_changed: false })];
      const { amount, term } = app.versions.d0[0];
      const snapshot = await snapshotOn(d1.record, d1.identity.case_sha256, 'd1', 0, amount, term);
      return [event('round_started', app.merchant_id, app.id, { application_id: app.id, round: 2, data_version: 'd1', data: structuredClone(d1.identity), snapshot, inputs_changed: true })];
    }
    case 'close_application': {
      const app = appOf(state, p.application_id);
      const s = mustBeOneOf(state, app, Object.keys(CLOSE_REASONS), 'closing');
      if (!ALL_CLOSE_REASONS.includes(p.reason)) refuse('invalid', `the reason must be one of ${ALL_CLOSE_REASONS.join(', ')}`);
      if (!CLOSE_REASONS[s].includes(p.reason)) refuse('precondition', `an application that is ${said(s)} can be closed only as ${CLOSE_REASONS[s].join(' or ')}`);
      if (p.reason === 'past_deadline' && onOrBefore(clock, LAST_INTAKE_DATE)) refuse('precondition', `past_deadline is available only after ${LAST_INTAKE_DATE}`);
      if (p.reason === 'unsupported_only' && requestSplit(app).supported.length) refuse('precondition', 'unsupported_only is available only when the request lists no item this demo supports sending');
      return [event('application_closed', app.merchant_id, app.id, { application_id: app.id, reason: p.reason, note: p.note })];
    }
    case 'accept_offer':
    case 'decline_offer': {
      const offer = entry(state.offers, p.offer_id) || refuse('precondition', `there is no offer ${shown(p.offer_id)}`);
      if (offer.accepted_on) refuse('precondition', 'the offer has already been accepted');
      if (offer.declined_on) refuse('precondition', 'the offer has already been declined');
      if (!mayAccept({ issued_on: offer.issued_on, last_valid_on: offer.valid_until }, clock)) refuse('precondition', `the offer expired after ${offer.valid_until}`);
      if (type === 'decline_offer') return [event('offer_declined', offer.merchant_id, offer.application_id, { offer_id: offer.offer_id, declined_on: clock })];
      return [event('offer_accepted', offer.merchant_id, offer.application_id, { offer_id: offer.offer_id, loan_id: loanIdFor(offer.application_id), version: offer.version,
        terms: { amount: offer.amount, term: offer.term, monthly_rate: offer.monthly_rate, instalment: offer.instalment } })];
    }
    case 'disburse': {
      const loan = entry(state.loans, p.loan_id) || refuse('precondition', `there is no contract ${shown(p.loan_id)}`);
      if (loan.disbursed_on) refuse('precondition', 'the loan has already been paid out');
      if (p.account_confirmed !== true) refuse('precondition', 'the payout account must be confirmed');
      const app = state.apps[loan.application_id], version = versionAt(app, loan.version);
      if (version.amount !== loan.terms.amount || version.term !== loan.terms.term || Number(version.flat.F7) !== loan.terms.instalment) refuse('damaged', 'the contract differs from the approved version');
      const s = repaymentSchedule({ amount: loan.terms.amount, term: loan.terms.term, paidOutOn: clock });
      if (s.payment !== loan.terms.instalment) refuse('damaged', 'the schedule does not match the contract');
      const b = caseOf(ctx, loan.merchant_id).bank;
      return [event('loan_disbursed', loan.merchant_id, loan.application_id, { loan_id: loan.loan_id, version: loan.version, principal: s.amount, disbursed_on: clock,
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
      if (toDay(clock) < toDay(next.due_on)) refuse('precondition', `instalment ${next.no} can be paid from its due date, ${next.due_on}; early payments are not in this version`);
      const payments = [...loan.payments, { no: next.no, amount: p.amount }];
      const after = loanPosition(loan.schedule, payments);
      const row = loan.schedule.rows[next.no - 1];
      const late = clock !== next.due_on ? { due_on: row.due_on, days_late: daysLate(row.due_on, clock) } : {};
      const events = [event('payment_received', loan.merchant_id, loan.application_id, { loan_id: p.loan_id, instalment_no: p.instalment_no, amount: p.amount,
        allocated_interest: row.interest, allocated_principal: row.principal, principal_after: after.remaining_principal, ...late })];
      if (after.settled) events.push(event('loan_settled', loan.merchant_id, loan.application_id, { loan_id: p.loan_id, total_principal: after.principal_received, total_interest: after.interest_received }));
      else if (arrearsOn(loan.schedule, loan.payments, clock).count > 0 && arrearsOn(loan.schedule, payments, clock).count === 0) {
        events.push(event('arrears_cleared', loan.merchant_id, loan.application_id, { loan_id: p.loan_id }));
      }
      return events;
    }
    case 'set_auto_approval': {
      if (p.enabled === state.auto_approval) refuse('precondition', `auto-approval is already ${p.enabled ? 'on' : 'off'}`);
      return [event('auto_approval_set', '', '', { enabled: p.enabled })];
    }
    case 'advance_clock': {
      if (toDay(p.to) <= toDay(clock)) refuse('precondition', `the date only moves forward from ${clock}`);
      return [event('clock_advanced', '', '', { from: clock, to: p.to }), ...newlyOverdue(state, p.to).map(x =>
        event('instalments_overdue', x.loan.merchant_id, x.loan.application_id, { loan_id: x.loan.loan_id, instalments: x.instalments,
          days_past_due: x.after.days_past_due, overdue_count: x.after.count, overdue_total: x.after.total }))];
    }
    default: return refuse('invalid', `unknown operation type ${shown(type)}`);
  }
}

export const autoOn = state => state.auto_approval === true;

async function autoApproval(c, id, p, snapshot, clock) {
  const version = { data_version: 'd0', terms_version: 0 };
  const r = assessVersion(c, p.amount, p.term);
  const conditions = await versionConditions(r, { reviews: [], opinion: null });
  const gate = Object.fromEntries(conditions.map(x => [x.id, x.id === 'A7' ? 'exempt' : x.status]));
  if (Object.entries(gate).some(([k, v]) => k !== 'A7' && v !== 'met')) refuse('damaged', 'an auto-approval whose A1–A6 are not all met');
  const notice = noticeFor({ decision: 'approve', version: snapshot, request: { amount: p.amount, term: p.term }, r, c, issuedOn: clock });
  const o = offerTerms({ amount: p.amount, term: p.term, issuedOn: clock });
  if (o.payment !== Number(snapshot.flat.F7)) refuse('damaged', 'the offer repayment differs from the version that was assessed');
  return [
    event('decision_recorded', p.merchant_id, id, { application_id: id, round: 1, version, snapshot_sha256: snapshot.sha256, decision: 'approve',
      opinion: { risks: '', mitigants: '', recommendation: '' }, gate, info_items: [], info_note: '', notice }),
    event('offer_issued', p.merchant_id, id, { offer_id: offerIdFor(id), application_id: id, version, amount: p.amount, term: p.term,
      monthly_rate: MONTHLY_RATE_TEXT, instalment: o.payment, issued_on: clock, valid_until: o.last_valid_on }),
  ];
}

export function apply(state, ev) {
  const s = structuredClone(state), b = structuredClone(ev.body), m = ev.merchant_id;
  switch (ev.type) {
    case 'application_received': {
      const no = Number(b.application_id.split('-').at(-1));
      s.apps[b.application_id] = { id: b.application_id, merchant_id: m, no, purpose: b.purpose, received_on: b.received_on,
        versions: { d0: [b.snapshot] }, reviews: [], decisions: [], supplied: null, round2: null, closed: null, offer_id: null, auto: null };
      s.order.push(b.application_id);
      break;
    }
    case 'auto_check_recorded': s.apps[b.application_id].auto = { rule_set: b.rule_set, enabled: b.enabled, parameters: b.parameters,
      conditions: b.conditions, outcome: b.outcome, snapshot_sha256: b.snapshot_sha256, seq: ev.seq }; break;
    case 'auto_approval_set': s.auto_approval = b.enabled; break;
    case 'terms_assessed': s.apps[b.application_id].versions[b.version.data_version].push(b.snapshot); break;
    case 'review_recorded': s.apps[b.application_id].reviews.push({ version: b.version, check: b.check, outcome: b.outcome,
      note: b.note, basis_sha256: b.basis_sha256, seq: ev.seq }); break;
    case 'decision_recorded': s.apps[b.application_id].decisions.push({ round: b.round, version: b.version, decision: b.decision,
      info_items: b.info_items, date: ev.date, seq: ev.seq }); break;
    case 'information_supplied': s.apps[b.application_id].supplied = { items: b.supplied.map(x => x.item), supplied: b.supplied,
      not_supplied: b.not_supplied, received_on: b.received_on, seq: ev.seq }; break;
    case 'round_started': {
      const app = s.apps[b.application_id];
      app.round2 = { data_version: b.data_version, inputs_changed: b.inputs_changed, data: b.data, seq: ev.seq };
      if (b.snapshot) app.versions[b.data_version] = [b.snapshot];
      break;
    }
    case 'offer_issued':
      s.offers[b.offer_id] = { offer_id: b.offer_id, application_id: b.application_id, merchant_id: m, version: b.version, amount: b.amount,
        term: b.term, monthly_rate: b.monthly_rate, instalment: b.instalment, issued_on: b.issued_on, valid_until: b.valid_until,
        accepted_on: null, declined_on: null, loan_id: null };
      s.apps[b.application_id].offer_id = b.offer_id;
      break;
    case 'offer_accepted': {
      const offer = s.offers[b.offer_id];
      offer.accepted_on = ev.date; offer.loan_id = b.loan_id;
      s.loans[b.loan_id] = { loan_id: b.loan_id, offer_id: b.offer_id, application_id: offer.application_id, merchant_id: m, version: b.version,
        terms: b.terms, disbursed_on: null, schedule: null, payments: [], settled: false, account_ref: null };
      break;
    }
    case 'offer_declined': s.offers[b.offer_id].declined_on = b.declined_on; break;
    case 'application_closed': s.apps[b.application_id].closed = { reason: b.reason, note: b.note, seq: ev.seq }; break;
    case 'loan_disbursed': {
      const loan = s.loans[b.loan_id];
      loan.disbursed_on = b.disbursed_on;
      loan.schedule = repaymentSchedule({ amount: loan.terms.amount, term: loan.terms.term, paidOutOn: b.disbursed_on });
      loan.account_ref = b.account_ref;
      break;
    }
    case 'payment_received': s.loans[b.loan_id].payments.push({ no: b.instalment_no, amount: b.amount }); break;
    case 'loan_settled': s.loans[b.loan_id].settled = true; break;
    case 'instalments_overdue': case 'arrears_cleared': break;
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

export { SUPPORT };
