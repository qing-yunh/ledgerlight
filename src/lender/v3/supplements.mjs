
import { sha256Hex } from '../../workspace/canonical.mjs';
import { dateRange } from '../../engine/dates.mjs';
import { POLICY } from '../../engine/assess.mjs';
import { plainDataProblem } from '../records.mjs';

export const MANIFEST_VERSION = 1;
export const PLACEHOLDER = '{business}';
export const NOTES_FILE = 'notes.json';

const S = (category, supply, enters) => Object.freeze({ category, supply, enters_assessment: enters });
export const SUPPORT = Object.freeze({
  'I-POS': S('fact', 'package', true), 'I-STATEMENTS': S('fact', 'none', false), 'I-OPENING': S('fact', 'none', false),
  'I-CASHFLOW': S('explanation', 'receipt', false), 'I-SALES': S('explanation', 'receipt', false),
  'I-REFUNDS': S('explanation', 'receipt', false), 'I-BALANCE-LOW': S('explanation', 'receipt', false),
  'I-SETTLEMENT': S('reconciliation', 'none', false), 'I-BALANCES': S('reconciliation', 'none', false), 'I-DEBTS': S('reconciliation', 'none', false),
});
export const isSupported = item => Object.hasOwn(SUPPORT, item) && SUPPORT[item].supply !== 'none';

const MANIFEST_KEYS = ['dataset_sha256', 'generator_version', 'manifest_version', 'notes', 'packages', 'seed', 'support'];
const ENTRY_KEYS = ['content_sha256', 'file', 'file_sha256', 'item', 'merchant_id', 'package_id', 'record_count'];
const PACKAGE_KEYS = ['generator_version', 'item', 'merchant_id', 'package_id', 'records', 'seed'];
const NOTES_KEYS = ['notes', 'placeholder'];
const NOTE_KEYS = ['item', 'note_id', 'template'];
const MANIFEST_NOTES_KEYS = ['file', 'file_sha256', 'items'];
const MANIFEST_NOTE_KEYS = ['expanded_sha256', 'item', 'note_id', 'template_sha256'];
const RECORD_KEYS = ['business_date', 'gross_sales', 'refunds', 'status', 'transaction_count'];

export const packageIdFor = (merchantId, item) => `PKG-${merchantId.replace('-', '')}-${item}`;
export const packageFileFor = packageId => `${packageId}.json`;
export const noteIdFor = item => `NOTE-${item}`;
export const supplyKey = (merchantId, item) => `${merchantId}|${item}`;
export function supplyFor(supplements, merchantId, item) {
  const k = supplyKey(merchantId, item);
  if (!Object.hasOwn(SUPPORT, item)) return null;
  if (SUPPORT[item].supply === 'package') return Object.hasOwn(supplements.packages, k) ? { kind: 'package', ...supplements.packages[k] } : null;
  if (SUPPORT[item].supply === 'receipt') return Object.hasOwn(supplements.receipts, k) ? { kind: 'receipt', ...supplements.receipts[k] } : null;
  return null;
}
export const expand = (template, name) => template.replace(PLACEHOLDER, name);

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const keysAre = (v, keys) => isObject(v) && Object.keys(v).sort().join() === [...keys].sort().join();
const sorted = list => JSON.stringify([...list].sort());
const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
export const bytesSha256 = async bytes => hex(await globalThis.crypto.subtle.digest('SHA-256', bytes));
export const textSha256 = text => bytesSha256(new TextEncoder().encode(text));
const isBytes = v => v instanceof Uint8Array;

function parse(bytes) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const value = JSON.parse(text);
  const p = plainDataProblem(value, 'file');
  if (p) throw new TypeError(p);
  return value;
}

function deepFreeze(v) {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}

function missingDays(c) {
  const have = new Set(c.pos_days.map(d => d.business_date));
  return dateRange(POLICY.windowStart, POLICY.windowEnd).filter(d => !have.has(d));
}

function wellFormed(r) {
  return keysAre(r, RECORD_KEYS) && typeof r.business_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.business_date)
    && typeof r.status === 'string' && ['gross_sales', 'transaction_count', 'refunds'].every(k => Number.isSafeInteger(r[k]) && r[k] >= 0);
}

const CHECKS = {
  'manifest-version': ({ manifest }) => (!keysAre(manifest, MANIFEST_KEYS) ? 'the manifest has unexpected or missing fields'
    : manifest.manifest_version !== MANIFEST_VERSION ? `the manifest version is ${JSON.stringify(manifest.manifest_version)}, not ${MANIFEST_VERSION}` : null),
  dataset: ({ manifest, dataset, dataSha256 }) => (manifest.dataset_sha256 !== dataSha256 ? 'the manifest was made for another data file'
    : manifest.generator_version !== dataset.generator.version || manifest.seed !== dataset.generator.seed ? 'the manifest names another generator version or seed' : null),
  support: ({ manifest }) => (sorted(Object.keys(manifest.support)) !== sorted(Object.keys(SUPPORT))
    || Object.entries(SUPPORT).some(([k, v]) => !keysAre(manifest.support[k], Object.keys(v)) || Object.entries(v).some(([f, x]) => manifest.support[k][f] !== x))
    ? 'the support table differs from the rules' : null),
  'package-entry': ({ manifest, dataset, packages }) => {
    if (!Array.isArray(manifest.packages)) return 'the package list is not a list';
    const ids = new Set(dataset.cases.map(c => c.merchant_id)), seen = new Set();
    for (const e of manifest.packages) {
      if (!keysAre(e, ENTRY_KEYS)) return 'a package entry has unexpected or missing fields';
      if (!ids.has(e.merchant_id)) return `${JSON.stringify(e.package_id)} names a business that is not in the data file`;
      if (!Object.hasOwn(SUPPORT, e.item) || SUPPORT[e.item].supply !== 'package') return `${JSON.stringify(e.package_id)} is for an item that is not sent as a package`;
      if (e.package_id !== packageIdFor(e.merchant_id, e.item)) return `${JSON.stringify(e.package_id)} is not the id of ${e.merchant_id}'s ${e.item} package`;
      const key = `${e.merchant_id}|${e.item}`;
      if (seen.has(e.package_id) || seen.has(key)) return `${e.package_id} is listed twice`;
      seen.add(e.package_id).add(key);
      const p = packages.get(e.file);
      if (!p) continue;
      if (!keysAre(p, PACKAGE_KEYS)) return `${e.file} has unexpected or missing fields`;
      if (p.package_id !== e.package_id || p.merchant_id !== e.merchant_id || p.item !== e.item) return `${e.file} is not the package its entry names`;
    }
    return null;
  },
  'file-paths': ({ manifest, packages }) => {
    if (!Array.isArray(manifest.packages) || !isObject(manifest.notes)) return 'the manifest cannot be read';
    const listed = manifest.packages.map(e => e?.file);
    if (manifest.packages.some(e => e?.file !== packageFileFor(e?.package_id))) return 'a package entry names a file other than its own';
    if (sorted(listed) !== sorted(packages.keys())) return 'the package files given are not the files the manifest lists';
    if (manifest.notes.file !== NOTES_FILE) return `the receipts are not in ${NOTES_FILE}`;
    return null;
  },
  'package-content': ({ packages, dataset }) => {
    for (const [file, p] of packages) {
      if (!isObject(p)) return `${file} is not a package`;
      if (p.generator_version !== dataset.generator.version || p.seed !== dataset.generator.seed) return `${file} names another generator version or seed`;
    }
    return null;
  },
  'package-records': ({ packages, dataset }) => {
    for (const [file, p] of packages) {
      const c = dataset.cases.find(x => x.merchant_id === p.merchant_id);
      if (!c || !Array.isArray(p.records)) return `${file} cannot be matched to a business`;
      if (!p.records.every(wellFormed)) return `${file} has a card report with wrong fields or types`;
      const missing = missingDays(c);
      const got = p.records.map(r => r.business_date);
      if (got.join() !== missing.join()) return `${file} does not hold exactly the ${missing.length} window days ${p.merchant_id} has no report for, in date order`;
    }
    return null;
  },
  'package-settlements': ({ packages, dataset }) => {
    for (const [file, p] of packages) {
      const c = dataset.cases.find(x => x.merchant_id === p.merchant_id);
      if (!c || !Array.isArray(p.records)) return `${file} cannot be matched to a business`;
      const all = [...c.pos_days, ...p.records.filter(wellFormed)];
      for (const s of c.settlements) {
        const inside = all.filter(d => d.business_date >= s.period_start && d.business_date <= s.period_end);
        if (inside.reduce((a, d) => a + d.gross_sales, 0) !== s.gross || inside.reduce((a, d) => a + d.refunds, 0) !== s.refunds) return `${file}: settlement ${s.settlement_id} does not equal its card reports`;
      }
    }
    return null;
  },
  'package-hash': ({ manifest, work }) => {
    for (const e of manifest.packages) {
      const w = work.packages.get(e.file);
      if (!w) continue;
      if (e.content_sha256 !== w.content || e.file_sha256 !== w.file) return `the manifest's hashes for ${e.file} do not match the file`;
      if (e.record_count !== w.count) return `the manifest's record count for ${e.file} does not match the file`;
    }
    return null;
  },
  templates: ({ notes, dataset }) => {
    if (!keysAre(notes, NOTES_KEYS) || notes.placeholder !== PLACEHOLDER || !Array.isArray(notes.notes)) return 'notes.json has unexpected or missing fields';
    for (const n of notes.notes) {
      if (!keysAre(n, NOTE_KEYS) || typeof n.template !== 'string') return 'a receipt has unexpected or missing fields';
      if (n.template.split(PLACEHOLDER).length !== 2) return `${JSON.stringify(n.note_id)} does not hold the placeholder exactly once`;
      if (dataset.cases.some(c => { const t = expand(n.template, c.display_name); return t !== t.trim(); })) return `${JSON.stringify(n.note_id)} has spaces at an end`;
    }
    return null;
  },
  'note-ids': ({ notes, manifest }) => {
    const inNotes = notes.notes.map(n => n?.note_id), inManifest = manifest.notes.items.map(i => i?.note_id);
    if (new Set(inNotes).size !== inNotes.length || new Set(inManifest).size !== inManifest.length) return 'a receipt id is used twice';
    const items = notes.notes.map(n => n?.item), mItems = manifest.notes.items.map(i => i?.item);
    if (new Set(items).size !== items.length || new Set(mItems).size !== mItems.length) return 'a receipt item is listed twice';
    const byItem = new Map(notes.notes.map(n => [n?.item, n?.note_id]));
    for (const i of manifest.notes.items) {
      if (!keysAre(i, MANIFEST_NOTE_KEYS)) return 'a receipt entry in the manifest has unexpected or missing fields';
      if (!Object.hasOwn(SUPPORT, i.item) || SUPPORT[i.item].supply !== 'receipt') return `${JSON.stringify(i.item)} is not sent as a receipt`;
      if (i.note_id !== noteIdFor(i.item) || byItem.get(i.item) !== i.note_id) return `${JSON.stringify(i.note_id)} is not the id of the ${i.item} receipt in both files`;
    }
    for (const n of notes.notes) if (n?.note_id !== noteIdFor(n?.item)) return `${JSON.stringify(n?.note_id)} is not the id of the ${n?.item} receipt`;
    return null;
  },
  'notes-hash': ({ manifest, work }) => {
    if (!keysAre(manifest.notes, MANIFEST_NOTES_KEYS)) return 'the manifest\'s receipt list has unexpected or missing fields';
    if (manifest.notes.file_sha256 !== work.notesFile) return 'the manifest\'s hash for notes.json does not match the file';
    for (const i of manifest.notes.items) {
      const w = work.receipts.get(i.item);
      if (!w) return `${JSON.stringify(i.item)} has no receipt in notes.json`;
      if (i.template_sha256 !== w.template) return `the template hash of ${i.note_id} does not match notes.json`;
      if (!isObject(i.expanded_sha256)) return `${i.note_id} has no list of business hashes`;
      for (const [m, h] of Object.entries(i.expanded_sha256)) if (h !== w.expanded.get(m)) return `the hash of ${i.note_id} for ${m} does not match its text`;
    }
    return null;
  },
  completeness: ({ notes, manifest, dataset }) => {
    const needed = dataset.cases.filter(c => missingDays(c).length > 0).map(c => supplyKey(c.merchant_id, 'I-POS'));
    if (!Array.isArray(manifest.packages) || sorted(manifest.packages.map(e => supplyKey(e?.merchant_id, e?.item))) !== sorted(needed)) {
      return `the manifest does not list exactly the packages the data file needs (${needed.join(', ') || 'none'})`;
    }
    const receiptItems = Object.keys(SUPPORT).filter(k => SUPPORT[k].supply === 'receipt');
    if (sorted(notes.notes.map(n => n?.item)) !== sorted(receiptItems)) return 'notes.json does not hold exactly one receipt per receipt item';
    if (sorted(manifest.notes.items.map(i => i?.item)) !== sorted(receiptItems)) return 'the manifest does not list exactly one receipt per receipt item';
    const merchants = sorted(dataset.cases.map(c => c.merchant_id));
    if (manifest.notes.items.some(i => !isObject(i?.expanded_sha256) || sorted(Object.keys(i.expanded_sha256)) !== merchants)) return 'a receipt does not have exactly one hash per business';
    return null;
  },
};
export const CHECK_REASONS = Object.freeze(Object.keys(CHECKS));

export async function readSupplements(input) {
  const own = ownInput(input);
  if (!own) return { ok: false, problems: [{ reason: 'files', message: 'the supplement files were not all given as bytes' }] };
  return readOwn(own);
}

function ownInput({ dataset, dataSha256, files }) {
  if (!isObject(files)) return null;
  const manifest = files.manifest, notes = files.notes, given = files.packages;
  if (!isBytes(manifest) || !isBytes(notes) || !isObject(given)) return null;
  const packages = {};
  for (const [name, bytes] of Object.entries(given)) {
    if (!isBytes(bytes)) return null;
    packages[name] = new Uint8Array(bytes);
  }
  return { dataset: structuredClone(dataset), dataSha256, files: { manifest: new Uint8Array(manifest), notes: new Uint8Array(notes), packages } };
}

async function readOwn({ dataset, dataSha256, files }) {
  const problems = [];
  let manifest, notes;
  const packages = new Map();
  try {
    manifest = parse(files.manifest);
    notes = parse(files.notes);
    for (const [name, bytes] of Object.entries(files.packages)) packages.set(name, parse(bytes));
  } catch (e) {
    return { ok: false, problems: [{ reason: 'files', message: `a supplement file is not readable JSON data: ${e.message}` }] };
  }
  const work = { packages: new Map(), receipts: new Map(), notesFile: await bytesSha256(files.notes) };
  for (const [name, p] of packages) {
    let content = null;
    try { content = await sha256Hex(p); } catch {   }
    work.packages.set(name, { content, file: await bytesSha256(files.packages[name]), count: Array.isArray(p?.records) ? p.records.length : null });
  }
  if (Array.isArray(notes?.notes)) {
    for (const n of notes.notes) {
      if (!isObject(n) || typeof n.template !== 'string' || work.receipts.has(n.item)) continue;
      const expanded = new Map();
      for (const c of dataset.cases) expanded.set(c.merchant_id, await textSha256(expand(n.template, c.display_name)));
      work.receipts.set(n.item, { template: await textSha256(n.template), expanded });
    }
  }
  const input = { manifest, notes, packages, dataset, dataSha256, work };
  for (const [reason, check] of Object.entries(CHECKS)) {
    let message;
    try { message = check(input); } catch (e) { message = `cannot be checked: ${e.message}`; }
    if (message !== null) problems.push({ reason, message });
  }
  if (problems.length) return { ok: false, problems };
  const names = new Map(dataset.cases.map(c => [c.merchant_id, c.display_name]));
  const pkgs = {}, receipts = {};
  for (const e of manifest.packages) {
    const p = packages.get(e.file);
    pkgs[supplyKey(e.merchant_id, e.item)] = { package_id: e.package_id, merchant_id: e.merchant_id, item: e.item, sha256: e.content_sha256, records: structuredClone(p.records) };
  }
  const templates = new Map(notes.notes.map(n => [n.item, n.template]));
  for (const i of manifest.notes.items) {
    for (const [m, h] of Object.entries(i.expanded_sha256)) receipts[supplyKey(m, i.item)] = { note_id: i.note_id, item: i.item, sha256: h, text: expand(templates.get(i.item), names.get(m)) };
  }
  return { ok: true, supplements: deepFreeze({ manifest_sha256: await bytesSha256(files.manifest), support: structuredClone(SUPPORT), packages: pkgs, receipts }) };
}
