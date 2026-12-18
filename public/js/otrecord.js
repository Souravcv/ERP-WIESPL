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

// The first guess for an OT: its size from the drawing (label or walls), its door as chosen in the finishes, and the
// items where the client film puts them by default (or where they were chosen for the film).
// o: { name, w, d } metres; height: metres; film: the film's parts and walls; finish: the chosen finishes
export function guessRecord({ name: nm, w, d }, height, film = {}, finish = {}, source = 'drawing') {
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
    doors: [], north: 0, items,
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
    north: wall(r.north) || 0,
    items: (Array.isArray(r.items) ? r.items : []).slice(0, 24).map(x => x && pick(x.k, keys(ITEMS)) && wall(x.wall) && { k: x.k, wall: wall(x.wall), at: at(x.at) }).filter(Boolean),
    ceiling: { laf: pick(c.laf, LAF) || '', light: pick(c.light, LIGHTS) || 'Double dome', pendant_surgeon: pick(c.pendant_surgeon, PENDANT_SURGEON) || 'Double arm', pendant_anaes: pick(c.pendant_anaes, PENDANT_ANAES) || 'Single arm', risers: c.risers !== false },
    source: pick(r.source, ['drawing', 'label', 'walls', 'guess', 'form']) || 'form',
    checked: r.checked === true, checked_by: text(r.checked_by, 60), checked_at: text(r.checked_at, 20),
  };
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
    out.push(`${label}${rec.north === n ? ' · North' : ''}: ${parts.join(', ') || 'plain'}`);
  }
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
  };
}
