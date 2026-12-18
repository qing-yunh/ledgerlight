
import { canonicalJson, sha256Hex } from '../workspace/canonical.mjs';
import { PAYLOAD_FIELDS, Refusal, SCHEMA_VERSION, START_DATE, apply, balanceProblems, entry, initialState, normalisePayload, plan, shown, stateProblems } from './model.mjs';
import { lenderIdentity, plainDataProblem, sourceOf } from './records.mjs';

export const META_FIELDS = Object.freeze(['assessment', 'created_on', 'kind', 'last_seq', 'lending_rules', 'schema_version', 'slot', 'state', 'workspace_id']);
export const COMMAND_FIELDS = Object.freeze(['command_id', 'date', 'first_seq', 'last_seq', 'payload', 'payload_sha256', 'source', 'type', 'workspace_id']);
export const EVENT_FIELDS = Object.freeze(['application_id', 'body', 'command_id', 'date', 'merchant_id', 'part', 'seq', 'type']);
export const BODY_FIELDS = Object.freeze({
  application_received: ['amount', 'application_id', 'base_date', 'data_to', 'purpose', 'received_on', 'snapshot', 'term'],
  terms_assessed: ['amount', 'application_id', 'snapshot', 'term', 'terms_version'],
  review_recorded: ['application_id', 'basis', 'basis_sha256', 'check', 'note', 'outcome', 'terms_version'],
  decision_recorded: ['application_id', 'decision', 'gate', 'info_items', 'info_note', 'notice', 'opinion', 'snapshot_sha256', 'terms_version'],
  offer_issued: ['amount', 'application_id', 'instalment', 'issued_on', 'monthly_rate', 'offer_id', 'term', 'terms_version', 'valid_until'],
  offer_accepted: ['loan_id', 'offer_id', 'terms', 'terms_version'],
  offer_declined: ['declined_on', 'offer_id'],
  application_closed: ['application_id', 'reason'],
  loan_disbursed: ['account_confirmed', 'account_ref', 'disbursed_on', 'loan_id', 'principal', 'schedule', 'terms_version'],
  payment_received: ['allocated_interest', 'allocated_principal', 'amount', 'instalment_no', 'loan_id', 'principal_after'],
  loan_settled: ['loan_id', 'total_interest', 'total_principal'],
  clock_advanced: ['from', 'to'],
});
const GROUPS = Object.freeze({
  receive_application: [['application_received']],
  assess_terms: [['terms_assessed']],
  record_review: [['review_recorded']],
  record_decision: [['decision_recorded'], ['decision_recorded', 'offer_issued']],
  close_application: [['application_closed']],
  accept_offer: [['offer_accepted']],
  decline_offer: [['offer_declined']],
  disburse: [['loan_disbursed']],
  receive_payment: [['payment_received'], ['payment_received', 'loan_settled']],
  advance_clock: [['clock_advanced']],
});
export const KINDS = Object.freeze(['workbench', 'practice']);
export const STATES = Object.freeze(['active', 'deleting']);
export const SLOTS = Object.freeze({ workbench: Object.freeze([1, 2, 3]), practice: Object.freeze([0]) });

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
  const rules = isObject(meta.lending_rules) ? canonicalOrNull(meta.lending_rules) : null;
  if (rules === null) return bad('the rules identity is not readable');
  if (assessment !== canonicalJson(ctx.assessment_id)) return { status: 'version', differs: 'assessment' };
  if (rules !== canonicalJson(ctx.lending_rules)) return { status: 'version', differs: 'lending_rules' };
  return null;
}

class Damage extends Error {
  constructor(where, problem) { super(`${where}: ${problem}`); this.where = where; this.problem = problem; }
}
const damage = (where, problem) => { throw new Damage(where, problem); };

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
    if (!sameKeys(e.body, BODY_FIELDS[e.type])) damage(`event ${e.seq}`, `${e.type} has unexpected or missing fields`);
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
    if (!GROUPS[c.type].some(g => g.join() === group.map(e => e.type).join())) damage(`operation ${c.command_id}`, `incomplete or wrong events: ${group.map(e => e.type).join(', ')}`);
    expectNext = c.last_seq + 1;
  }
  if (expectNext !== meta.last_seq + 1) damage('workspace record', 'events and operations do not cover the same numbers');
  return { ordered, bySeq };
}

export async function replay(ctx, meta, commands, events) {
  try {
    const { ordered, bySeq } = checkStructure(meta, commands, events);
    let state = initialState();
    for (const c of ordered) {
      let sha;
      try { sha = await sha256Hex(lenderIdentity(c)); } catch { damage(`operation ${c.command_id}`, 'its content cannot be read'); }
      if (sha !== c.payload_sha256) damage(`operation ${c.command_id}`, 'its identity hash does not match its content');
      if (c.date !== state.clock) damage(`operation ${c.command_id}`, `dated ${c.date} but the workspace date was ${state.clock}`);
      let planned;
      try { planned = await plan(ctx, state, c.type, c.payload); } catch (e) {
        if (e instanceof Refusal) damage(`operation ${c.command_id}`, `would not be allowed: ${e.message}`);
        throw e;
      }
      if (!same(normalisePayload(c.type, c.payload), c.payload)) damage(`operation ${c.command_id}`, 'its payload is not in the form it was prepared in');
      const stored = bySeq.filter(e => e.command_id === c.command_id);
      if (planned.length !== stored.length) damage(`operation ${c.command_id}`, 'has a different number of events than it produces');
      planned.forEach((p, i) => {
        const e = stored[i];
        if (p.type !== e.type || p.merchant_id !== e.merchant_id || p.application_id !== e.application_id || !same(p.body, e.body)) damage(`event ${e.seq}`, 'differs from what its operation produces');
        state = apply(state, e);
        const problems = balanceProblems(state);
        if (problems.length) damage(`event ${e.seq}`, problems[0]);
      });
      const problems = stateProblems(state);
      if (problems.length) damage(`operation ${c.command_id}`, problems[0]);
    }
    return { ok: true, state };
  } catch (e) {
    if (e instanceof Damage) return { ok: false, where: e.where, problem: e.problem };
    return { ok: false, where: 'workspace', problem: `cannot be read: ${e.message}` };
  }
}
