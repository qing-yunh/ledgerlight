
import { autoSettingNeeded } from './rows.mjs';
import { lenderContext } from '../lender/context.mjs';
import { lenderContextV3 } from '../lender/v3/context.mjs';
import { plan, Refusal } from '../lender/v3/model.mjs';
import { prepare } from '../lender/v3/workspace.mjs';
import { deleteLegacy } from '../lender-storage/slots.mjs';
import { listScenarios, openScenario } from '../lender-storage/v3/idb.mjs';
import { createScenario, deletePractice, deleteScenario, deleteUnreadable, ensurePractice, finishDeletion, firstFreeSlot, recheck } from '../lender-storage/v3/slots.mjs';
import { comparePendingReadOnly, forgetPending, pendingAfterReload } from '../lender-storage/v3/pending.mjs';
import { keepPending, sendOperation } from '../lender-storage/v3/guard.mjs';
import { openReadOnly } from '../lender-storage/v3/read-only.mjs';
import { GUIDED_NAME, groupOf, slotOf } from '../lender-storage/v3/names.mjs';

const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
const REMEMBER = 'ledgerlight.workbench3.open';

export async function loadContext() {
  const get = async path => {
    const r = await fetch(new URL(path, import.meta.url), { cache: 'no-store' });
    if (!r.ok) throw new Error(`${path} could not be read (${r.status})`);
    return r;
  };
  const bytes = await (await get('../../data/cases.json')).arrayBuffer();
  const dataSha256 = hex(await crypto.subtle.digest('SHA-256', bytes));
  const contract = await (await get('../../contract.json')).json();
  const dataset = () => JSON.parse(new TextDecoder().decode(bytes));
  const bin = async path => new Uint8Array(await (await get(path)).arrayBuffer());
  const manifest = await bin('../../data/supplements/manifest.json');
  const packages = {};
  for (const p of JSON.parse(new TextDecoder().decode(manifest)).packages ?? []) packages[p.file] = await bin(`../../data/supplements/${p.file}`);
  const v3 = await lenderContextV3({ dataset: dataset(), dataSha256, contract: structuredClone(contract), rules: await (await get('../../lender-rules-v3.json')).json(),
    files: { manifest, notes: await bin('../../data/supplements/notes.json'), packages } });
  const earlier = lenderContext({ dataset: dataset(), dataSha256, contract: structuredClone(contract), lenderRules: await (await get('../../lender-rules.json')).json() });
  return { v3, earlier };
}

const remembered = () => { try { return localStorage.getItem(REMEMBER); } catch { return null; } };
const remember = name => { try { if (name) localStorage.setItem(REMEMBER, name); else localStorage.removeItem(REMEMBER); } catch {   } };
const session = () => { try { return globalThis.sessionStorage ?? null; } catch { return null; } };

export function createWorkbench(contexts, onChange, deps = {}) {
  const ctx = contexts.v3;
  const w = {
    ctx,
    contexts,
    listing: [],
    listingDone: false,
    namesKnown: false,
    current: null,
    notice: null,
    notOpened: null,
    afterReload: [],
    oldPending: null,
  };
  const changed = () => onChange(w);

  const isCurrent = cur => cur !== null && w.current === cur;
  const closedElsewhere = hold => () => {
    if (!hold.store) { hold.closedEarly = true; return; }
    if (!isCurrent(hold.cur) || hold.cur.store !== hold.store) return;
    w.notice = { kind: 'closed_elsewhere', name: hold.cur.name };
    w.current = null;
    changed();
  };
  const writable = name => ['new', 'guided'].includes(groupOf(name));
  const openByName = (name, hold) => (writable(name)
    ? openScenario(ctx, name, { ...deps, onVersionChange: closedElsewhere(hold) })
    : openReadOnly(contexts, name, { ...deps, onVersionChange: closedElsewhere(hold) }));

  let listing = 0;
  w.refreshList = async () => {
    const ticket = ++listing;
    w.listingDone = false;
    const final = await listScenarios(contexts, { ...deps, onChange: list => { if (ticket === listing) { w.listing = list; w.namesKnown = true; changed(); } } });
    if (ticket !== listing) return final;
    w.listing = final;
    w.listingDone = true;
    changed();
    return final;
  };

  w.firstFreeSlot = () => (w.namesKnown ? firstFreeSlot(w.listing.filter(x => x.group === 'new')) : null);

  let opening = 0;
  w.open = async name => {
    const ticket = ++opening;
    w.current?.store?.close?.();
    w.current = null;
    w.oldPending = null;
    const hold = {};
    const group = groupOf(name);
    const o = await openByName(name, hold);
    if (ticket !== opening || w.current !== null) { if (o.status === 'opened') o.store.close?.(); return 'superseded'; }
    if (o.status !== 'opened') { remember(null); changed(); return o.status; }
    if (hold.closedEarly) { w.notice = { kind: 'closed_elsewhere', name }; changed(); return 'closed'; }
    const cur = { name, group, slot: slotOf(name) ?? Number(name.match(/(\d)$/)?.[1] ?? 0), store: o.store, loaded: o.loaded,
      workspace_id: o.loaded.meta?.workspace_id ?? null, readOnly: !writable(name) };
    hold.cur = cur; hold.store = o.store;
    w.current = cur;
    w.notOpened = null;
    if (group !== 'guided') remember(name);
    if (o.loaded.status === 'ok') {
      if (cur.readOnly) {
        const compared = await comparePendingReadOnly(session(), name, o.loaded);
        if (!isCurrent(cur)) return 'superseded';
        w.oldPending = compared;
      } else {
        const after = await pendingAfterReload(session(), name, o.loaded);
        if (!isCurrent(cur)) return 'superseded';
        w.afterReload = after;
      }
    }
    changed();
    return o.loaded.status;
  };

  w.openDefault = async () => {
    const want = remembered();
    const kept = want ? w.listing.find(x => x.name === want) : undefined;
    if (kept && kept.status !== 'scenario' && kept.status !== 'earlier_scenario') {
      w.notOpened = { name: kept.name, status: kept.status, reason: kept.reason ?? null };
      changed();
      return;
    }
    const readable = w.listing.filter(x => x.status === 'scenario');
    const pick = kept || readable[0];
    if (pick) await w.open(pick.name);
    else changed();
  };

  w.reload = async () => {
    const cur = w.current;
    if (!cur) return null;
    const hold = { cur };
    const o = await openByName(cur.name, hold);
    if (!isCurrent(cur)) { if (o.status === 'opened') o.store.close?.(); return null; }
    const id = o.status === 'opened' ? o.loaded.meta?.workspace_id ?? null : null;
    const replaced = o.status === 'opened' && cur.workspace_id !== null && id !== null && id !== cur.workspace_id;
    if (o.status !== 'opened' || hold.closedEarly || replaced) {
      if (o.status === 'opened') o.store.close?.();
      cur.store.close?.();
      w.notice = { kind: replaced ? 'replaced_elsewhere' : hold.closedEarly ? 'closed_elsewhere' : 'gone', name: cur.name };
      w.current = null;
      if (replaced) remember(null);
      changed();
      return null;
    }
    const old = cur.store;
    hold.store = o.store;
    cur.store = o.store;
    cur.loaded = o.loaded;
    old.close?.();
    changed();
    return o.loaded;
  };

  w.inPractice = () => w.current?.group === 'guided';
  w.label = (cap = true) => (w.inPractice() ? (cap ? 'Guided practice' : 'the guided practice') : `${cap ? 'Scenario' : 'scenario'} ${w.current?.slot ?? ''}`);

  w.returnTo = null;
  w.enterPractice = async () => {
    if (!w.inPractice() && w.current && !w.current.readOnly) w.returnTo = w.current.name;
    const r = await ensurePractice(ctx, deps);
    if (r.status !== 'ready') return r.status;
    const opened = await w.open(GUIDED_NAME);
    if (opened === 'ok' && w.state() && w.state().auto_approval === null) await w.run('set_auto_approval', { enabled: true });
    return opened;
  };
  w.restartPractice = async () => {
    if (w.inPractice()) { w.current.store.close?.(); w.current = null; }
    const d = await deletePractice(deps);
    if (d.status !== 'deleted') return d.status;
    return w.enterPractice();
  };
  w.leavePractice = async () => {
    if (!w.inPractice()) return;
    w.current.store.close?.();
    w.current = null;
    const back = w.returnTo && w.listing.some(x => x.name === w.returnTo && x.status === 'scenario') ? w.returnTo : null;
    w.returnTo = null;
    if (back) await w.open(back); else await w.openDefault();
  };

  w.readOnly = () => Boolean(w.current?.readOnly);
  w.state = () => (w.current && !w.current.readOnly && w.current.loaded?.status === 'ok' ? w.current.loaded.state : null);
  w.events = () => (w.current && !w.current.readOnly && w.current.loaded?.status === 'ok' ? w.current.loaded.events : []);
  w.oldState = () => (w.current?.readOnly && w.current.loaded?.status === 'ok' ? w.current.loaded.state : null);
  w.oldEvents = () => (w.current?.readOnly && w.current.loaded?.status === 'ok' ? w.current.loaded.events : []);

  const receiptRefusal = type => {
    if (type !== 'receive_application' || !w.current || w.current.readOnly) return null;
    const s = w.state();
    if (!s) return { code: 'no_workspace', message: 'the scenario could not be read, so its auto-approval setting could not be checked; nothing was sent' };
    return autoSettingNeeded(s) ? { code: 'precondition', message: 'auto-approval is not set for this scenario yet: switch it on or off before the first application' } : null;
  };

  w.allowed = async (type, payload) => {
    const s = w.state();
    if (!s) return { code: 'no_workspace', message: 'no scenario is open' };
    const first = receiptRefusal(type);
    if (first) return first;
    try { await plan(ctx, s, type, payload); return null; } catch (e) {
      if (e instanceof Refusal) return { code: e.code, message: e.message };
      throw e;
    }
  };

  w.prepare = async (type, payload) => {
    const meta = w.current?.loaded?.meta;
    if (!meta || w.current.readOnly) return { ok: false, status: 'refused', code: w.current?.readOnly ? 'read_only' : 'no_workspace', message: w.current?.readOnly ? 'this scenario is read-only' : 'no scenario is open' };
    const first = receiptRefusal(type);
    if (first) return { ok: false, status: 'refused', ...first };
    return prepare({ command_id: crypto.randomUUID(), workspace_id: meta.workspace_id, expected_seq: meta.last_seq, type, payload });
  };
  w.send = async (command, options) => {
    const cur = w.current;
    if (!cur) return { status: 'refused', code: 'no_workspace', message: 'no scenario is open' };
    if (cur.workspace_id !== null && command.workspace_id !== cur.workspace_id) return { status: 'refused', code: 'workspace', message: 'the operation was prepared for another scenario; it was not sent' };
    const first = receiptRefusal(command.type);
    if (first) return { status: 'refused', ...first };
    const kept = keepPending(session(), cur.name, command);
    if (kept?.code === 'read_only') return kept;
    const r = await sendOperation({ name: cur.name, store: cur.store }, ctx, command, options);
    forgetPending(session(), cur.name, command.command_id);
    if (r.status === 'saved' || r.status === 'already_saved' || r.code === 'stale' || r.code === 'workspace' || r.code === 'deleting') {
      if (isCurrent(cur)) await w.reload();
      w.refreshList();
    }
    return r;
  };
  w.run = async (type, payload, options) => {
    const p = await w.prepare(type, payload);
    if (!p.ok) return p;
    return w.send(p.command, options);
  };

  w.create = async slot => {
    const r = await createScenario(ctx, { slot }, deps);
    w.refreshList();
    if (r.status === 'created' || r.status === 'taken') await w.open(r.name);
    if (r.status === 'created' && w.current?.name === r.name) r.auto = (await w.run('set_auto_approval', { enabled: true })).status;
    return r;
  };
  const afterDelete = async (r, name) => {
    if (w.current?.name === name && (r.status === 'deleted' || r.status === 'blocked')) { w.current?.store?.close?.(); w.current = null; remember(null); }
    w.refreshList();
    return r;
  };
  w.deleteScenario = async (name, workspaceId) => {
    if (w.current?.name === name) { w.current.store.close?.(); w.current = null; }
    return afterDelete(await deleteScenario({ name, workspace_id: workspaceId }, deps), name);
  };
  w.finishDeletion = async name => afterDelete(await finishDeletion({ name }, deps), name);
  w.deleteUnreadable = async (name, fingerprint) => afterDelete(await deleteUnreadable(contexts, { name, fingerprint }, deps), name);
  w.deleteLegacy = async () => { const r = await deleteLegacy({ confirmed: true }, deps); w.refreshList(); return r; };

  w.recheck = async () => {
    const cur = w.current;
    if (!cur) return 'none';
    const r = await recheck({ name: cur.name, workspace_id: cur.workspace_id }, deps);
    if (!isCurrent(cur)) return 'superseded';
    if (r.status === 'deleted' || r.status === 'replaced') {
      w.notice = { kind: r.status === 'deleted' ? 'deleted_elsewhere' : 'replaced_elsewhere', name: cur.name };
      cur.store.close?.();
      w.current = null;
      remember(null);
      w.refreshList();
    } else if (r.status === 'ok') {
      await w.reload();
    }
    return r.status;
  };

  return w;
}
