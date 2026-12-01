// Design Desk (owner, 30 Nov 2026): the client's drawing → the design team checks every room, adds the design values,
// sees air and heat load live, and sends the rooms to the quotation. #/design-desk (list) and #/design-desk/<enquiry id>.
import { h, api, state, toast, fail, modal, busy, fmtDate, badge } from '../ui.js';
import { hasFunction } from '../schema.js';
import { designRoom, rulesOf, DESIGN_RULES, ROOM_TYPES } from '../designcalc.js';

const STATUS = ['Waiting for design', 'In design', 'Ready for quotation', 'Sent to quotation'];
const COLOR = { 'Waiting for design': '#b45309', 'In design': '#1d4ed8', 'Ready for quotation': '#15803d', 'Sent to quotation': '#475569' };
const pill = s => h('span', { style: { background: COLOR[s] || '#64748b', color: '#fff', borderRadius: '10px', padding: '1px 8px', fontSize: '12px', whiteSpace: 'nowrap' } }, s);
const fmt = v => Math.round(Number(v) || 0).toLocaleString('en-IN');

// ---------------------------------------------------------------- list
// Drawings by project: every project with all its DWG / DXF files (project, work orders, BOQs, submittals, order, enquiry).
async function projectDrawingsView(out) {
  const d = await api('/design-desk-projects');
  const q = h('input', { type: 'search', placeholder: 'Search project or drawing…', style: { maxWidth: '360px' } });
  const list = h('div');
  const upload = p => {
    const inp = h('input', { type: 'file', accept: '.dwg,.dxf', style: { display: 'none' }, onchange: async () => {
      const f = inp.files[0]; if (!f) return;
      const kind = h('select', h('option', { value: 'scope' }, 'WIESPL scope drawing (next revision)'), h('option', { value: 'client' }, 'Client drawing'), h('option', { value: 'as-built' }, 'As-built drawing'));
      const note = h('input', { placeholder: 'optional, e.g. "after client comments 28/11"' });
      const next = Math.max(-1, ...p.drawings.filter(x => x.entity === 'projects').map(x => x.rev ?? -1)) + 1;
      const ok = await modal(`Add ${f.name}`, h('div.grid', { style: { gap: '8px' } }, h('label', 'What is it', kind), h('p.muted', { style: { margin: 0 } }, `A scope drawing becomes Rev ${next} and is marked ★ latest.`), h('label', 'Note', note)),
        [{ label: 'Cancel', value: false }, { label: '⬆ Upload', cls: 'primary', value: true }]);
      inp.value = '';
      if (!ok) return;
      try { toast(`Uploading ${f.name}…`); await api(`/design-desk-projects/${p.id}/drawing?name=${encodeURIComponent(f.name)}&kind=${kind.value}&note=${encodeURIComponent(note.value.trim())}`, { method: 'POST', raw: f }); toast('Drawing added'); await projectDrawingsView(out); } catch (e) { fail(e); }
    } });
    return [inp, h('button.btn.small', { type: 'button', onclick: () => inp.click() }, '⬆ Add drawing')];
  };
  const draw = () => {
    const t = q.value.trim().toLowerCase();
    const rows = d.rows.filter(p => !t || `${p.label} ${p.site || ''} ${p.drawings.map(f => f.filename).join(' ')}`.toLowerCase().includes(t));
    list.replaceChildren(...rows.map(p => h('div.card', { style: { marginBottom: '10px' } },
      h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } },
        h('div', h('b', p.label), h('span.muted', ` · ${[p.site, p.stage].filter(Boolean).join(' · ')}`)), d.can_edit ? h('span', upload(p)) : null),
      p.steps ? h('div', { style: { margin: '8px 0 4px' } },
        h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, p.steps.map(s => h(s.href ? 'a.badge' : 'span.badge', { class: s.done ? 'good' : '', href: s.href || undefined, title: s.note || '', style: { textDecoration: 'none' } }, `${s.done ? '✓' : '○'} ${s.label}`))),
        p.next ? h('div', { style: { marginTop: '6px' } }, h('b', `Next (${p.done}/${p.steps.length}): `), p.next.href ? h('a', { href: p.next.href }, p.next.text) : p.next.text) : h('div', { style: { marginTop: '6px', color: 'var(--good)' } }, '✓ Design done for this project')) : null,
      p.drawings.length ? h('div.table-wrap', h('table.data', h('tbody', p.drawings.map(f => h('tr',
        h('td', h('b', f.filename), f.rev != null ? h('span.badge', { class: f.latest ? 'good' : '', style: { marginLeft: '6px' } }, `Rev ${f.rev}${f.latest ? ' ★ latest' : ''}`) : null, f.as_built ? h('span.badge.info', { style: { marginLeft: '6px' } }, 'As-built') : null,
          h('div.muted', { style: { fontSize: '11px' } }, `${f.from}${f.note ? ' · ' + f.note : ''} · ${f.uploaded_by || ''} ${fmtDate(String(f.at || '').slice(0, 10))}`)),
        h('td.nowrap', h('a.btn.small', { href: `/api/files/${f.id}`, title: 'Download to open in AutoCAD' }, '⬇ Download'), ' ',
          h('a.btn.small', { href: `#/plan3d/${f.id}?n=${encodeURIComponent(f.filename)}` }, '🧊 3D / sizes')))))))
        : h('p.muted', { style: { margin: '6px 0 0' } }, 'No drawings yet.'))));
    if (!rows.length) list.replaceChildren(h('div.empty', 'No project matches.'));
  };
  q.oninput = draw;
  out.replaceChildren(h('div.toolbar', q, h('span.muted', `${d.rows.length} projects · ${d.rows.reduce((s, p) => s + p.drawings.length, 0)} drawings`)), list);
  draw();
}

export async function designDeskList(root) {
  if (/[?&]view=projects/.test(location.hash)) {
    const out = h('div', h('div.muted', 'Loading…'));
    root.replaceChildren(h('div.page-head', h('h1', '📐 Design Desk'), h('div.actions', h('a.btn', { href: '#/design-desk' }, '📥 Enquiry drawings'), h('a.btn.primary', { href: '#/design-desk?view=projects' }, '🏗️ Project drawings'))),
      h('p.muted', 'All the drawings of each project: on the project, its work orders, BOQs, drawing submittals, its order and the enquiry it came from. Download to open in AutoCAD, or open in 3D for the room sizes.'), out);
    await projectDrawingsView(out);
    return;
  }
  const d = await api('/design-desk');
  let tab = 'open';
  const out = h('div');
  const tabs = h('div.tabs');
  function draw() {
    const rows = d.rows.filter(r => tab === 'all' || (tab === 'open' ? r.status !== 'Sent to quotation' : r.status === tab));
    tabs.replaceChildren(...[['open', 'To do'], ...STATUS.map(s => [s, s]), ['all', 'All']].map(([k, l]) => h('button', { class: k === tab ? 'active' : '', onclick: () => { tab = k; draw(); } },
      l, ` (${d.rows.filter(r => k === 'all' || (k === 'open' ? r.status !== 'Sent to quotation' : r.status === k)).length})`)));
    out.replaceChildren(rows.length ? h('div.card.flush', h('div.table-wrap', h('table.data',
      h('thead', h('tr', ['Enquiry', 'Hospital / client', 'Client drawings', 'Scope drawing', 'Status', 'Design engineer', 'Rooms', 'Total TR', 'Updated'].map(x => h('th', x)))),
      h('tbody', rows.map(r => h('tr.clickable', { onclick: () => (location.hash = `#/design-desk/${r.enquiry_id}`) },
        h('td.nowrap', r.enquiry_no), h('td', [r.hospital_name || r.client_name, r.place].filter(Boolean).join(' · ')),
        h('td.num', r.drawings || h('span.muted', '0')), h('td', r.scope_rev ? `Rev ${r.scope_rev}` : h('span.muted', 'not yet')), h('td', pill(r.status), r.problems ? h('span', { style: { color: 'var(--bad)', marginLeft: '6px' }, title: 'Rooms with a design problem' }, `⚠ ${r.problems}`) : null),
        h('td', r.engineer || h('span.muted', 'not given')), h('td.num', r.rooms || ''), h('td.num', r.tr ? `${r.tr} TR` : ''),
        h('td.nowrap', r.updated_at ? `${fmtDate(r.updated_at.slice(0, 10))} · ${r.updated_by || ''}` : r.drawing_at ? `drawing ${fmtDate(String(r.drawing_at).slice(0, 10))}` : '')))))))
      : h('div.empty', tab === 'open' ? 'Nothing waiting for the design team 👍' : 'Nothing here'));
  }
  root.replaceChildren(
    h('div.page-head', h('h1', '📐 Design Desk'), h('div.actions', h('a.btn.primary', { href: '#/design-desk' }, '📥 Enquiry drawings'), h('a.btn', { href: '#/design-desk?view=projects' }, '🏗️ Project drawings'), hasFunction(state.user.role, 'design_rules') ? h('button.btn', { onclick: () => rulesDialog().catch(fail) }, '⚙ Design rules') : null)),
    h('p.muted', 'Every enquiry with a client drawing. The design team checks the rooms, adds the design values (air class, people, equipment, plenum …), sees the air quantities and the heat load, and sends the rooms to the quotation.'),
    tabs, out);
  draw();
}

// ---------------------------------------------------------------- one enquiry
const FIELDS = [
  ['Size', [['length', 'Length', 'ft', 'num'], ['width', 'Width', 'ft', 'num'], ['height', 'Height (false ceiling)', 'ft', 'num'], ['wall_sides', 'Wall sides counted', '4 / 3 / 2 / 1', 'num'], ['slab_height', 'Slab height', 'ft', 'num']]],
  ['Air', [['cls', 'Class of air', '', 'text', ['ISO 5 (CLASS 100)', 'ISO 6 (CLASS 1000)', 'ISO 7 (CLASS 10000)', 'ISO 8 (CLASS 100000)']], ['temp', 'Temperature', '', 'text', ['18C +/-2˚C', '20C +/-2˚C', '21C +/-3˚C', '22C +/-2˚C', '24C +/-2˚C']],
    ['rh', 'Humidity', '', 'text', ['NMT 55', 'NMT 60', '50 +/- 5']], ['pressure', 'Pressure vs next room', '', 'text', ['+15 Pa', '+10 Pa', '+5 Pa', '0', '-5 Pa']],
    ['plenum', 'LAF plenum', '', 'text', ["4' x 6'", "4' x 8'", "6' x 8'", "8' x 10'", "10' x 10'", 'HEPA IN AHU']], ['hepa_area', 'HEPA filtration area', '', 'text'],
    ['hepa_loc', 'HEPA location', '', 'text', ['TERMINAL HEPA FILTER', 'AHU']], ['cfm', 'Supply air', 'cfm (blank = recommended)', 'num'], ['fresh_ach', 'Fresh air', 'air changes / h', 'num']]],
  ['Heat', [['persons', 'People in the room', '', 'num'], ['equip_kw', 'Equipment', 'kW', 'num'], ['light', 'Lighting', 'W / sq ft', 'num'],
    ['above', 'What is above', '', 'text', ['Open terrace (sun-exposed)', 'Another floor (shaded)', 'Plant / AHU room']], ['cooling', 'Cooling', '', 'text', ['DX', 'Chilled water valve', 'DX + Chilled water valve (both)']], ['heater_kw', 'Heater bank', 'kW', 'num']]],
];
const LOAD_NAMES = { people: 'People', lights: 'Lights', equipment: 'Equipment', walls: 'Walls', roof: 'Ceiling / roof', fresh_air: 'Fresh air', fan: 'Fan heat', safety: 'Safety margin' };

export async function designDeskView(root, enquiryId) {
  let d = await api(`/design-desk/${enquiryId}`);
  const edit = d.can_edit;
  let R = d.rules.values;
  const rooms = d.rooms.map(({ calc, ...r }) => r);
  const status = h('span.muted', { style: { alignSelf: 'center' } });
  const body = h('div'), totalsBox = h('div');
  let timer;
  const saveSoon = () => { if (!edit) return; status.textContent = 'Saving…'; clearTimeout(timer); timer = setTimeout(() => save().catch(fail), 800); };
  async function save(extra = {}) {
    clearTimeout(timer);
    d = await api(`/design-desk/${enquiryId}`, { method: 'PUT', body: { rooms, ...extra } });
    status.textContent = `✓ Saved ${new Date().toTimeString().slice(0, 5)}`;
    head();
  }
  window.addEventListener('hashchange', () => { if (timer) { clearTimeout(timer); save().catch(() => {}); } }, { once: true });

  const headBox = h('div');
  function head() {
    const e = d.enquiry;
    const stSel = h('select', { disabled: !edit }, STATUS.map(s => h('option', { value: s, selected: s === d.status }, s)));
    stSel.onchange = busy(() => save({ status: stSel.value }).then(() => toast(stSel.value === 'Ready for quotation' ? 'Sales is told the design is ready' : 'Status saved')));
    const engSel = h('select', { disabled: !edit }, h('option', { value: '' }, '— design engineer —'), d.engineers.map(n => h('option', { value: n, selected: n === d.engineer }, n)));
    engSel.onchange = busy(() => save({ engineer: engSel.value || null }).then(() => toast(engSel.value ? `${engSel.value} is told` : 'Saved')));
    headBox.replaceChildren(
      h('div.page-head', h('h1', `📐 ${e.hospital_name || e.client_name || 'Design'}`), h('div.actions', status,
        h('a.btn', { href: '#/design-desk' }, '‹ All designs'),
        h('a.btn', { href: `#/print/design/${e.id}`, target: '_blank' }, '🖨 Design sheet'),
        d.can_quote ? h('button.btn.primary', { onclick: busy(toQuotation) }, d.quotation ? `➡ Send to quotation ${d.quotation.quote_no}` : '➡ Send to quotation') : null)),
      h('div.toolbar', h('span', h('b', e.enquiry_no), ' · ', [e.client_name, e.place].filter(Boolean).join(' · ')), h('label', 'Status ', stSel), h('label', 'Design engineer ', engSel),
        d.quotation ? h('a', { href: `#/quotation/${d.quotation.id}` }, `🧾 ${d.quotation.quote_no} (${d.quotation.status})`) : null),
      d.rules.confirmed_by ? null : h('div.card', { style: { borderLeft: '4px solid var(--warn)', padding: '8px 12px' } },
        '⚠ The heat-load factors are standard engineering values that the Design Head has not confirmed yet. ',
        hasFunction(state.user.role, 'design_rules') ? h('button.btn.small', { onclick: () => rulesDialog().then(r => { if (r) { R = r.values; d.rules = r; head(); draw(); } }).catch(fail) }, 'Check and confirm the design rules') : 'Ask the Design Head to confirm them (Design Desk → ⚙ Design rules).'),
      drawingsCard());
  }

  // 1 the client's raw drawing (download, mark our scope in AutoCAD) → 2 our scope drawing uploaded here (Rev 1, 2 …)
  // → 3 sizes from the latest scope revision → 4 send to quotation (the revision used is recorded)
  function drawingsCard() {
    const { client, scope, latest } = d.drawings;
    const fileRow = (f, label, isLatest) => h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', margin: '4px 0' } },
      label ? h('b', { style: { minWidth: '64px' } }, label) : null,
      h('span', f.filename), h('span.muted', { style: { fontSize: '12px' } }, `${fmtDate(String(f.at).slice(0, 10))} · ${f.uploaded_by || ''}`),
      isLatest ? h('span', { style: { background: '#15803d', color: '#fff', borderRadius: '10px', padding: '0 7px', fontSize: '11.5px' } }, 'latest – use this') : null,
      h('a.btn.small', { href: `/api/files/${f.id}`, title: 'Download to open in AutoCAD' }, '⬇ Download'),
      h('a.btn.small', { href: `#/plan3d/${f.id}?n=${encodeURIComponent(f.filename)}`, title: 'Open in 3D; 📐 Quantities → Send OT sizes brings the room sizes here' }, '🧊 3D / sizes'));
    const pick = h('input', { type: 'file', accept: '.dwg,.dxf', style: { display: 'none' } });
    pick.onchange = busy(async () => {
      const f = pick.files[0]; if (!f) return;
      const res = await fetch(`/api/design-desk/${enquiryId}/drawing?name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'x-file-type': f.type || 'application/octet-stream' }, body: f });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || 'Upload failed');
      toast(`Scope drawing Rev ${j.rev} saved. Open it in 🧊 3D → 📐 Quantities → Send OT sizes to take its room sizes.`);
      await reload();
    });
    const fromScope = latest && d.sizes_from && d.sizes_from.startsWith(`Scope drawing Rev ${latest.rev}:`);
    return h('div.card', { style: { padding: '10px 12px' } },
      h('div', { style: { fontWeight: 600, color: '#1f4e9a' } }, '1 · Client drawing (raw – the client’s own view)'),
      client.length ? client.map(f => fileRow(f, '', false)) : h('div.muted', 'No drawing from the client yet: sales attaches it on the enquiry.'),
      h('div', { style: { fontWeight: 600, color: '#1f4e9a', marginTop: '10px' } }, '2 · WIESPL scope drawing (marked by the design team in AutoCAD)'),
      scope.length ? scope.map(f => fileRow(f, `Rev ${f.rev}`, f.id === latest?.id)) : h('div.muted', edit ? 'Download the client drawing, mark our scope in AutoCAD, then upload it here.' : 'Not uploaded yet.'),
      edit ? h('div', { style: { marginTop: '6px' } }, pick, h('button.btn.small.primary', { onclick: () => pick.click() }, scope.length ? `⬆ Upload scope drawing Rev ${latest.rev + 1}` : '⬆ Upload our scope drawing (Rev 1)')) : null,
      h('div', { style: { fontWeight: 600, color: '#1f4e9a', marginTop: '10px' } }, '3 · Room sizes'),
      h('div', { style: { fontSize: '13px' } }, d.sizes_from ? `Last taken from ${d.sizes_from}` : 'Not taken from a drawing yet.',
        latest && d.sizes_from && !fromScope ? h('div', { style: { color: 'var(--warn)' } }, `⚠ Not from the latest scope drawing (Rev ${latest.rev}): open Rev ${latest.rev} in 🧊 3D → 📐 Quantities → Send OT sizes.`) : null,
        latest && !d.sizes_from ? h('div', { style: { color: 'var(--warn)' } }, `Open scope Rev ${latest.rev} in 🧊 3D → 📐 Quantities → Send OT sizes.`) : null),
      edit && d.brief_rooms ? h('button.btn.small', { style: { marginTop: '6px' }, onclick: busy(async () => { const r = await api(`/design-desk/${enquiryId}/from-brief`, { method: 'POST' }); toast(`${r.added} room(s) added, ${r.updated} updated from the client's form`); reload(); }) }, `📋 Also take the ${d.brief_rooms} room(s) of the client's detailed form (specialty, people, equipment)`) : null,
      d.sent_drawing ? h('div', { style: { fontSize: '13px', marginTop: '8px' } }, h('b', '4 · Sent to the quotation: '), `${d.sent_drawing} · ${d.sent_at ? fmtDate(d.sent_at.slice(0, 10)) : ''} by ${d.sent_by || ''}`) : null);
  }

  async function reload() { d = await api(`/design-desk/${enquiryId}`); rooms.splice(0, rooms.length, ...d.rooms.map(({ calc, ...r }) => r)); head(); draw(); }

  async function toQuotation() {
    if (timer) await save();
    const ok = await modal('Send the design to the quotation?', h('div', h('p', `${rooms.length} room(s) go to the quotation's Basis of Design: sizes, air class, temperature, humidity, plenum, supply and fresh air, people, equipment, cooling (TR) and heaters.`),
      d.drawings.latest ? h('p', `Design per WIESPL scope drawing Rev ${d.drawings.latest.rev} (${d.drawings.latest.filename}); this is recorded on the quotation.`)
        : h('p', { style: { color: 'var(--warn)' } }, '⚠ No WIESPL scope drawing uploaded: the design would go out on the client’s raw drawing only.'),
      h('p.muted', d.quotation ? `Quotation ${d.quotation.quote_no}: rooms with the same name are updated, new ones added; nothing is removed and no price changes.` : 'No quotation yet: a draft quotation is made for this enquiry.')),
      [{ label: 'Cancel', value: false }, { label: 'Send to quotation', cls: 'primary', value: true }]);
    if (!ok) return;
    const r = await api(`/design-desk/${enquiryId}/to-quotation`, { method: 'POST' });
    toast(`Quotation ${r.quote_no}: ${r.added} room(s) added, ${r.updated} updated · ${r.drawing}`);
    reload();
  }

  const input = (r, [key, label, unit, type, choices], onChange) => {
    const id = `dl-${key}`;
    const el = h('input', { type: type === 'num' ? 'number' : 'text', step: 'any', disabled: !edit, list: choices ? id : null, style: { width: '100%' } });
    el.value = r[key] ?? '';
    if (key === 'cfm') el.placeholder = String(designRoom({ ...r, cfm: '' }, R).recommended_cfm || '');
    if (key === 'fresh_ach') el.placeholder = String(R.fresh_ach);
    if (key === 'light') el.placeholder = String(R.light_wpsf);
    el.oninput = () => { const v = el.value.trim(); if (v === '') delete r[key]; else r[key] = type === 'num' ? Number(v) : v; onChange(); };
    return h('label', { style: { fontSize: '12px' } }, label, unit ? h('span.muted', ` (${unit})`) : null, el, choices ? h('datalist', { id }, choices.map(c => h('option', { value: c }))) : null);
  };

  function roomCard(r, i) {
    const results = h('div');
    const showCalc = () => {
      const c = designRoom(r, R);
      results.replaceChildren(
        h('div', { style: { fontSize: '26px', fontWeight: 700, color: '#1f4e9a' } }, `${c.tr} TR`),
        h('div.muted', { style: { fontSize: '12px' } }, `heat load ${c.tr_heat} TR${c.tr_bod ? ` · WIESPL air-change rule ${c.tr_bod} TR` : ''} → the larger, rounded up to ½ TR`),
        h('table.data', { style: { marginTop: '6px', fontSize: '12.5px' } }, h('tbody',
          [['Supply air', `${fmt(c.cfm)} cfm${!Number(r.cfm) && c.recommended_cfm ? ' (recommended)' : ''}`], ['Air changes', `${c.ach} per hour`], ['Fresh air', `${fmt(c.fresh_cfm)} cfm (${c.fresh_ach} ACPH)`],
            c.laf_cfm ? ['Plenum needs', `${fmt(c.laf_cfm)} cfm at ${R.laf_fpm} ft/min (${c.laf_area} sq ft)`] : null,
            ['Walls / ceiling', `${fmt(c.areas.walls)} / ${fmt(c.areas.ceiling)} sq ft`], ['Coving / flooring', `${fmt(c.areas.coving)} rft / ${fmt(c.areas.flooring)} sq ft`],
            c.bod?.voidFt != null ? ['Above false ceiling', `${c.bod.voidFt} ft`] : null].filter(Boolean).map(([a, b]) => h('tr', h('td', a), h('td.num', b))))),
        h('details', { style: { marginTop: '4px' } }, h('summary', { style: { cursor: 'pointer', fontSize: '12.5px' } }, `Heat load ${fmt(c.btu)} BTU/h`),
          h('table.data', { style: { fontSize: '12px' } }, h('tbody', Object.entries(c.loads).map(([k, v]) => h('tr', h('td', LOAD_NAMES[k] || k), h('td.num', `${fmt(v)} BTU/h`)))))),
        c.checks.length ? h('ul', { style: { margin: '6px 0 0', paddingLeft: '18px', fontSize: '12.5px' } }, c.checks.map(([lvl, t]) => h('li', { style: { color: lvl === 'bad' ? 'var(--bad)' : lvl === 'warn' ? 'var(--warn)' : 'inherit' } }, t))) : h('div', { style: { color: 'var(--ok, #15803d)', fontSize: '12.5px', marginTop: '6px' } }, '✓ No design problems found'));
    };
    const changed = () => { showCalc(); drawTotals(); saveSoon(); };
    const typeSel = h('select', { disabled: !edit }, h('option', { value: '' }, '— room type —'), Object.keys(ROOM_TYPES).map(t => h('option', { value: t, selected: t === r.type }, t)));
    typeSel.onchange = () => {
      const t = typeSel.value; if (!t) return;
      const { ot, ...preset } = ROOM_TYPES[t];
      Object.assign(r, preset, { type: t });
      if (!preset.specialty) delete r.specialty;
      draw(); saveSoon();
    };
    const name = h('input', { disabled: !edit, style: { fontWeight: 700, fontSize: '15px', width: '220px' } }); name.value = r.name || '';
    name.oninput = () => { r.name = name.value; saveSoon(); };
    showCalc();
    return h('div.card', { style: { padding: '10px 12px' } },
      h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '8px' } }, h('span.muted', `${i + 1}.`), name, typeSel,
        r.specialty ? h('span.muted', { style: { fontSize: '12px' } }, `specialty: ${r.specialty}`) : null,
        edit ? h('button.icon-btn', { title: 'Copy this room', style: { marginLeft: 'auto' }, onclick: () => { rooms.splice(i + 1, 0, { ...structuredClone(r), name: `${r.name} (copy)` }); draw(); saveSoon(); } }, '⧉') : null,
        edit ? h('button.icon-btn.del', { title: 'Remove this room', onclick: async () => { if (await modal('Remove this room?', h('p', r.name), [{ label: 'Cancel', value: false }, { label: 'Remove', cls: 'danger solid', value: true }])) { rooms.splice(i, 1); draw(); saveSoon(); } } }, '🗑') : null),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(240px, 1fr)', gap: '14px' }, class: 'dd-grid' },
        h('div', FIELDS.map(([group, fs]) => h('div', { style: { marginBottom: '8px' } }, h('div', { style: { fontWeight: 600, fontSize: '12px', color: '#1f4e9a', margin: '2px 0' } }, group),
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: '6px 10px' } }, fs.map(f => input(r, f, changed))))),
          (() => { const n = h('textarea', { rows: 2, disabled: !edit, placeholder: 'Notes for this room (shown on the design sheet)', style: { width: '100%' } }); n.value = r.notes || ''; n.oninput = () => { r.notes = n.value; saveSoon(); }; return n; })()),
        h('div', { style: { borderLeft: '1px solid var(--border)', paddingLeft: '12px' } }, results)));
  }

  function drawTotals() {
    const cs = rooms.map(r => designRoom(r, R));
    totalsBox.replaceChildren(rooms.length ? h('div.kpis',
      h('div.kpi', h('div.label', 'Rooms'), h('div.value', rooms.length)),
      h('div.kpi', h('div.label', 'Cooling'), h('div.value', `${cs.reduce((s, c) => s + c.tr, 0)} TR`)),
      h('div.kpi', h('div.label', 'Supply air'), h('div.value', `${fmt(cs.reduce((s, c) => s + c.cfm, 0))} cfm`)),
      h('div.kpi', h('div.label', 'Fresh air'), h('div.value', `${fmt(cs.reduce((s, c) => s + c.fresh_cfm, 0))} cfm`)),
      h('div.kpi', h('div.label', 'Problems'), h('div.value', { style: { color: cs.some(c => c.checks.some(x => x[0] === 'bad')) ? 'var(--bad)' : '' } }, cs.reduce((s, c) => s + c.checks.filter(x => x[0] === 'bad').length, 0)))) : null);
  }

  function draw() {
    const addSel = h('select', h('option', { value: '' }, '+ Add a room…'), Object.keys(ROOM_TYPES).map(t => h('option', { value: t }, t)));
    addSel.onchange = () => {
      const t = addSel.value; if (!t) return;
      const { ot, ...preset } = ROOM_TYPES[t];
      rooms.push({ name: `${t.replace(/ \(.*\)$/, '')} ${rooms.filter(r => r.type === t).length + 1}`, type: t, height: 10, ...preset });
      draw(); saveSoon();
    };
    const notes = h('textarea', { rows: 3, disabled: !edit, placeholder: 'Design notes for sales / the client (AHU location, site constraints, what is in the client scope …)', style: { width: '100%' } });
    notes.value = d.notes || '';
    notes.oninput = () => { d.notes = notes.value; clearTimeout(timer); status.textContent = 'Saving…'; timer = setTimeout(() => save({ notes: d.notes }).catch(fail), 800); };
    body.replaceChildren(totalsBox, ...rooms.map(roomCard),
      rooms.length ? null : h('div.empty', 'No rooms yet. Send the room sizes from the drawing (🧊 3D → 📐 Quantities), take them from the client’s form, or add a room here.'),
      edit ? h('div.toolbar', addSel) : null,
      h('div.card', { style: { padding: '10px 12px' } }, h('b', 'Design notes'), notes));
    drawTotals();
  }

  root.replaceChildren(headBox, body,
    h('style', '@media (max-width: 800px) { .dd-grid { grid-template-columns: 1fr !important; } .dd-grid > div:last-child { border-left: 0 !important; padding-left: 0 !important; } }'));
  head(); draw();
}

// ---------------------------------------------------------------- design rules (Design Head)
export async function rulesDialog() {
  const cur = await api('/design-desk/rules');
  const vals = { ...cur.values };
  const form = h('div', DESIGN_RULES.map(([k, label, unit, def, note]) => k === 'h' ? h('h3', { style: { margin: '12px 0 4px', fontSize: '14px' } }, label)
    : h('label', { style: { display: 'grid', gridTemplateColumns: '1fr 110px', gap: '8px', alignItems: 'center', fontSize: '13px', margin: '3px 0' } },
      h('span', label, h('span.muted', ` (${unit})`), note ? h('div.muted', { style: { fontSize: '11px' } }, `${note} · standard ${def}`) : h('div.muted', { style: { fontSize: '11px' } }, `standard ${def}`)),
      (() => { const el = h('input', { type: 'number', step: 'any' }); el.value = vals[k]; el.oninput = () => { vals[k] = el.value; }; return el; })())));
  const ok = await modal('⚙ Design rules', h('div', { style: { maxHeight: '65vh', overflow: 'auto' } },
    h('p.muted', cur.confirmed_by ? `Confirmed by ${cur.confirmed_by} on ${fmtDate(String(cur.confirmed_at).slice(0, 10))}.` : 'Not confirmed yet: these are standard engineering values. Check each against how WIESPL designs, then save.'), form),
    [{ label: 'Cancel', value: false }, { label: 'Save and confirm', cls: 'primary', value: true }], { wide: true });
  if (!ok) return null;
  const r = await api('/design-desk/rules', { method: 'PUT', body: { values: rulesOf({ values: vals }) } });
  toast('Design rules saved and confirmed');
  return r;
}
