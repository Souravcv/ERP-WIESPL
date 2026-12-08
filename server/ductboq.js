// Tentative ducting BOQ of one CAD drawing: kept beside its 3D (data/uploads/plans/<id>.boq.json) and given as Excel
// in WIESPL's ducting BOQ layout (Sr no, item, W, H, W, H, perimeter, length, qty, sq.m, then sq.m per gauge), with the
// formulas left in so the estimator can change a size or length in Excel. The counting is public/js/duct-boq.js.
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { DATA_DIR } from './db.js';
import { KINDS, JOINT_MM, SQFT, GAUGES, calc, totals } from '../public/js/duct-boq.js';

export const boqFile = id => path.join(DATA_DIR, 'uploads', 'plans', `${Number(id)}.boq.json`);
const num = (v, max) => { if (v === '' || v == null) return ''; const n = Number(v); return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n * 1000) / 1000 : ''; };
const str = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

export function clean(b = {}) {
  return {
    title: str(b.title, 150),
    ducts: (Array.isArray(b.ducts) ? b.ducts : []).slice(0, 500).map(r => ({
      loc: str(r.loc, 60), kind: KINDS[r.kind] ? r.kind : 'SAD', w: num(r.w, 5000), h: num(r.h, 5000), len: num(r.len, 1e6), qty: num(r.qty, 1000),
      cfm: num(r.cfm, 1e6) || null, on: r.on !== false, src: str(r.src, 80),
    })),
    items: (Array.isArray(b.items) ? b.items : []).slice(0, 300).map(r => ({ name: str(r.name, 150), unit: str(r.unit, 20), qty: num(r.qty, 1e7), src: str(r.src, 80) })).filter(r => r.name),
    saved_at: new Date().toLocaleString('sv-SE').slice(0, 16),
  };
}
export function read(id) { try { return JSON.parse(fs.readFileSync(boqFile(id), 'utf8')); } catch { return null; } }
export function save(id, body) {
  const b = clean(body);
  fs.mkdirSync(path.dirname(boqFile(id)), { recursive: true });
  fs.writeFileSync(boqFile(id), JSON.stringify(b));
  return b;
}

const thin = { style: 'thin', color: { argb: 'FF9AA5B1' } };
const box = { top: thin, left: thin, bottom: thin, right: thin };
const HEAD = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCE6F1' } };
export async function workbook(b, fileName = '') {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'WIESPL CRM';
  wb.calcProperties.fullCalcOnLoad = true; // the formulas are worked out again when the file is opened
  const ws = wb.addWorksheet('Ducting BOQ', { views: [{ state: 'frozen', ySplit: 4 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = [6, 10, 26, 9, 9, 9, 9, 9, 11, 7, 11, 11, 11, 11, 11, 11].map(width => ({ width }));
  const title = b.title || `Tentative ducting BOQ${fileName ? ` – ${fileName.replace(/\.(dwg|dxf)$/i, '')}` : ''}`;
  ws.mergeCells('A1:P1'); Object.assign(ws.getCell('A1'), { value: title.toUpperCase(), font: { bold: true, size: 13 }, alignment: { horizontal: 'center' } });
  ws.mergeCells('A2:P2'); Object.assign(ws.getCell('A2'), { value: `Tentative: taken off the drawing ${fileName} by the WIESPL CRM on ${b.saved_at || new Date().toLocaleString('sv-SE').slice(0, 16)}. Check risers, drops and sizes against the drawing before quoting.`, font: { italic: true, size: 9, color: { argb: 'FF555555' } }, alignment: { horizontal: 'center' } });
  const head = ['SR NO', 'LOCATION', 'ITEM', 'WIDTH', 'HEIGHT', 'WIDTH', 'HEIGHT', 'PERI', 'LENGTH (mm)', 'QTY', 'SQ.MTR', ...GAUGES.map(g => g[1]), 'CFM'];
  const r4 = ws.getRow(4); r4.values = head;
  r4.eachCell(c => { c.font = { bold: true }; c.fill = HEAD; c.border = box; c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; });
  const rows = b.ducts.filter(r => r.on !== false && calc(r).sqm);
  let n = 5;
  const first = n;
  rows.forEach((r, i) => {
    const R = ws.getRow(n), c = calc(r);
    R.values = [i + 1, r.loc || '', `${r.kind} – ${KINDS[r.kind]}`, r.w, r.h];
    R.getCell(6).value = { formula: `D${n}`, result: r.w }; R.getCell(7).value = { formula: `E${n}`, result: r.h };
    R.getCell(8).value = { formula: `D${n}+E${n}+F${n}+G${n}`, result: c.peri };
    R.getCell(9).value = r.len; R.getCell(10).value = r.qty;
    R.getCell(11).value = { formula: `H${n}*(I${n}+${JOINT_MM})*J${n}/1000000`, result: Math.round(c.sqm * 1000) / 1000 };
    // the gauge columns: the area goes under the gauge of the larger side
    let lo = 0;
    GAUGES.forEach((g, k) => {
      const hi = g[0], col = 12 + k, big = `MAX(D${n},E${n})`;
      const f = hi === Infinity ? `IF(${big}>${lo},K${n},0)` : `IF(AND(${big}>${lo},${big}<=${hi}),K${n},0)`;
      R.getCell(col).value = { formula: f, result: c.gauge === g[1] ? Math.round(c.sqm * 1000) / 1000 : 0 };
      lo = hi;
    });
    R.getCell(16).value = r.cfm || null;
    R.eachCell({ includeEmpty: true }, (cell, col) => { if (col <= 16) { cell.border = box; if (col >= 8 && col <= 15) cell.numFmt = col === 11 || col >= 12 ? '0.000' : '0'; } });
    n++;
  });
  const last = n - 1;
  const T = ws.getRow(n), t = totals(rows);
  T.getCell(3).value = 'TOTAL QUANTITY (SQ.MTR)';
  T.getCell(11).value = { formula: rows.length ? `SUM(K${first}:K${last})` : '0', result: Math.round(t.sqm * 1000) / 1000 };
  GAUGES.forEach((g, k) => { const col = String.fromCharCode(76 + k); T.getCell(12 + k).value = { formula: rows.length ? `SUM(${col}${first}:${col}${last})` : '0', result: Math.round((t.byGauge[g[1]] || 0) * 1000) / 1000 }; });
  T.eachCell(c => { c.font = { bold: true }; c.border = box; if (typeof c.value === 'object') c.numFmt = '0.000'; });
  const S = ws.getRow(n + 1);
  S.getCell(3).value = 'TOTAL QUANTITY (SQ.FT)';
  S.getCell(11).value = { formula: `K${n}*${SQFT}`, result: Math.round(t.sqft * 100) / 100 };
  GAUGES.forEach((g, k) => { const col = String.fromCharCode(76 + k); S.getCell(12 + k).value = { formula: `${col}${n}*${SQFT}`, result: Math.round((t.byGauge[g[1]] || 0) * SQFT * 100) / 100 }; });
  S.eachCell(c => { c.font = { bold: true }; c.border = box; if (typeof c.value === 'object') c.numFmt = '0.00'; });

  // the gauge table and the rule used, as in WIESPL's sheet
  let g = n + 3;
  ws.getCell(`C${g}`).value = 'DUCT GAUGE (by the larger side)'; ws.getCell(`C${g}`).font = { bold: true };
  let lo = 0;
  for (const [hi, gauge, mm] of GAUGES) { g++; ws.getCell(`C${g}`).value = hi === Infinity ? `above ${lo} mm` : `${lo ? lo + 1 : 0} – ${hi} mm`; ws.getCell(`D${g}`).value = gauge; ws.getCell(`E${g}`).value = mm; lo = hi; }
  g += 2;
  ws.getCell(`C${g}`).value = `Sq.mtr = perimeter × (length + ${JOINT_MM} mm for the joints) × qty ÷ 1,000,000. Sq.ft = sq.mtr × ${SQFT}.`;
  ws.getCell(`C${g}`).font = { italic: true, size: 9 };

  if (b.items?.length) {
    g += 2;
    ws.getCell(`C${g}`).value = 'OTHER ITEMS'; ws.getCell(`C${g}`).font = { bold: true };
    g++;
    const H = ws.getRow(g); H.values = ['SR NO', '', 'ITEM', 'UNIT', 'QTY'];
    [1, 3, 4, 5].forEach(c => { const cell = H.getCell(c); cell.font = { bold: true }; cell.fill = HEAD; cell.border = box; });
    b.items.forEach((it, i) => { g++; const R = ws.getRow(g); R.values = [i + 1, '', it.name, it.unit, it.qty === '' ? null : it.qty]; [1, 3, 4, 5].forEach(c => { R.getCell(c).border = box; }); });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
