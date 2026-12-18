
import { canonicalJson } from '../../workspace/canonical.mjs';
import { lenderIdentity } from '../../lender/v3/records.mjs';
import { checkCommand } from '../../lender/v3/workspace.mjs';
import { lenderIdentity as earlierIdentity } from '../../lender/records.mjs';
import { checkCommand as earlierCheckCommand } from '../../lender/workspace.mjs';
import { isNewName, isOldName, isScenarioName, isWritableName } from './names.mjs';

export function pendingKey(name) {
  if (!isScenarioName(name) && !isWritableName(name)) throw new RangeError(`${JSON.stringify(name)} is not a scenario name`);
  return `ledgerlight.pending.${name}`;
}

const READ_ONLY = { status: 'refused', code: 'read_only', message: 'an earlier scenario is read-only: its pending operations are never sent, retried or changed' };
const mustBeNew = name => {
  if (isOldName(name)) return READ_ONLY;
  if (!isWritableName(name)) throw new RangeError(`${JSON.stringify(name)} is not a new scenario name`);
  return null;
};
const readList = (storage, name) => {
  try {
    const list = JSON.parse(storage.getItem(pendingKey(name)) || '[]');
    return Array.isArray(list) ? list : [];
  } catch (e) {
    if (e instanceof RangeError) throw e;
    return [];
  }
};
const writeList = (storage, name, list) => {
  try { storage.setItem(pendingKey(name), JSON.stringify(list)); return true; } catch { return false; }
};
const idOf = c => (c !== null && typeof c === 'object' ? c.command_id : undefined);
const sameOperation = (identity, saved, c) => saved.workspace_id === c.workspace_id && saved.type === c.type && saved.source === c.source
  && saved.payload_sha256 === c.payload_sha256 && canonicalJson(identity(saved)) === canonicalJson(identity(c));

export function rememberPending(storage, name, command) {
  const no = mustBeNew(name);
  if (no) return no;
  if (!storage) return false;
  return writeList(storage, name, [...readList(storage, name).filter(c => idOf(c) !== command.command_id), command]);
}

export function forgetPending(storage, name, commandId) {
  const no = mustBeNew(name);
  if (no) return no;
  if (!storage) return false;
  return writeList(storage, name, readList(storage, name).filter(c => idOf(c) !== commandId));
}

export async function pendingAfterReload(storage, name, loaded) {
  const no = mustBeNew(name);
  if (no) return no;
  if (!storage) return [];
  const out = [], keep = [];
  for (const kept of readList(storage, name)) {
    const checked = await checkCommand(kept);
    const c = checked.ok ? checked.command : kept;
    let outcome;
    if (loaded.status !== 'ok') outcome = 'not_in_this_workspace';
    else if (!checked.ok) outcome = 'not_saved';
    else if (loaded.meta.workspace_id !== c.workspace_id) outcome = 'not_in_this_workspace';
    else {
      const saved = loaded.commands.find(x => x.command_id === c.command_id);
      outcome = !saved ? 'can_retry' : sameOperation(lenderIdentity, saved, c) ? 'saved_before_reload' : 'not_saved';
    }
    out.push({ command: c, outcome });
    if (outcome === 'can_retry') keep.push(c);
  }
  writeList(storage, name, keep);
  return out;
}

export async function comparePendingReadOnly(storage, name, loaded) {
  if (!isOldName(name)) throw new RangeError(`${JSON.stringify(name)} is not an earlier scenario name`);
  if (!storage) return { status: 'compared', items: [] };
  let raw, list;
  try { raw = storage.getItem(pendingKey(name)); } catch { return { status: 'compared', items: [], list: 'unknown' }; }
  if (raw === null) return { status: 'compared', items: [] };
  try { list = JSON.parse(raw); } catch { return { status: 'compared', items: [], list: 'unknown' }; }
  if (!Array.isArray(list)) return { status: 'compared', items: [], list: 'unknown' };
  const items = [];
  for (const kept of list) {
    const id = typeof idOf(kept) === 'string' ? idOf(kept) : null;
    const checked = await earlierCheckCommand(kept);
    if (!checked.ok) { items.push({ command_id: id, outcome: 'unknown', why: 'the pending entry cannot be read' }); continue; }
    const c = checked.command;
    if (loaded?.status !== 'ok') { items.push({ command_id: c.command_id, outcome: 'unknown', why: 'the earlier scenario cannot be read' }); continue; }
    const saved = loaded.commands.find(x => x.command_id === c.command_id);
    items.push({ command_id: c.command_id, outcome: !saved ? 'not_found' : sameOperation(earlierIdentity, saved, c) ? 'recorded' : 'conflict' });
  }
  return { status: 'compared', items };
}
