
import { DEMOS, demoById, nextOp, progressOf } from './guide-steps.mjs';
import { ICON, esc, openPreview, problem } from './ui.mjs';

const KEY = 'ledgerlight.guide.v1';
let W = null, H = null;
let busy = false;
let collapsed = false;
const narrow = () => window.matchMedia('(max-width: 1099px)').matches;

function saved() {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; }
}
function save(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch {   } }

export const guideActive = () => Boolean(saved()?.active);

function place() {
  const v = saved(), id = W?.current?.workspace_id;
  if (!v || !demoById(v.demo)) return null;
  return { demo: demoById(v.demo), seen: v.workspace_id === id ? v.seen ?? [] : [] };
}
const view = () => ({ ctx: W.ctx, state: W.state(), events: W.events() });
const progress = () => { const p = place(); return p && W.state() ? { p, pr: progressOf(p.demo, view(), p.seen) } : null; };

export function guidePage(w, h, target = '') {
  W = w; H = h;
  const now = W.inPractice() ? progress() : null;
  const card = d => `<section class="panel entry guide-card${d.id === target ? ' is-target" data-focus-on-open tabindex="-1' : ''}" id="gc-${d.id}" aria-labelledby="g-${d.id}">
      <h2 id="g-${d.id}">${esc(d.name)}</h2>
      <p class="meta">${esc(d.short)} · about ${esc(d.minutes)} minutes</p>
      <p>${esc(d.about)}</p>
      <ul class="guide-shows">${d.shows.map(s => `<li>${ICON.ok}${esc(s)}</li>`).join('')}</ul>
      <div class="acts"><button type="button" class="btn btn-primary" data-guide="start" data-demo="${d.id}">Start</button></div>
    </section>`;
  return `<main><div class="wrap">${H.takeFlash()}
    <div class="crumbs"><a class="back" href="#/">${ICON.back}Home</a></div>
    <h1 style="margin-top:6px">Guided walkthrough</h1>
    <p class="lede-sm">Two short walkthroughs on the live workbench.</p>
    ${HOW}
    <p class="meta">Practice data is kept separate from your scenarios.</p>
    ${now && !now.pr.finished && !now.pr.offPath ? `<p style="margin-top:12px"><button type="button" class="btn btn-quiet" data-guide="resume">Continue: ${esc(now.p.demo.name)}</button></p>` : ''}
    <div class="entries">${DEMOS.map(card).join('')}</div>
    <p style="margin-top:16px"><a class="btn btn-quiet btn-sm" href="#/">Skip</a></p>
  </div></main>`;
}

const HOW = `<div class="gw-how">${ICON.info}<div><b>How it works</b><span>Select Run this step to perform an action or Continue to move on. You can complete the walkthrough without entering any data.</span></div></div>`;
const RESTART_ICON = '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2.6 7a4.4 4.4 0 1 0 1.3-3.1M2.4 1.8v2.6H5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export function panelHtml(w, h) {
  W = w; H = h;
  if (!W.inPractice()) return '';
  const now = W.state() ? progress() : null;
  const pr = now?.pr, inStep = Boolean(pr && pr.step && !pr.offPath && !pr.finished);
  const status = !now ? '' : pr.offPath ? 'Stopped' : pr.finished ? 'Complete' : `Step ${pr.index + 1} of ${pr.total}`;
  const bar = inStep || pr?.finished
    ? `<ol class="gw-bar" aria-hidden="true">${now.p.demo.steps.map((x, i) => `<li class="${pr.finished || i < pr.index ? 'done' : i === pr.index ? 'now' : ''}"></li>`).join('')}</ol>` : '';
  const head = `<div class="gw-head">
      <div class="gw-head-row"><span class="gw-label">Guided walkthrough</span>
        <span class="gw-head-acts"><button type="button" class="gw-toggle" data-guide="toggle" aria-expanded="${collapsed ? 'false' : 'true'}">${collapsed ? 'Show' : 'Hide'}</button><button type="button" class="gw-exit" data-guide="exit">Exit walkthrough</button></span></div>
      ${now ? `<p class="gw-demo">${esc(now.p.demo.name)}</p>` : ''}
      ${status ? `<p class="gw-status"><b>${esc(status)}</b>${collapsed && inStep ? ` · ${esc(pr.step.title)}` : ''}</p>` : ''}${bar}
    </div>`;
  const foot = `<div class="guide-foot"><a class="gw-foot-btn" href="#/guide">${ICON.back}All walkthroughs</a><button type="button" class="gw-foot-btn" data-guide="restart">${RESTART_ICON}Restart</button></div>`;
  const wrap = body => `<aside class="gw-panel${collapsed ? ' is-collapsed' : ''}" aria-label="Guided walkthrough">${head}<div class="guide-body">${body}</div>${foot}</aside>`;
  if (!W.state()) return wrap('<p class="meta" role="status">Loading practice…</p>');
  if (!now) return wrap(`<h2 class="guide-title">Choose a walkthrough</h2><div class="guide-acts"><a class="btn btn-primary gw-main" href="#/guide">All walkthroughs</a></div>`);
  const { p } = now;
  if (pr.offPath) {
    return wrap(`<h2 class="guide-title">This practice has left the walkthrough</h2>
      <p class="guide-text">${esc(pr.offPath)} Restart to follow it again.</p>
      <div class="guide-acts"><button type="button" class="btn btn-primary gw-main" data-guide="restart">Restart walkthrough</button></div>`);
  }
  if (pr.finished) {
    const other = DEMOS.find(d => d.id !== p.demo.id);
    return wrap(`<h2 class="guide-title">Walkthrough complete</h2>
      ${other ? `<div class="guide-acts"><button type="button" class="btn btn-primary gw-main" data-guide="start" data-demo="${other.id}">Next: ${esc(other.name)}</button></div>` : ''}`);
  }
  const s = pr.step, g = pr.g, where = s.where(g);
  const primary = s.kind === 'do'
    ? `<button type="button" class="btn btn-primary gw-main" data-guide="doit"${busy ? ' disabled' : ''}>${busy ? 'Working…' : 'Run this step'}</button>`
    : `<button type="button" class="btn btn-primary gw-main" data-guide="next">Continue${ICON.chev}</button>`;
  const other = `<button type="button" class="gw-where" data-guide="show">${s.kind === 'do' ? 'Or do it yourself:' : 'Show on page:'} <span>${esc(where.label)}</span>${ICON.chev}</button>`;
  return wrap(`${pr.index === 0 ? HOW : ''}
      <h2 class="guide-title" id="guide-step" tabindex="-1">${esc(s.title)}</h2>
      <p class="guide-text">${esc(s.text(g))}</p>
      <div class="guide-acts">${primary}${other}</div>`);
}

function show(where, fold = true) {
  if (fold && narrow() && !collapsed) collapsed = true;
  const point = () => {
    if (where.open) { const d = document.querySelector(where.open); if (d) d.open = true; }
    const el = document.querySelector(where.selector);
    if (!el) return;
    const shell = document.querySelector('.shell');
    const topSpace = shell && getComputedStyle(shell).position === 'sticky' ? shell.offsetHeight : 0;
    const panel = document.querySelector('.gw-panel');
    const bottomSpace = narrow() && panel ? panel.offsetHeight : 0;
    const r = el.getBoundingClientRect(), room = window.innerHeight - topSpace - bottomSpace;
    const offset = r.height < room ? topSpace + (room - r.height) / 2 : topSpace + 12;
    window.scrollBy({ top: r.top - offset, behavior: 'instant' });
    el.classList.add('guide-hl');
    setTimeout(() => el.classList.remove('guide-hl'), 2600);
  };
  H.go(where.hash);
  requestAnimationFrame(() => requestAnimationFrame(point));
}

function toCurrent() {
  const now = progress();
  if (!now) { H.render(); return; }
  const { pr } = now;
  collapsed = false;
  if (pr.step && !pr.offPath) show(pr.step.where(pr.g), false); else H.render();
  H.announce(pr.offPath ? 'This practice has left the walkthrough' : pr.finished ? 'Walkthrough complete' : `Step ${pr.index + 1} of ${pr.total}: ${pr.step.title}`);
}

async function start(demoId) {
  const demo = demoById(demoId);
  if (!demo) return;
  const wasIn = W.inPractice();
  if (!wasIn) { const r = await W.enterPractice(); if (r !== 'ok') { failed(r); return; } }
  if ((W.state()?.order.length ?? 0) > 0 || W.events().length > 1) {
    const ok = await openPreview(document.getElementById('pre-dlg'), {
      title: `Start “${demo.name}”?`,
      rows: [['Practice', 'Cleared and restarted on 15 Oct 2026.'], ['Your scenarios', 'Not affected.']],
      records: 'A new, empty practice with auto-approval on.', note: 'Your scenarios are not changed.', go: 'Start' });
    if (!ok) {
      if (!wasIn) { await W.leavePractice(); H.go('#/guide'); } else H.render();
      return;
    }
    const r = await W.restartPractice();
    if (r !== 'ok') { failed(r); return; }
  }
  save({ active: true, demo: demo.id, workspace_id: W.current.workspace_id, seen: [] });
  collapsed = false;
  toCurrent();
}

function failed(status) {
  H.setFlash(problem('Practice not available', { saved: 'Your scenarios are unchanged.', notSaved: 'The practice.', input: 'Nothing to re-enter.',
    next: status === 'blocked' ? 'Close the other tab using the practice, then try again.' : status === 'unavailable' ? 'Use a current version of Chrome or Edge.' : 'Reload the page and try again.' }, '', 'warn'));
  H.render();
}

async function doIt() {
  if (busy) return;
  const now = progress();
  if (!now || now.pr.offPath || !now.pr.step || now.pr.step.kind !== 'do') { H.render(); return; }
  const step = now.pr.step, at = W.current.workspace_id;
  let last = null;
  busy = true; H.render();
  try {
    for (let n = 0; n < 80; n++) {
      if (!W.inPractice() || W.current.workspace_id !== at) return;
      const op = nextOp(step, view());
      if (!op) break;
      const r = await W.run(op[0], op[1]);
      last = { type: op[0], r };
      if (r.status !== 'saved' && r.status !== 'already_saved') break;
    }
  } finally { busy = false; }
  if (last) H.present(last.type, last.r);
  if (!last || last.r.status === 'saved' || last.r.status === 'already_saved') toCurrent(); else H.render();
}

function next() {
  const v = saved(), now = progress();
  if (!v || !now || now.pr.offPath || !now.pr.step || now.pr.step.kind !== 'read') return;
  save({ ...v, workspace_id: W.current.workspace_id, seen: [...now.p.seen, now.pr.step.id] });
  toCurrent();
}

async function restart() {
  const p = place();
  const ok = await openPreview(document.getElementById('pre-dlg'), {
    title: 'Restart the practice?', rows: [['Practice', 'Cleared and restarted on 15 Oct 2026.'], ['Your scenarios', 'Not affected.']],
    records: 'A new, empty practice.', note: 'Your scenarios are not changed.', go: 'Restart' });
  if (!ok) return;
  const r = await W.restartPractice();
  if (r !== 'ok') { failed(r); return; }
  save({ active: true, demo: p?.demo.id ?? DEMOS[0].id, workspace_id: W.current.workspace_id, seen: [] });
  toCurrent();
}

async function exit() {
  const v = saved();
  if (v) save({ ...v, active: false });
  await W.leavePractice();
  H.go('#/');
}

document.addEventListener('click', async e => {
  const b = e.target.closest?.('[data-guide]');
  if (!b || !W) return;
  const what = b.dataset.guide;
  if (what === 'start') await start(b.dataset.demo);
  else if (what === 'resume') {
    const v = saved();
    if (!W.inPractice()) { const r = await W.enterPractice(); if (r !== 'ok') { failed(r); return; } }
    if (v) save({ ...v, active: true });
    toCurrent();
  }
  else if (what === 'doit') await doIt();
  else if (what === 'next') next();
  else if (what === 'show') { const now = progress(); if (now?.pr.step) show(now.pr.step.where(now.pr.g)); }
  else if (what === 'restart') await restart();
  else if (what === 'exit') await exit();
  else if (what === 'toggle') { collapsed = !collapsed; H.render(); }
});
