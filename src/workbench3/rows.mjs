
import { LAST_INTAKE_DATE, MAX_APPLICATIONS } from '../lender/model.mjs';
import { currentDataVersion } from '../lender/v3/model.mjs';
import { QUEUE_GROUPS, applicationStatus, applicationsOf, decisionIn, hasContractRecord, openApplicationOf, workQueue } from '../lender/v3/status.mjs';
import { REASON_WORDS, flowOf } from './flow.mjs';
import { arrearsOn } from '../engine/loan.mjs';
import { esc, fmtDate, fmtShort, gbp, money, recWords } from './ui.mjs';

export const GROUP_TITLES = {
  needs_decision: ['Awaiting decision', 'None.'],
  information_received: ['Information received', 'None.'],
  round2_decision: ['Round 2 · awaiting decision', 'None.'],
  waiting_information: ['Awaiting information', 'None.'],
  waiting_business: ['Offer outstanding', 'None.'],
  ready_to_pay_out: ['Ready to pay out', 'None.'],
  repaying: ['Repaying', 'None.'],
  closed: ['Closed', 'None.'],
};
export const groupOfStatus = status => QUEUE_GROUPS.find(g => g.statuses.includes(status))?.id ?? 'closed';
export const MONO = name => name.replace(/ (Ltd|Co\.)/g, '').split(' ').slice(0, 2).map(w => w[0]).join('');

export const verOf = (app, version) => app.versions[version.data_version]?.[version.terms_version] ?? null;
export const versionWords = version => `version ${version.terms_version}${version.data_version === 'd1' ? ' on the round 2 records' : ''}`;
export const lastDecision = app => app.decisions.at(-1);

const dateOf = (events, applicationId, type) => events.find(e => e.application_id === applicationId && e.type === type)?.date ?? null;

export function nextInstalment(loan) {
  if (!loan?.schedule) return null;
  const paid = new Set(loan.payments.map(p => p.no));
  return loan.schedule.rows.find(r => !paid.has(r.no)) ?? null;
}

const ITEM_SHORT = { 'I-POS': 'card reports', 'I-CASHFLOW': 'cash flow receipt', 'I-SALES': 'sales receipt', 'I-REFUNDS': 'refunds receipt', 'I-BALANCE-LOW': 'balance receipt' };
const itemsShort = items => items.map(i => ITEM_SHORT[i] ?? i).join(', ');

export function rowOf(ctx, state, events, id) {
  const app = state.apps[id], c = ctx.cases.get(app.merchant_id), v0 = app.versions.d0[0];
  const status = applicationStatus(state, id);
  const d = lastDecision(app), round1 = decisionIn(app, 1);
  const offer = app.offer_id ? state.offers[app.offer_id] : null;
  const loan = offer?.loan_id ? state.loans[offer.loan_id] : null;
  const approved = d && d.decision === 'approve' ? verOf(app, d.version) : null;
  const dv = currentDataVersion(app), current0 = app.versions[dv][0];
  const engine = approved ? approved.recommendation : current0.recommendation;
  const recorded = app.versions[dv].length - 1;
  const engineNote = approved
    ? (autoApproved(app) ? 'For the request as made · auto-approved on arrival'
      : d.version.terms_version === 0 && d.version.data_version === 'd0' ? 'For the request as made, which you approved'
      : `For approved ${versionWords(d.version)} · for the request as made the engine recommended ${recWords(v0.recommendation)}`)
    : dv === 'd1' ? 'Request as made, on the round 2 records'
      : recorded > 0 ? `Request as made · ${recorded} other ${recorded === 1 ? 'version' : 'versions'} recorded` : 'Request as made';
  const f = flowOf(state, id);
  let task, sub, href = `#/app/${id}`;
  switch (status) {
    case 'deciding': task = 'Review and decide'; sub = recorded > 0 ? `Version${recorded > 1 ? 's' : ''} ${app.versions.d0.slice(1).map(v => v.terms_version).join(', ')} recorded` : ''; break;
    case 'awaiting_information':
      task = f.phase === 'waiting_for_business' ? 'Awaiting information' : 'Close the application';
      sub = `Requested ${fmtShort(round1.date)}${f.phase === 'waiting_for_business' ? '' : f.phase === 'nothing_can_arrive' ? ' · items not supported in this demo' : ` · closed ${fmtDate(LAST_INTAKE_DATE)}`}`;
      break;
    case 'information_received':
      task = f.phase === 'ready_for_round2' ? 'Review and start round 2' : 'Close the application';
      sub = `Received ${fmtShort(app.supplied.received_on)}: ${itemsShort(app.supplied.items)}`;
      break;
    case 'round2_deciding':
      task = f.phase === 'round2_deciding' ? 'Review and decide (round 2)' : 'Decline or close (round 2)';
      sub = dv === 'd1' ? 'Records incl. reports received' : 'Same records as round 1';
      break;
    case 'offer_waiting': task = 'Offer outstanding'; sub = `${money(offer.amount)} · valid until ${fmtDate(offer.valid_until)}`; break;
    case 'ready_to_pay_out': task = 'Check and pay out'; sub = `Accepted ${fmtShort(offer.accepted_on)}`; href = `#/payout/${id}`; break;
    case 'repaying': {
      const next = nextInstalment(loan);
      const a = arrearsOn(loan.schedule, loan.payments, state.clock);
      task = a.standing === 'overdue' ? `Repaying · overdue ${a.days_past_due} ${a.days_past_due === 1 ? 'day' : 'days'}` : 'Repaying';
      sub = a.standing === 'overdue' ? `${gbp(a.total)} overdue (${a.count} ${a.count === 1 ? 'instalment' : 'instalments'}) since ${fmtDate(a.overdue[0].due_on)}`
        : next ? `Next ${gbp(next.payment)} due ${next.due_on === state.clock ? 'today' : fmtDate(next.due_on)}` : 'All instalments paid';
      href = `#/loan/${id}`; break;
    }
    case 'declined': task = `Declined ${fmtShort(d.date)}${d.round === 2 ? ' (round 2)' : ''}`; sub = afterRow(state, events, id, app); break;
    case 'closed': task = `Closed ${fmtShort(dateOf(events, id, 'application_closed'))} · ${REASON_WORDS[app.closed.reason] ?? app.closed.reason}`; sub = afterRow(state, events, id, app); break;
    case 'offer_declined': task = `Offer declined ${fmtShort(offer.declined_on)}`; sub = afterRow(state, events, id, app); break;
    case 'offer_expired': task = `Offer expired ${fmtShort(offer.valid_until)}`; sub = afterRow(state, events, id, app); break;
    case 'settled': task = 'Repaid in full'; sub = canApplyText(state, app.merchant_id); href = `#/loan/${id}`; break;
    default: task = status; sub = '';
  }
  return { id, merchant_id: app.merchant_id, name: c.display_name, mono: MONO(c.display_name), purpose: app.purpose,
    request: `${money(v0.amount)} · ${v0.term} mo`, received: app.received_on, status, engine, engineNote, task, sub, href, phase: f.phase, links: applicationLinks(state, events, id),
    auto: app.auto?.outcome ?? null };
}

export const autoApproved = app => app.auto?.outcome === 'approved' && app.decisions[0]?.round === 1 && app.decisions[0]?.decision === 'approve';

export const pastIntakeNote = (from, to) => (from <= LAST_INTAKE_DATE && to > LAST_INTAKE_DATE
  ? `Moves past ${fmtDate(LAST_INTAKE_DATE)}: no new applications or approvals after that.`
  : '');
export const autoSettingNeeded = state => (state.auto_approval === null || state.auto_approval === undefined) && state.order.length === 0;

export const approvedBy = app => (autoApproved(app) ? 'auto' : app.decisions.some(d => d.decision === 'approve') ? 'you' : null);

const afterRow = (state, events, id, app) => (applicationLinks(state, events, id).next ? '' : canApplyText(state, app.merchant_id));
export function applicationLinks(state, events, id) {
  const all = applicationsOf(state, state.apps[id].merchant_id), i = all.indexOf(id);
  const prev = i > 0 ? all[i - 1] : null, next = i >= 0 && i < all.length - 1 ? all[i + 1] : null;
  return { prev: prev ? { id: prev, outcome: outcomeWords(state, events, prev) } : null, next };
}
function outcomeWords(state, events, id) {
  const app = state.apps[id], status = applicationStatus(state, id), offer = app.offer_id ? state.offers[app.offer_id] : null;
  switch (status) {
    case 'declined': return `declined on ${fmtDate(lastDecision(app).date)}`;
    case 'closed': return `closed on ${fmtDate(dateOf(events, id, 'application_closed'))}`;
    case 'offer_declined': return `: offer declined by the business on ${fmtDate(offer.declined_on)}`;
    case 'offer_expired': return `: offer expired, valid until ${fmtDate(offer.valid_until)}`;
    default: return `: ${GROUP_TITLES[groupOfStatus(status)][0].toLowerCase()}`;
  }
}
export function linksHtml(links) {
  const out = [];
  if (links.prev) out.push(`<span class="app-link" data-link="previous">Reapplication · <a href="#/app/${esc(links.prev.id)}" aria-label="Previous application, ${esc(links.prev.id)}">Previous application</a>${links.prev.outcome.startsWith(':') ? '' : ' '}${esc(links.prev.outcome)}</span>`);
  if (links.next) out.push(`<span class="app-link" data-link="next">Reapplied as <a href="#/app/${esc(links.next)}">${esc(links.next)}</a></span>`);
  return out.length ? `<div class="meta app-links">${out.join('')}</div>` : '';
}
export function afterText(state, app) {
  const all = applicationsOf(state, app.merchant_id), next = all[all.indexOf(app.id) + 1];
  return next ? `Reapplied as ${next}` : canApplyText(state, app.merchant_id);
}

export function canApplyText(state, merchantId) {
  if (hasContractRecord(state, merchantId)) return 'Has a contract here; cannot reapply in this scenario';
  if (openApplicationOf(state, merchantId)) return 'Application open';
  if (applicationsOf(state, merchantId).length >= MAX_APPLICATIONS) return `Limit of ${MAX_APPLICATIONS} applications reached`;
  if (state.clock > LAST_INTAKE_DATE) return `Applications closed on ${fmtDate(LAST_INTAKE_DATE)}`;
  return `Can reapply until ${fmtDate(LAST_INTAKE_DATE)}`;
}

export function queueOf(ctx, state, events) {
  const q = workQueue(state);
  return { total: q.all, open: q.open, counts: q.counts, groups: q.groups.map(g => ({ id: g.id, title: GROUP_TITLES[g.id][0], empty: GROUP_TITLES[g.id][1],
    rows: g.applications.map(id => rowOf(ctx, state, events, id)) })),
    autoApproved: state.order.filter(id => autoApproved(state.apps[id])).map(id => rowOf(ctx, state, events, id)),
    autoSwitch: state.auto_approval ?? null };
}

export function businesses(ctx, state) {
  return [...ctx.cases.values()].map(c => {
    const open = openApplicationOf(state, c.merchant_id), contract = hasContractRecord(state, c.merchant_id);
    const late = state.clock > LAST_INTAKE_DATE;
    const many = applicationsOf(state, c.merchant_id).length >= MAX_APPLICATIONS;
    const why = contract ? 'has a contract in this scenario' : open ? `has an application open (${open})` : many ? `has made ${MAX_APPLICATIONS} applications, the most allowed in one scenario` : late ? `applications closed on ${fmtDate(LAST_INTAKE_DATE)}` : null;
    return { id: c.merchant_id, name: c.display_name, mono: MONO(c.display_name), sector: c.sector, purposes: ctx.purposes.get(c.merchant_id),
      asked: { amount: c.requested_amount, term: c.requested_term, purpose: c.purpose }, can: why === null, why };
  });
}

export const GROUP_ORDER = QUEUE_GROUPS.map(g => g.id);
