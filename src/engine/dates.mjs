
const DAY_MS = 86400000;

export const toDay = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY_MS;
export const toIso = day => new Date(day * DAY_MS).toISOString().slice(0, 10);
export const isIsoDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && toIso(toDay(v)) === v;
export const addDays = (iso, n) => toIso(toDay(iso) + n);
export const weekday = iso => new Date(toDay(iso) * DAY_MS).getUTCDay();
export const monthKey = iso => iso.slice(0, 7);

export function dateRange(start, end) {
  const out = [];
  for (let d = toDay(start); d <= toDay(end); d++) out.push(toIso(d));
  return out;
}

export function monthEnd(iso) {
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7);
  return toIso(Date.UTC(y, m, 0) / DAY_MS);
}

export function monthKeys(startIso, endIso) {
  const out = [];
  let y = +startIso.slice(0, 4), m = +startIso.slice(5, 7);
  const ey = +endIso.slice(0, 4), em = +endIso.slice(5, 7);
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m === 13) { m = 1; y += 1; }
  }
  return out;
}

export function completeMonths(startIso, endIso) {
  const months = (+endIso.slice(0, 4) - +startIso.slice(0, 4)) * 12 + (+endIso.slice(5, 7) - +startIso.slice(5, 7));
  return +endIso.slice(8, 10) < +startIso.slice(8, 10) ? months - 1 : months;
}

export function isoWeekId(iso) {
  const day = toDay(iso), dow = (weekday(iso) + 6) % 7;
  const thursday = day + 3 - dow;
  const year = new Date(thursday * DAY_MS).getUTCFullYear();
  const week = 1 + Math.floor((thursday - Date.UTC(year, 0, 1) / DAY_MS) / 7);
  return `S-${year}-W${String(week).padStart(2, '0')}`;
}
