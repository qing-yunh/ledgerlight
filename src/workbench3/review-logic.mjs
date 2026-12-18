
import { assessVersion, informationItems, opinionProblems, reviewBases, versionConditions } from '../engine/versions.mjs';
import { explain } from '../engine/explain.mjs';
import { factsOf, limitNumber, limitPercent, STRESS_FALL } from '../lender-storage/citations.mjs';
import { POLICY } from '../engine/assess.mjs';
import { MEASURES } from '../engine/explain.mjs';
import { Frac } from '../engine/fraction.mjs';
import { plan, Refusal } from '../lender/v3/model.mjs';
import { mergeRecords } from '../lender/v3/data-versions.mjs';
import { supplyFor } from '../lender/v3/supplements.mjs';
import { applicationStatus, roundOf } from '../lender/v3/status.mjs';
import { verOf } from './rows.mjs';
import { fmtDate, gbp, money } from './ui.mjs';

export { STRESS_FALL };

export function recordOn(ctx, app, dataVersion) {
  const c = ctx.cases.get(app.merchant_id);
  if (dataVersion !== 'd1') return c;
  const packages = (app.supplied?.items ?? []).map(item => supplyFor(ctx.supplements, app.merchant_id, item)).filter(s => s?.kind === 'package');
  return mergeRecords(c, packages);
}

export function optionOf(ctx, app, version) {
  const snap = verOf(app, version);
  const c = recordOn(ctx, app, version.data_version);
  const application = { ...c, requested_amount: snap.amount, requested_term: snap.term };
  return { version, v: version.terms_version, dv: version.data_version, snap, result: assessVersion(c, snap.amount, snap.term), application };
}

export async function recordedOptions(ctx, app) {
  const out = {};
  for (const dv of Object.keys(app.versions)) {
    for (const snap of app.versions[dv]) {
      const option = optionOf(ctx, app, { data_version: dv, terms_version: snap.terms_version });
      out[`${dv}:${snap.terms_version}`] = { ...option, conds: await conditionsFor(option, app, null), bases: await reviewBases(option.result) };
    }
  }
  return out;
}

export function previewOf(ctx, app, dataVersion, amount, term) {
  const c = recordOn(ctx, app, dataVersion);
  return { version: null, v: 'preview', dv: dataVersion, snap: null, amount, term, result: assessVersion(c, amount, term), application: { ...c, requested_amount: amount, requested_term: term } };
}

const reviewsOf = app => app.reviews.map(r => ({ check: r.check, outcome: r.outcome, basis_sha256: r.basis_sha256 }));

export async function conditionsFor(option, app, opinion) {
  return versionConditions(option.result, { reviews: reviewsOf(app), opinion });
}

export function withOpinion(conditions, opinion) {
  const problems = opinionProblems(opinion);
  return conditions.map(c => (c.id === 'A7' ? { id: 'A7', status: problems.length === 0 ? 'met' : 'unmet', detail: { opinion: problems } } : c));
}

export const engineMet = conditions => conditions.filter(c => c.id !== 'A7').every(c => c.status === 'met');

const CHECK = { Q1: 'card sales reports', Q2: 'bank statements', Q3: 'settlements', Q4: 'month-end balances', Q5: 'declared debts', Q6: 'legal form' };
const REQ = { H1: 'time trading', H2: 'amount limit', H3: 'repayments covered' };
const COND = {
  A1: 'Eligible business', A2: 'Enough data', A3: 'All 3 hard rules passed', A4: 'Score and tier known', A5: 'Tier A or B',
  A6: 'Flagged data reviewed and explained', A7: 'Your credit note for this option',
};
const condNote = c => {
  const d = c.detail;
  switch (c.id) {
    case 'A1': return c.status === 'met' ? '' : 'Not a UK limited company';
    case 'A2': return d.insufficient.length ? `Not enough: ${d.insufficient.map(id => CHECK[id]).join(', ')}` : '';
    case 'A3': return [d.not_met.length && `Not met: ${d.not_met.map(id => REQ[id]).join(', ')}`, d.unknown.length && `Unknown: ${d.unknown.map(id => REQ[id]).join(', ')}`].filter(Boolean).join('; ');
    case 'A4': return d.unknown.length ? `${d.unknown.length} scored ${d.unknown.length === 1 ? 'measure is' : 'measures are'} unknown` : '';
    case 'A5': return d.tier ? `Tier ${d.tier}` : 'Tier unknown';
    case 'A6': return d.needs_review.length === 0 ? 'Nothing needs review' : d.not_explained.length ? `Still to record as explained: ${d.not_explained.map(id => CHECK[id]).join(', ')}` : 'Recorded as explained';
    case 'A7': return c.status === 'met' ? 'All three parts written' : 'Write main risks, mitigants and a recommendation of at least 20 characters';
    default: return '';
  }
};
export const conditionLines = conditions => conditions.map(c => ({ id: c.id, status: c.status, text: COND[c.id], note: condNote(c) }));

const FEATURE = { F1: 'average monthly net card sales', F2: 'steadiness of sales', F3: 'recent trend', F4: 'refund rate', F5: 'operating cash flow', F6: 'existing repayments',
  F8: 'repayment cover', F9: 'balance buffer', F10: `cover if sales fall ${STRESS_FALL}` };
const MEASURE = { S1: 'Repayment cover', S2: 'Steadiness of sales', S3: 'Refund rate', S4: 'Balance buffer', S5: `Cover if sales fall ${STRESS_FALL}` };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
export function factLabel(fact) {
  switch (fact.kind) {
    case 'check': return cap(CHECK[fact.ref] ?? fact.ref);
    case 'requirement': return cap(REQ[fact.ref] ?? fact.ref);
    case 'measure': return MEASURE[fact.ref] ?? fact.ref;
    case 'score': return 'Policy score';
    case 'unknown': return `${cap(FEATURE[fact.ref] ?? fact.ref)}: unknown`;
    default: return fact.ref;
  }
}

export function factChoices(option) {
  return factsOf(explain(option.result, option.application)).map(({ section, fact }) => ({ section, kind: fact.kind, ref: fact.ref, label: factLabel(fact) }));
}

export const itemsFor = option => informationItems(option.result, option.application);

const ITEM = {
  'I-POS': v => `card terminal daily reports for ${(v.missing || []).map(g => (g.month ? monthName(g.month) : g.from === g.to ? fmtDate(g.from) : `${fmtDate(g.from)} to ${fmtDate(g.to)}`)).join(', ')}`,
  'I-STATEMENTS': v => `bank statements for ${(v.missing || []).map(g => `${fmtDate(g.from)} to ${fmtDate(g.to)}`).join(' and ')}`,
  'I-OPENING': v => `the account's balance at the end of ${fmtDate(v.balance_on)}`,
  'I-SETTLEMENT': v => `an explanation of the differences on settlements ${(v.settlements || []).join(', ')}, ${gbp(v.difference_total)} in total`,
  'I-BALANCES': v => `an explanation of the month-end balances for ${(v.months || []).map(monthName).join(', ')}`,
  'I-DEBTS': v => `details of your existing debts: you declared ${gbp(v.declared)} a month; the bank shows ${typeof v.observed === 'string' ? gbpFraction(v.observed) : gbp(v.observed)} a month`,
  'I-CASHFLOW': () => 'recent management accounts or a cash flow forecast',
  'I-SALES': () => 'an explanation of how your sales vary over the year',
  'I-REFUNDS': () => 'an explanation of your refund rate',
  'I-BALANCE-LOW': () => 'an explanation of the periods when your balance was low',
};
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = key => `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
const gbpFraction = text => { const [n, d] = text.split('/').map(Number); return gbp(Math.round(n / (d || 1))); };
export const itemText = item => (ITEM[item.id] ? ITEM[item.id](item.values || {}) : item.id);
export function requestedItemText(ctx, app, id) {
  const asked = app.decisions.find(d => d.round === 1);
  const item = asked ? itemsFor(optionOf(ctx, app, asked.version)).find(x => x.id === id) : null;
  return itemText(item ?? { id, values: {} }).replace(/^./, ch => ch.toUpperCase());
}

const REASON = {
  trading_history: 'the business has not been trading for long enough',
  amount_over_limit: 'the amount is more than your trading supports',
  repayments_not_covered: 'your cash flow does not cover the existing and new repayments',
  policy_score: 'after our overall assessment, the application does not meet our lending policy',
};
export const supportWords = supported => (supported === 'late' ? 'Cannot be sent: the deadline has passed' : supported ? 'The business can send this in the demo' : 'This demo does not support sending this item');
export function noticeText(notice) {
  const v = notice.values;
  switch (notice.template) {
    case 'N-APPROVE': return `We can offer the ${money(v.amount)} over ${v.term} months you asked for. The fixed monthly repayment is ${gbp(v.instalment)}. This offer is valid until ${fmtDate(v.valid_until)}.`;
    case 'N-APPROVE-CHANGED': return `We can offer ${money(v.amount)} over ${v.term} months instead of the ${money(v.requested_amount)} over ${v.requested_term} months you asked for. The fixed monthly repayment is ${gbp(v.instalment)}. This offer is valid until ${fmtDate(v.valid_until)}.`;
    case 'N-DECLINE-REASON': return `We are not able to offer you a loan: ${REASON[v.reason] || 'the application does not meet our lending policy'}.`;
    case 'N-DECLINE-REVIEW': return 'After review, we are not able to offer you a loan.';
    case 'N-INFO': return `Before we can go further, please send: ${v.items.map(i => `${itemText(i)} (${supportWords(i.supported).toLowerCase()})`).join('; ')}.${v.note ? ` ${v.note}` : ''}`;
    default: return notice.template;
  }
}


export function freezeDecision({ workspaceId, app, round, target, decision, fields, forVersion, draftId, infoItems = [], infoNote = '' }) {
  return Object.freeze(structuredClone({
    workspace_id: workspaceId, application_id: app.id, round, target, decision, snapshot_sha256: target ? verOf(app, target)?.sha256 ?? null : null,
    opinion: { risks: fields.risks, mitigants: fields.mitigants, recommendation: fields.recommendation },
    for_version: forVersion, draft_id: draftId, info_items: decision === 'request_information' ? infoItems : [], info_note: decision === 'request_information' ? infoNote : '',
  }));
}

const sameVersion = (a, b) => a !== null && b !== null && a.data_version === b.data_version && a.terms_version === b.terms_version;

export function decisionProblems(state, frozen, storedDraftId) {
  const out = [];
  const app = state.apps[frozen.application_id];
  if (!app) return ['this application is not in the scenario'];
  const status = applicationStatus(state, app.id), round = roundOf(app);
  if (!['deciding', 'round2_deciding'].includes(status) || round !== frozen.round) out.push(`this application already has a round ${frozen.round} decision or is closed`);
  const snap = frozen.target ? verOf(app, frozen.target) : null;
  if (!snap) out.push('the option chosen is not a recorded option; record it first');
  else if (snap.sha256 !== frozen.snapshot_sha256) out.push('the option chosen has changed since it was shown');
  const fv = frozen.for_version;
  if (fv === null || fv.round !== frozen.round || !sameVersion(fv, frozen.target)) out.push(fv === null ? 'your credit note is not yet written for an option' : 'your credit note is written for another option or round; confirm it applies to this one');
  if (storedDraftId !== frozen.draft_id) out.push('your credit note was changed in another tab');
  if (opinionProblems(frozen.opinion).length) out.push('your credit note is not complete: write main risks, mitigants and a recommendation of at least 20 characters');
  return out;
}

export const decisionPayload = frozen => ({ application_id: frozen.application_id, round: frozen.round, version: { ...frozen.target }, decision: frozen.decision,
  ...frozen.opinion, info_items: [...frozen.info_items], info_note: frozen.info_note });

export async function dryRun(ctx, state, frozen) {
  try { return { ok: true, events: await plan(ctx, state, 'record_decision', decisionPayload(frozen)) }; } catch (e) {
    if (e instanceof Refusal) return { ok: false, code: e.code, message: e.message };
    throw e;
  }
}


export const TOP_BAND = (id, measures = MEASURES) => { const m = measures.find(x => x.id === id); return `${limitNumber(m.bands[0][0], 2)} for ${m.bands[0][1]} points`; };
export const AFFORD_RATE = limitPercent(POLICY.monthlyRate, 2);
export function offerRate(offer) {
  const m = /^(\d+)\/(\d+)$/.exec(String(offer?.monthly_rate ?? ''));
  if (!m || BigInt(m[2]) === 0n) return null;
  return `${limitPercent(Frac.of(m[1], m[2]), 2)} a month`;
}
export const interestText = offer => {
  const r = offerRate(offer);
  return r ? `${r} on the balance still owed. This is a monthly rate, not an APR.` : "The monthly rate recorded with the offer can't be read, so it is not shown. It is a monthly rate, not an APR.";
};
