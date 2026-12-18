
import { applicationStatus } from '../lender/v3/status.mjs';
import { loanOf, loanView, missDate, payoutView, endingOf, stageOf, standingWords, unmetAtClose } from './loan-logic.mjs';
import { interestText } from './review-logic.mjs';
import { GROUP_TITLES, MONO, applicationLinks, groupOfStatus, linksHtml, pastIntakeNote, versionWords } from './rows.mjs';
import { ICON, esc, fmtDate, focusOn, gbp, money, openPreview, plural, problem, result, stages } from './ui.mjs';

let W = null, H = null;
let Q = null;

const crumbs = status => `<div class="crumbs"><a class="back" href="#/queue">${ICON.back}Work queue</a><span class="meta">${esc(GROUP_TITLES[groupOfStatus(status)][0])}</span></div>`;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
let closing = null;
const wrap = html => `<main><div class="wrap js-loan-page">${H.takeFlash()}${H.noticeHtml()}${html}</div></main>`;

function unknownApp(id) {
  return wrap(problem('Application not found', { reason: `${esc(id)} is not in ${esc(W.label(false))}.`, next: 'Open it from the work queue.' },
  '<a class="btn btn-quiet btn-sm" href="#/queue">Work queue</a>', 'warn'));
}

function elsewhere(id, status, what) {
  const to = { ready_to_pay_out: [`#/payout/${id}`, 'Prepare payout'], repaying: [`#/loan/${id}`, 'View loan'], settled: [`#/loan/${id}`, 'View loan'] }[status]
    ?? [`#/app/${id}`, 'View application'];
  const now = { deciding: 'awaiting decision', awaiting_information: 'awaiting information', information_received: 'information received',
    round2_deciding: 'in round 2', offer_waiting: 'offer outstanding', ready_to_pay_out: 'ready to pay out', repaying: 'repaying', settled: 'repaid in full' }[status] ?? 'closed';
  return wrap(`<h1 style="margin-top:6px">${esc(id)}</h1>${problem(what, { reason: `Status: ${now}.`, next: 'Go to its current page.' }, `<a class="btn btn-quiet btn-sm" href="${to[0]}">${to[1]}</a>`, 'warn')}`);
}

function head(app, c, termsDl, line) {
  return `<div class="app-head"><div class="who-line"><span class="mono" aria-hidden="true">${esc(MONO(c.display_name))}</span><div><h1>${esc(c.display_name)}</h1><p>${esc(line)}</p></div></div>
    <dl class="terms">${termsDl}</dl></div>`;
}
const term = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;


const alive = q => q !== null && Q === q && W.current?.name === q.name && W.current?.workspace_id === q.workspaceId;

function newPayout(id) {
  return { id, key: `${W.current.name}|${W.current.workspace_id}|${id}`, name: W.current.name, workspaceId: W.current.workspace_id,
    seq: -1, data: null, loading: null, confirmed: false, frozen: null, locked: false, retry: null, msg: '' };
}

async function loadPayout(q, seq) {
  let data;
  try { data = await payoutView(W.ctx, W.state(), W.events(), q.id); } finally { q.loading = null; }
  if (!alive(q)) return;
  q.data = data; q.seq = seq;
  H.render();
}

export function payoutPage(w, id, h) {
  W = w; H = h;
  const s = W.state();
  if (!Object.hasOwn(s.apps, id)) { Q = null; return { html: unknownApp(id) }; }
  const status = applicationStatus(s, id);
  if (status !== 'ready_to_pay_out' && !Q?.locked) { Q = null; return { html: elsewhere(id, status, 'Nothing to pay out') }; }
  const key = `${W.current.name}|${W.current.workspace_id}|${id}`;
  if (!Q || Q.key !== key) Q = newPayout(id);
  const seq = W.current.loaded.meta.last_seq;
  if (Q.seq !== seq && !Q.loading && !Q.locked) Q.loading = loadPayout(Q, seq);
  if (!Q.data) return { html: `<main><div class="wrap"><p class="meta" role="status">Reading ${esc(id)}…</p></div></main>` };
  return { html: payoutHtml(Q), after: () => { const c = document.getElementById('acct'); if (c) c.checked = Q.confirmed; } };
}

export function leavePayout() { Q = null; }

function payoutHtml(q) {
  const d = q.data, { app, offer, loan, version, summary: sm } = d, s = W.state(), c = W.ctx.cases.get(app.merchant_id);
  const allOk = d.checks.every(x => x.ok) && !d.refusal;
  const can = allOk && q.confirmed && !q.locked;
  const label = q.locked ? 'Paying out…' : !allOk ? 'Can\'t be paid out' : q.confirmed ? `Check and pay out ${money(loan.terms.amount)}…` : 'Confirm the account first';
  const vw = d.versionWords, asked = d.asked;
  const sys = x => `<li class="sys">${x.ok ? ICON.ok : ICON.no}<span><b>${esc(x.title)}${x.ok ? '' : ' · not met'}</b>${esc(x.text)}</span><span class="who-k">Checked by the system</span></li>`;
  return wrap(`${crumbs('ready_to_pay_out')}
    ${head(app, c, term('Advance', money(loan.terms.amount)) + term('Term', `${loan.terms.term} months`) + term('Instalment', gbp(loan.terms.instalment)),
      `${app.id} · ${cap(vw)} · requested ${money(asked.amount)} over ${asked.term} months`)}
    <p class="meta dates-line" style="margin-top:8px">${d.approvedBy === 'auto' ? 'Auto-approved' : 'Approved'} ${fmtDate(d.approvedOn)} · offer accepted ${fmtDate(offer.accepted_on)} · today ${fmtDate(s.clock)}</p>
    ${stages(stageOf('ready_to_pay_out'))}
    <div class="band">
      <section class="panel col" aria-labelledby="h-before">
        <div class="col-h"><h2 id="h-before">${ICON.loan}Pre-payout checks</h2></div>
        <ul class="checks">
          ${d.checks.map(sys).join('')}
          <li class="you"><input type="checkbox" id="acct" aria-describedby="acct-d"${q.locked || !allOk ? ' disabled' : ''}><label for="acct"><b>Pay to the account on the assessed bank statement</b><span id="acct-d">${esc(d.account)}. <a href="#/app/${esc(app.id)}">Statement in evidence</a> · ownership not verified in this demo</span></label><span class="who-k">You confirm</span></li>
          <li class="sys">${ICON.ok}<span><b>No approval conditions</b>Nothing further to confirm.</span><span class="who-k">From the approval</span></li>
          <li class="out"><span aria-hidden="true">–</span><span><b>Identity and company checks</b>Out of scope for this demo.</span><span class="who-k">Not in this demo</span></li>
        </ul>
      </section>
      <div class="side"><section class="panel col" id="pay" tabindex="-1" aria-labelledby="h-pay">
        <div class="col-h"><h2 id="h-pay">${ICON.loan}Pay out</h2><span class="sim">Simulated</span></div>
        ${sm ? `<dl class="offer-terms"><dt>Payout date</dt><dd>${fmtDate(s.clock)}</dd><dt>First repayment</dt><dd>${fmtDate(sm.first.due_on)}</dd><dt>Last repayment</dt><dd>${fmtDate(sm.last.due_on)}</dd><dt>Repayments</dt><dd>${sm.repayments}</dd><dt>Total repayable</dt><dd>${gbp(sm.total)}</dd><dt>Interest</dt><dd>${gbp(sm.interest)}</dd></dl>
        <p class="meta" style="margin-top:8px">${esc(interestText(loan.terms))}${sm.lastNote ? ` ${esc(sm.lastNote)}` : ''}</p>` : ''}
        <div id="pay-msg">${d.refusal && !q.locked ? problem('Can\'t be paid out', { reason: esc(H.humanise(d.refusal)).replace(/^./, ch => ch.toUpperCase()), next: 'Check the application.' }, '', 'warn') : q.msg}</div>
        <div class="form-foot" style="margin-top:16px;display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-primary js-pay"${can ? '' : ' disabled'}>${esc(label)}</button><a class="btn btn-quiet" href="#/queue">Not now</a></div>
        <p class="meta" style="margin-top:8px">Simulated payout: no funds are transferred.</p>
      </section>
      <section class="panel col" id="cmp-v" aria-labelledby="h-cv">
        <div class="col-h"><h2 id="h-cv">${ICON.engine}Contract check</h2></div>
        <dl class="offer-terms"><dt>${esc(cap(vw))} amount</dt><dd>${money(version.amount)}</dd><dt>Contract amount</dt><dd>${money(loan.terms.amount)}</dd><dt>${esc(cap(vw))} term</dt><dd>${version.term} months</dd><dt>Contract term</dt><dd>${loan.terms.term} months</dd><dt>${esc(cap(vw))} repayment</dt><dd>${gbp(Number(version.flat.F7))}</dd><dt>Contract repayment</dt><dd>${gbp(loan.terms.instalment)}</dd></dl>
        <p class="meta" style="margin-top:8px">Contract (accepted offer) must match the approved version.</p>
      </section></div>
    </div>`);
}

async function payout() {
  const q = Q;
  if (!q?.data || !q.confirmed || q.locked) return;
  const now = await payoutView(W.ctx, W.state(), W.events(), q.id);
  if (!alive(q)) return;
  if (now.refusal || !now.checks.every(x => x.ok)) { q.data = now; H.render(); return; }
  const frozen = Object.freeze({ workspace_id: q.workspaceId, name: q.name, application_id: q.id, loan_id: now.loan.loan_id, seq: W.current.loaded.meta.last_seq,
    clock: W.state().clock, payload: Object.freeze({ loan_id: now.loan.loan_id, account_confirmed: true }) });
  q.frozen = frozen;
  const c = W.ctx.cases.get(now.app.merchant_id), sm = now.summary;
  const ok = await openPreview(document.getElementById('pre-dlg'), {
    title: `Pay out ${money(now.loan.terms.amount)}?`,
    rows: [['Business', `${c.display_name} · ${now.app.id}`], ['Amount', `${money(now.loan.terms.amount)} over ${now.loan.terms.term} months`],
      ['Payout date', fmtDate(frozen.clock)], ['First repayment', `${gbp(sm.first.payment)} on ${fmtDate(sm.first.due_on)}`],
      ['Total repayable', `${gbp(sm.total)} · interest ${gbp(sm.interest)}`], ['Interest', interestText(now.loan.terms)],
      ['Account', 'Assessed bank statement account; ownership not verified.']],
    records: 'Account confirmation, payout and repayment schedule.',
    note: 'Simulated payout. No funds will be transferred. This action cannot be undone.',
    go: 'Pay out',
  });
  if (!alive(q)) return;
  const unchanged = q.frozen === frozen && q.confirmed && W.current.loaded.meta.last_seq === frozen.seq && W.state().clock === frozen.clock;
  if (!ok || !unchanged) {
    q.frozen = null;
    if (ok) { q.msg = problem('Not paid out', { reason: 'The preview is out of date.', next: 'Check and pay out again.' }, '', 'warn'); H.render(); }
    return;
  }
  await sendPayout(q, frozen);
}

async function sendPayout(q, frozen) {
  q.locked = true; q.msg = ''; H.render();
  let r;
  const prepared = q.retry?.frozen === frozen ? q.retry.command : null;
  if (prepared) r = await W.send(prepared);
  else {
    const made = await W.prepare('disburse', { ...frozen.payload });
    if (made.ok && !alive(q)) r = { status: 'refused', code: 'left', message: 'the page was left before the payout was sent' };
    else if (made.ok && made.command.expected_seq !== frozen.seq) r = { status: 'refused', code: 'stale', message: 'the scenario changed after the preview' };
    else {
      r = made.ok ? await W.send(made.command) : made;
      if (made.ok) q.retry = { frozen, command: made.command };
    }
  }
  q.locked = false;
  if (!alive(q)) return;
  q.frozen = null;
  if (r.status === 'saved' || r.status === 'already_saved') {
    q.retry = null;
    const e = r.events.find(x => x.type === 'loan_disbursed').body, first = e.schedule[0];
    H.setFlash(result(r.status === 'already_saved' ? 'Payout already recorded' : 'Payout recorded',
      `${money(e.principal)} on ${fmtDate(e.disbursed_on)}; no funds transferred. First instalment ${gbp(first.payment)} due ${fmtDate(first.due_on)}.${pastIntakeNote(e.disbursed_on, first.due_on) ? ` <span class="past-intake" data-past-intake>${pastIntakeNote(e.disbursed_on, first.due_on)}</span>` : ''}`,
    `<button type="button" class="btn btn-quiet btn-sm" data-sim="move-pay" data-loan="${esc(e.loan_id)}">Move to ${fmtDate(first.due_on)} and receive</button><a class="btn btn-quiet btn-sm" href="#/queue">Work queue</a>`));
    H.go(`#/loan/${encodeURIComponent(q.id)}`);
    return;
  }
  if (r.status !== 'not_saved') q.retry = null;
  const why = r.code === 'stale' ? 'the scenario changed after the preview' : r.status === 'not_saved' ? 'the browser could not save it' : H.humanise(r.message ?? '');
  q.msg = problem('Not paid out', { reason: `${esc(why).replace(/^./, ch => ch.toUpperCase())}.`,
    next: r.status === 'not_saved' ? 'Try again; it will not be paid twice.' : 'Review the page, then pay out again.' },
  r.status === 'not_saved' ? '<button type="button" class="btn btn-quiet btn-sm" data-do="pay-retry">Try again</button>' : '');
  H.render();
  focusOn(document.querySelector('#pay-msg .msg'));
}


function statusOf(r) {
  const p = r.payment_record;
  if (r.state === 'paid') return `<span class="status">Paid ${fmtDate(p?.paid_on ?? r.due_on)}${p?.days_late ? ` · ${plural(p.days_late, 'day', 'days')} late` : ''}</span>`;
  if (r.state === 'overdue') return `<span class="status late">${plural(r.days_past_due, 'day', 'days')} overdue</span>`;
  return { due: '<span class="status today">Due today</span>', next: '<span class="status up">Next</span>', later: '<span class="status up">Scheduled</span>' }[r.state];
}

function standingHtml(L) {
  const a = L.arrears;
  const tone = { overdue: 'bad', due_today: 'warn', current: 'ok', settled: 'ok' }[a.standing];
  const why = a.standing === 'overdue' ? `Since ${fmtDate(a.overdue[0].due_on)} (instalment ${a.overdue[0].no}). No grace period.`
    : a.standing === 'due_today' ? `Instalment ${a.due_today.no}, ${gbp(a.due_today.payment)}. Overdue from tomorrow if unpaid.` : 'Nothing due or overdue.';
  return `<p class="standing ${tone}" data-standing="${a.standing}"><b>${esc(standingWords(a))}</b><span>${esc(why)}</span></p>`;
}

function positionHtml(L) {
  const { pos, arrears: a, loan } = L;
  const overdue = a.standing === 'overdue'
    ? `<h3 class="sub-h">Arrears</h3><dl class="offer-terms" data-arrears><dt>Days past due</dt><dd>${a.days_past_due}</dd><dt>Instalments</dt><dd>${a.count} (${a.overdue.map(r => r.no).join(', ')})</dd><dt>Amount overdue</dt><dd>${gbp(a.total)}</dd><dt>Principal</dt><dd>${gbp(a.principal)}</dd><dt>Interest</dt><dd>${gbp(a.interest)}</dd></dl>`
    : '<h3 class="sub-h">Arrears</h3><p class="meta" data-arrears>None.</p>';
  return `${overdue}
    <h3 class="sub-h">Loan</h3><dl class="offer-terms"><dt>Advanced</dt><dd>${money(pos.paid_out)}</dd><dt>Instalments paid</dt><dd>${pos.instalments_paid} of ${loan.schedule.rows.length}${L.lateCount ? ` (${L.lateCount} late)` : ''}</dd><dt>Principal received</dt><dd>${gbp(pos.principal_received)}</dd><dt>Interest received</dt><dd>${gbp(pos.interest_received)}</dd><dt>Principal outstanding</dt><dd>${gbp(pos.remaining_principal)}${a.principal ? ` <span class="meta">incl. ${gbp(a.principal)} overdue principal</span>` : ''}</dd><dt>Total repayable</dt><dd>${gbp(L.summary.total)} <span class="meta">interest ${gbp(L.summary.interest)}</span></dd></dl>`;
}

function simCard(L, today) {
  const { loan, arrears: a, pos } = L, lid = esc(loan.loan_id);
  const miss = missDate(W.state(), loan.loan_id);
  const btn = (sim, text, primary = false) => `<button type="button" class="btn ${primary ? 'btn-primary' : 'btn-quiet'} btn-sm" data-sim="${sim}" data-loan="${lid}">${text}</button>`;
  let lead, acts;
  if (a.standing === 'overdue') {
    const first = a.overdue[0];
    lead = `<p><b>Instalment ${first.no} · ${gbp(first.payment)} · due ${fmtDate(first.due_on)}</b></p><p class="meta">Arrears are cleared oldest first, in full.</p>`;
    acts = btn('pay', `Record overdue payment · ${gbp(first.payment)}`, true);
  } else if (a.standing === 'due_today') {
    lead = `<p><b>Instalment ${a.due_today.no} · ${gbp(a.due_today.payment)} · due today</b></p>`;
    acts = btn('pay', `Record payment · ${gbp(a.due_today.payment)}`, true);
  } else {
    lead = `<p><b>Instalment ${pos.next.no} · ${gbp(pos.next.payment)} · due ${fmtDate(pos.next.due_on)}</b></p>`;
    acts = btn('move-pay', `Move to ${fmtDate(pos.next.due_on)} and record payment`, true);
  }
  if (miss) acts += btn('miss', `Miss instalment ${miss.row.no}`);
  acts += '<button type="button" class="btn btn-quiet btn-sm" data-do="open-clock">Move date…</button>';
  return `<section class="panel col" id="next-due" tabindex="-1" aria-labelledby="h-next">
      <div class="col-h"><h2 id="h-next">${ICON.wait}Repayment actions</h2><span class="sim">Simulated</span></div>
      ${lead}
      <div class="acts" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">${acts}</div>
      <p class="meta" style="margin-top:6px">Full instalments only.</p>
      ${a.standing === 'current' && pastIntakeNote(today, pos.next.due_on) ? `<p class="past-intake" data-past-intake>${pastIntakeNote(today, pos.next.due_on)}</p>` : ''}
    </section>`;
}

export function loanPage(w, id, h) {
  W = w; H = h;
  const s = W.state();
  if (!Object.hasOwn(s.apps, id)) return unknownApp(id);
  const status = applicationStatus(s, id);
  if (status !== 'repaying' && status !== 'settled') return elsewhere(id, status, 'No loan has been paid out');
  const L = loanView(s, W.events(), id), { app, loan, pos, arrears: a } = L, c = W.ctx.cases.get(app.merchant_id);
  const settled = status === 'settled';
  const card = settled ? '' : simCard(L, s.clock);
  const row = r => `<tr${r.state === 'due' ? ' class="hl"' : r.state === 'overdue' ? ' class="od"' : ''}><td class="num">${r.no}</td><td>${fmtDate(r.due_on)}</td><td class="n num">${gbp(r.interest)}</td><td class="n num">${gbp(r.principal)}</td><td class="n num">${gbp(r.payment)}</td><td class="n num hide-sm">${gbp(r.closing)}</td><td>${statusOf(r)}</td></tr>`;
  return wrap(`${crumbs(status)}
    ${head(app, c, term('Advance', money(loan.schedule.amount)) + term('Term', `${loan.terms.term} months`) + term('Instalment', gbp(loan.terms.instalment)),
      `${app.id} · ${cap(versionWords(loan.version))}`)}
    <p class="meta dates-line" style="margin-top:8px">Drawn ${fmtDate(loan.disbursed_on)} · today ${fmtDate(s.clock)}${settled ? ` · repaid ${fmtDate(L.settledOn)}` : ''}</p>
    ${stages(stageOf(status))}
    ${settled ? `<section class="panel ending" aria-labelledby="h-end"><h2 id="h-end">Repaid in full</h2><p class="meta">${L.lateCount ? `All instalments received; ${plural(L.lateCount, 'paid', 'paid')} late, no fees.` : 'All instalments received on their due dates.'}</p>
        <p style="margin-top:8px">Synthetic data has no real repayment outcomes; this says nothing about real credit quality.</p>
        <div class="acts" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><a class="btn btn-quiet btn-sm" href="#/end/${esc(app.id)}">Outcome</a></div></section>`
    : standingHtml(L)}
    <div class="band band-act">
      <section class="panel col" aria-labelledby="h-pos">
        <div class="col-h"><h2 id="h-pos">${ICON.loan}Position</h2></div>
        ${positionHtml(L)}
        <p class="meta" style="margin-top:8px">${esc(interestText(loan.terms))}${L.summary.lastNote ? ` ${esc(L.summary.lastNote)}` : ''}</p>
      </section>
      <div class="side">${card}</div>
    </div>
    <section aria-labelledby="h-sched" style="margin-top:22px"><h2 id="h-sched">Repayment schedule</h2>
      <p class="meta" style="margin:2px 0 10px" data-no-fees>Fixed monthly instalments · No late fees or default interest</p>
      <div class="panel sched-wrap"><table class="rows"><thead><tr><th scope="col">No.</th><th scope="col">Due</th><th scope="col" class="n">Interest</th><th scope="col" class="n">Principal</th><th scope="col" class="n">Payment</th><th scope="col" class="n hide-sm">Balance</th><th scope="col">Status</th></tr></thead>
        <tbody>${L.rows.map(row).join('')}</tbody></table></div>
    </section>
    <p class="jump"><a href="#/queue">${ICON.back}Work queue</a><a href="#/end/${esc(app.id)}">${settled ? 'Outcome' : 'Loan summary'}${ICON.chev}</a></p>`);
}


function closingConditions(id) {
  const key = `${W.current.name}|${W.current.workspace_id}|${id}|${W.current.loaded.meta.last_seq}`;
  if (closing?.key === key) return closing.value;
  closing = { key, value: null };
  const mine = closing;
  unmetAtClose(W.ctx, W.state(), id).then(v => { if (closing === mine) { mine.value = v; H.render(); } });
  return null;
}

function closedLines(e, id) {
  const s = e.summary;
  let why = '';
  if (e.reasonCode === 'final_round_no_approval') {
    const c = closingConditions(id);
    why = c === null ? '<p class="meta" role="status">Working out the approval conditions…</p>'
      : c.allMet ? '<p>All approval conditions met; not approved in round 2 by the analyst.</p>'
        : `<p>Approval conditions not met on the round 2 records:</p><ul>${c.options.map(o => `<li><b>${esc(o.words.replace(/^./, ch => ch.toUpperCase()))}:</b> ${esc(o.unmet.join('; '))}</li>`).join('')}</ul>`;
  }
  return `<ul class="end-summary">${s.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>
    <dl class="outcome" style="margin-top:10px"><dt>Reason</dt><dd>${esc(s.reason)}</dd>${s.note ? '<dt>Note</dt><dd class="user-text" data-end-note="1"></dd>' : ''}</dl>${why}`;
}

export function endPage(w, id, h) {
  W = w; H = h;
  const s = W.state();
  if (!Object.hasOwn(s.apps, id)) return { html: unknownApp(id) };
  const e = endingOf(W.ctx, s, W.events(), id), status = applicationStatus(s, id);
  if (!e) return { html: elsewhere(id, status, 'Not ended yet') };
  const acts = e.kind === 'repaying' ? `<a class="btn btn-primary btn-sm" href="#/loan/${esc(id)}">View loan</a>` : e.kind === 'settled' ? `<a class="btn btn-quiet btn-sm" href="#/loan/${esc(id)}">View loan</a>`
    : `<a class="btn btn-quiet btn-sm" href="#/app/${esc(id)}">View application</a>`;
  const html = wrap(`${crumbs(status)}
    <h1 style="margin-top:6px">${esc(e.title)}</h1>
    <p class="meta" style="margin-top:4px;font-size:var(--s0)">${esc(e.who)}</p>${linksHtml(applicationLinks(W.state(), W.events(), id))}
    ${e.round2 ? `<p class="meta" style="margin-top:4px">${esc(e.round2)}</p>` : ''}
    ${e.final ? '' : '<p class="meta" style="margin-top:4px">Loan still repaying.</p>'}
    <section class="panel ending" style="margin-top:16px" aria-labelledby="h-ending"><h2 id="h-ending" class="sr-only">${esc(e.final ? 'How it ended' : 'The result so far')}</h2>
      ${e.summary ? closedLines(e, id) : e.received ? `<p>${esc(e.received)}</p>` : ''}
      <dl class="outcome"><dt>Recorded</dt><dd>${esc(e.saved)}</dd>${e.notice ? `<dt>${e.kind === 'closed' ? 'Round 1 notice' : 'Notice'} · draft, not sent</dt><dd><q class="user-text" data-end-notice="1"></q></dd>` : ''}<dt>Not done</dt><dd>${esc(e.not)}</dd><dt>Next</dt><dd>${esc(e.next)}</dd></dl>
      <div class="acts" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">${acts}<a class="btn btn-quiet btn-sm" href="#/queue">Work queue</a></div>
    </section>
`);
  return { html, after: () => {
    const q = document.querySelector('[data-end-notice]'); if (q) q.textContent = e.notice;
    const n = document.querySelector('[data-end-note]'); if (n) n.textContent = e.summary?.note ?? '';
  } };
}


document.addEventListener('change', e => {
  if (!Q || e.target.id !== 'acct' || !e.target.closest('.js-loan-page')) return;
  Q.confirmed = e.target.checked; Q.msg = ''; H.render();
});
document.addEventListener('click', e => {
  const page = e.target.closest?.('.js-loan-page');
  if (!page) return;
  const sim = e.target.closest('[data-sim]');
  if (sim) { H.simEvent({ sim: sim.dataset.sim, loan: sim.dataset.loan, from: 'card' }); return; }
  if (e.target.closest('[data-do="open-clock"]')) { H.openClock(); return; }
  if (e.target.closest('.js-pay')) { payout(); return; }
  if (e.target.closest('[data-do="pay-retry"]') && Q?.retry) sendPayout(Q, Q.retry.frozen);
});
