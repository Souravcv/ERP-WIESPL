// The separate views inside one drawing area: a sheet often has the floor plan and, beside it, side views (sections,
// elevations), a detail, the legend box. Only plan (top) views are built in 3D and counted in the duct BOQ: a section
// drawn beside the plan is not another room, and its ducts are the same ducts seen from the side.
// No DOM: used by the 3D viewer (views/plan3d.js) and the duct take-off (duct-boq.js).
import { guessRole } from './plan-extract.js';

const CELL = 0.5; // m: drawn points closer than about 1 m belong to the same view
const SIDE_RE = /\bSECTION\b|\bELEVATION\b|\bSECTIONAL\b|\bSEC\.?\s*[A-Z0-9]\s*-\s*[A-Z0-9]\b/i;
const LEGEND_RE = /\bLEGENDS?\b|\bSYMBOLS?\b\s*$/i;

// plan: from plan-extract.js · area: { x0, y0, x1, y1 } or null → [{ x0, y0, x1, y1, n, kind: 'plan' | 'side' | 'legend', title }]
export function planViews(plan, area = null) {
  const inA = (x, y) => !area || (x >= area.x0 - 1 && x <= area.x1 + 1 && y >= area.y0 - 1 && y <= area.y1 + 1);
  const cells = new Map();
  const add = (x, y) => { const k = `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`; cells.set(k, (cells.get(k) || 0) + 1); };
  for (const [name, L] of Object.entries(plan.layers || {})) {
    if (guessRole(name) === 'hide') continue; // grids, dimensions, borders: they run between the views
    const s = L.segs;
    for (let i = 0; i < s.length; i += 4) {
      if (!inA(s[i], s[i + 1]) || !inA(s[i + 2], s[i + 3])) continue;
      const len = Math.hypot(s[i + 2] - s[i], s[i + 3] - s[i + 1]);
      if (len > 25) continue; // the sheet frame
      const n = Math.ceil(len / (CELL / 2)); // every cell the line passes through
      for (let j = 0; j <= n; j++) add(s[i] + (s[i + 2] - s[i]) * j / (n || 1), s[i + 1] + (s[i + 3] - s[i + 1]) * j / (n || 1));
    }
  }
  const seen = new Set(), views = [];
  for (const k of cells.keys()) {
    if (seen.has(k)) continue;
    const stack = [k]; seen.add(k);
    let n = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    while (stack.length) {
      const c = stack.pop(); n += cells.get(c); const [cx, cy] = c.split(',').map(Number);
      x0 = Math.min(x0, cx * CELL); y0 = Math.min(y0, cy * CELL); x1 = Math.max(x1, (cx + 1) * CELL); y1 = Math.max(y1, (cy + 1) * CELL);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const nk = `${cx + dx},${cy + dy}`; if (cells.has(nk) && !seen.has(nk)) { seen.add(nk); stack.push(nk); } }
    }
    views.push({ x0, y0, x1, y1, n });
  }
  const texts = (plan.texts || []).filter(t => inA(t.x, t.y));
  for (const v of views) {
    const w = v.x1 - v.x0, hgt = v.y1 - v.y0, across = v.x0 - 0.5, along = v.x1 + 0.5;
    // its title: written just under it (or across its bottom edge), within its width
    const under = texts.filter(t => t.x >= across && t.x <= along && t.y <= v.y0 + 0.6 && t.y >= v.y0 - 1.8).sort((a, b) => b.h - a.h);
    const inside = texts.filter(t => t.x >= v.x0 && t.x <= v.x1 && t.y >= v.y0 && t.y <= v.y1);
    v.title = (under.find(t => SIDE_RE.test(t.t)) || under[0])?.t.split('\n')[0].trim().slice(0, 60) || '';
    // the legend box: titled LEGEND inside it or just above it (its frame may be on a hidden layer)
    if (texts.some(t => t.x >= across && t.x <= along && t.y >= v.y0 && t.y <= v.y1 + 1.5 && LEGEND_RE.test(t.t.split('\n')[0]))) v.kind = 'legend';
    // a side view is low (a storey or two seen from the side) and titled as a section / elevation
    else if (Math.min(w, hgt) <= 7 && (SIDE_RE.test(v.title) || inside.some(t => /\bELEVATION\b/i.test(t.t)))) v.kind = 'side';
    else v.kind = 'plan';
  }
  return views.sort((a, b) => b.n - a.n);
}

// A test for "is this point in a side view or the legend" (padded a little), for leaving those lines out.
export function notPlan(views) {
  const out = views.filter(v => v.kind !== 'plan');
  if (!views.some(v => v.kind === 'plan' && v.n >= 50)) return () => false; // only side views here: the user chose this part, show it all
  return (x, y) => out.some(v => x >= v.x0 - 0.2 && x <= v.x1 + 0.2 && y >= v.y0 - 0.2 && y <= v.y1 + 0.2);
}
