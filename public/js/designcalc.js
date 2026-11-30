// Design Desk calculations (owner, 30 Nov 2026), shared by the browser (live) and the server (what goes to the quotation).
// Two ways to the cooling: WIESPL's own basis of design (air changes by OT type → supply cfm → TR, as on the client's
// detailed form, brief-fields.js roomCalc) and a heat-load sum (people, lights, equipment, fresh air, walls, roof).
// The larger one is recommended. Every factor of the heat load is a Design rule the Design Head confirms.
import { roomAreas } from './calc.js';
import { roomCalc } from './brief-fields.js';

// [key, label, unit, default, note]: the defaults are common engineering values (ASHRAE handbook level); they are
// marked "not confirmed" until the Design Head saves them.
export const DESIGN_RULES = [
  ['h', 'Outside and inside air'],
  ['outdoor_db_c', 'Outdoor design temperature (dry bulb)', '°C', 40, 'Summer design for the site region'],
  ['outdoor_gr', 'Outdoor moisture', 'grains / lb', 110, 'Monsoon / summer design moisture'],
  ['indoor_gr', 'Indoor moisture at design', 'grains / lb', 56, 'About 20 °C, 55% RH'],
  ['indoor_c', 'Room temperature when the room has none', '°C', 21, ''],
  ['h', 'People, lights, equipment'],
  ['people_sensible', 'Heat per person – sensible', 'BTU/h', 250, 'Standing, light work (surgical team)'],
  ['people_latent', 'Heat per person – latent (moisture)', 'BTU/h', 200, ''],
  ['light_wpsf', 'Lighting when the room has none', 'W / sq ft', 1.5, 'LED panels + OT light'],
  ['h', 'Walls and roof'],
  ['wall_u', 'Wall panel heat gain (U)', 'BTU/h·ft²·°F', 0.06, '50 mm PUF / SS panel'],
  ['wall_dt_c', 'Temperature difference across the walls', '°C', 8, 'Passage / non-AC space next to the room'],
  ['roof_u', 'Ceiling / roof heat gain (U)', 'BTU/h·ft²·°F', 0.08, ''],
  ['roof_dt_sun_c', 'Across the ceiling – open terrace above', '°C', 25, 'Sun-exposed slab'],
  ['roof_dt_c', 'Across the ceiling – another floor above', '°C', 6, ''],
  ['h', 'Margins'],
  ['fan_pct', 'Fan heat', '% of room load', 5, ''],
  ['safety_pct', 'Safety factor', '%', 10, ''],
  ['h', 'Laminar air flow'],
  ['laf_fpm', 'Air speed out of the laminar diffuser', 'ft / min', 35, 'NABH: 25–35 ft/min, unidirectional and downwards'],
  ['fresh_ach', 'Fresh air when the room has none', 'air changes / h', 5, 'As on the WIESPL basis of design'],
];
export const RULE_DEFAULTS = Object.fromEntries(DESIGN_RULES.filter(r => r[0] !== 'h').map(r => [r[0], r[3]]));
export const rulesOf = saved => ({ ...RULE_DEFAULTS, ...Object.fromEntries(Object.entries(saved?.values || {}).filter(([k, v]) => k in RULE_DEFAULTS && Number.isFinite(Number(v))).map(([k, v]) => [k, Number(v)])) });

// What the design engineer fills per room (same keys as the quotation's Basis of Design, plus design-only ones).
export const ROOM_TYPES = {
  'Major OT (Type A)': { specialty: 'Orthopaedics', cls: 'ISO 5 (CLASS 100)', temp: '20C +/-2˚C', rh: 'NMT 55', plenum: "8' x 10'", hepa_loc: 'TERMINAL HEPA FILTER', persons: 6, equip_kw: 2, pressure: '+15 Pa', ot: true },
  'Major OT (Type B)': { specialty: 'General surgery', cls: 'ISO 5 (CLASS 100)', temp: '20C +/-2˚C', rh: 'NMT 55', plenum: "6' x 8'", hepa_loc: 'TERMINAL HEPA FILTER', persons: 6, equip_kw: 2, pressure: '+15 Pa', ot: true },
  'Minor / day-care OT': { specialty: 'Day care', cls: 'ISO 6 (CLASS 1000)', temp: '21C +/-3˚C', rh: 'NMT 55', plenum: "4' x 6'", hepa_loc: 'TERMINAL HEPA FILTER', persons: 4, equip_kw: 1.5, pressure: '+10 Pa', ot: true },
  'Cath Lab / Hybrid OT': { specialty: 'Cath Lab / Hybrid OT', cls: 'ISO 5 (CLASS 100)', temp: '22C +/-2˚C', rh: 'NMT 55', plenum: 'HEPA IN AHU', hepa_loc: 'AHU', persons: 6, equip_kw: 6, pressure: '+15 Pa', ot: true },
  'ICU / NICU': { cls: 'ISO 7 (CLASS 10000)', temp: '22C +/-2˚C', rh: 'NMT 55', plenum: 'HEPA IN AHU', hepa_loc: 'AHU', persons: 8, equip_kw: 3, pressure: '+10 Pa' },
  'Clean passage': { cls: 'ISO 8 (CLASS 100000)', temp: '24C +/-2˚C', rh: 'NMT 60', wall_sides: 2, persons: 2, equip_kw: 0, pressure: '+5 Pa' },
  'Other room': {},
};
const OT_NAME = /THEAT|\bOT\b|OPERATION|CATH|HYBRID|PROCEDURE/i;

const n = v => { const x = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/,/g, '')); return Number.isFinite(x) ? x : 0; };
const r1 = v => Math.round(v * 10) / 10;
export const halfUp = v => Math.ceil(v * 2 - 1e-9) / 2;
// "8' x 10'", "8 × 10 ft", "8x10" → [8, 10]
export const plenumSize = text => { const m = String(text || '').match(/(\d+(?:\.\d+)?)\D+?(\d+(?:\.\d+)?)/); return m ? [Number(m[1]), Number(m[2])] : null; };

export function designRoom(room = {}, rules = RULE_DEFAULTS) {
  const R = { ...RULE_DEFAULTS, ...rules };
  const L = n(room.length), W = n(room.width), H = n(room.height) || 10;
  const area = L * W, volume = L * W * H;
  const areas = roomAreas(room);
  const isOt = room.ot ?? (OT_NAME.test(room.name || '') || !!room.specialty);
  // WIESPL basis of design (the client form's rule): air changes by OT type → supply air → TR
  const bod = isOt && L && W ? roomCalc({ specialty: room.specialty || 'General surgery', length: L, width: W, height: H, laf: room.plenum, slab_height: room.slab_height, above: room.above }) : null;
  const freshAch = room.fresh_ach !== undefined && room.fresh_ach !== '' && room.fresh_ach !== null ? n(room.fresh_ach) : R.fresh_ach;
  const freshCfm = Math.ceil((volume * freshAch) / 60 / 10) * 10;
  const ps = plenumSize(room.plenum);
  const lafArea = ps ? ps[0] * ps[1] : 0;
  const lafCfm = Math.round(lafArea * R.laf_fpm);
  const recommendedCfm = Math.max(bod?.cfm || 0, lafCfm ? Math.ceil(lafCfm / 250) * 250 : 0);
  const cfm = n(room.cfm) || recommendedCfm;
  const ach = volume ? cfm * 60 / volume : 0;

  // heat load, BTU/h
  const tin = n(String(room.temp || '').match(/-?\d+(\.\d+)?/)?.[0]) || R.indoor_c;
  const dT = Math.max(0, R.outdoor_db_c - tin) * 1.8;
  const sun = /sun|terrace/i.test(room.above || '');
  const loads = {
    people: n(room.persons) * (R.people_sensible + R.people_latent),
    lights: (room.light !== undefined && room.light !== '' && room.light !== null ? n(room.light) : R.light_wpsf) * area * 3.412,
    equipment: n(room.equip_kw) * 3412,
    walls: R.wall_u * areas.walls * R.wall_dt_c * 1.8,
    roof: R.roof_u * area * (sun ? R.roof_dt_sun_c : R.roof_dt_c) * 1.8,
    fresh_air: 1.08 * freshCfm * dT + 0.68 * freshCfm * Math.max(0, R.outdoor_gr - R.indoor_gr),
  };
  const roomLoad = Object.values(loads).reduce((s, v) => s + v, 0);
  loads.fan = roomLoad * R.fan_pct / 100;
  const beforeSafety = roomLoad + loads.fan;
  loads.safety = beforeSafety * R.safety_pct / 100;
  const total = beforeSafety + loads.safety;
  const trHeat = total / 12000;
  const trBod = bod?.tr || 0;
  const tr = halfUp(Math.max(trHeat, trBod));

  const checks = [];
  if (!L || !W) checks.push(['bad', 'Enter the room length and width']);
  if (bod && cfm + 1 < bod.cfm) checks.push(['bad', `Supply air ${cfm} cfm is below the WIESPL design of ${bod.cfm} cfm (${r1(bod.acph)} air changes for a Type ${bod.type} OT)`]);
  if (bod && bod.lafOk === false) checks.push(['bad', 'Plenum smaller than the OT table + 1 ft each side (8.7 × 3.7 ft at least)']);
  if (lafCfm && n(room.cfm) && n(room.cfm) + 1 < lafCfm) checks.push(['warn', `Supply air ${n(room.cfm)} cfm is less than the plenum needs at ${R.laf_fpm} ft/min (${lafCfm} cfm)`]);
  if (bod?.voidFt != null && bod.voidFt < 2) checks.push(['warn', `Only ${bod.voidFt} ft above the false ceiling for the plenum and ducts`]);
  if (sun) checks.push(['info', 'Open terrace above: roof heat counted at the sun-exposed difference']);
  if (trHeat > trBod && trBod) checks.push(['info', `Heat load (${r1(trHeat)} TR) is more than the WIESPL air-change rule (${trBod} TR): the heat load is used`]);

  return {
    isOt, area: r1(area), volume: Math.round(volume), areas, bod,
    fresh_ach: freshAch, fresh_cfm: freshCfm, laf_area: lafArea, laf_cfm: lafCfm,
    recommended_cfm: recommendedCfm, cfm, ach: r1(ach),
    loads: Object.fromEntries(Object.entries(loads).map(([k, v]) => [k, Math.round(v)])), btu: Math.round(total), tr_heat: r1(trHeat), tr_bod: trBod, tr,
    checks,
  };
}

// The quotation's Basis of Design room made from a designed room (the id is kept when the room is already there).
export function quotationRoom(room, calc, id) {
  const cooling = room.cooling || 'DX';
  const trText = `${calc.tr} TR`;
  return {
    id, name: room.name, length: n(room.length) || null, width: n(room.width) || null, height: n(room.height) || 10,
    ...(room.wall_sides ? { wall_sides: n(room.wall_sides) } : {}),
    cls: room.cls || '', temp: room.temp || '', rh: room.rh || '', plenum: room.plenum || '',
    hepa_area: room.hepa_area || '', hepa_loc: room.hepa_loc || '',
    cfm: calc.cfm || null, fresh_ach: calc.fresh_ach, persons: n(room.persons) || null, equip_kw: n(room.equip_kw) || null,
    light: room.light !== undefined && room.light !== '' ? n(room.light) : null, cooling, ac_tr: trText,
    dx: /DX/.test(cooling) ? trText : '', chw: /Chilled/.test(cooling) && !/DX/.test(cooling) ? trText : '',
    heater_kw: n(room.heater_kw) || null,
  };
}
