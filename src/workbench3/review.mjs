
import { POLICY } from '../engine/assess.mjs';
import { addDays } from '../engine/dates.mjs';
import { OFFER_VALID_DAYS } from '../engine/loan.mjs';
import { assessmentDates, mayRequestInformation, noticeFor } from '../engine/versions.mjs';
import { AMOUNT_RANGE, LAST_INTAKE_DATE, MAX_CANDIDATES, TERM_RANGE } from '../lender/model.mjs';
import { currentDataVersion } from '../lender/v3/model.mjs';
import { applicationStatus, decisionIn, roundOf } from '../lender/v3/status.mjs';
import { isSupported, SUPPORT } from '../lender/v3/supplements.mjs';
import { contextProblem, draftForm, draftProblem, judgeDraft, prepareFromForm, reviewForm } from '../lender-storage/v3/drafts.mjs';
import { makeCitation, rebuildCitation } from '../lender-storage/v3/citations.mjs';
import { limitNumber, STRESS_FALL } from '../lender-storage/citations.mjs';
import { brief } from '../ui/brief.mjs';
import * as V from '../ui/view.mjs';
import { drawCharts, evidenceView, filter, icon, openLayers, recordsView } from './evidence.mjs';
import { AFFORD_RATE, TOP_BAND, conditionLines, conditionsFor, decisionPayload, interestText, decisionProblems, dryRun, engineMet, factChoices, freezeDecision, itemText, itemsFor,
  noticeText, previewOf, recordedOptions, requestedItemText, supportWords, withOpinion } from './review-logic.mjs';
import { MONO, GROUP_TITLES, afterText, applicationLinks, approvedBy, canApplyText, groupOfStatus, lastDecision, linksHtml, verOf, versionWords } from './rows.mjs';
import { stageOf } from './loan-logic.mjs';
import { REASON_WORDS, flowOf } from './flow.mjs';
import { clearedAfterRecording, flush, formSaves, keptMine, later, loaded, overwriteNow, saveNow, sendDecision, touch, waitToLoad } from './form-saves.mjs';
import { ICON, badge, esc, fmtDate, focusOn, gbp, money, openPreview, plural, problem, recWords, result, small, stages, suggestWords } from './ui.mjs';
import { pastDeadline, allowedBasis, autoReason, autoRows, candidatesOf, carriedReview, changeText, itemSupportLabel, roundComparison, effectFor, engBadge, headlineFor, judgementFor, needsCard, noteFor, optionsFor, parseTerms, riskCard, statusSummary, vkey } from './guidance.mjs';

const CHECK_WHAT = { Q3: 'settlements', Q4: 'month-end balances', Q5: 'declared debts' };
const CHECK_RECORDS = { Q3: 'settlements', Q4: 'monthend', Q5: 'debts' };
const DECISION_WORDS = { approve: 'Approved', decline: 'Declined', request_information: 'Information requested' };
const SAVE_WORDS = { idle: '', saving: 'Saving the draft…', saved: 'Draft saved on this device', not_saved: 'Draft not saved', conflict: 'Another tab saved a draft of this form',
  stale: 'Draft not saved: the scenario changed', paused: 'Recording…', closed: '', superseded: 'Not saved yet: the terms were just confirmed; saving again under the confirmed round…',
  waiting: 'Waiting for the saves already on their way…' };
const NOTE_LIMITS = [20, 1000];
const chars = s => Array.from(String(s).trim()).length;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const vctx = (dv, tv) => ({ data_version: dv, terms_version: tv });
const sameV = (a, b) => a && b && a.data_version === b.data_version && a.terms_version === b.terms_version;
const vname = v => (v === null || v === undefined ? 'no option chosen yet' : versionWords(v));
const vshort = v => { const s = verOf(P.app(), v); return `${cap(versionWords(v))} · ${money(s.amount)} · ${s.term} months`; };
const ITEM_FORM = { 'I-POS': '59 daily card reports for February and March 2026' };
const itemForm = item => (SUPPORT[item]?.supply === 'package' ? ITEM_FORM[item] ?? 'Card reports' : 'A receipt only — this demo has no attachment or content for it');

let P = null;
const COUNT_WORD = { 1: 'One', 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five' };
let W = null, H = null;


function newPage(id) {
  const cur = W.current, name = cur.name, workspaceId = cur.workspace_id;
  const store = { transaction: (...a) => {
    if (!W.current || W.current.name !== name || W.current.workspace_id !== workspaceId) throw new Error('this scenario is no longer open');
    return W.current.store.transaction(...a);
  } };
  return {
    id, name, workspaceId, store, key: `${name}|${workspaceId}|${id}`,
    app: () => W.state().apps[id],
    seq: -1, data: null, loading: null, ready: false,
    chosen: null, forVersion: null, fields: { risks: '', mitigants: '', recommendation: '' }, citations: [], cards: new Map(), unbound: false,
    forms: {}, decision: null, info: { picked: null, for: null, note: '' }, preview: null, showAll: false, showR1: false, termsNeeds: null,
    frozen: null, locked: false, retry: null, notes: [], msg: null, lastArea: 'op-r',
  };
}

const alive = p => p !== null && P === p && W.current?.name === p.name && W.current?.workspace_id === p.workspaceId;

const pageOf = p => ({ workspace_id: p.workspaceId, lending_rules: W.ctx.lending_rules, manifest_sha256: W.ctx.supplements.manifest_sha256, known_seq: p.seq });
const deciding = status => status === 'deciding' || status === 'round2_deciding';

function makeForm(p, form, draftId, fields, { formContext = null, source = null } = {}) {
  const f = Object.assign(formSaves({ df: null, input: () => inputOf(f), alive: () => alive(p) && p.forms[form] === f,
    changed: kind => { if (kind !== 'saving') syncSeq(); if (kind === 'render') H.render(); else paint(); } }), { p, form, fields, source });
  f.df = draftForm({ name: p.name, store: p.store, page: pageOf(p), applicationId: p.id, form, myDraftId: draftId, formContext,
    stillEditable: async () => {
      const l = await W.reload();
      if (!l || l.status !== 'ok' || !Object.hasOwn(l.state.apps, p.id)) return { editable: false };
      return { editable: deciding(applicationStatus(l.state, p.id)), seq: l.meta.last_seq };
    } });
  p.forms[form] = f;
  return f;
}

const inputOf = f => (f.form === 'opinion' ? structuredClone({ fields: f.p.fields, for_version: f.p.forVersion, citations: f.p.citations })
  : f.form === 'terms' ? structuredClone({ fields: f.fields }) : structuredClone({ fields: f.fields, source_version: f.source }));


const nowContext = app => ({ round: roundOf(app), data_version: currentDataVersion(app) });

async function readDrafts(p, state) {
  const raw = form => p.store.transaction('readonly', tx => tx.get('drafts', [p.id, form]));
  const app = state.apps[p.id];
  const out = { notes: [], opinion: null, forms: [], termsNeeds: null };
  const op = await raw('opinion');
  let opId = null;
  if (op !== undefined) {
    const j = judgeDraft(op, { workspaceId: p.workspaceId, state });
    if (j.status === 'ignored') out.notes.push('A saved credit note draft could not be used and was left as it is; it is not shown.');
    else {
      opId = op.draft_id;
      const bad = j.citations.filter(x => x.problem !== null).length;
      if (bad) out.notes.push(`${plural(bad, 'inserted source', 'inserted sources')} could not be read and ${bad === 1 ? 'is' : 'are'} not shown. Your credit note text is not affected.`);
      const fv = op.for_version;
      out.opinion = { fields: { ...op.fields }, forVersion: fv === null ? null : { ...fv }, citations: j.citations.map(x => x.citation),
        unbound: j.status === 'unbound', chosen: j.status !== 'unbound' && j.bound ? vctx(fv.data_version, fv.terms_version) : null };
    }
  }
  out.forms.push(['opinion', opId, null, {}]);
  const terms = await raw('terms');
  const tj = terms === undefined ? null : judgeDraft(terms, { workspaceId: p.workspaceId, state });
  const usable = tj && (tj.status === 'ok' || tj.status === 'needs_confirmation');
  if (tj?.status === 'needs_confirmation') out.termsNeeds = { from: { ...tj.from }, now: { ...tj.now } };
  out.forms.push(['terms', usable ? terms.draft_id : null, usable ? { ...terms.fields } : { amount: '', term: '' }, { formContext: usable ? { ...terms.for_context } : nowContext(app) }]);
  if (tj && !usable) out.notes.push('A saved draft of other terms could not be used; it is not shown.');
  for (const dv of Object.keys(app.versions)) {
    for (const snap of app.versions[dv]) {
      for (const q of ['Q3', 'Q4', 'Q5']) {
        if (snap.flat[`${q}.result`] !== 'review') continue;
        const version = vctx(dv, snap.terms_version), form = reviewForm(version, q), d = await raw(form);
        const j = d === undefined ? null : judgeDraft(d, { workspaceId: p.workspaceId, state });
        out.forms.push([form, j?.status === 'ok' ? d.draft_id : null, j?.status === 'ok' ? { ...d.fields } : { outcome: '', note: '' }, { source: version }]);
      }
    }
  }
  return out;
}

function applyDrafts(p, read) {
  p.notes.push(...read.notes);
  if (read.opinion) {
    const o = read.opinion;
    p.fields = o.fields; p.forVersion = o.forVersion; p.citations = o.citations;
    if (o.unbound) p.unbound = true; else if (o.chosen !== null) p.chosen = o.chosen;
  }
  p.termsNeeds = read.termsNeeds;
  for (const [form, id, fields, extra] of read.forms) makeForm(p, form, id, fields, extra);
}

async function compute(p, state) {
  const versions = await recordedOptions(W.ctx, state.apps[p.id]);
  return { state, versions, status: applicationStatus(state, p.id), flow: flowOf(state, p.id) };
}

function syncSeq() {
  const seq = W.current?.loaded?.meta?.last_seq;
  if (P && Number.isSafeInteger(seq)) { for (const f of Object.values(P.forms)) f.df.seen(seq); }
}

async function load(p, seq) {
  const state = W.state();
  let read = null, data;
  try {
    if (!p.ready) read = await readDrafts(p, state);
    data = await compute(p, state);
  } catch (e) {
    p.loading = null;
    if (!alive(p)) return;
    throw e;
  }
  if (!alive(p)) { p.loading = null; return; }
  if (read) applyDrafts(p, read);
  p.data = data; p.seq = seq; p.ready = true;
  for (const f of Object.values(p.forms)) f.df.seen(seq);
  if (p.chosen && p.chosen.data_version !== currentDataVersion(p.app())) p.chosen = null;
  if (p.preview) p.preview = p.preview.dv === currentDataVersion(p.app()) ? { ...previewOf(W.ctx, p.app(), p.preview.dv, p.preview.amount, p.preview.term), conds: null } : null;
  const tf = p.forms.terms, ctxNow = nowContext(p.app()), bound = tf?.df.formContext;
  const moved = !!bound && (bound.round !== ctxNow.round || bound.data_version !== ctxNow.data_version);
  const blank = v => String(v ?? '').trim() === '';
  if (moved && tf.df.myDraftId === null && !tf.dirty && !tf.timer && !tf.conflict && tf.status !== 'saving' && !tf.inflight.size
    && blank(tf.fields.amount) && blank(tf.fields.term)) {
    tf.df.close();
    makeForm(p, 'terms', null, { amount: '', term: '' }, { formContext: ctxNow }).df.seen(seq);
    p.termsNeeds = null;
  } else p.termsNeeds = moved ? { from: bound, now: ctxNow } : null;
  for (const dv of Object.keys(p.app().versions)) for (const snap of p.app().versions[dv]) for (const q of ['Q3', 'Q4', 'Q5']) {
    const version = vctx(dv, snap.terms_version), form = reviewForm(version, q);
    if (snap.flat[`${q}.result`] === 'review' && !p.forms[form]) makeForm(p, form, null, { outcome: '', note: '' }, { source: version });
  }
  refreshCards(p);
  p.loading = null;
  H.render();
}

async function refreshCards(p) {
  if (!alive(p)) return;
  const meta = W.current.loaded?.meta, state = W.state();
  for (const c of p.citations) {
    const k = JSON.stringify(c);
    if (p.cards.has(k)) continue;
    p.cards.set(k, { status: 'reading' });
    const r = await rebuildCitation(W.ctx, meta, state, p.id, c);
    if (!alive(p)) return;
    p.cards.set(k, r); paint();
  }
}

async function retire(p) {
  const pending = Object.values(p.forms).filter(f => f.dirty || f.timer);
  await Promise.all(pending.map(f => { clearTimeout(f.timer); return f.df.save(inputOf(f)); }));
  for (const f of Object.values(p.forms)) f.df.close();
}


const opt = v => P.data.versions[vkey(v)];
const roundNow = () => roundOf(P.app());
const dvNow = () => currentDataVersion(P.app());
const reviewing = () => P.chosen ?? vctx(dvNow(), 0);
const opinionOk = () => withOpinion([{ id: 'A7' }], P.fields)[0].status === 'met';
const mismatch = () => P.chosen !== null && P.forVersion !== null && !(P.forVersion.round === roundNow() && sameV(P.forVersion, P.chosen));
const hasOpinion = () => Object.values(P.fields).some(t => t.trim() !== '') || P.citations.length > 0;
const bindNow = v => ({ round: roundNow(), data_version: v.data_version, terms_version: v.terms_version });
const condsFor = v => withOpinion(opt(v).conds, P.forVersion && !mismatch() && P.chosen && sameV(P.chosen, v) ? P.fields : { risks: '', mitigants: '', recommendation: '' });
const canApprove = v => engineMet(opt(v).conds) && W.state().clock <= LAST_INTAKE_DATE;
const canAsk = v => roundNow() === 1 && mayRequestInformation(opt(v).result);
const pickedItems = v => {
  const items = itemsFor(opt(v));
  if (P.info.picked === null || P.info.for !== vkey(v)) { P.info.picked = new Set(items.filter(x => x.required).map(x => x.id)); P.info.for = vkey(v); }
  return items;
};

const ROUND1_PHASES = ['waiting_for_business', 'nothing_can_arrive', 'sending_closed', 'ready_for_round2', 'round2_too_late'];

function head(app, c, state) {
  const v0 = app.versions.d0[0], d = V.dateLabel;
  return `<div class="crumbs"><a class="back" href="#/queue">${ICON.back}Work queue</a><span class="meta">${esc(GROUP_TITLES[groupOfStatus(P.data.status)][0])}</span></div>
    <div class="app-head"><div class="who-line"><span class="mono" aria-hidden="true">${esc(MONO(c.display_name))}</span><div><h1>${roundNow() === 2 ? '<span class="round-mark">Round 2 of 2</span> ' : ROUND1_PHASES.includes(P.data.flow.phase) ? '<span class="round-mark round-1">Round 1 of 2</span> ' : ''}${esc(c.display_name)}</h1><p>${esc(app.id)} · ${c.legal_form === 'limited_company' ? 'UK limited company' : esc(c.legal_form.replaceAll('_', ' '))} · ${esc(c.sector)} · trading since ${esc(V.monthLong(c.trading_start.slice(0, 7)))}</p></div></div>
      <dl class="terms"><div><dt>Requested</dt><dd>${money(v0.amount)}</dd></div><div><dt>Term</dt><dd>${v0.term} months</dd></div><div class="hide-sm"><dt>Purpose</dt><dd style="font-size:var(--s0)">${esc(app.purpose)}</dd></div></dl></div>
    <p class="meta dates-line" style="margin-top:8px">Data to ${esc(d(assessmentDates(c).data_to))}${dvNow() === 'd1' ? ' incl. reports received' : ''} · assessed ${esc(d(c.application_date))} · received ${esc(d(app.received_on))} · today ${esc(d(state.clock))}${deciding(P.data.status) ? ` · decide by ${esc(d(LAST_INTAKE_DATE))}` : ''}</p>${linksHtml(applicationLinks(state, W.events(), app.id))}`;
}
const offerUntil = () => addDays(W.state().clock, OFFER_VALID_DAYS);

function currentTask() {
  const st = P.data.status;
  if (deciding(st)) return P.chosen === null ? 'pick' : (!opinionOk() || mismatch()) ? 'opinion' : 'decide';
  if (['awaiting_information', 'information_received'].includes(st)) return 'flow-card';
  return '';
}

function strip() {
  const app = P.app(), dec = decisionIn(app, roundNow());
  const on = dec ? dec.version : P.chosen;
  const next = currentTask();
  const sum = statusSummary(W.state(), W.events(), P.id);
  const ctx = dec ? `Decided: ${versionWords(on)}` : on === null ? 'Version 0 · as requested' : cap(versionWords(on));
  const icons = { 'Credit decision': approvedBy(app) === 'auto' ? ICON.engine : ICON.person, "Business's reply": ICON.person, Payout: ICON.loan };
  const shown = on ?? vctx(dvNow(), 0);
  return `<div class="strip strip5 sum" role="group" aria-label="Where this application stands" data-live="strip">
    <div><span class="k">${ICON.person}${roundNow() === 2 ? 'Round 2 of 2 · ' : ''}${dec ? 'Decided on' : deciding(P.data.status) ? 'Version' : 'Round 1'}</span><b>${on === null ? (deciding(P.data.status) ? 'None selected' : esc(DECISION_WORDS[lastDecision(app).decision])) : esc(vshort(on))}</b></div>
    <div><span class="k">${ICON.engine}Engine</span>${engBadge(verOf(app, shown))}<span class="ctx">${esc(ctx)}</span></div>
    ${sum.cells.map(([k, c]) => `<div${c.off ? ' class="off"' : ''}><span class="k">${icons[k]}${k}</span>${c.html}</div>`).join('')}
    ${next ? `<div class="nx"><a class="btn btn-primary btn-sm" href="#${next}" data-jump="${next}">Go to next step</a></div>` : ''}</div>`;
}

function taskCard() {
  return `<div data-live="task">${roundNow() === 2 && deciding(P.data.status) ? '<p class="status-line">Round 2 of 2 · final review: no further information can be requested.</p>' : ''}</div>`;
}
const requestRow = () => optionsFor(pageInput()).rows.find(r => r.key === 'request_information' && !r.no) ?? null;

const plainJudgement = t => t.replace(/^Policy step \d+:\s*/, '').replace(/^All 3 requirements met$/, 'All 3 hard rules passed')
  .replace(/^(Time trading|Amount within limits|Repayments covered): not met$/, 'Hard rule failed: $1').replace(/a requirement not met means decline/, 'a failed hard rule means decline')
  .replace(/^./, ch => ch.toUpperCase());

function briefSection() {
  const v = reviewing(), o = opt(v), b = brief({ result: o.result, application: o.application });
  const CHIP = { ok: 'ok', warn: 'warn', bad: 'bad', plain: 'plain', '': 'plain' };
  const link = (l, n) => (l.kind === 'records'
    ? `<button type="button" class="link-btn" data-records="${esc(l.view)}" data-from="fact-${n}">${esc(l.label)}${icon('right', 12)}</button>`
    : `<a href="#${esc(l.target)}" data-goto="${esc(l.target)}" data-from="fact-${n}">${esc(l.label)}${icon('right', 12)}</a>`);
  const refName = ref => ({ H: 'requirements H1–H3', score: 'the policy score and tiers', unknown: 'measures that are unknown' }[ref] || ref);
  const headline = headlineFor(o.snap, b.headline, o.result, o.application), firstQ1 = b.facts.find(f => f.ref === 'Q1');
  const card = f => {
    if (!needsCard(f)) return '';
    if (f.ref === 'Q1' && f !== firstQ1) return `<p class="meta merged-note">Explained in fact ${firstQ1.no}'s card: the same data check.</p>`;
    const k = riskCard(f, o.result, o.application);
    if (!k) return '';
    return `<div class="risk-card"><dl class="risk-sum"><dt>Check</dt><dd>${esc(k.check)}</dd></dl>
      <details class="more"><summary>${ICON.chev}Details</summary><div class="det"><p>${k.means}</p>${k.details}</div></details></div>`;
  };
  return `<section class="panel brief" id="brief" aria-labelledby="h-brief" tabindex="-1">
    <div class="col-h"><h2 id="h-brief">${ICON.engine}Engine recommendation · ${esc(versionWords(v))}</h2><span class="src">${money(o.snap.amount)} · ${o.snap.term} months${v.data_version === 'd1' ? ' · round 2 records' : ''}</span></div>
    <div class="verdict"><p class="headline">${esc(headline)}</p></div>
    <ol class="chain">
      <li><span class="step-k">Key facts</span><ul class="factlist">${b.facts.map(f => `
        <li class="fact${needsCard(f) ? ' risk' : ''}" id="fact-${f.no}" tabindex="-1"><div class="f-head"><span class="f-no" aria-hidden="true">${f.no}</span><h3 class="f-title">${esc(f.title)}</h3><span class="tag ${CHIP[f.res.kind]}">${esc(f.res.text)}</span></div>
          <p class="f-work">${f.work}</p><p class="f-effect">${esc(effectFor(o.snap, f))}</p>${f.links.length ? `<div class="f-links">${f.links.map(l => link(l, f.no)).join('')}</div>` : ''}${card(f)}</li>`).join('')}</ul></li>
      <li><span class="step-k">Policy judgement</span><div class="judge">${judgementFor(o.snap, b.judgement).map(([k, t]) => [k, plainJudgement(t)]).map(([k, t], i) => `${i ? '<span class="arrow" aria-hidden="true">→</span>' : ''}<span class="tag ${CHIP[k]}">${esc(t)}</span>`).join('')}</div></li>
      <li><span class="step-k">Recommendation</span><div class="rec-line">${badge(o.snap.recommendation)}<span>${esc(noteFor(o.snap, b.note, o.result, o.application))}</span></div></li>
      <li><span class="step-k">For you to check</span>${b.check.length ? `<ul class="tocheck">${b.check.map(c => `<li>${esc(c.text)}${c.refs ? ` <span class="refs">Facts ${esc(c.refs)}</span>` : ''}</li>`).join('')}</ul>` : '<p class="change">Nothing extra is required by the policy.</p>'}</li>
    </ol>
    ${roundNow() === 2 ? round1Kept() : ''}
    <details class="more" id="refs-brief"><summary>${ICON.chev}Rule references</summary>
      <p class="meta" style="margin-top:6px">${b.facts.map(f => `Fact ${f.no}: ${esc(refName(f.ref))}.`).join(' ')} The judgement is policy step ${o.result.step}.</p></details>
  </section>`;
}

function round1Kept() {
  const s = P.app().versions.d0[0];
  return `<details class="more" id="round1-kept"><summary>${ICON.chev}Round 1 (kept, not changed)</summary>
    <p class="meta" style="margin-top:6px">The request as made on the original demo data: ${badge(s.recommendation)} ${s.tier === 'unknown' ? 'tier and score unknown' : `tier ${esc(s.tier)}, ${esc(s.total)} points`}; policy step ${s.step}; monthly repayment ${gbp(Number(s.flat.F7))}.</p></details>`;
}

function roundsBlock() {
  const app = P.app(), r1 = app.versions.d0[0], dv = dvNow(), r2 = app.versions[dv][0], s = app.supplied;
  const d1 = decisionIn(app, 1);
  const tierScore = snap => (snap.tier === 'unknown' ? '—' : `${snap.tier}, ${snap.total}`);
  const { changed } = roundComparison(app);
  const words = { simulated_approval: 'approve', refer: 'further review needed', decline: 'decline', awaiting_information: 'missing data first' };
  return `<section class="panel col" id="rounds" aria-labelledby="h-rounds" style="margin-top:16px">
    <div class="col-h"><h2 id="h-rounds">${ICON.engine}Round 1 and round 2</h2><span class="src">The same terms, compared</span></div>
    <p class="meta">Round 2 uses the same rules and the same assessment date as round 1. Compared on the same terms (${money(r1.amount)} over ${r1.term} months): version 0 in round 1 against version 0 in round 2, so the differences come only from the records.${d1 && !(d1.version.terms_version === 0) ? ` Your round 1 decision was on ${esc(versionWords(d1.version))}; it is not part of this comparison.` : ''}</p>
    <div class="tbl-wrap"><table class="mini stack rounds-tbl${P.showR1 ? ' show-r1' : ''}"><thead><tr><th scope="col"></th><th scope="col" class="r1">Round 1</th><th scope="col">Round 2</th></tr></thead><tbody>
      <tr><th scope="row">Records used</th><td class="r1" data-k="Round 1">Original demo data</td><td data-k="Round 2">${dv === 'd1' ? `Original data + reports sent on ${esc(fmtDate(s.received_on))}` : 'Same as round 1 — receipts do not change the records'}</td></tr>
      <tr><th scope="row">Engine recommends</th><td class="r1" data-k="Round 1">${esc(words[r1.recommendation] ?? r1.recommendation)}</td><td data-k="Round 2">${esc(words[r2.recommendation] ?? r2.recommendation)}</td></tr>
      <tr><th scope="row">Tier and score</th><td class="r1" data-k="Round 1">${esc(tierScore(r1))}</td><td data-k="Round 2">${esc(tierScore(r2))}</td></tr>
      <tr><th scope="row">What changed</th><td class="r1" data-k="Round 1">—</td><td data-k="Round 2">${dv === 'd1' ? (changed.length ? `<ul class="changed">${changed.map(c => `<li>${esc(c.label)}: ${esc(changeText(c.key, c.from))} → ${esc(changeText(c.key, c.to))}</li>`).join('')}</ul>` : 'Nothing in these checks and measures') : 'Nothing: the records are the same'}</td></tr>
    </tbody></table></div>
    <p class="sm-only" style="margin-top:8px"><button type="button" class="btn btn-quiet btn-sm" data-do="r1cols" aria-expanded="${P.showR1}">${P.showR1 ? 'Hide round 1' : 'Show round 1'}</button></p>
  </section>`;
}

function sentBlock(open = true) {
  const s = P.app().supplied;
  if (!s) return '';
  const row = x => `<li><b>${esc(requestedItemText(W.ctx, P.app(), x.item))}</b><span class="meta">Received ${esc(fmtDate(s.received_on))} · ${esc(itemForm(x.item))}</span><span class="tag ${SUPPORT[x.item]?.supply === 'package' ? 'ok' : 'plain'}">${SUPPORT[x.item]?.supply === 'package' ? 'Changes the records the assessment uses' : 'Does not change the assessment — receipt only'}</span>${SUPPORT[x.item]?.supply === 'receipt' ? '<span class="meta">Receipt only — there is nothing to read in this demo.</span>' : ''}</li>`;
  return `<details class="more sent-block" id="sent"${open ? ' open' : ''}><summary>${ICON.chev}What the business sent</summary>
    <ul class="sent-list">${s.supplied.map(row).join('')}${s.not_supplied.map(i => `<li class="off"><b>${esc(requestedItemText(W.ctx, P.app(), i))}</b><span class="tag plain">Not received — not supported in this demo</span></li>`).join('')}</ul>
    ${s.items.includes('I-POS') ? '<p class="meta">These are the reports that were missing from the fixed demo data. They are synthetic records, not documents from a real business.</p>' : ''}
  </details>`;
}

function flagged(v, editable = true) {
  const o = opt(v), app = P.app();
  const need = ['Q3', 'Q4', 'Q5'].filter(q => o.result.checks[q].result === 'review');
  if (!need.length) return '<p class="meta">No data checks flagged for review.</p>';
  return need.map(q => {
    const done = app.reviews.find(x => x.check === q && x.basis_sha256 === o.bases[q].sha256);
    const carried = carriedReview(pageInput(), v, q);
    if (done) {
      return `<div class="recorded"><span class="who">${ICON.person}Review of the ${CHECK_WHAT[q]}: ${done.outcome === 'explained' ? 'explained' : 'not explained'}</span>${carried === 'carried' && roundNow() === 2 ? '<span class="tag ok">Carried over from round 1 — the evidence is the same</span>' : ''}<blockquote class="user-text" data-text="review-${q}"></blockquote>
        <p class="meta">Recorded for ${esc(versionWords(done.version))}${sameV(done.version, v) ? '' : `; it applies here because ${esc(versionWords(v))} has the same ${CHECK_WHAT[q]}`}. The check still shows "needs review" and the original differences stay on record.${done.outcome === 'explained' ? ' This records your judgement only: the explanation has not been verified independently, and every other approval condition still applies.' : ''}</p></div>`;
    }
    const form = reviewForm(v, q);
    if (!editable || !P.forms[form]) return `<p class="meta">The ${CHECK_WHAT[q]} were not reviewed for this option.</p>`;
    const f = P.forms[form], k = `rv-${v.data_version}-${v.terms_version}-${q}`, n = chars(f.fields.note), off = P.locked || f.status === 'paused' ? ' disabled' : '';
    return `<form class="step-form js-review" data-form="${esc(form)}" data-v="${esc(vkey(v))}" data-q="${q}" novalidate>
      <h3 class="sub-h">Review the ${CHECK_WHAT[q]}</h3>
      ${carried === 'again' ? '<p><span class="tag warn">Needs review again — the evidence changed</span></p>' : ''}
      <p class="meta">Recorded once, for this option's ${CHECK_WHAT[q]}; it doesn't change the check: the original differences stay on record. <button type="button" class="link-btn" data-records="${CHECK_RECORDS[q]}">See the records${icon('right', 12)}</button></p>
      <div class="msg warn once" role="note">${ICON.info}<div><b>You can record this once for these ${CHECK_WHAT[q]}.</b><p>It can't be changed later. The differences stay on record whatever you choose.</p></div></div>
      ${conflictBox(f)}
      <fieldset><legend>Your finding</legend>
        <label class="choice"><input type="radio" id="${k}-x" name="${k}" value="explained" data-field="outcome"${f.fields.outcome === 'explained' ? ' checked' : ''}${off}><span><b>Explained</b><span class="why">The differences have an explanation you have checked.</span></span></label>
        <label class="choice"><input type="radio" id="${k}-n" name="${k}" value="not_explained" data-field="outcome"${f.fields.outcome === 'not_explained' ? ' checked' : ''}${off}><span><b>Not explained</b><span class="why">Approval of this option will not be available.</span></span></label>
      </fieldset>
      <label class="field" for="${k}-note">Review note</label><span class="hint" id="${k}-h">What did you check, and what explains the differences? ${NOTE_LIMITS[0]} to ${NOTE_LIMITS[1].toLocaleString('en-GB')} characters, plain text.</span>
      <textarea id="${k}-note" data-field="note" maxlength="2000" aria-describedby="${k}-h ${k}-c"${off}></textarea>
      <div class="counter${n < NOTE_LIMITS[0] ? ' short' : ''}" data-live="${k}-c" id="${k}-c" aria-live="polite"><span>${n < NOTE_LIMITS[0] ? `${NOTE_LIMITS[0] - n} more characters needed` : n > NOTE_LIMITS[1] ? 'Too long' : 'Long enough to record'}</span><b>${n.toLocaleString('en-GB')} / 1,000</b></div>
      <div class="form-foot"><button type="submit" class="btn btn-primary"${f.fields.outcome && n >= NOTE_LIMITS[0] && n <= NOTE_LIMITS[1] && !off ? '' : ' disabled'}>Record the review for ${esc(versionWords(v))}</button></div>
      <p class="draft-line" data-live="${k}-s">${f.status === 'idle' ? '' : `${small(ICON.check)}<span>${esc(SAVE_WORDS[f.status])}</span>`}</p>
    </form>`;
  }).join('');
}

const contextWords = c => `round ${c.round} on the ${c.data_version === 'd1' ? 'round 2 records' : 'original records'}`;

function quotaText() {
  const { used } = candidatesOf(P.app());
  return dvNow() === 'd1' ? `You can record up to ${MAX_CANDIDATES} other terms on the round 2 records (${used} used); version 0 on these records does not count.`
    : `Round 2 uses the same records, so the terms you recorded in round 1 still count: ${used} of ${MAX_CANDIDATES} used.`;
}

function round2Basis() {
  const app = P.app(), v0 = app.versions.d0[0], late = W.state().clock > LAST_INTAKE_DATE;
  return `<p class="meta round2-basis" data-round2-basis>Round 2, ${dvNow() === 'd1' ? 'on the round 2 records (the original data and the card reports the business sent)' : 'on the same records as round 1'}. Version 0 is the request as made: ${money(v0.amount)} over ${v0.term} months. ${esc(quotaText())}${late ? ` Recording other terms is not available now: terms could be recorded until ${fmtDate(LAST_INTAKE_DATE)}.` : ''}</p>`;
}

function termsArea() {
  const app = P.app(), dv = dvNow(), f = P.forms.terms, { used, left } = candidatesOf(app), off = P.locked || P.termsNeeds ? ' disabled' : '';
  const late = W.state().clock > LAST_INTAKE_DATE;
  const row = (s, d, note) => `<li${note ? ' class="off"' : ''}><span><b>${esc(cap(versionWords(vctx(d, s.terms_version))))}</b> · ${money(s.amount)} · ${s.term} mo · ${note || (s.terms_version === 0 ? 'the request as made' : 'recorded')}</span>${badge(s.recommendation)}</li>`;
  const rows = (dv === 'd1' ? app.versions.d0.map(s => row(s, 'd0', 'Assessed on the earlier records (round 1) — not available for this decision')).join('') : '')
    + app.versions[dv].map(s => row(s, dv, '')).join('')
    + (P.preview ? `<li class="prev"><span><b>Preview</b> · ${money(P.preview.amount)} · ${P.preview.term} mo <span class="tag-prev">Not saved</span></span>${badge(P.preview.result.recommendation)}</li>` : '');
  const count = roundNow() === 2 ? quotaText() : `${plural(left, 'more version', 'more versions')} can be recorded.`;
  const needs = P.termsNeeds ? `<div class="msg warn" role="status" data-terms-needs>${ICON.info}<div><b>These terms were typed for ${esc(contextWords(P.termsNeeds.from))}. Now it is ${esc(contextWords(P.termsNeeds.now))}.</b>
    <p>Your amount and term are kept, but they can't be assessed until you confirm them for ${esc(contextWords(P.termsNeeds.now))}.</p>
    <div class="acts"><button type="button" class="btn btn-quiet btn-sm" data-do="confirm-terms">Use these terms for ${esc(contextWords(P.termsNeeds.now))}</button></div></div></div>` : '';
  return `<h3 class="sub-h">Terms <span class="meta" style="font-weight:400">(optional)</span></h3>
    <ul class="vlist">${rows}</ul>
    <p class="meta" style="margin-top:6px">Record a preview before choosing it.</p>
    <p style="margin-top:10px"><a class="btn btn-quiet btn-sm" href="#cmp" data-jump="cmp">Compare the options${ICON.chev}</a></p>
    ${roundNow() === 2 && !late ? `<p class="meta quota">${esc(count)}</p>` : ''}
    ${late ? `<p class="meta">Recording other terms is not available now: terms could be recorded until ${fmtDate(LAST_INTAKE_DATE)}.</p>` : left > 0 ? `<details class="more" id="terms-more" style="margin-top:8px"${f.fields.amount || f.fields.term || P.msg?.where === 'terms' || P.termsNeeds ? ' open' : ''}><summary>${ICON.chev}Assess other terms</summary>
      <form class="js-terms" data-form="terms" novalidate>${conflictBox(f)}${needs}
      <div class="terms-form"><label for="t-amount">Amount (£)<input id="t-amount" data-field="amount" inputmode="numeric" autocomplete="off" aria-describedby="t-help t-msg"${P.locked ? ' disabled' : ''}></label><label for="t-term">Term (months)<input id="t-term" data-field="term" inputmode="numeric" autocomplete="off" aria-describedby="t-help t-msg"${P.locked ? ' disabled' : ''}></label></div>
      <p class="meta" id="t-help" style="margin-top:6px">Whole pounds from ${money(AMOUNT_RANGE[0])} up to ${money(app.versions.d0[0].amount)} (the amount asked for) · ${TERM_RANGE[0]}–${TERM_RANGE[1]} months · ${esc(count)}</p>
      <div id="t-msg" data-live="terms-msg">${P.msg?.where === 'terms' ? P.msg.html : ''}</div>
      <div class="acts" style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><button type="button" class="btn btn-quiet btn-sm" data-do="preview"${off}>Preview, not saved</button><button type="submit" class="btn btn-quiet btn-sm"${off}>Record as ${esc(versionWords(vctx(dv, app.versions[dv].length)))}</button></div>
      <p class="draft-line" data-live="terms-s">${f.status === 'idle' ? '' : `${small(ICON.check)}<span>${esc(SAVE_WORDS[f.status])}</span>`}</p></form>
    </details>` : `<p class="meta">${plural(MAX_CANDIDATES, 'other version is', 'other versions are').replace(/^\d+/, n => COUNT_WORD[n] ?? n)} recorded on these records, the most allowed.</p>`}`;
}

function workCol() {
  const v = reviewing();
  return `<section class="panel col" id="terms" tabindex="-1" aria-labelledby="h-work">
    <div class="col-h"><h2 id="h-work">${ICON.person}Data and terms</h2><span class="src">Draft saved on this device</span></div>
    <h3 class="sub-h" style="margin-top:0">Flagged data · ${esc(versionWords(v))}</h3>
    ${flagged(v)}
    ${termsArea()}
  </section>`;
}

function compareTable() {
  const dv = dvNow(), app = P.app();
  const cols = [...app.versions[dv].map(s => { const o = opt(vctx(dv, s.terms_version)); return { k: vkey(o.version), o, label: s.terms_version === 0 ? `${cap(versionWords(o.version))} · as requested` : `${cap(versionWords(o.version))} · recorded`, conds: o.conds }; }),
    ...(P.preview ? [{ k: 'p', o: P.preview, label: 'Preview · not saved', conds: P.preview.conds }] : [])];
  const first = vkey(vctx(dv, 0));
  const keep = new Set([first, P.chosen === null || vkey(P.chosen) === first ? (cols[1]?.k ?? first) : vkey(P.chosen)]);
  const cls = k => `c-${k.replace(':', '-')}${k === 'p' ? ' is-prev' : ''}${!P.showAll && !keep.has(k) ? ' c-hide' : ''}`;
  const cell = (k, html) => `<td class="${cls(k)}">${html}</td>`;
  const view = col => { const r = col.o.result, c = col.o.application; return { r, hard: V.requirements(r, c), sc: V.scored(r) }; };
  const all = cols.map(col => ({ col, ...view(col) }));
  const row = (title, sub, f) => `<tr><th scope="row">${title}${sub ? `<span class="meta">${sub}</span>` : ''}</th>${all.map(x => cell(x.col.k, f(x))).join('')}</tr>`;
  const pts = s => (s.pts === null ? '<span class="meta">Unknown</span>' : `<span class="meta">${s.pts} of ${s.max} points</span>`);
  const yes = p => (p === null ? '<span class="meta">Unknown</span>' : `<span class="${p ? 'yes' : 'no'}">${p ? 'Met' : 'Not met'}</span>`);
  const fixed = x => JSON.stringify([x.hard[0].value, x.hard[0].pass, x.sc[1].value, x.sc[1].pts, x.sc[2].value, x.sc[2].pts, ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6'].map(q => x.r.checks[q].result)]);
  const same = all.every(x => fixed(x) === fixed(all[0]));
  const gate = x => {
    if (!x.col.conds) return '<span class="meta">Worked out when recorded</span>';
    const unmet = conditionLines(x.col.conds.filter(c => c.id !== 'A7')).filter(c => c.status !== 'met');
    return unmet.length ? `<span class="no">Not met: ${esc(unmet.map(c => c.note || c.text).join('; '))}</span>` : '<span class="yes">Engine\'s conditions met · needs your credit note</span>';
  };
  const two = cols.length > 2 && !P.showAll;
  return `<section class="panel col" id="cmp" tabindex="-1" style="margin-top:16px" aria-labelledby="h-cmp">
    <div class="col-h"><h2 id="h-cmp">${ICON.engine}Compare versions</h2><span class="src">${dv === 'd1' ? 'Round 2 records' : 'Same records'}</span></div>
    <div class="tbl-wrap"><table class="vtable${two ? ' two' : ''}"><thead><tr><th scope="col">Measure</th>
      ${cols.map(col => `<th scope="col" class="${cls(col.k)}"><b>${esc(col.label)}</b>${col.k === 'p' ? '<span class="tag-prev">Not saved</span>' : ''}</th>`).join('')}</tr></thead><tbody>
      ${row('Amount and term', '', x => `${money(x.col.o.application.requested_amount)} · ${x.col.o.application.requested_term} mo`)}
      ${row('Monthly repayment', `${AFFORD_RATE} a month`, x => gbp(x.r.features.F7))}
      ${row('Amount limit', `${limitNumber(POLICY.amountMultiple)} × monthly net card sales`, x => `${yes(x.hard[1].pass)}<span class="meta">${esc(x.hard[1].value)}</span>`)}
      ${row('Repayment cover', `min. ${limitNumber(POLICY.minCover, 2)} · ${TOP_BAND('S1')}`, x => `${esc(x.sc[0].value)}${pts(x.sc[0])}`)}
      ${row('Balance buffer', TOP_BAND('S4'), x => `${esc(x.sc[3].value)}${pts(x.sc[3])}`)}
      ${row(`Stress cover (sales −${STRESS_FALL})`, TOP_BAND('S5'), x => `${esc(x.sc[4].value)}${pts(x.sc[4])}`)}
      ${same ? `<tr class="same"><th scope="row">Sales steadiness, refunds, time trading, data checks<span class="meta">same for every version</span></th>${all.map(x => cell(x.col.k, 'Same in every option')).join('')}</tr>`
    : row('Sales steadiness, refunds, time trading', '', x => `${esc(x.sc[1].value)} · ${esc(x.sc[2].value)} · ${esc(x.hard[0].value)}`)}
      ${row('Score and tier', '', x => (x.r.total === null ? '<span class="meta">Unknown</span>' : `${x.r.total} · ${x.r.tier}`))}
      ${row('Engine', '', x => badge(x.r.recommendation))}
      ${row('Approval conditions', 'incl. credit note', gate)}
    </tbody></table></div>
    ${cols.length > 2 ? `<p class="sm-only" style="margin-top:8px"><button type="button" class="btn btn-quiet btn-sm" data-do="cols" aria-expanded="${P.showAll}">${P.showAll ? 'Show two options' : 'Show all options'}</button></p>` : ''}
    ${roundNow() === 2 ? round2Basis() : ''}
    <p class="meta" style="margin-top:10px">Version 0 is the request as made. Up to ${MAX_CANDIDATES} alternative versions (lower amount or different term). Previews are not saved.</p>
    ${pickSet()}
    <p class="jump"><a href="#terms" data-jump="terms">${ICON.back}Back to the terms</a><a href="#opinion" data-jump="opinion">Continue to your credit note${ICON.chev}</a></p>
  </section>`;
}

const beforeRound2 = s => { const r2 = P.app().round2; if (!r2) return false; const e = W.events().find(x => x.type === 'terms_assessed' && x.application_id === P.id && x.body.version.data_version === 'd0' && x.body.version.terms_version === s.terms_version); return s.terms_version === 0 || (e && e.seq < r2.seq); };

function pickSet() {
  const app = P.app(), dv = dvNow(), off = P.locked ? ' disabled' : '', c = candidatesOf(app);
  const here = c.choosable.map(v => {
    const s = verOf(app, v), k = vkey(v);
    const note = roundNow() === 2 && dv === 'd0' && beforeRound2(s) ? 'Same records — assessed in round 1' : s.terms_version === 0 ? 'The request as made' : 'Recorded';
    return `<label class="choice"><input type="radio" name="pick" id="pick-${k.replace(':', '-')}" value="${k}"${P.chosen && vkey(P.chosen) === k ? ' checked' : ''}${off}><span><b>${esc(vshort(v))}</b><span class="why">${note} · engine recommends: ${esc(recWords(s.recommendation))}</span></span></label>`;
  }).join('');
  const history = c.history.map(v => `<div class="choice off" aria-disabled="true"><span></span><span><b>${esc(vshort(v))}</b><span class="why">Assessed on the earlier records (round 1) — not available for this decision</span></span></div>`).join('');
  return `<fieldset class="pick" id="pick" tabindex="-1"><legend>Choose the option you are reviewing</legend>
    ${here}${history}
    ${P.preview ? `<div class="choice off" aria-disabled="true"><span></span><span><b>Preview · ${money(P.preview.amount)} · ${P.preview.term} months</b><span class="why">Not saved, so it can't be chosen. Record it first.</span></span></div>` : ''}
    <div data-live="pick-msg">${P.msg?.where === 'pick' ? P.msg.html : ''}</div>
  </fieldset>`;
}

function conflictBox(f) {
  if (!f.conflict) return '';
  const t = f.conflict.theirs, usable = t !== undefined && draftProblem(t) === null;
  return `<div class="msg warn" role="alert" tabindex="-1" data-conflict="${esc(f.form)}">${ICON.info}<div><b>Another tab saved a draft of this form</b>
    <p>${usable ? 'Its text is shown below. Choose which to keep; nothing is overwritten until you choose.' : 'What is stored for this form can\'t be read as a draft. You can replace it with yours.'}</p>
    ${usable ? `<dl class="outcome">${Object.keys(t.fields).sort().map(k => `<dt>${esc(k)}</dt><dd class="user-text" data-theirs="${esc(k)}"></dd>`).join('')}${f.form === 'opinion' ? `<dt>written for</dt><dd>${t.for_version === null ? 'no option' : `${esc(versionWords(t.for_version))}, round ${t.for_version.round}`}</dd>` : ''}${f.form === 'terms' && t.for_context ? `<dt>typed for</dt><dd>${esc(contextWords(t.for_context))}</dd>` : ''}</dl>` : ''}
    <div class="acts">${usable ? `<button type="button" class="btn btn-quiet btn-sm" data-do="theirs" data-form="${esc(f.form)}">Load the other tab's draft</button>` : ''}<button type="button" class="btn btn-quiet btn-sm" data-do="mine" data-form="${esc(f.form)}">Keep mine and overwrite</button></div></div></div>`;
}

function opinionLive() {
  const v = P.chosen, n = chars(P.fields.recommendation), decided = Boolean(decisionIn(P.app(), roundNow()));
  const f = P.forms.opinion;
  const fv = P.forVersion;
  const fvWords = fv ? `${versionWords(fv)}${fv.round !== roundNow() ? ` in round ${fv.round}` : ''}` : '';
  const reviewingBox = v === null
    ? `<b>Select a version first.</b><span class="meta"><a href="#pick" data-jump="pick">Select in the comparison</a>.${P.unbound ? ` Saved note was for ${fvWords || 'a version'}, which can't be decided on now; select a version and confirm.` : fv !== null ? ` Saved note is for ${fvWords}.` : ''}</span>`
    : `<span class="k">${decided ? 'Written for' : 'Writing for'}</span><b>${esc(vshort(v))}</b><span class="meta">Engine: ${esc(recWords(verOf(P.app(), v).recommendation))} · decision pending</span>`;
  const old = fv ? P.citations.filter(c => c.data_version === fv.data_version && c.version === fv.terms_version).length : 0;
  const sw = mismatch() ? `<div class="msg warn" role="status">${ICON.info}<div><b>Your credit note was written for ${esc(fvWords)}. You are now reviewing ${esc(versionWords(v))}${roundNow() === 2 ? ' in round 2' : ''}.</b>
    <p>Your text is kept. ${old ? `${plural(old, 'inserted fact comes', 'inserted facts come')} from ${esc(fvWords)}; see the source cards below. ` : ''}Check what you wrote still holds, edit it if needed, then confirm. Nothing can be recorded until you do.</p>
    <div class="acts"><button type="button" class="btn btn-quiet btn-sm" data-do="confirm">This credit note applies to ${esc(versionWords(v))}${roundNow() === 2 ? ' in round 2' : ''}</button></div></div></div>` : '';
  const facts = v === null || mismatch() || P.locked ? [] : factChoices(opt(v));
  const ins = v === null ? '' : mismatch() ? '<span class="meta">Confirm the option first; then you can insert its facts.</span>'
    : `<span class="meta" style="align-self:center">Insert a fact from ${esc(versionWords(v))}:</span>${facts.map((x, i) => `<button type="button" class="btn btn-quiet btn-sm" data-fact="${i}">${esc(x.label)}</button>`).join('')}`;
  const cards = P.citations.map((c, i) => ({ c, i, r: P.cards.get(JSON.stringify(c)) })).filter(x => x.r && x.r.status !== 'damaged');
  const other = c => v !== null && !(c.data_version === v.data_version && c.version === v.terms_version);
  const sources = cards.length ? `<h3 class="sub-h">Sources you inserted</h3><p class="meta">Each card shows the system's fact as it was when you inserted it. Your credit note text is your own words, including anything you changed. A receipt is never a source.</p>
    <ul class="src-cards">${cards.map(({ c, i, r }) => `<li class="${other(c) ? 'other' : ''}"><span><b>${esc(cap(versionWords(vctx(c.data_version, c.version))))}${other(c) ? ' · not the option you are reviewing' : ''}</b>${r.status === 'found' ? `<span class="user-text" data-card="${i}"></span>${r.same ? '' : '<span class="meta">The wording of this fact has changed since you inserted it. Your credit note text is unchanged.</span>'}` : r.status === 'reading' ? '<span class="meta">Reading the source…</span>' : '<span class="meta">Source not found. No fact is shown. Your credit note text is not affected.</span>'}</span>
      <button type="button" class="btn btn-quiet btn-sm" data-drop="${i}" aria-label="Remove the source card ${i + 1}"${P.locked ? ' disabled' : ''}>Remove card</button></li>`).join('')}</ul>` : '';
  return { reviewingBox, sw, n, ins, sources, status: decided ? 'Recorded with your decision' : SAVE_WORDS[f.status] || '' };
}

function decideLive() {
  const v = P.chosen, d = P.decision;
  const conds = v === null ? null : conditionLines(condsFor(v));
  const li = c => `<li class="${c.status === 'met' ? 'met' : c.id === 'A7' || c.id === 'A6' ? 'pending' : 'unmet'}">${c.status === 'met' ? ICON.ok : c.status === 'unknown' ? ICON.wait : ICON.no}<span>${esc(c.text)}${c.status === 'met' ? '' : '<span class="sr-only"> (not met)</span>'}${c.note ? `<span class="note">${esc(c.id === 'A7' && mismatch() ? 'Written for another option or round: confirm it applies to this one' : c.note)}</span>` : ''}</span></li>`;
  let notice = '<b>Notice to applicant · draft, not sent</b><span class="meta">Select a version and a decision.</span>';
  let allUnsupported = false;
  if (v !== null && d) {
    const o = opt(v), app = P.app(), items = d === 'request_information' ? pickedItems(v).filter(x => P.info.picked.has(x.id)).map(x => x.id) : [];
    allUnsupported = d === 'request_information' && items.length > 0 && items.every(i => !isSupported(i));
    try {
      const n = noticeFor({ decision: d, version: o.snap, request: { amount: app.versions.d0[0].amount, term: app.versions.d0[0].term }, r: o.result, c: o.application, issuedOn: W.state().clock, items, note: P.info.note });
      if (n.template === 'N-INFO') n.values.items = n.values.items.map(x => ({ ...x, supported: pastDeadline(W.state()) ? 'late' : isSupported(x.id) }));
      notice = `<b>Notice to applicant · draft, not sent</b><q class="user-text" data-notice="1"></q>`;
      P.noticeNow = noticeText(n);
    } catch { notice = '<b>Notice to applicant · draft, not sent</b><span class="meta">Not available for this version.</span>'; }
  }
  const req = d === 'request_information' && v !== null ? requestRow() : null, reqOk = !req || req.current.ok;
  const ready = v !== null && d && opinionOk() && !mismatch() && reqOk && !P.locked;
  const label = P.locked ? 'Recording…' : v === null ? 'Choose an option' : mismatch() ? 'Confirm your credit note for this option first' : !d ? 'Choose a decision' : !opinionOk() ? 'Write your credit note first'
    : !reqOk ? (req.outlook === 'none' ? 'Pick at least one item first' : 'Check the request first')
    : { approve: 'Review and approve…', decline: 'Review and decline…', request_information: 'Review and request…' }[d];
  const picked = d === 'request_information' && v !== null ? pickedItems(v).filter(x => P.info.picked.has(x.id)) : [];
  const lateReq = d === 'request_information' && pastDeadline(W.state());
  const warnAll = lateReq ? `<div class="msg warn" role="status" data-request-next="late">${ICON.info}<div><b>The deadline (${fmtDate(LAST_INTAKE_DATE)}) has passed.</b><p>If you record this request, the business cannot respond: nothing can be sent and round 2 can't start. Afterwards you can only close the application. No real business is contacted.</p></div></div>`
    : allUnsupported ? `<div class="msg warn" role="status" data-request-next="close">${ICON.info}<div><b>None of the items you picked can be sent in this demo.</b><p>After you record this request, the application can only be closed. No real business is contacted.</p></div></div>`
    : picked.length ? `<div class="msg info" role="status" data-request-next="send">${ICON.info}<div><b>After you record this request</b><p>The business can send the supported items, or you can close the application. No real business is contacted: nothing is sent to anyone.</p></div></div>` : '';
  return {
    on: v === null ? 'None selected' : vshort(v), eng: v === null ? '<span class="meta">—</span>' : badge(verOf(P.app(), v).recommendation),
    conds: conds === null ? `<li class="pending">${ICON.wait}<span>Select a version to see its conditions</span></li>` : conds.map(li).join(''),
    head: v === null ? 'Approval conditions' : `Approval conditions for ${versionWords(v)}`, notice: warnAll + notice,
    foot: `<button type="submit" class="btn btn-primary"${ready ? '' : ' disabled'} aria-describedby="decide-msg">${esc(label)}</button>${P.data.flow.closeReasons.length ? ' <button type="button" class="btn btn-quiet" data-do="close">Close this application…</button>' : ''}`,
  };
}

function decideBand() {
  const o = opinionLive(), d = decideLive(), v = P.chosen, off = v === null || P.locked, round = roundNow();
  const ta = (id, field, label, hint) => `<label class="field" for="${id}">${label}</label><span class="hint" id="${id}-h">${hint}</span>
    <textarea id="${id}" data-field="${field}" maxlength="1000" aria-describedby="${id}-h${field === 'recommendation' ? ' op-len' : ''}"${off ? ' disabled' : ''}></textarea>`;
  const items = v !== null && P.decision === 'request_information' ? pickedItems(v) : [];
  const appr = v !== null && canApprove(v), ask = v !== null && canAsk(v);
  const apprWhy = W.state().clock > LAST_INTAKE_DATE ? `Not available now: approval was possible until ${fmtDate(LAST_INTAKE_DATE)}.` : v === null ? 'Select a version first.' : appr ? `Issues an offer of ${money(verOf(P.app(), v).amount)} over ${verOf(P.app(), v).term} months, valid until ${fmtDate(offerUntil())}.`
    : W.state().clock > LAST_INTAKE_DATE ? `Not available now: approval was possible until ${fmtDate(LAST_INTAKE_DATE)}.` : `Not available now: ${conditionLines(opt(v).conds.filter(c => c.id !== 'A7')).filter(c => c.status !== 'met').map(c => (c.note || c.text).toLowerCase()).join('; ')}.`;
  const r1 = round === 2 ? W.events().find(e => e.application_id === P.id && e.type === 'decision_recorded' && e.body.round === 1) : null;
  return `<form class="band js-op" novalidate style="margin-top:16px">
    <section class="panel col" id="opinion" tabindex="-1" aria-labelledby="h-op">
      <div class="col-h"><h2 id="h-op">${ICON.person}${round === 2 ? 'Your credit note for round 2' : 'Your credit note'}</h2><span class="src" data-live="op-src">${esc(o.status)}</span></div>
      ${round === 2 ? `<p class="meta" data-round2-opinion>Your credit note for round 2 is written for the option you choose in the comparison. ${r1 ? 'Your round 1 credit note is kept as recorded and is not copied here.' : ''}</p>` : ''}
      ${r1 ? `<details class="more" id="r1-opinion"><summary>${ICON.chev}Your round 1 credit note (not copied)</summary><dl class="outcome"><dt>Main risks</dt><dd class="user-text" data-text="r1-risks"></dd><dt>Mitigants</dt><dd class="user-text" data-text="r1-mitigants"></dd><dt>Recommendation</dt><dd class="user-text" data-text="r1-recommendation"></dd></dl></details>` : ''}
      <div class="reviewing" data-live="reviewing" aria-live="polite">${o.reviewingBox}</div>
      <div data-live="switch">${o.sw}</div>
      ${conflictBox(P.forms.opinion)}
      ${P.msg?.where === 'opinion' ? `<div data-live="op-msg">${P.msg.html}</div>` : '<div data-live="op-msg"></div>'}
      ${ta('op-r', 'risks', 'Main risks', 'Repayment risks, or “None identified”.')}
      ${ta('op-m', 'mitigants', 'Mitigants', 'Checked facts that reduce the risk, or “None”.')}
      ${ta('op-c', 'recommendation', 'Recommendation', 'Reason for your decision on this version.')}
      <div class="counter${o.n < 20 ? ' short' : ''}" data-live="op-count" aria-live="polite"><span id="op-len">Minimum 20 characters.</span><b>${o.n.toLocaleString('en-GB')} / 1,000</b></div>
      <div class="ins" data-live="ins" aria-label="Insert one of the engine's facts for the option you are reviewing">${o.ins}</div>
      <div class="sources" data-live="sources" aria-live="polite">${o.sources}</div>
      <p class="jump"><a href="#cmp" data-jump="cmp">${ICON.back}Back to the comparison</a><a href="#decide" data-jump="decide">Continue to your decision${ICON.chev}</a></p>
    </section>
    <div class="side"><section class="panel col" id="decide" tabindex="-1" aria-labelledby="h-decision">
      <div class="col-h"><h2 id="h-decision">${ICON.person}Decide${round === 2 ? ' · round 2' : ''}</h2></div>
      <div class="deciding" data-live="deciding" aria-live="polite"><div><span class="k">Deciding on</span><b>${esc(d.on)}</b></div><div><span class="k">For this option</span><span>${d.eng}</span></div><div><span class="k">Your decision</span><span><span class="badge b-wait">Not recorded yet</span></span></div></div>
      <fieldset><legend>Decision</legend>
        <label class="choice${appr ? '' : ' off'}"><input type="radio" name="d" id="d-approve" value="approve"${P.decision === 'approve' ? ' checked' : ''}${appr && !P.locked ? '' : ' disabled'}><span><b>Approve this option</b><span class="why">${esc(apprWhy)}</span></span></label>
        <label class="choice${v === null ? ' off' : ''}"><input type="radio" name="d" id="d-decline" value="decline"${P.decision === 'decline' ? ' checked' : ''}${v === null || P.locked ? ' disabled' : ''}><span><b>Decline</b><span class="why">${v === null ? 'Select a version first.' : 'The application ends.'}</span></span></label>
        <label class="choice${ask ? '' : ' off'}"><input type="radio" name="d" id="d-info" value="request_information"${P.decision === 'request_information' ? ' checked' : ''}${ask && !P.locked ? '' : ' disabled'}><span><b>Request information</b><span class="why">${round === 2 ? 'Not available now: only round 1 can ask for information.' : 'Only when the engine flags missing data or further review.'}</span></span></label></fieldset>
      ${items.length ? `<fieldset class="info-items"><legend>Information to ask for</legend>${items.map(x => `<label class="choice"><input type="checkbox" data-item="${esc(x.id)}"${P.info.picked.has(x.id) ? ' checked' : ''}${x.required || P.locked ? ' disabled' : ''}><span><b>${esc(itemText(x).replace(/^./, ch => ch.toUpperCase()))}</b><span class="why">${x.required ? 'Required: this data is missing' : 'Optional'}</span><span class="tag ${isSupported(x.id) && !pastDeadline(W.state()) ? 'ok' : 'plain'} support-tag">${esc(itemSupportLabel(x.id, pastDeadline(W.state())))}</span></span></label>`).join('')}</fieldset>
        <label class="field" for="info-note">Note to the business <span class="meta">(optional, up to 500 characters)</span></label><textarea id="info-note" data-info-note maxlength="500"${P.locked ? ' disabled' : ''}></textarea>` : ''}
      <h3 class="sub-h" data-live="cond-h">${esc(d.head)}</h3>
      <ul class="conds" data-live="conds">${d.conds}</ul>
      <div class="notice-pv" data-live="notice">${d.notice}</div>
      <div id="decide-msg" data-live="decide-msg">${P.msg?.where === 'decide' ? P.msg.html : ''}</div>
      <div class="form-foot" data-live="foot" style="margin-top:14px">${d.foot}</div>
      <p class="draft-line" data-live="draft-line">${small(ICON.check)}<span>${esc(o.status || 'Draft saved on this device')}</span></p>
    </section></div>
  </form>`;
}


function pageInput() {
  const reviewForms = {};
  for (const [k, f] of Object.entries(P.forms)) if (k.startsWith('review:')) { const [, dv, tv, q] = k.split(':'); reviewForms[`${dv}:${tv}:${q}`] = { outcome: f.fields.outcome ?? '', note: f.fields.note ?? '' }; }
  return { state: W.state(), events: W.events(), id: P.id, versions: P.data.versions, chosen: P.chosen, fields: P.fields, forVersion: P.forVersion,
    decision: P.decision, info: P.info, reviewForms, terms: P.forms.terms?.fields ?? { amount: '', term: '' }, termsNeeds: !!P.termsNeeds, offerUntil: offerUntil() };
}

const OPTION_COLS = [['policy', 'Policy'], ['ready', 'Ready to record'], ['needed', 'Still needed'], ['outcome', 'Outcome']];

function optionsPanel() {
  const { version: v, rows } = optionsFor(pageInput());
  const ready = r => (r.no ? null : r.current ? r.current.ok : true);
  const allowed = r => (r.no ? `${r.path === 'local_gate' ? 'Not yet' : 'No'} — ${r.why}` : `Yes — ${allowedBasis(r)}`);
  const outstanding = r => (r.no ? '—' : ready(r) ? 'Nothing' : String(r.current?.text ?? r.submit ?? r.needs).replace(/^Not yet: /, ''));
  const cell = { policy: r => esc(allowed(r)), ready: r => (r.no ? '—' : ready(r) ? '<b>Yes</b>' : '<b>Not yet</b>'), needed: r => esc(outstanding(r)), outcome: r => (r.no ? '—' : esc(r.after)) };
  const tr = r => `<tr class="${r.no ? 'no' : 'yes'}${r.key === P.decision ? ' chosen' : ''}" data-option="${esc(r.key)}"${r.key === P.decision ? ' aria-current="true"' : ''}><th scope="row">${esc(r.name)}${r.key === P.decision ? ' <span class="badge b-wait">Your choice</span>' : ''}</th>
    ${OPTION_COLS.map(([id, label]) => `<td data-col="${id}" data-k="${label}">${cell[id](r)}</td>`).join('')}</tr>`;
  return `<section class="panel col" id="options" tabindex="-1" style="margin-top:16px" aria-labelledby="h-options">
    <div class="col-h"><h2 id="h-options">${ICON.person}Decision options</h2><span class="src">${v === null ? 'Version 0' : esc(vshort(v))}</span></div>
    <div data-live="options"><div class="tbl-wrap"><table class="mini stack opts-tbl"><thead><tr><th scope="col">Action</th>${OPTION_COLS.map(([id, label]) => `<th scope="col" data-col="${id}">${label}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(tr).join('')}</tbody></table></div>
    <p class="meta" style="margin-top:8px">Policy: allowed by the credit policy. Ready to record: your form has what the action needs. Only the decision you choose is recorded.</p></div></section>`;
}

function evidenceSection() {
  const v = reviewing(), o = opt(v);
  return `<div class="evidence-for"><p class="meta" style="margin-top:24px">Evidence · ${esc(versionWords(v))}${v.data_version === 'd1' ? ' (records incl. card reports received)' : ''} · ${money(o.snap.amount)} over ${o.snap.term} months</p>${evidenceView({ result: o.result, application: o.application })}</div>`;
}

function flowCard() {
  const f = P.data.flow, app = P.app();
  if (!['waiting_for_business', 'nothing_can_arrive', 'sending_closed', 'ready_for_round2', 'round2_too_late'].includes(f.phase)) return '';
  const status = { waiting_for_business: 'Documents requested. The business can send the supported items in this demo; items marked “not supported” will not arrive.',
    nothing_can_arrive: 'None of the requested items can arrive in this demo. Close the application.',
    sending_closed: `Documents requested but not received by ${fmtDate(LAST_INTAKE_DATE)}, the last day. Close the application.`,
    ready_for_round2: 'The business sent the supported items. Nothing has been reassessed: start round 2 to see the new engine recommendation.',
    round2_too_late: `The business sent the supported items, but round 2 can no longer start: the last day was ${fmtDate(LAST_INTAKE_DATE)}. What arrived is kept below.` }[f.phase];
  const buttons = { send: '<button type="button" class="btn btn-primary btn-sm" data-do="send">Receive information</button>',
    start: '<button type="button" class="btn btn-primary btn-sm" data-do="start">Start round 2</button>', close: '<button type="button" class="btn btn-quiet btn-sm" data-do="close">Close this application…</button>' };
  return `<section class="panel col flow-card" id="flow-card" tabindex="-1" style="margin-top:16px" aria-labelledby="h-flow">
    <div class="col-h"><h2 id="h-flow">${ICON.person}${f.phase === 'ready_for_round2' || f.phase === 'round2_too_late' ? 'Information received' : 'Waiting for information'}</h2>${f.main.includes('send') ? '<span class="sim">Simulated</span>' : ''}</div>
    <p class="who-next"><b>Next step:</b> ${esc(f.who)}</p>
    <p>${esc(status)}</p>
    ${f.phase === 'ready_for_round2' || f.phase === 'round2_too_late' ? sentBlock(true) : `<ul class="req-items">${(decisionIn(app, 1).info_items).map(x => `<li><b>${esc(requestedItemText(W.ctx, app, x.id))}</b> <span class="tag ${x.supported && !pastDeadline(W.state()) ? 'ok' : 'plain'}">${esc(itemSupportLabel(x.id, pastDeadline(W.state())))}</span></li>`).join('')}</ul>`}
    <div class="acts" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">${f.main.map(a => buttons[a] ?? '').join('')}</div>
    ${f.unavailable.map(u => `<p class="meta not-available" data-unavailable="${esc(u.action)}">${esc({ send: 'Receive information', start: 'Start round 2' }[u.action] ?? u.action)} is not available now: ${esc(u.why)}</p>`).join('')}
    <div data-live="flow-msg">${P.msg?.where === 'flow' ? P.msg.html : ''}</div>
  </section>`;
}

function round2Next() {
  const f = P.data.flow;
  if (f.phase !== 'round2_deciding' && f.phase !== 'round2_after_deadline') return '';
  const last = fmtDate(LAST_INTAKE_DATE);
  const when = f.phase === 'round2_deciding' ? `Approval is possible until ${last}.`
    : `Approval is not available now: it was possible until ${last}. Declining and closing are still possible.`;
  return `<div class="msg info round2-next" id="round2-next" role="status">${ICON.info}<div><p class="who-next">Next step: ${esc(f.who)}</p><p>${esc(when)}</p></div></div>`;
}

function decidedView() {
  const app = P.app(), s = W.state(), status = P.data.status;
  const offer = app.offer_id ? s.offers[app.offer_id] : null;
  const decs = W.events().filter(e => e.application_id === P.id && e.type === 'decision_recorded');
  const next = {
    awaiting_information: null, information_received: null,
    offer_waiting: [`The business has until ${fmtDate(offer?.valid_until ?? s.clock)} to reply (simulated).`, `<button type="button" class="btn btn-quiet btn-sm" data-sim="accept" data-offer="${esc(offer?.offer_id ?? '')}">Accept offer</button><button type="button" class="btn btn-quiet btn-sm" data-sim="decline" data-offer="${esc(offer?.offer_id ?? '')}">Decline offer</button>`],
    ready_to_pay_out: ['The business accepted the offer (simulated). Nothing has been paid out.', `<a class="btn btn-primary btn-sm" href="#/payout/${esc(P.id)}">Prepare the payout</a>`],
    repaying: ['The loan is paid out and being repaid (simulated).', `<a class="btn btn-quiet btn-sm" href="#/loan/${esc(P.id)}">Open the loan</a>`],
    settled: ['The loan is repaid in full.', `<a class="btn btn-quiet btn-sm" href="#/loan/${esc(P.id)}">See the loan</a>`],
    offer_expired: [`The offer expired: the business did not reply by ${fmtDate(offer?.valid_until ?? s.clock)} (simulated). It is not extended. ${afterText(s, app)}.`, `<a class="btn btn-quiet btn-sm" href="#/end/${esc(P.id)}">See how it ended</a>`],
    offer_declined: [`The business declined the offer on ${fmtDate(offer?.declined_on ?? s.clock)} (simulated). ${afterText(s, app)}.`, `<a class="btn btn-quiet btn-sm" href="#/end/${esc(P.id)}">See how it ended</a>`],
    closed: [`Closed: ${REASON_WORDS[app.closed?.reason] ?? ''}. ${afterText(s, app)}.`, `<a class="btn btn-quiet btn-sm" href="#/end/${esc(P.id)}">See how it ended</a>`],
  }[status] ?? [`${afterText(s, app)}.`, `<a class="btn btn-quiet btn-sm" href="#/end/${esc(P.id)}">See how it ended</a>`];
  const one = ev => (ev.body.gate?.A7 === 'exempt' ? `<div class="recorded"><span class="who">${ICON.engine}Round 1: approved automatically · ${esc(vshort(ev.body.version))}</span>
      <p class="meta">Rule set ${esc(app.auto?.rule_set ?? '')}: every rule met (see the auto-approval check). No credit note is required for an automatic approval.</p>
      <div class="notice-pv"><b>Notice to applicant · draft, not sent</b><q class="user-text" data-text="notice-${ev.body.round}"></q></div></div>` : `<div class="recorded"><span class="who">${ICON.person}Round ${ev.body.round}: ${DECISION_WORDS[ev.body.decision]} · ${esc(vshort(ev.body.version))}</span>
      <dl class="outcome"><dt>Main risks</dt><dd class="user-text" data-text="op-${ev.body.round}-risks"></dd><dt>Mitigants</dt><dd class="user-text" data-text="op-${ev.body.round}-mitigants"></dd><dt>Recommendation</dt><dd class="user-text" data-text="op-${ev.body.round}-recommendation"></dd></dl>
      <div class="notice-pv"><b>Notice to applicant · draft, not sent</b><q class="user-text" data-text="notice-${ev.body.round}"></q></div></div>`);
  const allAuto = decs.length > 0 && decs.every(e => e.body.gate?.A7 === 'exempt');
  return `<section class="panel col" id="decided" tabindex="-1" style="margin-top:16px" aria-labelledby="h-decided">
    <div class="col-h"><h2 id="h-decided">${allAuto ? `${ICON.engine}Decision` : `${ICON.person}Your decision${decs.length > 1 ? 's' : ''}`}</h2><span class="src">${decs.map(e => `Round ${e.body.round} recorded ${fmtDate(e.date)}`).join(' · ')} · can't be changed</span></div>
    ${decs.map(one).join('')}
    ${offer ? `<dl class="offer-terms"><dt>Offer</dt><dd>${money(offer.amount)} over ${offer.term} months · ${gbp(offer.instalment)} a month · valid until ${fmtDate(offer.valid_until)}</dd><dt>Interest</dt><dd>${esc(interestText(offer))}</dd></dl>` : ''}
    ${app.supplied && !['awaiting_information', 'information_received'].includes(status) ? sentBlock(false) : ''}
    ${next ? `<p style="margin-top:12px"><b>Next:</b> ${esc(next[0])}</p><div class="acts" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">${next[1]}<a class="btn btn-quiet btn-sm" href="#/queue">Back to the work queue</a></div>` : ''}
  </section>`;
}

function autoBlock(app) {
  const history = !(deciding(P.data.status) && roundNow() === 1 && !decisionIn(app, 1));
  if (!app.auto) return `<p class="meta" style="margin-top:12px" data-auto="none">${esc(autoReason(null, { history }))}</p>`;
  const a = app.auto, rows = autoRows(a), ok = a.outcome === 'approved', past = history && !ok;
  return `<section class="panel col" id="auto-check" style="margin-top:16px" aria-labelledby="h-auto" data-auto="${esc(a.outcome)}"${past ? ' data-auto-history="1"' : ''}>
    <div class="col-h"><h2 id="h-auto">${ICON.engine}${past ? 'Auto-approval on arrival' : 'Auto-approval'}</h2><span class="src">${esc(a.rule_set)} · ${fmtDate(app.received_on)} · fixed</span></div>
    <div class="msg ${ok ? 'ok' : past ? 'info' : 'warn'}" role="status" style="margin-top:4px">${ok ? ICON.check : ICON.info}<div><b>${esc(past ? autoReason(a, { history }).replace(/^Not auto-approved/, `Not auto-approved on arrival (${fmtDate(app.received_on)})`) : autoReason(a))}</b>${past ? '<p>Values as at arrival.</p>' : ''}</div></div>
    <details class="more"><summary>${ICON.chev}All rules</summary>
      <div class="tbl-wrap"><table class="mini"><thead><tr><th scope="col">Rule</th><th scope="col">Result</th><th scope="col">Value</th></tr></thead><tbody>
      ${rows.map(r => `<tr><th scope="row">${esc(r.rule)}</th><td>${r.status === 'met' ? '✓ ' : '✗ '}${esc(r.result)}</td><td>${esc(r.value)}</td></tr>`).join('')}
      </tbody></table></div>
      <p class="meta">Illustrative policy. A rule not met is not a decline; the application goes to manual review.</p>
    </details>
  </section>`;
}

function body(withEvidence = true) {
  const app = P.app(), c = W.ctx.cases.get(app.merchant_id), s = W.state();
  const isDeciding = deciding(P.data.status), round = roundNow();
  const notes = P.notes.length ? `<div class="page-note">${problem('Some drafts were not used', { reason: P.notes.map(esc).join(' '), next: 'New text is saved as a new draft.' }, '', 'warn')}</div>` : '';
  const reviewsOf = decisionIn(app, round) ? decisionIn(app, round).version : reviewing();
  return `${head(app, c, s)}
    ${stages(stageOf(P.data.status))}
    ${strip()}
    ${round2Next()}
    ${isDeciding ? taskCard() : flowCard()}
    ${autoBlock(app)}
    ${notes}
    ${round === 2 ? roundsBlock() : ''}
    ${round === 2 && isDeciding ? sentBlock(false) : ''}
    <div class="band">${briefSection()}<div class="side">${isDeciding ? workCol() : `<section class="panel col"><div class="col-h"><h2>${ICON.person}Your reviews</h2></div>${flagged(reviewsOf, false)}</section>`}</div></div>
    ${isDeciding ? compareTable() + optionsPanel() + decideBand() : decidedView()}
    ${withEvidence ? evidenceSection() : ''}`;
}


function fillText(root) {
  const app = P.app();
  root.querySelectorAll('[data-field]').forEach(el => {
    const form = el.closest('[data-form]')?.dataset.form ?? 'opinion';
    const f = form === 'opinion' ? null : P.forms[form];
    const val = f ? f.fields[el.dataset.field] : P.fields[el.dataset.field];
    if (el.type === 'radio') return;
    if (el.value !== val) el.value = val ?? '';
  });
  root.querySelectorAll('[data-info-note]').forEach(el => { if (el.value !== P.info.note) el.value = P.info.note; });
  root.querySelectorAll('[data-card]').forEach(el => { const r = P.cards.get(JSON.stringify(P.citations[+el.dataset.card])); el.textContent = r?.text ?? ''; });
  root.querySelectorAll('[data-theirs]').forEach(el => { const f = P.forms[el.closest('[data-conflict]').dataset.conflict]; el.textContent = f.conflict?.theirs?.fields?.[el.dataset.theirs] ?? ''; });
  root.querySelectorAll('[data-notice]').forEach(el => { el.textContent = P.noticeNow ?? ''; });
  const decs = W.events().filter(e => e.application_id === P.id && e.type === 'decision_recorded');
  const evIn = round => decs.find(e => e.body.round === round);
  root.querySelectorAll('[data-text]').forEach(el => {
    const k = el.dataset.text;
    if (k.startsWith('review-')) el.textContent = app.reviews.find(x => x.check === k.slice(7))?.note ?? '';
    else if (k.startsWith('r1-')) el.textContent = evIn(1)?.body.opinion[k.slice(3)] ?? '';
    else if (/^op-\d-/.test(k)) el.textContent = evIn(Number(k[3]))?.body.opinion[k.slice(5)] ?? '';
    else if (k.startsWith('notice-')) { const ev = evIn(Number(k.slice(7))); el.textContent = ev ? noticeText(ev.body.notice) : ''; }
  });
}

let painting = false;
function paint() {
  if (!P?.ready || painting || !document.querySelector('.js-app-page') || !alive(P)) return;
  painting = true;
  requestAnimationFrame(() => {
    painting = false;
    if (!P?.ready || !alive(P)) return;
    const fresh = document.createElement('div');
    fresh.innerHTML = pageHtml(false);
    document.querySelectorAll('.js-app-page [data-live]').forEach(el => {
      const next = fresh.querySelector(`[data-live="${CSS.escape(el.dataset.live)}"]`);
      if (next && next.innerHTML !== el.innerHTML) { el.innerHTML = next.innerHTML; el.className = next.className; }
    });
    document.querySelectorAll('.js-review').forEach(formEl => {
      const f = P.forms[formEl.dataset.form], n = chars(f.fields.note), btn = formEl.querySelector('button[type="submit"]');
      if (btn) btn.disabled = !(f.fields.outcome && n >= NOTE_LIMITS[0] && n <= NOTE_LIMITS[1]) || P.locked || f.status === 'paused';
    });
    fillText(document.querySelector('.js-app-page'));
  });
}

function pageHtml(full = true) {
  return `<main><div class="wrap js-app-page" data-app="${esc(P.id)}">${full ? H.takeFlash() + H.noticeHtml() : ''}${body(full)}</div></main>`;
}

function unknownApp(id) {
  return `<main><div class="wrap">${H.takeFlash()}${H.noticeHtml()}${problem('Application not found', { reason: `${esc(id)} is not in ${esc(W.label(false))}.`, next: 'Open it from the work queue.' },
  '<a class="btn btn-quiet btn-sm" href="#/queue">Back to the work queue</a>', 'warn')}</div></main>`;
}

export function appPage(w, id, h) {
  W = w; H = h;
  const s = W.state();
  if (!W.current || !s) { if (P) { retire(P); P = null; } return null; }
  if (!Object.hasOwn(s.apps, id)) { if (P) { retire(P); P = null; } return { html: unknownApp(id) }; }
  const key = `${W.current.name}|${W.current.workspace_id}|${id}`;
  if (!P || P.key !== key) { if (P) retire(P); P = newPage(id); }
  const seq = W.current.loaded.meta.last_seq;
  if (P.seq !== seq && !P.loading) P.loading = load(P, seq);
  const known = P.ready && Object.entries(s.apps[id].versions).every(([dv, xs]) => xs.every(x => Object.hasOwn(P.data.versions, `${dv}:${x.terms_version}`)));
  if (!P.ready || !known) return { html: `<main><div class="wrap"><p class="meta" role="status">Reading ${esc(id)}…</p></div></main>` };
  return { html: pageHtml(true), after: mounted };
}

export function leaveAppPage() { if (P) { retire(P); P = null; } }

function mounted() {
  const root = document.querySelector('.js-app-page');
  if (!root) return;
  fillText(root);
  if (openLayers.has('monthly')) { const v = reviewing(); drawCharts({ result: opt(v).result, application: opt(v).application }); }
}


function setMsg(where, html) { P.msg = html ? { where, html } : null; }

async function choose(key) {
  const p = P;
  const [dv, tv] = key.split(':'), v = vctx(dv, Number(tv));
  if (p.chosen && sameV(v, p.chosen)) return;
  const f = p.forms.opinion;
  if (f.dirty || f.timer) {
    if (p.forVersion === null && p.chosen !== null && hasOpinion()) p.forVersion = bindNow(p.chosen);
    const r = await flush(f);
    if (!alive(p)) return;
    if (r.status !== 'saved') {
      setMsg('pick', problem('Version not switched', { reason: r.status === 'conflict' ? 'Another tab saved a draft of this credit note.' : 'Your latest credit note changes were not saved.', input: 'Your text is still on the page.', next: r.status === 'conflict' ? 'Choose which draft to keep, then switch.' : 'Try again.' }, '', 'warn'));
      H.render();
      return;
    }
  }
  P.chosen = v; P.frozen = null; setMsg(null);
  if (P.decision === 'approve' && !canApprove(v)) P.decision = null;
  if (P.decision === 'request_information' && !canAsk(v)) P.decision = null;
  H.render();
}

function notSavedHtml(what, r) {
  const why = r.code === 'stale' ? 'The scenario changed in another tab; the page now shows what is stored.' : r.code === 'deleting' ? 'This scenario is being deleted.'
    : r.code === 'needs_confirmation' ? 'These terms were typed for another round or records; confirm them first.'
      : r.status === 'not_saved' ? 'The browser could not save it.' : H.humanise(r.message ?? '');
  return problem('Not saved', { reason: `Could not ${esc(what)}. ${esc(why)}`, input: 'Your text is still on the page and in your draft.', next: r.code === 'stale' ? 'Review the page, then try again.' : 'Correct this, then try again.' });
}

async function sendFromForm(p, f, extra) {
  const sub = f.df.beginSubmit(p.workspaceId);
  const prepared = await prepareFromForm(p.store, W.ctx, { command_id: crypto.randomUUID(), workspace_id: p.workspaceId, known_seq: sub.known_seq, application_id: p.id,
    form: f.form, draft_id: sub.draft_id, ...extra(sub) });
  const r = prepared.ok ? await W.send(prepared.command, prepared.options) : prepared;
  f.df.endSubmit(r);
  if (!prepared.ok && r.code === 'stale') await W.reload();
  return r;
}

async function recordTerms(previewOnly) {
  const p = P, t = p.forms.terms.fields, app = p.app(), dv = dvNow();
  const read = parseTerms(t.amount, t.term);
  const field = (text, id) => { setMsg('terms', `<p class="field-err" role="alert">${esc(text)}</p>`); H.render(); document.getElementById(id)?.focus(); };
  if (p.termsNeeds) return field('Confirm these terms for the current round first.', 't-amount');
  if (!read.ok && read.field === 'amount') return field('Enter the amount in whole pounds, digits only.', 't-amount');
  if (!read.ok) return field('Enter the term in whole months, digits only.', 't-term');
  const { amount, term } = read;
  const refusal = await W.allowed('assess_terms', { application_id: p.id, data_version: dv, amount, term });
  if (!alive(p)) return;
  if (refusal) return field(H.humanise(refusal.message).replace(/^./, ch => ch.toUpperCase()), /term/.test(refusal.message) ? 't-term' : 't-amount');
  if (previewOnly) {
    const pv = previewOf(W.ctx, app, dv, amount, term), conds = await conditionsFor(pv, app, null);
    if (!alive(p)) return;
    P.preview = { ...pv, conds };
    setMsg('terms', `<p class="meta" role="status">Preview of ${money(amount)} over ${term} months added to the comparison. It is not saved.</p>`);
    H.render();
    return;
  }
  const f = p.forms.terms;
  await flush(f);
  if (!alive(p)) return;
  P.locked = true; H.render();
  const r = await sendFromForm(p, f, sub => ({ form_context: sub.form_context, amount, term }));
  p.locked = false;
  if (!alive(p)) return;
  if (r.status === 'saved' || r.status === 'already_saved') {
    if (r.status === 'saved' && r.draft === 'cleared') clearedAfterRecording(f, { amount: '', term: '' });
    const e = r.events[0];
    P.preview = null; setMsg(null);
    H.setFlash(result(`${cap(versionWords(e.body.version))} recorded`, `${money(e.body.amount)} over ${e.body.term} months, assessed on ${dv === 'd1' ? 'the round 2 records' : 'the same records'}. Engine: ${esc(recWords(e.body.snapshot.recommendation))}.`,
      r.draft === 'kept_newer' ? '<span class="meta">A newer draft of these terms from another tab was kept.</span>' : ''));
  } else setMsg('terms', notSavedHtml('assess terms', r));
  H.render();
}

async function confirmTerms() {
  const p = P, f = p.forms.terms, now = nowContext(p.app());
  if (contextProblem(now)) return;
  const r = await f.df.confirmContext(structuredClone({ fields: f.fields }), now);
  if (!alive(p)) return;
  if (r.status === 'saved' && r.applied) { p.termsNeeds = null; f.status = 'saved'; if (f.dirty) saveNow(f); setMsg('terms', `<p class="meta" role="status">The terms are now used for ${esc(contextWords(now))}.</p>`); }
  else if (r.status === 'conflict') { f.conflict = { theirs: r.theirs, id: r.their_draft_id }; f.status = 'conflict'; }
  else setMsg('terms', problem('Terms not confirmed', { reason: r.status === 'stale' ? 'The scenario changed in another tab.' : 'The confirmation was not saved.', next: 'Review the page, then confirm again.' }, '', 'warn'));
  H.render();
}

async function recordReview(formEl) {
  const p = P, [dv, tv] = formEl.dataset.v.split(':'), v = vctx(dv, Number(tv)), q = formEl.dataset.q, f = p.forms[formEl.dataset.form];
  await flush(f);
  if (!alive(p)) return;
  P.locked = true; H.render();
  const r = await sendFromForm(p, f, () => ({ version: { ...v }, check: q, outcome: f.fields.outcome, note: f.fields.note }));
  p.locked = false;
  if (!alive(p)) return;
  if (r.status === 'saved' || r.status === 'already_saved') {
    if (r.draft === 'cleared') clearedAfterRecording(f, { outcome: '', note: '' });
    const outcome = r.events[0].body.outcome;
    H.setFlash(result(`Review of ${CHECK_WHAT[q]} recorded`, `${outcome === 'explained' ? 'Explained' : 'Not explained'} for ${esc(versionWords(v))}. Original differences stay on record.${outcome === 'explained' ? '' : ' Approval of this version is not available.'}`));
  } else H.setFlash(notSavedHtml('record the review', r));
  H.render();
}

async function insertFact(i) {
  const p = P, v = p.chosen;
  if (v === null || mismatch() || p.locked) return;
  const x = factChoices(opt(v))[i];
  const made = await makeCitation(W.ctx, W.state(), p.id, v, x);
  if (!alive(p)) return;
  if (!made.ok) { setMsg('opinion', problem('Fact not inserted', { reason: esc(made.problem), next: 'Choose a recorded version.' }, '', 'warn')); paint(); return; }
  const el = document.getElementById(p.lastArea) || document.getElementById('op-r');
  const field = el.dataset.field, text = made.citation.inserted_text;
  const start = el.selectionStart ?? el.value.length, end = el.selectionEnd ?? start;
  const before = el.value.slice(0, start), pad = before && !/\s$/.test(before) ? ' ' : '';
  el.setRangeText(pad + text, start, end, 'end');
  p.fields[field] = el.value;
  if (p.forVersion === null) p.forVersion = bindNow(v);
  p.citations.push(made.citation);
  p.cards.set(JSON.stringify(made.citation), { status: 'found', text, same: true });
  el.focus();
  later(p.forms.opinion); paint();
}

async function resolveConflict(form, keepMine) {
  const p = P, f = p.forms[form], c = f.conflict;
  if (!c) return;
  if (!keepMine) {
    const waiting = waitToLoad(f);
    H.render();
    const w = await waiting;
    if (w === null || !alive(p)) return;
    if (!w.ok) {
      const moved = w.moved;
      const resumed = Boolean(w.resumed);
      setMsg(form === 'opinion' ? 'opinion' : form === 'terms' ? 'terms' : null, problem('Other draft not loaded', {
        reason: `Your saves were still in progress${moved.includes('saved') ? ' (one has since been stored)' : ''}.`,
        next: f.conflict ? 'Compare the drafts and choose one.' : resumed ? 'Your latest text is being saved; wait for the saved line under the form.' : 'Your text was kept and saved.' }, '', 'warn'));
      H.render();
      return;
    }
    const t = c.theirs;
    if (form === 'opinion') {
      P.fields = { ...t.fields }; P.forVersion = t.for_version === null ? null : { ...t.for_version }; P.citations = Array.isArray(t.citations) ? structuredClone(t.citations) : [];
      if (P.forVersion !== null && P.forVersion.round === roundNow() && verOf(P.app(), P.forVersion)) P.chosen = vctx(P.forVersion.data_version, P.forVersion.terms_version);
      refreshCards(P);
      f.df.loadTheirs(c.id);
    } else if (form === 'terms') {
      f.fields = { ...t.fields };
      f.df.loadTheirs(c.id, t.for_context);
      const now = nowContext(P.app());
      P.termsNeeds = t.for_context && (t.for_context.round !== now.round || t.for_context.data_version !== now.data_version) ? { from: { ...t.for_context }, now } : null;
    } else { f.fields = { ...t.fields }; f.df.loadTheirs(c.id); }
    loaded(f);
    H.render();
    return;
  }
  const edit = f.edits;
  const r = await overwriteNow(f, c.id);
  if (!alive(p) || r.status === 'paused') return;
  const own = r.status === 'conflict' && typeof r.their_draft_id === 'string' && r.their_draft_id === f.df.myDraftId;
  if (own || r.status === 'saved') { keptMine(f, edit, !own); H.render(); return; }
  else if (r.status === 'conflict') f.conflict = { theirs: r.theirs, id: r.their_draft_id };
  else f.status = r.status === 'superseded' ? 'superseded' : 'not_saved';
  H.render();
}

async function decide() {
  const p = P, f = p.forms.opinion, v = p.chosen, d = p.decision;
  if (v === null || !d || p.locked) return;
  const saved = await flush(f);
  if (!alive(p)) return;
  if (f.conflict || saved.status === 'conflict') { setMsg('decide', problem('Not checked', { reason: 'Another tab saved a draft of this credit note. Nothing was recorded.', next: 'Choose which draft to keep, then check again.' }, '', 'warn')); H.render(); return; }
  if (saved.status !== 'saved') { setMsg('decide', problem('Not checked', { reason: 'Your latest credit note changes are not saved. Nothing was recorded.', input: 'Your text is still on the page.', next: 'Try again.' })); H.render(); return; }
  const items = d === 'request_information' ? itemsFor(opt(v)).filter(x => P.info.picked?.has(x.id)).map(x => x.id) : [];
  const frozen = freezeDecision({ workspaceId: P.workspaceId, app: P.app(), round: roundNow(), target: v, decision: d, fields: P.fields, forVersion: P.forVersion, draftId: f.df.myDraftId, infoItems: items, infoNote: P.info.note });
  let stored;
  try { stored = await p.store.transaction('readonly', tx => tx.get('drafts', [p.id, 'opinion'])); } catch (e) { if (!alive(p)) return; throw e; }
  if (!alive(p)) return;
  const storedId = stored === undefined ? null : typeof stored?.draft_id === 'string' ? stored.draft_id : '(unreadable)';
  const problems = decisionProblems(W.state(), frozen, storedId);
  if (storedId !== frozen.draft_id) { f.conflict = { theirs: stored, id: storedId === '(unreadable)' ? stored?.draft_id ?? null : storedId }; f.status = 'conflict'; }
  if (problems.length) { setMsg('decide', problem('Not recorded', { reason: esc(problems.join('; ')).replace(/^./, ch => ch.toUpperCase()), next: 'Correct this, then check again.' }, '', 'warn')); H.render(); return; }
  const dry = await dryRun(W.ctx, W.state(), frozen);
  if (!alive(p)) return;
  if (!dry.ok) { setMsg('decide', problem('Not recorded', { reason: esc(H.humanise(dry.message)).replace(/^./, ch => ch.toUpperCase()), next: 'Correct this, then try again.' }, '', 'warn')); H.render(); return; }
  P.frozen = frozen;
  const token = frozen, c = W.ctx.cases.get(P.app().merchant_id), cut = s => (Array.from(s.trim()).length > 120 ? `${Array.from(s.trim()).slice(0, 120).join('')}…` : s.trim());
  const notice = dry.events[0].body.notice, offer = dry.events.find(e => e.type === 'offer_issued')?.body;
  const allUnsupported = d === 'request_information' && items.every(i => !isSupported(i)), lateReq = d === 'request_information' && pastDeadline(W.state());
  const ok = await openPreview(document.getElementById('pre-dlg'), {
    title: { approve: 'Record this approval?', decline: 'Record this decline?', request_information: 'Record this request for information?' }[d],
    rows: [['Business', `${c.display_name} · ${P.id}`], ['Round', `Round ${frozen.round}`], ['Option', vshort(frozen.target)], ['Decision', { approve: 'Approve', decline: 'Decline', request_information: 'Request information' }[d]],
      ['Main risks', cut(frozen.opinion.risks), true], ['Mitigants', cut(frozen.opinion.mitigants), true], ['Recommendation', cut(frozen.opinion.recommendation), true],
      ...(offer ? [['Offer', `${money(offer.amount)} over ${offer.term} months · ${gbp(offer.instalment)} a month · valid until ${fmtDate(offer.valid_until)}`], ['Interest', interestText(offer)]] : []),
      ...(d === 'request_information' ? items.map(i => [itemText(itemsFor(opt(v)).find(x => x.id === i)).replace(/^./, ch => ch.toUpperCase()), itemSupportLabel(i, lateReq)]) : []),
      ['Notice (simulated, not sent)', noticeText(lateReq && notice.template === 'N-INFO' ? { ...notice, values: { ...notice.values, items: notice.values.items.map(x => ({ ...x, supported: 'late' })) } } : notice), true]],
    records: d === 'approve' ? 'Your decision, your credit note, the offer and the notice (simulated, not sent).' : 'Your decision, your credit note and the notice (simulated, not sent).',
    note: d === 'approve' ? 'Nothing is paid out until the business accepts the offer and you pay out the loan. The decision cannot be changed once recorded.'
      : d === 'decline' ? 'The application closes with no offer. The decision cannot be changed once recorded.'
      : lateReq ? `The deadline (${fmtDate(LAST_INTAKE_DATE)}) has passed, so the business cannot respond and the application can only be closed. The request cannot be changed once recorded.`
      : allUnsupported ? 'None of the selected items can be sent in this demo, so the application can only be closed. The request cannot be changed once recorded.'
        : 'Nobody is contacted. Items not supported in this demo will not arrive. The request cannot be changed once recorded.',
    go: { approve: 'Record the approval', decline: 'Record the decline', request_information: 'Record the request' }[d],
  });
  if (!alive(p)) return;
  if (!ok || p.frozen !== token || !p.chosen || !sameV(p.chosen, token.target) || p.workspaceId !== token.workspace_id) {
    p.frozen = null;
    if (ok) { setMsg('decide', problem('Not recorded', { reason: 'The preview is out of date.', next: 'Check and record again.' }, '', 'warn')); H.render(); }
    return;
  }
  await send(token);
}

async function send(frozen) {
  const p = P, f = p.forms.opinion;
  P.locked = true; setMsg(null); H.render();
  const sub = f.df.beginSubmit(p.workspaceId);
  const r = await sendDecision(p, frozen, {
    prepare: () => prepareFromForm(p.store, W.ctx, { command_id: crypto.randomUUID(), workspace_id: p.workspaceId, known_seq: sub.known_seq, application_id: p.id, form: 'opinion',
      draft_id: frozen.draft_id, for_version: frozen.for_version, ...decisionPayload(frozen) }),
    send: (command, options) => W.send(command, options),
    stillHere: () => alive(p),
  });
  f.df.endSubmit(r);
  if (r.code === 'stale' && alive(p)) await W.reload();
  p.locked = false;
  if (!alive(p)) return;
  P.frozen = null;
  if (r.status === 'saved' || r.status === 'already_saved') {
    P.retry = null;
    if (r.draft === 'cleared') {
      clearedAfterRecording(f);
      P.fields = { risks: '', mitigants: '', recommendation: '' }; P.forVersion = null; P.citations = []; P.cards.clear(); P.chosen = null; P.unbound = false; P.decision = null;
    }
    const d = frozen.decision, offer = r.events.find(e => e.type === 'offer_issued')?.body;
    const kept = r.draft === 'kept_newer' ? '<span class="meta">Another tab has a newer draft of this credit note; it was kept.</span>' : '';
    const st = W.state(), fl = flowOf(st, P.id);
    const nextInfo = fl.phase === 'waiting_for_business' ? 'The business can send the supported items, or you can close the application.' : 'You close the application.';
    H.setFlash(result(r.status === 'already_saved' ? 'Decision already recorded' : { approve: 'Approved · offer issued', decline: 'Declined', request_information: 'Information requested' }[d],
      r.status === 'already_saved' ? 'Nothing was recorded twice.'
        : d === 'approve' ? `Round ${frozen.round}, ${esc(versionWords(frozen.target))}. Offer awaiting acceptance until ${fmtDate(offer?.valid_until ?? st.clock)}; nothing paid out. Notice drafted, not sent.`
          : d === 'decline' ? `Round ${frozen.round}, ${esc(versionWords(frozen.target))}. Application closed; no offer. Decline notice drafted, not sent.`
            : `Round 1. Notice drafted, not sent.${fl.phase === 'nothing_can_arrive' ? ' None of the items can be sent in this demo.' : ''} ${nextInfo}`, kept));
  } else {
    const retry = r.status === 'not_saved' ? '<button type="button" class="btn btn-quiet btn-sm" data-do="retry">Try again</button>' : '';
    if (r.status !== 'not_saved') P.retry = null;
    setMsg('decide', `${problem('Not recorded', { reason: `${esc(r.code === 'stale' ? 'The scenario changed in another tab' : r.code === 'needs_confirmation' ? 'The version or round changed' : r.status === 'not_saved' ? 'The browser could not save it' : H.humanise(r.message ?? ''))}.`, input: 'Your credit note is unchanged and in your draft.', next: r.status === 'not_saved' ? 'Try again; it will not be recorded twice.' : 'Review the page, then check and record again.' }, retry)}`);
  }
  H.render();
}

let supplyRetry = null;

function supplyOrigin(id, items) {
  const app = W.state().apps[id];
  return { name: W.current.name, workspace_id: W.current.workspace_id, id, texts: items.map(i => requestedItemText(W.ctx, app, i)) };
}
const stillOpen = o => W.current?.name === o.name && W.current?.workspace_id === o.workspace_id;

export async function supplyFlow(w, h, id) {
  W = w; H = h;
  const s = W.state(), app = s.apps[id], f = flowOf(s, id), c = W.ctx.cases.get(app.merchant_id);
  if (supplyRetry && supplyRetry.id === id && supplyRetry.workspace_id === W.current?.workspace_id && supplyRetry.name === W.current?.name) {
    const again = supplyRetry;
    return supplyResult(h, again, await W.send(again.command));
  }
  supplyRetry = null;
  if (f.phase !== 'waiting_for_business') { h.setFlash(problem('Information can\'t be sent now', { reason: esc(f.unavailable.find(u => u.action === 'send')?.why ?? 'Not available.'), next: 'Check the application.' }, '', 'warn')); h.render(); return; }
  const origin = supplyOrigin(id, f.supported);
  const ok = await openPreview(document.getElementById('pre-dlg'), {
    title: `${c.display_name} sends the information?`,
    rows: [['Application', `${c.display_name} · ${id}`], ...f.supported.map(i => [requestedItemText(W.ctx, app, i), itemForm(i)]),
      ...f.unsupported.map(i => [requestedItemText(W.ctx, app, i), 'Not sent — not supported in this demo'])],
    records: 'Everything the business can send in this demo, all at once (it can\'t send part of it). Simulated. No real business, document or check is involved.',
    note: 'Nothing is assessed again until you start round 2.',
    go: 'Record what the business sends',
  });
  if (!ok || !stillOpen(origin)) return;
  const prepared = await W.prepare('supply_information', { application_id: id, items: [...f.supported] });
  if (!prepared.ok) return supplyResult(h, origin, prepared);
  if (!stillOpen(origin)) return;
  const op = { ...origin, items: [...f.supported], command: prepared.command };
  return supplyResult(h, op, await W.send(op.command));
}

function supplyResult(h, op, r) {
  if (!stillOpen(op)) {
    if (supplyRetry === op) supplyRetry = null;
    return;
  }
  const id = op.id;
  supplyRetry = r.status === 'not_saved' && op.command ? op : null;
  if (r.status === 'saved') {
    h.setFlash(result('Information received', `${fmtDate(r.events[0].body.received_on)}: ${op.texts.map(x => esc(x)).join('; ')}. Not reassessed until round 2 starts.`, `<a class="btn btn-quiet btn-sm" href="#/app/${esc(id)}">View application</a>`));
  } else if (r.status === 'already_saved') {
    h.setFlash(result('Already recorded', 'Nothing was recorded twice.'));
  } else {
    h.setFlash(problem('Not recorded', { reason: `${esc(r.code === 'stale' ? 'This application changed in another page' : r.status === 'not_saved' ? 'The browser could not save it' : h.humanise(r.message ?? ''))}.`,
      next: r.code === 'stale' ? 'Reload to see what was saved.' : r.status === 'not_saved' ? 'Try again; it will not be recorded twice.' : 'Correct this, then try again.' },
      r.code === 'stale' ? '<button type="button" class="btn btn-quiet btn-sm" data-act="reload">Reload the page</button>'
        : r.status === 'not_saved' ? `<button type="button" class="btn btn-quiet btn-sm" data-act="send-info" data-app="${esc(id)}">Try again</button>` : ''));
  }
  h.render();
}

async function startRound() {
  const p = P, app = p.app(), c = W.ctx.cases.get(app.merchant_id), f = p.data.flow;
  if (f.phase !== 'ready_for_round2') return;
  const withReports = app.supplied.items.some(i => SUPPORT[i]?.supply === 'package');
  const ok = await openPreview(document.getElementById('pre-dlg'), {
    title: 'Start round 2?', rows: [['Application', `${c.display_name} · ${p.id}`], ['Round 2', withReports ? 'Round 2 runs the same rules again on the records with the new reports. The assessment date stays 15 Oct 2026.' : 'The assessment inputs have not changed, so the engine\'s result will be the same as in round 1.']],
    records: 'The start of round 2. Round 2 is the last round: it can approve or decline, not ask for more information.', note: 'No decision is made yet. Round 1\'s request, decision and notice stay as they are.', go: 'Start round 2' });
  if (!ok || !alive(p)) return;
  const r = await W.run('start_round', { application_id: p.id });
  if (!alive(p)) return;
  if (r.status === 'saved' || r.status === 'already_saved') {
    H.setFlash(result(r.status === 'already_saved' ? 'Already recorded' : 'Round 2 started', withReports ? 'Assessed on the records with the reports received. Final round.' : 'Same records as round 1. Final round.'));
  } else H.setFlash(notSavedHtml('start round 2', r));
  H.render();
}

function closeDialog(reasons) {
  const dlg = document.getElementById('pre-dlg'), box = dlg.querySelector('.dlg');
  box.innerHTML = `<h2 id="${dlg.getAttribute('aria-labelledby')}">Close this application?</h2>
    <form class="js-close" novalidate><fieldset><legend>Reason</legend>${reasons.map((r, i) => `<label class="choice"><input type="radio" name="reason" value="${r}"${i === 0 ? ' checked' : ''}><span><b>${esc(REASON_WORDS[r])}</b></span></label>`).join('')}</fieldset>
    <label class="field" for="close-note">Note <span class="meta">(optional, up to 500 characters)</span></label><textarea id="close-note" maxlength="500"></textarea>
    <p class="meta js-close-err" role="alert"></p>
    <p>The application will be closed with this reason. The business is not told (no notice is made for a closure). This cannot be undone.</p>
    <div class="acts"><button type="button" class="btn btn-quiet js-back">Go back</button><button type="submit" class="btn btn-danger">Close the application</button></div></form>`;
  return new Promise(res => {
    const done = v => { dlg.removeEventListener('close', onClose); if (dlg.open) dlg.close(); res(v); };
    const onClose = () => done(null);
    dlg.addEventListener('close', onClose);
    box.querySelector('.js-back').addEventListener('click', () => done(null));
    box.querySelector('.js-close').addEventListener('submit', e => {
      e.preventDefault();
      const note = box.querySelector('#close-note').value.trim();
      if (Array.from(note).length > 500) { box.querySelector('.js-close-err').textContent = 'The note can be at most 500 characters.'; return; }
      done({ reason: box.querySelector('input[name="reason"]:checked')?.value, note });
    });
    dlg.showModal();
    box.querySelector('input[name="reason"]')?.focus();
  });
}

async function closeApp() {
  const p = P, id = p.id, merchant = p.app().merchant_id;
  const reasons = flowOf(W.state(), id).closeReasons;
  if (!reasons.length) return;
  const chosen = await closeDialog(reasons);
  if (!chosen || !alive(p)) return;
  const r = await W.run('close_application', { application_id: id, reason: chosen.reason, note: chosen.note });
  if (!alive(p)) return;
  if (r.status === 'saved' || r.status === 'already_saved') {
    H.setFlash(result(r.status === 'already_saved' ? 'Already recorded' : 'Application closed', `Reason: ${esc(REASON_WORDS[chosen.reason])}. No notice is sent for a closure. ${canApplyText(W.state(), merchant)}.`,
      `<a class="btn btn-quiet btn-sm" href="#/end/${esc(id)}">Outcome</a>`));
  } else H.setFlash(notSavedHtml('close the application', r));
  H.render();
}


const onPage = e => P?.ready && e.target.closest?.('.js-app-page');

document.addEventListener('input', e => {
  if (!onPage(e) || P.locked) return;
  const el = e.target;
  if (el.matches('[data-info-note]')) { P.info.note = el.value; paint(); return; }
  const field = el.dataset.field;
  if (!field) return;
  const formName = el.closest('[data-form]')?.dataset.form ?? 'opinion';
  if (formName === 'opinion') {
    P.fields[field] = el.value;
    if (P.forVersion === null && P.chosen !== null) P.forVersion = bindNow(P.chosen);
    P.frozen = null;
    later(P.forms.opinion);
  } else {
    const f = P.forms[formName];
    f.fields[field] = el.value;
    later(f);
  }
  paint();
});
document.addEventListener('change', e => {
  if (!onPage(e) || P.locked) return;
  const el = e.target;
  if (el.name === 'pick') { choose(el.value); return; }
  if (el.name === 'd') { P.decision = el.value; P.frozen = null; setMsg(null); H.render(); return; }
  if (el.dataset.item) { el.checked ? P.info.picked.add(el.dataset.item) : P.info.picked.delete(el.dataset.item); P.frozen = null; paint(); return; }
  if (el.type === 'radio' && el.dataset.field) {
    const f = P.forms[el.closest('[data-form]').dataset.form];
    f.fields[el.dataset.field] = el.value; touch(f); saveNow(f); paint();
  }
});
document.addEventListener('focusout', e => {
  if (!onPage(e)) return;
  const el = e.target;
  if (el.dataset?.field && el.type !== 'radio') {
    const f = P.forms[el.closest('[data-form]')?.dataset.form ?? 'opinion'];
    if (f && (f.dirty || f.timer)) saveNow(f);
  }
});
document.addEventListener('focusin', e => { if (onPage(e) && e.target.matches('textarea[id^="op-"]')) P.lastArea = e.target.id; });
document.addEventListener('submit', e => {
  if (!onPage(e)) return;
  e.preventDefault();
  const form = e.target;
  if (form.classList.contains('js-op')) decide();
  else if (form.classList.contains('js-terms')) recordTerms(false);
  else if (form.classList.contains('js-review')) recordReview(form);
});
document.addEventListener('click', e => {
  const page = onPage(e), drawer = P?.ready && e.target.closest?.('#drawer')?.dataset.owner === DRAWER_OWNER;
  if (!page && !drawer) return;
  const t = e.target;
  const rec = t.closest('[data-records]');
  if (rec) { e.preventDefault(); openRecords(rec.dataset.records, rec); return; }
  const dr = t.closest('[data-dr]');
  if (dr) { e.preventDefault(); showRecords(dr.dataset.dr, +dr.dataset.m); document.getElementById('dr-title').focus(); return; }
  if (t.closest('[data-diffonly]')) { filter.diffOnly = !filter.diffOnly; showRecords('settlements'); document.querySelector('[data-diffonly]')?.focus(); return; }
  if (!page) return;
  const go = t.closest('[data-goto]');
  if (go) { e.preventDefault(); goTo(go.dataset.goto, go.dataset.from || null); return; }
  const jump = t.closest('[data-jump]');
  if (jump) { e.preventDefault(); const el = document.getElementById(jump.dataset.jump); if (el) { el.scrollIntoView({ block: 'start' }); focusOn(el); } return; }
  if (t.closest('[data-back-brief]')) { e.preventDefault(); const el = document.getElementById(briefOrigin || 'brief'); if (el) { el.scrollIntoView({ block: 'start' }); focusOn(el); } return; }
  const fnLink = t.closest('a[data-fn]');
  if (fnLink) { e.preventDefault(); lastFig = fnLink; goTo(`fn-${fnLink.dataset.fn}`, null); return; }
  const back = t.closest('a[data-back]');
  if (back) { e.preventDefault(); if (lastFig) { lastFig.scrollIntoView({ block: 'center' }); lastFig.focus(); } return; }
  const fact = t.closest('[data-fact]');
  if (fact) { insertFact(+fact.dataset.fact); return; }
  const drop = t.closest('[data-drop]');
  if (drop && !P.locked) {
    P.citations.splice(+drop.dataset.drop, 1);
    touch(P.forms.opinion); saveNow(P.forms.opinion); H.render();
    focusOn(document.querySelector('[data-drop]') || document.querySelector('[data-fact]') || document.getElementById('op-r'));
    return;
  }
  const sim = t.closest('[data-sim]');
  if (sim) { H.simEvent({ sim: sim.dataset.sim, offer: sim.dataset.offer, from: 'card' }); return; }
  const act = t.closest('[data-do]');
  if (!act) return;
  const what = act.dataset.do;
  if (what === 'confirm') { P.forVersion = bindNow(P.chosen); P.unbound = false; P.frozen = null; touch(P.forms.opinion); saveNow(P.forms.opinion); H.render(); focusOn(document.getElementById('op-r')); }
  else if (what === 'confirm-terms') confirmTerms();
  else if (what === 'preview') recordTerms(true);
  else if (what === 'r1cols') { P.showR1 = !P.showR1; H.render(); document.querySelector('[data-do="r1cols"]')?.focus(); }
  else if (what === 'cols') { P.showAll = !P.showAll; H.render(); document.querySelector('[data-do="cols"]')?.focus(); }
  else if (what === 'theirs' || what === 'mine') resolveConflict(act.dataset.form, what === 'mine');
  else if (what === 'retry' && P.retry) send(P.retry.frozen);
  else if (what === 'close') closeApp();
  else if (what === 'send') supplyFlow(W, H, P.id);
  else if (what === 'start') startRound();
});
document.addEventListener('toggle', e => {
  const d = e.target;
  if (!(d instanceof HTMLDetailsElement) || !d.dataset.layer || !P?.ready) return;
  if (d.open) openLayers.add(d.dataset.layer); else openLayers.delete(d.dataset.layer);
  if (d.open && d.dataset.layer === 'monthly') { const v = reviewing(); drawCharts({ result: opt(v).result, application: opt(v).application }); }
}, true);


let opener = null, lastFig = null, briefOrigin = null;
const DRAWER_OWNER = 'review';
function showRecords(view, m) {
  const v = reviewing(), o = opt(v);
  const out = recordsView(view, { result: o.result, application: o.application }, m);
  if (!out) return;
  document.getElementById('dr-kicker').textContent = o.application.display_name;
  document.getElementById('dr-title').textContent = out.title;
  document.getElementById('dr-scope').textContent = `${out.scope} Synthetic records generated for this demonstration.${v.data_version === 'd1' ? ' Includes the card reports the business sent.' : ''}`;
  const b = document.getElementById('dr-body');
  b.innerHTML = out.body; b.scrollTop = 0;
}
function openRecords(view, btn) {
  const drawer = document.getElementById('drawer');
  opener = btn; filter.diffOnly = false;
  drawer.dataset.owner = DRAWER_OWNER;
  showRecords(view);
  if (!drawer.open) drawer.showModal();
  document.getElementById('dr-title').focus();
}
const drawerEl = document.getElementById('drawer');
drawerEl?.addEventListener('close', () => { if (drawerEl.dataset.owner === DRAWER_OWNER && opener && document.contains(opener)) opener.focus(); });
drawerEl?.addEventListener('click', e => { if (e.target === drawerEl) drawerEl.close(); });

function goTo(targetId, from) {
  const t = document.getElementById(targetId);
  if (!t) return;
  let p = t.closest('details.layer');
  while (p) { p.open = true; openLayers.add(p.dataset.layer); p = p.parentElement.closest('details.layer'); }
  if (from) { briefOrigin = from; t.querySelectorAll('.back-row[hidden]').forEach(b => { b.hidden = false; }); }
  t.scrollIntoView({ block: 'start' });
  focusOn(t);
  if (openLayers.has('monthly')) { const v = reviewing(); drawCharts({ result: opt(v).result, application: opt(v).application }); }
}
