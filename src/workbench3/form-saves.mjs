
export function formSaves({ df, input, alive, changed = () => {}, delay = 1000, timers = globalThis }) {
  return { df, input, alive, changed, delay, timers, status: 'idle', timer: null, dirty: false, edits: 0, running: null, inflight: new Set(), conflict: null, holding: false };
}

export async function saveNow(f) {
  f.timers.clearTimeout(f.timer); f.timer = null;
  if (f.conflict) return { status: 'conflict' };
  if (f.holding) return { status: 'paused' };
  const edit = f.edits;
  f.status = 'saving'; f.changed('saving');
  const running = f.df.save(f.input());
  f.running = running; f.inflight.add(running);
  let r;
  try { r = await running; } finally {
    f.inflight.delete(running);
    if (f.running === running) f.running = null;
  }
  if (!f.alive()) return r;
  if (r.status === 'saved') { if (r.applied && f.edits === edit) f.dirty = false; f.status = 'saved'; }
  else if (r.status === 'superseded') { f.status = 'superseded'; f.dirty = true; f.again = Promise.resolve().then(() => (f.alive() && !f.conflict ? saveNow(f) : null)); }
  else if (r.status === 'conflict') { f.status = 'conflict'; f.conflict = { theirs: r.theirs, id: r.their_draft_id }; }
  else if (r.status === 'paused' || r.status === 'closed') f.status = r.status;
  else f.status = r.status === 'stale' || r.status === 'workspace_changed' ? 'stale' : 'not_saved';
  f.changed(r.status === 'conflict' ? 'render' : 'paint');
  return r;
}

export async function overwriteNow(f, theirDraftId) {
  if (f.holding) return { status: 'paused' };
  const running = f.df.overwrite(f.input(), theirDraftId);
  f.inflight.add(running);
  try { return await running; } finally { f.inflight.delete(running); }
}

export function keptMine(f, edit, written) {
  f.conflict = null;
  if (written && f.edits === edit) { f.dirty = false; f.status = 'saved'; return null; }
  f.dirty = true; f.status = 'not_saved';
  return saveNow(f);
}

export const touch = f => { f.edits += 1; f.dirty = true; };

export function later(f) { touch(f); f.timers.clearTimeout(f.timer); f.timer = f.timers.setTimeout(() => saveNow(f), f.delay); }

export async function flush(f) {
  if (!f) return { status: 'saved' };
  while (f.inflight.size) await Promise.allSettled([...f.inflight]);
  if (!f.alive()) return { status: 'closed' };
  if (f.dirty || f.timer) return saveNow(f);
  return { status: f.conflict ? 'conflict' : ['not_saved', 'stale'].includes(f.status) ? f.status : 'saved', applied: true };
}

export async function waitToLoad(f) {
  f.holding = true; f.status = 'waiting'; f.timers.clearTimeout(f.timer); f.timer = null;
  const results = await Promise.allSettled([...f.inflight]);
  while (f.inflight.size) results.push(...await Promise.allSettled([...f.inflight]));
  if (!f.alive()) return null;
  const moved = results.map(x => (x.status === 'rejected' ? 'not_saved' : x.value?.status)).filter(s => s && !['conflict', 'superseded', 'closed', 'paused'].includes(s));
  if (moved.length) {
    f.holding = false;
    if (f.conflict) { f.status = 'conflict'; return { ok: false, moved }; }
    if (f.dirty) { f.status = 'not_saved'; return { ok: false, moved, resumed: saveNow(f) }; }
    f.status = moved.includes('stale') ? 'stale' : moved.every(s => s === 'saved') ? 'saved' : 'not_saved';
    return { ok: false, moved };
  }
  return { ok: true, moved };
}

export function clearedAfterRecording(f, emptyFields) {
  f.timers.clearTimeout(f.timer); f.timer = null;
  if (emptyFields !== undefined) f.fields = emptyFields;
  f.dirty = false; f.status = 'idle';
}

export function loaded(f) { f.holding = false; f.conflict = null; f.dirty = false; f.status = 'saved'; }

export async function sendDecision(holder, frozen, { prepare, send, stillHere = () => true }) {
  if (holder.retry?.frozen === frozen) return send(holder.retry.command, holder.retry.options);
  const prepared = await prepare();
  if (!prepared.ok) return prepared;
  if (!stillHere()) return { status: 'refused', code: 'left', message: 'the page was left before the decision was sent' };
  holder.retry = { frozen, command: prepared.command, options: prepared.options };
  return send(prepared.command, prepared.options);
}
