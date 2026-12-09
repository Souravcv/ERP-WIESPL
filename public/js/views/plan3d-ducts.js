// 🌀 The drawing's ducts in 3D, above the false ceiling: a duct drawn with its two sides becomes a box between them,
// a duct drawn with one line a narrow box along it. Supply blue, return green, fresh air cyan, exhaust violet.
// Used by views/plan3d.js ("Ducts" tick box); the ducts' sizes and lengths are counted by duct-boq.js.

export const DUCT_COLOURS = { SAD: 0x2f6fd6, RAD: 0x2f9e55, FAD: 0x1fb3c8, EAD: 0x8d5fd0 };
const DEPTH = 0.35;      // m: how deep a duct is drawn (the plan does not say)
const ABOVE = 0.25;      // m above the wall tops: ducts run above the false ceiling
const SINGLE = 0.25;     // m: width of a duct drawn with one line

// segs: x1, y1, x2, y2 … in plan metres · X, Z: plan → scene · wallH: wall height → a BufferGeometry of boxes
export function ductGeometry(T, segs, X, Z, wallH) {
  const n = segs.length / 4, paired = new Uint8Array(n), out = [], done = new Set();
  const y0 = wallH + ABOVE, y1 = y0 + DEPTH;
  // one box from the four plan corners a, b, c, d (in order round the box)
  const boxOf = (a, b, c, d) => {
    const P = [a, b, c, d].map(([x, y]) => [X(x), Z(y)]);
    const quad = (p, q, r, s) => out.push(...p, ...q, ...r, ...p, ...r, ...s);
    const top = P.map(([x, z]) => [x, y1, z]), bot = P.map(([x, z]) => [x, y0, z]);
    quad(top[0], top[1], top[2], top[3]); quad(bot[3], bot[2], bot[1], bot[0]);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad(bot[i], bot[j], top[j], top[i]); }
  };
  for (let a = 0; a < n; a++) {
    const ax = segs[a * 4], ay = segs[a * 4 + 1], dx = segs[a * 4 + 2] - ax, dy = segs[a * 4 + 3] - ay, L = Math.hypot(dx, dy);
    if (L < 0.03) { paired[a] = 1; continue; }
    const ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
    const minx = Math.min(ax, segs[a * 4 + 2]) - 1.7, maxx = Math.max(ax, segs[a * 4 + 2]) + 1.7, miny = Math.min(ay, segs[a * 4 + 3]) - 1.7, maxy = Math.max(ay, segs[a * 4 + 3]) + 1.7;
    let best = null; // the nearest parallel line beside it is its other side (not a duct further away)
    for (let b = 0; b < n; b++) {
      if (b === a) continue;
      const bx1 = segs[b * 4], by1 = segs[b * 4 + 1], bx2 = segs[b * 4 + 2], by2 = segs[b * 4 + 3];
      if ((bx1 < minx && bx2 < minx) || (bx1 > maxx && bx2 > maxx) || (by1 < miny && by2 < miny) || (by1 > maxy && by2 > maxy)) continue;
      const d1 = (bx1 - ax) * nx + (by1 - ay) * ny, d2 = (bx2 - ax) * nx + (by2 - ay) * ny;
      if (Math.abs(d1 - d2) > 0.02 * Math.max(1, Math.hypot(bx2 - bx1, by2 - by1)) || Math.abs(d1) < 0.08 || Math.abs(d1) > 1.6) continue; // parallel, 80 mm – 1.6 m apart
      const t1 = (bx1 - ax) * ux + (by1 - ay) * uy, t2 = (bx2 - ax) * ux + (by2 - ay) * uy;
      const o0 = Math.max(0, Math.min(t1, t2)), o1 = Math.min(L, Math.max(t1, t2));
      if (o1 - o0 < 0.5 * Math.min(L, Math.abs(t2 - t1))) continue; // the two sides must run side by side
      const d = (d1 + d2) / 2;
      if (!best || Math.abs(d) < Math.abs(best.d)) best = { b, d, o0, o1 };
    }
    if (!best) continue;
    const key = Math.min(a, best.b) + "," + Math.max(a, best.b);
    paired[a] = paired[best.b] = 1;
    if (done.has(key)) continue; // the same pair seen from its other side
    done.add(key);
    const { d, o0, o1 } = best, p = [ax + ux * o0, ay + uy * o0], q = [ax + ux * o1, ay + uy * o1];
    boxOf(p, q, [q[0] + nx * d, q[1] + ny * d], [p[0] + nx * d, p[1] + ny * d]);
  }
  // where a ray from (px, py) along (nx, ny) first meets another duct line (skipping line `self`), within 1.6 m
  const hit = (px, py, nx, ny, self) => {
    let best = Infinity;
    for (let b = 0; b < n; b++) {
      if (b === self) continue;
      const x1 = segs[b * 4], y1 = segs[b * 4 + 1], ex = segs[b * 4 + 2] - x1, ey = segs[b * 4 + 3] - y1;
      if (Math.min(x1, x1 + ex) > px + 1.7 || Math.max(x1, x1 + ex) < px - 1.7 || Math.min(y1, y1 + ey) > py + 1.7 || Math.max(y1, y1 + ey) < py - 1.7) continue;
      const den = nx * ey - ny * ex; if (Math.abs(den) < 1e-9) continue;
      const t = ((x1 - px) * ey - (y1 - py) * ex) / den, u = ((x1 - px) * ny - (y1 - py) * nx) / den;
      if (t > 0.06 && t < 1.6 && u >= -0.02 && u <= 1.02 && t < best) best = t;
    }
    return best;
  };
  // lines with no parallel second side (the curves of an elbow, a taper): filled across to the line facing them;
  // a long line that faces nothing is a duct drawn with one line: a narrow duct along it
  for (let a = 0; a < n; a++) {
    if (paired[a]) continue;
    const ax = segs[a * 4], ay = segs[a * 4 + 1], bx = segs[a * 4 + 2], by = segs[a * 4 + 3], L = Math.hypot(bx - ax, by - ay);
    if (L < 0.01) continue;
    const ux = (bx - ax) / L, uy = (by - ay) / L, mx = (ax + bx) / 2, my = (ay + by) / 2;
    const left = hit(mx, my, -uy, ux, a), right = hit(mx, my, uy, -ux, a);
    if (Number.isFinite(Math.min(left, right))) {
      const s = left <= right ? 1 : -1, nx = -uy * s, ny = ux * s;
      const ta = hit(ax, ay, nx, ny, a), tb = hit(bx, by, nx, ny, a), t = Math.min(left, right);
      const da = Number.isFinite(ta) && Math.abs(ta - t) < 0.4 ? ta : t, db = Number.isFinite(tb) && Math.abs(tb - t) < 0.4 ? tb : t;
      boxOf([ax, ay], [bx, by], [bx + nx * db, by + ny * db], [ax + nx * da, ay + ny * da]);
    } else if (L >= 1.5) {
      const nx = -uy * SINGLE / 2, ny = ux * SINGLE / 2;
      boxOf([ax - nx, ay - ny], [bx - nx, by - ny], [bx + nx, by + ny], [ax + nx, ay + ny]);
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(new Float32Array(out), 3));
  g.computeVertexNormals();
  return g;
}
