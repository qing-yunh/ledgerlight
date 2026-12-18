
const H = 210, L = 54, R = 8, T = 12, B = 28;
const NICE = [1, 2, 2.5, 5, 10];

export function chartScale(values, ref = null) {
  const known = values.filter(v => v !== null);
  const lo = Math.min(0, ...known, ref ?? 0), hi = Math.max(0, ...known, ref ?? 0);
  const span = hi - lo || 100000;
  const raw = span / 4, mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = NICE.map(f => f * mag).find(s => s >= raw);
  const min = lo < 0 ? -Math.ceil((-lo * 1.05) / step) * step : 0;
  const max = hi > 0 ? Math.ceil((hi * 1.05) / step) * step : (lo < 0 ? 0 : step * 4);
  const ticks = [];
  for (let v = min; v <= max + step / 2; v += step) ticks.push(Math.round(v));
  const y = v => T + (H - T - B) * (max - v) / (max - min);
  return { min, max, step, ticks, y, zero: y(0) };
}

const money = v => `${v < 0 ? '−' : ''}£${(Math.abs(v) / 100000).toLocaleString('en-GB', { maximumFractionDigits: 1 })}k`;

export const kindOf = v => (v === null ? 'none' : v > 0 ? 'positive' : v < 0 ? 'negative' : 'zero');

export function barChart({ id, W = 520, values, labels, ref = null, refLabel = '', valueLabel }) {
  W = Math.max(280, Math.round(W));
  const s = chartScale(values, ref), FS = 12;
  const step = (W - L - R) / values.length, bw = Math.min(26, step * 0.62), every = step < 34 ? 2 : 1;
  const grid = s.ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${s.y(v)}" y2="${s.y(v)}" stroke="#E6E9EF" stroke-width="1"/><text x="${L - 8}" y="${s.y(v) + 4}" text-anchor="end" font-size="${FS}" fill="#5B6475">${money(v)}</text>`).join('');
  const bars = values.map((v, i) => {
    const x = L + step * i + (step - bw) / 2, kind = kindOf(v);
    if (kind === 'none') {
      const top = s.zero - (H - T - B) * 0.06;
      return `<g class="bar-none" data-i="${i}" data-kind="none"><rect x="${x}" y="${top}" width="${bw}" height="${s.zero - top}" fill="none" stroke="#9AA3B2" stroke-dasharray="3 3" rx="3"/><text x="${x + bw / 2}" y="${top - 6}" text-anchor="middle" font-size="${FS}" fill="#5B6475">none</text></g>`;
    }
    if (kind === 'zero') return `<line class="bar bar-zero" data-i="${i}" data-kind="zero" x1="${x}" x2="${x + bw}" y1="${s.zero}" y2="${s.zero}" stroke="var(--ink)" stroke-width="3" stroke-linecap="round"/>`;
    const end = s.y(v), h = Math.abs(end - s.zero), r = Math.min(4, h / 2), up = kind === 'positive';
    const d = up
      ? `M${x},${s.zero} V${end + r} Q${x},${end} ${x + r},${end} H${x + bw - r} Q${x + bw},${end} ${x + bw},${end + r} V${s.zero} Z`
      : `M${x},${s.zero} V${end - r} Q${x},${end} ${x + r},${end} H${x + bw - r} Q${x + bw},${end} ${x + bw},${end - r} V${s.zero} Z`;
    return `<path class="bar" data-i="${i}" data-kind="${kind}" data-y0="${s.zero}" data-y1="${end}" d="${d}" fill="var(--series)"/>`;
  }).join('');
  const axis = labels.map((m, i) => i % every ? '' : `<text x="${L + step * i + step / 2}" y="${H - 8}" text-anchor="middle" font-size="${FS}" fill="#5B6475">${m}</text>`).join('');
  const zeroLine = `<line class="zero-line" x1="${L}" x2="${W - R}" y1="${s.zero}" y2="${s.zero}" stroke="#5B6475" stroke-width="1.5"/>`;
  const refLine = ref !== null ? `<line class="ref-line" x1="${L}" x2="${W - R}" y1="${s.y(ref)}" y2="${s.y(ref)}" stroke="var(--ink)" stroke-width="2" stroke-dasharray="6 4"/><text x="${W - R}" y="${s.y(ref) - 7}" text-anchor="end" font-size="${FS}" font-weight="600" fill="#14213D" stroke="#FFFFFF" stroke-width="4" stroke-linejoin="round" paint-order="stroke">${refLabel}</text>` : '';
  const hits = values.map((v, i) => `<rect data-i="${i}" class="hit" x="${L + step * i}" y="${T}" width="${step}" height="${H - T - B}" fill="transparent"/>`).join('');
  return `<svg id="${id}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${valueLabel} by month, October 2025 to September 2026">${grid}${bars}${zeroLine}${refLine}${axis}${hits}</svg>`;
}
