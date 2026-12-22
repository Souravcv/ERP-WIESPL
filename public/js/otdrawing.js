// The OT records written straight from a drawing made to the WIESPL drawing standard (docs/ot-3d-from-drawing-
// proposal.md, step D; template public/downloads/WIESPL-OT.dwt, made by tools/wiespl-drawing-template.mjs).
// plan.wi (plan-extract.js) holds each room's closed outline (layers WI-OT-ROOM / WI-ROOM) and every WI- block with
// where it is, which way it turns and its attributes. Each OT outline becomes one record (otrecord.js): its size and
// shape, the main door's wall, the other doors, each item on its wall (the nearest edge of the outline is its wall),
// the ceiling and North. Such a record is exact by the standard, so it counts as checked. No DOM here.
import { cleanRecord, sideOfWall, DOOR_SIZES, LAF } from './otrecord.js';

const ITEM = { 'WI-PANEL': 'panel', 'WI-XRAY': 'xray', 'WI-BOARD': 'board', 'WI-PASSBOX': 'passbox', 'WI-STORE': 'store', 'WI-PICTURE': 'picture', 'WI-MONITOR': 'monitor' };
const r2 = v => Math.round(v * 100) / 100;

// is (x, y) inside the polygon pts (even-odd rule)
export function inside(pts, x, y) {
  let on = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) on = !on;
  }
  return on;
}
const boxOf = pts => ({ x0: Math.min(...pts.map(p => p[0])), x1: Math.max(...pts.map(p => p[0])), y0: Math.min(...pts.map(p => p[1])), y1: Math.max(...pts.map(p => p[1])) });
// the corners, without a repeated last point or points on a straight run
function corners(pts) {
  let p = pts.filter((q, i) => i === 0 || Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) > 0.01);
  if (p.length > 2 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 0.01) p = p.slice(0, -1);
  return p.filter((q, i) => { const a = p[(i - 1 + p.length) % p.length], b = p[(i + 1) % p.length]; return Math.abs((q[0] - a[0]) * (b[1] - a[1]) - (q[1] - a[1]) * (b[0] - a[0])) > 1e-4; });
}
function shapeOf(pts) {
  const c = corners(pts), square = c.every((q, i) => { const n = c[(i + 1) % c.length]; return Math.abs(q[0] - n[0]) < 0.01 || Math.abs(q[1] - n[1]) < 0.01; });
  if (c.length === 4 && square) return ['rect', ''];
  if (c.length === 5) return ['cut', 'One corner cut (from the drawing)'];
  if (c.length === 6 && square) return ['L', 'L-shape (from the drawing)'];
  return ['other', `${c.length} corners (from the drawing)`];
}
// the side of the OT's box nearest a point: top / bottom / left / right of the plan, and how far
function nearestSide(B, x, y) {
  return [['left', Math.abs(x - B.x0)], ['right', Math.abs(x - B.x1)], ['bottom', Math.abs(y - B.y0)], ['top', Math.abs(y - B.y1)]].sort((a, b) => a[1] - b[1])[0];
}
// where along that wall, from its left end as seen from inside the OT facing it (the same rule as otrecord.js layoutWall)
const along = (B, side, x, y) => ({ top: x - B.x0, bottom: B.x1 - x, left: y - B.y0, right: B.y1 - y }[side]);
const lenOf = (B, side) => (side === 'top' || side === 'bottom' ? B.x1 - B.x0 : B.y1 - B.y0);
const atOf = (t, L) => (t < L / 3 ? 'left' : t > (2 * L) / 3 ? 'right' : 'middle');
const doorType = b => { const t = String(b.attrs.TYPE || '').toLowerCase(); if (/SWING2/.test(b.name)) return 'swing2'; if (/SWING/.test(b.name)) return /auto/.test(t) ? 'autoswing' : 'swing'; return 'sliding'; };
const doorSize = b => { const w = Number(String(b.attrs.SIZE || '').match(/(\d{3,4})/)?.[1]); return DOOR_SIZES.find(s => w && s.startsWith(String(w))) || (w ? DOOR_SIZES.reduce((p, s) => (Math.abs(parseInt(s, 10) - w) < Math.abs(parseInt(p, 10) - w) ? s : p)) : '1500 × 2100 mm'); };
const lafOf = b => { const n = String(b?.attrs.SIZE || '').match(/(\d+)\s*[x×*]\s*(\d+)/i); if (!n) return ''; const [a, c] = [Number(n[1]), Number(n[2])].sort((p, q) => p - q); return LAF.find(s => s === `${a} × ${c} ft`) || ''; };

// all OT records of a drawing to the standard: [{ name, box (plan metres), pts, rec }]
export function recordsFromDrawing(plan, today = '') {
  const wi = plan?.wi;
  if (!wi?.rooms?.length) return [];
  const rooms = wi.rooms, blocks = wi.blocks || [];
  const nameIn = r => {
    const ts = (plan.texts || []).filter(t => inside(r.pts, t.x, t.y));
    const t = ts.find(q => /^WI-ROOM-NAME$/i.test(q.layer)) || ts.find(q => /[A-Za-z]{2,}/.test(q.t));
    return t ? t.t.split('\n')[0].trim() : '';
  };
  const north = blocks.find(b => b.name === 'WI-NORTH');
  return rooms.filter(r => r.ot).map(r => {
    const B = boxOf(r.pts), name = nameIn(r) || 'OT', [shape, shape_note] = shapeOf(r.pts);
    // what belongs to this OT: blocks inside it, or on its walls (doors and pass boxes sit in the wall line)
    const near = b => inside(r.pts, b.x, b.y) || (b.x > B.x0 - 0.35 && b.x < B.x1 + 0.35 && b.y > B.y0 - 0.35 && b.y < B.y1 + 0.35 && nearestSide(B, b.x, b.y)[1] < 0.35);
    const mine = blocks.filter(near);
    const doors = mine.filter(b => /^WI-DOOR/.test(b.name));
    const main = doors.find(b => /^Y/i.test(b.attrs.MAIN || '')) || doors.find(b => b.name === 'WI-DOOR-SLIDE') || doors[0];
    const side = main ? nearestSide(B, main.x, main.y)[0] : 'bottom';
    const wallOf = s => [1, 2, 3, 4].find(n => sideOfWall(side, n) === s);
    const place = b => { const [s] = nearestSide(B, b.x, b.y); return { wall: wallOf(s), at: atOf(along(B, s, b.x, b.y), lenOf(B, s)), s }; };
    // the room on the other side of a door: a step out of the OT through it
    const beyond = b => { const [s] = nearestSide(B, b.x, b.y), d = { left: [-0.8, 0], right: [0.8, 0], bottom: [0, -0.8], top: [0, 0.8] }[s]; const o = rooms.find(q => q !== r && inside(q.pts, b.x + d[0], b.y + d[1])); return o ? nameIn(o) : ''; };
    const items = mine.filter(b => ITEM[b.name]).map(b => { const p = place(b); return { k: ITEM[b.name], wall: p.wall, at: p.at }; });
    const has = n => mine.filter(b => b.name === n);
    const ceilingDrawn = mine.some(b => /^WI-(PENDANT|OTLIGHT|LAF)/.test(b.name));
    const arms = (b, def) => (b ? (String(b.attrs.ARMS || def) === '1' ? 'Single arm' : 'Double arm') : ceilingDrawn ? 'None' : def === '1' ? 'Single arm' : 'Double arm');
    const domes = b => (b ? { 1: 'Single dome', 2: 'Double dome', 3: 'Triple dome' }[String(b.attrs.DOMES || '2')] || 'Double dome' : ceilingDrawn ? 'None (existing)' : 'Double dome');
    // North: the arrow's own up (+Y) turned with it; the wall whose outside faces most that way
    let northWall = 0;
    if (north) {
      const a = north.rot + Math.PI / 2, v = [Math.cos(a), Math.sin(a)], out = { top: [0, 1], bottom: [0, -1], left: [-1, 0], right: [1, 0] };
      const s = Object.entries(out).sort((p, q) => (q[1][0] * v[0] + q[1][1] * v[1]) - (p[1][0] * v[0] + p[1][1] * v[1]))[0][0];
      northWall = wallOf(s);
    }
    const w = B.x1 - B.x0, d = B.y1 - B.y0;
    const rec = cleanRecord({
      name, length: r2(w), width: r2(d), height: 3, shape, shape_note,
      door: main ? { at: place(main).at, type: doorType(main), size: doorSize(main) } : { at: 'middle', type: 'sliding', size: '1500 × 2100 mm' },
      side, north: northWall,
      doors: doors.filter(b => b !== main).map(b => { const p = place(b); return { wall: p.wall, at: p.at, type: doorType(b), to: beyond(b) }; }),
      items,
      ceiling: { laf: lafOf(has('WI-LAF')[0]), light: domes(has('WI-OTLIGHT')[0]), pendant_surgeon: arms(has('WI-PENDANT-SURG')[0], '2'), pendant_anaes: arms(has('WI-PENDANT-ANAES')[0], '1'), risers: has('WI-RISER').length > 0 },
      source: 'drawing', drawn: { w: r2(w), d: r2(d) },
      checked: true, checked_by: 'WIESPL standard drawing', checked_at: today,
    });
    return rec && { name, box: B, pts: r.pts, rec, main: !!main };
  }).filter(Boolean);
}
