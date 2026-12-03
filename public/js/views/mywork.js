// 🗓️ My work: everybody enters what they did and for what; "Everyone's work" shows it to those who may see it.
// Server: server/mywork.js. The same list is used for the daily progress of a site (views/sitematerial.js).
import { h, api, toast, fail, busy, fmtDate, confirmBox, setHashQuery } from '../ui.js';
import { itemPicker } from './form.js';

const qs = () => Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));
const field = (label, el, hint) => h('label', label, hint ? h('span.hint', hint) : null, el);
const addDays = (d, n) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return x.toLocaleString('sv-SE').slice(0, 10); };
const forWhat = r => (r.project_id ? [r.project_no, r.project].filter(Boolean).join(' · ') : r.order_no || r.for_text || '');

// One piece of work, as a block that fits a phone.
export function workCard(r, { project = true, buttons = null } = {}) {
  return h('div', { style: { borderBottom: '1px solid var(--border)', padding: '10px 2px' } },
    h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'baseline' } }, r.person ? h('b', r.person) : null, r.department && r.person ? h('span.muted', { style: { fontSize: '12px' } }, r.department) : null,
      project && forWhat(r) ? h('span', { style: { fontWeight: 600, color: 'var(--primary)' } }, forWhat(r)) : null, buttons ? h('span', { style: { marginLeft: 'auto' } }, buttons) : null),
    h('div', { style: { whiteSpace: 'pre-wrap', margin: '3px 0' } }, r.work),
    h('div.muted', { style: { fontSize: '12.5px' } }, [r.done != null ? `${r.done} ${r.uom || ''}`.trim() : null, r.hours ? `${r.hours} h` : null, r.people ? `${r.people} people` : null, r.progress != null ? `site ${r.progress}% done` : null, r.remark,
      r.source !== 'own' ? `entered by ${r.created_by || 'the in-charge'}` : null].filter(Boolean).join(' · ')),
    r.problem ? h('div', { style: { color: 'var(--bad)', marginTop: '3px' } }, `⚠ ${r.problem}`) : null,
    r.photos?.length ? h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '6px' } }, r.photos.map(p => h('a', { href: `/api/my-work/photo/${p.id}`, target: '_blank', title: p.name }, h('img', { src: `/api/my-work/photo/${p.id}`, alt: p.name, loading: 'lazy', style: { width: '84px', height: '84px', objectFit: 'cover', borderRadius: '6px', border: '1px solid var(--border)' } })))) : null);
}

export async function myWorkView(root) {
  const p = qs();
  const tab = p.tab === 'all' ? 'all' : 'mine', body = h('div');
  const go = t => { location.hash = t === 'all' ? '#/my-work?tab=all' : '#/my-work'; };
  root.replaceChildren(h('div.page-head', h('h1', '🗓️ My work')), h('div.tabs.wrap', [['mine', '✍️ My day'], ['all', '👥 Everyone’s work']].map(([k, l]) => h('button', { class: k === tab ? 'active' : '', onclick: () => go(k) }, l))), body);
  try { await (tab === 'all' ? allWork(body, p) : myDay(body, p)); } catch (e) { body.replaceChildren(h('div.card', h('p', e.message))); }
}

async function myDay(body, p) {
  let d = await api(`/my-work${p.date ? `?date=${encodeURIComponent(p.date)}` : ''}`);
  let cur = {}, keep = { project_id: Number(p.project) || d.projects.find(x => x.mine)?.id || null };
  const blank = () => { cur = { project_id: keep.project_id, order_id: keep.order_id, for_text: keep.for_text, uom: '' }; };
  blank();
  const load = async date => { d = await api(`/my-work?date=${date}`); setHashQuery(date === d.today ? '' : `date=${date}`); draw(); };

  function draw() {
    const date = h('input', { type: 'date', value: d.date, min: d.min_date, max: d.today, style: { width: 'auto' }, 'aria-label': 'Date', onchange: () => { if (date.value) load(date.value).catch(fail); } });
    const total = d.entries.reduce((a, e) => a + (Number(e.hours) || 0), 0);
    const editable = d.date >= d.min_date;
    body.replaceChildren(
      h('div.toolbar', h('button.btn', { title: 'The day before', disabled: d.date <= d.min_date, onclick: () => load(addDays(d.date, -1)).catch(fail) }, '◀'), date, h('button.btn', { title: 'The day after', disabled: d.date >= d.today, onclick: () => load(addDays(d.date, 1)).catch(fail) }, '▶'),
        h('b', d.date === d.today ? 'Today' : fmtDate(d.date)), d.site ? h('a.btn', { href: '#/site-material', style: { marginLeft: 'auto' } }, '📦 Site store') : null),
      editable ? form() : '',
      h('div.card', h('h2', `Entered for ${d.date === d.today ? 'today' : fmtDate(d.date)}${total ? ` · ${Math.round(total * 10) / 10} h` : ''}`),
        d.entries.length ? d.entries.map(e => workCard({ ...e, person: null }, { buttons: e.source === 'own' && editable ? [
          h('button.icon-btn', { type: 'button', title: 'Change', onclick: () => { cur = { ...e }; draw(); window.scrollTo({ top: 0, behavior: 'smooth' }); } }, '✏️'),
          h('button.icon-btn.del', { type: 'button', title: 'Delete', onclick: busy(async () => { if (!(await confirmBox('Delete this entry?', 'Delete'))) return; await api(`/my-work/${e.id}`, { method: 'DELETE' }); if (cur.id === e.id) blank(); await load(d.date); }) }, '🗑')] : null }))
          : h('p.muted', 'Nothing entered yet.')));
  }

  function form() {
    const set = (k, el) => { el.value = cur[k] ?? ''; el.oninput = el.onchange = () => { cur[k] = el.value; }; return el; };
    const num = (k, a = {}) => set(k, h('input', { type: 'number', min: 0, step: 'any', inputMode: 'decimal', ...a }));
    const OTHER = 'other';
    const list = [...d.projects.map(x => ({ id: `p${x.id}`, label: x.label })), ...d.orders.map(x => ({ id: `o${x.id}`, label: `Production order ${x.label}` })), { id: OTHER, label: 'Something else (office, factory, service …)' }];
    const value = cur.project_id ? `p${cur.project_id}` : cur.order_id ? `o${cur.order_id}` : cur.for_text != null ? OTHER : null;
    const pick = itemPicker(list, value, { onPick: id => { Object.assign(cur, { project_id: id?.[0] === 'p' ? Number(id.slice(1)) : null, order_id: id && id !== OTHER && id[0] === 'o' ? Number(id.slice(1)) : null, for_text: id === OTHER ? cur.for_text || '' : null }); cur.progress = null; draw(); } });
    (pick.matches('input') ? pick : pick.querySelector('input')).placeholder = 'Project, hospital or number…';
    const proj = d.projects.find(x => x.id === cur.project_id);
    const photos = h('input', { type: 'file', accept: 'image/*', multiple: true });
    const save = busy(async () => {
      const files = [...photos.files];
      const r = await api('/my-work', { method: 'POST', body: { ...cur, date: d.date } });
      cur.id = r.id; // a photo that fails must not enter the work twice
      for (const f of files) {
        const x = await fetch(`/api/my-work/${r.id}/photo?name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'x-file-type': f.type || 'image/jpeg' }, body: f });
        if (!x.ok) { await load(d.date); throw new Error(`The work is saved, but not the photo ${f.name}: ${(await x.json().catch(() => ({}))).error || 'try again'}`); }
      }
      keep = { project_id: cur.project_id, order_id: cur.order_id, for_text: cur.for_text };
      blank();
      toast('Saved');
      await load(d.date);
    });
    return h('div.card', h('h2', cur.id ? 'Change this entry' : 'What did you do?'),
      h('div.form-grid',
        h('div', { style: { gridColumn: '1 / -1', display: 'grid', gap: '4px' } }, field('For which project or work *', pick)),
        value === OTHER ? field('For what *', set('for_text', h('input', { placeholder: 'e.g. Office, Factory, AMC visit', maxlength: 120 }))) : null,
        h('label', { style: { gridColumn: '1 / -1' } }, 'Work done *', set('work', h('textarea', { rows: 3, maxlength: 500, placeholder: 'e.g. Ceiling panels fixed in OT 2' })),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '6px' } }, d.works.slice(0, 10).map(w => h('button.btn.small', { type: 'button', onclick: () => { cur.work = cur.work?.trim() ? `${cur.work.trim()}, ${w}` : w; draw(); } }, w)))),
        field('Quantity done', num('done')), field('Unit', set('uom', h('input', { list: 'mw-uom', placeholder: d.uom, maxlength: 20 }))), field('Hours', num('hours', { max: 24 })),
        d.site ? field('People at site', num('people')) : null,
        proj?.can_progress ? field('Site work done so far (%)', num('progress', { max: 100 }), proj.progress != null ? `last: ${proj.progress}%` : null) : null,
        h('label', { style: { gridColumn: '1 / -1' } }, 'Stuck or needed', h('span.hint', cur.project_id ? 'the project’s engineer and the Projects head are told' : 'leave blank if all is well'), set('problem', h('input', { maxlength: 500, placeholder: 'e.g. Waiting for the client’s power supply' }))),
        field('Photos', photos)),
      h('datalist', { id: 'mw-uom' }, ['Nos', 'Sq. Ft', 'Sq. Mtr', 'Rmt', 'Mtr', 'Kg', 'Panels', 'Points', 'Drawings', 'Calls', 'Visits'].map(x => h('option', { value: x }))),
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '12px' } }, h('button.btn.primary', { onclick: save }, cur.id ? '💾 Save the change' : '💾 Save'),
        cur.id ? h('button.btn', { onclick: () => { blank(); draw(); } }, 'Cancel') : null,
        d.site && cur.project_id ? h('a.btn', { href: `#/site-material/${cur.project_id}?tab=store` }, '📦 Material used at this site') : null));
  }
  draw();
}

async function allWork(body, p) {
  const today = new Date().toLocaleString('sv-SE').slice(0, 10);
  const f = { from: h('input', { type: 'date', value: p.from || today, 'aria-label': 'From' }), to: h('input', { type: 'date', value: p.to || today, 'aria-label': 'To' }), q: h('input.grow', { type: 'search', placeholder: 'Search a person, project or work…', value: p.q || '' }),
    department: h('select', { 'aria-label': 'Department', style: { width: 'auto' } }, h('option', { value: '' }, 'All departments')), stuck: h('select', { 'aria-label': 'Which work', style: { width: 'auto' } }, h('option', { value: '' }, 'All work'), h('option', { value: '1' }, 'Stuck only')) };
  const out = h('div');
  const day = n => { f.from.value = f.to.value = addDays(f.from.value || today, n); load(); };
  async function load() {
    try {
      const query = new URLSearchParams(Object.entries(f).map(([k, el]) => [k, el.value]).filter(([, v]) => v));
      setHashQuery(`tab=all&${query}`);
      const d = await api(`/my-work/all?${query}`);
      const had = f.department.value;
      f.department.replaceChildren(h('option', { value: '' }, 'All departments'), ...d.departments.map(x => h('option', { value: x, selected: x === had }, x)));
      f.department.style.display = d.departments.length ? '' : 'none';
      const days = new Map();
      for (const r of d.rows) { if (!days.has(r.date)) days.set(r.date, []); days.get(r.date).push(r); }
      out.replaceChildren(
        h('p.muted', { all: 'You see the work of everybody.', projects: 'You see your own work and all work done on projects.', department: 'You see your own work and your department’s.', own: 'You see your own work.' }[d.sees]),
        d.missing?.length ? h('details.card', h('summary', h('b', `${d.missing.length} people have entered nothing for ${fmtDate(d.from)}`)), h('p', d.missing.map(m => m.name).join(', '))) : null,
        days.size ? [...days].map(([date, rows]) => h('div.card', h('h2', `${fmtDate(date)} · ${rows.length} entr${rows.length === 1 ? 'y' : 'ies'}`), rows.map(r => workCard(r)))) : h('div.empty', 'No work entered for these days.'));
    } catch (e) { fail(e); }
  }
  let timer;
  for (const el of Object.values(f)) el.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 300); });
  body.replaceChildren(h('div.toolbar', h('button.btn', { title: 'The day before', onclick: () => day(-1) }, '◀'), h('button.btn', { onclick: () => { f.from.value = f.to.value = today; load(); } }, 'Today'), h('button.btn', { title: 'The day after', onclick: () => day(1) }, '▶'), h('span.muted', 'From'), f.from, h('span.muted', 'to'), f.to,
    h('button.btn', { onclick: () => window.print() }, '🖨 Print')), h('div.toolbar', f.q, f.department, f.stuck), out);
  await load();
}
