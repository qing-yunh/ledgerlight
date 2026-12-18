
import { AMOUNT_RANGE, LAST_INTAKE_DATE, MONTHLY_RATE_TEXT, START_DATE, TERM_RANGE } from '../lender/model.mjs';
import { isIsoDate } from '../engine/dates.mjs';
import { interestText } from './review-logic.mjs';
import { missDate, moveImpact } from './loan-logic.mjs';
import { arrearsOn } from '../engine/loan.mjs';
import { applicationStatus } from '../lender/v3/status.mjs';
import { createWorkbench, loadContext } from './session.mjs';
import { autoSettingNeeded, businesses, linksHtml, nextInstalment, pastIntakeNote, queueOf } from './rows.mjs';
import { ICON, badge, esc, fmtDate, focusOn, gbp, money, openPreview, plural, problem, recWords, result } from './ui.mjs';
import { renderPage } from './pages.mjs';
import { leaveAppPage, supplyFlow } from './review.mjs';
import { leavePayout } from './loan-pages.mjs';
import { autoMisses, statusSummary } from './guidance.mjs';
import { flowOf } from './flow.mjs';
import { leaveReadOnly, readOnlyPage } from './readonly.mjs';
import { guideActive, guidePage, panelHtml } from './guide.mjs';
import { shopSvg } from './home-art.mjs';

const $ = sel => document.querySelector(sel);
const view = $('#view');
let W = null;
let flash = '';
let flashFocus = false;
let flashShown = false;

const announce = text => { const a = $('#announce'); a.textContent = ''; setTimeout(() => { a.textContent = text; }, 30); };
export const setFlash = (html, focus = true) => { flash = html; flashFocus = focus; flashShown = false; };
const takeFlash = () => { if (flash) flashShown = true; return flash ? `<div class="page-note js-flash">${flash}</div>` : ''; };

export const humanise = message => String(message).replace(/(\d+)p\b/g, (_, p) => money(Number(p)));

function header() {
  const cur = W.current;
  const practice = W.inPractice();
  $('#scen-btn span').textContent = practice ? '' : 'Scenario';
  $('#scen-btn span').hidden = practice;
  $('#scen-label').textContent = practice ? 'Guided practice' : cur ? (cur.readOnly ? `Earlier ${cur.slot} · read only` : `${cur.slot} of 3`) : 'none open';
  $('#scen-btn').setAttribute('aria-label', practice ? 'Guided practice, separate from your workbench. Switch to a scenario' : cur ? (cur.readOnly ? `Earlier scenario ${cur.slot}, read only. Switch or manage scenarios` : `Scenario ${cur.slot} of 3. Switch or manage scenarios`) : 'No scenario open. Start or choose a scenario');
  const s = W.state(), old = W.oldState();
  $('#clock-label').textContent = s ? fmtDate(s.clock) : old ? fmtDate(old.clock) : '—';
  $('#clock-btn').setAttribute('aria-label', s ? `Simulated date ${fmtDate(s.clock)}. Move the date` : old ? `Simulated date ${fmtDate(old.clock)}. An earlier scenario is read only: the date can't move` : 'Simulated date: no scenario open');
  $('#sim-btn').title = old ? 'An earlier scenario is read only: nothing can be simulated in it' : '';
  $('#clock-btn').disabled = !s;
  $('#sim-btn').disabled = !s;
  const route = (location.hash || '#/').slice(2).split('/')[0];
  document.querySelectorAll('.nav a').forEach(a => {
    const here = a.dataset.nav === (['app', 'payout', 'loan', 'scenarios', 'end'].includes(route) ? 'queue' : route);
    if (here) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

function noticeHtml() {
  const n = W.notice;
  if (!n) return '';
  W.notice = null;
  const scen = n.name ? `scenario ${n.name.slice(-1)}` : 'this scenario';
  if (n.kind === 'deleted_elsewhere' || n.kind === 'gone') {
    return problem('Scenario deleted in another tab', { reason: `Nothing more can be saved to ${scen}. Your other scenarios are unchanged.`, next: 'Choose a scenario.' },
      '<a class="btn btn-quiet btn-sm" href="#/scenarios">Choose a scenario</a>', 'bad');
  }
  if (n.kind === 'replaced_elsewhere') {
    return problem('Scenario replaced in another tab', { reason: 'Nothing from this page was saved.', next: 'Check the scenarios before continuing.' },
      '<a class="btn btn-quiet btn-sm" href="#/scenarios">Back to scenarios</a>', 'bad');
  }
  if (n.kind === 'closed_elsewhere') {
    return problem('Scenario changed in another page', { reason: 'This page cannot save until it is reloaded.', input: 'Unsaved text stays on this page until you reload.', next: 'Reload the page.' },
      '<button type="button" class="btn btn-quiet btn-sm" data-act="reload">Reload the page</button>', 'warn');
  }
  return '';
}

function noticeInPlace(page) {
  const html = noticeHtml();
  if (!html) return;
  page.querySelector(':scope > .js-notice')?.remove();
  page.insertAdjacentHTML('afterbegin', `<div class="page-note js-notice">${html}</div>`);
  announce(page.querySelector(':scope > .js-notice b')?.textContent ?? 'This scenario changed elsewhere');
}

function afterReloadHtml() {
  const list = W.afterReload;
  if (!list.length) return '';
  W.afterReload = [];
  const words = { saved_before_reload: 'was saved before the page reloaded', not_saved: 'was not saved', can_retry: 'was not saved; it can be sent again', not_in_this_workspace: 'does not belong to this scenario and was not saved' };
  return `<div class="page-note">${problem('Actions in progress when the page reloaded', { partial: true,
    saved: list.filter(x => x.outcome === 'saved_before_reload').map(x => esc(x.command.type.replaceAll('_', ' '))).join(', ') || 'Nothing extra.',
    notSaved: list.filter(x => x.outcome !== 'saved_before_reload').map(x => `${esc(x.command.type.replaceAll('_', ' '))} ${words[x.outcome]}`).join('; ') || 'Nothing.',
    next: 'Check the work queue and repeat anything not saved.' }, '', 'warn')}</div>`;
}

function home() {
  const s = W.state();
  return s ? homeOpen(s) : homeFirst();
}

const CAPABILITIES = [
  ['Assess risk', 'Check a year of sales, settlements and bank data against lending policy.',
    '<path d="M4 19V5M4 19h16M8 15l3-4 3 2 5-6"/>'],
  ['Decide', 'Approve eligible cases automatically. Review the rest and set terms.',
    '<path d="M9 12l2 2 4-4"/><path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z"/>'],
  ['Manage loans', 'Track offers, pay out loans and follow each monthly instalment.',
    '<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'],
  ['Manage arrears', 'See what’s overdue and apply catch-up payments to the oldest instalment first. No late fees or default interest.',
    '<path d="M12 8v5M12 16.5v.5"/><path d="M10.3 3.9L2.6 17.5A2 2 0 004.3 20.5h15.4a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"/>'],
];
const icon = d => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

function homeFirst() {
  const ro = W.readOnly() ? `<p class="h-note">Earlier scenario ${esc(String(W.current.slot))} is open, read only. New features need a new scenario. <a href="#/scenarios">Scenarios</a></p>` : '';
  return `<section class="masthead h-hero" aria-labelledby="h-intro">
    <div class="wrap">
      <div>
        <p class="h-kicker">UK business lending</p>
        <h1 id="h-intro">SME lending &amp; <br>credit decisioning</h1>
        <p class="h-lede">Review trading data, decide which loans to approve and track repayments across your portfolio.</p>
        <div class="h-acts"><a class="btn btn-primary" href="#/queue">Open work queue <span aria-hidden="true">→</span></a><a class="btn btn-ghost-dark" href="#/guide">Start walkthrough</a></div>
      </div>
      <figure class="h-art">${shopSvg('0 0 560 330', 'Kestrel Row Grocers, a corner shop in a brick terrace, with a striped awning, produce in the windows and a red post box on the pavement')}
        <figcaption><span><b>Kestrel Row Grocers</b> · Sample case</span><span class="amt">£25,000 · 18 months</span></figcaption></figure>
    </div>
  </section>
  <main><div class="wrap h-page">
    ${takeFlash()}${ro}
    <section class="h-sec" aria-labelledby="cap-title">
      <h2 id="cap-title" class="h-label">Lending workflow</h2>
      <ul class="h-caps">${CAPABILITIES.map(([t, d, i]) => `<li>${icon(i)}<h3>${t}</h3><p>${d}</p></li>`).join('')}</ul>
    </section>
    <section class="h-sec h-case" aria-labelledby="case-title">
      <p class="h-label">Sample case</p>
      <h2 id="case-title">Two retailers, two different routes</h2>
      <p class="h-sub">Kestrel Row needs new chilled cabinets. Saltmarsh is stocking up for Christmas.</p>
      <div class="panel h-cases-wrap"><table class="h-cases">
        <thead><tr><th scope="col">Applicant</th><th scope="col">Request</th><th scope="col">Score</th><th scope="col">Stress cover</th><th scope="col">Outcome</th></tr></thead>
        <tbody>
          <tr><th scope="row">Kestrel Row Grocers<span class="sub">Grocery · chilled display cabinets</span><span class="m-sum">£25,000 · 18 months · score 90 (A) · stress cover 1.45×</span></th><td class="c-req"><b>£25,000</b><span class="sub">18 months</span></td><td class="c-num">90 / 100<span class="sub">Tier A</span></td><td class="c-num">1.45×<span class="sub">Minimum 1.20×</span></td><td class="c-out"><span class="badge b-ok">Auto-approved</span></td></tr>
          <tr><th scope="row">Saltmarsh Gift Co.<span class="sub">Gifts and homeware · Christmas stock</span><span class="m-sum">£30,000 · 24 months · score 50 (B) · stress cover 0.87×</span></th><td class="c-req"><b>£30,000</b><span class="sub">24 months</span></td><td class="c-num">50 / 100<span class="sub">Tier B</span></td><td class="c-num">0.87×<span class="sub">Minimum 1.20×</span></td><td class="c-out"><span class="badge b-warn">Manual review</span></td></tr>
        </tbody></table></div>
      <p class="h-why"><b>Why manual review?</b> Saltmarsh falls short on four checks. Its £30,000 request exceeds the £25,000 limit and stress cover is below 1.20×. At £15,000 over 24 months, the engine recommends approval.</p>
      <h3 class="h-life-title">Kestrel Row · From application to arrears</h3>
      <ol class="h-life">
        <li><span class="n">Assess</span><b>Score 90 / 100 · tier A</b><span>Stress cover 1.45×</span></li>
        <li><span class="n">Decide</span><b>Auto-approved</b><span>Offer valid until 29 Oct 2026</span></li>
        <li><span class="n">Pay out</span><b>17 × £1,559.62 + £1,559.60</b><span>£28,073.14 repayable over 18 months</span></li>
        <li><span class="n">Arrears</span><b>2 missed · £3,119.24 overdue</b><span>31 days past due</span><div class="h-bars" aria-hidden="true" title="Instalments 1 and 2 overdue; 3 to 18 not yet due">${'<i class="od"></i>'.repeat(2)}${'<i></i>'.repeat(16)}</div></li>
      </ol>
    </section>
    <section class="h-sec" aria-labelledby="g-title">
      <div class="h-sec-head"><h2 id="g-title">Guided walkthroughs</h2><span class="meta">Practice is separate from your work queue.</span></div>
      <div class="h-walks">
        <a class="panel h-walk" href="#/guide/lifecycle">${icon('<path d="M8 4h11v16H5V7z"/><path d="M8 4v3H5M9 12h6M9 16h4"/>')}<b>From application to repayment</b><span>An automatic approval, the payout and all 18 repayments.</span></a>
        <a class="panel h-walk" href="#/guide/missed">${icon('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M12 13v3M12 18.5v.5"/>')}<b>When a payment is missed</b><span>Two missed instalments, the arrears and the catch-up payments.</span></a>
      </div>
    </section>
  </div></main>`;
}

const canReceive = s => s.clock <= LAST_INTAKE_DATE && businesses(W.ctx, s).some(b => b.can);

const nextStep = who => (who ? `Next step: <b>${esc(who)}</b>` : 'No further action required');

const GROUP_BADGE = { needs_decision: 'b-warn', information_received: 'b-warn', round2_decision: 'b-warn', waiting_information: 'b-wait', waiting_business: 'b-wait', ready_to_pay_out: 'b-ok', repaying: 'b-ok', closed: 'b-na' };
const HOME_ROWS = 6;

function homeOpen(s) {
  const q = queueOf(W.ctx, s, W.events());
  const closed = s.clock > LAST_INTAKE_DATE;
  const live = q.groups.filter(g => g.rows.length);
  const overdue = (live.find(g => g.id === 'repaying')?.rows ?? []).filter(r => /overdue/.test(r.task)).length;
  const can = canReceive(s);
  const chips = [...live.filter(g => g.id !== 'closed').map(g => (g.id === 'repaying' && overdue
      ? `<span class="warn"><b>${g.rows.length}</b> repaying (${overdue} overdue)</span>` : `<span><b>${g.rows.length}</b> ${esc(g.title.toLowerCase())}</span>`)),
    `<span${closed ? ' class="warn"' : ''}>${closed ? `Applications closed on ${fmtDate(LAST_INTAKE_DATE)}` : `Applications close ${fmtDate(LAST_INTAKE_DATE)}`}</span>`,
    ...(!closed && !can ? ['<span data-intake="none">No business can apply now</span>'] : [])];
  const rows = live.flatMap(g => g.rows.map(r => ({ ...r, group: g }))), shown = rows.slice(0, HOME_ROWS);
  const isOverdue = r => r.group.id === 'repaying' && /overdue/.test(r.task);
  const badgeOf = r => `<span class="badge ${isOverdue(r) ? 'b-bad' : GROUP_BADGE[r.group.id]}">${isOverdue(r) ? 'Overdue' : esc(r.group.title)}</span>`;
  const taskOf = r => (isOverdue(r) ? esc(r.task.replace(/^.*overdue (\d+) (days?)$/, '$1 $2 past due')) : r.task === r.group.title ? '' : esc(r.task));
  const row = r => `<div class="row"><div class="company"><i aria-hidden="true">${esc(r.mono)}</i><b>${esc(r.name)}</b><span class="sub">${esc(r.id)} · ${esc(r.purpose)}</span></div><div class="c-req"><b>${esc(r.request)}</b></div>
    <div class="h-next">${badgeOf(r)}<span class="actiontext">${taskOf(r)}</span>${r.sub ? `<span class="sub">${esc(r.sub)}</span>` : ''}${linksHtml(r.links)}</div><a class="btn btn-quiet btn-sm" href="${r.href}" aria-label="Open ${esc(r.name)}, ${esc(r.id)}">Open <span aria-hidden="true">↗</span></a></div>`;
  const receive = can && rows.length ? '<button type="button" class="btn btn-ghost-dark" data-act="sim">Receive application</button>' : '';
  return `<section class="masthead h-now" aria-labelledby="h-intro">
    <div class="wrap">
      <div>
        <p class="h-kicker">${esc(W.label())} · ${fmtDate(s.clock)}</p>
        <h1 id="h-intro">Current work</h1>
        <div class="h-chips">${rows.length ? chips.join('') : `<span>No applications yet</span>${chips.slice(-(!closed && !can ? 2 : 1)).join('')}`}</div>
      </div>
      <div class="h-acts"><a class="btn btn-primary" href="#/queue">Open work queue <span aria-hidden="true">→</span></a>${receive}</div>
    </div>
  </section>
  <main><div class="wrap h-page">
    ${takeFlash()}
    ${rows.length ? `<section class="h-sec" aria-labelledby="w-title"><div class="h-sec-head"><h2 id="w-title">Applications and loans</h2><a href="#/queue">${rows.length > HOME_ROWS ? `All ${rows.length} in the work queue` : 'Work queue'}</a></div>
      <div class="panel h-work"><div class="hd"><span>Business</span><span>Request</span><span>Status and next step</span><span></span></div>${shown.map(row).join('')}</div></section>`
    : `<section class="h-sec"><div class="panel h-empty"><p>${closed ? `No applications in this scenario. Applications closed on ${fmtDate(LAST_INTAKE_DATE)}.` : 'No applications in this scenario yet.'}</p>${can ? '<button type="button" class="btn btn-primary" data-act="sim">Receive application</button>' : ''}</div></section>`}
    <section class="h-sec" aria-label="Sample case"><div class="h-case-strip">${shopSvg('110 20 400 290')}
      <p><b>Guided walkthroughs</b>Follow a loan to repayment or work through a missed payment in a separate practice scenario.</p>
      <a class="btn btn-ghost-dark btn-sm" href="#/guide">Start walkthrough</a></div></section>
  </div></main>`;
}

const PLUS = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const QHEAD = '<colgroup><col style="width:32%"><col style="width:16%"><col style="width:18%"><col></colgroup><thead><tr><th scope="col">Applicant</th><th scope="col">Request</th><th scope="col">Engine</th><th scope="col">Next step</th></tr></thead>';

function notOpenedHtml() {
  const n = W.notOpened, x = n && W.listing.find(e => e.name === n.name && e.status !== 'scenario');
  if (!x) return '';
  const label = x.name === 'ledgerlight-practice' ? 'The practice storage' : `Scenario ${x.name.slice(-1)}`;
  const why = {
    newer: 'It was made by a later version of Ledgerlight.', unknown_structure: 'Its structure is not one this version knows.', no_meta: 'It has no scenario record.',
    damaged_meta: 'Its scenario record is damaged.', deleting: 'It is being deleted.', error: 'This browser could not read it.',
    unreadable: x.reason === 'version' ? 'It was made under other rules or data.' : 'Its records are damaged.',
  }[x.status] ?? 'It can\'t be read here.';
  return problem(`${label} can't be opened`, { reason: `${why} It is unchanged; no other scenario was opened instead.`, next: 'Choose a scenario.' }, '<a class="btn btn-quiet btn-sm" href="#/scenarios">Choose a scenario</a>', 'warn');
}

function noScenario() {
  const free = W.firstFreeSlot();
  return `<main><div class="wrap">
    ${takeFlash()}${noticeHtml()}${notOpenedHtml()}
    <h1 style="margin-top:6px">Work queue</h1>
    <section class="panel empty-q" aria-labelledby="h-none">
      <h2 id="h-none">No scenario open</h2>
      <p>Each scenario has its own date and records, starting on 15 Oct 2026. Up to 3 per browser.</p>
      <div class="acts" style="display:flex;gap:8px;flex-wrap:wrap">${free ? `<button type="button" class="btn btn-primary" data-act="create" data-slot="${free}">Start a scenario</button>` : ''}<a class="btn btn-quiet" href="#/scenarios">Scenarios</a></div>
    </section>
  </div></main>`;
}

function emptyScenario(s) {
  const biz = businesses(W.ctx, s);
  if (s.clock > LAST_INTAKE_DATE) return closedEmptyScenario(s, biz);
  return `<main><div class="wrap">
    ${takeFlash()}${noticeHtml()}${afterReloadHtml()}
    <h1 style="margin-top:6px">Work queue</h1>
    <p class="meta" style="margin-top:4px;font-size:var(--s0)">${W.label()} · ${fmtDate(s.clock)} · applications accepted until <b>${fmtDate(LAST_INTAKE_DATE)}</b> · data to 14 Oct 2026</p>
    ${autoBar(s.auto_approval ?? null, true)}
    <section class="panel empty-q" aria-labelledby="h-empty">
      <h2 id="h-empty">No applications yet</h2>
      <ul class="bizlist">${biz.map(b => `<li><span class="mono" aria-hidden="true">${esc(b.mono)}</span><span><b>${esc(b.name)}</b><span class="meta">${esc(b.sector)} · ${b.can ? 'can apply' : esc(b.why)}</span></span></li>`).join('')}</ul>
      <div class="acts"><button type="button" class="btn btn-primary" data-act="sim">Receive an application</button></div>
    </section>
  </div></main>`;
}

function closedEmptyScenario(s, biz) {
  return `<main><div class="wrap">
    ${takeFlash()}${noticeHtml()}${afterReloadHtml()}
    <h1 style="margin-top:6px">Work queue</h1>
    <p class="meta" style="margin-top:4px;font-size:var(--s0)">${W.label()} · ${fmtDate(s.clock)} · applications closed on <b>${fmtDate(LAST_INTAKE_DATE)}</b></p>
    <section class="panel empty-q" aria-labelledby="h-empty" data-intake="closed">
      <h2 id="h-empty">Applications closed</h2>
      <p>No applications can be received in this scenario. Start a new scenario or open another one.</p>
      <div class="acts"><a class="btn btn-primary" href="#/scenarios">Scenarios</a></div>
    </section>
  </div></main>`;
}

function queue() {
  if (!W.current) return noScenario();
  const s = W.state();
  if (!s) return unreadableOpen();
  if (s.order.length === 0) return emptyScenario(s);
  const q = queueOf(W.ctx, s, W.events());
  const row = (r, primary) => `<tr>
    <td class="c-biz"><div class="biz"><span class="mono" aria-hidden="true">${esc(r.mono)}</span><div><b>${esc(r.name)}</b><div class="meta">${esc(r.id)} · ${esc(r.purpose)}</div></div></div></td>
    <td class="num"><b>${esc(r.request)}</b><div class="meta">Received ${fmtDate(r.received)}</div></td>
    <td>${badge(r.engine)}<div class="meta" style="margin-top:4px">${esc(r.engineNote)}</div></td>
    <td><div class="next"><div>${r.auto === 'approved' ? '<span class="badge b-ok">Auto-approved</span> ' : ''}<b>${esc(r.task)}</b><div class="meta">${esc(r.sub)}</div>${linksHtml(r.links)}<div class="meta who-acts">${nextStep(statusSummary(s, W.events(), r.id).who)}</div></div><a class="btn ${primary ? 'btn-primary' : 'btn-quiet'} btn-sm" href="${r.href}" aria-label="Open ${esc(r.name)}, ${esc(r.id)}">Open</a></div></td></tr>`;
  const group = g => `<section class="qgroup" style="margin-top:22px" aria-labelledby="g-${g.id}"><h2 id="g-${g.id}">${g.title} <span class="count">${g.rows.length}</span></h2><div class="panel"><div class="tbl-wrap"><table class="qtable">${QHEAD}<tbody>${g.rows.map(r => row(r, ['needs_decision', 'information_received', 'round2_decision', 'ready_to_pay_out'].includes(g.id))).join('')}</tbody></table></div></div></section>`;
  const empty = [...q.groups.filter(g => !g.rows.length).map(g => g.title), ...(q.autoApproved.length ? [] : ['Auto-approved on arrival'])];
  const emptyStrip = empty.length ? `<section class="q-empty" aria-label="Groups with no applications"><span class="q-empty-k">No applications in</span>${empty.map(t => `<span class="qgroup is-empty">${esc(t)} <b class="count">0</b></span>`).join('')}</section>` : '';
  return `<main><div class="wrap">
    ${takeFlash()}${noticeHtml()}${afterReloadHtml()}
    <div class="q-top"><div><h1>Work queue</h1>
      <p class="meta q-meta">${W.label()} · ${fmtDate(s.clock)} · ${plural(q.total, 'application', 'applications')} · ${s.clock > LAST_INTAKE_DATE ? `<span data-intake="closed">applications closed on ${fmtDate(LAST_INTAKE_DATE)}</span>` : `accepted until <b>${fmtDate(LAST_INTAKE_DATE)}</b>`}</p></div>
      ${canReceive(s) ? `<button type="button" class="btn btn-primary btn-sm" data-act="sim">${PLUS}Receive application</button>` : s.clock <= LAST_INTAKE_DATE ? '<span class="meta" data-intake="none">No business can apply now.</span>' : ''}</div>
    ${autoBar(q.autoSwitch)}
    ${q.groups.filter(g => g.rows.length).map(group).join('')}
    ${q.autoApproved.length ? `<section class="qgroup" style="margin-top:22px" aria-labelledby="g-auto"><h2 id="g-auto">Auto-approved on arrival <span class="count">${q.autoApproved.length}</span></h2>
      <p class="meta">Also listed above under their current status.</p><div class="panel"><div class="tbl-wrap"><table class="qtable">${QHEAD}<tbody>${q.autoApproved.map(r => row(r, false)).join('')}</tbody></table></div></div></section>` : ''}
    ${emptyStrip}
  </div></main>`;
}

function autoBar(on, empty = false) {
  if ((on === null || on === undefined) && empty) {
    return `<div class="panel msg warn" role="status" style="margin-top:14px" data-auto-setting="needed"><p style="margin:0"><b>Auto-approval: not set.</b> Set it before the first application. On: applications meeting all AUTO-v1 rules are approved on arrival. Off: all go to an analyst.</p>${W.readOnly() ? '' : '<div class="acts" style="margin-top:8px"><button type="button" class="btn btn-primary btn-sm" data-act="auto" data-on="1">Switch on</button><button type="button" class="btn btn-quiet btn-sm" data-act="auto" data-on="0">Keep off</button></div>'}</div>`;
  }
  const text = on === true ? '<b>Auto-approval on.</b> Applications meeting all AUTO-v1 rules are approved on arrival; others go to an analyst.'
    : on === false ? '<b>Auto-approval off.</b> All new applications go to an analyst.'
      : '<b>Auto-approval not available.</b> This scenario predates it; applications go to an analyst.';
  const btn = on === true ? '<button type="button" class="btn btn-quiet btn-sm" data-act="auto" data-on="0">Switch off</button>'
    : '<button type="button" class="btn btn-quiet btn-sm" data-act="auto" data-on="1">Switch on</button>';
  return `<div class="panel auto-bar" role="status"><p>${text} Changes apply to new applications only. <a href="#/policy">Rules</a></p>${W.readOnly() ? '' : btn}</div>`;
}

function unreadableOpen() {
  const l = W.current.loaded;
  return `<main><div class="wrap">${takeFlash()}
    <h1 style="margin-top:6px">Work queue</h1>
    ${problem(`${W.label()} can't be read`, { reason: `${l.status === 'version' ? 'It was made under other rules or data.' : 'Its records are damaged.'} Nothing can be saved to it.`, next: 'Delete it, or leave it as it is.' },
      '<a class="btn btn-quiet btn-sm" href="#/scenarios">Go to scenarios</a>', 'warn')}
  </div></main>`;
}

const ODD = { newer: 'It was made by a later version of Ledgerlight.', unknown_structure: 'Its structure is not one this version knows.', no_meta: 'It has no scenario record.', damaged_meta: 'Its scenario record is damaged.' };
function scenarios() {
  const listed = W.listing;
  const byName = new Map(listed.map(x => [x.name, x]));
  const slotCard = (slot, old) => {
    const name = old ? `ledgerlight-wb-${slot}` : `ledgerlight-wb3-${slot}`, x = byName.get(name), cur = W.current?.name === name;
    const label = old ? `Earlier scenario ${slot}` : `Scenario ${slot}`;
    if (!x) {
      if (old) return '';
      return W.namesKnown ? `<section class="panel slot is-empty"><div><h2>Scenario ${slot} · empty</h2><p>Starts on 15 Oct 2026 with no applications.</p></div><div class="acts"><button type="button" class="btn btn-primary btn-sm" data-act="create" data-slot="${slot}">Start scenario ${slot}</button></div></section>`
        : `<section class="panel slot is-reading"><div><h2>Space ${slot}</h2><p>Still reading this browser's storage…</p></div></section>`;
    }
    if (x.status === 'reading') return `<section class="panel slot is-reading" aria-busy="true"><div><h2>${label} <span class="badge b-wait">Being read</span></h2><p>Being read. Another tab may be using or deleting it.</p></div></section>`;
    if (x.status === 'scenario') {
      return `<section class="panel slot"><div><h2>${label}${cur ? ' <span class="cur">Open now</span>' : ''}</h2><p>${fmtDate(x.clock)} · ${plural(x.open, 'open item', 'open items')}</p></div><div class="acts">${cur ? '<a class="btn btn-quiet btn-sm" href="#/queue">Work queue</a>' : `<button type="button" class="btn btn-quiet btn-sm" data-act="open" data-name="${name}">Switch to scenario ${slot}</button>`}<button type="button" class="btn btn-danger btn-sm" data-act="delete" data-name="${name}" aria-label="Delete scenario ${slot}…">Delete…</button></div></section>`;
    }
    if (x.status === 'earlier_scenario') {
      return `<section class="panel slot"><div><h2>${label} <span class="badge b-wait">Read only</span>${cur ? ' <span class="cur">Open now</span>' : ''}</h2><p>Today ${fmtDate(x.clock)} · ${plural(x.open, 'open item', 'open items')} · made with the earlier version</p></div><div class="acts">${cur ? '<a class="btn btn-quiet btn-sm" href="#/queue">Go to its work queue</a>' : `<button type="button" class="btn btn-quiet btn-sm" data-act="open" data-name="${name}" aria-label="Open earlier scenario ${slot} (read only)">Open (read only)</button>`}<button type="button" class="btn btn-danger btn-sm" data-act="delete" data-name="${name}" aria-label="Delete earlier scenario ${slot}…">Delete…</button></div></section>`;
    }
    if (x.status === 'deleting') return `<section class="panel slot is-odd"><div><h2>${label} <span class="badge b-warn">Being deleted</span></h2><p>Deletion started but not finished.</p></div><div class="acts"><button type="button" class="btn btn-danger btn-sm" data-act="finish" data-name="${name}">Finish the deletion</button></div></section>`;
    if (x.status === 'unreadable') return `<section class="panel slot is-odd"><div><h2>${label} <span class="badge b-warn">Can't be read</span></h2><p>${x.reason === 'version' ? 'It was made under other rules or data.' : 'Its records are damaged.'} Unchanged; can be deleted.</p></div><div class="acts"><button type="button" class="btn btn-danger btn-sm" data-act="delete" data-name="${name}">Delete it…</button></div></section>`;
    if (x.status === 'error') return `<section class="panel slot is-odd"><div><h2>${label} <span class="badge b-warn">Not read</span></h2><p>Could not be read; treated as in use.</p></div></section>`;
    return `<section class="panel slot is-odd"><div><h2>Storage in ${old ? 'earlier-version space' : 'space'} ${slot} <span class="badge b-warn">Can't be read</span></h2><p>${ODD[x.status] || ''} Unreadable and unchanged; can be deleted.</p></div><div class="acts"><button type="button" class="btn btn-danger btn-sm" data-act="delete-odd" data-name="${name}">Delete it…</button></div></section>`;
  };
  const legacy = byName.get('ledgerlight-workspace');
  const practice = byName.get('ledgerlight-practice');
  const others = [
    legacy ? `<section class="panel slot is-odd"><div><h2>Workspace from an earlier version <span class="badge b-wait">Older version</span></h2><p>From an earlier version; can't be read here. Unchanged; can be deleted.</p></div><div class="acts"><button type="button" class="btn btn-danger btn-sm" data-act="delete-legacy" aria-label="Delete the workspace from an earlier version…">Delete it…</button></div></section>` : '',
    practice ? '<section class="panel slot is-odd"><div><h2>Earlier practice storage</h2><p>Reserved by an earlier version; never used. The guided walkthrough keeps its own separate storage.</p></div></section>' : '',
  ].filter(Boolean);
  const olds = [1, 2, 3].map(s => slotCard(s, true)).filter(Boolean);
  const full = W.namesKnown && !W.firstFreeSlot();
  return `<main><div class="wrap">
    ${takeFlash()}${noticeHtml()}
    <div class="crumbs"><a class="back" href="#/queue">${ICON.back}Work queue</a></div>
    <h1>Scenarios</h1>
    <p class="meta" style="margin-top:4px;font-size:var(--s0);max-width:74ch">Up to 3 scenarios per browser, each with its own date and records.</p>
    <h2 style="margin-top:18px;font-size:var(--s1)">Scenarios</h2>
    ${full ? '<p class="meta" role="status">All 3 spaces in use. Delete a scenario to start another.</p>' : ''}
    <div class="slots" aria-live="polite">${[1, 2, 3].map(s => slotCard(s, false)).join('')}</div>
    ${olds.length ? `<h2 style="margin-top:28px;font-size:var(--s1)">Earlier scenarios — read only</h2><p class="meta" style="max-width:74ch">Made with the earlier version: view only.</p><div class="slots">${olds.join('')}</div>` : ''}
    ${others.length ? `<h2 style="margin-top:28px;font-size:var(--s1)">Other storage found in this browser</h2><div class="slots">${others.join('')}</div>` : ''}
  </div></main>`;
}

async function openSim() {
  const s = W.state();
  if (!s) return;
  const dlg = $('#sim-dlg'), box = dlg.querySelector('.dlg');
  const biz = businesses(W.ctx, s);
  const can = biz.filter(b => b.can);
  const waiting = s.order.filter(id => applicationStatus(s, id) === 'offer_waiting').map(id => ({ id, app: s.apps[id], offer: s.offers[s.apps[id].offer_id] }));
  const repaying = s.order.filter(id => applicationStatus(s, id) === 'repaying').map(id => {
    const loan = s.loans[s.offers[s.apps[id].offer_id].loan_id];
    return { id, loan, next: nextInstalment(loan) };
  });
  const nameOf = id => W.ctx.cases.get(s.apps[id].merchant_id).display_name;
  const lateIntake = s.clock > LAST_INTAKE_DATE;
  const sending = s.order.filter(id => flowOf(s, id).phase === 'waiting_for_business');
  box.innerHTML = `<h2 id="sim-title">Scenario controls</h2>
    <p class="meta">Recorded as simulated events.</p>
    <div class="js-sim-msg"></div>
    ${autoSettingNeeded(s) ? '<div class="opt blocked" role="status" data-auto-setting="needed"><b>Receive application</b>Set auto-approval on the work queue first.</div>' : ''}${can.length && !lateIntake && !autoSettingNeeded(s) ? `<form class="opt js-receive" novalidate><b>Receive application</b>
      <div class="terms-form">
        <label>Business<select name="merchant" translate="no">${can.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></label>
        <label>Purpose<select name="purpose" translate="no"></select></label>
        <div><label>Amount (£)<input name="amount" inputmode="numeric" autocomplete="off"></label></div>
        <div><label>Term (months)<input name="term" inputmode="numeric" autocomplete="off"></label></div>
      </div>
      <span class="meta">${money(AMOUNT_RANGE[0])}–${money(AMOUNT_RANGE[1])}, whole pounds · ${TERM_RANGE[0]}–${TERM_RANGE[1]} months · until ${fmtDate(LAST_INTAKE_DATE)}.${biz.length > can.length ? ` Unavailable: ${biz.filter(b => !b.can).map(b => `${esc(b.name)} (${esc(b.why)})`).join('; ')}.` : ''}</span>
      <div class="acts" style="justify-content:flex-start;margin-top:8px"><button type="submit" class="btn btn-quiet btn-sm">Receive</button></div></form>`
      : `<div class="opt blocked" role="status"><b>Receive application</b>${lateIntake ? `Applications closed on ${fmtDate(LAST_INTAKE_DATE)}.` : 'No business can apply: ' + biz.map(b => `${esc(b.name)} ${esc(b.why)}`).join('; ') + '.'}</div>`}
    ${sending.length ? sending.map(id => `<div class="opt"><b>${esc(nameOf(id))} sends information</b><span class="meta">${esc(id)} · all supported items</span>
      <div class="acts" style="justify-content:flex-start;margin-top:8px"><button type="button" class="btn btn-quiet btn-sm" data-act="send-info" data-app="${esc(id)}">Receive information</button></div></div>`).join('')
      : '<div class="opt blocked" role="status"><b>Business sends information</b>Nothing awaiting information that can be sent.</div>'}
    ${waiting.length ? waiting.map(x => `<div class="opt"><b>${esc(nameOf(x.id))} · offer</b><span class="meta">${esc(x.id)} · ${money(x.offer.amount)} over ${x.offer.term} months · valid until ${fmtDate(x.offer.valid_until)}</span>
      <div class="acts" style="justify-content:flex-start;margin-top:8px"><button type="button" class="btn btn-quiet btn-sm" data-sim="accept" data-offer="${esc(x.app.offer_id)}">Accept offer</button><button type="button" class="btn btn-quiet btn-sm" data-sim="decline" data-offer="${esc(x.app.offer_id)}">Decline offer</button></div></div>`).join('')
      : '<div class="opt blocked" role="status"><b>Offer reply</b>No offers outstanding.</div>'}
    ${repaying.length ? repaying.map(r => {
      const a = arrearsOn(r.loan.schedule, r.loan.payments, s.clock), miss = missDate(s, r.loan.loan_id), lid = esc(r.loan.loan_id), who = esc(nameOf(r.id));
      const pay = a.standing === 'overdue'
        ? `<div class="opt" data-opt="overdue"><b>${who} · instalment ${r.next.no} overdue</b><span class="meta">${gbp(r.next.payment)}, due ${fmtDate(r.next.due_on)} · ${plural(a.days_past_due, 'day', 'days')} past due · arrears ${gbp(a.total)} (${plural(a.count, 'instalment', 'instalments')})</span>
          <div class="acts" style="justify-content:flex-start;margin-top:8px"><button type="button" class="btn btn-quiet btn-sm" data-sim="pay" data-loan="${lid}">Record overdue payment</button></div></div>`
        : a.standing === 'due_today'
          ? `<div class="opt"><b>${who} · instalment ${r.next.no} due today</b><span class="meta">${gbp(r.next.payment)}</span>
          <div class="acts" style="justify-content:flex-start;margin-top:8px"><button type="button" class="btn btn-quiet btn-sm" data-sim="pay" data-loan="${lid}">Record payment</button></div></div>`
          : `<div class="opt"><b>${who} · instalment ${r.next.no}</b><span class="meta">${gbp(r.next.payment)}, due ${fmtDate(r.next.due_on)}</span>${pastIntakeNote(s.clock, r.next.due_on) ? `<p class="past-intake" data-past-intake>${pastIntakeNote(s.clock, r.next.due_on)}</p>` : ''}
          <div class="acts" style="justify-content:flex-start;margin-top:8px"><button type="button" class="btn btn-quiet btn-sm" data-sim="move-pay" data-loan="${lid}">Move date and record payment</button></div></div>`;
      const missOpt = miss ? `<div class="opt" data-opt="miss"><b>${who} · miss instalment ${miss.row.no}</b><span class="meta">${gbp(miss.row.payment)}, due ${fmtDate(miss.row.due_on)} · moves the date to ${fmtDate(miss.to)}</span>
          <div class="acts" style="justify-content:flex-start;margin-top:8px"><button type="button" class="btn btn-quiet btn-sm" data-sim="miss" data-loan="${lid}">Miss instalment</button></div></div>` : '';
      return pay + missOpt;
    }).join('') : '<div class="opt blocked" role="status"><b>The business pays or misses an instalment</b>No loan is being repaid in this scenario.</div>'}
    <div class="acts"><button type="button" class="btn btn-quiet" data-close>Close</button></div>`;
  const form = box.querySelector('.js-receive');
  if (form) {
    const fill = () => {
      const b = can.find(x => x.id === form.merchant.value);
      form.purpose.innerHTML = b.purposes.map(p => `<option value="${esc(p)}"${p === b.asked.purpose ? ' selected' : ''}>${esc(p)}</option>`).join('');
      form.amount.value = String(b.asked.amount / 100);
      form.term.value = String(b.asked.term);
    };
    form.merchant.addEventListener('change', fill);
    fill();
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const pounds = form.amount.value.trim().replace(/[£,\s]/g, ''), months = form.term.value.trim();
      const msg = box.querySelector('.js-sim-msg');
      clearFieldErrors(form);
      const errs = [];
      const b = can.find(x => x.id === form.merchant.value);
      if (!b || !b.purposes.includes(form.purpose.value)) errs.push({ input: form.purpose, id: 'sim-purpose-err', why: 'choose a purpose from the list', text: 'Choose a purpose from the list.' });
      if (!/^\d{1,6}$/.test(pounds)) errs.push({ input: form.amount, id: 'sim-amount-err', format: true, text: 'Enter the amount in whole pounds, digits only.' });
      else if (Number(pounds) * 100 < AMOUNT_RANGE[0] || Number(pounds) * 100 > AMOUNT_RANGE[1]) {
        const why = `the amount must be from ${money(AMOUNT_RANGE[0])} to ${money(AMOUNT_RANGE[1])}`;
        errs.push({ input: form.amount, id: 'sim-amount-err', why, text: `The amount must be from ${money(AMOUNT_RANGE[0])} to ${money(AMOUNT_RANGE[1])}.` });
      }
      if (!/^\d{1,2}$/.test(months)) errs.push({ input: form.term, id: 'sim-term-err', format: true, text: 'Enter the term in whole months, digits only.' });
      else if (Number(months) < TERM_RANGE[0] || Number(months) > TERM_RANGE[1]) {
        errs.push({ input: form.term, id: 'sim-term-err', why: `the term must be ${TERM_RANGE[0]} to ${TERM_RANGE[1]} months`, text: `The term must be ${TERM_RANGE[0]} to ${TERM_RANGE[1]} months.` });
      }
      if (errs.length) {
        errs.forEach(x => showFieldError(x.input, x.id, x.text));
        const next = `Correct the ${errs.length > 1 ? 'fields' : 'field'} marked below, then receive the application again.`;
        if (errs.some(x => x.format)) {
          msg.innerHTML = problem('Not received', { reason: 'Check the fields marked below.', next }, '', 'warn');
        } else {
          msg.innerHTML = problem('Not received', { reason: `${errs.map(x => x.why).join('; ').replace(/^./, c => c.toUpperCase())}.`, next });
          announce('Not saved');
        }
        errs[0].input.focus();
        return;
      }
      await runOp('receive_application', { merchant_id: form.merchant.value, amount: Number(pounds) * 100, term: Number(months), purpose: form.purpose.value }, { from: 'sim' });
    });
  }
  box.querySelectorAll('[data-sim]').forEach(b => b.addEventListener('click', () => simEvent(b.dataset)));
  dlg.showModal();
  (box.querySelector('select, button[data-sim]') || box.querySelector('[data-close]')).focus();
}

async function confirmMove(to) {
  const s = W.state(), imp = moveImpact(s, to);
  if (!imp.any) return true;
  const name = m => W.ctx.cases.get(m).display_name;
  const nos = list => `${list.length === 1 ? 'Instalment' : 'Instalments'} ${list.map(r => r.no).join(', ')}`;
  const rows = [
    ...imp.newly.map(x => (x.already
      ? [`${name(x.merchant_id)} falls further behind`, `Already overdue; ${nos(x.instalments).toLowerCase()} missed (${gbp(x.instalments.reduce((t, r) => t + r.payment, 0))}). On ${fmtDate(to)}: ${plural(x.overdue_count, 'instalment', 'instalments')}, ${gbp(x.overdue_total)}, ${plural(x.days_past_due, 'day', 'days')} past due.`]
      : [`${name(x.merchant_id)} becomes overdue`, `${nos(x.instalments)} missed (${gbp(x.instalments.reduce((t, r) => t + r.payment, 0))}). On ${fmtDate(to)}: ${gbp(x.overdue_total)}, ${plural(x.days_past_due, 'day', 'days')} past due.`])),
    ...imp.still.map(x => [`${name(x.merchant_id)} stays overdue`, `On ${fmtDate(to)}: ${plural(x.overdue_count, 'instalment', 'instalments')}, ${gbp(x.overdue_total)}, ${plural(x.days_past_due, 'day', 'days')} past due.`]),
    ...imp.offers.map(x => [`${name(x.merchant_id)}'s offer expires`, `Valid until ${fmtDate(x.valid_until)}; not accepted.`]),
    ...(imp.intake ? [['Applications close', `${fmtDate(LAST_INTAKE_DATE)} passes: no new applications or approvals. Open applications can still be declined or closed.`]] : []),
  ];
  const at = { name: W.current.name, seq: W.current.loaded.meta.last_seq };
  const ok = await openPreview($('#pre-dlg'), {
    title: `Move the date to ${fmtDate(to)}?`, rows,
    records: `The new date${imp.newly.length ? ' and the instalments newly overdue' : ''}.`,
    note: 'No late fees or default interest are charged, and no schedule changes. The date cannot be moved back.',
    go: `Move to ${fmtDate(to)}`,
  });
  if (!ok) return false;
  if (W.current?.name !== at.name || W.current.loaded.meta.last_seq !== at.seq) {
    for (const id of ['#clock-dlg', '#sim-dlg']) if ($(id)?.open) $(id).close();
    setFlash(problem('Date not moved', { reason: 'The scenario changed in another tab after the preview.', next: `Review the page, then move to ${fmtDate(to)} again.` }, '', 'warn'));
    render();
    return false;
  }
  return true;
}

export async function simEvent(d) {
  const s = W.state();
  if (d.sim === 'accept' || d.sim === 'decline') return runOp(d.sim === 'accept' ? 'accept_offer' : 'decline_offer', { offer_id: d.offer }, { from: d.from || 'sim' });
  const loan = s.loans[d.loan], next = nextInstalment(loan);
  if (d.sim === 'pay') return runOp('receive_payment', { loan_id: loan.loan_id, instalment_no: next.no, amount: next.payment }, { from: d.from || 'sim' });
  if (d.sim === 'miss') {
    const miss = missDate(s, loan.loan_id);
    if (!miss || !(await confirmMove(miss.to))) return null;
    return runOp('advance_clock', { to: miss.to }, { from: d.from || 'sim', missed: { loan_id: loan.loan_id, no: miss.row.no } });
  }
  if (d.sim === 'move-pay') {
    if (!(await confirmMove(next.due_on))) return null;
    const at = { name: W.current.name, workspace_id: W.current.workspace_id, slot: W.current.slot, label: W.label() };
    const first = await W.run('advance_clock', { to: next.due_on });
    if (first.status !== 'saved') return present('advance_clock', first, { from: d.from || 'sim' });
    if (W.current?.name !== at.name || W.current?.workspace_id !== at.workspace_id) return paymentNotSent(at, next.due_on);
    return runOp('receive_payment', { loan_id: loan.loan_id, instalment_no: next.no, amount: next.payment }, { from: d.from || 'sim', afterMove: next.due_on, at });
  }
  return null;
}

function paymentNotSent(at, to) {
  const dlg = $('#sim-dlg');
  if (dlg?.open) dlg.close();
  const cur = W.current, s = at.slot, S = at.label ?? `Scenario ${s}`, sl = S === 'Guided practice' ? 'the guided practice' : S.replace(/^Scenario/, 'scenario');
  const [saved, next] = cur && cur.name !== at.name
    ? [`${S}'s date moved to ${fmtDate(to)}, and is kept in ${sl} only. ${W.label()} is open now and was not changed.`,
      `Switch back to ${sl}; the payment due on ${fmtDate(to)} is on its loan page.`]
    : cur
      ? [`The date moved to ${fmtDate(to)} in the scenario that was in space ${s}. It was replaced since; the scenario now there was not changed.`,
        'Nothing for that loan: the scenario it was in is no longer in this browser.']
      : [`The date moved to ${fmtDate(to)} in ${sl} before it stopped being open here.`,
        `If ${sl} is still listed under Scenarios, open it; the payment due on ${fmtDate(to)} is on its loan page.`];
  setFlash(problem(`Date moved in ${sl}; payment not sent`, { partial: true,
    saved, notSaved: `The payment. ${S} was no longer open, so it was not sent to any scenario.`, next,
  }, '<a class="btn btn-quiet btn-sm" href="#/scenarios">Scenarios</a>', 'warn'));
  announce('The payment was not sent');
  render();
  return { status: 'refused', code: 'left_scenario' };
}

function clearFieldErrors(form) {
  form.querySelectorAll('.field-err').forEach(p => p.remove());
  form.querySelectorAll('[data-err-link]').forEach(el => { el.removeAttribute('aria-describedby'); el.removeAttribute('data-err-link'); });
}
function showFieldError(input, id, text) {
  const p = document.createElement('p');
  p.className = 'field-err'; p.id = id; p.textContent = text;
  (input.closest('label') ?? input).after(p);
  input.setAttribute('aria-describedby', id); input.setAttribute('data-err-link', '');
}

function openClock() {
  const s = W.state();
  if (!s) return;
  const dlg = $('#clock-dlg'), box = dlg.querySelector('.dlg');
  const next = new Date(`${s.clock}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
  const min = next.toISOString().slice(0, 10);
  const dues = s.order.filter(id => applicationStatus(s, id) === 'repaying').map(id => nextInstalment(s.loans[s.offers[s.apps[id].offer_id].loan_id])).filter(Boolean).map(r => r.due_on).sort();
  const firstDue = dues.find(d => d >= s.clock) ?? null;
  box.innerHTML = `<h2 id="clock-title">Move the simulated date</h2>
    <p>${W.label()} · today <b>${fmtDate(s.clock)}</b>. The date only moves forward.</p>
    <p class="meta">Records and assessments stay as at 15 Oct 2026.</p>
    <div class="js-clock-msg"></div>
    <form class="opt js-clock" novalidate><label for="clock-to"><b>Move to a date</b></label><input type="date" id="clock-to" name="to" min="${min}" value="${min}">
      <span class="meta">Applications accepted until ${fmtDate(LAST_INTAKE_DATE)}.${firstDue ? ` Next instalment due ${fmtDate(firstDue)}; unpaid instalments are overdue from the next day. Any arrears are shown before the date moves.` : ''}</span>
      <div class="acts"><button type="button" class="btn btn-quiet" data-close>Close</button><button type="submit" class="btn btn-primary">Move the date</button></div></form>`;
  const clockForm = box.querySelector('.js-clock');
  clockForm.addEventListener('submit', async e => {
    e.preventDefault();
    const input = box.querySelector('#clock-to'), to = input.value;
    clearFieldErrors(clockForm);
    const today = W.state()?.clock ?? s.clock;
    const bad = !isIsoDate(to)
      ? { text: 'Enter a date.', reason: to === '' ? 'No date entered.' : 'Not a valid date.', next: 'Enter a date.' }
      : to <= today
        ? { text: `Choose a date after ${fmtDate(today)}.`, reason: `The date must be after ${fmtDate(today)}.`, next: 'Choose a later date.' }
        : null;
    if (bad) {
      showFieldError(input, 'clock-to-err', bad.text);
      box.querySelector('.js-clock-msg').innerHTML = problem('Date not moved', { reason: bad.reason, next: bad.next });
      announce('Not saved');
      input.focus();
      return;
    }
    if (!(await confirmMove(to))) return;
    await runOp('advance_clock', { to }, { from: 'clock' });
  });
  dlg.showModal();
  box.querySelector('#clock-to').focus();
}

const WHAT = {
  receive_application: (r, s) => {
    const e = r.events[0], c = W.ctx.cases.get(e.merchant_id), chk = r.events.find(x => x.type === 'auto_check_recorded')?.body;
    if (chk?.outcome === 'approved') {
      const o = r.events.find(x => x.type === 'offer_issued').body;
      return ['Auto-approved', `${esc(c.display_name)} · ${money(e.body.amount)} · ${e.body.term} months · Offer valid until ${fmtDate(o.valid_until)}.`,
        `<a class="btn btn-quiet btn-sm" href="#/app/${esc(e.application_id)}">View decision</a>`];
    }
    return ['Manual review required', `${esc(c.display_name)} · ${money(e.body.amount)} · ${e.body.term} months.${chk ? ` ${esc(autoMisses(chk))}` : ''}`,
      `<a class="btn btn-quiet btn-sm" href="#/app/${esc(e.application_id)}">Review application</a>`];
  },
  set_auto_approval: r => (r.events[0].body.enabled
    ? ['Auto-approval on', 'Applies to applications received from now. Existing decisions unchanged.']
    : ['Auto-approval off', 'New applications go to an analyst. Existing decisions unchanged.']),
  accept_offer: r => ['Offer accepted', 'Ready to pay out.', `<a class="btn btn-quiet btn-sm" href="#/payout/${esc(r.events[0].application_id)}">Prepare payout</a>`],
  decline_offer: r => ['Offer declined', 'Application closed; no contract. The business can reapply while applications are open.',
    `<a class="btn btn-quiet btn-sm" href="#/end/${esc(r.events[0].application_id)}">View outcome</a>`],
  receive_payment: (r, s, extra) => {
    const e = r.events[0], settled = r.events.some(x => x.type === 'loan_settled'), cleared = r.events.some(x => x.type === 'arrears_cleared');
    const loan = s?.loans[e.body.loan_id], a = loan && !settled ? arrearsOn(loan.schedule, loan.payments, s.clock) : null;
    const late = e.body.days_late ? ` Due ${fmtDate(e.body.due_on)}; ${plural(e.body.days_late, 'day', 'days')} late, no fee.` : '';
    const after = settled ? ' Loan repaid in full.' : cleared ? ' Arrears cleared.'
      : a?.standing === 'overdue' ? ` Still ${plural(a.days_past_due, 'day', 'days')} past due: ${plural(a.count, 'instalment', 'instalments')}, ${gbp(a.total)}.` : '';
    return [settled ? 'Final instalment received' : `Instalment ${e.body.instalment_no} received`,
      `${extra.afterMove ? `Date moved to ${fmtDate(extra.afterMove)}. ` : ''}${gbp(e.body.amount)}: interest ${gbp(e.body.allocated_interest)}, principal ${gbp(e.body.allocated_principal)}. Principal outstanding ${gbp(e.body.principal_after)}.${late}${after}`,
      `<a class="btn btn-quiet btn-sm" href="#/${settled ? 'end' : 'loan'}/${esc(e.application_id)}">${settled ? 'View outcome' : 'View loan'}</a>`];
  },
  advance_clock: (r, s) => {
    const od = r.events.filter(x => x.type === 'instalments_overdue');
    const further = x => x.body.overdue_count > x.body.instalments.length;
    const which = x => `${x.body.instalments.length === 1 ? 'Instalment' : 'Instalments'} ${x.body.instalments.map(i => i.no).join(', ')} missed`;
    const many = od.length > 1, moved = `Date moved to ${fmtDate(r.events[0].body.to)}`;
    const lines = od.map(x => `${many ? `${esc(W.ctx.cases.get(x.merchant_id).display_name)}: ` : ''}${which(x)}${many && further(x) ? ' (already overdue)' : ''} · ${gbp(x.body.overdue_total)} overdue${further(x) ? ` across ${x.body.overdue_count} instalments` : ''} · ${plural(x.body.days_past_due, 'day', 'days')} past due.`);
    const title = !od.length ? moved : many ? `Payments overdue on ${od.length} loans` : further(od[0]) ? 'Further payment missed' : 'Payment overdue';
    return [title, od.length ? `${lines.join(' ')} ${moved}.` : '',
      od.length && location.hash !== `#/loan/${od[0].application_id}` ? `<a class="btn btn-quiet btn-sm" href="#/loan/${esc(od[0].application_id)}">View ${esc(W.ctx.cases.get(od[0].merchant_id).display_name)}'s loan</a>` : ''];
  },
};

function showOutcome(type, r, extra = {}) {
  const s = W.state();
  if (r.status === 'saved' && WHAT[type]) {
    const [title, detail, acts] = WHAT[type](r, s, extra);
    setFlash(result(title, detail, acts));
    announce(title);
  } else if (r.status === 'already_saved') {
    setFlash(result('Already saved', 'Nothing was recorded twice.'));
  } else {
    const why = r.code === 'stale' ? 'The scenario changed in another tab; the page now shows what is stored.'
      : r.code === 'deleting' ? 'This scenario is being deleted.' : r.code === 'not_saved' || r.status === 'not_saved' ? 'The browser could not save it.' : humanise(r.message ?? '');
    const next = r.code === 'stale' ? 'Review the page, then try again.' : extra.afterMove ? 'Receive the payment again.' : 'Correct this, then try again.';
    setFlash(extra.afterMove
      ? problem('Date moved; payment not saved', { partial: true, saved: `Date moved to ${fmtDate(extra.afterMove)}.`, notSaved: `The payment: ${esc(why)}`, next })
      : problem('Not saved', { reason: esc(why.replace(/^./, c => c.toUpperCase())), next }));
    announce('Not saved');
  }
}

export async function runOp(type, payload, extra = {}) {
  const r = await W.run(type, payload);
  if (extra.at && (r.code === 'workspace' || r.code === 'no_workspace')) return paymentNotSent(extra.at, extra.afterMove);
  return present(type, r, extra);
}

function present(type, r, extra = {}) {
  const dlg = extra.from === 'sim' ? $('#sim-dlg') : extra.from === 'clock' ? $('#clock-dlg') : null;
  if (dlg && r.status !== 'saved' && r.status !== 'already_saved' && !extra.afterMove) {
    const box = dlg.querySelector('.js-clock-msg, .js-sim-msg');
    showOutcome(type, r, extra);
    if (box) { box.innerHTML = flash; flash = ''; flashShown = false; focusOn(box.firstElementChild); }
    return r;
  }
  if (dlg?.open) dlg.close();
  showOutcome(type, r, extra);
  render();
  return r;
}

export function go(hash) {
  if ((location.hash || '#/') === hash) render(); else location.hash = hash;
}

async function createSlot(slot) {
  const r = await W.create(slot);
  if (r.status === 'created' && r.auto === 'saved') setFlash(result(`Scenario ${slot} started`, '15 Oct 2026 · auto-approval on · no applications yet.'));
  else if (r.status === 'created') setFlash(problem(`Scenario ${slot} started; auto-approval not set`, { reason: 'The setting was not saved.', next: 'Set auto-approval on or off on the work queue before the first application.' }, '', 'warn'));
  else if (r.status === 'taken') setFlash(problem(`Scenario ${slot} started in another tab`, { reason: 'Nothing was overwritten.', next: 'It is open here now.' }, '', 'warn'));
  else if (r.status === 'occupied') setFlash(problem(`Space ${slot} is in use`, { reason: 'No scenario was started; what is there is unchanged.', next: 'Check the scenarios.' }, '', 'warn'));
  else if (r.status === 'unavailable') setFlash(problem('Scenarios can\'t be started in this browser', { reason: 'It can\'t stop two tabs changing the same scenario.', next: 'Use a current version of Chrome or Edge.' }));
  else setFlash(problem('Scenario not started', { reason: esc(r.message || 'Unknown error.'), next: 'Try again.' }));
  go(r.status === 'created' || r.status === 'taken' ? '#/queue' : '#/scenarios');
}

function deleteOutcome(r, label) {
  if (r.status === 'deleted') setFlash(result(`${label} deleted`, 'Other scenarios unchanged.'));
  else if (r.status === 'blocked') setFlash(problem(`${label} not deleted yet`, { reason: 'Marked for deletion; another tab still has it open. It accepts no new records.', next: 'Close the other tabs; deletion finishes when they close.' }, '<button type="button" class="btn btn-quiet btn-sm" data-act="refresh">I\'ve closed them, check again</button>', 'warn'));
  else if (r.status === 'replaced') setFlash(problem(`Not deleted: ${label.toLowerCase()} has changed`, { reason: 'Nothing was deleted.', next: 'Check the scenarios before deciding.' }, '', 'warn'));
  else if (r.status === 'cannot_compare') setFlash(problem('Not deleted', { reason: 'The stored data can\'t be compared safely with what was shown. Nothing was deleted.', next: 'Leave it, or clear this site\'s data in browser settings.' }, '', 'warn'));
  else if (r.status === 'unavailable') setFlash(problem('Deleting is not available in this browser', { reason: 'Nothing was deleted.', next: 'Use a current version of Chrome or Edge.' }));
  else setFlash(problem('Not deleted', { reason: esc(r.message || 'Unknown error.'), next: 'Try again.' }));
}

async function deleteFlow(name, kind) {
  const x = W.listing.find(e => e.name === name);
  const slot = name.slice(-1), old = x?.group === 'old';
  const readable = x?.status === 'scenario' || x?.status === 'earlier_scenario';
  const label = kind === 'legacy' ? 'The workspace from an earlier version' : readable ? `${old ? 'Earlier scenario' : 'Scenario'} ${slot}` : `The storage in ${old ? 'earlier-version space' : 'space'} ${slot}`;
  const rows = kind === 'legacy' ? [['What', 'The workspace from an earlier version of Ledgerlight']]
    : readable ? [[old ? 'Earlier scenario' : 'Scenario', `${slot}${W.current?.name === name ? ' · open now' : ''}${old ? ' · read only' : ''}`], ['Simulated date', fmtDate(x.clock)], ['Open items', plural(x.open, 'open item', 'open items')]]
      : [['Space', slot], ['What is stored', 'Storage that can\'t be read here; it is deleted as a whole']];
  const ok = await openPreview($('#pre-dlg'), {
    title: kind === 'legacy' ? 'Delete the workspace from an earlier version?' : `Delete ${label.toLowerCase()}?`, rows, danger: true,
    records: 'The deletion of this one database from this browser. Other scenarios are not affected.',
    note: 'If it has changed since you opened this page, nothing is deleted and you are told. If another tab has it open, the deletion waits until that tab is closed.',
    go: kind === 'legacy' ? 'Delete it' : `Delete ${label.toLowerCase()}`,
  });
  if (!ok) return;
  const r = kind === 'legacy' ? await W.deleteLegacy() : kind === 'odd' ? await W.deleteUnreadable(name, x.fingerprint) : await W.deleteScenario(name, x.workspace_id);
  deleteOutcome(r, label);
  render();
}

export function render() {
  if (!W) return;
  header();
  const hash = location.hash || '#/';
  const parts = hash.slice(2).split('/');
  const known = ['', 'queue', 'scenarios', 'app', 'payout', 'loan', 'end', 'policy', 'data', 'guide'];
  const ro = W.readOnly() && ['queue', 'app', 'payout', 'loan', 'end'].includes(parts[0]);
  if (!known.includes(parts[0])) {
    setFlash(problem('Page not found', { reason: 'This link is from an earlier version.', next: 'You are on the home page.' }, '', 'warn'), false);
    history.replaceState(null, '', '#/');
    parts[0] = '';
  }
  let html, after = null;
  if (parts[0] !== 'app' || ro) leaveAppPage();
  if (parts[0] !== 'payout' || ro) leavePayout();
  if (!ro) leaveReadOnly();
  if (ro) { const p = readOnlyPage(W, parts, { takeFlash, noticeHtml }); html = p.html; after = p.after ?? null; }
  else if (parts[0] === 'queue') html = queue();
  else if (parts[0] === 'scenarios') html = scenarios();
  else if (parts[0] === '') html = home();
  else if (parts[0] === 'guide') html = guidePage(W, H, parts[1]);
  else {
    const p = renderPage(W, parts, H);
    html = typeof p === 'string' ? p : p.html;
    after = typeof p === 'string' ? null : p.after ?? null;
  }
  const same = hash === lastHash;
  const active = document.activeElement, keep = same && active?.id && view.contains(active) ? { id: active.id, start: active.selectionStart, end: active.selectionEnd } : null;
  const onMessage = same && !keep && Boolean(view.querySelector('.js-flash')?.contains(active));
  const openParts = same ? [...view.querySelectorAll('details[id]')].filter(d => d.open).map(d => d.id) : [];
  lastHash = hash;
  view.innerHTML = html;
  guidePanel();
  for (const id of openParts) { const d = document.getElementById(id); if (d) d.open = true; }
  after?.();
  const f = view.querySelector('.js-flash .msg');
  if (f && flashFocus) { focusOn(f); flashFocus = false; }
  else if (onMessage) view.querySelector('.js-flash .msg')?.focus({ preventScroll: true });
  else if (keep) {
    const el = document.getElementById(keep.id);
    if (el && !el.disabled) {
      el.focus({ preventScroll: true });
      if (typeof keep.start === 'number' && 'setSelectionRange' in el) { try { el.setSelectionRange(keep.start, keep.end); } catch {   } }
    }
  }
}
let lastHash = null;
function guidePanel() {
  let root = document.getElementById('guide-root');
  if (!root) { root = document.createElement('div'); root.id = 'guide-root'; document.body.append(root); }
  const html = panelHtml(W, H), focused = root.contains(document.activeElement) ? document.activeElement.dataset?.guide ?? null : null;
  root.innerHTML = html;
  document.body.classList.toggle('guiding', Boolean(html));
  document.documentElement.style.setProperty('--gw-top', `${document.querySelector('.shell')?.offsetHeight ?? 64}px`);
  const narrow = window.matchMedia('(max-width: 1099px)').matches;
  document.body.style.paddingBottom = html && narrow ? `${root.firstElementChild.offsetHeight + 12}px` : '';
  if (focused) root.querySelector(`[data-guide="${focused}"]`)?.focus({ preventScroll: true });
}
const H = { takeFlash, noticeHtml, runOp, simEvent, setFlash, render, go, $, announce, humanise, noScenario, unreadableOpen, openClock, present };

document.addEventListener('click', async e => {
  const close = e.target.closest('[data-close]');
  if (close) { close.closest('dialog').close(); return; }
  const a = e.target.closest('[data-act]');
  if (!a) return;
  const act = a.dataset.act;
  if (act === 'sim') openSim();
  else if (act === 'create') await createSlot(Number(a.dataset.slot));
  else if (act === 'auto') await runOp('set_auto_approval', { enabled: a.dataset.on === '1' });
  else if (act === 'open') { await W.open(a.dataset.name); go('#/queue'); }
  else if (act === 'delete') await deleteFlow(a.dataset.name, ['scenario', 'earlier_scenario', 'unreadable'].includes(W.listing.find(x => x.name === a.dataset.name)?.status) ? 'scenario' : 'odd');
  else if (act === 'delete-odd') await deleteFlow(a.dataset.name, 'odd');
  else if (act === 'delete-legacy') await deleteFlow('ledgerlight-workspace', 'legacy');
  else if (act === 'finish') { deleteOutcome(await W.finishDeletion(a.dataset.name), `${a.dataset.name.startsWith('ledgerlight-wb3-') ? 'Scenario' : 'Earlier scenario'} ${a.dataset.name.slice(-1)}`); render(); }
  else if (act === 'send-info') { $('#sim-dlg').close(); await supplyFlow(W, H, a.dataset.app); }
  else if (act === 'refresh') { W.refreshList(); render(); }
  else if (act === 'reload') location.reload();
});
$('#clock-btn').addEventListener('click', openClock);
$('#sim-btn').addEventListener('click', openSim);
$('#help-btn').addEventListener('click', () => $('#help-dlg').showModal());
$('#help-dlg .js-rate-help').textContent = interestText({ monthly_rate: MONTHLY_RATE_TEXT });
window.addEventListener('hashchange', () => {
  if (flashShown) { flash = ''; flashShown = false; }
  const toMessage = Boolean(flash) && flashFocus;
  render();
  const target = view.querySelector('[data-focus-on-open]');
  if (!toMessage) (target ?? view).focus({ preventScroll: true });
  if (target) target.scrollIntoView({ block: 'center' }); else window.scrollTo(0, 0);
});
const again = async () => { if (W) { await W.recheck(); render(); } };
window.addEventListener('focus', again);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') again(); });

async function boot() {
  try {
    const ctx = await loadContext();
    W = createWorkbench(ctx, () => {
      if (!W) return;
      const appPage = view.querySelector('.js-app-page');
      if (['', 'queue', 'scenarios'].includes((location.hash || '#/').slice(2).split('/')[0]) || !appPage) render();
      else if (W.notice) noticeInPlace(appPage);
    });
    W.refreshList().then(async () => { if (!W.current) { if (guideActive()) await W.enterPractice(); else await W.openDefault(); } });
    render();
  } catch (e) {
    view.innerHTML = `<main><div class="wrap">${problem('The workbench could not start', { reason: esc(e?.message || String(e)), next: 'Reload the page.' })}</div></main>`;
  }
}
boot();
