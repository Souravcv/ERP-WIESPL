// The OT record: one per operation theatre of a CAD drawing, the data the 3D and the client film are built from
// (docs/ot-3d-from-drawing-proposal.md, step A). Filled in first from what the drawing seems to say, then checked by a
// person; once checked it is the truth, whatever the drawing's lines and labels say.
// Walls are numbered 1–4 clockwise as seen standing at the main door looking in: 1 = the door's own wall, 2 = left,
// 3 = facing the door, 4 = right. Shared by the browser (views/plan3d.js) and the server (cleaning what is saved):
// no DOM here.

export const WALLS = [[1, 'Wall 1 · door wall'], [2, 'Wall 2 · left'], [3, 'Wall 3 · facing the door'], [4, 'Wall 4 · right']];
export const AT = [['left', 'Left end'], ['middle', 'Middle'], ['right', 'Right end']]; // as seen facing that wall from inside
export const SHAPES = [['rect', 'Rectangle'], ['cut', 'Rectangle with a corner cut'], ['L', 'L-shape'], ['other', 'Other shape']];
// items that stand on a wall: [key, name, the detailed form's field it counts for]
export const ITEMS = [
  ['panel', "Surgeon's control panel"], ['xray', 'X-ray viewer'], ['board', 'Writing board'], ['passbox', 'Pass box'],
  ['store', 'Built-in storage'], ['picture', 'Picture glass'], ['monitor', 'Wall monitor (Digital OR)'],
];
export const DOORS = [['sliding', 'Hermetic sliding (automatic)'], ['autoswing', 'Automatic swing'], ['swing2', 'Double leaf swing'], ['swing', 'Single leaf swing']];
export const DOOR_SIZES = ['1200 × 2100 mm', '1500 × 2100 mm', '1800 × 2100 mm'];
export const LAF = ['4 × 6 ft', '4 × 8 ft', '6 × 8 ft', '8 × 10 ft', '10 × 10 ft'];
export const LIGHTS = ['Double dome', 'Triple dome', 'Single dome', 'None (existing)'];
export const PENDANT_SURGEON = ['Double arm', 'Single arm', 'None'];
export const PENDANT_ANAES = ['Single arm', 'Double arm', 'None'];
// the client film's walls (plan3d.js FILM_WALLS) ↔ wall numbers
const FILM_WALL = { 1: 'door', 2: 'left', 3: 'front', 4: 'right' };
const WALL_OF_FILM = { door: 1, left: 2, front: 3, right: 4 };
// the detailed form asks North the same way (standing at the door, looking in)
const NORTH_BRIEF = { 1: 'Front (door side)', 2: 'Left wall', 3: 'Back wall', 4: 'Right wall' };

const name = (list, k) => (list.find(x => x[0] === k) || [])[1] || '';
const r2 = v => Math.round(v * 100) / 100;
const pick = (v, list) => (list.includes(v) ? v : undefined);
const keys = list => list.map(x => x[0]);

// Where the door wall is on the plan as drawn (top, right, bottom, left): walls 1–4 then go round clockwise on the
// plan, because standing at the door looking in, the left hand is the next side clockwise.
export const PLAN_SIDES = [['bottom', 'Bottom of the plan'], ['top', 'Top of the plan'], ['left', 'Left of the plan'], ['right', 'Right of the plan']];
const CW = ['top', 'right', 'bottom', 'left'];
export const sideOfWall = (doorSide, n) => CW[(CW.indexOf(CW.includes(doorSide) ? doorSide : 'bottom') + n - 1) % 4];
// the length of wall n: length runs left–right on the plan, width top–bottom
export const wallLen = (rec, n) => (['top', 'bottom'].includes(sideOfWall(rec.side, n)) ? rec.length : rec.width);
// what each item is like on the wall: width along it, height, and the height of its middle above the floor (metres)
export const ITEM_SIZE = { panel: [1.15, 0.78, 1.45], xray: [0.86, 0.6, 1.5], board: [1.24, 0.94, 1.45], passbox: [0.6, 0.6, 1.1], store: [2.29, 1.9, 1.15], picture: [2.4, 0, 0], monitor: [1.1, 0.65, 1.65] };
export const doorWidth = size => (Number(String(size || '').match(/^(\d{3,4})/)?.[1]) || 1500) / 1000;
// rec.structure (otstructure.js): columns { x, y, w, d } and beams { x1, y1, x2, y2, w, depth?, edge? } in metres from the
// OT's middle on the plan (x to the right, y up), slab = floor to the bottom of the slab (m, 0 = not known), beam_depth
// = the deepest beam below the slab (mm, 0 = not known)
// The columns standing against wall n: where along it (t0–t1 from its left end, seen from inside) and how far into the room
export function columnsOnWall(rec, n) {
  const hx = rec.length / 2, hy = rec.width / 2, side = sideOfWall(rec.side, n), out = [];
  for (const c of rec.structure?.columns || []) {
    const x0 = c.x - c.w / 2, x1 = c.x + c.w / 2, y0 = c.y - c.d / 2, y1 = c.y + c.d / 2;
    const span = { top: [y1 >= hy - 0.1, x0 + hx, x1 + hx, hy - y0], bottom: [y0 <= -hy + 0.1, hx - x1, hx - x0, y1 + hy], left: [x0 <= -hx + 0.1, y0 + hy, y1 + hy, x1 + hx], right: [x1 >= hx - 0.1, hy - y1, hy - y0, hx - x0] }[side];
    if (span[0]) out.push({ t0: Math.max(0, span[1]), t1: Math.min(wallLen(rec, n), span[2]), depth: Math.round(span[3] * 100) / 100 });
  }
  return out.filter(c => c.t1 - c.t0 > 0.02).sort((a, b) => a.t0 - b.t0);
}
// a column touching no wall: in the middle of the room
export const freeColumns = rec => (rec.structure?.columns || []).filter(c => Math.abs(c.x) + c.w / 2 < rec.length / 2 - 0.1 && Math.abs(c.y) + c.d / 2 < rec.width / 2 - 0.1);
const anchorT = (at, L, w, edge = 0.45) => (at === 'left' ? edge + w / 2 : at === 'right' ? L - edge - w / 2 : L / 2);
// The doors and items of wall n, each with t = the middle of it measured from the wall's left end as seen from inside
// the OT. Items at the same place stand side by side; none is put across a door (it moves to the nearer side of it).
// The 3D (plan3d-otfit.js) and the wall sheet (wallSheet) both use this, so they always agree.
export function layoutWall(rec, n, H = rec.height) {
  const L = wallLen(rec, n), GAP = 0.25, doors = [], items = [];
  if (n === 1) { const w = doorWidth(rec.door.size); doors.push({ main: true, type: rec.door.type, w, t: anchorT(rec.door.at, L, w, 0.35), h: 2.1 }); }
  for (const d of rec.doors) if (d.wall === n) { const w = d.type === 'swing2' ? 1.5 : 1.0; doors.push({ main: false, type: d.type, w, to: d.to, t: anchorT(d.at, L, w, 0.35), h: 2.1 }); }
  for (const at of ['left', 'middle', 'right']) {
    const here = rec.items.filter(x => x.wall === n && x.at === at).map(x => { const [w, h, y] = ITEM_SIZE[x.k]; return x.k === 'picture' ? { k: x.k, w, h: H - 0.14, y: 0.1 + (H - 0.14) / 2 } : { k: x.k, w, h, y }; });
    if (!here.length) continue;
    const total = here.reduce((a, x) => a + x.w, 0) + GAP * (here.length - 1);
    let t0 = at === 'left' ? 0.45 : at === 'right' ? L - 0.45 - total : L / 2 - total / 2;
    for (const x of here) { items.push({ ...x, t: t0 + x.w / 2 }); t0 += x.w + GAP; }
  }
  // the stretches of wall between the doors; each item goes to the nearest stretch with room left for it
  const m = rec.ceiling?.risers ? 0.6 : 0.05; // the return-air risers stand in the corners
  let free = [[m, L - m]];
  const columns = columnsOnWall(rec, n);
  for (const d of [...doors, ...columns.map(c => ({ t: (c.t0 + c.t1) / 2, w: c.t1 - c.t0 - 0.2 }))]) { const lo = d.t - d.w / 2 - 0.15, hi = d.t + d.w / 2 + 0.15; free = free.flatMap(([a, b]) => (hi <= a || lo >= b ? [[a, b]] : [[a, lo], [hi, b]].filter(([x, y]) => y - x > 0.3))); }
  const segs = free.map(([a, b]) => ({ a, b, items: [], room: b - a + GAP }));
  items.sort((p, q) => p.t - q.t);
  for (const it of items) {
    const dist = sg => (it.t < sg.a ? sg.a - it.t : it.t > sg.b ? it.t - sg.b : 0);
    const byNear = [...segs].sort((p, q) => dist(p) - dist(q)), sg = byNear.find(q => q.room >= it.w + GAP) || byNear[0];
    if (!sg) { it.fits = false; continue; }
    sg.items.push(it); sg.room -= it.w + GAP;
  }
  // within a stretch: items that overlap are pushed apart, and all kept inside it
  for (const sg of segs) {
    const list = sg.items.sort((p, q) => p.t - q.t), fits = sg.room >= 0;
    for (let i = 0; i < list.length; i++) { const q = list[i], start = i ? list[i - 1].t + list[i - 1].w / 2 + GAP : sg.a; q.t = Math.max(q.t, start + q.w / 2); }
    for (let i = list.length - 1; i >= 0; i--) { const q = list[i], end = i === list.length - 1 ? sg.b : list[i + 1].t - list[i + 1].w / 2 - GAP; q.t = Math.min(q.t, end - q.w / 2); }
    for (const q of list) q.fits = fits;
  }
  for (const it of items) { it.t = Math.max(it.w / 2 + m, Math.min(L - it.w / 2 - m, it.t)); it.fits ??= false; }
  return { L, doors, items, columns };
}

// What the columns and beams mean for the OT: short warnings for the form and the wall sheet ([] when all is well)
export function structureNotes(rec) {
  const st = rec.structure, out = []; if (!st) return out;
  const mm = v => Math.round(v * 1000);
  for (const c of freeColumns(rec)) out.push(`A column (${mm(c.w)} × ${mm(c.d)} mm) stands inside the room, away from the walls: check it is not where the table, the pendants or the plenum go.`);
  for (const n of [1, 2, 3, 4]) { const deep = columnsOnWall(rec, n).filter(c => c.depth >= 0.25); if (deep.length) out.push(`Wall ${n}: ${deep.length > 1 ? `${deep.length} columns stand up to` : 'a column stands'} ${mm(Math.max(...deep.map(c => c.depth)))} mm into the room (boxed in with the wall panels; less floor space there).`); }
  const deepest = Math.max(st.beam_depth || 0, ...(st.beams || []).map(b => b.depth || 0)) / 1000;
  if (st.slab) {
    const above = st.slab - rec.height;
    if (above < 0.6) out.push(`Only ${mm(above)} mm between the false ceiling and the slab: the plenum and the ducts need about 600 mm or more.`);
    if (st.beams?.length && deepest) {
      const under = st.slab - deepest - rec.height;
      if (under < 0) out.push(`The beams come ${mm(-under)} mm below the false ceiling: they show as a boxed bulkhead in the OT (or lower the ceiling).`);
      else if (under < 0.3) out.push(`Only ${mm(under)} mm under the beams above the false ceiling: ducts cannot cross under them; route them between the beams.`);
    } else if (st.beams?.length) out.push('Beams cross the OT: give the deepest beam so the space above the ceiling can be checked.');
  } else if (st.beams?.length) out.push('Beams cross the OT: give the slab height and the deepest beam so the space above the ceiling can be checked.');
  return out;
}
const cleanStructure = st => {
  if (!st || typeof st !== 'object') return undefined;
  const n = (v, lo, hi) => { const x = Number(v); return Number.isFinite(x) && x >= lo && x <= hi ? Math.round(x * 1000) / 1000 : null; };
  const columns = (Array.isArray(st.columns) ? st.columns : []).slice(0, 12).map(c => c && { x: n(c.x, -30, 30), y: n(c.y, -30, 30), w: n(c.w, 0.03, 3), d: n(c.d, 0.03, 3) }).filter(c => c && Object.values(c).every(v => v != null));
  const beams = (Array.isArray(st.beams) ? st.beams : []).slice(0, 12).map(b => {
    if (!b) return null; const o = { x1: n(b.x1, -30, 30), y1: n(b.y1, -30, 30), x2: n(b.x2, -30, 30), y2: n(b.y2, -30, 30), w: n(b.w, 0.05, 2) };
    if (Object.values(o).some(v => v == null)) return null; const d = n(b.depth, 100, 3000); if (d) o.depth = Math.round(d); if (b.edge) o.edge = true; return o;
  }).filter(Boolean);
  return { columns, beams, slab: n(st.slab, 2, 10) || 0, beam_depth: Math.round(n(st.beam_depth, 100, 3000) || 0), from: st.from === 'form' ? 'form' : 'drawing' };
};

// The first guess for an OT: its size from the drawing (label or walls), its door as chosen in the finishes, and the
// items where the client film puts them by default (or where they were chosen for the film).
// o: { name, w, d } metres; height: metres; film: the film's parts and walls; finish: the chosen finishes
export function guessRecord({ name: nm, w, d }, height, film = {}, finish = {}, source = 'drawing', side = 'bottom') {
  const fw = film.walls || {}, on = k => film[k] !== false;
  const items = [];
  if (on('panel')) items.push({ k: 'panel', wall: WALL_OF_FILM[fw.surgeon || 'left'], at: 'middle' });
  if (on('xray')) items.push({ k: 'xray', wall: WALL_OF_FILM[fw.surgeon || 'left'], at: 'right' });
  if (on('picture')) items.push({ k: 'picture', wall: WALL_OF_FILM[fw.picture || 'front'], at: 'middle' });
  if (on('store')) items.push({ k: 'store', wall: WALL_OF_FILM[fw.store || 'front'], at: 'right' });
  if (on('board')) items.push({ k: 'board', wall: 4, at: 'middle' });
  items.push({ k: 'passbox', wall: 4, at: 'left' });
  return {
    name: String(nm || 'OT').slice(0, 60), length: r2(w), width: r2(d), height: r2(Math.min(height || 3, 4.5)), shape: 'rect',
    door: { at: 'middle', type: { sliding: 'sliding', swing: 'swing', autoswing: 'autoswing' }[finish.door] || 'sliding', size: '1500 × 2100 mm' },
    side: CW.includes(side) ? side : 'bottom', doors: [], north: 0, items,
    ceiling: { laf: '', light: 'Double dome', pendant_surgeon: on('pendants') ? 'Double arm' : 'None', pendant_anaes: on('pendants') ? 'Single arm' : 'None', risers: on('risers') },
    source, drawn: { w: r2(w), d: r2(d) }, checked: false,
  };
}

// Keep only known fields with sane values (the server stores what passes here).
export function cleanRecord(r) {
  if (!r || typeof r !== 'object') return null;
  const num = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? r2(n) : undefined; };
  const wall = v => (([1, 2, 3, 4]).includes(Number(v)) ? Number(v) : undefined);
  const at = v => pick(v, keys(AT)) || 'middle';
  const text = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n) : '');
  const c = r.ceiling && typeof r.ceiling === 'object' ? r.ceiling : {}, dr = r.door && typeof r.door === 'object' ? r.door : {};
  const out = {
    name: text(r.name, 60) || 'OT',
    length: num(r.length, 1, 30), width: num(r.width, 1, 30), height: num(r.height, 2, 6),
    shape: pick(r.shape, keys(SHAPES)) || 'rect', shape_note: text(r.shape_note, 120),
    door: { at: at(dr.at), type: pick(dr.type, keys(DOORS)) || 'sliding', size: pick(dr.size, DOOR_SIZES) || '1500 × 2100 mm' },
    doors: (Array.isArray(r.doors) ? r.doors : []).slice(0, 4).map(x => x && wall(x.wall) && { wall: wall(x.wall), at: at(x.at), type: pick(x.type, keys(DOORS)) || 'swing', to: text(x.to, 40) }).filter(Boolean),
    side: pick(r.side, CW) || 'bottom', north: wall(r.north) || 0,
    items: (Array.isArray(r.items) ? r.items : []).slice(0, 24).map(x => x && pick(x.k, keys(ITEMS)) && wall(x.wall) && { k: x.k, wall: wall(x.wall), at: at(x.at) }).filter(Boolean),
    ceiling: { laf: pick(c.laf, LAF) || '', light: pick(c.light, LIGHTS) || 'Double dome', pendant_surgeon: pick(c.pendant_surgeon, PENDANT_SURGEON) || 'Double arm', pendant_anaes: pick(c.pendant_anaes, PENDANT_ANAES) || 'Single arm', risers: c.risers !== false },
    source: pick(r.source, ['drawing', 'label', 'walls', 'guess', 'form']) || 'form',
    checked: r.checked === true, checked_by: text(r.checked_by, 60), checked_at: text(r.checked_at, 20),
  };
  const st = cleanStructure(r.structure); if (st) out.structure = st;
  // carried over from an earlier revision of the drawing: what changed since it was checked (cleared once checked again)
  if (r.revision && typeof r.revision === 'object') {
    const changes = (Array.isArray(r.revision.changes) ? r.revision.changes : []).slice(0, 20).map(x => text(x, 160)).filter(Boolean);
    const from = Number(r.revision.from); if (Number.isInteger(from) && from > 0) out.revision = { from, file: text(r.revision.file, 120), changes };
  }
  if (r.drawn && typeof r.drawn === 'object') { const w = num(r.drawn.w, 0.5, 60), d = num(r.drawn.d, 0.5, 60); if (w && d) out.drawn = { w, d }; }
  if (!out.length || !out.width) return null;
  return out;
}

// What the drawing says now against what was checked: a short warning, or ''.
export function drawingChanged(rec, w, d) {
  if (!rec?.drawn || !(w > 0) || !(d > 0)) return '';
  const same = (a, b) => Math.abs(a - b) < 0.1;
  if ((same(rec.drawn.w, w) && same(rec.drawn.d, d)) || (same(rec.drawn.w, d) && same(rec.drawn.d, w))) return '';
  return `The drawing now gives ${r2(w)} × ${r2(d)} m (it gave ${rec.drawn.w} × ${rec.drawn.d} m when these details were filled in).`;
}

// ---------------------------------------------------------------- a new revision of the drawing (step G)
// An OT's name as a matching key across revisions: "OPERATION THEATER 10 7750 x 7800 MM", "OT-10" and "O.T. 10" are one
export function otMatchKey(name) {
  return String(name || '').toUpperCase()
    .replace(/\s*\d{3,5}\s*-?\s*[X×*]\s*\d{3,5}\s*(MM)?\.?\s*$/, '') // the size on the label
    .replace(/OPERATION\s+THEAT(?:ER|RE)S?|MODULAR\s+OT|\bO\.\s*T\.?/g, 'OT')
    .replace(/[^A-Z0-9]+/g, ' ').replace(/\b0+(\d)/g, '$1').trim().replace(/\s+/g, '');
}
// pairs of [earlier, now] by name; a name used more than once is paired in the order given (left to right, top down)
export function matchOts(before, now) {
  const by = list => { const m = new Map(); for (const x of list) { const k = otMatchKey(x.name); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
  const A = by(before), B = by(now), pairs = [], gone = [], added = [];
  for (const [k, xs] of A) { const ys = B.get(k) || []; xs.forEach((x, i) => (ys[i] ? pairs.push([x, ys[i]]) : gone.push(x))); }
  for (const [k, ys] of B) { const xs = A.get(k) || []; ys.slice(xs.length).forEach(y => added.push(y)); }
  return { pairs, gone, added };
}
const ITEM_NAME = Object.fromEntries(ITEMS), WALL_WORD = { 1: 'door wall', 2: 'left wall', 3: 'wall facing the door', 4: 'right wall' };
const DOOR_NAME = Object.fromEntries(DOORS), sizeTxt = (w, d) => `${r2(w).toFixed(2)} × ${r2(d).toFixed(2)} m`;
// What the new drawing says that differs from the checked details, as short lines for people.
// old: the checked record; now: { w, d } the OT's size in the new drawing, rec: the new drawing's own record (a WIESPL
// standard drawing, else null), structure: its columns / beams / slab
export function revisionChanges(old, now) {
  const out = [], was = old.drawn || { w: old.length, d: old.width };
  const same = (a, b) => Math.abs(a - b) < 0.1;
  if (now.w > 0 && now.d > 0 && !((same(was.w, now.w) && same(was.d, now.d)) || (same(was.w, now.d) && same(was.d, now.w))))
    out.push(`Size ${sizeTxt(was.w, was.d)} → ${sizeTxt(now.w, now.d)}`);
  const st = now.structure, os = old.structure;
  if (st && (!os || os.from !== 'form')) { // what was typed in 📋 stands; what came from the drawing is compared
    const a = os || { columns: [], beams: [], slab: 0 };
    if ((a.columns?.length || 0) !== st.columns.length) out.push(`Columns inside ${a.columns?.length || 0} → ${st.columns.length}`);
    if ((a.beams?.length || 0) !== st.beams.length) out.push(`Beams inside ${a.beams?.length || 0} → ${st.beams.length}`);
    if ((a.slab || 0) !== (st.slab || 0) && st.slab) out.push(`Slab height ${a.slab ? a.slab + ' m' : 'not given'} → ${st.slab} m`);
  }
  const r = now.rec;
  if (!r) return out; // a drawing not to the standard says nothing more about doors and items
  if (r.side !== old.side) out.push(`Main door moved: ${old.side} → ${r.side} of the plan`);
  else if (r.door.at !== old.door.at) out.push(`Main door moved along its wall: ${old.door.at} → ${r.door.at}`);
  if (r.door.type !== old.door.type) out.push(`Main door ${DOOR_NAME[old.door.type] || old.door.type} → ${DOOR_NAME[r.door.type] || r.door.type}`);
  if (r.doors.length !== old.doors.length) out.push(`Other doors ${old.doors.length} → ${r.doors.length}`);
  if ((r.north || 0) !== (old.north || 0) && r.north) out.push(`North ${old.north ? 'on the ' + WALL_WORD[old.north] : 'not set'} → on the ${WALL_WORD[r.north]}`);
  // items: the same kind on the same wall is the same item; one that changed wall is "moved"
  const left = [...old.items], fresh = [];
  for (const x of r.items) { const i = left.findIndex(y => y.k === x.k && y.wall === x.wall); if (i >= 0) left.splice(i, 1); else fresh.push(x); }
  for (const x of fresh) {
    const i = left.findIndex(y => y.k === x.k);
    if (i >= 0) { out.push(`${ITEM_NAME[x.k]} moved: ${WALL_WORD[left[i].wall]} → ${WALL_WORD[x.wall]}`); left.splice(i, 1); }
    else out.push(`Added: ${ITEM_NAME[x.k]} on the ${WALL_WORD[x.wall]}`);
  }
  for (const y of left) out.push(`Removed: ${ITEM_NAME[y.k]} (was on the ${WALL_WORD[y.wall]})`);
  const c0 = old.ceiling || {}, c1 = r.ceiling || {};
  for (const [k, label] of [['laf', 'Laminar plenum'], ['light', 'OT light'], ['pendant_surgeon', "Surgeon's pendant"], ['pendant_anaes', 'Anaesthesia pendant']])
    if ((c0[k] || '') !== (c1[k] || '') && c1[k]) out.push(`${label} ${c0[k] || 'not set'} → ${c1[k]}`);
  return out;
}
// The checked details carried to the new revision: the new drawing's size; unchanged ones stay checked, changed ones
// wait for a person to check them again (with the list of changes)
export function carryRecord(old, now, changes, fromFile) {
  const r = { ...old, items: old.items.map(x => ({ ...x })), doors: old.doors.map(x => ({ ...x })), door: { ...old.door }, ceiling: { ...old.ceiling } };
  if (now.w > 0 && now.d > 0) r.drawn = { w: r2(now.w), d: r2(now.d) };
  if (changes.some(x => x.startsWith('Size '))) { const flip = Math.abs(old.length - old.width) > 0.1 && (old.length > old.width) !== (now.w > now.d); [r.length, r.width] = flip ? [r2(now.d), r2(now.w)] : [r2(now.w), r2(now.d)]; }
  if (r.structure && r.structure.from !== 'form') delete r.structure; // read again from this drawing
  if (now.rec) Object.assign(r, { side: now.rec.side, door: { ...now.rec.door }, doors: now.rec.doors.map(x => ({ ...x })), items: now.rec.items.map(x => ({ ...x })), north: now.rec.north || r.north, ceiling: { ...now.rec.ceiling } });
  if (changes.length) Object.assign(r, { checked: false, revision: { from: fromFile.id, file: fromFile.filename, changes } });
  else delete r.revision;
  return r;
}

// The checked record → the client film's parts and walls (plan3d.js filmPartsOf): the film shows what the record has.
// For an item on two walls the first one wins; items the film cannot show yet (pass box, monitor) are left to it.
export function filmFromRecord(rec, film = {}) {
  const first = k => rec.items.find(x => x.k === k);
  const has = k => !!first(k);
  const walls = { ...(film.walls || {}) };
  if (has('picture')) walls.picture = FILM_WALL[first('picture').wall];
  if (has('store')) walls.store = FILM_WALL[first('store').wall];
  if (has('panel')) walls.surgeon = FILM_WALL[first('panel').wall];
  return { ...film, picture: has('picture'), store: has('store'), panel: has('panel'), xray: has('xray'), board: has('board'),
    risers: rec.ceiling.risers !== false, pendants: rec.ceiling.pendant_surgeon !== 'None' || rec.ceiling.pendant_anaes !== 'None', walls };
}

// "Wall 2 (left): Surgeon's control panel (middle), X-ray viewer (right end)" … one line per wall
export function wallLines(rec) {
  const out = [];
  for (const [n, label] of WALLS) {
    const parts = [];
    if (n === 1) parts.push(`main door ${name(DOORS, rec.door.type).toLowerCase()} ${rec.door.size} (${name(AT, rec.door.at).toLowerCase()})`);
    for (const x of rec.doors) if (x.wall === n) parts.push(`door${x.to ? ` to ${x.to}` : ''} (${name(AT, x.at).toLowerCase()})`);
    for (const x of rec.items) if (x.wall === n) parts.push(`${name(ITEMS, x.k)} (${name(AT, x.at).toLowerCase()})`);
    for (const c of columnsOnWall(rec, n)) parts.push(`column at ${Math.round(c.t0 * 1000)}–${Math.round(c.t1 * 1000)} mm, ${Math.round(c.depth * 1000)} mm into the room`);
    out.push(`${label}${rec.north === n ? ' · North' : ''}: ${parts.join(', ') || 'plain'}`);
  }
  return out;
}

// the columns and beams in the detailed form's "Site & structure" fields (feet and inches), only what is known
function structureBrief(st) {
  if (!st) return {};
  const IN = 39.3701, out = {}, deepest = Math.max(st.beam_depth || 0, ...st.beams.map(b => b.depth || 0));
  if (st.slab) out.slab_height = Math.round(st.slab * 3.28084 * 10) / 10;
  const inner = st.beams.filter(b => !b.edge), edge = st.beams.filter(b => b.edge);
  if (inner.length) { out.beams = 'Yes, beams inside the OT'; if (deepest) out.beam_depth = Math.round((deepest / 1000) * IN); }
  else if (st.from === 'form' || st.beams.length) out.beams = 'No beams';
  if (edge.length) { out.periphery_beams = 'Yes'; const d = Math.max(0, ...edge.map(b => b.depth || 0)) || deepest; if (d) out.periphery_depth = Math.round((d / 1000) * IN); }
  return out;
}

// The record in the detailed requirement form's own fields (brief-fields.js ROOM), sizes in feet
export function briefFields(rec) {
  const FT = 3.28084, count = k => rec.items.filter(x => x.k === k).length, c = rec.ceiling;
  return {
    length: Math.round(rec.length * FT * 10) / 10, width: Math.round(rec.width * FT * 10) / 10, height: Math.round(rec.height * FT * 10) / 10,
    shape: name(SHAPES, rec.shape) + (rec.shape_note ? ` (${rec.shape_note})` : ''),
    ...(rec.north ? { north: NORTH_BRIEF[rec.north] } : {}),
    door: name(DOORS, rec.door.type), door_size: rec.door.size, door_at: `Wall 1 · ${name(AT, rec.door.at).toLowerCase()}`,
    ...(c.laf ? { laf: c.laf } : {}), ot_light: c.light, pendant_surgeon: c.pendant_surgeon, pendant_anaes: c.pendant_anaes,
    passbox: count('passbox'), storage: count('store'), writing_board: count('board') ? 'Yes' : 'No', picture_glass: count('picture') ? 'Yes' : 'No',
    control: count('panel') ? 'Yes' : 'No', ...(count('xray') ? {} : { xray: 'None' }),
    wall_items: wallLines(rec).join('; '),
    ...structureBrief(rec.structure),
  };
}

// The wall sheet: each wall of the OT drawn flat as seen from inside, with its doors and items to scale and their
// distances, for the client and the site team to check. An HTML string (SVG per wall); no DOM needed.
export function wallSheet(rec) {
  const esc = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const H = rec.height, mm = v => Math.round(v * 1000);
  const COL = { panel: '#24303d', xray: '#5d6b7a', board: '#f4f6f8', passbox: '#b8c3cf', store: '#dfe5ea', picture: '#9cc7e8', monitor: '#24303d' };
  const walls = WALLS.map(([n, label]) => {
    const { L, doors, items } = layoutWall(rec, n), S = 640 / Math.max(L, 3), W = L * S, Hh = H * S, pad = 30, y = v => pad + Hh - v * S;
    const parts = [`<rect x="${pad}" y="${pad}" width="${W}" height="${Hh}" fill="#fbfcfd" stroke="#333" stroke-width="1.5"/>`];
    for (const c of columnsOnWall(rec, n)) parts.push(`<rect x="${pad + c.t0 * S}" y="${pad}" width="${(c.t1 - c.t0) * S}" height="${Hh}" fill="#c9ced5" stroke="#555" stroke-dasharray="4 2"/>`,
      `<text x="${pad + ((c.t0 + c.t1) / 2) * S}" y="${pad + 14}" font-size="10" text-anchor="middle">Column ${mm(c.depth)} deep</text>`);
    for (const d of doors) parts.push(`<rect x="${pad + (d.t - d.w / 2) * S}" y="${y(d.h)}" width="${d.w * S}" height="${d.h * S}" fill="#e8d9c4" stroke="#7a5a2e"/>`,
      `<text x="${pad + d.t * S}" y="${y(d.h / 2)}" font-size="11" text-anchor="middle">${esc(d.main ? 'Main door' : `Door${d.to ? ` to ${d.to}` : ''}`)}</text>`,
      `<text x="${pad + d.t * S}" y="${y(d.h / 2) + 13}" font-size="10" text-anchor="middle">${mm(d.w)} × ${mm(d.h)}</text>`);
    for (const it of items) {
      const x = pad + (it.t - it.w / 2) * S, top = y(it.y + it.h / 2), name = (ITEMS.find(q => q[0] === it.k) || [, it.k])[1];
      parts.push(`<rect x="${x}" y="${top}" width="${it.w * S}" height="${it.h * S}" fill="${COL[it.k]}" stroke="${it.fits ? '#333' : '#c62828'}" stroke-width="${it.fits ? 1 : 2}"/>`,
        `<text x="${pad + it.t * S}" y="${top - 4}" font-size="11" text-anchor="middle">${esc(name)}${it.fits ? '' : ' (does not fit)'}</text>`,
        `<text x="${pad + it.t * S}" y="${pad + Hh + 14}" font-size="10" text-anchor="middle" fill="#555">${mm(it.t - it.w / 2)}</text>`);
    }
    parts.push(`<text x="${pad}" y="${pad + Hh + 26}" font-size="10" fill="#555">Distances in mm from the left end · wall ${mm(L)} mm long · ${mm(H)} mm high</text>`);
    return `<div class="ws-wall"><h3>${esc(label)}${rec.north === n ? ' · North' : ''}</h3><svg viewBox="0 0 ${W + pad * 2} ${Hh + pad + 34}" width="100%" style="max-width:${W + pad * 2}px">${parts.join('')}</svg></div>`;
  });
  const c = rec.ceiling;
  return `<h2>${esc(rec.name)} · walls as seen from inside</h2>
<p>${rec.length} × ${rec.width} m, ${H} m high · door wall at the ${esc(rec.side)} of the plan · walls 1–4 clockwise from the main door (1 door wall, 2 left, 3 facing, 4 right)${rec.checked ? ` · checked${rec.checked_by ? ` by ${esc(rec.checked_by)}` : ''}${rec.checked_at ? `, ${esc(rec.checked_at)}` : ''}` : ' · NOT YET CHECKED'}</p>
<p>Ceiling: plenum ${esc(c.laf || 'as drawn / WIESPL standard')} · OT light ${esc(c.light)} · surgeon's pendant ${esc(c.pendant_surgeon)} · anaesthesia pendant ${esc(c.pendant_anaes)}${c.risers ? ' · return-air risers in the corners' : ''}</p>
${rec.structure ? `<p>Structure: ${rec.structure.columns.length} column(s), ${rec.structure.beams.length} beam(s)${rec.structure.slab ? ` · slab ${mm(rec.structure.slab)} mm` : ''}${rec.structure.beam_depth ? ` · deepest beam ${rec.structure.beam_depth} mm` : ''}</p>${structureNotes(rec).map(t => `<p style="color:#b26a00">⚠ ${esc(t)}</p>`).join('')}` : ''}
${walls.join('\n')}`;
}
