// Air balancing and particle count of one room, with the formulas of WIESPL's own "Air Balancing Sheet" (owner, 2 Dec 2026):
// area of a filter (ft²) = length × width in mm ÷ 92903; CFM = area × average of the 5 velocity readings (FPM).
// Used by the service report screen and its PDF; no screen and no database here (test: tools/test-air-balance.mjs).

export const POINTS = ['Upper left', 'Upper right', 'Lower left', 'Lower right', 'Centre'];
// HEPA sizes per plenum (mm), as on the sheet
const x = (n, l, w) => Array.from({ length: n }, () => [l, w]);
export const PLENUMS = {
  '2 ft × 1 ft': x(1, 610, 305), '4 ft × 4 ft': x(2, 610, 1220), '6 ft × 4 ft': [[762, 1220], [305, 460], [762, 1220], [305, 460]],
  '6 ft × 6 ft': [[762, 915], [762, 915], [305, 762], [305, 762], [762, 915], [762, 915]],
  '6 ft × 8 ft, 1 × 1 lamp': [...x(6, 762, 1220), ...x(2, 305, 1067)], '6 ft × 8 ft, 2 × 2 lamp': [...x(6, 610, 915), ...x(2, 610, 610)],
};
export const RISER = [450, 450];
// What the room needs. OT: NABH Revised Guidelines for Air Conditioning in Operation Theatres (2018), as in nabh.js.
// Other rooms: only what WIESPL designs them for (ISO class), no air-change rule.
export const ROOMS = {
  'OT, general (NABH type B)': { ach: 20, fresh: 4, pa: 2.5, temp: [18, 24], rh: [20, 60], iso: 6 },
  'OT, super-speciality (NABH type A)': { ach: 20, fresh: 4, pa: 2.5, temp: [18, 24], rh: [20, 60], iso: 5 },
  'OT, joint replacement (NABH type A)': { ach: 20, fresh: 4, pa: 2.5, temp: [16, 20], rh: [20, 60], iso: 5 },
  'ICU / NICU': { iso: 7 }, 'Clean passage': { iso: 8 }, 'Other room': {},
};
// ISO 14644-1: the most particles per m³ for a class, at 0.5 µm and 5 µm
export const ISO = { 5: [3520, 29], 6: [35200, 293], 7: [352000, 2930], 8: [3520000, 29300] };
const M3 = 35.3147; // ft³ in a m³
// ISO 14644-1:2015, sampling locations for a floor area (m²)
const LOCATIONS = [[2, 1], [4, 2], [6, 3], [8, 4], [10, 5], [24, 6], [28, 7], [32, 8], [36, 9], [52, 10], [56, 11], [64, 12], [68, 13], [72, 14], [76, 15], [104, 16]];

export const n = v => { if (v === '' || v == null) return null; const y = Number(String(v).replace(/,/g, '')); return Number.isFinite(y) ? y : null; };
const r0 = Math.round, r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
export const opening = (l, w) => ({ l, w, v: ['', '', '', '', ''] });
export const newRoom = (ot = '', design = '') => ({ ot, room: 'OT, general (NABH type B)', plenum: '', design, len: '', wid: '', hgt: '', unit: 'FPM', supply: [], ret: x(4, ...RISER).map(s => opening(...s)), fresh: [], temp: '', rh: '', pa: '', particle: { unit: 'm³', spots: [] }, remark: '' });

// One filter, riser or fresh air opening
export function openingCalc(o, unit) {
  const l = n(o.l), w = n(o.w), read = (o.v || []).map(n).filter(v => v != null);
  const area = l > 0 && w > 0 ? l * w / 92903 : null, avg = read.length ? read.reduce((a, b) => a + b, 0) / read.length * (unit === 'm/s' ? 196.85 : 1) : null;
  return { area: area && r2(area), avg: avg == null ? null : r1(avg), cfm: area && avg != null ? area * avg : null, read: read.length };
}
const total = (list, unit) => { const c = (list || []).map(o => openingCalc(o, unit)), used = c.filter(y => y.cfm != null); return { rows: c, cfm: used.length ? used.reduce((s, y) => s + y.cfm, 0) : null, avg: used.length ? used.reduce((s, y) => s + y.avg, 0) / used.length : null, missing: c.filter(y => y.read > 0 && y.read < 5).length }; };
const inr = v => r0(v).toLocaleString('en-IN');

export function particleCalc(p, iso, areaFt2) {
  const k = p?.unit === 'ft³' ? M3 : 1, spots = (p?.spots || []).map(s => ({ a: n(s.a), b: n(s.b) })).filter(s => s.a != null || s.b != null);
  if (!spots.length) return null;
  const top = key => { const v = spots.map(s => s[key]).filter(y => y != null); return v.length ? Math.max(...v) * k : null; }, a = top('a'), b = top('b');
  const meets = c => (a == null || a <= ISO[c][0]) && (b == null || b <= ISO[c][1]), got = a == null ? null : [5, 6, 7, 8].find(meets) || null;
  const m2 = areaFt2 ? areaFt2 / 10.7639 : null, need = m2 ? (LOCATIONS.find(y => m2 <= y[0]) || [0, 16])[1] : null;
  return { a, b, got, spots: spots.length, need, ok: iso ? meets(iso) && a != null : null };
}

// Everything about one room: totals and the checks. state: ok | look | bad | none (not measured)
export function balance(q) {
  const u = q.unit, L = ROOMS[q.room] || {}, S = total(q.supply, u), R = total(q.ret, u), F = total(q.fresh, u), design = n(q.design), vol = n(q.len) && n(q.wid) && n(q.hgt) ? n(q.len) * n(q.wid) * n(q.hgt) : null, checks = [];
  const add = (name, value, need, state, note = '') => checks.push({ name, value, need, state, note });
  const ach = S.cfm != null && vol ? r1(S.cfm * 60 / vol) : null, fach = F.cfm != null && vol ? r1(F.cfm * 60 / vol) : null, extra = S.cfm != null && R.cfm != null ? S.cfm - R.cfm : null;
  if (design) { const d = S.cfm == null ? null : (S.cfm - design) / design * 100, a = Math.abs(d); add('Supply air', S.cfm == null ? '' : `${inr(S.cfm)} CFM (${d >= 0 ? '+' : '−'}${r0(a)}%)`, `${inr(design)} CFM ± 10%`, d == null ? 'none' : a <= 10 ? 'ok' : a <= 20 ? 'look' : 'bad', d == null || a <= 10 ? '' : d < 0 ? 'Less air than designed: check the pre, fine and HEPA filters, belt and VFD' : 'More air than designed: check the VFD setting'); }
  else if (S.cfm != null) add('Supply air', `${inr(S.cfm)} CFM`, 'Design CFM not given', 'none');
  if (L.ach) add('Air changes', ach == null ? '' : `${ach} per hour`, `At least ${L.ach} per hour`, ach == null ? 'none' : ach >= L.ach ? 'ok' : 'bad', ach != null && ach < L.ach ? 'Too few air changes for this room' : ach == null && !vol ? 'Give the room size' : '');
  else if (ach != null) add('Air changes', `${ach} per hour`, '', 'none');
  if (S.rows.filter(y => y.avg != null).length > 1) {
    const far = S.rows.map((y, i) => ({ i, y })).filter(z => z.y.avg != null && Math.abs(z.y.avg - S.avg) > 0.25 * S.avg);
    add('Evenness of the HEPA filters', `average ${r0(S.avg)} FPM`, 'Each filter within 25% of the average', far.length ? 'look' : 'ok', far.map(z => `HEPA ${z.i + 1}: ${r0(z.y.avg)} FPM`).join(', '));
  }
  if (R.cfm != null) {
    const pct = S.cfm ? extra / S.cfm * 100 : 0, gap = F.cfm != null ? Math.abs(extra - F.cfm) / S.cfm * 100 : null;
    add('Supply against return', extra == null ? `return ${inr(R.cfm)} CFM` : `supply ${inr(S.cfm)}, return ${inr(R.cfm)}: ${extra >= 0 ? inr(extra) + ' more supply' : inr(-extra) + ' more return'}`, 'Supply more than return', extra == null ? 'none' : extra <= 0 ? 'bad' : (gap ?? Math.max(0, pct - 10)) > 15 ? 'look' : 'ok',
      extra == null ? '' : extra <= 0 ? 'The room cannot hold positive pressure: close the return dampers a little' : gap > 15 ? `The extra supply (${inr(extra)}) and the fresh air (${inr(F.cfm)}) do not agree: measure again, look for leakage` : gap == null && pct > 25 ? 'Much air leaves another way: look for leakage, an exhaust or a riser not measured' : '');
  }
  if (L.fresh && F.cfm != null) add('Fresh air changes', fach == null ? `${inr(F.cfm)} CFM` : `${fach} per hour (${inr(F.cfm)} CFM)`, `At least ${L.fresh} per hour`, fach == null ? 'none' : fach >= L.fresh ? 'ok' : 'bad', fach != null && fach < L.fresh ? 'Open the fresh air damper' : '');
  const pa = n(q.pa), t = n(q.temp), rh = n(q.rh), within = (v, [a, b]) => v >= a && v <= b;
  if (L.pa || pa != null) add('Room pressure', pa == null ? '' : `${pa > 0 ? '+' : ''}${pa} Pa`, L.pa ? `Positive, at least ${L.pa} Pa` : 'Positive', pa == null ? 'none' : pa >= (L.pa || 0.1) ? 'ok' : 'bad', pa != null && pa < (L.pa || 0.1) ? 'Check the door seals and the return damper' : '');
  if (L.temp) add('Temperature', t == null ? '' : `${t} °C`, `${L.temp[0]} to ${L.temp[1]} °C`, t == null ? 'none' : within(t, L.temp) ? 'ok' : 'bad'); else if (t != null) add('Temperature', `${t} °C`, '', 'none');
  if (L.rh) add('Humidity', rh == null ? '' : `${rh}%`, `${L.rh[0]} to ${L.rh[1]}%`, rh == null ? 'none' : within(rh, L.rh) ? 'ok' : 'bad'); else if (rh != null) add('Humidity', `${rh}%`, '', 'none');
  const pc = particleCalc(q.particle, L.iso, n(q.len) && n(q.wid) ? n(q.len) * n(q.wid) : null);
  if (pc) add('Particle count', `highest ${pc.a == null ? '—' : inr(pc.a)} at 0.5 µm, ${pc.b == null ? '—' : inr(pc.b)} at 5 µm per m³: ${pc.got ? `ISO class ${pc.got}` : 'above ISO class 8'}`, L.iso ? `ISO class ${L.iso}: ${inr(ISO[L.iso][0])} and ${inr(ISO[L.iso][1])}` : '', pc.ok == null ? 'none' : pc.ok ? (pc.need && pc.spots < pc.need ? 'look' : 'ok') : 'bad',
    pc.ok === false ? 'Check the HEPA filters and their seals, clean the room and count again' : pc.need && pc.spots < pc.need ? `${pc.spots} place(s) counted; this floor area needs ${pc.need}` : '');
  const measured = checks.filter(c => c.state !== 'none' && c.value), result = !measured.length ? 'Not measured' : measured.some(c => c.state === 'bad') ? 'Needs correction' : measured.some(c => c.state === 'look') ? 'Working, to be watched' : 'Within limits';
  return { supply: S, ret: R, fresh: F, vol, ach, fach, extra, particle: pc, checks, result, missing: S.missing + R.missing + F.missing };
}
export const STATE_WORD = { ok: 'OK', look: 'Look', bad: 'Not OK', none: '' };
export const hasBalance = list => (Array.isArray(list) ? list : []).filter(q => q && balance(q).checks.some(c => c.value));
