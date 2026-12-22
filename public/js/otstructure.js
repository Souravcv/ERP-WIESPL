// Columns and beams from a CAD drawing (docs/ot-3d-from-drawing-proposal.md, step E). Works on the plan geometry of
// plan-extract.js (segments in plan metres): the layers the viewer takes as "column" give column boxes, the layers it
// takes as "beam" give beam strips (two parallel lines). Each OT then gets its own: the columns standing into it and
// the beams crossing it, relative to the OT's middle (plan axes: x to the right, y up), kept in its record as
// rec.structure (otrecord.js). Texts give a beam's depth ("230x600") and the slab height ("SLAB 3900"). No DOM here.

const r3 = v => Math.round(v * 1000) / 1000;

// column boxes: the column lines joined where their ends meet (a box drawn as 4 lines or a polyline, a round column as
// many short lines), then boxes that overlap merged; only column-sized ones are kept (a long concrete wall is not one)
export function columnsFrom(segs) {
  const n = (segs?.length || 0) / 4; if (!n || n > 200000) return [];
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const join = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
  const grid = new Map(), cell = 0.03, key = (x, y) => `${Math.round(x / cell)},${Math.round(y / cell)}`;
  for (let i = 0; i < n; i++) for (const e of [0, 2]) {
    const x = segs[i * 4 + e], y = segs[i * 4 + e + 1], gx = Math.round(x / cell), gy = Math.round(y / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const o = grid.get(`${gx + dx},${gy + dy}`); if (o != null) join(i, o); }
    grid.set(key(x, y), i);
  }
  const box = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(i), b = box.get(r) || { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 }, s = i * 4;
    b.x0 = Math.min(b.x0, segs[s], segs[s + 2]); b.x1 = Math.max(b.x1, segs[s], segs[s + 2]); b.y0 = Math.min(b.y0, segs[s + 1], segs[s + 3]); b.y1 = Math.max(b.y1, segs[s + 1], segs[s + 3]);
    box.set(r, b);
  }
  let list = [...box.values()];
  for (let merged = true; merged;) { // an outline with its inner lines, or two halves: one column
    merged = false;
    for (let i = 0; i < list.length && !merged; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      if (a.x0 <= b.x1 + 0.01 && b.x0 <= a.x1 + 0.01 && a.y0 <= b.y1 + 0.01 && b.y0 <= a.y1 + 0.01) {
        const u = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
        if (Math.max(u.x1 - u.x0, u.y1 - u.y0) > 1.6) continue; // walls touching: leave them apart
        list[i] = u; list.splice(j, 1); merged = true; break;
      }
    }
    if (list.length > 5000) break;
  }
  return list.filter(b => { const w = b.x1 - b.x0, d = b.y1 - b.y0; return Math.min(w, d) >= 0.12 && Math.max(w, d) <= 1.5; }).map(b => ({ x0: r3(b.x0), y0: r3(b.y0), x1: r3(b.x1), y1: r3(b.y1) }));
}

// a beam's depth (mm) from a text on it: "230x600", "B1 300 X 750" (width × depth), or the depth alone on WI-BEAM
const depthOf = t => {
  const m = String(t).match(/(\d{3})\s*[xX×*]\s*(\d{3,4})/); if (m) { const d = Number(m[2]); return d >= 150 && d <= 2000 ? d : 0; }
  const one = String(t).match(/^\s*(?:D\s*=?\s*)?(\d{3,4})\s*(?:MM)?\s*(?:DEEP|D)?\s*$/i); return one && Number(one[1]) >= 150 && Number(one[1]) <= 2000 ? Number(one[1]) : 0;
};

// beam strips: two parallel lines 100–800 mm apart that run side by side for at least half a metre; texts: the plan's
// texts ({x, y, t, layer}), beamLayer(name): is that layer a beam layer
export function beamsFrom(segs, texts = [], beamLayer = () => false) {
  const n = (segs?.length || 0) / 4, out = []; if (!n || n > 20000) return out;
  const L = []; for (let i = 0; i < n; i++) { const s = i * 4, dx = segs[s + 2] - segs[s], dy = segs[s + 3] - segs[s + 1], len = Math.hypot(dx, dy); L.push(len > 0.3 ? { i, x: segs[s], y: segs[s + 1], ux: dx / len, uy: dy / len, len } : null); }
  const used = new Set();
  for (const a of L) {
    if (!a || used.has(a.i)) continue;
    let best = null;
    for (const b of L) {
      if (!b || b === a || used.has(b.i) || Math.abs(a.ux * b.uy - a.uy * b.ux) > 0.02) continue; // parallel
      const nx = -a.uy, ny = a.ux, d1 = (b.x - a.x) * nx + (b.y - a.y) * ny, bx2 = b.x + b.ux * b.len, by2 = b.y + b.uy * b.len, d2 = (bx2 - a.x) * nx + (by2 - a.y) * ny;
      if (Math.abs(d1 - d2) > 0.02 || Math.abs(d1) < 0.1 || Math.abs(d1) > 0.8) continue;
      const t1 = (b.x - a.x) * a.ux + (b.y - a.y) * a.uy, t2 = (bx2 - a.x) * a.ux + (by2 - a.y) * a.uy, o0 = Math.max(0, Math.min(t1, t2)), o1 = Math.min(a.len, Math.max(t1, t2));
      if (o1 - o0 < 0.5) continue;
      if (!best || Math.abs(d1) < Math.abs(best.d)) best = { b, d: (d1 + d2) / 2, o0, o1 };
    }
    if (!best) continue;
    used.add(a.i); used.add(best.b.i);
    const nx = -a.uy, ny = a.ux, h = best.d / 2;
    const x1 = a.x + a.ux * best.o0 + nx * h, y1 = a.y + a.uy * best.o0 + ny * h, x2 = a.x + a.ux * best.o1 + nx * h, y2 = a.y + a.uy * best.o1 + ny * h;
    out.push({ x1: r3(x1), y1: r3(y1), x2: r3(x2), y2: r3(y2), w: r3(Math.abs(best.d)) });
  }
  // depth from the nearest text on a beam layer (or a "300x600" text lying on the strip)
  for (const bm of out) {
    const dx = bm.x2 - bm.x1, dy = bm.y2 - bm.y1, len = Math.hypot(dx, dy) || 1;
    let best = null;
    for (const t of texts) {
      const k = ((t.x - bm.x1) * dx + (t.y - bm.y1) * dy) / (len * len); if (k < -0.1 || k > 1.1) continue;
      const off = Math.abs((t.x - bm.x1) * dy - (t.y - bm.y1) * dx) / len, d = depthOf(t.t);
      if (d && off < (beamLayer(t.layer) ? 1.2 : bm.w / 2 + 0.3) && (!best || off < best.off)) best = { off, d };
    }
    if (best) bm.depth = best.d;
  }
  return out;
}

// the slab height (m) written in the drawing inside a box: "SLAB 3900", "SLAB HT. 4200 MM", "BOTTOM OF SLAB +4.10",
// "SLAB 13'-6\"" (units: the drawing's, as plan-extract.js gives them)
export function slabIn(texts, B, units = 'mm') {
  for (const t of texts || []) {
    if (t.x < B.x0 - 0.5 || t.x > B.x1 + 0.5 || t.y < B.y0 - 0.5 || t.y > B.y1 + 0.5 || !/SLAB/i.test(t.t)) continue;
    const s = String(t.t).replace(/,/g, ''), fi = s.match(/(\d{1,2})\s*'\s*-?\s*(\d{1,2})?\s*"?/);
    if (fi) { const m = (Number(fi[1]) * 12 + Number(fi[2] || 0)) * 0.0254; if (m >= 2.4 && m <= 8) return Math.round(m * 100) / 100; }
    const v = Number(s.match(/SLAB[^0-9+]{0,20}\+?\s*(\d+(?:\.\d+)?)/i)?.[1]); if (!Number.isFinite(v)) continue;
    const m = v > 100 ? v / 1000 : units === 'inch' ? v * 0.0254 : v; // 3900 (mm) or 4.10 (m)
    if (m >= 2.4 && m <= 8) return Math.round(m * 100) / 100;
  }
  return 0;
}

// clip the line (x1,y1)–(x2,y2) to the box (Liang–Barsky); null when it misses
function clip(x1, y1, x2, y2, B) {
  let t0 = 0, t1 = 1; const dx = x2 - x1, dy = y2 - y1;
  for (const [p, q] of [[-dx, x1 - B.x0], [dx, B.x1 - x1], [-dy, y1 - B.y0], [dy, B.y1 - y1]]) {
    if (Math.abs(p) < 1e-12) { if (q < 0) return null; continue; }
    const r = q / p; if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  return [x1 + dx * t0, y1 + dy * t0, x1 + dx * t1, y1 + dy * t1];
}

// One OT's columns and beams. B: the OT's inside faces on the plan {x0, y0, x1, y1} (metres). A column counts when at
// least 3 cm of it stands inside the room; only that part is kept. A beam counts when at least half a metre of it
// crosses the room; "edge" marks one running along a wall (a periphery beam, where the ducts come in over the wall).
export function structureFor(src, B, texts = [], units = 'mm') {
  const cx = (B.x0 + B.x1) / 2, cy = (B.y0 + B.y1) / 2, columns = [], beams = [];
  for (const c of src?.columns || []) {
    const x0 = Math.max(c.x0, B.x0), x1 = Math.min(c.x1, B.x1), y0 = Math.max(c.y0, B.y0), y1 = Math.min(c.y1, B.y1);
    if (x1 - x0 < 0.03 || y1 - y0 < 0.03) continue;
    columns.push({ x: r3((x0 + x1) / 2 - cx), y: r3((y0 + y1) / 2 - cy), w: r3(x1 - x0), d: r3(y1 - y0) });
  }
  for (const b of src?.beams || []) {
    const c = clip(b.x1, b.y1, b.x2, b.y2, { x0: B.x0 - b.w / 2, y0: B.y0 - b.w / 2, x1: B.x1 + b.w / 2, y1: B.y1 + b.w / 2 });
    if (!c || Math.hypot(c[2] - c[0], c[3] - c[1]) < 0.5) continue;
    const horiz = Math.abs(c[3] - c[1]) < Math.abs(c[2] - c[0]), mid = horiz ? (c[1] + c[3]) / 2 : (c[0] + c[2]) / 2;
    const edge = horiz ? Math.min(Math.abs(mid - B.y0), Math.abs(mid - B.y1)) < 0.5 : Math.min(Math.abs(mid - B.x0), Math.abs(mid - B.x1)) < 0.5;
    beams.push({ x1: r3(c[0] - cx), y1: r3(c[1] - cy), x2: r3(c[2] - cx), y2: r3(c[3] - cy), w: b.w, ...(b.depth ? { depth: b.depth } : {}), ...(edge ? { edge: true } : {}) });
  }
  const depths = beams.map(b => b.depth || 0).filter(Boolean);
  return { columns: columns.slice(0, 12), beams: beams.slice(0, 12), slab: slabIn(texts, B, units), beam_depth: depths.length ? Math.max(...depths) : 0, from: 'drawing' };
}
