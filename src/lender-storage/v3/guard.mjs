
import { submit } from '../../lender/v3/workspace.mjs';
import { saveDraft as saveDraftIn } from './drafts.mjs';
import { rememberPending as rememberIn } from './pending.mjs';
import { isWritableName } from './names.mjs';

const READ_ONLY = Object.freeze({ status: 'refused', code: 'read_only', message: 'this scenario is read-only: nothing can be written to it' });
const readOnly = () => ({ ...READ_ONLY });

const nameOf = target => {
  try { return target?.name; } catch { return undefined; }
};

export async function sendOperation(target, ctx, command, options) {
  const name = nameOf(target);
  if (!isWritableName(name)) return readOnly();
  return options === undefined ? submit(target.store, ctx, command) : submit(target.store, ctx, command, options);
}

export async function saveDraft(target, page, input, options) {
  const name = nameOf(target);
  if (!isWritableName(name)) return readOnly();
  return saveDraftIn(target.store, page, input, options);
}

export function keepPending(storage, name, command) {
  if (!isWritableName(name)) return readOnly();
  return rememberIn(storage, name, command);
}
