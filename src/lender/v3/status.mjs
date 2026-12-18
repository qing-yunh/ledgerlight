
import { toDay } from '../../engine/dates.mjs';

export const STATUSES = Object.freeze(['deciding', 'awaiting_information', 'information_received', 'round2_deciding', 'closed', 'declined',
  'offer_waiting', 'offer_expired', 'offer_declined', 'ready_to_pay_out', 'repaying', 'settled']);

export const OPEN = Object.freeze(new Set(['deciding', 'awaiting_information', 'information_received', 'round2_deciding', 'offer_waiting',
  'ready_to_pay_out', 'repaying']));

const group = (id, statuses) => Object.freeze({ id, statuses: Object.freeze(statuses), open: statuses.every(s => OPEN.has(s)) });
export const QUEUE_GROUPS = Object.freeze([
  group('needs_decision', ['deciding']),
  group('information_received', ['information_received']),
  group('round2_decision', ['round2_deciding']),
  group('waiting_information', ['awaiting_information']),
  group('waiting_business', ['offer_waiting']),
  group('ready_to_pay_out', ['ready_to_pay_out']),
  group('repaying', ['repaying']),
  group('closed', ['declined', 'offer_declined', 'offer_expired', 'closed', 'settled']),
]);

const own = (table, key) => (typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined);

export const roundOf = app => (app.round2 ? 2 : 1);
export const decisionIn = (app, round) => app.decisions.find(d => d.round === round);

export function applicationStatus(state, applicationId) {
  const app = own(state.apps, applicationId);
  if (!app) throw new RangeError(`there is no application ${applicationId}`);
  if (app.closed) return 'closed';
  const round = roundOf(app), d = decisionIn(app, round);
  if (!d) return round === 2 ? 'round2_deciding' : 'deciding';
  if (d.decision === 'request_information') return app.supplied ? 'information_received' : 'awaiting_information';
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
  const groups = QUEUE_GROUPS.map(g => ({ id: g.id, open: g.open, applications: state.order.filter(id => g.statuses.includes(status.get(id))) }));
  return {
    groups,
    counts: Object.fromEntries(groups.map(g => [g.id, g.applications.length])),
    all: groups.reduce((a, g) => a + g.applications.length, 0),
    open: groups.filter(g => g.open).reduce((a, g) => a + g.applications.length, 0),
  };
}
