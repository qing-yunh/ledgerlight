
import { LAST_INTAKE_DATE, MAX_APPLICATIONS } from '../lender/model.mjs';
import { QUEUE_GROUPS, applicationStatus, applicationsOf, hasContractRecord, openApplicationOf, workQueue } from '../lender/status.mjs';
import { fmtDate, fmtShort, gbp, money, recWords } from './ui.mjs';

export const GROUP_TITLES = {
  needs_decision: ['Needs your decision', 'Nothing is waiting for your decision.'],
  waiting_information: ['Waiting for information — can be closed', 'No application is waiting for information.'],
  waiting_business: ['Waiting for the business', 'No offer is waiting for a reply.'],
  ready_to_pay_out: ['Ready to pay out', 'No accepted offer is waiting for a payout.'],
  repaying: ['Repaying', 'No loan is being repaid in this scenario yet.'],
  closed: ['Closed', 'Nothing has ended yet.'],
};
export const MONO = name => name.replace(/ (Ltd|Co\.)/g, '').split(' ').slice(0, 2).map(w => w[0]).join('');

const dateOf = (events, applicationId, type) => events.find(e => e.application_id === applicationId && e.type === type)?.date ?? null;

export function nextInstalment(loan) {
  if (!loan?.schedule) return null;
  const paid = new Set(loan.payments.map(p => p.no));
  return loan.schedule.rows.find(r => !paid.has(r.no)) ?? null;
}

export function rowOf(ctx, state, events, id) {
  const app = state.apps[id], c = ctx.cases.get(app.merchant_id), v0 = app.versions[0];
  const status = applicationStatus(state, id);
  const d = app.decision;
  const decidedOn = dateOf(events, id, 'decision_recorded');
  const offer = app.offer_id ? state.offers[app.offer_id] : null;
  const loan = offer?.loan_id ? state.loans[offer.loan_id] : null;
  const approved = d && d.decision === 'approve' ? app.versions[d.terms_version] : null;
  const engine = approved ? approved.recommendation : v0.recommendation;
  const engineNote = approved
    ? (d.terms_version === 0 ? 'For the request as made, which you approved' : `For approved version ${d.terms_version} · for the request as made the engine suggested ${recWords(v0.recommendation)}`)
    : app.versions.length > 1 ? `Request as made · ${app.versions.length - 1} other ${app.versions.length - 1 === 1 ? 'version' : 'versions'} recorded` : 'Request as made';
  let task, sub, href = `#/app/${id}`;
  switch (status) {
    case 'deciding': task = 'Review and decide'; sub = app.versions.length > 1 ? `Version${app.versions.length > 2 ? 's' : ''} ${app.versions.slice(1).map(v => v.terms_version).join(', ')} recorded` : 'Compare options if you need to, then decide'; break;
    case 'awaiting_information': task = 'Close the application'; sub = `You requested information on ${fmtShort(decidedOn)}. This demo receives no documents`; break;
    case 'offer_waiting': task = 'Waiting for the business to reply'; sub = `Offer of ${money(offer.amount)} valid until ${fmtDate(offer.valid_until)}`; break;
    case 'ready_to_pay_out': task = 'Check and pay out'; sub = `The business accepted on ${fmtShort(offer.accepted_on)} (simulated)`; href = `#/payout/${id}`; break;
    case 'repaying': {
      const next = nextInstalment(loan);
      task = 'Repaying'; sub = next ? `Next: ${gbp(next.payment)} due ${fmtDate(next.due_on)} (simulated)` : 'Every instalment paid'; href = `#/loan/${id}`; break;
    }
    case 'declined': task = `Ended: declined by you on ${fmtShort(decidedOn)}`; sub = canApplyText(state, app.merchant_id); break;
    case 'closed': task = `Ended: closed on ${fmtShort(dateOf(events, id, 'application_closed'))}`; sub = canApplyText(state, app.merchant_id); break;
    case 'offer_declined': task = `Ended: the business declined the offer on ${fmtShort(offer.declined_on)}`; sub = canApplyText(state, app.merchant_id); break;
    case 'offer_expired': task = `Ended: the offer expired after ${fmtShort(offer.valid_until)}`; sub = canApplyText(state, app.merchant_id); break;
    case 'settled': task = 'Ended: repaid in full'; sub = 'This business has a contract here and can\'t apply again in this scenario'; href = `#/loan/${id}`; break;
    default: task = status; sub = '';
  }
  return { id, merchant_id: app.merchant_id, name: c.display_name, mono: MONO(c.display_name), purpose: app.purpose,
    request: `${money(v0.amount)} · ${v0.term} mo`, received: app.received_on, status, engine, engineNote, task, sub, href };
}

export function canApplyText(state, merchantId) {
  if (hasContractRecord(state, merchantId)) return 'It has a contract in this scenario, so it can\'t apply again here';
  if (openApplicationOf(state, merchantId)) return 'It has an application open';
  if (applicationsOf(state, merchantId).length >= MAX_APPLICATIONS) return `It has made ${MAX_APPLICATIONS} applications, the most allowed in one scenario`;
  if (state.clock > LAST_INTAKE_DATE) return `Applications closed on ${fmtDate(LAST_INTAKE_DATE)}`;
  return `Can apply again until ${fmtDate(LAST_INTAKE_DATE)}`;
}

export function queueOf(ctx, state, events) {
  const q = workQueue(state);
  return { total: q.total, counts: q.counts, groups: q.groups.map(g => ({ id: g.id, title: GROUP_TITLES[g.id][0], empty: GROUP_TITLES[g.id][1],
    rows: g.applications.map(id => rowOf(ctx, state, events, id)) })) };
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
