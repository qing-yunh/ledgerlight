
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const gbp = p => `£${(p / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const gbp0 = p => `£${(p / 100).toLocaleString('en-GB', { maximumFractionDigits: 0 })}`;
export const money = p => (p % 100 === 0 ? gbp0(p) : gbp(p));
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmtDate = iso => `${+iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
export const fmtShort = iso => `${+iso.slice(8, 10)} ${MON[+iso.slice(5, 7) - 1]}`;
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export const ICON = {
  ok: '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 7.4l2.6 2.6L11 4.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  no: '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M4 4l6 6M10 4l-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  wait: '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M7 4.5V7l1.8 1.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  person: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="5.5" r="2.8" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2.8 14c.6-2.8 2.7-4.3 5.2-4.3s4.6 1.5 5.2 4.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  engine: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="3" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M5 6h6M5 8.5h6M5 11h3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  loan: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="3.5" width="13" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="8" r="1.8" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
  chev: '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5L8 6l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  back: '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M8.5 3L4.5 7l4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  alert: '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.5l8 14H2z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M10 8v3.6M10 14.2v.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  info: '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 9v5M10 6.2v.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  check: '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M6.6 10.2l2.3 2.3 4.6-4.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
export const small = svg => svg.replace(/width="\d+" height="\d+"/, 'width="14" height="14"');

const REC = {
  simulated_approval: ['b-ok', 'Simulated approval'],
  refer: ['b-warn', 'Refer to analyst'],
  decline: ['b-bad', 'Decline'],
  awaiting_information: ['b-wait', 'Awaiting information'],
  not_applicable: ['b-na', 'Not applicable'],
};
const SUGGEST = { simulated_approval: 'approve', refer: 'further review needed', decline: 'decline', awaiting_information: 'missing data first' };
export const suggestWords = rec => SUGGEST[rec] ?? 'outside the policy';
export const badge = rec => `<span class="badge b-eng">${SUGGEST[rec] ? `Engine suggests: ${SUGGEST[rec]}` : 'Engine: outside the policy'}</span>`;
export const recWords = rec => suggestWords(rec);

export const STAGES = ['Received', 'Check data', 'Credit review', 'Decide and offer', 'Pay out', 'Repay or close'];
export const stages = current => `<ol class="stages" aria-label="Where this application is in the loan process">${STAGES.map((s, i) =>
  `<li class="${i < current ? 'done' : i === current ? 'now' : ''}"${i === current ? ' aria-current="step"' : ''}><span class="st-n" aria-hidden="true">${i < current ? ICON.ok.replace(/width="\d+" height="\d+"/, 'width="12" height="12"') : i + 1}</span><span>${s}</span></li>`).join('')}</ol>`;

export const task = ({ here, settle, basis, todo, done, next }) => `<section class="task" aria-label="Your task on this page">
  <p class="here"><span class="k">You are here</span>${here}</p>
  <div><span class="k">To settle</span>${settle}</div>
  <div><span class="k">It rests on</span>${basis}</div>
  <div><span class="k">Do this</span>${todo}</div>
  <div><span class="k">When it is done</span>${done}<p class="who-next"><b>Who acts next:</b> ${next}</p></div></section>`;

export const result = (title, rows, acts = '') => `<div class="msg ok saved-result" role="status" tabindex="-1">${ICON.check}<div><b>${esc(title)}</b><dl class="outcome">${rows.map(([k, t]) => `<dt>${esc(k)}</dt><dd>${t}</dd>`).join('')}</dl>${acts ? `<div class="acts">${acts}</div>` : ''}</div></div>`;

export const problem = (title, { saved, notSaved, input, next }, acts = '', kind = 'bad') => `<div class="msg ${kind}" role="${kind === 'bad' ? 'alert' : 'status'}" tabindex="-1">${kind === 'bad' ? ICON.alert : ICON.info}<div><b>${esc(title)}</b>
  <dl class="outcome"><dt>Saved</dt><dd>${saved}</dd><dt>Not saved</dt><dd>${notSaved}</dd><dt>Your input</dt><dd>${input}</dd><dt>Next</dt><dd>${next}</dd></dl>${acts ? `<div class="acts">${acts}</div>` : ''}</div></div>`;

export function focusOn(el) {
  if (!el) return;
  if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
  el.focus();
}

export function openPreview(dlg, { title, rows, records, not, go, danger = false }) {
  const box = dlg.querySelector('.dlg');
  box.innerHTML = `<h2 id="${dlg.getAttribute('aria-labelledby')}"></h2><dl class="offer-terms del-what"></dl>
    <p><b>This records:</b> <span class="js-rec"></span></p><p><b>It does not:</b> <span class="js-not"></span></p>
    <div class="acts"><button type="button" class="btn btn-quiet js-back">Go back</button><button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'} js-go"></button></div>`;
  box.querySelector('h2').textContent = title;
  box.querySelector('.js-rec').textContent = records;
  box.querySelector('.js-not').textContent = not;
  box.querySelector('.js-go').textContent = go;
  const dl = box.querySelector('dl');
  for (const [k, t, user] of rows) {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = k;
    dd.textContent = t;
    if (user) dd.className = 'user-text';
    dl.append(dt, dd);
  }
  return new Promise(resolveChoice => {
    const done = v => { dlg.removeEventListener('close', onClose); if (dlg.open) dlg.close(); resolveChoice(v); };
    const onClose = () => done(false);
    dlg.addEventListener('close', onClose);
    box.querySelector('.js-back').addEventListener('click', () => done(false));
    box.querySelector('.js-go').addEventListener('click', () => done(true));
    dlg.showModal();
    box.querySelector('.js-back').focus();
  });
}
