
import { canonicalJson, sha256Hex } from '../../workspace/canonical.mjs';
import { Refusal, SCHEMA_VERSION, START_DATE, normalisePayload, plan } from './model.mjs';
import { SLOTS, metaStatus, replay } from './replay.mjs';
import { lenderIdentity, plainDataProblem, sourceOf } from './records.mjs';

const META_KEY = 'meta';
const COMMAND_KEYS = ['command_id', 'expected_seq', 'payload', 'payload_sha256', 'source', 'type', 'workspace_id'];
const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);

export function newMeta(ctx, workspaceId, { kind = 'workbench', slot = 1 } = {}) {
  if (typeof workspaceId !== 'string' || workspaceId === '') throw new RangeError('a workspace needs an id');
  if (!Object.hasOwn(SLOTS, kind) || !SLOTS[kind].includes(slot)) throw new RangeError(`a ${String(kind)} workspace cannot use slot ${String(slot)}`);
  return { schema_version: SCHEMA_VERSION, workspace_id: workspaceId, kind, slot, state: 'active', created_on: START_DATE,
    assessment: structuredClone(ctx.assessment_id), lending_rules: structuredClone(ctx.lending_rules),
    supplements: { manifest_sha256: ctx.supplements.manifest_sha256 }, last_seq: 0 };
}

function checkHeader(id, workspace, expected) {
  if (typeof id !== 'string' || id === '' || id.length > 100) throw new Refusal('invalid', 'the operation has no usable id');
  if (typeof workspace !== 'string' || workspace === '') throw new Refusal('invalid', 'the operation names no workspace');
  if (!Number.isSafeInteger(expected) || expected < 0) throw new Refusal('invalid', 'the operation has no expected event number');
}

const refusal = e => ({ ok: false, status: 'refused', code: e.code, message: e.message });

export async function prepare({ command_id: id, workspace_id: workspace, expected_seq: expected, type, payload }) {
  try {
    checkHeader(id, workspace, expected);
    const plain = plainDataProblem(payload, 'payload');
    if (plain) throw new Refusal('invalid', `the operation is not plain data: ${plain}`);
    const clean = normalisePayload(type, payload);
    const command = { command_id: id, workspace_id: workspace, expected_seq: expected, type, source: sourceOf(type), payload: clean };
    return { ok: true, command: { ...command, payload_sha256: await sha256Hex(lenderIdentity(command)) } };
  } catch (e) {
    if (e instanceof Refusal) return refusal(e);
    throw e;
  }
}

export async function checkCommand(command) {
  try {
    if (!isRecord(command)) throw new Refusal('invalid', 'the operation is not a record');
    const copy = structuredClone(command);
    const plain = plainDataProblem(copy, 'operation');
    if (plain) throw new Refusal('invalid', `the operation is not plain data: ${plain}`);
    if (Object.keys(copy).sort().join() !== COMMAND_KEYS.join()) throw new Refusal('invalid', 'the operation has unexpected or missing fields');
    const { command_id: id, workspace_id: workspace, expected_seq: expected, type, source, payload, payload_sha256: declared } = copy;
    checkHeader(id, workspace, expected);
    if (!isRecord(payload)) throw new Refusal('invalid', 'the operation has no payload');
    const clean = normalisePayload(type, payload);
    if (source !== sourceOf(type)) throw new Refusal('invalid', `the source of ${type} is ${sourceOf(type)}, not ${JSON.stringify(source)}`);
    if (canonicalJson(clean) !== canonicalJson(payload)) throw new Refusal('invalid', 'the operation is not in the form it was prepared in');
    const fixed = { command_id: id, workspace_id: workspace, expected_seq: expected, type, source, payload: clean };
    const sha = await sha256Hex(lenderIdentity(fixed));
    if (sha !== declared) throw new Refusal('invalid', 'the operation was changed after it was prepared: its identity hash does not match its content');
    return { ok: true, command: { ...fixed, payload_sha256: sha } };
  } catch (e) {
    if (e instanceof Refusal) return refusal(e);
    if (e instanceof TypeError || e?.name === 'DataCloneError') return refusal(new Refusal('invalid', 'the operation cannot be read'));
    throw e;
  }
}

const done = result => ({ abort: true, result });
const refused = (code, message) => ({ status: 'refused', code, message });
const readAll = store => store.transaction('readonly', async tx => ({ meta: await tx.get('meta', META_KEY), commands: await tx.getAll('commands'), events: await tx.getAll('events') }));
const sameSnapshot = (a, b) => [a.meta ?? null, a.commands, a.events].every(v => plainDataProblem(v) === null)
  && canonicalJson(a.meta ?? null) === canonicalJson(b.meta ?? null) && canonicalJson(a.commands) === canonicalJson(b.commands) && canonicalJson(a.events) === canonicalJson(b.events);
const orphaned = (commands, events) => (Array.isArray(commands) && commands.length) || (Array.isArray(events) && events.length)
  ? { where: 'workspace record', problem: `missing, while ${commands?.length ?? 0} operations and ${events?.length ?? 0} events are stored` } : null;

export async function openWorkspace(store, ctx, newId, options) {
  let fresh;
  try { fresh = newMeta(ctx, newId, options); } catch (e) {
    if (e instanceof RangeError) return { status: 'refused', code: 'invalid', message: e.message };
    throw e;
  }
  return store.transaction('readwrite', async tx => {
    const meta = await tx.get('meta', META_KEY);
    if (meta !== undefined) return done({ status: 'exists', meta });
    const lost = orphaned(await tx.getAll('commands'), await tx.getAll('events'));
    if (lost) return done({ status: 'damaged', ...lost });
    await tx.put('meta', fresh, META_KEY);
    return { status: 'created', meta: fresh };
  });
}

async function checkWorkspace(ctx, snap, cmd) {
  if (snap.meta === undefined) {
    const lost = orphaned(snap.commands, snap.events);
    return { refusal: lost ? refused('damaged', `${lost.where}: ${lost.problem}`) : refused('no_workspace', 'there is no workspace') };
  }
  const m = metaStatus(ctx, snap.meta);
  if (m?.status === 'version') return { refusal: refused('version', 'the workspace was made under other rules') };
  if (m) return { refusal: refused('damaged', `${m.where}: ${m.problem}`) };
  if (snap.meta.workspace_id !== cmd.workspace_id) return { refusal: refused('workspace', 'the workspace was reset or replaced; this operation was not saved to it') };
  const replayed = await replay(ctx, snap.meta, snap.commands, snap.events);
  if (!replayed.ok) return { refusal: refused('damaged', `${replayed.where}: ${replayed.problem}`) };
  return { state: replayed.state };
}

const DRAFT_FORM = { assess_terms: () => 'terms', record_review: p => `review:${p.version.data_version}:${p.version.terms_version}:${p.check}`, record_decision: () => 'opinion' };
const DRAFT_KEYS = ['application_id', 'form', 'submit_draft_id', 'workspace_id'];

function copyOptions(options) {
  try { return { copy: structuredClone(options) }; } catch { return { copy: null }; }
}

function draftTarget(cmd, copy) {
  const bad = message => ({ ok: false, status: 'refused', code: 'invalid', message: `draft: ${message}` });
  if (copy === null || plainDataProblem(copy, 'options') || !isRecord(copy) || Object.keys(copy).join() !== 'draft') return bad('the options are not { draft }');
  const d = copy.draft;
  if (!isRecord(d) || Object.keys(d).sort().join() !== DRAFT_KEYS.join()) return bad('it needs application_id, form, submit_draft_id and workspace_id');
  const formOf = Object.hasOwn(DRAFT_FORM, cmd.type) ? DRAFT_FORM[cmd.type] : null;
  if (!formOf) return bad(`${cmd.type} is not saved from a draft`);
  if (d.workspace_id !== cmd.workspace_id) return bad('it names another workspace');
  if (d.application_id !== cmd.payload.application_id) return bad('it names another application');
  if (d.form !== formOf(cmd.payload)) return bad(`it names the form ${JSON.stringify(d.form)}, not the one this operation comes from`);
  if (d.submit_draft_id !== null && (typeof d.submit_draft_id !== 'string' || d.submit_draft_id === '' || d.submit_draft_id.length > 100)) return bad('the draft id is not usable');
  return { ok: true, target: Object.freeze({ key: Object.freeze([d.application_id, d.form]), id: d.submit_draft_id }) };
}

export async function submit(store, ctx, command, options) {
  const { copy } = options === undefined ? { copy: undefined } : copyOptions(options);
  const checked = await checkCommand(command);
  if (!checked.ok) return checked;
  const cmd = checked.command;
  let draft = null;
  if (options !== undefined) {
    const t = draftTarget(cmd, copy);
    if (!t.ok) return t;
    draft = t.target;
  }
  try {
    const snap = await readAll(store);
    const ws = await checkWorkspace(ctx, snap, cmd);
    if (ws.refusal) return ws.refusal;
    const existing = snap.commands.find(c => c.command_id === cmd.command_id);
    if (existing) {
      const sameContent = existing.workspace_id === cmd.workspace_id && existing.type === cmd.type && existing.source === cmd.source
        && existing.payload_sha256 === cmd.payload_sha256 && canonicalJson(lenderIdentity(existing)) === canonicalJson(lenderIdentity(cmd));
      if (!sameContent) return refused('conflict', 'an operation with this id but different content was saved before');
      const now = await readAll(store);
      if (!sameSnapshot(now, snap)) return refused('stale', 'the workspace changed while this operation was being checked; reload and try again');
      return { status: 'already_saved', command: existing, events: snap.events.filter(e => e.command_id === existing.command_id).sort((a, b) => a.seq - b.seq),
        ...(draft && { draft: 'not_cleared' }) };
    }
    if (snap.meta.state !== 'active') return refused('deleting', 'this workspace is being deleted');
    if (snap.meta.last_seq !== cmd.expected_seq) return refused('stale', 'the workspace has changed; reload and try again');
    let planned;
    try { planned = await plan(ctx, ws.state, cmd.type, cmd.payload); } catch (e) {
      if (e instanceof Refusal) return refused(e.code, e.message);
      throw e;
    }
    const date = ws.state.clock, last = snap.meta.last_seq;
    const written = planned.map((p, i) => ({ seq: last + 1 + i, command_id: cmd.command_id, part: i + 1, type: p.type, date, merchant_id: p.merchant_id, application_id: p.application_id, body: p.body }));
    const record = { command_id: cmd.command_id, workspace_id: cmd.workspace_id, type: cmd.type, source: cmd.source, payload: cmd.payload,
      payload_sha256: cmd.payload_sha256, first_seq: written[0].seq, last_seq: written.at(-1).seq, date };
    const meta = { ...snap.meta, last_seq: record.last_seq };
    const check = await replay(ctx, meta, [...snap.commands, record], [...snap.events, ...written]);
    if (!check.ok) return refused('damaged', `${check.where}: ${check.problem}`);
    return await store.transaction('readwrite', async tx => {
      const now = { meta: await tx.get('meta', META_KEY), commands: await tx.getAll('commands'), events: await tx.getAll('events') };
      if (!sameSnapshot(now, snap)) return done(refused('stale', 'the workspace changed while this operation was being checked; reload and try again'));
      await tx.add('commands', record);
      for (const e of written) await tx.add('events', e);
      await tx.put('meta', meta, META_KEY);
      if (!draft) return { status: 'saved', command: record, events: written, state: check.state };
      const current = await tx.get('drafts', draft.key);
      let outcome = 'none';
      if (current !== undefined) {
        outcome = draft.id !== null && isRecord(current) && current.draft_id === draft.id ? 'cleared' : 'kept_newer';
        if (outcome === 'cleared') await tx.delete('drafts', draft.key);
      }
      return { status: 'saved', command: record, events: written, state: check.state, draft: outcome };
    });
  } catch (e) {
    return { status: 'not_saved', code: 'storage', message: e?.message || String(e) };
  }
}

export async function load(store, ctx) {
  const { meta, commands, events } = await readAll(store);
  if (meta === undefined) {
    const lost = orphaned(commands, events);
    return lost ? { status: 'damaged', ...lost, reason: 'structure' } : { status: 'none' };
  }
  const m = metaStatus(ctx, meta);
  if (m?.status === 'damaged') return { status: 'damaged', where: m.where, problem: m.problem, reason: 'structure' };
  if (m?.status === 'version') return { status: 'version', differs: m.differs, info: { events: Array.isArray(events) ? events.length : 0 } };
  const replayed = await replay(ctx, meta, commands, events);
  if (!replayed.ok) return { status: 'damaged', where: replayed.where, problem: replayed.problem, reason: replayed.reason };
  return { status: 'ok', meta, commands, events, state: replayed.state };
}
