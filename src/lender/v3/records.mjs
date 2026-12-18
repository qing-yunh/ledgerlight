
import { lenderIdentity, plainDataProblem } from '../records.mjs';

export { lenderIdentity, plainDataProblem };

export const SOURCES = Object.freeze({
  receive_application: 'external', assess_terms: 'lender', record_review: 'lender', record_decision: 'lender',
  supply_information: 'external', start_round: 'lender', close_application: 'lender',
  accept_offer: 'external', decline_offer: 'external', disburse: 'lender', receive_payment: 'external', advance_clock: 'demo',
  set_auto_approval: 'lender',
});

export const sourceOf = type => (typeof type === 'string' && Object.hasOwn(SOURCES, type) ? SOURCES[type] : undefined);
