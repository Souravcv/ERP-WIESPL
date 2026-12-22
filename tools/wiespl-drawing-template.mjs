// Makes the WIESPL drawing standard's AutoCAD files (docs/ot-3d-from-drawing-proposal.md, step D):
//   public/downloads/WIESPL-OT.dwt          the template: WI- layers, door and equipment blocks with their attributes, North arrow, mm
//   public/downloads/WIESPL-OT-sample.dwg   two OTs drawn to the standard (what the CRM reads: js/otdrawing.js)
//   and the same two as .dxf (plain text, opens in any CAD program).
// The DXF is written here (AutoCAD R12 form, no handles needed); the ODA File Converter (free, already used by
// server/plans.js) turns it into an AutoCAD 2018 DWG. Without ODA only the .dxf files are made.
//   node tools/wiespl-drawing-template.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { odaPath } from '../server/plans.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'downloads');

// ---------------------------------------------------------------- the standard
// [name, colour (AutoCAD index), what goes on it]
export const LAYERS = [
  ['WI-OT-ROOM', 4, 'One closed polyline per OT, along the inside face of its finished walls'],
  ['WI-ROOM', 8, 'The same for the other rooms (scrub, prep, recovery, corridor, store)'],
  ['WI-ROOM-NAME', 2, 'The room name, one text inside its polyline: OT-01, OT-02 (CARDIAC), SCRUB-1, CORRIDOR'],
  ['WI-WALL', 7, 'Walls (PPGL, SS, brick): both faces'],
  ['WI-GLASS', 5, 'Glass walls and vision panels'],
  ['WI-DOOR', 30, 'Door blocks only'],
  ['WI-EQUIP', 3, 'Equipment blocks only'],
  ['WI-CEIL', 6, 'Plenum, OT light, pendants, risers seen on the ceiling: blocks'],
  ['WI-COLUMN', 8, 'Columns: a closed outline of each, at its real size (the CRM boxes them in with the wall panels and keeps the wall items clear)'],
  ['WI-BEAM', 40, 'Beams under the slab: both edge lines, and the size written on the beam, width x depth in mm (e.g. 230x600)'],
  ['WI-NOTE', 9, 'Notes, dimensions, hatch: not read for the 3D'],
];
// blocks: insertion point on the wall face (doors: the middle of the opening), the room on the block's +Y side, the wall
// along its X. Ceiling blocks: their centre. Attributes are hidden (they are data, not notes): [tag, prompt, default]
const DOOR_ATTRS = (type, size, main) => [['TYPE', 'Door type (hermetic sliding / automatic swing / swing)', type], ['SIZE', 'Clear opening W x H in mm', size], ['MAIN', "Y if this is the OT's main door", main]];
const TAG = [['TAG', 'Tag on the drawing (P1, X1 …)', '']];
export const BLOCKS = {
  'WI-DOOR-SLIDE': { layer: 'WI-DOOR', what: 'Hermetic sliding door, 1500 clear', attrs: DOOR_ATTRS('hermetic sliding', '1500x2100', 'Y'),
    draw: d => { d.rect(-750, -130, 750, -90); d.line(-750, -150, 2350, -150); d.line(-750, -200, -750, 0); d.line(750, -200, 750, 0); } },
  'WI-DOOR-SWING1': { layer: 'WI-DOOR', what: 'Single leaf swing door, 1000 clear', attrs: DOOR_ATTRS('swing', '1000x2100', ''),
    draw: d => { d.line(-500, 0, -500, 1000); d.arc(-500, 0, 1000, 0, 90); d.line(-500, -200, -500, 0); d.line(500, -200, 500, 0); } },
  'WI-DOOR-SWING2': { layer: 'WI-DOOR', what: 'Double leaf swing door, 1500 clear', attrs: DOOR_ATTRS('swing', '1500x2100', ''),
    draw: d => { d.line(-750, 0, -750, 750); d.arc(-750, 0, 750, 0, 90); d.line(750, 0, 750, 750); d.arc(750, 0, 750, 90, 180); d.line(-750, -200, -750, 0); d.line(750, -200, 750, 0); } },
  'WI-PANEL': { layer: 'WI-EQUIP', what: "Surgeon's control panel (wall)", attrs: [...TAG, ['VER', 'Panel version V1 … V5', 'V3']], draw: d => { d.rect(-575, 0, 575, 80); d.rect(-510, 20, 510, 60); } },
  'WI-XRAY': { layer: 'WI-EQUIP', what: 'X-ray viewer (wall)', attrs: TAG, draw: d => { d.rect(-430, 0, 430, 40); d.line(0, 0, 0, 40); } },
  'WI-BOARD': { layer: 'WI-EQUIP', what: 'Writing board (wall)', attrs: TAG, draw: d => d.rect(-620, 0, 620, 30) },
  'WI-PASSBOX': { layer: 'WI-EQUIP', what: 'Pass box (through the wall)', attrs: TAG, draw: d => { d.rect(-300, -300, 300, 300); d.line(-300, -300, 300, 300); d.line(-300, 300, 300, -300); } },
  'WI-STORE': { layer: 'WI-EQUIP', what: 'Built-in storage cabinet (wall)', attrs: TAG, draw: d => { d.rect(-1145, 0, 1145, 450); for (const x of [-382, 382]) d.line(x, 0, x, 450); } },
  'WI-PICTURE': { layer: 'WI-EQUIP', what: 'Picture glass, floor to ceiling (wall)', attrs: TAG, draw: d => { d.rect(-1200, 0, 1200, 20); d.line(-1200, 20, 1200, 0); } },
  'WI-MONITOR': { layer: 'WI-EQUIP', what: 'Wall monitor / Digital OR screen (wall)', attrs: TAG, draw: d => { d.rect(-550, 0, 550, 80); d.line(-550, 0, 550, 80); d.line(-550, 80, 550, 0); } },
  'WI-SCRUB': { layer: 'WI-EQUIP', what: 'Scrub sink (wall, in the scrub room)', attrs: [...TAG, ['TAPS', 'Number of taps', '2']], draw: d => { d.rect(-900, 0, 900, 600); d.circle(-450, 300, 150); d.circle(450, 300, 150); } },
  'WI-RISER': { layer: 'WI-EQUIP', what: 'Return-air riser (wall, in a corner)', attrs: TAG, draw: d => { d.rect(-300, 0, 300, 300); d.line(-300, 0, 300, 300); } },
  'WI-PENDANT-SURG': { layer: 'WI-CEIL', what: "Surgeon's pendant (ceiling, its centre)", attrs: [...TAG, ['ARMS', 'Arms: 1 or 2', '2']], draw: d => { d.circle(0, 0, 300); d.line(-300, 0, 300, 0); d.line(0, -300, 0, 300); } },
  'WI-PENDANT-ANAES': { layer: 'WI-CEIL', what: 'Anaesthesia pendant (ceiling, its centre)', attrs: [...TAG, ['ARMS', 'Arms: 1 or 2', '1']], draw: d => { d.circle(0, 0, 250); d.line(-250, 0, 250, 0); } },
  'WI-OTLIGHT': { layer: 'WI-CEIL', what: 'OT light (ceiling, its centre)', attrs: [...TAG, ['DOMES', 'Domes: 1, 2 or 3', '2']], draw: d => { d.circle(0, 0, 120); d.circle(-380, 0, 300); d.circle(380, 0, 300); } },
  'WI-LAF': { layer: 'WI-CEIL', what: 'Laminar air-flow plenum (ceiling, its centre)', attrs: [...TAG, ['SIZE', 'Plenum size in feet: 4x6, 4x8, 6x8, 8x10, 10x10', '8x10']], draw: d => { d.rect(-1219, -1524, 1219, 1524); d.rect(-1119, -1424, 1119, 1424); } },
  'WI-NORTH': { layer: 'WI-NOTE', what: 'North arrow: its arrow points North', attrs: [],
    draw: d => { d.circle(0, 0, 450); d.poly([[0, 650], [-220, -300], [0, -120], [220, -300]], true); d.poly([[-120, 700], [-120, 950], [120, 700], [120, 950]], false); } },
};

// ---------------------------------------------------------------- a tiny R12 DXF writer
function dxfWriter() {
  const out = [];
  const g = (code, v) => out.push(String(code), typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : String(v));
  const ent = (type, layer) => { g(0, type); g(8, layer); };
  const draw = (layer = '0', T = p => p) => {
    const P = (x, y) => T([x, y]);
    return {
      line(x1, y1, x2, y2) { const [a, b] = P(x1, y1), [c, d] = P(x2, y2); ent('LINE', layer); g(10, a); g(20, b); g(30, 0); g(11, c); g(21, d); g(31, 0); },
      poly(pts, closed) { ent('POLYLINE', layer); g(66, 1); g(10, 0); g(20, 0); g(30, 0); g(70, closed ? 1 : 0); for (const [x, y] of pts) { const [a, b] = P(x, y); ent('VERTEX', layer); g(10, a); g(20, b); g(30, 0); } ent('SEQEND', layer); },
      rect(x0, y0, x1, y1) { this.poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true); },
      circle(x, y, r) { const [a, b] = P(x, y); ent('CIRCLE', layer); g(10, a); g(20, b); g(30, 0); g(40, r); },
      arc(x, y, r, a0, a1) { const [a, b] = P(x, y); ent('ARC', layer); g(10, a); g(20, b); g(30, 0); g(40, r); g(50, a0); g(51, a1); },
      text(x, y, h, t, lay = layer) { const [a, b] = P(x, y); ent('TEXT', lay); g(10, a); g(20, b); g(30, 0); g(40, h); g(1, t); },
    };
  };
  return { out, g, ent, draw };
}

function makeDxf({ entities, extents }) {
  const w = dxfWriter(), { g, ent } = w;
  g(0, 'SECTION'); g(2, 'HEADER');
  g(9, '$ACADVER'); g(1, 'AC1009');
  g(9, '$INSBASE'); g(10, 0); g(20, 0); g(30, 0);
  g(9, '$EXTMIN'); g(10, extents[0]); g(20, extents[1]); g(30, 0);
  g(9, '$EXTMAX'); g(10, extents[2]); g(20, extents[3]); g(30, 0);
  g(9, '$INSUNITS'); g(70, 4); // millimetres
  g(9, '$MEASUREMENT'); g(70, 1); // metric
  g(9, '$LUNITS'); g(70, 2); g(9, '$LUPREC'); g(70, 0);
  g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'TABLES');
  g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 1); g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 0); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, 0); g(0, 'ENDTAB');
  g(0, 'TABLE'); g(2, 'LAYER'); g(70, LAYERS.length + 1);
  for (const [n, c] of [['0', 7], ...LAYERS]) { g(0, 'LAYER'); g(2, n); g(70, 0); g(62, c); g(6, 'CONTINUOUS'); }
  g(0, 'ENDTAB');
  g(0, 'TABLE'); g(2, 'STYLE'); g(70, 1); g(0, 'STYLE'); g(2, 'STANDARD'); g(70, 0); g(40, 0); g(41, 1); g(50, 0); g(71, 0); g(42, 250); g(3, 'txt'); g(4, ''); g(0, 'ENDTAB');
  g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'BLOCKS');
  for (const [name, b] of Object.entries(BLOCKS)) {
    g(0, 'BLOCK'); g(8, '0'); g(2, name); g(70, b.attrs.length ? 2 : 0); g(10, 0); g(20, 0); g(30, 0); g(3, name);
    b.draw(w.draw('0'));
    b.attrs.forEach(([tag, prompt, def], i) => { ent('ATTDEF', '0'); g(10, 0); g(20, -250 - i * 120); g(30, 0); g(40, 100); g(1, def); g(3, prompt); g(2, tag); g(70, 1); });
    g(0, 'ENDBLK'); g(8, '0');
  }
  g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  entities(w);
  g(0, 'ENDSEC'); g(0, 'EOF');
  return w.out.join('\r\n') + '\r\n';
}

// a block placed: at (x, y), turned rot degrees, with attribute values (the block's defaults otherwise)
function insert(w, name, x, y, rot = 0, values = {}) {
  const { g, ent } = w, b = BLOCKS[name];
  ent('INSERT', b.layer); if (b.attrs.length) g(66, 1); g(2, name); g(10, x); g(20, y); g(30, 0); g(50, rot);
  if (!b.attrs.length) return;
  const r = (rot * Math.PI) / 180;
  b.attrs.forEach(([tag, , def], i) => {
    const ly = -250 - i * 120, ax = x - Math.sin(r) * ly, ay = y + Math.cos(r) * ly;
    ent('ATTRIB', b.layer); g(10, ax); g(20, ay); g(30, 0); g(40, 100); g(1, values[tag] ?? def); g(2, tag); g(70, 1); g(50, rot);
  });
  ent('SEQEND', b.layer);
}

// ---------------------------------------------------------------- the sample: two OTs, a scrub room and the corridor
// walls: [x0, y0, x1, y1] inside face of a rectangular room; gaps: openings [side, from, to] along that side
function wallsAround(d, [x0, y0, x1, y1], gaps = [], t = 100) {
  const sides = { bottom: [[x0 - t, y0 - t], [x1 + t, y0 - t], [x0, y0], [x1, y0], 'x'], top: [[x0 - t, y1 + t], [x1 + t, y1 + t], [x0, y1], [x1, y1], 'x'], left: [[x0 - t, y0 - t], [x0 - t, y1 + t], [x0, y0], [x0, y1], 'y'], right: [[x1 + t, y0 - t], [x1 + t, y1 + t], [x1, y0], [x1, y1], 'y'] };
  for (const [side, [o0, o1, i0, i1, ax]] of Object.entries(sides)) {
    const k = ax === 'x' ? 0 : 1, cuts = gaps.filter(q => q[0] === side).map(q => [q[1], q[2]]).sort((a, b) => a[0] - b[0]);
    for (const [p, q] of [[o0, o1], [i0, i1]]) {
      let from = p[k];
      const seg = (a, b) => { if (b - a < 1) return; const A = [...p], B = [...p]; A[k] = a; B[k] = b; d.line(A[0], A[1], B[0], B[1]); };
      for (const [a, b] of cuts) { seg(from, a); from = b; }
      seg(from, q[k]);
      if (cuts.length) for (const [a, b] of cuts) for (const v of [a, b]) { const A = [...i0], B = [...o0]; A[k] = v; B[k] = v; d.line(A[0], A[1], B[0], B[1]); }
    }
  }
}

function sample(w) {
  const room = (layer, pts, name, nx, ny, h = 250) => { w.draw(layer).poly(pts, true); w.draw('WI-ROOM-NAME').text(nx, ny, h, name); };
  const rect = ([x0, y0, x1, y1]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const walls = w.draw('WI-WALL');
  // OT-01: 6500 x 6000, main door in the middle of the bottom wall, from the corridor below
  const A = [0, 0, 6500, 6000];
  room('WI-OT-ROOM', rect(A), 'OT-01', 2700, 3300);
  wallsAround(walls, A, [['bottom', 2500, 4000]]);
  insert(w, 'WI-DOOR-SLIDE', 3250, 0, 0, { MAIN: 'Y' });
  insert(w, 'WI-PANEL', 0, 3000, 270, { TAG: 'P1', VER: 'V3' });        // wall 2 (left), middle
  insert(w, 'WI-XRAY', 0, 4900, 270, { TAG: 'X1' });                    // wall 2, right end
  insert(w, 'WI-PICTURE', 3250, 6000, 180, { TAG: 'G1' });              // wall 3 (facing), middle
  insert(w, 'WI-STORE', 5100, 6000, 180, { TAG: 'S1' });                // wall 3, right end
  insert(w, 'WI-PASSBOX', 6500, 4900, 90, { TAG: 'PB1' });              // wall 4 (right), left end
  insert(w, 'WI-BOARD', 6500, 3000, 90, { TAG: 'B1' });                 // wall 4, middle
  insert(w, 'WI-MONITOR', 1100, 0, 0, { TAG: 'M1' });                   // wall 1 (door wall), right end
  for (const [x, y, r] of [[300, 0, 0], [6500, 300, 90], [6200, 6000, 180], [0, 5700, 270]]) insert(w, 'WI-RISER', x, y, r);
  insert(w, 'WI-LAF', 3250, 3000, 0, { SIZE: '8x10' });
  insert(w, 'WI-OTLIGHT', 3250, 3000, 0, { DOMES: '2' });
  insert(w, 'WI-PENDANT-SURG', 1700, 3600, 0, { ARMS: '2' });
  insert(w, 'WI-PENDANT-ANAES', 3250, 4700, 0, { ARMS: '1' });
  // a beam across OT-01, 230 wide and 750 deep (it comes 150 mm below the 3 m ceiling under a 3.6 m slab), and the slab
  const beam = w.draw('WI-BEAM'); beam.line(-100, 3885, 6600, 3885); beam.line(-100, 4115, 6600, 4115); beam.text(5000, 4180, 120, '230x750');
  w.draw('WI-NOTE').text(400, 500, 150, 'SLAB 3600');
  // OT-02 (CARDIAC): 7000 x 6500, main door (double swing) in the middle of the left wall, a door to the scrub room
  const B = [7700, 0, 14700, 6500];
  room('WI-OT-ROOM', rect(B), 'OT-02 (CARDIAC)', 9800, 3300);
  wallsAround(walls, B, [['left', 2500, 4000], ['top', 12700, 13700]]);
  insert(w, 'WI-DOOR-SWING2', 7700, 3250, 270, { MAIN: 'Y' });
  insert(w, 'WI-DOOR-SWING1', 13200, 6500, 180, { TYPE: 'automatic swing' });
  insert(w, 'WI-PANEL', 11200, 6500, 180, { TAG: 'P2', VER: 'V1' });   // wall 2 (left, seen from the door): the top
  insert(w, 'WI-MONITOR', 14700, 3250, 90, { TAG: 'M2' });             // wall 3 (facing): the right side
  w.draw('WI-COLUMN').poly([[10900, 6100], [11500, 6100], [11500, 6600], [10900, 6600]], true); // a 600 x 500 column on wall 2, 400 mm into the room: the panel moves clear of it
  // the scrub room above OT-02, the corridor below both
  const C = [11700, 6700, 14700, 9200];
  room('WI-ROOM', rect(C), 'SCRUB-1', 12600, 8000, 200);
  wallsAround(walls, C, [['bottom', 12700, 13700]]);
  insert(w, 'WI-SCRUB', 13200, 9200, 180, { TAPS: '3' });
  room('WI-ROOM', rect([-2000, -2600, 16700, -100]), 'CORRIDOR', 6500, -1500);
  insert(w, 'WI-NORTH', 17500, 7500, 0);
  w.draw('WI-NOTE').text(0, -3600, 300, 'WIESPL drawing standard - sample: two OTs. All dimensions in mm.');
}

function template(w) {
  insert(w, 'WI-NORTH', 0, 0, 0);
  const d = w.draw('WI-NOTE');
  [['WIESPL OT drawing template - draw in mm, 1:1, plan in model space', 300],
    ['Each OT: one closed polyline on WI-OT-ROOM (inside face of the walls) and its name on WI-ROOM-NAME inside it', 180],
    ['Doors and items: insert the WI- blocks (INSERT): door at the middle of its opening, items on the wall face, the room on the block side', 180],
    ['Turn the North arrow (WI-NORTH) to point North. Save as AutoCAD 2018 DWG. The CRM reads the rest by itself', 180]]
    .forEach(([t, h], i) => d.text(1500, 600 - i * 450, h, t));
}

// ---------------------------------------------------------------- the one page for the draughtsman (A4, prints as is)
function standardPage() {
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const attrs = b => (b.attrs.length ? b.attrs.map(([t, p]) => `<code>${t}</code> ${esc(p)}`).join('<br>') : '');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>WIESPL drawing standard for OTs</title>
<style>
@page { size: A4; margin: 12mm; }
body { font: 12.5px/1.4 "Segoe UI", system-ui, sans-serif; color: #15202f; max-width: 186mm; margin: 0 auto; padding: 10px; }
h1 { font-size: 20px; margin: 0 0 2px; color: #1f4e9a; } h2 { font-size: 14px; margin: 14px 0 4px; color: #1f4e9a; }
p { margin: 4px 0; } table { border-collapse: collapse; width: 100%; } th, td { border: 1px solid #c9d1db; padding: 3px 6px; text-align: left; vertical-align: top; }
th { background: #eef2f7; } code { font: 600 11.5px Consolas, monospace; } .files a { margin-right: 14px; font-weight: 600; }
.check { border: 2px solid #5cb85c; border-radius: 6px; padding: 6px 10px; margin-top: 12px; } .muted { color: #5a6878; }
@media print { .files { display: none; } }
</style></head><body>
<h1>WIESPL drawing standard for operation theatres</h1>
<p class="muted">A drawing made this way fills every OT's details in the CRM by itself: its size, the main door, the other doors, what is on each wall, the ceiling and North. The 3D and the client film are then built from it, with no guessing.</p>
<p class="files">Files: <a href="WIESPL-OT.dwt" download>WIESPL-OT.dwt</a> (AutoCAD template) <a href="WIESPL-OT-sample.dwg" download>WIESPL-OT-sample.dwg</a> (two OTs drawn this way) <a href="WIESPL-OT-template.dxf" download>template .dxf</a> <a href="WIESPL-OT-sample.dxf" download>sample .dxf</a></p>
<h2>Set-up</h2>
<p>Start a new drawing from <b>WIESPL-OT.dwt</b> (it has the layers and blocks below). Units <b>mm</b>, drawn 1:1 (a 6 m wall is 6000 long). The <b>plan only</b> in model space; sections, details and the title block on layouts, or 50 m away. Turn the North arrow <code>WI-NORTH</code> to point North. In each OT write the slab height as a text, e.g. <code>SLAB 3600</code> (floor to the bottom of the slab, mm), and draw its columns and beams on <code>WI-COLUMN</code> / <code>WI-BEAM</code>. Save as <b>AutoCAD 2018 DWG</b> (or DXF).</p>
<h2>Layers (exact names)</h2>
<table><tr><th>Layer</th><th>What goes on it</th></tr>${LAYERS.map(([n, , w]) => `<tr><td><code>${n}</code></td><td>${esc(w)}</td></tr>`).join('')}</table>
<h2>Blocks (insert them; do not explode them)</h2>
<p>Doors: the insertion point at the <b>middle of the opening</b>, on the wall line. Wall items: the insertion point on the <b>wall face</b>. Turn each block so its drawing stands out from the wall into the room, as in the sample. Ceiling items: their centre. Fill the attributes when asked; <code>MAIN</code> = Y on the OT's main door.</p>
<table><tr><th>Block</th><th>Layer</th><th>What</th><th>Attributes</th></tr>${Object.entries(BLOCKS).map(([n, b]) => `<tr><td><code>${n}</code></td><td>${b.layer}</td><td>${esc(b.what)}</td><td>${attrs(b)}</td></tr>`).join('')}</table>
<h2>Which wall an item is on</h2>
<p>Nothing to write: the CRM takes the nearest wall of the OT's outline. Walls are numbered from the main door, standing in it and looking in: <b>1</b> the door's own wall, <b>2</b> left, <b>3</b> facing the door, <b>4</b> right. Along a wall, the third nearest your left hand (facing that wall from inside) is its left end, then the middle, then the right end.</p>
<div class="check"><b>Ten-second check before sending:</b> every OT has one closed polyline on <code>WI-OT-ROOM</code> with its name inside it on <code>WI-ROOM-NAME</code> · every door and item is a <code>WI-</code> block, not exploded · one door has <code>MAIN</code> = Y · units are mm · the North arrow is there.</div>
<p class="muted">Client drawings: copy the client's plan into this template (the WIESPL scope drawing), trace each OT's polyline and drop in the blocks: about 15–30 minutes per OT. In the CRM, attach the DWG to the enquiry and open it with 🧊 3D.</p>
</body></html>
`;
}

// ---------------------------------------------------------------- write, and convert with ODA
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'WIESPL-drawing-standard.html'), standardPage());
const files = {
  'WIESPL-OT-template': makeDxf({ entities: template, extents: [-1000, -1500, 20000, 1500] }),
  'WIESPL-OT-sample': makeDxf({ entities: sample, extents: [-2500, -4000, 18500, 9800] }),
};
for (const [n, text] of Object.entries(files)) fs.writeFileSync(path.join(OUT, n + '.dxf'), text);
console.log('DXF written:', Object.keys(files).map(n => n + '.dxf').join(', '));
const exe = odaPath();
if (!exe) { console.log('ODA File Converter not found: no DWG made.'); process.exit(0); }
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wiespl-tpl-')), inDir = path.join(work, 'in'), outDir = path.join(work, 'out');
fs.mkdirSync(inDir); fs.mkdirSync(outDir);
for (const n of Object.keys(files)) fs.copyFileSync(path.join(OUT, n + '.dxf'), path.join(inDir, n + '.dxf'));
execFileSync(exe, [inDir, outDir, 'ACAD2018', 'DWG', '0', '1', '*.DXF'], { timeout: 120000, windowsHide: true });
const got = n => path.join(outDir, n + '.dwg');
if (!fs.existsSync(got('WIESPL-OT-template')) || !fs.existsSync(got('WIESPL-OT-sample'))) throw new Error('ODA made no DWG: ' + fs.readdirSync(outDir).join(', '));
fs.copyFileSync(got('WIESPL-OT-template'), path.join(OUT, 'WIESPL-OT.dwt')); // a template is a DWG saved as .dwt
fs.copyFileSync(got('WIESPL-OT-sample'), path.join(OUT, 'WIESPL-OT-sample.dwg'));
fs.rmSync(work, { recursive: true, force: true });
console.log('DWG written: WIESPL-OT.dwt, WIESPL-OT-sample.dwg');
