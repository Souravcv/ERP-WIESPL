// Turns a parsed DWG (libredwg-web DwgDatabase) into plain plan geometry for the 3D viewer:
// line segments per layer (in metres, blocks exploded, arcs and bulges tessellated), room / label texts,
// and the separate drawing areas on the sheet (a DWG often holds the plan plus other drawings far away).
// No DOM: runs in the Web Worker (plan-worker.js) and in Node for testing.

const UNIT_TO_M = { 1: 0.0254, 2: 0.3048, 4: 0.001, 5: 0.01, 6: 1, 14: 0.1 }; // INSUNITS: inch, feet, mm, cm, m, dm

// MTEXT formatting codes → plain text with line breaks
export function cleanText(s) {
  return String(s || '')
    .replace(/\\P/g, '\n')
    .replace(/\\[pPfFHhWwQqTtCcAa][^;]*;/g, '')
    .replace(/\\[LlOoKkNn]/g, '')
    .replace(/\\S([^;]*);/g, '$1')
    .replace(/[{}]/g, '')
    .replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±')
    .replace(/[ \t]+/g, ' ').replace(/\n /g, '\n').trim();
}

// The reader turns C arrays into JS arrays by their stored length. A damaged item (e.g. MTEXT column heights with a
// garbage count) makes that throw and stops the whole drawing: give such a field an empty list instead.
export function guardReader(lib) {
  for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(lib))) {
    if (!/^dwg_ptr_to_.*array$/.test(name) || typeof lib[name] !== 'function') continue;
    const orig = lib[name].bind(lib);
    lib[name] = (ptr, size) => {
      if (!ptr || !Number.isFinite(size) || size < 0 || size > 5e6) return [];
      try { return orig(ptr, size); } catch { return []; }
    };
  }
  return lib;
}

// 2D affine transform [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const ap = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const insertMatrix = (ins, base) => {
  const r = ins.rotation || 0, sx = ins.xScale ?? 1, sy = ins.yScale ?? 1, c = Math.cos(r), s = Math.sin(r);
  const p = ins.insertionPoint || { x: 0, y: 0 }, b = base || { x: 0, y: 0 };
  // T(p) · R(r) · S(sx, sy) · T(-base)
  let m = [sx, 0, 0, sy, -b.x * sx, -b.y * sy];
  m = mul([c, s, -s, c, 0, 0], m);
  m[4] += p.x; m[5] += p.y;
  if ((ins.extrusionDirection?.z ?? 1) < 0) m = mul([-1, 0, 0, 1, 0, 0], m); // mirrored (OCS z = −1)
  return m;
};

// Drawings saved without units (INSUNITS 0): feet-and-inch labels (15'-9") mean the drawing is in inches; otherwise mm.
function guessUnits(db) {
  const set = UNIT_TO_M[db.header?.INSUNITS];
  if (set) return { scale: set, units: { 1: 'inch', 2: 'feet', 4: 'mm', 5: 'cm', 6: 'm', 14: 'dm' }[db.header.INSUNITS], guessed: false };
  let feet = 0, mm = 0, seen = 0;
  const look = ents => { for (const e of ents || []) { if (seen > 20000) return; if (e.type !== 'TEXT' && e.type !== 'MTEXT') continue; seen++; const t = String(e.text || ''); if (/\d+\s*'\s*-?\s*\d*(\s*\d\/\d|[½¼¾])?\s*"/.test(t)) feet++; if (/\d\s*MM\b/i.test(t)) mm++; } };
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) look(b.entities);
  look(db.entities);
  return feet > mm * 2 && feet >= 5 ? { scale: 0.0254, units: 'inch', guessed: true } : { scale: 0.001, units: 'mm', guessed: true };
}

// The title of each separate drawing on the sheet: a floor-plan / section / elevation heading inside it, else its
// biggest text. "THIRD FLOOR PLAN" lets the viewer offer that floor by name.
const TITLE_RE = /\b(BASEMENT|GROUND|FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH|TERRACE|ROOF|STILT|PODIUM|MEZZANINE|TYPICAL|\d+\s*(ST|ND|RD|TH))\b[^\n]*\b(FLOOR|LEVEL)\b[^\n]*\bPLAN\b|\b(FLOOR|SITE|ROOF|TERRACE|LAYOUT|FURNITURE)\s+PLAN\b|\bSECTION\s+[A-Z0-9]+\s*-\s*[A-Z0-9]+\b|\bELEVATION\b/i;
function areaTitle(texts, A) {
  const inside = texts.filter(t => t.x >= A.x0 && t.x <= A.x1 && t.y >= A.y0 && t.y <= A.y1 && /[A-Za-z]{3,}/.test(t.t));
  const heads = inside.filter(t => TITLE_RE.test(t.t) && !/\bLVL\b|SLAB|LINTEL/i.test(t.t)).sort((a, b) => b.h - a.h);
  const t = heads[0] || inside.sort((a, b) => b.h - a.h)[0];
  return t ? t.t.split('\n')[0].replace(/\s+/g, ' ').trim().slice(0, 60) : '';
}

// Parts of a millimetre drawing that were drawn in metres: an architect's floor plans pasted into the WIESPL sheet
// ("ALL DIMENSIONS ARE IN METER", Dec 2026) come out 1000 times too small, a whole floor in a metre. Their text
// gives them away: under 2 mm high, where a millimetre drawing's text is 100 mm or more. Those parts are made 1000
// times bigger and set to the right of the rest of the sheet, each keeping its place among themselves.
// Returns how many lines were made bigger (0: none).
function metreParts(layers, texts) {
  const CELL = 1, key = (x, y) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`, cells = new Map();
  for (const a of Object.values(layers)) for (let i = 0; i < a.length; i += 4) { const k = key(a[i], a[i + 1]); cells.set(k, (cells.get(k) || 0) + 1); }
  if (cells.size < 2) return 0;
  const small = new Map(), all = new Map();
  for (const t of texts) { const k = key(t.x, t.y); if (!cells.has(k)) continue; all.set(k, (all.get(k) || 0) + 1); if (t.h > 0 && t.h < 0.002) small.set(k, (small.get(k) || 0) + 1); }
  const seen = new Set(), tiny = new Set();
  for (const k of cells.keys()) {
    if (seen.has(k)) continue;
    const group = [], stack = [k]; seen.add(k);
    let n = 0, s = 0, t = 0;
    while (stack.length) {
      const c = stack.pop(); group.push(c); n += cells.get(c); s += small.get(c) || 0; t += all.get(c) || 0;
      const [cx, cy] = c.split(',').map(Number);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const nk = `${cx + dx},${cy + dy}`; if (cells.has(nk) && !seen.has(nk)) { seen.add(nk); stack.push(nk); } }
    }
    if (n >= 500 && t >= 20 && s >= 0.7 * t) for (const c of group) tiny.add(c);
  }
  if (!tiny.size) return 0;
  const isTiny = (x, y) => tiny.has(key(x, y));
  // where they go: their lowest-left corner to just right of everything else
  let cx = Infinity, cy = Infinity, ox = -Infinity, oy = Infinity, others = 0;
  for (const a of Object.values(layers)) for (let i = 0; i < a.length; i += 4) {
    if (isTiny(a[i], a[i + 1])) { cx = Math.min(cx, a[i], a[i + 2]); cy = Math.min(cy, a[i + 1], a[i + 3]); }
    else { ox = Math.max(ox, a[i], a[i + 2]); oy = Math.min(oy, a[i + 1], a[i + 3]); others++; }
  }
  const ax = others ? ox + 50 : cx, ay = others ? oy : cy, F = 1000;
  const mx = x => ax + (x - cx) * F, my = y => ay + (y - cy) * F;
  let done = 0;
  for (const a of Object.values(layers)) for (let i = 0; i < a.length; i += 4) {
    if (!isTiny(a[i], a[i + 1])) continue;
    a[i] = mx(a[i]); a[i + 1] = my(a[i + 1]); a[i + 2] = mx(a[i + 2]); a[i + 3] = my(a[i + 3]); done++;
  }
  for (const t of texts) if (isTiny(t.x, t.y)) { t.x = mx(t.x); t.y = my(t.y); t.h *= F; if (t.w) t.w *= F; }
  return done;
}

// One part of the sheet per floor. Floor sheets set 15 m apart fall into one part (the parts are 10 m cells that
// touch): "Ground floor plan" and "First floor plan" opened together (owner, Dec 2026). A part with two or more floor
// headings is cut along the empty strip between each two headings, across the way they are stacked.
const FLOOR_HEAD = /\b(BASEMENT|GROUND|FIRST|SECOND|THIRD|FOURTH|FIFTH|SIXTH|SEVENTH|EIGHTH|NINTH|TENTH|TERRACE|ROOF|STILT|PODIUM|MEZZANINE|TYPICAL|\d+\s*(ST|ND|RD|TH))\b[^\n]*\b(FLOOR|LEVEL)\b[^\n]*\bPLAN\b|\bCEILING\s+PLAN\b/i;
function splitFloors(areas, layers, texts) {
  for (let ai = 0; ai < Math.min(areas.length, 12); ai++) {
    const A = areas[ai];
    const inA = (x, y) => x >= A.x0 && x <= A.x1 && y >= A.y0 && y <= A.y1;
    // the headings, biggest first; one per place (a sheet's title block repeats it smaller)
    const heads = [];
    for (const t of texts.filter(t => inA(t.x, t.y) && FLOOR_HEAD.test(t.t) && !/SHEET\s*TITLE|\bLVL\b|SLAB|LINTEL/i.test(t.t)).sort((a, b) => b.h - a.h)) {
      if (!heads.some(o => Math.hypot(o.x - t.x, o.y - t.y) < 10)) heads.push(t);
    }
    if (heads.length < 2) continue;
    const spread = k => Math.max(...heads.map(t => t[k])) - Math.min(...heads.map(t => t[k]));
    const ax = spread('x') > spread('y') ? 'x' : 'y', i0 = ax === 'x' ? 0 : 1, lo = ax === 'x' ? A.x0 : A.y0, hi = ax === 'x' ? A.x1 : A.y1;
    // how many lines cross each half metre along the stacking
    const BIN = 0.5, bins = new Uint32Array(Math.ceil((hi - lo) / BIN) + 1);
    for (const a of Object.values(layers)) for (let i = 0; i < a.length; i += 4) {
      if (!inA(a[i], a[i + 1])) continue;
      const p = Math.min(a[i + i0], a[i + 2 + i0]), q = Math.max(a[i + i0], a[i + 2 + i0]);
      for (let b = Math.max(0, Math.floor((p - lo) / BIN)); b <= Math.min(bins.length - 1, Math.floor((q - lo) / BIN)); b++) bins[b]++;
    }
    heads.sort((a, b) => a[ax] - b[ax]);
    const cuts = [];
    for (let k = 0; k < heads.length - 1; k++) {
      const b0 = Math.floor((heads[k][ax] - lo) / BIN), b1 = Math.floor((heads[k + 1][ax] - lo) / BIN);
      let best = -1, bestRun = 0, run = 0, min = Infinity, minAt = -1;
      for (let b = b0 + 1; b < b1; b++) {
        if (bins[b] < min) { min = bins[b]; minAt = b; }
        if (bins[b] === 0) { run++; if (run > bestRun) { bestRun = run; best = b - (run >> 1); } } else run = 0;
      }
      const at = best >= 0 ? best : minAt;
      if (at < 0) { cuts.length = 0; break; }
      cuts.push(lo + (at + 0.5) * BIN);
    }
    if (cuts.length !== heads.length - 1) continue;
    const edges = [lo, ...cuts, hi], parts = [];
    for (let k = 0; k < heads.length; k++) {
      const P = ax === 'x' ? { x0: edges[k], y0: A.y0, x1: edges[k + 1], y1: A.y1 } : { x0: A.x0, y0: edges[k], x1: A.x1, y1: edges[k + 1] };
      let n = 0;
      for (const a of Object.values(layers)) for (let i = 0; i < a.length; i += 4) if (a[i] >= P.x0 && a[i] < P.x1 && a[i + 1] >= P.y0 && a[i + 1] < P.y1) n++;
      parts.push({ ...P, n, title: heads[k].t.split('\n')[0].replace(/\s+/g, ' ').trim().slice(0, 60) });
    }
    // a cut through a drawing leaves a floor with a sliver: then the part stays whole, as before
    if (parts.some(p => p.n < 0.15 * A.n / parts.length)) continue;
    areas.splice(ai, 1, ...parts);
    ai += parts.length - 1;
  }
}

export function extractPlan(db, { maxSegments = 600000 } = {}) {
  const unit = guessUnits(db), scale = unit.scale;
  const blocks = new Map((db.tables?.BLOCK_RECORD?.entries || []).map(b => [b.name, b]));
  const modelSpace = (db.tables?.BLOCK_RECORD?.entries || []).find(b => /^\*model_space$/i.test(b.name));
  const roots = modelSpace?.entities?.length ? modelSpace.entities : (db.entities || []).filter(e => !modelSpace || e.ownerBlockRecordSoftId === modelSpace.handle);
  const layerColors = Object.fromEntries((db.tables?.LAYER?.entries || []).map(l => [l.name, l.colorIndex]));
  const layers = {};   // name → number[] (x1, y1, x2, y2, …) in metres
  const texts = [];
  const wi = { rooms: [], blocks: [] }; // the WIESPL drawing standard's room outlines and WI- blocks (js/otdrawing.js reads them)
  let count = 0, skipped = 0;
  const far = v => !Number.isFinite(v) || Math.abs(v) > 1e9; // garbled numbers: lines thousands of km off the sheet
  const seg = (layer, m, x1, y1, x2, y2) => {
    if (count >= maxSegments) { skipped++; return; }
    if (far(x1) || far(y1) || far(x2) || far(y2)) { broken++; return; }
    const [a, b] = ap(m, x1, y1), [c, d] = ap(m, x2, y2);
    (layers[layer] ||= []).push(a * scale, b * scale, c * scale, d * scale); count++;
  };
  const arcPts = (cx, cy, r, a0, a1) => {
    // garbled arcs (huge or missing numbers) would never end the loop below: drop them
    if (![cx, cy, r, a0, a1].every(Number.isFinite) || r <= 0 || r > 1e7 || Math.abs(a0) > 1e4 || Math.abs(a1) > 1e4) { broken++; return []; }
    const TAU = Math.PI * 2;
    a0 = ((a0 % TAU) + TAU) % TAU; a1 = ((a1 % TAU) + TAU) % TAU;
    if (a1 <= a0) a1 += TAU;
    const n = Math.min(72, Math.max(4, Math.ceil((a1 - a0) / (Math.PI / 18))));
    const pts = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    return pts;
  };
  const poly = (layer, m, pts) => { for (let i = 0; i < pts.length - 1; i++) seg(layer, m, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]); };

  // Some older DWGs (e.g. AutoCAD 2000) come out of the reader with nameless blocks and garbage inserts that point at
  // each other: those are skipped, a block never opens inside itself, and the walk has a hard limit so it always ends.
  const path = new Set();
  let visits = 0, broken = 0;
  const MAX_VISITS = 4000000;
  const okScale = v => Number.isFinite(v ?? 1) && Math.abs(v ?? 1) > 1e-6 && Math.abs(v ?? 1) < 1e6;
  const okPoint = p => !p || (Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x) < 1e12 && Math.abs(p.y) < 1e12);
  const walk = (ents, m, parentLayer, depth) => {
    if (depth > 8) return;
    for (const e of ents || []) {
      if (++visits > MAX_VISITS) return;
      if (e.isVisible === false) continue;                       // hidden states of dynamic blocks
      const layer = (e.layer === '0' || !e.layer) && parentLayer ? parentLayer : e.layer || '0';
      const mirror = (e.extrusionDirection?.z ?? 1) < 0;
      const mm = mirror ? mul(m, [-1, 0, 0, 1, 0, 0]) : m;
      switch (e.type) {
        case 'LINE': seg(layer, m, e.startPoint.x, e.startPoint.y, e.endPoint.x, e.endPoint.y); break;
        case 'LWPOLYLINE': case 'POLYLINE2D': case 'POLYLINE3D': {
          const v = e.vertices || []; if (v.length < 2) break;
          const closed = (e.flag & 1) || (e.type === 'LWPOLYLINE' && e.flag & 512) || e.closed; // the DWG reader marks a closed LWPOLYLINE with 512
          if (closed && v.length >= 3 && WI_ROOM.test(layer)) { // WIESPL standard: a room's outline, kept whole (corners in metres)
            const pts = v.map(p => ap(mm, p.x, p.y)).filter(([x, y]) => !far(x) && !far(y)).map(([x, y]) => [x * scale, y * scale]);
            if (pts.length >= 3) wi.rooms.push({ ot: /OT/i.test(layer), layer, pts });
          }
          const list = closed ? [...v, v[0]] : v;
          for (let i = 0; i < list.length - 1; i++) {
            const p = list[i], q = list[i + 1], bulge = p.bulge || 0;
            if (Math.abs(bulge) < 1e-9) { seg(layer, mm, p.x, p.y, q.x, q.y); continue; }
            const ang = 4 * Math.atan(bulge), dx = q.x - p.x, dy = q.y - p.y, chord = Math.hypot(dx, dy);
            if (chord < 1e-9) continue;
            const r = chord / (2 * Math.sin(Math.abs(ang) / 2)), mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
            const h = Math.sqrt(Math.max(0, r * r - (chord / 2) ** 2)) * Math.sign(bulge) * (Math.abs(ang) > Math.PI ? -1 : 1);
            const cx = mx - h * dy / chord, cy = my + h * dx / chord;
            let a0 = Math.atan2(p.y - cy, p.x - cx), a1 = Math.atan2(q.y - cy, q.x - cx);
            const pts = bulge > 0 ? arcPts(cx, cy, r, a0, a1) : arcPts(cx, cy, r, a1, a0).reverse();
            poly(layer, mm, pts);
          }
          break;
        }
        case 'ARC': poly(layer, mm, arcPts(e.center.x, e.center.y, e.radius, e.startAngle, e.endAngle)); break;
        case 'CIRCLE': poly(layer, mm, arcPts(e.center.x, e.center.y, e.radius, 0, Math.PI * 2)); break;
        case 'TEXT': case 'MTEXT': {
          const p = e.insertionPoint || e.startPoint; if (!p) break;
          const t = cleanText(e.text); if (!t) break;
          const [x, y] = ap(m, p.x, p.y);
          if (far(x) || far(y)) { broken++; break; } // a label thrown off the sheet by a garbled drawing
          texts.push({ x: x * scale, y: y * scale, h: (e.textHeight || 100) * scale * Math.hypot(m[0], m[1]), t, layer, w: e.type === 'MTEXT' ? (e.rectWidth || 0) * scale : 0 });
          break;
        }
        case 'INSERT': {
          if (!e.name || path.has(e.name) || !okScale(e.xScale) || !okScale(e.yScale) || !okPoint(e.insertionPoint)) { broken++; break; }
          const b = blocks.get(e.name);
          if (/^WI-/i.test(e.name) && wi.blocks.length < 5000) { // WIESPL standard: the block itself, with where it is, which way it turns and its data
            const M = mul(m, insertMatrix(e, { x: 0, y: 0 })), [x, y] = ap(m, e.insertionPoint?.x || 0, e.insertionPoint?.y || 0);
            const attrs = {};
            for (const a of e.attribs || []) { const k = String(a.tag || '').trim().toUpperCase(), t = typeof a.text === 'string' ? a.text : a.text?.text; if (k) attrs[k] = cleanText(t).slice(0, 80); }
            if (!far(x) && !far(y)) wi.blocks.push({ name: e.name.toUpperCase(), layer, x: x * scale, y: y * scale, rot: Math.atan2(M[1], M[0]), sx: Math.hypot(M[0], M[1]), sy: Math.hypot(M[2], M[3]), attrs });
          }
          if (!b) break;
          path.add(e.name);
          walk(b.entities, mul(m, insertMatrix(e, b.basePoint)), layer, depth + 1);
          path.delete(e.name);
          break;
        }
        default: break; // HATCH, DIMENSION, VIEWPORT, ATTRIB …: not needed for the 3D plan
      }
    }
  };
  walk(roots, [1, 0, 0, 1, 0, 0], null, 0);
  const rescaled = metreParts(layers, texts);

  // separate drawing areas: 10 m grid cells, connected groups, biggest first
  const CELL = 10, cells = new Map();
  for (const [name, a] of Object.entries(layers)) for (let i = 0; i < a.length; i += 4) {
    const k = `${Math.floor(a[i] / CELL)},${Math.floor(a[i + 1] / CELL)}`; cells.set(k, (cells.get(k) || 0) + 1);
  }
  const seen = new Set(), areas = [];
  for (const k of cells.keys()) {
    if (seen.has(k)) continue;
    const stack = [k]; seen.add(k); let n = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    while (stack.length) {
      const c = stack.pop(); n += cells.get(c); const [cx, cy] = c.split(',').map(Number);
      x0 = Math.min(x0, cx * CELL); y0 = Math.min(y0, cy * CELL); x1 = Math.max(x1, (cx + 1) * CELL); y1 = Math.max(y1, (cy + 1) * CELL);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const nk = `${cx + dx},${cy + dy}`; if (cells.has(nk) && !seen.has(nk)) { seen.add(nk); stack.push(nk); } }
    }
    areas.push({ x0, y0, x1, y1, n });
  }
  areas.sort((a, b) => b.n - a.n);
  for (const a of areas.slice(0, 12)) a.title = areaTitle(texts, a);
  splitFloors(areas, layers, texts);
  areas.sort((a, b) => b.n - a.n);
  const round = a => a.map(v => Math.round(v * 1000) / 1000);
  return {
    version: 1, units: 'm', drawingUnits: unit.units, unitsGuessed: unit.guessed, segments: count, skipped, broken, cut: visits > MAX_VISITS, ...(rescaled ? { rescaled } : {}),
    layers: Object.fromEntries(Object.entries(layers).map(([k, v]) => [k, { color: layerColors[k] ?? 7, segs: round(v) }])),
    texts: texts.map(t => ({ ...t, x: Math.round(t.x * 1000) / 1000, y: Math.round(t.y * 1000) / 1000 })),
    areas: areas.slice(0, 12),
    ...(wi.rooms.length || wi.blocks.length ? { wi: {
      rooms: wi.rooms.map(r => ({ ...r, pts: r.pts.map(round) })),
      blocks: wi.blocks.map(b => ({ ...b, x: Math.round(b.x * 1000) / 1000, y: Math.round(b.y * 1000) / 1000, rot: Math.round(b.rot * 1e4) / 1e4, sx: Math.round(b.sx * 1e4) / 1e4, sy: Math.round(b.sy * 1e4) / 1e4 })),
    } } : {}),
  };
}
const WI_ROOM = /^WI-(OT-)?ROOM$/i;

// First guess of what each layer is (the user can change it in the viewer)
export function guessRole(name) {
  const n = String(name).toUpperCase();
  // the WIESPL drawing standard's layers: exact names, no guessing (a room's outline is its inside face, not a wall)
  const WI = { 'WI-OT-ROOM': 'hide', 'WI-ROOM': 'hide', 'WI-ROOM-NAME': 'hide', 'WI-WALL': 'wall', 'WI-GLASS': 'glass', 'WI-DOOR': 'door', 'WI-EQUIP': 'furniture', 'WI-CEIL': 'hide', 'WI-NOTE': 'hide', 'WI-COLUMN': 'column', 'WI-BEAM': 'beam' }[n];
  if (WI) return WI;
  if (/DIM|DEFPOINT|HATCH|VIEWPORT|TITLE|BORDER|GRID|ANNO-SYMB|TICK|^0$/.test(n)) return 'hide';
  if (/TEXT|ANNO|TAG|NOTE|LABEL/.test(n)) return 'hide';
  if (/GLASS|GLAZ|WFRM|WINDOW|WIN\b|CURTAIN WALL/.test(n)) return 'glass';
  if (/DOOR/.test(n)) return 'door';
  if (/BEAM|\bBM\b|B\.O\.B/.test(n)) return 'beam'; // beams under the slab (seen on the ceiling plan): not walls on the floor
  if (/COLUMN|COL\b|STR-R|STRUCT/.test(n)) return 'column';
  if (/WALL|BRWL|BWL|PARTI|PANEL|NICOMAC|HPL|SHAFT/.test(n)) return 'wall';
  if (/FURN|FRN|EQUP|MQUP|SANI|TFIX|FIXT|TOILET|SANITARY|CARP|CRTN|HVAC|GRILLE|FC\b|HUM|LIGHT/.test(n)) return 'furniture';
  if (/STR|STAIR|OVHD|OVHL|DRWG|DRWH/.test(n)) return 'floor';
  return 'floor';
}
