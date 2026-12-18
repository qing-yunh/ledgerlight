
import { LAST_INTAKE_DATE } from '../lender/model.mjs';
import { CLOSE_REASONS, requestSplit } from '../lender/v3/model.mjs';
import { applicationStatus, roundOf } from '../lender/v3/status.mjs';
import { toDay } from '../engine/dates.mjs';
import { fmtDate } from './ui.mjs';

const LAST = fmtDate(LAST_INTAKE_DATE);

export const REASON_WORDS = Object.freeze({
  not_supplied: 'The business did not send the information',
  unsupported_only: 'None of the requested items can be sent in this demo',
  past_deadline: 'The last day for this application has passed',
  lender_stopped: "I'm not going on with this application",
  final_round_no_approval: 'Round 2 still does not support an approval',
});

const ORDER = ['unsupported_only', 'not_supplied', 'past_deadline', 'lender_stopped', 'final_round_no_approval'];

export const pastDeadline = state => toDay(state.clock) > toDay(LAST_INTAKE_DATE);

export function closeReasons(state, id) {
  const app = state.apps[id], status = applicationStatus(state, id);
  const allowed = CLOSE_REASONS[status];
  if (!allowed) return [];
  const late = pastDeadline(state), hasSupported = requestSplit(app).supported.length > 0;
  return ORDER.filter(r => allowed.includes(r) && (r !== 'past_deadline' || late) && (r !== 'unsupported_only' || !hasSupported));
}

export function flowOf(state, id) {
  const app = state.apps[id], status = applicationStatus(state, id), round = roundOf(app);
  const late = pastDeadline(state);
  const { supported, unsupported } = requestSplit(app);
  const reasons = closeReasons(state, id);
  const base = { status, round, late, supported, unsupported, closeReasons: reasons };
  switch (status) {
    case 'awaiting_information':
      if (!supported.length) {
        return { ...base, phase: 'nothing_can_arrive', who: 'You: close it — none of the requested items can be sent in this demo', main: ['close'],
          unavailable: [{ action: 'send', why: 'None of the items you asked for can be sent in this demo.' }] };
      }
      if (late) {
        return { ...base, phase: 'sending_closed', who: `You: close it — the last day was ${LAST}`, main: ['close'],
          unavailable: [{ action: 'send', why: `The business can no longer send information: the last day was ${LAST}.` }] };
      }
      return { ...base, phase: 'waiting_for_business', who: 'The business can send the supported items, or you can close it', main: ['send', 'close'], unavailable: [] };
    case 'information_received':
      if (late) {
        return { ...base, phase: 'round2_too_late', who: `You: close it — round 2 can no longer start (last day ${LAST})`, main: ['close'],
          unavailable: [{ action: 'start', why: `Round 2 can no longer start: the last day was ${LAST}.` }] };
      }
      return { ...base, phase: 'ready_for_round2', who: 'You: look at what arrived and start round 2, or close it', main: ['start', 'close'], unavailable: [] };
    case 'round2_deciding':
      if (late) {
        return { ...base, phase: 'round2_after_deadline', who: `You: decline or close (round 2) — approval ended on ${LAST}`, main: ['decline', 'close'],
          unavailable: [{ action: 'approve', why: `Approval was possible until ${LAST}.` }, { action: 'terms', why: `Terms could be recorded until ${LAST}.` },
            { action: 'request_information', why: 'Only round 1 can ask for information.' }] };
      }
      return { ...base, phase: 'round2_deciding', who: 'You: decide (round 2)', main: ['approve', 'decline', 'close'],
        unavailable: [{ action: 'request_information', why: 'Only round 1 can ask for information.' }] };
    default:
      return { ...base, phase: null, who: null, main: [], unavailable: [] };
  }
}
