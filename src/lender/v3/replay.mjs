
import { canonicalJson, sha256Hex } from '../../workspace/canonical.mjs';
import { toDay } from '../../engine/dates.mjs';
import { CLOSE_REASONS, LAST_INTAKE_DATE, PAYLOAD_FIELDS, Refusal, SCHEMA_VERSION, START_DATE, apply, balanceProblems, entry, initialState,
  normalisePayload, plan, shown, stateProblems } from './model.mjs';
import { lenderIdentity, plainDataProblem, sourceOf } from './records.mjs';
import { d1Of, snapshotOn } from './data-versions.mjs';
import { isSupported, supplyFor } from './supplements.mjs';

export const META_FIELDS = Object.freeze(['assessment', 'created_on', 'kind', 'last_seq', 'lending_rules', 'schema_version', 'slot', 'state', 'supplements', 'workspace_id']);
export const COMMAND_FIELDS = Object.freeze(['command_id', 'date', 'first_seq', 'last_seq', 'payload', 'payload_sha256', 'source', 'type', 'workspace_id']);
export const EVENT_FIELDS = Object.freeze(['application_id', 'body', 'command_id', 'date', 'merchant_id', 'part', 'seq', 'type']);
export const BODY_FIELDS = Object.freeze({
  application_received: ['amount', 'application_id', 'base_date', 'data_to', 'purpose', 'received_on', 'snapshot', 'term'],
  terms_assessed: ['amount', 'application_id', 'snapshot', 'term', 'version'],
  review_recorded: ['application_id', 'basis', 'basis_sha256', 'check', 'note', 'outcome', 'version'],
  decision_recorded: ['application_id', 'decision', 'gate', 'info_items', 'info_note', 'notice', 'opinion', 'round', 'snapshot_sha256', 'version'],
  information_supplied: ['application_id', 'not_supplied', 'received_on', 'round', 'supplied'],
  round_started: ['application_id', 'data', 'data_version', 'inputs_changed', 'round', 'snapshot'],
  offer_issued: ['amount', 'application_id', 'instalment', 'issued_on', 'monthly_rate', 'offer_id', 'term', 'valid_until', 'version'],
  offer_accepted: ['loan_id', 'offer_id', 'terms', 'version'],
  offer_declined: ['declined_on', 'offer_id'],
  application_closed: ['application_id', 'note', 'reason'],
  loan_disbursed: ['account_confirmed', 'account_ref', 'disbursed_on', 'loan_id', 'principal', 'schedule', 'version'],
  payment_received: ['allocated_interest', 'allocated_principal', 'amount', 'instalment_no', 'loan_id', 'principal_after'],
  loan_settled: ['loan_id', 'total_interest', 'total_principal'],
  clock_advanced: ['from', 'to'],
  auto_check_recorded: ['application_id', 'conditions', 'enabled', 'outcome', 'parameters', 'rule_set', 'snapshot_sha256'],
  auto_approval_set: ['enabled'],
  instalments_overdue: ['days_past_due', 'instalments', 'loan_id', 'overdue_count', 'overdue_total'],
  arrears_cleared: ['loan_id'],
});
export const BODY_ALTERNATIVES = Object.freeze({
  payment_received: ['allocated_interest', 'allocated_principal', 'amount', 'days_late', 'due_on', 'instalment_no', 'loan_id', 'principal_after'],
});
const GROUPS = Object.freeze({
  receive_application: [['application_received'], ['application_received', 'auto_check_recorded'],
    ['application_received', 'auto_check_recorded', 'decision_recorded', 'offer_issued']],
  assess_terms: [['terms_assessed']],
  record_review: [['review_recorded']],
  record_decision: [['decision_recorded'], ['decision_recorded', 'offer_issued']],
  supply_information: [['information_supplied']],
  start_round: [['round_started']],
  close_application: [['application_closed']],
  accept_offer: [['offer_accepted']],
  decline_offer: [['offer_declined']],
  disburse: [['loan_disbursed']],
  receive_payment: [['payment_received'], ['payment_received', 'loan_settled'], ['payment_received', 'arrears_cleared']],
  advance_clock: [['clock_advanced']],
  set_auto_approval: [['auto_approval_set']],
});
export const KINDS = Object.freeze(['workbench', 'practice']);
export const STATES = Object.freeze(['active', 'deleting']);
export const SLOTS = Object.freeze({ workbench: Object.freeze([1, 2, 3]), practice: Object.freeze([1]) });
export const RULE_REASONS = Object.freeze(['round-order', 'supplied-items', 'data-version', 'version-binding', 'quota', 'close-reason', 'dates']);

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const sameKeys = (v, keys) => isObject(v) && Object.keys(v).sort().join() === [...keys].sort().join();
const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const label = v => (Number.isSafeInteger(v) ? String(v) : shown(v));
const canonicalOrNull = v => { try { return canonicalJson(v); } catch { return null; } };

export function metaStatus(ctx, meta) {
  const bad = problem => ({ status: 'damaged', where: 'workspace record', problem });
  if (!isObject(meta)) return bad('is not a record');
  const plain = plainDataProblem(meta, 'meta');
  if (plain) return bad(plain);
  if (meta.schema_version !== SCHEMA_VERSION) return { status: 'version', differs: 'schema' };
  if (!sameKeys(meta, META_FIELDS)) return bad('unexpected or missing fields');
  if (typeof meta.workspace_id !== 'string' || meta.workspace_id === '') return bad('the workspace id is not a text');
  if (!KINDS.includes(meta.kind)) return bad('the workspace kind is not known');
  if (!SLOTS[meta.kind].includes(meta.slot)) return bad(`a ${meta.kind} workspace cannot use slot ${label(meta.slot)}`);
  if (!STATES.includes(meta.state)) return bad('the workspace state is not known');
  if (meta.created_on !== START_DATE) return bad(`the creation date is ${shown(meta.created_on)}, not ${START_DATE}`);
  if (!Number.isSafeInteger(meta.last_seq) || meta.last_seq < 0) return bad('the last event number is not a whole number');
  const assessment = isObject(meta.assessment) ? canonicalOrNull(meta.assessment) : null;
  if (assessment === null) return bad('the assessment identity is not readable');
  const rules = Array.isArray(meta.lending_rules) ? canonicalOrNull(meta.lending_rules) : null;
  if (rules === null) return bad('the rules identity is not readable');
  if (!sameKeys(meta.supplements, ['manifest_sha256']) || typeof meta.supplements.manifest_sha256 !== 'string') return bad('the supplement files identity is not readable');
  if (assessment !== canonicalJson(ctx.assessment_id)) return { status: 'version', differs: 'assessment' };
  if (rules !== canonicalJson(ctx.lending_rules)) return { status: 'version', differs: 'lending_rules' };
  if (meta.supplements.manifest_sha256 !== ctx.supplements.manifest_sha256) return { status: 'version', differs: 'supplements' };
  return null;
}

class Damage extends Error {
  constructor(where, problem, reason) { super(`${where}: ${problem}`); this.where = where; this.problem = problem; this.reason = reason; }
}
const damage = (where, problem, reason = 'structure') => { throw new Damage(where, problem, reason); };

function checkStructure(meta, commands, events) {
  if (!Array.isArray(commands) || !Array.isArray(events)) damage('workspace', 'the stored operations or events are not lists');
  commands.forEach((c, i) => { const p = plainDataProblem(c, `operation ${i + 1}`); if (p) damage(`operation ${isObject(c) ? shown(c.command_id) : i + 1}`, p); });
  events.forEach((e, i) => { const p = plainDataProblem(e, `event ${i + 1}`); if (p) damage(`event ${isObject(e) ? label(e.seq) : i + 1}`, p); });
  for (const e of events) {
    if (!sameKeys(e, EVENT_FIELDS)) damage(`event ${isObject(e) ? label(e.seq) : '?'}`, 'unexpected or missing fields');
    if (!Number.isSafeInteger(e.seq) || e.seq < 1) damage(`event ${label(e.seq)}`, 'its number is not a positive whole number');
  }
  const bySeq = [...events].sort((a, b) => a.seq - b.seq);
  bySeq.forEach((e, i) => {
    if (e.seq !== i + 1) damage(`event ${i + 1}`, e.seq === i ? `number ${e.seq} appears twice` : `missing; the next event is number ${e.seq}`);
    if (!entry(BODY_FIELDS, e.type)) damage(`event ${e.seq}`, `unknown event type ${shown(e.type)}`);
    if (!sameKeys(e.body, BODY_FIELDS[e.type]) && !(entry(BODY_ALTERNATIVES, e.type) && sameKeys(e.body, BODY_ALTERNATIVES[e.type]))) damage(`event ${e.seq}`, `${e.type} has unexpected or missing fields`);
    if (typeof e.merchant_id !== 'string' || typeof e.application_id !== 'string' || typeof e.date !== 'string' || typeof e.command_id !== 'string' || !Number.isSafeInteger(e.part)) damage(`event ${e.seq}`, 'a field has the wrong type');
  });
  if (bySeq.length !== meta.last_seq) damage('workspace record', `the last event number is ${meta.last_seq} but there are ${bySeq.length} events`);
  const byId = new Map();
  for (const c of commands) {
    if (!sameKeys(c, COMMAND_FIELDS)) damage(`operation ${isObject(c) ? shown(c.command_id) : '?'}`, 'unexpected or missing fields');
    if (typeof c.command_id !== 'string' || c.command_id === '') damage(`operation ${shown(c.command_id)}`, 'the operation id is not a text');
    if (byId.has(c.command_id)) damage(`operation ${c.command_id}`, 'appears twice');
    if (!entry(PAYLOAD_FIELDS, c.type)) damage(`operation ${c.command_id}`, `unknown operation type ${shown(c.type)}`);
    if (!sameKeys(c.payload, Object.keys(PAYLOAD_FIELDS[c.type]))) damage(`operation ${c.command_id}`, 'the payload has unexpected or missing fields');
    if (c.source !== sourceOf(c.type)) damage(`operation ${c.command_id}`, `its source ${shown(c.source)} is not the source of ${c.type}`);
    if (c.workspace_id !== meta.workspace_id) damage(`operation ${c.command_id}`, 'belongs to another workspace');
    if (!Number.isSafeInteger(c.first_seq) || !Number.isSafeInteger(c.last_seq) || typeof c.date !== 'string' || typeof c.payload_sha256 !== 'string') damage(`operation ${c.command_id}`, 'a field has the wrong type');
    byId.set(c.command_id, c);
  }
  for (const e of bySeq) if (!byId.has(e.command_id)) damage(`event ${e.seq}`, 'belongs to no recorded operation');
  const ordered = [...commands].sort((a, b) => a.first_seq - b.first_seq);
  let expectNext = 1;
  for (const c of ordered) {
    const group = bySeq.filter(e => e.command_id === c.command_id);
    if (!group.length) damage(`operation ${c.command_id}`, 'has no events');
    if (c.first_seq !== expectNext || c.first_seq !== group[0].seq || c.last_seq !== group.at(-1).seq) damage(`operation ${c.command_id}`, 'its event numbers do not match its events');
    group.forEach((e, i) => {
      if (e.part !== i + 1) damage(`event ${e.seq}`, `part ${e.part} where ${i + 1} was expected`);
      if (e.seq !== c.first_seq + i) damage(`event ${e.seq}`, 'events of one operation are not consecutive');
      if (e.date !== c.date) damage(`event ${e.seq}`, 'its date differs from its operation');
    });
    const types = group.map(e => e.type);
    const overdueTail = c.type === 'advance_clock' && types[0] === 'clock_advanced' && types.slice(1).every(t => t === 'instalments_overdue');
    if (!overdueTail && !GROUPS[c.type].some(g => g.join() === types.join())) damage(`operation ${c.command_id}`, `incomplete or wrong events: ${group.map(e => e.type).join(', ')}`);
    expectNext = c.last_seq + 1;
  }
  if (expectNext !== meta.last_seq + 1) damage('workspace record', 'events and operations do not cover the same numbers');
  return { ordered, bySeq };
}

const afterLastDay = date => toDay(date) > toDay(LAST_INTAKE_DATE);
const sortedText = list => JSON.stringify([...list].sort());

async function checkRules(ctx, bySeq) {
  const apps = new Map(), offers = new Map(), loans = new Map();
  for (const e of bySeq) {
    const where = `event ${e.seq}`, b = e.body, fail = (reason, problem) => damage(where, problem, reason);
    if (['clock_advanced', 'payment_received', 'loan_settled', 'offer_declined', 'auto_approval_set', 'instalments_overdue', 'arrears_cleared'].includes(e.type)) continue;
    if (e.type === 'offer_accepted') {
      const version = offers.get(b.offer_id);
      if (!version || !same(b.version, version)) fail('version-binding', 'the contract is not bound to the version of its offer');
      loans.set(b.loan_id, b.version);
      continue;
    }
    if (e.type === 'loan_disbursed') {
      const version = loans.get(b.loan_id);
      if (!version || !same(b.version, version)) fail('version-binding', 'the payout is not bound to the version of its contract');
      continue;
    }
    if (e.type === 'application_received') {
      if (b.snapshot?.data_version !== 'd0' || b.snapshot?.terms_version !== 0) fail('version-binding', 'a new application is not on d0/0');
      apps.set(b.application_id, { request: { amount: b.amount, term: b.term }, versions: { d0: [b.snapshot.sha256] }, decisions: [],
        supplied: null, started: null, closed: false, approved: null });
      continue;
    }
    const a = apps.get(b.application_id);
    if (!a) fail('version-binding', `${shown(b.application_id)} is not an application received before`);
    const round = a.started ? 2 : 1, inRound = a.decisions.find(d => d.round === round);
    const r1 = a.decisions.find(d => d.round === 1), request = r1 && r1.decision === 'request_information' ? r1.info_items.map(x => x.id) : [];
    const currentDv = a.started ? a.started.data_version : 'd0';
    const exists = v => isObject(v) && Object.hasOwn(a.versions, v.data_version) && Number.isSafeInteger(v.terms_version) && v.terms_version >= 0 && v.terms_version < a.versions[v.data_version].length;
    switch (e.type) {
      case 'terms_assessed': {
        if (afterLastDay(e.date)) fail('dates', `terms recorded on ${e.date}, after ${LAST_INTAKE_DATE}`);
        const tv = b.version?.terms_version;
        if (!Number.isSafeInteger(tv) || tv < 1 || tv > 3) fail('quota', `candidate number ${label(tv)}: each data version has at most three candidates, 1 to 3, and /0 is not one of them`);
        const dv = b.version.data_version;
        if (dv !== currentDv || !Object.hasOwn(a.versions, dv)) fail('version-binding', `terms recorded on ${shown(dv)}, not on ${currentDv}, the data version of the current round`);
        if (tv !== a.versions[dv].length || b.snapshot?.data_version !== dv || b.snapshot?.terms_version !== tv) fail('version-binding', `the candidate ${dv}/${tv} is not the next version of ${dv} or its snapshot names another`);
        a.versions[dv].push(b.snapshot.sha256);
        break;
      }
      case 'auto_check_recorded':
        if (a.checked || a.decisions.length || a.versions.d0.length !== 1) fail('round-order', 'an auto-approval check after the application was worked on, or a second time');
        if (b.snapshot_sha256 !== a.versions.d0[0]) fail('version-binding', 'the auto-approval check is not on the request as made');
        a.checked = true;
        break;
      case 'review_recorded':
        if (!exists(b.version)) fail('version-binding', 'the review is on a version that does not exist');
        break;
      case 'decision_recorded': {
        if (a.closed) fail('round-order', 'a decision after the application was closed');
        if (b.round !== round) fail('round-order', `a round ${label(b.round)} decision while the application is in round ${round}`);
        if (inRound) fail('round-order', `a second decision in round ${round}`);
        if (round === 2 && b.decision === 'request_information') fail('round-order', 'information requested in round 2');
        if (!exists(b.version) || a.versions[b.version.data_version][b.version.terms_version] !== b.snapshot_sha256) fail('version-binding', 'the decision is on a version that does not exist or has another snapshot');
        if (b.version.data_version !== currentDv) fail('version-binding', `a round ${round} decision on ${b.version.data_version}, not on ${currentDv}`);
        if (b.decision === 'approve' && afterLastDay(e.date)) fail('dates', `approved on ${e.date}, after ${LAST_INTAKE_DATE}`);
        a.decisions.push({ round, decision: b.decision, info_items: Array.isArray(b.info_items) ? b.info_items : [], date: e.date });
        a.approved = b.decision === 'approve' ? b.version : null;
        break;
      }
      case 'offer_issued':
        if (!a.approved || !same(b.version, a.approved)) fail('version-binding', 'the offer is not bound to the approved version');
        offers.set(b.offer_id, b.version);
        break;
      case 'information_supplied': {
        if (a.closed || !r1 || r1.decision !== 'request_information' || a.supplied || a.started) fail('round-order', 'information received without an open first-round request, or a second time');
        const supported = request.filter(isSupported), unsupported = request.filter(x => !isSupported(x));
        if (b.round !== 1 || !Array.isArray(b.supplied) || !Array.isArray(b.not_supplied)) fail('supplied-items', 'the received information is not for round 1 or cannot be read');
        const items = b.supplied.map(x => x?.item);
        if (JSON.stringify(items) !== sortedText(supported) || new Set(items).size !== items.length) fail('supplied-items', `the items received are ${items.join(', ')}, not the supported items of the request, ${supported.join(', ')}`);
        for (const x of b.supplied) {
          const s = supplyFor(ctx.supplements, e.merchant_id, x.item);
          if (!s || !sameKeys(x, ['id', 'item', 'sha256']) || x.id !== (s.kind === 'package' ? s.package_id : s.note_id) || x.sha256 !== s.sha256) fail('supplied-items', `${shown(x.item)}: its id or hash is not the one in the manifest`);
        }
        if (JSON.stringify(b.not_supplied) !== sortedText(unsupported)) fail('supplied-items', 'the items not sent are not the unsupported items of the request');
        if (b.received_on !== e.date || afterLastDay(e.date)) fail('dates', `information received on ${shown(b.received_on)} (event date ${e.date}); it can be received until ${LAST_INTAKE_DATE}`);
        if (toDay(e.date) < toDay(r1.date)) fail('dates', `information received on ${e.date}, before the request on ${r1.date}`);
        a.supplied = { items };
        break;
      }
      case 'round_started': {
        if (a.closed || !a.supplied || a.started || b.round !== 2) fail('round-order', 'round 2 started without information received, or a second time');
        if (afterLastDay(e.date)) fail('dates', `round 2 started on ${e.date}, after ${LAST_INTAKE_DATE}`);
        const d1 = await d1Of(ctx, e.merchant_id, a.supplied.items);
        const want = d1
          ? { data_version: 'd1', data: d1.identity, snapshot: await snapshotOn(d1.record, d1.identity.case_sha256, 'd1', 0, a.request.amount, a.request.term), inputs_changed: true }
          : { data_version: 'd0', data: null, snapshot: null, inputs_changed: false };
        for (const k of Object.keys(want)) if (!same(b[k], want[k])) fail('data-version', `${k} is not what the information received gives`);
        a.started = { data_version: b.data_version };
        if (d1) a.versions.d1 = [b.snapshot.sha256];
        break;
      }
      case 'application_closed': {
        const status = a.closed ? null : a.started ? (inRound ? null : 'round2_deciding') : a.supplied ? 'information_received'
          : r1 && r1.decision === 'request_information' ? 'awaiting_information' : null;
        if (!status) fail('close-reason', 'closed in a status that cannot be closed');
        if (!CLOSE_REASONS[status].includes(b.reason)) fail('close-reason', `closed as ${shown(b.reason)} while ${status.replaceAll('_', ' ')}`);
        if (b.reason === 'past_deadline' && !afterLastDay(e.date)) fail('close-reason', `closed as past_deadline on ${e.date}, not after ${LAST_INTAKE_DATE}`);
        if (b.reason === 'unsupported_only' && request.some(isSupported)) fail('close-reason', 'closed as unsupported_only though the request has a supported item');
        a.closed = true;
        break;
      }
      default: fail('structure', `unknown event type ${shown(e.type)}`);
    }
  }
}

export async function replay(ctx, meta, commands, events) {
  try {
    const { ordered, bySeq } = checkStructure(meta, commands, events);
    try { await checkRules(ctx, bySeq); } catch (e) {
      if (e instanceof Damage) throw e;
      damage('workspace', `the stored events cannot be read: ${e.message}`, 'unreadable');
    }
    let state = initialState();
    for (const c of ordered) {
      let sha;
      try { sha = await sha256Hex(lenderIdentity(c)); } catch { damage(`operation ${c.command_id}`, 'its content cannot be read', 'identity'); }
      if (sha !== c.payload_sha256) damage(`operation ${c.command_id}`, 'its identity hash does not match its content', 'identity');
      if (c.date !== state.clock) damage(`operation ${c.command_id}`, `dated ${c.date} but the workspace date was ${state.clock}`, 'date');
      let planned;
      try { planned = await plan(ctx, state, c.type, c.payload); } catch (e) {
        if (e instanceof Refusal) damage(`operation ${c.command_id}`, `would not be allowed: ${e.message}`, 'not-allowed');
        throw e;
      }
      if (!same(normalisePayload(c.type, c.payload), c.payload)) damage(`operation ${c.command_id}`, 'its payload is not in the form it was prepared in', 'form');
      const stored = bySeq.filter(e => e.command_id === c.command_id);
      if (planned.length !== stored.length) damage(`operation ${c.command_id}`, 'has a different number of events than it produces', 'differs');
      planned.forEach((p, i) => {
        const e = stored[i];
        if (p.type !== e.type || p.merchant_id !== e.merchant_id || p.application_id !== e.application_id || !same(p.body, e.body)) damage(`event ${e.seq}`, 'differs from what its operation produces', 'differs');
        state = apply(state, e);
        const problems = balanceProblems(state);
        if (problems.length) damage(`event ${e.seq}`, problems[0], 'balance');
      });
      const problems = stateProblems(state);
      if (problems.length) damage(`operation ${c.command_id}`, problems[0], 'state');
    }
    return { ok: true, state };
  } catch (e) {
    if (e instanceof Damage) return { ok: false, where: e.where, problem: e.problem, reason: e.reason };
    return { ok: false, where: 'workspace', problem: `cannot be read: ${e.message}`, reason: 'unreadable' };
  }
}
