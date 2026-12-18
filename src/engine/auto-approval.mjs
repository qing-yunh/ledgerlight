
import { Frac } from './fraction.mjs';

export const AUTO_RULES = Object.freeze({
  rule_set: 'AUTO-v1',
  parameters: Object.freeze({ min_total: 80, min_stress_cover: '6/5', max_amount: 2500000 }),
});

export const AUTO_CONDITIONS = Object.freeze(['AA1', 'AA2', 'AA3', 'AA4', 'AA5', 'AA6', 'AA7']);

const DATA_CHECKS = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'];
const exact = v => { const m = /^(-?\d+)\/(\d+)$/.exec(String(v)); return m ? Frac.of(m[1], m[2]) : null; };

export function autoCheck(flat, amount, enabled) {
  const { min_total: minTotal, min_stress_cover: minCover, max_amount: maxAmount } = AUTO_RULES.parameters;
  const c = [];
  c.push({ id: 'AA1', status: enabled ? 'met' : 'not_met', value: enabled ? 'on' : 'off' });
  c.push({ id: 'AA2', status: flat.recommendation === 'simulated_approval' ? 'met' : 'not_met', value: String(flat.recommendation) });
  const q = [...DATA_CHECKS.map(k => flat[`${k}.result`]), flat['Q6.result']];
  c.push({ id: 'AA3', status: DATA_CHECKS.every(k => flat[`${k}.result`] === 'usable') && flat['Q6.result'] === 'eligible' ? 'met' : 'not_met', value: q.join(',') });
  const h = ['H1', 'H2', 'H3'].map(k => flat[k]);
  c.push({ id: 'AA4', status: h.includes('fail') ? 'not_met' : h.every(x => x === 'pass') ? 'met' : 'unknown', value: h.join(',') });
  const total = flat.total;
  c.push({ id: 'AA5', status: !/^\d+$/.test(String(total)) ? 'unknown' : Number(total) >= minTotal ? 'met' : 'not_met', value: String(total) });
  const f10 = exact(flat.F10);
  c.push({ id: 'AA6', status: f10 === null ? 'unknown' : f10.cmp(exact(minCover)) >= 0 ? 'met' : 'not_met', value: String(flat.F10) });
  c.push({ id: 'AA7', status: amount <= maxAmount ? 'met' : 'not_met', value: amount });
  const outcome = !enabled ? 'off' : c.every(x => x.status === 'met') ? 'approved' : 'not_met';
  return { rule_set: AUTO_RULES.rule_set, enabled: !!enabled, parameters: { ...AUTO_RULES.parameters }, conditions: c, outcome };
}
