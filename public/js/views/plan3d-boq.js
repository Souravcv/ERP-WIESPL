// Tentative ducting BOQ in the CAD drawing viewer (owner's task, Dec 2026): duct sizes and runs read from the drawing
// (public/js/duct-boq.js), shown as WIESPL's ducting BOQ sheet (perimeter, length + 180 mm, sq.m, gauge), every cell
// editable (risers and drops are not in a plan), saved with the drawing and downloaded as Excel.
import { h, api, toast, fail, modal } from '../ui.js';
import { KINDS, GAUGES, SQFT, calc, totals, takeoff } from '../duct-boq.js';

const fmt = (v, d = 2) => (Number(v) || 0).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
// items the drawing rarely shows but every ducting BOQ has (WIESPL's sheet: diffusers, dampers, canvas)
const QUICK = [['Linear slot diffuser 100 dia', 'Nos'], ['Linear slot diffuser 125 dia', 'Nos'], ['Volume control damper', 'Nos'], ['Canvas connection', 'Nos'],
  ['Duct insulation (nitrile 13 mm)', 'Sq.m'], ['Duct supports / hangers', 'Nos']];

// plan: the read drawing; area: the drawing area on screen (or null); meta: /files/:id/meta
export async function ductBoqDialog({ plan, area, meta }) {
  const fileId = meta?.id;
  if (!fileId) throw new Error('This drawing is not attached to a record');
  const canSave = !!meta.canWrite;
  const saved = (await api(`/files/${fileId}/boq`).catch(() => null))?.boq;
  const fresh = () => takeoff(plan, area);
  let first = saved ? null : fresh();
  const b = saved || { title: `${meta.place || meta.filename.replace(/\.(dwg|dxf)$/i, '')} – tentative ducting BOQ`, ducts: first.ducts, items: first.items };
  let notes = first?.notes || [`Saved on ${saved.saved_at}. "Read the drawing again" starts over from the drawing.`];
  let dirty = !saved;

  const title = h('input', { value: b.title, style: { width: '100%' }, oninput: e => { b.title = e.target.value; dirty = true; } });
  const noteBox = h('ul.muted', { style: { margin: '4px 0 8px 18px', fontSize: '12px' } });
  const ductTable = h('div.table-wrap'), sumBox = h('div'), itemTable = h('div.table-wrap');

  const cell = (r, k, { type = 'number', width = '72px', step = 'any' } = {}) => h('input', {
    type, value: r[k] ?? '', step, style: { width }, oninput: e => { r[k] = type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value; dirty = true; refigure(); },
  });
  let figs = [];
  function refigure() {
    // only the figures change while typing (the inputs keep their focus)
    b.ducts.forEach((r, i) => { const c = calc(r), f = figs[i]; if (!f) return; f.peri.textContent = c.peri ? fmt(c.peri, 0) : ''; f.sqm.textContent = c.sqm ? fmt(c.sqm, 3) : ''; f.gauge.textContent = c.gauge; });
    const t = totals(b.ducts);
    sumBox.replaceChildren(h('div.toolbar', { style: { gap: '18px', flexWrap: 'wrap', margin: '6px 0' } },
      h('b', `Total ${fmt(t.sqm, 2)} sq.m · ${fmt(t.sqft, 0)} sq.ft`),
      ...GAUGES.map(g => (t.byGauge[g[1]] ? h('span', `${g[1]}: ${fmt(t.byGauge[g[1]], 2)} sq.m (${fmt(t.byGauge[g[1]] * SQFT, 0)} sq.ft)`) : null)),
      ...Object.keys(KINDS).map(k => (t.byKind[k] ? h('span.muted', `${k} ${fmt(t.byKind[k], 2)} sq.m`) : null))));
  }
  function drawDucts() {
    figs = [];
    const rows = b.ducts.map((r, i) => {
      const f = { peri: h('td.num'), sqm: h('td.num'), gauge: h('td') }; figs.push(f);
      return h('tr', { style: r.on === false ? { opacity: 0.55 } : null },
        h('td', h('input', { type: 'checkbox', checked: r.on !== false, title: 'Count this row', onchange: e => { r.on = e.target.checked; dirty = true; drawDucts(); } })),
        h('td', i + 1),
        h('td', cell(r, 'loc', { type: 'text', width: '80px' })),
        h('td', h('select', { style: { width: '74px', minWidth: '74px' }, onchange: e => { r.kind = e.target.value; dirty = true; refigure(); } }, Object.entries(KINDS).map(([k, n]) => h('option', { value: k, selected: r.kind === k, title: n }, k)))),
        h('td', cell(r, 'w', { width: '64px' })), h('td', cell(r, 'h', { width: '64px' })),
        h('td', cell(r, 'len', { width: '84px', step: 100 })), h('td', cell(r, 'qty', { width: '48px', step: 1 })),
        h('td', cell(r, 'cfm', { width: '70px' })),
        f.peri, f.sqm, f.gauge,
        h('td', { title: r.src === 'drawing' ? 'Read from the drawing' : r.src || 'Typed by hand' }, r.src === 'drawing' ? '📐' : r.src ? '⚠️' : '✍️'),
        h('td', h('button.btn.small', { type: 'button', title: 'Remove this row', onclick: () => { b.ducts.splice(i, 1); dirty = true; drawDucts(); } }, '✕')));
    });
    ductTable.replaceChildren(h('table.data',
      h('thead', h('tr', ['', 'Sr', 'Location', 'Type', 'Width mm', 'Height mm', 'Length mm', 'Qty', 'CFM', 'Perimeter', 'Sq.m', 'Gauge', 'From', ''].map(x => h('th', x)))),
      h('tbody', rows)));
    refigure();
  }
  function drawItems() {
    itemTable.replaceChildren(h('table.data',
      h('thead', h('tr', ['Sr', 'Item', 'Unit', 'Qty', 'From', ''].map(x => h('th', x)))),
      h('tbody', b.items.map((r, i) => h('tr',
        h('td', i + 1), h('td', cell(r, 'name', { type: 'text', width: '260px' })), h('td', cell(r, 'unit', { type: 'text', width: '60px' })), h('td', cell(r, 'qty', { width: '70px' })),
        h('td.muted', { style: { fontSize: '11px' } }, r.src === 'drawing' ? '📐 drawing' : 'by hand'),
        h('td', h('button.btn.small', { type: 'button', onclick: () => { b.items.splice(i, 1); dirty = true; drawItems(); } }, '✕')))))));
  }
  const drawNotes = () => noteBox.replaceChildren(...notes.map(n => h('li', n)));

  const addDuct = () => { const last = b.ducts.at(-1); b.ducts.push({ loc: last?.loc || '', kind: last?.kind || 'SAD', w: '', h: '', len: '', qty: 1, cfm: '', on: true, src: '' }); dirty = true; drawDucts(); ductTable.querySelector('tbody tr:last-child input[type=number]')?.focus(); };
  // "+ Add an item…": a usual one, or an empty row ("Other item"); the quantity box gets the focus
  const quick = h('select', { onchange: e => {
    const v = e.target.value; e.target.value = ''; if (v === '') return;
    const q = QUICK[Number(v)] || ['', 'Nos'];
    b.items.push({ name: q[0], unit: q[1], qty: '', src: '' }); dirty = true; drawItems();
    itemTable.querySelector(`tbody tr:last-child input${q[0] ? '[type=number]' : ''}`)?.focus();
  } }, h('option', { value: '' }, '+ Add an item…'), QUICK.map((q, i) => h('option', { value: i }, q[0])), h('option', { value: 'other' }, 'Other item'));

  const reread = async () => {
    if (!await modal('Read the drawing again?', h('p', 'The table is filled again from the drawing. Rows and items you typed or changed are replaced.'), [{ label: 'Cancel', value: false }, { label: '↻ Read again', cls: 'primary', value: true }])) return;
    first = fresh(); b.ducts = first.ducts; b.items = first.items; notes = first.notes; dirty = true; drawNotes(); drawDucts(); drawItems();
  };
  const save = async () => { const r = await api(`/files/${fileId}/boq`, { method: 'PUT', body: { boq: b } }); dirty = false; toast(`BOQ saved with the drawing (${r.boq.saved_at})`); };
  const excel = async () => {
    const res = await fetch(`/api/files/${fileId}/boq.xlsx`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ boq: b }) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Excel failed (${res.status})`);
    const url = URL.createObjectURL(await res.blob());
    const a = h('a', { href: url, download: `Tentative BOQ - ${(meta.place || meta.filename).replace(/\.(dwg|dxf)$/i, '').replace(/[\\/:*?"<>|]+/g, '_')}.xlsx` });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  drawNotes(); drawDucts(); drawItems();
  const r = await modal('🌀 Tentative BOQ – ducting', h('div.grid',
    h('p.muted', 'Duct sizes from the labels in the drawing ("600X350 SAD", "350x300 RAD") and their runs from the duct layers. Sq.m = perimeter × (length + 180 mm) × qty; gauge by the larger side (up to 750 mm 24 G, to 1500 22 G, to 2250 20 G, above 18 G). Every cell can be changed: add risers and drops, which a plan does not show.'),
    h('label', 'Title ', title),
    noteBox,
    h('div.toolbar', h('button.btn.small', { type: 'button', onclick: addDuct }, '+ Duct row'), h('button.btn.small', { type: 'button', onclick: () => reread().catch(fail) }, '↻ Read the drawing again')),
    ductTable, sumBox,
    h('h3', { style: { marginTop: '10px' } }, 'Other items'),
    itemTable, h('div.toolbar', quick)),
  [
    { label: '⬇ Excel', action: async () => { await excel(); return false; } },
    canSave ? { label: '💾 Save', cls: 'primary', action: async () => { await save(); return false; } } : null,
    { label: 'Close', value: 'close' },
  ].filter(Boolean), { wide: true });
  if (r === 'close' && dirty && canSave && await modal('Save the BOQ?', h('p', 'The BOQ has changes that are not saved with the drawing.'), [{ label: 'No', value: false }, { label: '💾 Save', cls: 'primary', value: true }])) await save().catch(fail);
}
