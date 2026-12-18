
import { GROUP_TITLES, MONO, queueOf } from '../workbench/rows.mjs';
import { headlineFor, statusSummary } from '../workbench/guidance.mjs';
import { interestText, noticeText, optionOf } from '../workbench/review-logic.mjs';
import { endingOf, loanView, stageOf } from '../workbench/loan-logic.mjs';
import { drawCharts, evidenceView, filter, icon, openLayers, recordsView } from '../workbench/evidence.mjs';
import { ICON, badge, esc, fmtDate, focusOn, gbp, money, problem, stages } from '../workbench/ui.mjs';
import { applicationStatus } from '../lender/status.mjs';
import { brief } from '../ui/brief.mjs';

export const READ_ONLY_IMPORTS = Object.freeze({
  '../workbench/rows.mjs': ['GROUP_TITLES', 'MONO', 'queueOf'],
  '../workbench/guidance.mjs': ['headlineFor', 'statusSummary'],
  '../workbench/review-logic.mjs': ['interestText', 'noticeText', 'optionOf'],
  '../workbench/loan-logic.mjs': ['endingOf', 'loanView', 'stageOf'],
  '../workbench/evidence.mjs': ['drawCharts', 'evidenceView', 'filter', 'icon', 'openLayers', 'recordsView'],
  '../workbench/ui.mjs': ['ICON', 'badge', 'esc', 'fmtDate', 'focusOn', 'gbp', 'money', 'problem', 'stages'],
  '../lender/status.mjs': ['applicationStatus'],
  '../ui/brief.mjs': ['brief'],
});

const DECISION_WORDS = { approve: 'Approved', decline: 'Declined', request_information: 'Information requested' };
const PENDING_WORDS = { recorded: 'Recorded', not_found: 'Not found in this scenario', conflict: 'Conflict', unknown: 'Unknown' };
const PENDING_WHY = {
  recorded: "this operation is in the scenario's records; it will not be sent again",
  not_found: 'no matching record; this does not prove it was never saved anywhere',
  conflict: 'a record with the same operation id but different content is in this scenario; it will not be sent',
  unknown: 'the scenario or the waiting operation could not be read',
};
let W = null, view = null;

function banner() {
  const p = W.oldPending;
  const items = p?.items ?? [];
  const pending = items.length || p?.list === 'unknown'
    ? `<div class="msg warn" role="status" data-old-pending>${ICON.info}<div><b>An operation from the earlier version is waiting to be confirmed. This version will not send or retry it.</b>
      <ul>${items.map(x => `<li><span class="meta">${esc(String(x.command_id ?? 'unreadable entry'))}</span> · <b data-pending-outcome="${esc(x.outcome)}">${esc(PENDING_WORDS[x.outcome] ?? x.outcome)}</b>${PENDING_WHY[x.outcome] ? ` — ${esc(PENDING_WHY[x.outcome])}` : ''}</li>`).join('')}${p?.list === 'unknown' ? `<li><b data-pending-outcome="unknown">${PENDING_WORDS.unknown}</b> · the list of pending operations can't be read</li>` : ''}</ul></div></div>` : '';
  const which = W.oldState() ? `<p data-ro-open>Open now: earlier scenario ${esc(String(W.current.slot))}, read only.</p>`
    : `<p data-ro-open="unreadable">Earlier scenario ${esc(String(W.current.slot))} could not be read, so nothing from it is shown.</p>`;
  return `<div class="msg info ro-banner" role="status" data-read-only>${ICON.info}<div><b>Earlier scenario — read only. New features need a new scenario.</b>
    ${which}<p>You can look at everything recorded here, including the evidence and the original records. Nothing can be recorded, simulated or changed in it, and the date can't move.</p></div></div>${pending}`;
}

const wrap = (h, html) => `<main><div class="wrap js-ro-page">${h.takeFlash()}${h.noticeHtml()}${banner()}${html}</div></main>`;
const crumbs = status => `<div class="crumbs"><a class="back" href="#/queue">${ICON.back}Work queue</a>${status ? `<span class="meta">${esc(GROUP_TITLES[groupOf(status)][0])}</span>` : ''}</div>`;
const groupOf = status => ({ deciding: 'needs_decision', awaiting_information: 'waiting_information', offer_waiting: 'waiting_business', ready_to_pay_out: 'ready_to_pay_out', repaying: 'repaying' }[status] || 'closed');
const off = what => `<p class="meta ro-off" data-ro-off>${esc(what)} is not available: an earlier scenario is read only.</p>`;

function unknownApp(h, id) {
  return wrap(h, problem('That application is not in this earlier scenario', { saved: 'Nothing changed.', notSaved: 'Nothing.', input: 'Nothing was entered.',
    next: `There is no application ${esc(id)} here. Open one from the work queue.` }, '<a class="btn btn-quiet btn-sm" href="#/queue">Back to the work queue</a>', 'warn'));
}


function queuePage(h) {
  const s = W.oldState(), ctx = W.contexts.earlier;
  if (!s) return wrap(h, problem(`Earlier scenario ${W.current.slot} can't be read`, { saved: 'Nothing changed.', notSaved: 'Nothing.', input: 'Nothing was entered.', next: 'It can be deleted as a whole from Scenarios, or left.' }, '<a class="btn btn-quiet btn-sm" href="#/scenarios">Go to scenarios</a>', 'warn'));
  const q = queueOf(ctx, s, W.oldEvents());
  const row = r => `<tr><td class="c-biz"><div class="biz"><span class="mono" aria-hidden="true">${esc(r.mono)}</span><div><b>${esc(r.name)}</b><div class="meta">${esc(r.id)} · ${esc(r.purpose)}</div></div></div></td>
    <td class="num"><b>${esc(r.request)}</b><div class="meta">Received ${fmtDate(r.received)}</div></td><td>${badge(r.engine)}<div class="meta" style="margin-top:4px">${esc(r.engineNote)}</div></td>
    <td><div class="next"><div><b>${esc(r.task)}</b><div class="meta">${esc(r.sub)}</div></div><a class="btn btn-quiet btn-sm" href="${r.href.replace('#/payout/', '#/app/')}" aria-label="Open ${esc(r.name)}, ${esc(r.id)} (read only)">Open</a></div></td></tr>`;
  const group = g => (g.rows.length
    ? `<section class="qgroup" style="margin-top:22px" aria-labelledby="g-${g.id}"><h2 id="g-${g.id}">${esc(g.title)} <span class="count">${g.rows.length}</span></h2><div class="panel"><div class="tbl-wrap"><table class="qtable"><thead><tr><th scope="col">Business and application</th><th scope="col">Request</th><th scope="col">Engine says</th><th scope="col">Where it stands</th></tr></thead><tbody>${g.rows.map(row).join('')}</tbody></table></div></div></section>`
    : `<section class="qgroup is-empty" style="margin-top:22px"><h2>${esc(g.title)} <span class="count">0</span> <span class="meta" style="font-weight:400">· ${esc(g.empty)}</span></h2></section>`);
  return wrap(h, `<h1 style="margin-top:6px">Work queue · earlier scenario ${esc(W.current.slot)}</h1>
    <p class="meta" style="margin-top:4px;font-size:var(--s0)">Read only · today ${fmtDate(s.clock)} · ${q.total} ${q.total === 1 ? 'application' : 'applications'}</p>
    ${off('Receiving an application')}
    ${q.groups.map(group).join('')}`);
}


function appView(h, id) {
  const s = W.oldState(), ctx = W.contexts.earlier;
  if (!s || !Object.hasOwn(s.apps, id)) return unknownApp(h, id);
  const app = s.apps[id], c = ctx.cases.get(app.merchant_id), status = applicationStatus(s, id), d = app.decision;
  const v = 0, o = optionOf(ctx, app, v), b = brief({ result: o.result, application: o.application });
  view = { kind: 'app', id, version: v };
  const events = W.oldEvents(), ev = events.find(e => e.application_id === id && e.type === 'decision_recorded');
  const offer = app.offer_id ? s.offers[app.offer_id] : null;
  const loan = offer?.loan_id ? s.loans[offer.loan_id] : null;
  const sum = statusSummary(s, events, id);
  const v0 = app.versions[0];
  return {
    html: wrap(h, `${crumbs(status)}
      <div class="app-head"><div class="who-line"><span class="mono" aria-hidden="true">${esc(MONO(c.display_name))}</span><div><h1>${esc(c.display_name)}</h1><p>${esc(app.id)} · ${esc(c.sector)}</p></div></div>
        <dl class="terms"><div><dt>Asked for</dt><dd>${money(v0.amount)}</dd></div><div><dt>Term</dt><dd>${v0.term} months</dd></div><div class="hide-sm"><dt>For</dt><dd style="font-size:var(--s0)">${esc(app.purpose)}</dd></div></dl></div>
      <p class="meta dates-line" style="margin-top:8px">Received ${fmtDate(app.received_on)} · today ${fmtDate(s.clock)}</p>
      ${stages(stageOf(status))}
      <div class="strip sum" role="group" aria-label="Where this application stands">${sum.cells.map(([k, cell]) => `<div${cell.off ? ' class="off"' : ''}><span class="k">${esc(k)}</span>${cell.html}</div>`).join('')}<div><span class="k">Who acts next</span><b>${esc(sum.who)}</b></div></div>
      ${off('Deciding, reviewing or recording terms')}
      <section class="panel brief" id="brief" aria-labelledby="h-brief" style="margin-top:16px">
        <div class="col-h"><h2 id="h-brief">${ICON.engine}Engine recommendation · version ${v}</h2><span class="src">${money(o.snap.amount)} over ${o.snap.term} months</span></div>
        <div class="verdict">${badge(o.snap.recommendation)}<p class="headline">${esc(headlineFor(o.snap, b.headline, o.result))}</p></div>
        <ul class="factlist">${b.facts.map(f => `<li class="fact" id="fact-${f.no}" tabindex="-1"><div class="f-head"><span class="f-no" aria-hidden="true">${f.no}</span><h3 class="f-title">${esc(f.title)}</h3><span class="tag ${f.res.kind || 'plain'}">${esc(f.res.text)}</span></div><p class="f-work">${f.work}</p>${f.links.length ? `<div class="f-links">${f.links.map(l => factLink(l, f.no)).join('')}</div>` : ''}</li>`).join('')}</ul>
      </section>
      <section class="panel col" style="margin-top:16px" aria-labelledby="h-versions"><div class="col-h"><h2 id="h-versions">Options recorded</h2></div>
        <ul class="vlist">${app.versions.map(x => `<li><span><b>Version ${x.terms_version}</b> · ${money(x.amount)} · ${x.term} mo · ${x.terms_version === 0 ? 'the request as made' : 'recorded'}</span>${badge(x.recommendation)}</li>`).join('')}</ul>
        ${app.reviews.length ? `<h3 class="sub-h">Reviews recorded</h3><ul>${app.reviews.map((r, i) => `<li><b>${esc(r.check)}</b> · ${r.outcome === 'explained' ? 'explained' : 'not explained'} · version ${r.terms_version} <span class="user-text" data-ro-review="${i}"></span></li>`).join('')}</ul>` : ''}
      </section>
      <section class="panel col" id="decided" style="margin-top:16px" aria-labelledby="h-decided"><div class="col-h"><h2 id="h-decided">${ICON.person}Your decision</h2>${ev ? `<span class="src">Recorded ${fmtDate(ev.date)}</span>` : ''}</div>
        ${d ? `<div class="recorded"><span class="who">${esc(DECISION_WORDS[d.decision])} · version ${d.terms_version}</span>
          <dl class="outcome"><dt>Main risks</dt><dd class="user-text" data-ro-text="risks"></dd><dt>Mitigants</dt><dd class="user-text" data-ro-text="mitigants"></dd><dt>Recommendation</dt><dd class="user-text" data-ro-text="recommendation"></dd></dl>
          <div class="notice-pv"><b>Notice to the business · simulated, not sent</b><q class="user-text" data-ro-text="notice"></q></div></div>` : '<p class="meta">No decision was recorded.</p>'}
        ${offer ? `<dl class="offer-terms"><dt>Offer</dt><dd>${money(offer.amount)} over ${offer.term} months · ${gbp(offer.instalment)} a month · valid until ${fmtDate(offer.valid_until)}</dd><dt>Interest</dt><dd>${esc(interestText(offer))}</dd></dl>` : ''}
        <div class="acts" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">${loan?.disbursed_on ? `<a class="btn btn-quiet btn-sm" href="#/loan/${esc(id)}">See the loan</a>` : ''}${['deciding', 'awaiting_information', 'offer_waiting', 'ready_to_pay_out'].includes(status) ? '' : `<a class="btn btn-quiet btn-sm" href="#/end/${esc(id)}">See how it ended</a>`}</div>
      </section>
      <div class="evidence-for"><p class="meta" style="margin-top:24px">Evidence for version ${v}: the same records; amounts that depend on the terms use ${money(o.snap.amount)} over ${o.snap.term} months.</p>${evidenceView({ result: o.result, application: o.application })}</div>`),
    after: () => {
      const root = document.querySelector('.js-ro-page');
      root?.querySelectorAll('[data-ro-text]').forEach(el => { const k = el.dataset.roText; el.textContent = k === 'notice' ? (ev ? noticeText(ev.body.notice) : '') : ev?.body.opinion?.[k] ?? ''; });
      root?.querySelectorAll('[data-ro-review]').forEach(el => { el.textContent = app.reviews[+el.dataset.roReview]?.note ?? ''; });
      if (openLayers.has('monthly')) drawShown();
    },
  };
}

const factLink = (l, n) => (l.kind === 'records'
  ? `<button type="button" class="link-btn" data-ro-records="${esc(l.view)}" data-from="fact-${n}">${esc(l.label)}${icon('right', 12)}</button>`
  : `<a href="#${esc(l.target)}" data-goto="${esc(l.target)}" data-from="fact-${n}">${esc(l.label)}${icon('right', 12)}</a>`);


function loanPageRO(h, id) {
  const s = W.oldState();
  if (!s || !Object.hasOwn(s.apps, id)) return unknownApp(h, id);
  const L = loanView(s, W.oldEvents(), id);
  if (!L) return wrap(h, problem('No loan has been paid out for this application', { saved: 'Nothing changed.', notSaved: 'Nothing.', input: 'Nothing was entered.', next: 'Open the application.' }, `<a class="btn btn-quiet btn-sm" href="#/app/${esc(id)}">Open the application</a>`, 'warn'));
  view = { kind: 'loan', id };
  const { loan, pos, status } = L, c = W.contexts.earlier.cases.get(L.app.merchant_id);
  const word = { paid: 'Paid', due: 'Due today', next: 'Next · not due yet', later: 'Not due' };
  return wrap(h, `${crumbs(status)}<h1 style="margin-top:6px">${esc(c.display_name)} · ${esc(id)}</h1>
    <p class="meta dates-line">Paid out ${fmtDate(loan.disbursed_on)} (simulated) · today ${fmtDate(s.clock)}${L.settledOn ? ` · repaid in full ${fmtDate(L.settledOn)}` : ''}</p>
    ${off('Receiving a payment or moving the date')}
    <dl class="offer-terms" style="margin-top:12px"><dt>Paid out</dt><dd>${money(pos.paid_out)}</dd><dt>Instalments paid</dt><dd>${pos.instalments_paid} of ${loan.schedule.rows.length}</dd><dt>Principal received</dt><dd>${gbp(pos.principal_received)}</dd><dt>Interest received</dt><dd>${gbp(pos.interest_received)}</dd><dt>Principal still owed</dt><dd>${gbp(pos.remaining_principal)}</dd><dt>Total repayable</dt><dd>${gbp(L.summary.total)}, of which interest ${gbp(L.summary.interest)}</dd></dl>
    <section aria-labelledby="h-sched" style="margin-top:22px"><h2 id="h-sched">Repayment schedule</h2><div class="panel sched-wrap"><table class="rows"><thead><tr><th scope="col">No.</th><th scope="col">Due</th><th scope="col" class="n">Interest</th><th scope="col" class="n">Principal</th><th scope="col" class="n">Payment</th><th scope="col">Status</th></tr></thead>
      <tbody>${L.rows.map(r => `<tr><td class="num">${r.no}</td><td>${fmtDate(r.due_on)}</td><td class="n num">${gbp(r.interest)}</td><td class="n num">${gbp(r.principal)}</td><td class="n num">${gbp(r.payment)}</td><td>${word[r.state]}</td></tr>`).join('')}</tbody></table></div></section>`);
}

function endPageRO(h, id) {
  const s = W.oldState();
  if (!s || !Object.hasOwn(s.apps, id)) return unknownApp(h, id);
  const e = endingOf(W.contexts.earlier, s, W.oldEvents(), id);
  view = { kind: 'end', id };
  if (!e) return wrap(h, problem('This application has not ended', { saved: 'Nothing changed.', notSaved: 'Nothing.', input: 'Nothing was entered.', next: 'Open the application.' }, `<a class="btn btn-quiet btn-sm" href="#/app/${esc(id)}">Open the application</a>`, 'warn'));
  return {
    html: wrap(h, `${crumbs(applicationStatus(s, id))}<h1 style="margin-top:6px">${esc(e.title)}</h1><p class="meta">${esc(e.who)}</p>
      <section class="panel ending" style="margin-top:16px"><dl class="outcome"><dt>Saved</dt><dd>${esc(e.saved)}</dd>${e.notice ? '<dt>Notice (simulated, not sent)</dt><dd><q class="user-text" data-ro-notice></q></dd>' : ''}<dt>Did not happen</dt><dd>${esc(e.not)}</dd><dt>What can happen next</dt><dd>${esc(e.next)}</dd></dl></section>`),
    after: () => { const q = document.querySelector('[data-ro-notice]'); if (q) q.textContent = e.notice; },
  };
}

export function readOnlyPage(w, parts, h) {
  W = w;
  const id = decodeURIComponent(parts[1] ?? '');
  const out = parts[0] === 'queue' ? queuePage(h) : parts[0] === 'loan' ? loanPageRO(h, id) : parts[0] === 'end' ? endPageRO(h, id) : appView(h, id);
  return typeof out === 'string' ? { html: out } : out;
}

export function leaveReadOnly() { view = null; }


const DRAWER_OWNER = 'read-only';
let opener = null, lastFig = null, briefOrigin = null;

function shown() {
  const s = W?.oldState();
  if (!view || view.kind !== 'app' || !s || !Object.hasOwn(s.apps, view.id)) return null;
  const o = optionOf(W.contexts.earlier, s.apps[view.id], view.version);
  return { result: o.result, application: o.application };
}
function drawShown() { const app = shown(); if (app) drawCharts(app); }

function showRecords(name, month) {
  const app = shown(), out = app && recordsView(name, app, month);
  if (!out) return;
  document.getElementById('dr-kicker').textContent = app.application.display_name;
  document.getElementById('dr-title').textContent = out.title;
  document.getElementById('dr-scope').textContent = `${out.scope} Synthetic records generated for this demonstration. Earlier scenario, read only.`;
  const b = document.getElementById('dr-body');
  b.innerHTML = out.body; b.scrollTop = 0;
}
function openRecords(name, btn) {
  const drawer = document.getElementById('drawer');
  opener = btn; filter.diffOnly = false;
  drawer.dataset.owner = DRAWER_OWNER;
  showRecords(name);
  if (!drawer.open) {
    drawer.showModal();
    drawer.addEventListener('close', () => { if (opener && document.contains(opener)) opener.focus(); }, { once: true });
  }
  document.getElementById('dr-title').focus();
}
function goTo(targetId, from) {
  const t = document.getElementById(targetId);
  if (!t || !t.closest('.js-ro-page')) return;
  let d = t.closest('details.layer');
  while (d) { d.open = true; openLayers.add(d.dataset.layer); d = d.parentElement.closest('details.layer'); }
  if (from) { briefOrigin = from; t.querySelectorAll('.back-row[hidden]').forEach(b => { b.hidden = false; }); }
  t.scrollIntoView({ block: 'start' });
  focusOn(t);
  if (openLayers.has('monthly')) drawShown();
}
const scrollFocus = el => { if (el) { el.scrollIntoView({ block: 'start' }); focusOn(el); } };

document.addEventListener('click', e => {
  const page = e.target.closest?.('.js-ro-page'), drawer = e.target.closest?.('#drawer')?.dataset.owner === DRAWER_OWNER;
  if ((!page && !drawer) || !shown()) return;
  const t = e.target;
  const rec = t.closest('[data-ro-records], [data-records]');
  if (rec) { e.preventDefault(); openRecords(rec.dataset.roRecords ?? rec.dataset.records, rec); return; }
  const day = t.closest('[data-dr]');
  if (day) { e.preventDefault(); showRecords(day.dataset.dr, +day.dataset.m); document.getElementById('dr-title').focus(); return; }
  if (t.closest('[data-diffonly]')) { filter.diffOnly = !filter.diffOnly; showRecords('settlements'); document.querySelector('[data-diffonly]')?.focus(); return; }
  if (!page) return;
  const go = t.closest('[data-goto]');
  if (go) { e.preventDefault(); goTo(go.dataset.goto, go.dataset.from || null); return; }
  if (t.closest('[data-back-brief]')) { e.preventDefault(); scrollFocus(document.getElementById(briefOrigin || 'brief')); return; }
  const fn = t.closest('a[data-fn]');
  if (fn) { e.preventDefault(); lastFig = fn; goTo(`fn-${fn.dataset.fn}`, null); return; }
  if (t.closest('a[data-back]')) { e.preventDefault(); if (lastFig && document.contains(lastFig)) { lastFig.scrollIntoView({ block: 'center' }); lastFig.focus(); } }
});
document.addEventListener('toggle', e => {
  const d = e.target;
  if (!(d instanceof HTMLDetailsElement) || !d.dataset.layer || !d.closest('.js-ro-page') || !shown()) return;
  if (d.open) openLayers.add(d.dataset.layer); else openLayers.delete(d.dataset.layer);
  if (d.open && d.dataset.layer === 'monthly') drawShown();
}, true);
