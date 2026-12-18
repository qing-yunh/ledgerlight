
import { lenderContext } from '../context.mjs';
import { sha256Hex } from '../../workspace/canonical.mjs';
import { readSupplements } from './supplements.mjs';

export const RULE_IDS = Object.freeze(['LL-WORKBENCH-1', 'LL-ROUNDS-1']);

export class ContextError extends Error {
  constructor(problems) {
    super(`the lender workspace cannot be opened: ${problems.map(p => `${p.reason}: ${p.message}`).join('; ')}`);
    this.problems = problems;
  }
}

function deepFreeze(v) {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}

function ownRules(rules) {
  const list = rules !== null && typeof rules === 'object' ? rules.rules : undefined;
  if (!Array.isArray(list) || list.length !== RULE_IDS.length) return { problem: 'the rules file does not list two sets of rules' };
  const copy = [];
  for (let i = 0; i < RULE_IDS.length; i++) {
    const r = list[i];
    if (r === null || typeof r !== 'object' || Object.keys(r).sort().join() !== 'id,sha256,version') return { problem: `rules entry ${i + 1} has unexpected or missing fields` };
    copy.push({ id: r.id, version: r.version, sha256: r.sha256 });
  }
  for (const [i, r] of copy.entries()) {
    if (r.id !== RULE_IDS[i]) return { problem: `rules entry ${i + 1} is ${JSON.stringify(r.id)}, not ${RULE_IDS[i]}` };
    if (typeof r.version !== 'string' || typeof r.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(r.sha256)) return { problem: `rules entry ${i + 1} has no usable version or hash` };
  }
  return { rules: deepFreeze(copy) };
}

export async function lenderContextV3({ dataset, dataSha256, contract, rules, files }) {
  const own = ownRules(rules);
  if (own.problem) throw new ContextError([{ reason: 'rules', message: own.problem }]);
  const data = structuredClone(dataset);
  const base = lenderContext({ dataset: data, dataSha256, contract, lenderRules: own.rules[0] });
  const read = await readSupplements({ dataset: data, dataSha256, files });
  if (!read.ok) throw new ContextError(read.problems);
  const caseSha = {};
  for (const [id, c] of base.cases) caseSha[id] = await sha256Hex(c);
  return Object.freeze({
    cases: base.cases,
    purposes: base.purposes,
    assessment_id: base.assessment_id,
    lending_rules: own.rules,
    supplements: read.supplements,
    case_sha256: deepFreeze(caseSha),
  });
}
