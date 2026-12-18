
import { LEGACY_NAME, PRACTICE_NAME, WORKBENCH_NAMES } from '../idb.mjs';

export const NEW_NAMES = Object.freeze(['ledgerlight-wb3-1', 'ledgerlight-wb3-2', 'ledgerlight-wb3-3']);
export const GUIDED_NAME = 'ledgerlight-wb3-practice';
export const OLD_NAMES = WORKBENCH_NAMES;
export { LEGACY_NAME, PRACTICE_NAME };
export const SCENARIO_NAMES = Object.freeze([...NEW_NAMES, ...OLD_NAMES]);
export const ALL_NAMES = Object.freeze([...SCENARIO_NAMES, PRACTICE_NAME, LEGACY_NAME]);

export function groupOf(name) {
  if (typeof name !== 'string') return null;
  if (NEW_NAMES.includes(name)) return 'new';
  if (OLD_NAMES.includes(name)) return 'old';
  if (name === PRACTICE_NAME) return 'practice';
  if (name === GUIDED_NAME) return 'guided';
  if (name === LEGACY_NAME) return 'legacy';
  return null;
}

export const isNewName = name => groupOf(name) === 'new';
export const isOldName = name => groupOf(name) === 'old';
export const isScenarioName = name => isNewName(name) || isOldName(name);
export const isWritableName = name => isNewName(name) || name === GUIDED_NAME;

export function newNameOf(slot) {
  if ([1, 2, 3].includes(slot)) return NEW_NAMES[slot - 1];
  throw new RangeError(`a new scenario cannot use slot ${String(slot)}`);
}

export function slotOf(name) {
  const i = isNewName(name) ? NEW_NAMES.indexOf(name) : isOldName(name) ? OLD_NAMES.indexOf(name) : -1;
  return i < 0 ? null : i + 1;
}
