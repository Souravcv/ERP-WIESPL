// Tentative ducting BOQ from a CAD drawing (owner's task, Dec 2026; reference: DR. RAHUL HOSPITAL TENTATIVE BOQ.xlsx).
// Used by the drawing viewer (views/plan3d-boq.js) and by the server's Excel (server/ductboq.js), so both count alike.
//
// The drawing: duct runs are lines / polylines on duct layers ("WIESPL-HVAC-SUPPLY DUCT", "…RETURN DUCT"), and each
// size is a text next to its run: "2333.33 CFM\n600X350 SAD". The type (SAD / RAD / FAD / EAD) is taken from the text
// (a return label may sit on the supply layer), the run from the nearest duct line of that type. Along one polyline a
// size holds until the next label; the lines before the first label take the first label's size (the trunk).
// Lengths are rounded to 100 mm. Risers and drops are not drawn in plan: add them in the table.
//
// The sheet (as WIESPL's ducting BOQ): perimeter = 2 × (W + H); sq.m = perimeter × (length + 180 mm) × qty ÷ 10⁶
// Side views (sections) and the legend drawn beside the plan are left out: their ducts are the plan's ducts seen
// from the side (plan-views.js).
// (180 mm for the joints); gauge by the larger side: up to 750 mm 24 G, 751–1500 22 G, 1501–2250 20 G, above 18 G.

import { planViews, notPlan } from './plan-views.js';

export const KINDS = { SAD: 'Supply air duct', RAD: 'Return air duct', FAD: 'Fresh air duct', EAD: 'Exhaust air duct' };
export const JOINT_MM = 180;
export const SQFT = 10.764;
export const GAUGES = [[750, '24 G', '0.6 mm'], [1500, '22 G', '0.8 mm'], [2250, '20 G', '1.0 mm'], [Infinity, '18 G', '1.2 mm']];
export const gaugeOf = (w, h) => { const m = Math.max(Number(w) || 0, Number(h) || 0); return GAUGES.find(g => m <= g[0])[1]; };

// one row of the sheet: { kind, w, h, len (mm), qty } → its figures
export function calc(r) {
  const w = Number(r.w) || 0, h = Number(r.h) || 0, len = Number(r.len) || 0, qty = Number(r.qty) || 0;
  const peri = 2 * (w + h), sqm = w && h && len && qty ? peri * (len + JOINT_MM) * qty / 1e6 : 0;
  return { peri, sqm, sqft: sqm * SQFT, gauge: w && h ? gaugeOf(w, h) : '' };
}
// totals of the rows that are counted (on !== false): by kind and by gauge
export function totals(rows) {
  const t = { sqm: 0, sqft: 0, byGauge: {}, byKind: {} };
  for (const r of rows) {
    if (r.on === false) continue;
    const c = calc(r); if (!c.sqm) continue;
    t.sqm += c.sqm; t.sqft += c.sqft;
    t.byGauge[c.gauge] = (t.byGauge[c.gauge] || 0) + c.sqm;
    t.byKind[r.kind] = (t.byKind[r.kind] || 0) + c.sqm;
  }
  return t;
}

const kindOfText = s => {
  const u = String(s).toUpperCase();
  const m = u.match(/\b(SAD|RAD|FAD|EAD)\b/); if (m) return m[1];
  if (/\bS\.?A\.?\b|SUPPLY/.test(u)) return 'SAD';
  if (/\bR\.?A\.?\b|RETURN/.test(u)) return 'RAD';
  if (/\bF\.?A\.?\b|FRESH/.test(u)) return 'FAD';
  if (/\bE\.?A\.?\b|EXHAUST/.test(u)) return 'EAD';
  return null;
};
// "WIESPL-HVAC-SUPPLY DUCT", "SA DUCT." — not "CRC-HVAC-PRODUCTS", nor the architect's reference drawing (XREF)
export const layerKind = name => kindOfText(name); // 'SAD' | 'RAD' | 'FAD' | 'EAD' | null, from a layer's name
// a picture drawn on a duct layer (the patient on the OT table, a symbol): mostly tiny lines, not duct runs
export function looksLikeDuct(segs) {
  let all = 0, tiny = 0;
  for (let i = 0; i < segs.length; i += 4) { const l = Math.hypot(segs[i + 2] - segs[i], segs[i + 3] - segs[i + 1]); all += l; if (l < 0.1) tiny += l; }
  return all > 0 && tiny / all < 0.5;
}
export const isDuctLayer = name => /(^|[^A-Z])DUCT|\b(SAD|RAD|FAD|EAD)\b/i.test(name) && !/TEXT|ANNO|DIM|TAG|NOTE|XREF|ARCH/i.test(name);
// a size written on something that is not a duct: diffusers, grilles, dampers, plenums, core cut-outs, doors …
const NOT_DUCT = /DIFFUSER|GRILL|DAMPER|PLENUM|CUT\s*-?\s*OUT|DOOR|WINDOW|FILTER|LOUVE?R|COLUMN|BEAM|SHAFT|OPENING/i;
// "2333.33 CFM\n600X350 SAD" → { w: 600, h: 350, kind: 'SAD', cfm: 2333 }; null when the text is not a duct size
export function ductLabel(text, layer = '') {
  const s = String(text || '');
  if (NOT_DUCT.test(s)) return null;
  const m = s.match(/(\d{2,4})\s*(?:MM)?\s*[xX×*]\s*(\d{2,4})(?!\d)/);
  if (!m) return null;
  const w = Number(m[1]), h = Number(m[2]);
  if (w < 75 || h < 75 || w > 4000 || h > 4000) return null;
  const kind = kindOfText(s) || (isDuctLayer(layer) ? kindOfText(layer) : null);
  if (!kind && !/CFM|DUCT/i.test(s)) return null; // "7722 x 6692 MM" is a room, not a duct
  const cfm = s.match(/([\d,]+(?:\.\d+)?)\s*CFM/i);
  return { w, h, kind: kind || 'SAD', cfm: cfm ? Math.round(Number(cfm[1].replace(/,/g, ''))) : null };
}

const distToSeg = (px, py, x1, y1, x2, y2) => {
  const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / L2)) : 0;
  return Math.hypot(px - x1 - t * dx, py - y1 - t * dy);
};
const inBox = (A, x, y) => !A || (x >= A.x0 && x <= A.x1 && y >= A.y0 && y <= A.y1);

// plan: the drawing as read by plan-extract.js (metres); area: { x0, y0, x1, y1 } or null for the whole drawing
// → { ducts: [{ kind, w, h, len, qty, cfm, on, src }], items: [{ name, unit, qty, src }], notes: [] }
export function takeoff(plan, area = null) {
  const notes = [];
  const views = planViews(plan, area), skip = notPlan(views);
  const inArea = (A, x, y) => inBox(A, x, y) && !skip(x, y);
  const left = views.filter(v => v.kind !== 'plan' && skip((v.x0 + v.x1) / 2, (v.y0 + v.y1) / 2));
  if (left.length) notes.push(`Not counted: ${left.map(v => v.kind === 'legend' ? 'the legend' : v.title || 'a side view').join(', ')} (side views and legend show the same ducts again).`);
  // the duct lines, one chain per polyline (lines that follow end to start)
  const chains = [];
  for (const [layer, L] of Object.entries(plan.layers || {})) {
    if (!isDuctLayer(layer)) continue;
    if (!looksLikeDuct(L.segs)) { notes.push(`Layer "${layer}" left out: it holds a drawing (small lines), not duct runs.`); continue; }
    const s = L.segs, lkind = kindOfText(layer);
    let chain = null;
    for (let i = 0; i < s.length; i += 4) {
      const [x1, y1, x2, y2] = [s[i], s[i + 1], s[i + 2], s[i + 3]];
      if (!inArea(area, x1, y1) && !inArea(area, x2, y2)) continue;
      const len = Math.hypot(x2 - x1, y2 - y1); if (len < 0.05) continue;
      const last = chain?.segs.at(-1);
      if (!last || Math.hypot(last.x2 - x1, last.y2 - y1) > 0.02) { chain = { layer, kind: lkind, segs: [] }; chains.push(chain); }
      chain.segs.push({ x1, y1, x2, y2, len, label: null });
    }
  }
  // a duct drawn with two lines (its two sides) is counted once: a parallel line beside it, closer than 1.6 m, is its other side
  let twins = 0;
  const all = chains.flatMap(c => c.segs.map(g => ({ g, c })));
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    const a = all[i].g, b = all[j].g;
    if (a.twin || b.twin || all[i].c.layer !== all[j].c.layer) continue;
    const ux = (a.x2 - a.x1) / a.len, uy = (a.y2 - a.y1) / a.len;
    if (Math.abs(ux * (b.y2 - b.y1) / b.len - uy * (b.x2 - b.x1) / b.len) > 0.02) continue; // not parallel
    const off = Math.abs((b.x1 - a.x1) * uy - (b.y1 - a.y1) * ux);
    if (off < 0.05 || off > 1.6) continue;
    const p1 = (b.x1 - a.x1) * ux + (b.y1 - a.y1) * uy, p2 = (b.x2 - a.x1) * ux + (b.y2 - a.y1) * uy;
    const over = Math.min(a.len, Math.max(p1, p2)) - Math.max(0, Math.min(p1, p2));
    if (over >= 0.7 * Math.min(a.len, b.len)) { (b.len <= a.len ? b : a).twin = true; twins++; }
  }
  if (twins) notes.push(`${twins} line(s) taken as the second side of a duct drawn with two lines, and not counted again.`);

  // the size labels → the nearest duct line of the same type
  let lost = 0, labels = 0;
  for (const t of plan.texts || []) {
    if (!inArea(area, t.x, t.y)) continue;
    const d = ductLabel(t.t, t.layer); if (!d) continue;
    labels++;
    const reach = Math.max(1.2, 8 * (t.h || 0.15));
    let best = null, bestD = Infinity;
    for (const c of chains) {
      if (c.kind && c.kind !== d.kind) continue;
      for (const g of c.segs) { if (g.twin) continue; const dd = distToSeg(t.x, t.y, g.x1, g.y1, g.x2, g.y2); if (dd < bestD) { bestD = dd; best = g; } }
    }
    if (best && bestD <= reach) best.label = d; else lost++;
  }
  if (lost) notes.push(`${lost} duct size label(s) not next to a duct line: add those runs by hand.`);
  if (!chains.length) notes.push('No duct layers found (a layer name with "DUCT", "SAD" or "RAD").');

  // along each chain a size holds until the next label; lines before the first label take the first one (the trunk)
  for (const c of chains) {
    c.live = c.segs.filter(g => !g.twin);
    let cur = c.live.find(g => g.label)?.label || null;
    for (const g of c.live) { if (g.label) cur = g.label; g.size = cur; }
    c.sized = !!cur;
  }
  // a duct drawn in many short pieces (each piece its own line): a piece without a label takes the size of the sized
  // piece it touches (repeated, so the size runs along the duct); then, once, of a sized piece within 2.5 m
  const gap = (c, d) => { let m = Infinity; for (const g of c.live) for (const k of d.live) m = Math.min(m, distToSeg(g.x1, g.y1, k.x1, k.y1, k.x2, k.y2), distToSeg(g.x2, g.y2, k.x1, k.y1, k.x2, k.y2), distToSeg(k.x1, k.y1, g.x1, g.y1, g.x2, g.y2), distToSeg(k.x2, k.y2, g.x1, g.y1, g.x2, g.y2)); return m; };
  const box = c => { const xs = c.live.flatMap(g => [g.x1, g.x2]), ys = c.live.flatMap(g => [g.y1, g.y2]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  for (const c of chains) if (c.live.length) c.box = box(c);
  const near = (a, b, r) => a.box[0] - r <= b.box[2] && b.box[0] - r <= a.box[2] && a.box[1] - r <= b.box[3] && b.box[1] - r <= a.box[3];
  let filled = 0, stuck = false;
  for (const reach of [...Array(30).fill(0.3), 2.5]) {
    if (stuck && reach < 1) continue; // nothing more touches: go on to the 2.5 m pass
    const sized = chains.filter(c => c.sized && c.live.length);
    let changed = 0;
    for (const c of chains) {
      if (c.sized || !c.live.length) continue;
      let best = null, bestD = reach;
      for (const d of sized) {
        if (c.kind && d.kind && c.kind !== d.kind) continue;
        if (!near(c, d, reach)) continue;
        const dd = gap(c, d); if (dd <= bestD) { bestD = dd; best = d; }
      }
      if (best) { const size = best.live.find(g => g.size).size; for (const g of c.live) g.size = size; c.taken = true; changed++; }
    }
    for (const c of chains) if (c.taken) c.sized = true;
    filled += changed; stuck = !changed;
  }
  if (filled) notes.push(`${filled} duct piece(s) without their own label took the size of the duct piece they join.`);
  // a duct drawn with two lines: its two sides were taken as one above; the pieces' lengths are summed per size
  const sum = new Map(), unmarked = new Map();
  for (const c of chains) for (const g of c.live || []) {
    if (!g.size) { const u = unmarked.get(c.layer) || { kind: c.kind, m: 0, n: 0 }; u.m += g.len; unmarked.set(c.layer, u); continue; }
    const s = g.size, key = `${s.kind}|${s.w}|${s.h}`;
    const e = sum.get(key) || { kind: s.kind, w: s.w, h: s.h, m: 0, cfm: s.cfm };
    e.m += g.len; sum.set(key, e);
  }
  const order = Object.keys(KINDS);
  const ducts = [...sum.values()]
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.w * b.h - a.w * a.h)
    .map(e => ({ kind: e.kind, w: e.w, h: e.h, len: Math.round(e.m * 10) * 100, qty: 1, cfm: e.cfm, on: true, src: 'drawing' }));
  for (const [layer, u] of unmarked) if (u.m >= 0.5) ducts.push({ kind: u.kind || 'SAD', w: '', h: '', len: Math.round(u.m * 10) * 100, qty: 1, cfm: null, on: false, src: `no size marked (${layer})` });
  if (unmarked.size) notes.push(`Duct lines with no size near them are listed per layer, unticked: fill in the size and tick them to count them.`);
  notes.push('Risers and drops (vertical runs) are not drawn in a plan: add their length to the trunk or as a new row.');

  // other items the drawing shows: outdoor units of WIESPL's scope (the "WIESPL" layers when the drawing has them), pipes
  const items = [];
  const ours = (plan.texts || []).some(t => /WIESPL/i.test(t.layer));
  const units = new Map();
  for (const t of plan.texts || []) {
    if (!inArea(area, t.x, t.y) || (ours && !/WIESPL/i.test(t.layer))) continue;
    const m = String(t.t).match(/(\d+(?:\.\d+)?)\s*\.?\s*(TR|TON|HP)\b[\s\S]*?\b(OUTDOOR|ODU|AHU|INDOOR|CASSETTE|DUCTABLE)/i);
    if (!m) continue;
    const name = `${/OUTDOOR|ODU/i.test(m[3]) ? 'Outdoor unit' : m[3].toUpperCase() === 'AHU' ? 'AHU' : m[3][0].toUpperCase() + m[3].slice(1).toLowerCase() + ' unit'} ${Number(m[1])} ${m[2].toUpperCase() === 'TON' ? 'TR' : m[2].toUpperCase()}`;
    units.set(name, (units.get(name) || 0) + 1);
  }
  // diffusers and grilles: "16#SA DIFFUSER\nNECK SIZE- 300X300\nOUTER SIZE- 450X450" → 16 Nos of "SA diffuser, neck 300x300"
  for (const t of plan.texts || []) {
    if (!inArea(area, t.x, t.y) || (ours && !/WIESPL/i.test(t.layer))) continue;
    const s = String(t.t); if (!/DIFFUSER|GRILL/i.test(s)) continue;
    const n = s.match(/(\d+)\s*(?:#|NOS\.?|NO\.)/i), neck = s.match(/NECK\s*(?:SIZE)?\s*[-:]?\s*(\d{2,4}\s*[xX×]\s*\d{2,4})/i);
    const what = s.split('\n')[0].replace(/^\s*\d+\s*(?:#|NOS\.?|NO\.)\s*/i, '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/^./, c => c.toUpperCase()).replace(/\b(sa|ra|fa|ea|lsd)\b/gi, x => x.toUpperCase());
    const name = `${what || 'Diffuser'}${neck ? `, neck ${neck[1].replace(/\s+/g, '').toLowerCase()}` : ''}`;
    units.set(name, (units.get(name) || 0) + (n ? Number(n[1]) : 1));
  }
  for (const [name, n] of units) items.push({ name, unit: 'Nos', qty: n, src: 'drawing' });
  for (const [layer, L] of Object.entries(plan.layers || {})) {
    if (!/PIPE/i.test(layer) || (ours && !/WIESPL/i.test(layer))) continue;
    let m = 0; const s = L.segs;
    for (let i = 0; i < s.length; i += 4) if (inArea(area, s[i], s[i + 1])) m += Math.hypot(s[i + 2] - s[i], s[i + 3] - s[i + 1]);
    if (m > 0.5) items.push({ name: `${layer.replace(/^WIESPL[-\s]*/i, '').trim()} (drawn length, all lines)`, unit: 'm', qty: Math.round(m * 10) / 10, src: 'drawing' });
  }
  return { ducts, items, notes, labels };
}
