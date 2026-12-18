
import { Frac } from './fraction.mjs';

const list = t => (t === null || t === undefined ? [] : Array.isArray(t) ? t : [t]);

function guarded(value, thresholds, dp, scale, suffix) {
  if (value === null) return 'Unknown';
  const shown = value.mul(scale).toFixed(dp);
  for (const t of list(thresholds)) {
    const ts = t.mul(scale).toFixed(dp);
    if (shown === ts && !value.eq(t)) return `${value.lt(t) ? '<' : '>'} ${ts}${suffix}`;
  }
  return `${shown}${suffix}`;
}

export const ratioText = (value, thresholds = null, dp = 2) => guarded(value, thresholds, dp, Frac.of(1), '');

export const percentText = (value, thresholds = null, dp = 1) => guarded(value, thresholds, dp, Frac.of(100), '%');

export const exactText = (value, dp = 4) => (value === null ? 'Unknown' : value.toFixed(dp));

export function cvText(spread, thresholds = [Frac.of(3, 20), Frac.of(3, 10)], dp = 2) {
  if (spread === null) return 'Unknown';
  const cv = Math.sqrt(Number(spread.variance.n) / Number(spread.variance.d)) / (Number(spread.mean.n) / Number(spread.mean.d));
  const shown = (Math.round(cv * 10 ** dp) / 10 ** dp).toFixed(dp);
  for (const t of thresholds) {
    if (shown !== t.toFixed(dp)) continue;
    const m2 = spread.mean.mul(spread.mean), cmp = spread.variance.cmp(t.mul(t).mul(m2));
    if (cmp !== 0) return `${cmp < 0 ? '<' : '>'} ${t.toFixed(dp)}`;
  }
  return shown;
}

export function poundsText(pence, dp = 2) {
  if (pence === null || pence === undefined) return 'Unknown';
  const text = (typeof pence === 'number' ? Frac.of(pence) : pence).div(Frac.of(100)).toFixed(dp);
  const negative = text.startsWith('-');
  const [whole, part] = (negative ? text.slice(1) : text).split('.');
  return `${negative ? '−' : ''}£${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${part ? `.${part}` : ''}`;
}
