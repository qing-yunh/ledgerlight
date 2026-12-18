
import * as V from '../ui/view.mjs';
import { barChart } from '../ui/chart.mjs';
import { Frac } from '../engine/fraction.mjs';
import { percentText, poundsText, ratioText } from '../engine/display.mjs';
import { AFFORD_RATE } from './review-logic.mjs';

export const openLayers = new Set();
export const filter = { diffOnly: false };

const ICON = {
  check: '<path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  cross: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  clock: '<circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 5v3.3l2.2 1.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  person: '<circle cx="8" cy="5.6" r="2.4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.6 13c.6-2.4 2.4-3.6 4.4-3.6s3.8 1.2 4.4 3.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  minus: '<path d="M4.5 8h7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  warn: '<path d="M8 2.8l5.6 9.8H2.4z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M8 6.6v2.6M8 11.1v.1" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  left: '<path d="M10 3.5L5.5 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  right: '<path d="M6 3.5L10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  down: '<path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  loan: '<rect x="1.5" y="3.5" width="13" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="8" r="1.8" fill="none" stroke="currentColor" stroke-width="1.5"/>',
  book: '<path d="M3 3.5h4a1.5 1.5 0 011.5 1.5v8A1.5 1.5 0 007 11.5H3zM13 3.5H9.5A1.5 1.5 0 008 5v8a1.5 1.5 0 011.5-1.5H13z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
};
export const icon = (name, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true">${ICON[name]}</svg>`;
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const gbp = (p, dp = 2) => poundsText(p, dp);
const initials = name => name.replace(/ (Ltd|Co\.)/g, '').split(' ').slice(0, 2).map(w => w[0]).join('');
const toNumber = f => (f === null ? null : Number(f.n) / Number(f.d));

export const qmark = r => r === 'ok' ? `<span class="q ok">${icon('check', 14)}Usable</span>` : r === 'warn' ? `<span class="q warn">${icon('warn', 14)}Needs review</span>`
  : r === 'bad' ? `<span class="q bad">${icon('cross', 14)}Not enough</span>` : r === 'error' ? `<span class="q bad">${icon('warn', 14)}Data error</span>` : `<span class="result unknown">${icon('clock', 14)}Unknown</span>`;
const hardMark = p => p === null ? `<span class="result unknown">${icon('clock', 14)}Unknown</span>` : `<span class="result ${p ? 'pass' : 'fail'}">${icon(p ? 'check' : 'cross', 14)}${p ? 'Met' : 'Not met'}</span>`;
const fn = n => `<sup class="fn"><a href="#fn-${n}" data-fn="${n}" aria-label="Note ${n}">${n}</a></sup>`;
const exact = x => (x ? `<details class="exact"><summary>Exact value</summary>${esc(x)}</details>` : '');
const recBtn = v => `<button type="button" class="rec-link" data-records="${v}">View the records${icon('right', 12)}</button>`;
const stats = items => `<div class="panel stats">${items.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>`;

export function noteList(r, c, t) {
  return [
    { t: 'Net card sales', f: 'Gross card sales less refunds for each reported day, added up over the 12 months and divided by 12. Worked out only when every day of the 12 months has a report; missing days are never filled in.', s: `Daily card terminal reports · ${V.windowText(t.card_reports.window)}`, rec: 'pos' },
    { t: 'Operating cash flow', f: 'Card settlements received + other trading income − stock purchases − fixed costs − tax − director payments, divided by 12. Existing debt repayments, money put in by the owners and transfers are left out.', s: `Bank account transactions · ${V.windowText(t.cash_flow.window)}`, months: r.cash_flow.monthly, col: 'Operating cash flow', rec: r.cash_flow.monthly ? 'cashflow' : null },
    { t: 'Existing debt repayments', f: 'The higher of the monthly total declared in the application and the average repaid to existing lenders through the bank in July to September 2026.', s: `Declared debts, and bank payments to existing lenders · ${V.windowText(t.debts.window)}`, rec: r.checks.Q5.result === 'unknown' ? null : 'debts' },
    { t: 'New loan repayment', f: `A level monthly repayment: amount × r × (1 + r)^n ÷ ((1 + r)^n − 1), with r = ${AFFORD_RATE} a month, rounded to the penny. Used to test affordability.`, s: `Requested ${gbp(c.requested_amount, 0)} over ${c.requested_term} months` },
    { t: 'Debt service cover', f: 'Average monthly operating cash flow ÷ (existing + new monthly repayments).', s: 'Notes 2, 3 and 4' },
    { t: 'Cover if sales fall 20%', f: 'Operating cash flow less 20% of (card settlements + other trading income − stock purchases), divided by the monthly repayments. A what-if, not a forecast.', s: 'Notes 2, 3 and 4' },
    { t: 'Cash buffer', f: 'The lowest end-of-day balance from 1 April to 30 September 2026 ÷ (existing + new monthly repayments). Each balance is the opening balance plus every transaction up to that day.', s: t.balance ? `End-of-day balances · ${V.windowText(t.balance.window)}` : 'Needs an opening balance and statements for the 12 months', rec: t.balance ? 'balances' : null },
    { t: 'Steadiness of sales', f: 'How far monthly net card sales move around their average: the standard deviation divided by the average. Needs every day of the 12 months.', s: 'Note 1' },
    { t: 'Refund rate', f: 'Total refunds ÷ total gross card sales (before refunds) over the 12 months. For example, £500 of refunds on £10,000 of gross sales is 5.0%.', s: `Daily card terminal reports · ${V.windowText(t.card_reports.window)}`, rec: 'pos' },
    { t: 'Recent trend', f: 'The average of the last 3 months ÷ the average of the previous 9. Shown for context only, because a seasonal business can look as if it is growing or shrinking.', s: 'Note 1' },
  ];
}

export const CHIP = { ok: 'ok', warn: 'warn', bad: 'bad', plain: 'plain', '': 'plain' };

function backToBrief() { return '<a href="#brief" class="back-link" data-back-brief>' + icon('left', 12) + 'Back to the brief</a>'; }

export function evidenceView(app) {
  const r = app.result, c = app.application;
  const figs = V.figures(r, c), checks = V.dataChecks(r), hard = V.requirements(r, c), scoredRows = V.scored(r);
  const attention = checks.filter(x => x.result !== 'ok');
  const t = r.trace;
  const notes = noteList(r, c, t);
  const bankByMonth = r.months.map(m => c.bank.transactions.filter(x => x.booking_date.startsWith(m.month)).length);
  const layer = (key, n, title, sub, body) => `<details class="layer" id="ly-${key}" data-layer="${key}"${openLayers.has(key) ? ' open' : ''}><summary><span class="l-n">${n}</span><span><b>${title}</b><span class="meta">${sub}</span></span>${icon('right')}</summary><div class="layer-body">${body}</div></details>`;
  return `<section class="evidence" aria-labelledby="h-evidence">
    <div class="lead"><h2 id="h-evidence">Evidence</h2><p>From the assessment. Opens layer by layer; the brief links straight to the figures and records.</p></div>
    <div class="panel attention"><h3>${attention.length ? icon('warn', 16) : icon('check', 16)}${attention.length ? 'Needs attention' : 'All six data checks are usable'}</h3>
      ${attention.length ? `<ul>${attention.map(x => `<li>${qmark(x.result)}<span><b>${x.name}</b>: ${x.value}${x.records ? ` ${recBtn(x.records)}` : ''}</span></li>`).join('')}</ul><p class="meta">The other ${checks.length - attention.length} data checks are usable.</p>` : ''}</div>
    ${layer('rules', 2, 'Rules and score', 'Three requirements and five scored measures', `
      <div class="panel ev-sec" id="ev-rules" tabindex="-1"><table class="rows stack"><thead><tr><th scope="col">Requirement</th><th scope="col">This application</th><th scope="col">Needs</th><th scope="col">Result</th></tr></thead><tbody>
        ${hard.map(h => `<tr><td class="lead">${h.name}</td><td class="num" data-label="This application">${h.value}${h.exact ? ` · ${h.pass === false ? 'Not met' : 'Met'}${exact(h.exact)}` : ''}</td><td class="k" data-label="Needs">${h.rule}</td><td class="res">${hardMark(h.pass)}</td></tr>`).join('')}
      </tbody></table>
      <table class="rows stack"><thead><tr><th scope="col">Scored measure</th><th scope="col">This application</th><th scope="col">Points available</th><th scope="col" class="n">Points</th></tr></thead><tbody>
        ${scoredRows.map(x => `<tr><td class="lead">${x.name}</td><td class="num" data-label="This application">${x.value}${exact(x.exact)}</td><td class="k" data-label="Points available">${x.bands}</td><td class="n num res">${x.pts === null ? `<span class="result unknown">${icon('clock', 14)}Unknown</span>` : `<b>${x.pts}</b> / ${x.max}`}</td></tr>`).join('')}
        <tr class="total"><td class="lead" colspan="3">Policy score</td><td class="n num res">${r.total === null ? 'Not scored' : `${r.total} / 100 · tier ${r.tier}`}</td></tr>
      </tbody></table><div class="back-row">${backToBrief()}</div></div>`)}
    ${layer('monthly', 2, 'Monthly view', 'Net card sales; operating cash flow against repayments', `
      <div class="charts">
        <div class="panel chart" data-chart="sales"><h3>Net card sales</h3><p class="cap">Gross card sales less refunds, per month</p><div class="plot"></div><div class="tip" role="status"></div></div>
        <div class="panel chart" data-chart="ncf"><h3>Operating cash flow and repayments</h3><p class="cap">Bars: operating cash flow each month. Line: repayments needed.</p><div class="plot"></div><div class="legend"><span><i></i>Operating cash flow</span><span><i class="ref"></i>Existing and new repayments</span></div><div class="tip" role="status"></div></div>
      </div>`)}
    ${layer('quality', 3, 'Data quality and completeness', 'Every data check, and the 12 months record by record', `
      <div class="panel"><table class="rows stack"><thead><tr><th scope="col">Check</th><th scope="col">What we found</th><th scope="col">Needs</th><th scope="col">Result</th></tr></thead><tbody>
        ${checks.map(x => `<tr><td class="lead">${x.name}</td><td data-label="Found">${x.value}${x.records ? `<div>${recBtn(x.records)}</div>` : ''}</td><td class="k" data-label="Needs">${x.rule}</td><td class="res">${qmark(x.result)}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="panel grid-wrap" style="margin-top:12px"><table class="cov"><caption class="sr">Records in each of the 12 months</caption><thead><tr><th scope="col">Records</th>${r.months.map(m => `<th scope="col">${V.monthShort(m.month)}</th>`).join('')}</tr></thead><tbody>
        <tr><th scope="row">Card sales days reported</th>${r.months.map(m => `<td><span class="${m.reported === m.days ? 'full' : m.reported === 0 ? 'none' : 'part'}">${m.reported}/${m.days}</span></td>`).join('')}</tr>
        <tr><th scope="row">Bank transactions<span class="meta">count, for tracing only</span></th>${bankByMonth.map(n => `<td><span class="neutral">${n}</span></td>`).join('')}</tr>
      </tbody></table><div class="cov-key"><span>Card sales: days reported of days in the month.</span><span>The transaction count is not a completeness check; a month with few transactions can be complete. Bank coverage comes from the statement period and opening balance (the bank statements check).</span></div></div>`)}
    ${layer('figures', 3, 'All key figures', 'The ten figures the rules use, each with its formula', `
      <div class="panel figs">${figs.map(f => `<div class="fig${f.unknown ? ' unknown' : ''}" id="fig-${f.fn}" tabindex="-1"><span class="label">${f.label}</span><span class="fig-value">${f.value}</span>${fn(f.fn)}<span class="note">${f.note}</span>${exact(f.exact)}<div class="back-row" hidden>${backToBrief()}</div></div>`).join('')}</div>`)}
    ${layer('notes', 3, 'Notes and records', 'The formula, records and dates behind each figure', `
      <div class="panel notes"><ol>${notes.map((n, i) => `<li id="fn-${i + 1}" tabindex="-1"><span class="t">${n.t}</span><a href="#" class="back" data-back="1">Back to the figure</a><span class="formula">${n.f}</span><span class="src">${n.s}</span>${n.rec ? recBtn(n.rec) : ''}${n.months ? `<details id="fn-${i + 1}-months"><summary>Show the 12 months</summary><table><thead><tr><th scope="col">Month</th><th scope="col" class="n">${n.col}</th></tr></thead><tbody>${n.months.map((v, m) => `<tr><td>${V.monthLabel(r.months[m].month)}</td><td class="n num">${gbp(v, 0)}</td></tr>`).join('')}</tbody></table></details>` : ''}</li>`).join('')}</ol></div>`)}
  </section>`;
}

function traceBlock(rows) {
  return `<div class="panel trace"><h3>Where these records come from</h3><dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></div>`;
}
const keyList = (label, keys, format = k => esc(k)) => (keys.length
  ? `<details class="keys"><summary>${label} (${keys.length})</summary><p>${keys.map(format).join(', ')}</p></details>` : '');

export function recordsView(view, app, month) {
  const c = app.application, r = app.result, t = r.trace;
  const pos = new Map(c.pos_days.map(d => [d.business_date, d]));
  const tx = new Map(c.bank.transactions.map(x => [x.bank_tx_id, x]));
  if (view === 'pos') {
    const f4 = r.features.F4;
    return { title: 'Card sales records', scope: 'Daily card terminal reports. Amounts in pounds. A day with no report is missing, not zero.', body: `
    ${stats([['Gross card sales', gbp(r.sales.gross_total)], ['Refunds', gbp(r.sales.refund_total)], ['Net card sales', gbp(r.sales.net_total)], ['Refund rate', percentText(f4, V.THRESHOLDS.refunds)]])}
    <p>${r.features.F1 === null ? `Card sales are reported for ${r.checks.Q1.reported_days} of ${r.checks.Q1.window_days} days, so average monthly net card sales and the refund rate are unknown. Totals here cover the reported days only; no rule uses them.` : `Average monthly net card sales: ${gbp(r.sales.net_total)} ÷ 12 = ${gbp(r.features.F1)}. Refund rate: ${gbp(r.sales.refund_total)} of refunds ÷ ${gbp(r.sales.gross_total)} of gross sales = ${percentText(f4, V.THRESHOLDS.refunds, 2)}.`}</p>
    ${traceBlock([['Records', 'Daily card terminal reports, one per business date'], ['Dates', V.windowText(t.card_reports.window)], ['Condition', 'Every reported day in the 12 months, open or closed'], ['Used', `${t.card_reports.used.length} days`], ['Missing', `${t.card_reports.missing.length} days`]])}
    <div class="panel"><table class="rows stack"><thead><tr><th scope="col">Month</th><th scope="col" class="n">Days reported</th><th scope="col" class="n">Gross sales</th><th scope="col" class="n">Refunds</th><th scope="col" class="n">Net sales</th><th scope="col"><span class="sr">Daily records</span></th></tr></thead><tbody>
    ${r.months.map((x, i) => `<tr${x.reported ? '' : ' class="out"'}><td class="lead">${V.monthLabel(x.month)}</td><td class="n num" data-label="Days reported">${x.reported} of ${x.days}</td><td class="n num" data-label="Gross sales">${x.reported ? gbp(x.gross) : '—'}</td><td class="n num" data-label="Refunds">${x.reported ? gbp(x.refunds) : '—'}</td><td class="n num" data-label="Net sales">${x.reported ? gbp(x.net) : 'Not reported'}</td><td class="res"><button type="button" class="link-btn" data-dr="day" data-m="${i}">Days</button></td></tr>`).join('')}
    </tbody></table></div>
    ${keyList('Missing days', t.card_reports.missing, k => V.dateLabel(k))}
    <p class="fine">${t.card_reports.support.length ? `Reports for ${t.card_reports.support.length} days outside the 12 months also exist (${V.dateLabel(t.card_reports.support[0])} to ${V.dateLabel(t.card_reports.support.at(-1))}). They are used only to check the settlements that cross the start and end of the 12 months, and are not counted here.` : ''}</p>` };
  }
  if (view === 'day') {
    const m = r.months[month].month;
    const days = [...t.card_reports.used, ...t.card_reports.missing].filter(k => k.startsWith(m)).sort();
    return { title: `Card sales, ${V.monthLabel(m)}`, scope: `Daily card terminal reports for ${V.monthLong(m)}, keyed by business date. Amounts in pounds.`, body: `
    <div class="tool-row"><button type="button" class="link-btn" data-dr="pos">${icon('left', 12)} All months</button></div>
    <div class="panel"><table class="rows stack"><thead><tr><th scope="col">Date</th><th scope="col">Report</th><th scope="col" class="n">Gross sales</th><th scope="col" class="n">Refunds</th><th scope="col" class="n">Net sales</th></tr></thead><tbody>
    ${days.map(k => { const d = pos.get(k), got = t.card_reports.used.includes(k); return `<tr${got ? '' : ' class="out"'}><td class="lead">${V.dateLabel(k, { weekday: true })}</td><td class="res">${got ? (d.status === 'closed' ? 'Closed' : 'Received') : 'No report'}</td><td class="n num" data-label="Gross sales">${got ? gbp(d.gross_sales) : '—'}</td><td class="n num" data-label="Refunds">${got ? gbp(d.refunds) : '—'}</td><td class="n num" data-label="Net sales">${got ? gbp(d.gross_sales - d.refunds) : '—'}</td></tr>`; }).join('')}
    </tbody></table></div>` };
  }
  if (view === 'settlements') {
    const q = r.checks.Q3, list = r.settlements.filter(s => !filter.diffOnly || (s.used && (s.difference !== 0 || s.credits.length !== 1)));
    const flagged = r.settlements.filter(s => s.used && (s.difference !== 0 || s.credits.length !== 1)).length;
    return { title: 'Settlements and bank receipts', scope: 'Weekly card settlements matched to bank credits by settlement reference. Amounts in pounds.', body: `
    ${stats([['Paid in the 12 months', String(q.count)], ['Net settled', gbp(q.settled_total)], ['Differences', gbp(q.difference_total)], ['Share of amount settled', percentText(q.ratio, V.THRESHOLDS.settlement, 2)]])}
    ${traceBlock([['Records', 'Weekly settlements, by settlement reference; bank credits, by transaction reference'], ['Dates', V.windowText(t.settlements.window)], ['Condition', 'Each settlement paid in the 12 months is matched to the card settlement credit with the same reference, booked before the application date; a settlement paid in more than one credit needs review'], ['Used', `${t.settlements.used.length} settlements`], ['Not used', `${t.settlements.not_used.length} outside the 12 months`]])}
    ${flagged ? `<div class="tool-row"><button type="button" class="chip" data-diffonly aria-pressed="${filter.diffOnly}">Only differences <span class="count">${flagged}</span></button></div>` : ''}
    <div class="panel"><table class="rows stack"><thead><tr><th scope="col">Settlement and sales week</th><th scope="col">Paid</th><th scope="col" class="n">Net settled</th><th scope="col" class="n">Bank credit</th><th scope="col" class="n">Difference</th><th scope="col">Result</th></tr></thead><tbody>
    ${list.map(s => { const bad = s.used && (s.difference !== 0 || s.credits.length !== 1), cls = !s.used ? 'out' : bad ? 'diff' : '';
      const res = !s.used ? 'Not used' : s.credits.length > 1 ? `<span class="q warn">${icon('warn', 14)}More than one credit</span>` : s.difference ? `<span class="q warn">${icon('warn', 14)}Difference</span>` : `<span class="q ok">${icon('check', 14)}Matched</span>`;
      return `<tr${cls ? ` class="${cls}"` : ''}><td class="lead nw">${esc(s.settlement_id)}<span class="id">${V.dateLabel(s.period_start, { year: false })} – ${V.dateLabel(s.period_end)}</span></td><td class="nw" data-label="Paid">${V.dateLabel(s.payout_date)}${s.used ? '' : s.side === 'after' ? ', after the 12 months' : ', before the 12 months'}</td><td class="n num" data-label="Net settled">${gbp(s.net)}</td><td class="n num" data-label="Bank credit">${s.used ? `${gbp(s.received)}${s.credits.map(id => `<span class="id">${esc(id)}</span>`).join('') || '<span class="id">none found</span>'}` : '—'}</td><td class="n num" data-label="Difference">${s.used ? gbp(s.difference) : '—'}</td><td class="res">${res}</td></tr>`; }).join('')}
    </tbody></table></div>` };
  }
  if (view === 'cashflow') {
    const twelve = r.features.F5.mul(Frac.of(12));
    const rows = r.cash_flow.categories.filter(x => x.records.length);
    return { title: 'Operating cash flow records', scope: 'Business bank account. Totals for the 12 months, in pounds.', body: `
    ${traceBlock([['Records', 'Bank transactions, by transaction reference'], ['Dates', V.windowText(t.cash_flow.window)], ['Condition', `Included: ${t.cash_flow.condition.categories.map(k => V.CATEGORY[k][0].toLowerCase()).join(', ')}. Left out: ${t.cash_flow.condition.left_out.map(k => V.CATEGORY[k][0].toLowerCase()).join(', ')}`]])}
    <div class="panel"><table class="rows stack"><thead><tr><th scope="col">Category</th><th scope="col" class="n">12-month total</th><th scope="col">Why</th><th scope="col">Operating cash flow</th></tr></thead><tbody>
    ${rows.map(x => `<tr${x.included ? '' : ' class="out"'}><td class="lead">${V.CATEGORY[x.category][0]}<span class="id">${x.records.length} records</span></td><td class="n num" data-label="12-month total">${gbp(x.total)}</td><td class="k" data-label="Why">${V.CATEGORY[x.category][1]}</td><td class="res">${x.included ? 'Included' : 'Left out'}</td></tr>`).join('')}
    <tr class="total"><td class="lead">Operating cash flow</td><td class="n num" data-label="12-month total">${gbp(twelve)}</td><td class="k" data-label="A month">${gbp(twelve)} ÷ 12 = ${gbp(r.features.F5)}</td><td class="res"></td></tr>
    </tbody></table></div>
    ${rows.map(x => keyList(`${V.CATEGORY[x.category][0]}: records`, x.records, id => `${esc(id)} (${V.dateLabel(tx.get(id).booking_date)}, ${gbp(tx.get(id).amount)})`)).join('')}
    <p class="fine">Card sales are not added as well: the settlements received are those same sales, after refunds and fees.</p>` };
  }
  if (view === 'debts') {
    const q5 = r.checks.Q5;
    return { title: 'Existing debts', scope: 'Debts declared in the application, and repayments to existing lenders seen in the bank. Amounts in pounds a month.', body: `
    ${stats([['Declared', gbp(q5.declared)], ['Seen in the bank', gbp(q5.observed)], ['Difference', q5.relative === null ? '—' : `${percentText(q5.relative, V.THRESHOLDS.debt)} of declared`], ['Used', gbp(r.features.F6)]])}
    ${traceBlock([['Records', 'Declared debts, by debt reference; bank transactions, by transaction reference'], ['Dates', V.windowText(t.debts.window)], ['Condition', 'Bank payments categorised as repayments to existing lenders']])}
    <h3>Declared in the application</h3>
    <div class="panel"><table class="rows stack"><thead><tr><th scope="col">Debt</th><th scope="col">Months left</th><th scope="col" class="n">Monthly payment</th></tr></thead><tbody>
    ${c.debts.map(x => `<tr><td class="lead">${esc(x.kind)}<span class="id">${esc(x.debt_id)}</span></td><td data-label="Months left">${x.remaining_months ?? 'Revolving'}</td><td class="n num res">${gbp(x.monthly_payment)}</td></tr>`).join('')}
    <tr class="total"><td class="lead" colspan="2">Total declared</td><td class="n num res">${gbp(q5.declared)}</td></tr></tbody></table></div>
    <h3>Seen in the bank</h3>
    <div class="panel"><table class="rows stack"><thead><tr><th scope="col">Month</th><th scope="col" class="n">Repayments to existing lenders</th></tr></thead><tbody>
    ${r.debts_seen.months.map(x => `<tr><td class="lead">${V.monthLabel(x.month)}</td><td class="n num res">${gbp(x.total)}</td></tr>`).join('')}
    <tr class="total"><td class="lead">Average</td><td class="n num res">${gbp(q5.observed)}</td></tr></tbody></table></div>
    ${keyList('Bank records', t.debts.observed, id => `${esc(id)} (${V.dateLabel(tx.get(id).booking_date)}, ${gbp(tx.get(id).amount)})`)}
    <p class="fine">The difference is measured against the declared total and may be up to 10%. If nothing is declared, the check passes only when the bank shows no repayments either. The higher of the two amounts is used, to stay on the cautious side.</p>` };
  }
  if (view === 'monthend') {
    const q4 = r.checks.Q4, src = t.month_end.source, agree = q4.months.filter(m => m.agrees).length;
    return { title: 'Month-end balances', scope: 'Each month-end balance given in the bank statements, against the balance rebuilt from the transactions. Amounts in pounds.', body: `
    ${stats([['Months that agree', `${agree} of ${q4.months.length}`], ['Opening balance', gbp(src.opening_balance)], ['At the end of', V.dateLabel(src.opening_balance_date)]])}
    ${traceBlock([['Records', 'Month-end balances from the bank statements; bank transactions, by transaction reference'], ['Dates', V.windowText(t.month_end.window)], ['Condition', 'Every transaction booked in the 12 months, whatever its category'], ['Balance source', `Each rebuilt balance is the opening balance of ${gbp(src.opening_balance)} at the end of ${V.dateLabel(src.opening_balance_date)}, plus every transaction booked up to the last day of that month`]])}
    <div class="panel"><table class="rows stack"><thead><tr><th scope="col">Month</th><th scope="col" class="n">From the statement</th><th scope="col" class="n">Rebuilt</th><th scope="col" class="n">Difference</th><th scope="col">Result</th></tr></thead><tbody>
    ${q4.months.map(m => `<tr${m.agrees ? '' : ' class="diff"'}><td class="lead">${V.monthLabel(m.month)}<span class="id">${m.transactions.length} transactions</span></td><td class="n num" data-label="From the statement">${m.stated === null ? 'Not given' : gbp(m.stated)}</td><td class="n num" data-label="Rebuilt">${gbp(m.rebuilt)}</td><td class="n num" data-label="Difference">${m.difference === null ? '—' : gbp(m.difference)}</td><td class="res">${m.agrees ? `<span class="q ok">${icon('check', 14)}Agrees</span>` : `<span class="q warn">${icon('warn', 14)}Does not agree</span>`}</td></tr>`).join('')}
    </tbody></table></div>
    ${q4.months.map(m => keyList(`${V.monthLabel(m.month)}: transactions`, m.transactions)).join('')}
    <p class="fine">The lowest balance used for the cash buffer is in note 7, with its own records.</p>` };
  }
  if (view === 'balances') {
    const src = t.balance.source, lowest = [...r.balances].sort((a, b) => a.balance - b.balance || (a.date < b.date ? -1 : 1)).slice(0, 8);
    return { title: 'End-of-day balances', scope: `Business bank account, ${r.balances.length} days. Amounts in pounds.`, body: `
    ${stats([['Lowest balance', gbp(src.lowest_balance)], ['On', V.dateLabel(src.lowest_day)], ['Monthly repayments', gbp(r.need)], ['Cash buffer', ratioText(r.features.F9, V.THRESHOLDS.buffer)]])}
    ${traceBlock([['Records', 'Bank transactions, by transaction reference, and the opening balance'], ['Dates', V.windowText(t.balance.window)], ['Balance source', `Opening balance ${gbp(src.opening_balance)} at the end of ${V.dateLabel(src.opening_balance_date)}, plus ${src.transactions.length} transactions booked up to ${V.dateLabel(src.lowest_day)}, gives ${gbp(src.lowest_balance)}`]])}
    <h3>The 8 lowest days</h3>
    <div class="panel"><table class="rows stack"><thead><tr><th scope="col">Date</th><th scope="col" class="n">End-of-day balance</th></tr></thead><tbody>
    ${lowest.map(x => `<tr${x.date === src.lowest_day ? ' class="pick"' : ''}><td class="lead">${V.dateLabel(x.date, { weekday: true })}${x.date === src.lowest_day ? ' · lowest' : ''}</td><td class="n num res">${gbp(x.balance)}</td></tr>`).join('')}
    </tbody></table></div>
    ${keyList(`Transactions up to ${V.dateLabel(src.lowest_day)}`, src.transactions)}` };
  }
  return null;
}

export function drawCharts(app) {
  const r = app.result, labels = r.months.map(x => V.monthShort(x.month));
  document.querySelectorAll('.chart').forEach(box => {
    const isSales = box.dataset.chart === 'sales', plot = box.querySelector('.plot');
    const vals = isSales ? r.months.map(x => (x.reported ? x.net : null)) : r.cash_flow.monthly;
    if (!vals) { plot.innerHTML = '<p class="cap">Unknown: needs bank statements for the 12 months.</p>'; return; }
    plot.innerHTML = barChart(isSales ? { id: 'c-sales', W: plot.clientWidth, values: vals, labels, valueLabel: 'Net card sales' }
      : { id: 'c-ncf', W: plot.clientWidth, values: vals, labels, ref: toNumber(r.need), refLabel: `Repayments ${gbp(r.need, 0)}`, valueLabel: 'Operating cash flow' });
    const svg = box.querySelector('svg'), tip = box.querySelector('.tip');
    const show = i => {
      svg.querySelectorAll('.bar').forEach(b => b.classList.toggle('hot', b.dataset.i === String(i)));
      const rect = svg.querySelector(`.hit[data-i="${i}"]`).getBoundingClientRect(), br = box.getBoundingClientRect();
      const partial = isSales && r.months[i].reported && r.months[i].reported < r.months[i].days ? ` (${r.months[i].reported} of ${r.months[i].days} days reported)` : '';
      tip.textContent = `${V.monthLabel(r.months[i].month)}: ${vals[i] === null ? 'not reported' : gbp(vals[i], 0)}${partial}`;
      tip.style.left = Math.min(Math.max(rect.left - br.left + rect.width / 2 - 60, 8), br.width - 160) + 'px';
      tip.style.top = (rect.top - br.top + 14) + 'px';
      tip.classList.add('on');
    };
    const hide = () => { tip.classList.remove('on'); svg.querySelectorAll('.bar').forEach(b => b.classList.remove('hot')); };
    svg.querySelectorAll('.hit').forEach(hit => hit.addEventListener('mouseenter', () => show(+hit.dataset.i)));
    svg.addEventListener('mouseleave', hide);
    svg.setAttribute('tabindex', '0');
    let k = -1;
    svg.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); k = Math.max(0, Math.min(11, k + (e.key === 'ArrowRight' ? 1 : -1))); show(k); }
      if (e.key === 'Escape') hide();
    });
    svg.addEventListener('blur', hide);
  });
}
