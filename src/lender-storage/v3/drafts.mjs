
import { plainDataProblem } from '../../lender/v3/records.mjs';
import { SCHEMA_VERSION, currentDataVersion } from '../../lender/v3/model.mjs';
import { metaStatus, replay } from '../../lender/v3/replay.mjs';
import { roundOf } from '../../lender/v3/status.mjs';
import { prepare as prepareCommand } from '../../lender/v3/workspace.mjs';
import { canonicalJson } from '../../workspace/canonical.mjs';
import { citationProblem } from './citations.mjs';
import { isNewName } from './names.mjs';

const isRecord = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPlainRecord = v => isRecord(v) && Object.getPrototypeOf(v) === Object.prototype;
const isTermsVersion = v => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 3;
const isDataVersion = v => v === 'd0' || v === 'd1';
const hasKeys = (v, keys) => isPlainRecord(v) && Object.keys(v).sort().join() === keys.join() && Reflect.ownKeys(v).length === keys.length;
const DAMAGED_ID = '(damaged)';
const idOf = d => (d === undefined ? null : isRecord(d) && typeof d.draft_id === 'string' && d.draft_id !== '' ? d.draft_id : DAMAGED_ID);
const FORM_FIELDS = { terms: ['amount', 'term'], opinion: ['mitigants', 'recommendation', 'risks'], review: ['note', 'outcome'] };
const EXTRA_KEYS = { terms: ['for_context'], opinion: ['citations', 'for_version'], review: ['source_version'] };
const REVIEW_FORM = /^review:(d[01]):([0-3]):(Q[345])$/;

export function formKind(form) {
  if (form === 'terms' || form === 'opinion') return form;
  return typeof form === 'string' && REVIEW_FORM.test(form) ? 'review' : null;
}

export const reviewForm = (version, check) => `review:${version.data_version}:${version.terms_version}:${check}`;

export function contextProblem(c) {
  if (!hasKeys(c, ['data_version', 'round'])) return 'for_context is not { round, data_version }';
  if (c.round !== 1 && c.round !== 2) return 'for_context.round is not 1 or 2';
  if (!isDataVersion(c.data_version)) return 'for_context.data_version is not d0 or d1';
  if (c.round === 1 && c.data_version !== 'd0') return 'round 1 is always on d0';
  return null;
}

function forVersionProblem(v) {
  if (v === null) return null;
  if (!hasKeys(v, ['data_version', 'round', 'terms_version'])) return 'for_version is neither null nor { round, data_version, terms_version }';
  if (v.round !== 1 && v.round !== 2) return 'for_version.round is not 1 or 2';
  if (!isDataVersion(v.data_version)) return 'for_version.data_version is not d0 or d1';
  if (!isTermsVersion(v.terms_version)) return 'for_version.terms_version is not a whole number from 0 to 3';
  return null;
}

export function draftProblem(d) {
  if (!isPlainRecord(d)) return 'the draft is not a record';
  for (const k of Reflect.ownKeys(d)) {
    const p = Object.getOwnPropertyDescriptor(d, k);
    if (typeof k !== 'string' || !('value' in p) || !p.enumerable) return 'the draft has a field that is not plain data';
    if (k === 'citations') {
      const list = p.value;
      if (Array.isArray(list) && (Object.getPrototypeOf(list) !== Array.prototype || Reflect.ownKeys(list).length !== list.length + 1
        || Object.keys(list).some((key, i) => key !== String(i)))) return 'citations is not a plain list';
      continue;
    }
    const plain = plainDataProblem(p.value, `draft.${k}`);
    if (plain) return plain;
  }
  const kind = formKind(d.form);
  if (!kind) return 'the form name is not known';
  const want = ['application_id', 'base_seq', 'draft_id', 'fields', 'form', 'workspace_id', ...EXTRA_KEYS[kind]].sort();
  if (Object.keys(d).sort().join() !== want.join()) return 'the draft has unexpected or missing fields';
  if (typeof d.application_id !== 'string' || d.application_id === '') return 'the draft names no application';
  if (typeof d.workspace_id !== 'string' || d.workspace_id === '') return 'the draft names no workspace';
  if (typeof d.draft_id !== 'string' || d.draft_id === '') return 'the draft has no id';
  if (!Number.isSafeInteger(d.base_seq) || d.base_seq < 0) return 'the draft has no event number';
  if (!isRecord(d.fields) || Object.keys(d.fields).sort().join() !== FORM_FIELDS[kind].join()
    || Object.values(d.fields).some(v => typeof v !== 'string')) return 'the draft fields are not this form\'s text fields';
  if (kind === 'terms') return contextProblem(d.for_context);
  if (kind === 'review') {
    const [, dv, tv] = REVIEW_FORM.exec(d.form);
    if (!hasKeys(d.source_version, ['data_version', 'terms_version'])) return 'source_version is not { data_version, terms_version }';
    if (d.source_version.data_version !== dv || d.source_version.terms_version !== Number(tv)) return 'source_version is not the version in the form name';
    return null;
  }
  const v = forVersionProblem(d.for_version);
  if (v) return v;
  if (!Array.isArray(d.citations)) return 'citations is not a list';
  return null;
}

const appIn = (state, id) => (state && Object.hasOwn(state.apps, id) ? state.apps[id] : null);
const isRecorded = (app, dv, tv) => Object.hasOwn(app.versions, dv) && tv < app.versions[dv].length;

export const currentContext = app => ({ round: roundOf(app), data_version: currentDataVersion(app) });
export const sameContext = (a, b) => isRecord(a) && isRecord(b) && a.round === b.round && a.data_version === b.data_version;

export function judgeDraft(d, { workspaceId, state }) {
  const problem = draftProblem(d);
  if (problem) return { status: 'ignored', problem };
  if (d.workspace_id !== workspaceId) return { status: 'ignored', problem: 'the draft was saved for another workspace' };
  const kind = formKind(d.form), app = appIn(state, d.application_id);
  if (kind === 'terms') {
    if (!app) return { status: 'unbound', draft: d, problem: 'the application this draft was written for does not exist' };
    const now = currentContext(app);
    return sameContext(d.for_context, now) ? { status: 'ok', draft: d }
      : { status: 'needs_confirmation', draft: d, from: d.for_context, now, problem: 'these terms were typed under another round or data version; confirm them for the current one before sending' };
  }
  if (kind === 'review') {
    if (!app || !isRecorded(app, d.source_version.data_version, d.source_version.terms_version)) return { status: 'unbound', draft: d, problem: 'the version this review was written for does not exist' };
    return { status: 'ok', draft: d };
  }
  const citations = d.citations.map(c => ({ citation: c, problem: citationProblem(c) }));
  if (d.for_version === null) return { status: 'ok', draft: d, bound: false, citations };
  const v = d.for_version;
  if (!app || v.round !== roundOf(app) || v.data_version !== currentDataVersion(app) || !isRecorded(app, v.data_version, v.terms_version)) {
    return { status: 'unbound', draft: d, citations, problem: 'the version this opinion was written for cannot be decided on in this round; choose a version and confirm' };
  }
  return { status: 'ok', draft: d, bound: true, citations };
}

export async function readDraft(store, { workspaceId, state, applicationId, form }) {
  const d = await store.transaction('readonly', tx => tx.get('drafts', [applicationId, form]));
  if (d === undefined) return { status: 'none' };
  return judgeDraft(d, { workspaceId, state });
}

const fail = (status, message, extra = {}) => ({ status, message, ...extra });

const stillThePage = (meta, p) => isRecord(meta) && plainDataProblem(meta, 'meta') === null && meta.state === 'active' && meta.workspace_id === p.workspace_id
  && meta.schema_version === SCHEMA_VERSION && canonicalJson(meta.lending_rules) === canonicalJson(p.lending_rules ?? null)
  && isRecord(meta.supplements) && meta.supplements.manifest_sha256 === p.manifest_sha256;

export async function saveDraft(store, page, input, { expect } = {}) {
  let p, d;
  try { p = structuredClone(page); d = structuredClone(input); } catch { return fail('invalid', 'the draft cannot be copied'); }
  const expected = expect === undefined ? p?.my_draft_id ?? null : expect;
  if (!isRecord(p) || typeof p.workspace_id !== 'string' || !Number.isSafeInteger(p.known_seq)) return fail('invalid', 'the page holds no workspace');
  if (!isRecord(d)) return fail('invalid', 'the draft is not a record');
  const kind = formKind(d.form);
  if (!kind) return fail('invalid', 'the form name is not known');
  const extra = Object.keys(d).filter(k => !['application_id', 'form', 'fields', ...EXTRA_KEYS[kind]].includes(k));
  if (extra.length) return fail('invalid', `unexpected fields: ${extra.join(', ')}`);
  const record = { application_id: d.application_id, form: d.form, workspace_id: p.workspace_id, draft_id: crypto.randomUUID(), fields: d.fields, base_seq: p.known_seq };
  for (const k of EXTRA_KEYS[kind]) record[k] = d[k];
  const problem = draftProblem(record) ?? (Array.isArray(record.citations) ? record.citations.map(citationProblem).find(Boolean) ?? null : null);
  if (problem) return fail('invalid', problem);
  try {
    return await store.transaction('readwrite', async tx => {
      const meta = await tx.get('meta', 'meta');
      if (!stillThePage(meta, p)) return { abort: true, result: fail('workspace_changed', 'this scenario has changed or is being deleted; the draft was not saved') };
      if (meta.last_seq !== p.known_seq) return { abort: true, result: fail('stale', 'the scenario has changed since this page read it; the draft was not saved', { last_seq: meta.last_seq }) };
      const current = await tx.get('drafts', [record.application_id, record.form]);
      if (idOf(current) !== expected) return { abort: true, result: fail('conflict', 'another tab saved a draft of this form', { theirs: current, their_draft_id: idOf(current) }) };
      await tx.put('drafts', record);
      return { status: 'saved', draft_id: record.draft_id };
    });
  } catch (e) {
    return fail('not_saved', e?.message || String(e));
  }
}

export function draftForm({ name, store, page, applicationId, form, myDraftId = null, formContext = null, stillEditable = null }) {
  const saver = { save: (...a) => (isNewName(name) ? saveDraft(store, ...a) : Promise.resolve(fail('refused', 'this scenario is read-only: nothing can be written to it', { code: 'read_only' }))) };
  const terms = formKind(form) === 'terms';
  if (terms && contextProblem(formContext)) throw new RangeError('a terms form needs the round and data version it is written for');
  let mine = myDraftId, knownSeq = page.known_seq, open = true, paused = false, queue = Promise.resolve();
  let context = terms ? Object.freeze(structuredClone(formContext)) : null;
  let binding = 0;
  const outdated = asked => binding !== asked;
  const superseded = () => ({ status: 'superseded', applied: false, message: 'the terms were bound again after this save was asked for; nothing was written' });
  const ctxNow = () => ({ ...page, known_seq: knownSeq, my_draft_id: mine });
  const run = fn => { const r = queue.then(fn, fn); queue = r.catch(() => {}); return r; };
  const finish = r => {
    if (r.status === 'saved' && open) mine = r.draft_id;
    return { ...r, applied: open && r.status === 'saved' };
  };
  const inputOf = (input, ctx = context) => {
    if (terms && isRecord(input) && Object.hasOwn(input, 'for_context')) return null;
    return { application_id: applicationId, form, ...input, ...(terms && { for_context: { ...ctx } }) };
  };
  const refusedRebind = () => Promise.resolve({ status: 'invalid', applied: false, message: 'a terms form is bound only by confirming it; a save never changes what it was written for' });
  return {
    get myDraftId() { return mine; },
    get knownSeq() { return knownSeq; },
    get isOpen() { return open; },
    get formContext() { return context ? { ...context } : null; },
    seen(seq) { if (open) knownSeq = seq; },
    save(input) {
      if (!open) return Promise.resolve({ status: 'closed', applied: false });
      if (paused) return Promise.resolve({ status: 'paused', applied: false });
      const full = inputOf(input);
      if (!full) return refusedRebind();
      const asked = binding;
      return run(async () => {
        if (!open) return { status: 'closed', applied: false };
        if (outdated(asked)) return superseded();
        let r = await saver.save(ctxNow(), full);
        if (r.status === 'stale' && open && stillEditable) {
          const now = await stillEditable();
          if (now?.editable === true && open) {
            if (outdated(asked)) return superseded();
            knownSeq = now.seq;
            r = await saver.save(ctxNow(), full);
          }
        }
        return finish(r);
      });
    },
    confirmContext(input, now) {
      if (!terms) return Promise.resolve({ status: 'invalid', applied: false, message: 'only a terms form is confirmed for a round and data version' });
      if (!open) return Promise.resolve({ status: 'closed', applied: false });
      if (paused) return Promise.resolve({ status: 'paused', applied: false });
      let next;
      try { next = structuredClone(now); } catch { next = null; }
      if (contextProblem(next)) return Promise.resolve({ status: 'invalid', applied: false, message: 'the context to confirm is not { round, data_version }' });
      const full = inputOf(input, next);
      if (!full) return refusedRebind();
      return run(async () => {
        if (!open) return { status: 'closed', applied: false };
        const r = finish(await saver.save(ctxNow(), full));
        if (r.applied) { context = Object.freeze(next); binding += 1; }
        return r;
      });
    },
    overwrite(input, theirDraftId) {
      if (!open) return Promise.resolve({ status: 'closed', applied: false });
      const full = inputOf(input);
      if (!full) return refusedRebind();
      const sent = ctxNow(), asked = binding;
      return run(() => (outdated(asked) ? superseded() : saver.save(sent, full, { expect: theirDraftId }).then(finish)));
    },
    loadTheirs(theirDraftId, theirContext) {
      if (!open) return;
      mine = theirDraftId;
      if (terms && contextProblem(theirContext) === null) { context = Object.freeze(structuredClone(theirContext)); binding += 1; }
    },
    beginSubmit(workspaceId) {
      paused = true;
      return Object.freeze({ known_seq: knownSeq, draft_id: mine, form_context: context ? { ...context } : null,
        options: { draft: { workspace_id: workspaceId, application_id: applicationId, form, submit_draft_id: mine } } });
    },
    endSubmit(result) {
      if (open && result?.status === 'saved' && result.draft === 'cleared') mine = null;
      paused = false;
    },
    close() { open = false; },
  };
}

const refused = (code, message, extra = {}) => ({ ok: false, status: 'refused', code, message, ...extra });

async function readForSubmit(store, ctx, applicationId, form) {
  let snap;
  try {
    snap = await store.transaction('readonly', async tx => ({ meta: await tx.get('meta', 'meta'), commands: await tx.getAll('commands'),
      events: await tx.getAll('events'), draft: await tx.get('drafts', [applicationId, form]) }));
  } catch (e) {
    return refused('storage', e?.message || String(e));
  }
  if (snap.meta === undefined) return refused('no_workspace', 'there is no workspace');
  const m = metaStatus(ctx, snap.meta);
  if (m) return refused(m.status === 'version' ? 'version' : 'damaged', 'the workspace cannot be used');
  const replayed = await replay(ctx, snap.meta, snap.commands, snap.events);
  if (!replayed.ok) return refused('damaged', `${replayed.where}: ${replayed.problem}`);
  return { ok: true, meta: snap.meta, state: replayed.state, draft: snap.draft };
}

export async function prepareFromForm(store, ctx, request) {
  let r;
  try { r = structuredClone(request); } catch { return refused('invalid', 'the request cannot be copied'); }
  if (!isRecord(r)) return refused('invalid', 'the request is not a record');
  const kind = formKind(r.form);
  if (!kind) return refused('invalid', 'the form name is not known');
  if (typeof r.workspace_id !== 'string' || !Number.isSafeInteger(r.known_seq) || typeof r.application_id !== 'string') return refused('invalid', 'the request holds no workspace or application');
  if (r.draft_id !== null && (typeof r.draft_id !== 'string' || r.draft_id === '')) return refused('invalid', 'the draft id is not usable');
  const read = await readForSubmit(store, ctx, r.application_id, r.form);
  if (!read.ok) return read;
  if (read.meta.workspace_id !== r.workspace_id) return refused('workspace', 'the workspace was reset or replaced');
  if (read.meta.last_seq !== r.known_seq) return refused('stale', 'the scenario has changed since this page read it; read it again first', { last_seq: read.meta.last_seq });
  if (idOf(read.draft) !== r.draft_id) return refused('conflict', 'another tab saved a draft of this form', { their_draft_id: idOf(read.draft) });
  const app = appIn(read.state, r.application_id);
  if (!app) return refused('unbound', 'the application does not exist');
  let type, payload;
  if (kind === 'terms') {
    if (contextProblem(r.form_context)) return refused('invalid', 'the form is not bound to { round, data_version }');
    if (!sameContext(r.form_context, currentContext(app))) return refused('needs_confirmation', 'these terms were typed under another round or data version; confirm them for the current one first', { now: currentContext(app) });
    type = 'assess_terms';
    payload = { application_id: r.application_id, data_version: r.form_context.data_version, amount: r.amount, term: r.term };
  } else if (kind === 'review') {
    const [, dv, tv, check] = REVIEW_FORM.exec(r.form);
    if (!hasKeys(r.version, ['data_version', 'terms_version']) || r.version.data_version !== dv || r.version.terms_version !== Number(tv) || r.check !== check) return refused('invalid', 'the review is not for the version and check of its form');
    if (!isRecorded(app, dv, Number(tv))) return refused('unbound', 'the version this review was written for does not exist');
    type = 'record_review';
    payload = { application_id: r.application_id, version: r.version, check: r.check, outcome: r.outcome, note: r.note };
  } else {
    const fv = r.for_version, v = r.version;
    if (forVersionProblem(fv) || fv === null) return refused('unbound', 'the opinion is not bound to a version');
    if (!hasKeys(v, ['data_version', 'terms_version']) || fv.round !== r.round || fv.data_version !== v.data_version || fv.terms_version !== v.terms_version) {
      return refused('unbound', 'the opinion is bound to another version than the decision');
    }
    if (fv.round !== roundOf(app) || fv.data_version !== currentDataVersion(app) || !isRecorded(app, fv.data_version, fv.terms_version)) {
      return refused('unbound', 'the version this opinion was written for cannot be decided on in this round');
    }
    type = 'record_decision';
    payload = { application_id: r.application_id, round: r.round, version: v, decision: r.decision, risks: r.risks, mitigants: r.mitigants,
      recommendation: r.recommendation, info_items: r.info_items, info_note: r.info_note };
  }
  const p = await prepareCommand({ command_id: r.command_id, workspace_id: r.workspace_id, expected_seq: r.known_seq, type, payload });
  if (!p.ok) return p;
  return { ok: true, command: p.command,
    options: { draft: { workspace_id: r.workspace_id, application_id: r.application_id, form: r.form, submit_draft_id: r.draft_id } } };
}
