// 📋 The details of one OT in the CAD drawing's 3D (otrecord.js): size, shape, main door, North, the items on each
// wall and on the ceiling. Filled in first from the drawing; a person corrects it and ticks "Checked", and from then
// on the 3D and the client film follow it instead of guessing from the drawing's lines.
import { h, state } from '../ui.js';
import { cleanRecord, drawingChanged, wallLines, wallSheet, PLAN_SIDES, WALLS, AT, SHAPES, ITEMS, DOORS, DOOR_SIZES, LAF, LIGHTS, PENDANT_SURGEON, PENDANT_ANAES } from '../otrecord.js';

const SOURCE = { label: 'the size written in the drawing’s label', walls: 'the walls found in the drawing', guess: 'a guess around the label (no walls found: please measure)', drawing: 'the drawing', form: 'typed in' };
const today = () => new Date().toISOString().slice(0, 10);

// rec: the record to show (a guess or the saved one); drawn: { w, d } as the drawing gives it now
// on: { canSave, save(rec), all(rec), count } → resolves when closed
export function otDetailsDialog(rec0, drawn, on = {}) {
  return new Promise(resolve => {
    const r = JSON.parse(JSON.stringify(rec0)), ro = !on.canSave;
    const field = (label, input, hint) => h('label.p3-ff', h('span', label), input, hint ? h('small.muted', hint) : null);
    const sel = (list, val, set, attrs = {}) => { const s = h('select', { disabled: ro, ...attrs, onchange: e => { set(e.target.value); draw(); } }, list.map(x => (Array.isArray(x) ? x : [x, x])).map(([v, l]) => h('option', { value: v, ...(String(v) === String(val) ? { selected: true } : {}) }, l))); return s; };
    const num = (val, set, min, max) => h('input', { type: 'number', step: 0.01, min, max, value: val ?? '', disabled: ro, style: { width: '90px' }, onchange: e => { set(Number(e.target.value)); draw(); } });
    const body = h('div.p3-otform'), msg = h('div');
    const back = h('div.modal-back', { style: { zIndex: 80 }, onclick: e => e.target === back && close() },
      h('div.modal.wide', h('h2', `📋 ${r.name}: OT details`), body, msg,
        h('div.foot',
          h('button.btn', { type: 'button', title: 'Each wall drawn flat with its doors and items, to print or save as PDF', onclick: () => printSheet() }, '🖨 Wall sheet'),
          !ro && on.all && on.count > 1 ? h('button.btn', { type: 'button', title: 'Door, North, items and ceiling to every OT of this drawing; each keeps its own name and size', onclick: () => done('all') }, `Same items for all ${on.count} OTs`) : null,
          h('button.btn', { type: 'button', onclick: () => close() }, ro ? 'Close' : 'Cancel'),
          ro ? null : h('button.btn.primary', { type: 'button', onclick: () => done('save') }, 'Save'))));
    (document.fullscreenElement || document.body).append(back);
    const esc = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc);
    function close(v = null) { back.remove(); document.removeEventListener('keydown', esc); resolve(v); }
    // the wall sheet in a window of its own, to print (A4 landscape)
    function printSheet() {
      const rec = cleanRecord(r) || r, win = window.open('', '_blank');
      if (!win) { msg.replaceChildren(h('p.error', 'The browser blocked the new window: allow pop-ups for the CRM and try again.')); return; }
      win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${rec.name.replace(/</g, '')} · wall sheet</title><style>@page { size: A4 landscape; margin: 10mm } body { font: 13px "Segoe UI", system-ui, sans-serif; color: #222; margin: 16px } h2 { margin: 0 0 4px } p { margin: 2px 0 } .ws-wall { break-inside: avoid; margin-top: 12px } .ws-wall h3 { margin: 6px 0 2px; font-size: 14px } svg text { font-family: "Segoe UI", sans-serif }</style></head><body>${wallSheet(rec)}<script>setTimeout(() => print(), 300)<\/script></body></html>`);
      win.document.close();
    }
    function done(how) {
      const clean = cleanRecord({ ...r, source: r.source || 'form' });
      if (!clean) { msg.replaceChildren(h('p.error', 'Give the length and width (1–30 m) first.')); return; }
      if (clean.checked && !rec0.checked) { clean.checked_by = state.user?.name || ''; clean.checked_at = today(); }
      if (!clean.checked) { clean.checked_by = ''; clean.checked_at = ''; }
      (how === 'all' ? on.all : on.save)?.(clean);
      close(clean);
    }

    function draw() {
      const changed = drawingChanged(r, drawn?.w, drawn?.d);
      const itemRow = (x, i) => h('div.p3-itemrow',
        sel(ITEMS, x.k, v => { x.k = v; }), sel(WALLS, x.wall, v => { x.wall = Number(v); }), sel(AT, x.at, v => { x.at = v; }),
        ro ? null : h('button.btn.small', { type: 'button', title: 'Remove', 'aria-label': 'Remove', onclick: () => { r.items.splice(i, 1); draw(); } }, '×'));
      const doorRow = (x, i) => h('div.p3-itemrow',
        sel(WALLS, x.wall, v => { x.wall = Number(v); }), sel(AT, x.at, v => { x.at = v; }), sel(DOORS, x.type, v => { x.type = v; }),
        h('input', { placeholder: 'To (e.g. scrub)', value: x.to || '', disabled: ro, style: { width: '120px' }, onchange: e => { x.to = e.target.value; } }),
        ro ? null : h('button.btn.small', { type: 'button', title: 'Remove', 'aria-label': 'Remove', onclick: () => { r.doors.splice(i, 1); draw(); } }, '×'));
      body.replaceChildren(
        h('p.muted', `Walls are numbered as seen standing at the main door, looking in: 1 = the door wall, 2 = left, 3 = facing the door, 4 = right. Filled in from ${SOURCE[r.source] || 'the drawing'}; correct what is wrong and tick Checked. Once checked, the 3D and the client film follow these details.`),
        changed ? h('p.p3-warnline', `⚠ ${changed} Check the size.`) : null,
        h('div.p3-ffgrid',
          field('Length (m)', num(r.length, v => { r.length = v; }, 1, 30), 'left to right on the plan'), field('Width (m)', num(r.width, v => { r.width = v; }, 1, 30), 'top to bottom on the plan'),
          field('Height, finished ceiling (m)', num(r.height, v => { r.height = v; }, 2, 6)),
          field('Shape', sel(SHAPES, r.shape, v => { r.shape = v; })),
          r.shape !== 'rect' ? field('Shape details', h('input', { value: r.shape_note || '', disabled: ro, placeholder: 'e.g. corner 1.2 × 1.2 m cut at wall 3 / 4', onchange: e => { r.shape_note = e.target.value; } })) : null,
          field('North is', sel([[0, 'Not known'], ...WALLS], r.north, v => { r.north = Number(v); })),
          field('The door wall is at the', sel(PLAN_SIDES, r.side || 'bottom', v => { r.side = v; }), 'as the plan is drawn: walls 2, 3, 4 follow clockwise')),
        h('h3', 'Main door (on wall 1)'),
        h('div.p3-ffgrid',
          field('Position', sel(AT, r.door.at, v => { r.door.at = v; })), field('Type', sel(DOORS, r.door.type, v => { r.door.type = v; })),
          field('Size', sel(DOOR_SIZES, r.door.size, v => { r.door.size = v; }))),
        h('h3', 'Other doors'),
        r.doors.length ? r.doors.map(doorRow) : h('p.muted', 'None.'),
        ro ? null : h('button.btn.small', { type: 'button', onclick: () => { r.doors.push({ wall: 4, at: 'middle', type: 'swing', to: '' }); draw(); } }, '+ Add a door'),
        h('h3', 'On the walls'),
        r.items.length ? r.items.map(itemRow) : h('p.muted', 'Nothing on the walls.'),
        ro ? null : h('button.btn.small', { type: 'button', onclick: () => { r.items.push({ k: 'passbox', wall: 2, at: 'middle' }); draw(); } }, '+ Add an item'),
        h('h3', 'On the ceiling'),
        h('div.p3-ffgrid',
          field('Laminar flow plenum', sel([['', 'As drawn / WIESPL standard'], ...LAF.map(x => [x, x])], r.ceiling.laf, v => { r.ceiling.laf = v; })),
          field('OT light', sel(LIGHTS, r.ceiling.light, v => { r.ceiling.light = v; })),
          field("Surgeon's pendant", sel(PENDANT_SURGEON, r.ceiling.pendant_surgeon, v => { r.ceiling.pendant_surgeon = v; })),
          field('Anaesthesia pendant', sel(PENDANT_ANAES, r.ceiling.pendant_anaes, v => { r.ceiling.pendant_anaes = v; })),
          h('label.p3-check', h('input', { type: 'checkbox', disabled: ro, ...(r.ceiling.risers !== false ? { checked: true } : {}), onchange: e => { r.ceiling.risers = e.target.checked; } }), ' Return-air risers in the corners')),
        h('h3', 'Wall by wall'),
        h('ul.p3-walllist', wallLines(cleanRecord(r) || r).map(t => h('li', t))),
        h('label.p3-check.p3-checked', h('input', { type: 'checkbox', disabled: ro, ...(r.checked ? { checked: true } : {}), onchange: e => { r.checked = e.target.checked; draw(); } }),
          h('b', ' Checked: these details are right'), r.checked && r.checked_by ? h('small.muted', ` · ${r.checked_by}, ${r.checked_at}`) : null),
        ro ? h('p.muted', 'View only: your login cannot change these.') : null);
    }
    draw();
  });
}
