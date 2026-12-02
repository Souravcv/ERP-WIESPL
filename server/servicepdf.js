// The service report as a PDF file: call, work, result, checklist, testing, air balancing with its calculations, particle
// count, photos and the client's signature. Sent by email from the CRM or shared from the phone (owner, 2 Dec 2026).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, getSettings, audit } from './db.js';
import { HttpError } from './crud.js';
import { listAttachments, attachmentFile } from './roles.js';
import { sendDocument } from './mail.js';
import { createPdf } from './pdf.js';
import { balance, hasBalance, POINTS, STATE_WORD, n } from '../public/js/airbalance.js';

const LOGO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'logo.jpeg');
const dmy = d => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : ''), full = o => Object.entries(o || {}).some(([k, v]) => !['timing', 'ot', 'damper'].includes(k) && v !== '' && v != null);
const TONE = { ok: '1e7d3a', look: '9a6400', bad: 'b42318', none: '5b6b80' }, FILL = { ok: 'e3f4e8', look: 'fdf1d8', bad: 'fde8e6' };
const num = v => (v == null ? '' : Math.round(v).toLocaleString('en-IN'));

export function reportPdf(r) {
  const s = getSettings(), rooms = hasBalance(r.balance), signed = r.status === 'Completed', name = `${r.report_no} ${r.hospital || ''}`.trim();
  const d = createPdf({ title: name, foot: () => [s.company_name, s.phone, s.email, r.report_no].filter(Boolean).join('  ·  ') });
  let first = true;
  d.onPage = () => {
    if (!first) { d.lines(d.wrap(`Service report ${r.report_no}, ${r.hospital || ''}`, d.w, { size: 8 }).slice(0, 1), d.M, d.y, { size: 8, color: '5b6b80' }); d.y += 14; return; }
    first = false;
    if (fs.existsSync(LOGO)) d.image(fs.readFileSync(LOGO), d.M, d.y, 70, 52);
    d.lines(d.wrap(s.company_name, d.w - 80, { size: 13, bold: true }).slice(0, 1), d.M + 80, d.y, { size: 13, bold: true, color: '1f4e9a' });
    const a = d.wrap([s.reg_address, [s.phone, s.email, s.website].filter(Boolean).join('  ·  ')].filter(Boolean).join('\n'), d.w - 80, { size: 8 }).slice(0, 4);
    d.lines(a, d.M + 80, d.y + 18, { size: 8, color: '5b6b80' });
    d.y += 60; d.line(d.M, d.y, d.M + d.w, d.y, '1f4e9a', 1.2); d.y += 6;
    d.text(rooms.length ? 'SERVICE AND AIR BALANCING REPORT' : 'SERVICE REPORT', { size: 13, bold: true, align: 'center', gap: 4 });
    if (!signed) d.text('DRAFT: not signed by the client yet', { size: 9, bold: true, color: 'b42318', align: 'center' });
  };
  d.page();
  d.pairs([['Report no', r.report_no], ['Date', [dmy(r.date), r.time_in].filter(Boolean).join(', ')], ['Hospital', r.hospital], ['Type of call', r.call_type], ['Contact', [r.contact_name, r.mobile].filter(Boolean).join(', ')], ['Attended by', r.attended_by],
    ['Complaint', r.ticket_id_label], ['Visit', r.visit], ['OT / room', r.ot_no], ['AHU', r.ahu_capacity && `${r.ahu_capacity}${/cfm/i.test(r.ahu_capacity) ? '' : ' CFM'}`], ['AC', r.ac_tr && `${r.ac_tr} TR${r.odu_count ? `, ${r.odu_count} ODU` : ''}`], ['PLC / GSM no', [r.plc_sr, r.gsm_sr].filter(Boolean).join(' / ')]]);

  // the result of the air balancing first: what the client wants to know
  const calc = rooms.map(q => ({ q, c: balance(q) }));
  if (calc.length) {
    d.head('Result of the air balancing');
    d.table([{ t: 'Room', w: 14 }, { t: 'Supply CFM', w: 10, align: 'right' }, { t: 'Return CFM', w: 10, align: 'right' }, { t: 'Air changes / h', w: 10, align: 'right' }, { t: 'Pressure Pa', w: 9, align: 'right' }, { t: 'Temp °C', w: 8, align: 'right' }, { t: 'RH %', w: 7, align: 'right' }, { t: 'Particles', w: 10 }, { t: 'Result', w: 18 }],
      calc.map(({ q, c }) => { const st = c.result === 'Within limits' ? 'ok' : c.result === 'Needs correction' ? 'bad' : c.result === 'Not measured' ? 'none' : 'look'; return [{ t: q.ot || 'Room', bold: true }, num(c.supply.cfm), num(c.ret.cfm), c.ach ?? '', n(q.pa) ?? '', n(q.temp) ?? '', n(q.rh) ?? '', c.particle ? (c.particle.got ? `ISO ${c.particle.got}` : 'above ISO 8') : '', { t: c.result, bold: true, color: TONE[st], fill: FILL[st] }]; }));
  }
  if (r.problem) { d.head('Problem observed'); d.text(r.problem); }
  if (r.work_done) { d.head('Work done'); d.text(r.work_done); }
  if (r.result) { d.head('Result'); d.text(r.result, { bold: true, color: r.result === 'Solved' ? TONE.ok : TONE.look, size: 10 }); if (r.result !== 'Solved' && r.next_action) d.text(`Next step: ${r.next_action}${r.revisit_date ? ` (visit on ${dmy(r.revisit_date)})` : ''}`); }
  const mat = (r.material_used || []).filter(l => Number(l.qty) > 0);
  if (mat.length) { d.head('Material used'); d.table([{ t: 'Material', w: 60 }, { t: 'Qty', w: 14, align: 'right' }, { t: 'Remark', w: 26 }], mat.map(l => [l.description || l.item_id_label || '', `${l.qty} ${l.uom || ''}`, l.remark || ''])); }

  for (const { q, c } of calc) {
    d.head(`Air balancing: ${q.ot || 'room'}`);
    d.pairs([['Kind of room', q.room], ['Plenum', q.plenum], ['Room size', c.vol ? `${q.len} × ${q.wid} × ${q.hgt} ft = ${num(c.vol)} cubic ft` : ''], ['Design supply air', n(q.design) ? `${num(n(q.design))} CFM` : '']]);
    d.table([{ t: 'Check', w: 20 }, { t: 'Measured', w: 30 }, { t: 'Needed', w: 24 }, { t: '', w: 8 }, { t: 'Remark', w: 30 }], c.checks.filter(k => k.value).map(k => [{ t: k.name, bold: true }, k.value, k.need, { t: STATE_WORD[k.state], bold: true, color: TONE[k.state], fill: FILL[k.state] }, k.note]));
    const part = (title, list, sum, unit) => {
      if (sum.cfm == null) return;
      d.space(62);
      d.text(title, { bold: true, size: 9, gap: 1 });
      d.table([{ t: 'No', w: 7 }, { t: 'Size mm', w: 13 }, { t: 'Area ft²', w: 9, align: 'right' }, ...POINTS.map(p => ({ t: p, w: 9, align: 'right' })), { t: 'Average FPM', w: 11, align: 'right' }, { t: 'CFM', w: 9, align: 'right' }],
        [...list.map((o, i) => [String(i + 1), o.l && o.w ? `${o.l} × ${o.w}` : '', sum.rows[i].area ?? '', ...POINTS.map((_, k) => String(o.v?.[k] ?? '')), sum.rows[i].avg ?? '', num(sum.rows[i].cfm)]).filter((_, i) => sum.rows[i].cfm != null), [{ t: 'Total', bold: true }, '', '', '', '', '', '', '', '', { t: num(sum.cfm), bold: true }]]);
      if (unit === 'm/s') { d.y -= 4; d.text('Velocity read in m/s (1 m/s = 196.85 FPM)', { size: 7.5, color: '5b6b80' }); }
    };
    part('Supply air: velocity at each HEPA filter', q.supply || [], c.supply, q.unit); part('Return air: velocity at each riser', q.ret || [], c.ret, q.unit); part('Fresh air', q.fresh || [], c.fresh, q.unit);
    const spots = (q.particle?.spots || []).filter(p => n(p.a) != null || n(p.b) != null);
    if (spots.length) { d.space(62); d.text(`Particle count at rest, per ${q.particle.unit === 'ft³' ? 'cubic foot' : 'cubic metre'}`, { bold: true, size: 9, gap: 1 }); d.table([{ t: 'Place', w: 40 }, { t: '0.5 µm and larger', w: 30, align: 'right' }, { t: '5 µm and larger', w: 30, align: 'right' }], spots.map((p, i) => [p.at || `Place ${i + 1}`, num(n(p.a)), num(n(p.b))])); }
    if (q.remark) d.text(`Remark: ${q.remark}`);
  }
  if (calc.length) d.text(`How it is worked out: area of a filter = length × width; CFM = area × average of 5 velocity readings; air changes = total supply CFM × 60 ÷ room volume. Limits for operation theatres: NABH Revised Guidelines for Air Conditioning in Operation Theatres (2018). Particle classes: ISO 14644-1.${r.instrument ? ` Instrument: ${r.instrument}.` : ''}`, { size: 7.5, color: '5b6b80' });

  const read = (r.readings || []).filter(full), damp = (r.dampers || []).filter(full), fixed = [['VFD', r.vfd_hz && `${r.vfd_hz} Hz`], ['HEPA pressure', r.hepa_pa && `${r.hepa_pa} Pa`], ['Room pressure', r.positive_pa && `${r.positive_pa} Pa`], ['Outside temperature', r.ambient_c && `${r.ambient_c} °C`], ['Tests done', [].concat(r.tests_done || []).join(', ')], ['Particle count', [r.particle_count, r.particle_result].filter(Boolean).join(', ')]].filter(x => x[1]);
  if (read.length || fixed.length) {
    d.head('Testing readings');
    d.pairs(fixed);
    if (read.length) { const C = [['timing', 'Time'], ['ot_temp', 'OT °C'], ['rh', 'RH %'], ['comp1', 'AC1 A'], ['comp2', 'AC2 A'], ['blower', 'Blower A'], ['heater_r', 'Heater R'], ['heater_y', 'Heater Y'], ['heater_b', 'Heater B'], ['coil', 'Coil °C'], ['suction', 'Suction PSI'], ['discharge', 'Disch. PSI'], ['remark', 'Remark']].filter(([k]) => read.some(y => y[k] !== '' && y[k] != null)); d.table(C.map(([k, t]) => ({ t, w: k === 'remark' ? 18 : 9 })), read.map(y => C.map(([k]) => String(y[k] ?? '')))); }
  }
  if (damp.length) { d.head('Dampers'); d.table(['OT', 'Damper', 'Size', 'Qty', 'Opening %', 'Velocity / CFM', 'Condition', 'Remark'].map((t, i) => ({ t, w: i === 7 ? 20 : 11 })), damp.map(y => ['ot', 'damper', 'size', 'qty', 'opening', 'velocity', 'condition', 'remark'].map(k => String(y[k] ?? '')))); }
  const check = (r.checklist || []).filter(c => c.step && c.done);
  if (check.length) { d.head('Service checklist'); d.table([{ t: 'No', w: 6 }, { t: 'Step', w: 82 }, { t: 'Done', w: 12 }], check.map((c, i) => [String(i + 1), c.step, { t: c.done, bold: true, color: c.done === 'No' ? TONE.bad : c.done === 'Yes' ? TONE.ok : TONE.none }])); }

  const pics = listAttachments('service_reports', r.id).filter(a => /image\/(jpe?g|png)/i.test(a.mime || '') || /\.(jpe?g|png)$/i.test(a.filename)).sort((a, b) => ({ Before: 0, After: 1 }[a.note] ?? 2) - ({ Before: 0, After: 1 }[b.note] ?? 2) || a.id - b.id).slice(0, 12);
  if (pics.length) {
    d.head('Photos');
    for (let i = 0; i < pics.length; i += 2) { d.space(190); const y = d.y; pics.slice(i, i + 2).forEach((a, j) => { try { const x = d.M + j * (d.w / 2 + 4), hh = d.image(fs.readFileSync(attachmentFile(a.id).full), x, y, d.w / 2 - 8, 165); if (hh) d.lines(d.wrap([a.note === 'Before' ? 'Before work' : a.note === 'After' ? 'After work' : a.note, dmy(a.at)].filter(Boolean).join(', '), 200, { size: 7.5 }), x, y + hh + 2, { size: 7.5, color: '5b6b80' }); } catch { /* a missing file does not stop the report */ } }); d.y = y + 183; }
  }
  d.space(105); d.y += 6; d.line(d.M, d.y, d.M + d.w, d.y); d.y += 6;
  const y = d.y, half = d.w / 2;
  d.lines(['For the client'], d.M, y, { size: 8.5, color: '5b6b80' }); d.lines(['For WIESPL'], d.M + half, y, { size: 8.5, color: '5b6b80' });
  const png = String(r.client_sign?.png || '').split(',')[1];
  if (png) d.image(Buffer.from(png, 'base64'), d.M, y + 12, 150, 44);
  d.lines(d.wrap([signed ? [r.signed_by, r.signed_designation].filter(Boolean).join(', ') : 'Not signed yet', r.signed_at ? `Signed ${dmy(r.signed_at)} ${String(r.signed_at).slice(11, 16)}` : ''].filter(Boolean).join('\n'), half - 10, { size: 9, bold: true }), d.M, y + 60, { size: 9, bold: true });
  d.lines(d.wrap([r.attended_by, dmy(r.end_date || r.date)].filter(Boolean).join('\n'), half - 10, { size: 9, bold: true }), d.M + half, y + 60, { size: 9, bold: true });
  d.y = y + 90;
  return { pdf: d.end(), lost: d.lost, name: `${name.replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').slice(0, 90)}.pdf` };
}

const note = (r, how, to, user) => { const t = `${how}${to ? ` to ${String(to).slice(0, 80)}` : ''} by ${user.name} (${new Date().toLocaleString('sv-SE').slice(0, 16)})`; db.prepare('UPDATE service_reports SET sent_to_client = ? WHERE id = ?').run(t, r.id); audit(user.name, 'service_reports', r.id, 'sent to client', t); return { ok: true, sent: t }; };
export async function mailReport(r, body, user) {
  if (r.status !== 'Completed') throw new HttpError(409, 'The client signs the report first, then it is sent');
  const s = getSettings(), { pdf, name } = reportPdf(r), text = String(body?.message || `Dear Sir / Madam,\n\nPlease find attached our service report ${r.report_no} for ${r.hospital}.\n\nRegards,\n${user.name}\n${s.company_short || 'WIESPL'}`).slice(0, 4000);
  await sendDocument({ to: body?.to, cc: body?.cc, subject: `Service report ${r.report_no}, ${r.hospital}`, text, html: `<div style="font-family:Arial,sans-serif;font-size:14px">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')}</div>`, attachments: [{ filename: name, content: pdf, contentType: 'application/pdf' }] });
  return note(r, 'Email', body?.to, user);
}
export const markReportSent = (r, body, user) => note(r, ['WhatsApp', 'Email', 'Shared'].includes(body?.how) ? body.how : 'Shared', body?.to, user);
