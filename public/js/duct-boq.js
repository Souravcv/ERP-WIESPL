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
// (180 mm for the joints); gauge by the larger side: up to 750 mm 24 G, 751–1500 22 G, 1501–2250 20 G, above 18 G.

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
export const isDuctLayer = name => /DUCT|\b(SAD|RAD|FAD|EAD)\b/i.test(name) && !/TEXT|ANNO|DIM|TAG|NOTE/i.test(name);
// "2333.33 CFM\n600X350 SAD" → { w: 600, h: 350, kind: 'SAD', cfm: 2333 }; null when the text is not a duct size
export function ductLabel(text, layer = '') {
  const s = String(text || '');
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
const inArea = (A, x, y) => !A || (x >= A.x0 && x <= A.x1 && y >= A.y0 && y <= A.y1);

// plan: the drawing as read by plan-extract.js (metres); area: { x0, y0, x1, y1 } or null for the whole drawing
// → { ducts: [{ kind, w, h, len, qty, cfm, on, src }], items: [{ name, unit, qty, src }], notes: [] }
export function takeoff(plan, area = null) {
  const notes = [];
  // the duct lines, one chain per polyline (lines that follow end to start)
  const chains = [];
  for (const [layer, L] of Object.entries(plan.layers || {})) {
    if (!isDuctLayer(layer)) continue;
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
  const sum = new Map(), unmarked = [];
  for (const c of chains) {
    const segs = c.segs.filter(g => !g.twin); if (!segs.length) continue;
    let cur = segs.find(g => g.label)?.label || null;
    if (!cur) { unmarked.push({ layer: c.layer, kind: c.kind, m: segs.reduce((a, g) => a + g.len, 0) }); continue; }
    for (const g of segs) {
      if (g.label) cur = g.label;
      const key = `${cur.kind}|${cur.w}|${cur.h}`;
      const e = sum.get(key) || { kind: cur.kind, w: cur.w, h: cur.h, m: 0, cfm: cur.cfm };
      e.m += g.len; sum.set(key, e);
    }
  }
  const order = Object.keys(KINDS);
  const ducts = [...sum.values()]
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || b.w * b.h - a.w * a.h)
    .map(e => ({ kind: e.kind, w: e.w, h: e.h, len: Math.round(e.m * 10) * 100, qty: 1, cfm: e.cfm, on: true, src: 'drawing' }));
  for (const u of unmarked) ducts.push({ kind: u.kind || 'SAD', w: '', h: '', len: Math.round(u.m * 10) * 100, qty: 1, cfm: null, on: false, src: `no size marked (${u.layer})` });
  if (unmarked.length) notes.push(`${unmarked.length} duct run(s) without a size label: fill in the size and tick them to count them.`);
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
  for (const [name, n] of units) items.push({ name, unit: 'Nos', qty: n, src: 'drawing' });
  for (const [layer, L] of Object.entries(plan.layers || {})) {
    if (!/PIPE/i.test(layer) || (ours && !/WIESPL/i.test(layer))) continue;
    let m = 0; const s = L.segs;
    for (let i = 0; i < s.length; i += 4) if (inArea(area, s[i], s[i + 1])) m += Math.hypot(s[i + 2] - s[i], s[i + 3] - s[i + 1]);
    if (m > 0.5) items.push({ name: `${layer.replace(/^WIESPL[-\s]*/i, '').trim()} (drawn length, all lines)`, unit: 'm', qty: Math.round(m * 10) / 10, src: 'drawing' });
  }
  return { ducts, items, notes, labels };
}
