// 🗓️ Service planner: AMC visits (every 4 months) and the yearly particle count, late and near, with the day and the person;
// 🧰 My service visits: what is given to me. Server: server/serviceplan.js (owner, 2 Dec 2026)
import { h, api, state, toast, modal, busy, fmtDate, today, hashParams, setHashParam } from '../ui.js';

const post = (url, body) => api(url, { method: 'POST', body });
const PART = { late: ['⏰ Late', 'var(--bad)'], near: ['📅 In the next 30 days', 'var(--warn)'], later: ['🕓 Later', 'var(--muted)'] };
const inDays = x => (x.late ? `${x.late} day${x.late === 1 ? '' : 's'} late` : x.in === 0 ? 'today' : `in ${x.in} day${x.in === 1 ? '' : 's'}`);
const key = x => `${x.amc_id}|${x.kind}|${x.visit}`;

export async function servicePlanView(root) {
  let d = await api('/service-plan');
  const p = hashParams(), f = { kind: p.get('kind') || '', who: p.get('who') || '', city: p.get('city') || '', q: '' }, picked = new Set(), open = { late: true, near: true, later: false };
  const reload = async () => { d = await api('/service-plan'); picked.clear(); draw(); };
  const items = () => d.rows.filter(x => picked.has(key(x))).map(x => ({ amc_id: x.amc_id, kind: x.kind, visit: x.visit }));
  const passes = x => (!f.kind || x.kind === f.kind) && (!f.who || (f.who === '-' ? !x.person : x.person.split(', ').includes(f.who))) && (!f.city || x.city === f.city) && (!f.q || `${x.hospital} ${x.city}`.toLowerCase().includes(f.q));

  // who is free: the visits each person already has
  const load = () => { const m = new Map(); for (const x of d.rows) for (const w of x.person ? x.person.split(', ') : []) m.set(w, (m.get(w) || 0) + 1); return m; };
  const assign = async rows => {
    const busyWith = load(), tech = r => /technician|engineer|service|installer/.test(r) && !/software|network|quality|design/.test(r), list = [...d.people].sort((a, b) => tech(b.role) - tech(a.role) || a.name.localeCompare(b.name));
    const date = h('input', { type: 'date', min: today(), value: rows.length === 1 && rows[0].fixed >= today() ? rows[0].fixed : '' }), now = new Set(rows.length === 1 && rows[0].person ? rows[0].person.split(', ') : []);
    const names = h('div.svc-people', list.map(u => h('label', h('input', { type: 'checkbox', checked: now.has(u.name), onchange: e => (e.target.checked ? now.add(u.name) : now.delete(u.name)) }), h('span', u.name, h('span.muted', busyWith.get(u.name) ? ` · has ${busyWith.get(u.name)}` : '')))));
    const note = h('input', { placeholder: 'e.g. carry 2 pre filters' }), before = [...now].join();
    const ok = await modal(rows.length === 1 ? `${rows[0].visit}: ${rows[0].hospital}` : `Plan ${rows.length} visits`, h('div.grid',
      rows.length === 1 ? h('p.muted', [`Due ${fmtDate(rows[0].due)}`, rows[0].city, rows[0].contact, rows[0].attended && `last attended ${rows[0].attended}`].filter(Boolean).join(' · ')) : h('p.muted', 'The day and the people are set on all the chosen visits. Leave the day empty to set only the people.'),
      h('label', 'Day of the visit', date), h('div', h('b', 'Who goes'), names), h('label', 'Note for them', note)), [{ label: 'Cancel', value: false }, { label: '💾 Save and tell them', cls: 'primary', action: async () => {
      await post('/service-plan/assign', { items: rows.map(x => ({ amc_id: x.amc_id, kind: x.kind, visit: x.visit })), ...(date.value ? { date: date.value } : {}), ...(rows.length > 1 && !now.size ? {} : [...now].join() !== before || date.value ? { person: [...now] } : {}), ...(note.value.trim() ? { note: note.value.trim() } : {}) });
      return true;
    } }], { wide: true });
    if (ok) { toast('Planned'); await reload(); }
  };
  const settle = async rows => {
    const how = h('select', h('option', { value: 'done' }, 'It was done on'), rows.some(x => x.kind === 'particle') ? null : h('option', { value: 'skip' }, 'It will not be done')), day = h('input', { type: 'date', max: today(), value: today() }), why = h('input', { placeholder: 'e.g. done together with the next visit, client closed' }), a = h('label', 'Day', day), b = h('label', 'Why *', why);
    how.onchange = () => { a.style.display = how.value === 'done' ? '' : 'none'; b.style.display = how.value === 'done' ? 'none' : ''; }; how.onchange();
    if (await modal(rows.length === 1 ? `${rows[0].visit}: ${rows[0].hospital}` : `${rows.length} visits`, h('div.grid', h('p.muted', 'For a visit without a service report in the CRM. With a report, the visit is ticked when the client signs.'), how, a, b), [{ label: 'Cancel', value: false }, { label: '💾 Save', cls: 'primary', action: async () => {
      await post('/service-plan/settle', { items: rows.map(x => ({ amc_id: x.amc_id, kind: x.kind, visit: x.visit })), ...(how.value === 'done' ? { done: day.value } : { skip: why.value }) }); return true;
    } }])) { toast('Saved'); await reload(); }
  };
  const makeAll = async () => { const r = await post('/service-plan/make', {}); toast(`${r.made.length} AMC(s) planned every 4 months`); await reload(); };

  const row = x => h('tr', d.may ? h('td', h('input', { type: 'checkbox', 'aria-label': `Choose ${x.visit} ${x.hospital}`, style: { width: 'auto' }, checked: picked.has(key(x)), onchange: e => { e.target.checked ? picked.add(key(x)) : picked.delete(key(x)); bar(); } })) : null,
    h('td.nowrap', { 'data-label': 'Day' }, h('b', fmtDate(x.day)), h('div', { style: { fontSize: '12px', color: PART[x.state][1] } }, inDays(x), x.fixed ? h('span.muted', ' · fixed') : null)),
    h('td', { 'data-label': 'Hospital' }, h('a', { href: `#/view/amc_contracts/${x.amc_id}` }, x.hospital), h('div.muted', { style: { fontSize: '12px' } }, [x.city, x.contact].filter(Boolean).join(' · '))),
    h('td', { 'data-label': 'What' }, x.kind === 'particle' ? '🔬 Particle count' : `🔧 Service ${x.visit}`, h('div.muted', { style: { fontSize: '12px' } }, x.kind === 'particle' ? (x.last ? `last ${fmtDate(x.last)}` : 'no count on file') : x.note)),
    h('td', { 'data-label': 'Person' }, x.person || h('span', { style: { color: 'var(--bad)' } }, 'Nobody')), h('td', { 'data-label': 'Last attended' }, h('span.muted', { style: { fontSize: '12px' } }, x.attended || '—')),
    h('td.nowrap', { 'data-label': '' }, d.may ? [h('button.btn.small.primary', { type: 'button', onclick: busy(() => assign([x])) }, x.person ? '✏ Change' : '👷 Plan'), ' ', h('button.btn.small', { type: 'button', onclick: busy(() => settle([x])) }, '✓ Done / no')] : null));

  const barBox = h('div');
  const bar = () => barBox.replaceChildren(picked.size ? h('div.svc-pick', h('b', `${picked.size} chosen`), h('button.btn.primary', { type: 'button', onclick: busy(() => assign(d.rows.filter(x => picked.has(key(x))))) }, '👷 Give the day and the people'), h('button.btn', { type: 'button', onclick: busy(() => settle(d.rows.filter(x => picked.has(key(x))))) }, '✓ Done / not done'), h('button.btn', { type: 'button', onclick: () => { picked.clear(); draw(); } }, 'Clear')) : '');

  function draw() {
    const rows = d.rows.filter(passes), of = s => rows.filter(x => x.state === s), tile = (l, v, sub, c, on) => h('button.kpi', { type: 'button', style: { textAlign: 'left', font: 'inherit', cursor: 'pointer' }, onclick: on }, h('div.label', l), h('div.value', { style: c && v ? { color: c } : {} }, v), h('div.sub', sub));
    const sel = (k, label, opts) => h('select', { style: { width: 'auto', maxWidth: '230px' }, 'aria-label': label, onchange: e => { f[k] = e.target.value; setHashParam(k, f[k]); draw(); } }, h('option', { value: '' }, label), opts.map(([v, t]) => h('option', { value: v, selected: f[k] === v }, t)));
    const q = h('input', { type: 'search', placeholder: 'Search hospital…', value: f.q, style: { maxWidth: '220px' } }); q.oninput = () => { f.q = q.value.toLowerCase(); clearTimeout(q.t); q.t = setTimeout(() => { draw(); const n = root.querySelector('input[type=search]'); n.focus(); n.setSelectionRange(99, 99); }, 250); };
    const visits = rows.filter(x => x.kind === 'visit'), counts = rows.filter(x => x.kind === 'particle'), who = [...load()].sort((a, b) => b[1] - a[1]);
    const jump = s => { open[s] = true; draw(); root.querySelector(`#plan-${s}`)?.scrollIntoView({ behavior: 'smooth' }); };
    root.replaceChildren(h('div.page-head', h('h1', '🗓️ Service planner'), h('div.actions', h('a.btn', { href: '#/list/amc_contracts' }, '🛡️ AMC register'), h('a.btn', { href: '#/service' }, '📊 Service dashboard'))),
      h('p.muted', { style: { marginTop: 0 } }, 'Service every 4 months and particle count once a year for every running AMC and warranty. Give each visit a day and a person: they are told, and they fill the report on their phone.'),
      h('div.kpis.tight', tile('Services late', visits.filter(x => x.state === 'late').length, 'past their day', 'var(--bad)', () => jump('late')), tile('Services in 30 days', visits.filter(x => x.state === 'near').length, 'close', 'var(--warn)', () => jump('near')),
        tile('Particle counts late', counts.filter(x => x.state === 'late').length, 'past their day', 'var(--bad)', () => jump('late')), tile('Particle counts in 30 days', counts.filter(x => x.state === 'near').length, `${counts.filter(x => !x.known).length} have no count on file`, 'var(--warn)', () => jump('near')),
        tile('Nobody assigned', rows.filter(x => !x.person && x.state !== 'later').length, 'late or close', 'var(--bad)', () => { f.who = '-'; draw(); })),
      d.no_plan.length ? h('div.card', { style: { borderLeft: '4px solid var(--warn)' } }, h('b', `${d.no_plan.length} running AMC(s) have no visits planned: `), d.no_plan.map(x => x.hospital).join(', '), '. ', d.may ? h('button.btn.small.primary', { type: 'button', onclick: busy(makeAll) }, 'Plan them every 4 months') : null) : '',
      h('div.toolbar', q, sel('kind', 'Services and particle counts', [['visit', 'Only services'], ['particle', 'Only particle counts']]), sel('who', 'All people', [['-', 'Nobody assigned'], ...who.map(([n, c]) => [n, `${n} (${c})`])]), sel('city', 'All cities', [...new Set(d.rows.map(x => x.city).filter(Boolean))].sort().map(c => [c, `${c} (${d.rows.filter(x => x.city === c).length})`]))),
      barBox,
      ...['late', 'near', 'later'].map(s => h(`details#plan-${s}.card`, { open: open[s], ontoggle: e => { open[s] = e.target.open; } }, h('summary', { style: { cursor: 'pointer', fontWeight: 700, fontSize: '16px' } }, `${PART[s][0]} `, h('span.muted', `(${of(s).length})`)),
        of(s).length ? h('div.table-wrap', { style: { marginTop: '10px' } }, h('table.data.cards', { style: { fontSize: '13px' } }, h('thead', h('tr', d.may ? h('th', h('input', { type: 'checkbox', 'aria-label': 'Choose all', style: { width: 'auto' }, checked: of(s).every(x => picked.has(key(x))), onchange: e => { for (const x of of(s)) e.target.checked ? picked.add(key(x)) : picked.delete(key(x)); draw(); } })) : null, h('th', 'Day'), h('th', 'Hospital'), h('th', 'What'), h('th', 'Person'), h('th', 'Last attended'), h('th', ''))), h('tbody', of(s).map(row)))) : h('p.muted', 'None'))),
      h('p.muted', `Not here: ${d.over} AMC(s) that are over and ${d.no_dates} without dates. Renew them or give the dates in the AMC register, and they come here by themselves.`));
    bar();
  }
  draw();
}

export async function myVisitsView(root) {
  const d = await api('/my-visits'), T = d.today;
  const start = x => busy(async () => { const r = x.report_id ? { id: x.report_id } : await post('/my-visits/start', x.ticket_id ? { ticket_id: x.ticket_id } : { amc_id: x.amc_id, visit: x.visit }); location.hash = `#/service-report/${r.id}`; });
  const tel = v => String(v || '').split(/[/,]/)[0].replace(/[^\d+]/g, '');
  root.replaceChildren(h('div.page-head', h('h1', '🧰 My service visits')),
    d.rows.length ? h('div.grid', d.rows.map(x => h('div.card', { style: { margin: 0, borderLeft: `4px solid var(--${x.day < T ? 'bad' : x.day === T ? 'good' : 'border'})` } }, h('div', { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '8px' } }, h('b', { style: { fontSize: '16px' } }, x.hospital), h('b', x.kind === 'complaint' ? `since ${fmtDate(x.day)}` : fmtDate(x.day))),
      h('div', x.kind === 'particle' ? '🔬 Particle count' : x.kind === 'visit' ? `🔧 Service visit ${x.visit}` : `🛠️ ${x.visit}`, x.note ? h('div.muted', x.note) : null), h('div.muted', [x.address || x.city, x.contact].filter(Boolean).join(' · ')),
      h('div.toolbar', { style: { margin: '10px 0 0' } }, h('button.btn.primary', { type: 'button', onclick: start(x) }, x.report_id ? '📋 Go on with the report' : '📋 Start the report'), tel(x.mobile).length >= 10 ? h('a.btn', { href: `tel:${tel(x.mobile)}` }, '📞 Call') : null, x.address || x.city ? h('a.btn', { href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([x.hospital, x.address || x.city].join(', '))}`, target: '_blank', rel: 'noopener' }, '📍 Map') : null)))) : h('div.card', h('p', '✓ No visit is given to you now.')),
    d.reports.length ? h('div.card', { style: { marginTop: '14px' } }, h('h2', 'My reports'), h('div.table-wrap', h('table.data', { style: { fontSize: '13px' } }, h('thead', h('tr', h('th', 'Report'), h('th', 'Date'), h('th', 'Hospital'), h('th', 'Status'), h('th', 'Sent'))), h('tbody', d.reports.map(r => h('tr.clickable', { onclick: () => { location.hash = `#/service-report/${r.id}`; } }, h('td.nowrap', h('a', { href: `#/service-report/${r.id}` }, r.report_no)), h('td.nowrap', fmtDate(r.date)), h('td', r.hospital), h('td', r.status === 'Completed' ? h('span.badge.good', 'Signed') : h('span.badge.warn', 'Draft')), h('td', r.sent_to_client || '—'))))))) : '');
}
