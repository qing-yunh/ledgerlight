
import { toDay } from '../engine/dates.mjs';

export const STATUSES = Object.freeze(['deciding', 'awaiting_information', 'closed', 'declined', 'offer_waiting', 'offer_expired',
  'offer_declined', 'ready_to_pay_out', 'repaying', 'settled']);

export const OPEN = Object.freeze(new Set(['deciding', 'awaiting_information', 'offer_waiting', 'ready_to_pay_out', 'repaying']));

export const QUEUE_GROUPS = Object.freeze([
  Object.freeze({ id: 'needs_decision', statuses: Object.freeze(['deciding']) }),
  Object.freeze({ id: 'waiting_information', statuses: Object.freeze(['awaiting_information']) }),
  Object.freeze({ id: 'waiting_business', statuses: Object.freeze(['offer_waiting']) }),
  Object.freeze({ id: 'ready_to_pay_out', statuses: Object.freeze(['ready_to_pay_out']) }),
  Object.freeze({ id: 'repaying', statuses: Object.freeze(['repaying']) }),
  Object.freeze({ id: 'closed', statuses: Object.freeze(['declined', 'offer_declined', 'offer_expired', 'closed', 'settled']) }),
]);

const own = (table, key) => (typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined);

export function applicationStatus(state, applicationId) {
  const app = own(state.apps, applicationId);
  if (!app) throw new RangeError(`there is no application ${applicationId}`);
  if (app.closed) return 'closed';
  const d = app.decision;
  if (!d) return 'deciding';
  if (d.decision === 'request_information') return 'awaiting_information';
  if (d.decision === 'decline') return 'declined';
  const offer = own(state.offers, app.offer_id);
  if (offer.declined_on) return 'offer_declined';
  if (!offer.accepted_on) return toDay(state.clock) > toDay(offer.valid_until) ? 'offer_expired' : 'offer_waiting';
  const loan = own(state.loans, offer.loan_id);
  if (loan.settled) return 'settled';
  return loan.disbursed_on ? 'repaying' : 'ready_to_pay_out';
}

export const applicationsOf = (state, merchantId) => state.order.filter(id => state.apps[id].merchant_id === merchantId);

export function openApplicationOf(state, merchantId) {
  return applicationsOf(state, merchantId).find(id => OPEN.has(applicationStatus(state, id))) || null;
}

export function hasContractRecord(state, merchantId) {
  return applicationsOf(state, merchantId).some(id => {
    const offer = own(state.offers, state.apps[id].offer_id);
    return Boolean(offer && offer.accepted_on);
  });
}

export function workQueue(state) {
  const status = new Map(state.order.map(id => [id, applicationStatus(state, id)]));
  const groups = QUEUE_GROUPS.map(g => ({ id: g.id, applications: state.order.filter(id => g.statuses.includes(status.get(id))) }));
  return { groups, total: state.order.length, counts: Object.fromEntries(groups.map(g => [g.id, g.applications.length])) };
}
