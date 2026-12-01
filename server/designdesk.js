// Design Desk (owner, 30 Nov 2026): a client's drawing goes to the design team first. They check each room's size
// (read from the DWG by the 3D viewer, or from the client's detailed form), add the design values, see the air and
// heat-load figures, and send the rooms to the quotation's Basis of Design, so sales prices a checked design.
import { db, tx, audit, getSettings } from './db.js';
import { getRow, updateRow, HttpError } from './crud.js';
import { notify } from './notify.js';
import { canView, canWrite, hasFunction } from '../public/js/schema.js';
import { designRoom, quotationRoom, rulesOf, ROOM_TYPES } from '../public/js/designcalc.js';
import { quotationFromEnquiry } from './workflows.js';
import { saveAttachment } from './roles.js';

// The client's drawing is raw (his view of the building). The designer downloads it, marks WIESPL's scope in AutoCAD
// and uploads it back here as a scope drawing: Rev 1, Rev 2 … (the note on the file says which). Sizes, 3D and the
// quotation follow the latest scope revision; the client's drawings stay for reference.
export const SCOPE = /^WIESPL scope Rev (\d+)/;
export const isScope = note => SCOPE.test(String(note || ''));
const fmtAt = at => String(at || '').slice(0, 10).split('-').reverse().join('/');
export function drawingsOf(enquiryId) {
  const all = db.prepare("SELECT id, filename, at, uploaded_by, note FROM attachments WHERE entity = 'enquiries' AND record_id = ? AND (lower(filename) LIKE '%.dwg' OR lower(filename) LIKE '%.dxf') ORDER BY id DESC").all(Number(enquiryId));
  const scope = all.filter(a => isScope(a.note)).map(a => ({ ...a, rev: Number(a.note.match(SCOPE)[1]) })).sort((a, b) => b.rev - a.rev || b.id - a.id);
  return { client: all.filter(a => !isScope(a.note)), scope, latest: scope[0] || null };
}
export const drawingLabel = (a, enquiryId) => {
  if (!a) return null;
  const s = isScope(a.note) ? `Scope drawing Rev ${a.note.match(SCOPE)[1]}` : 'Client drawing (raw)';
  return `${s}: ${a.filename} (${fmtAt(a.at)})`;
};
export function uploadScope(enquiryId, { filename, mime }, buf, user) {
  if (!hasFunction(user.role, 'design_desk')) throw new HttpError(403, 'Only the design team uploads the scope drawing');
  if (!/\.(dwg|dxf)$/i.test(String(filename || ''))) throw new HttpError(400, 'Upload the AutoCAD drawing (.dwg or .dxf)');
  const e = enquiry(enquiryId);
  if (!e) throw new HttpError(404, 'Enquiry not found');
  return tx(() => {
    const rev = (drawingsOf(e.id).scope[0]?.rev || 0) + 1;
    const saved = saveAttachment('enquiries', e.id, { filename, mime, note: `WIESPL scope Rev ${rev}` }, buf, user);
    const d = rowOf(e.id, true);
    db.prepare("UPDATE design_desks SET status = CASE WHEN status IN ('Waiting for design', 'Sent to quotation', 'Ready for quotation') THEN 'In design' ELSE status END, updated_at = ?, updated_by = ? WHERE id = ?").run(now(), user.name, d.id);
    audit(user.name, 'enquiries', e.id, 'scope drawing', `Rev ${rev}: ${saved.filename}`);
    return { ...saved, rev };
  });
}

export const STATUSES = ['Waiting for design', 'In design', 'Ready for quotation', 'Sent to quotation'];
const now = () => new Date().toLocaleString('sv-SE').slice(0, 19);
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const mayView = user => hasFunction(user.role, 'design_desk') || canView('enquiries', user.role);
const mayEdit = user => hasFunction(user.role, 'design_desk');
const needView = user => { if (!mayView(user)) throw new HttpError(403, 'No access to the Design Desk'); };
const needEdit = user => { if (!mayEdit(user)) throw new HttpError(403, 'Only the design team (Design Desk right) changes the design'); };
const enquiry = id => db.prepare('SELECT id, enquiry_no, hospital_name, client_name, place, state, enquiry_by, quoted_by, customer_id, status FROM enquiries WHERE id = ?').get(Number(id));
export const rules = () => { const s = getSettings().design_rules; return { values: rulesOf(s), confirmed_by: s?.confirmed_by || null, confirmed_at: s?.confirmed_at || null }; };

function rowOf(enquiryId, create = false) {
  let r = db.prepare('SELECT * FROM design_desks WHERE enquiry_id = ?').get(Number(enquiryId));
  if (!r && create) {
    db.prepare("INSERT INTO design_desks (enquiry_id, status, rooms, created_at) VALUES (?, 'Waiting for design', '[]', ?)").run(Number(enquiryId), now());
    r = db.prepare('SELECT * FROM design_desks WHERE enquiry_id = ?').get(Number(enquiryId));
  }
  return r;
}
const withCalc = (rooms, R) => rooms.map(r => ({ ...r, calc: designRoom(r, R) }));
const totals = rooms => ({ rooms: rooms.length, tr: rooms.reduce((s, r) => s + (r.calc?.tr || 0), 0), cfm: rooms.reduce((s, r) => s + (r.calc?.cfm || 0), 0), fresh_cfm: rooms.reduce((s, r) => s + (r.calc?.fresh_cfm || 0), 0), problems: rooms.reduce((s, r) => s + (r.calc?.checks || []).filter(c => c[0] === 'bad').length, 0) });

// The list: every enquiry with a drawing or a desk, newest first.
export function list(user) {
  needView(user);
  const rows = db.prepare(`SELECT e.id enquiry_id, e.enquiry_no, e.hospital_name, e.client_name, e.place, e.enquiry_by, d.status, d.engineer, d.updated_at, d.updated_by, d.quotation_id, d.rooms,
      (SELECT COUNT(*) FROM attachments a WHERE a.entity = 'enquiries' AND a.record_id = e.id AND (lower(a.filename) LIKE '%.dwg' OR lower(a.filename) LIKE '%.dxf') AND COALESCE(a.note, '') NOT LIKE 'WIESPL scope Rev %') drawings,
      (SELECT MAX(CAST(substr(a.note, 18) AS INTEGER)) FROM attachments a WHERE a.entity = 'enquiries' AND a.record_id = e.id AND a.note LIKE 'WIESPL scope Rev %') scope_rev,
      (SELECT MAX(a.at) FROM attachments a WHERE a.entity = 'enquiries' AND a.record_id = e.id AND (lower(a.filename) LIKE '%.dwg' OR lower(a.filename) LIKE '%.dxf')) drawing_at
    FROM enquiries e LEFT JOIN design_desks d ON d.enquiry_id = e.id
    WHERE d.id IS NOT NULL OR EXISTS (SELECT 1 FROM attachments a WHERE a.entity = 'enquiries' AND a.record_id = e.id AND (lower(a.filename) LIKE '%.dwg' OR lower(a.filename) LIKE '%.dxf'))
    ORDER BY COALESCE(d.updated_at, drawing_at, e.id) DESC LIMIT 300`).all();
  const R = rules().values;
  return { can_edit: mayEdit(user), rows: rows.map(({ rooms, ...r }) => { const rs = withCalc(parse(rooms, []), R); return { ...r, status: r.status || 'Waiting for design', ...totals(rs) }; }) };
}

export function get(enquiryId, user) {
  needView(user);
  const e = enquiry(enquiryId);
  if (!e) throw new HttpError(404, 'Enquiry not found');
  const d = rowOf(e.id) || { status: 'Waiting for design', rooms: '[]' };
  const R = rules();
  const rooms = withCalc(parse(d.rooms, []), R.values);
  const q = d.quotation_id ? db.prepare('SELECT id, quote_no, status FROM quotations WHERE id = ?').get(d.quotation_id) : null;
  const brief = db.prepare('SELECT data FROM design_briefs WHERE enquiry_id = ?').get(e.id);
  const briefRooms = (parse(brief?.data, {}).rooms || []).filter(r => r.name && Number(r.length) > 0 && Number(r.width) > 0).length;
  return { enquiry: e, status: d.status, engineer: d.engineer || null, notes: d.notes || '', updated_at: d.updated_at || null, updated_by: d.updated_by || null,
    sent_at: d.sent_at || null, sent_by: d.sent_by || null, sizes_from: d.sizes_from || null, sent_drawing: d.sent_drawing || null,
    quotation: q, rooms, totals: totals(rooms), drawings: drawingsOf(e.id), brief_rooms: briefRooms,
    rules: R, room_types: Object.keys(ROOM_TYPES), can_edit: mayEdit(user), can_quote: mayEdit(user) || canWrite('quotations', user.role),
    engineers: db.prepare("SELECT name, role FROM users WHERE active = 1 ORDER BY name").all().filter(u => hasFunction(u.role, 'design_desk')).map(u => u.name) };
}

const ROOM_KEYS = ['name', 'type', 'specialty', 'length', 'width', 'height', 'wall_sides', 'cls', 'temp', 'rh', 'pressure', 'plenum', 'hepa_area', 'hepa_loc', 'cfm', 'fresh_ach', 'persons', 'equip_kw', 'light', 'cooling', 'heater_kw', 'above', 'slab_height', 'notes', 'ot'];
const cleanRoom = r => {
  const out = {};
  for (const k of ROOM_KEYS) {
    const v = r?.[k];
    if (v === undefined || v === null || v === '') continue;
    out[k] = typeof v === 'number' || typeof v === 'boolean' ? v : String(v).slice(0, k === 'notes' ? 500 : 80);
  }
  out.name = out.name || 'Room';
  return out;
};

export function save(enquiryId, body, user) {
  needEdit(user);
  const e = enquiry(enquiryId);
  if (!e) throw new HttpError(404, 'Enquiry not found');
  return tx(() => {
    const d = rowOf(e.id, true);
    const patch = {};
    if (Array.isArray(body?.rooms)) patch.rooms = JSON.stringify(body.rooms.slice(0, 60).map(cleanRoom));
    if (body?.notes !== undefined) patch.notes = String(body.notes || '').slice(0, 3000);
    if (body?.engineer !== undefined) patch.engineer = body.engineer || null;
    let status = body?.status && STATUSES.includes(body.status) ? body.status : null;
    if (!status && d.status === 'Waiting for design' && patch.rooms) status = 'In design';
    if (status) patch.status = status;
    const sets = Object.keys(patch);
    if (sets.length) db.prepare(`UPDATE design_desks SET ${sets.map(k => `${k} = ?`).join(', ')}, updated_at = ?, updated_by = ? WHERE id = ?`).run(...sets.map(k => patch[k]), now(), user.name, d.id);
    if (patch.engineer && patch.engineer !== d.engineer) notify({ userNames: [patch.engineer], kind: 'design', title: `📐 Design for ${e.hospital_name || e.client_name || e.enquiry_no} is yours`, body: `${e.enquiry_no} · given by ${user.name}`, link: `#/design-desk/${e.id}` }, user);
    if (status === 'Ready for quotation' && d.status !== 'Ready for quotation') {
      notify({ userNames: [e.enquiry_by, e.quoted_by].filter(Boolean), ...([e.enquiry_by, e.quoted_by].some(Boolean) ? {} : { fn: 'notify_enquiry' }), kind: 'design', title: `✅ Design ready for quotation: ${e.hospital_name || e.client_name || e.enquiry_no}`, body: `${e.enquiry_no} · by ${user.name}`, link: `#/design-desk/${e.id}` }, user);
    }
    if (status && status !== d.status) audit(user.name, 'enquiries', e.id, 'design', `${d.status} → ${status}`);
    return get(e.id, user);
  });
}

// A drawing arrived on an enquiry: its desk starts (or goes back to waiting when a new drawing comes after a send).
export function drawingArrived(enquiryId, filename, user, note = '') {
  if (isScope(note)) return;
  const e = enquiry(enquiryId);
  if (!e) return;
  const d = rowOf(e.id, true);
  if (d.status === 'Sent to quotation' || d.status === 'Ready for quotation') db.prepare("UPDATE design_desks SET status = 'In design', updated_at = ?, updated_by = ? WHERE id = ?").run(now(), user.name, d.id);
  notify({ fn: 'design_desk', userNames: d.engineer ? [d.engineer] : [], kind: 'design', title: `📐 New client drawing: ${e.hospital_name || e.client_name || e.enquiry_no}`, body: `${filename} · ${e.enquiry_no} · added by ${user.name}`, link: `#/design-desk/${e.id}` }, user);
}

// Room sizes read from the drawing (3D viewer) or the client's form: same name = size updated, new name = added.
export function mergeRooms(enquiryId, incoming, user, from = 'drawing') {
  const d = rowOf(enquiryId, true);
  const rooms = parse(d.rooms, []);
  let added = 0, updated = 0;
  for (const r of incoming) {
    const name = String(r.name || '').trim();
    if (!name || !(Number(r.length) > 0) || !(Number(r.width) > 0)) continue;
    const size = { length: Math.round(Number(r.length) * 10) / 10, width: Math.round(Number(r.width) * 10) / 10, ...(Number(r.height) > 0 ? { height: Math.round(Number(r.height) * 10) / 10 } : {}) };
    const same = rooms.find(x => String(x.name || '').toUpperCase() === name.toUpperCase());
    if (same) { Object.assign(same, size); updated++; continue; }
    const type = /THEAT|\bOT\b|OPERATION/i.test(name) ? 'Major OT (Type B)' : /CATH|HYBRID/i.test(name) ? 'Cath Lab / Hybrid OT' : /ICU/i.test(name) ? 'ICU / NICU' : /PASSAGE|CORRIDOR/i.test(name) ? 'Clean passage' : 'Other room';
    const { ot, ...preset } = ROOM_TYPES[type];
    rooms.push(cleanRoom({ ...preset, ...(r.extra || {}), type, name, ...size }));
    added++;
  }
  db.prepare('UPDATE design_desks SET rooms = ?, status = CASE WHEN status = ? THEN ? ELSE status END, sizes_from = ?, updated_at = ?, updated_by = ? WHERE id = ?')
    .run(JSON.stringify(rooms), 'Waiting for design', 'In design', `${from} · ${now().slice(0, 16)} · ${user.name}`, now(), user.name, d.id);
  if (added || updated) audit(user.name, 'enquiries', Number(enquiryId), 'design rooms', `${added} added, ${updated} updated from the ${from}`);
  return { added, updated };
}

// The rooms of the client's detailed requirement form (with what the client chose: specialty, people, equipment, plenum …)
export function fromBrief(enquiryId, user) {
  needEdit(user);
  const b = db.prepare('SELECT data FROM design_briefs WHERE enquiry_id = ?').get(Number(enquiryId));
  const rooms = (parse(b?.data, {}).rooms || []).filter(r => r.name && Number(r.length) > 0 && Number(r.width) > 0);
  if (!rooms.length) throw new HttpError(400, 'The detailed requirement form has no rooms with sizes yet');
  const LAF = { '4 × 6 ft': "4' x 6'", '4 × 8 ft': "4' x 8'", '6 × 8 ft': "6' x 8'", '8 × 10 ft': "8' x 10'" };
  return tx(() => mergeRooms(enquiryId, rooms.map(r => ({ name: r.name, length: r.length, width: r.width, height: r.height,
    extra: { specialty: r.specialty, persons: r.persons, equip_kw: r.equip_kw, slab_height: r.slab_height, above: r.above, ...(LAF[r.laf] ? { plenum: LAF[r.laf] } : {}),
      ...(r.hepa_at === 'At the AHU' ? { hepa_loc: 'AHU', plenum: 'HEPA IN AHU' } : {}) } })), user, 'detailed requirement form'));
}

// The designed rooms → the enquiry's quotation (a Draft one is updated; none yet = made now). Rooms of the same name
// keep their place (and the quantities typed against them); prices are never read or changed here.
export function toQuotation(enquiryId, user) {
  if (!mayEdit(user) && !canWrite('quotations', user.role)) throw new HttpError(403, 'Only the design team or sales can send the design to the quotation');
  const e = enquiry(enquiryId);
  const d = rowOf(enquiryId);
  const rooms = parse(d?.rooms, []);
  if (!rooms.length) throw new HttpError(400, 'Add the rooms first');
  const R = rules().values;
  const bad = rooms.map(r => [r.name, designRoom(r, R).checks.filter(c => c[0] === 'bad')]).filter(([, c]) => c.length);
  if (bad.length) throw new HttpError(409, `Fix these first:\n${bad.map(([n, c]) => `${n}: ${c.map(x => x[1]).join('; ')}`).join('\n')}`);
  return tx(() => {
    let q = d.quotation_id ? db.prepare('SELECT id, status FROM quotations WHERE id = ?').get(d.quotation_id) : null;
    if (!q || !['Draft', 'Rejected'].includes(q.status)) q = db.prepare("SELECT id, status FROM quotations WHERE enquiry_id = ? AND status IN ('Draft', 'Rejected') ORDER BY id DESC LIMIT 1").get(e.id);
    if (!q) {
      const other = db.prepare("SELECT quote_no, status FROM quotations WHERE enquiry_id = ? AND status <> 'Superseded' ORDER BY id DESC LIMIT 1").get(e.id);
      if (other) throw new HttpError(409, `Quotation ${other.quote_no} is ${other.status}: sales makes a revision first (Revise on the quotation), then send the design again`);
      q = quotationFromEnquiry(e.id, { ...user, role: user.role });
    }
    const full = getRow('quotations', q.id);
    const data = full.data || {};
    data.rooms ||= []; data.lines ||= [];
    let added = 0, updated = 0;
    for (const r of rooms) {
      const calc = designRoom(r, R);
      const same = data.rooms.find(x => String(x.name || '').toUpperCase() === String(r.name).toUpperCase());
      const qr = quotationRoom(r, calc, same?.id || `r${Math.random().toString(36).slice(2, 9)}`);
      for (const k of Object.keys(qr)) if (qr[k] === null || qr[k] === '') delete qr[k];
      if (same) { Object.assign(same, qr); updated++; } else { data.rooms.push(qr); added++; }
    }
    const dw = drawingsOf(e.id);
    const used = dw.latest ? drawingLabel(dw.latest) : dw.client[0] ? drawingLabel(dw.client[0]) + ' – no scope drawing uploaded' : 'no drawing';
    data.design_ref = used;
    updateRow('quotations', q.id, { data }, user, { system: true });
    db.prepare("UPDATE design_desks SET status = 'Sent to quotation', quotation_id = ?, sent_at = ?, sent_by = ?, sent_drawing = ?, updated_at = ?, updated_by = ? WHERE id = ?").run(q.id, now(), user.name, used, now(), user.name, d.id);
    const qn = db.prepare('SELECT quote_no FROM quotations WHERE id = ?').get(q.id).quote_no;
    audit(user.name, 'enquiries', e.id, 'design to quotation', `${qn}: ${added} room(s) added, ${updated} updated`);
    notify({ userNames: [e.enquiry_by, e.quoted_by].filter(Boolean), kind: 'design', title: `🧾 Design sent to quotation ${qn}: ${e.hospital_name || e.client_name || e.enquiry_no}`, body: `${added} room(s) added, ${updated} updated · ${used} · by ${user.name}`, link: `#/quotation/${q.id}` }, user);
    return { quotation_id: q.id, quote_no: qn, added, updated, drawing: used };
  });
}

export function saveRules(body, user) {
  if (!hasFunction(user.role, 'design_rules')) throw new HttpError(403, 'Only the Design Head sets the design rules');
  const values = rulesOf({ values: body?.values || {} });
  const v = { values, confirmed_by: user.name, confirmed_at: now() };
  db.prepare("INSERT INTO settings (key, value) VALUES ('design_rules', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(v));
  audit(user.name, 'settings', null, 'design rules', 'confirmed / changed');
  return rules();
}

// ---------------------------------------------------------------- drawings by project (owner, 1 Dec 2026)
// Every active project with all its DWG / DXF drawings: on the project, its work orders, BOQs, drawing / material
// submittals, its sales order and the enquiry it came from. The design team adds drawings to a project here.
const CAD = "(lower(a.filename) LIKE '%.dwg' OR lower(a.filename) LIKE '%.dxf')";
export function projectDrawings(user) {
  needView(user);
  const files = db.prepare(`SELECT a.id, a.entity, a.record_id, a.filename, a.size, a.note, a.uploaded_by, a.at FROM attachments a WHERE ${CAD} ORDER BY a.at DESC`).all();
  const by = (entity, ids) => files.filter(f => f.entity === entity && ids.has(f.record_id));
  const FROM = { projects: 'Project', boqs: 'Work order', boms: 'BOQ', material_approvals: 'Drawing submittal', sales_orders: 'Sales order', enquiries: 'Enquiry' };
  const rows = db.prepare("SELECT id, code, project_no, name, site, stage, sales_order_id, created_at FROM projects WHERE COALESCE(status, 'Active') NOT IN ('Cancelled') ORDER BY id DESC").all().map(p => {
    const ids = e => new Set(db.prepare(`SELECT id FROM ${e} WHERE project_id = ?`).all(p.id).map(r => r.id));
    const enq = new Set(db.prepare('SELECT enquiry_id FROM journeys WHERE project_id = ? AND enquiry_id IS NOT NULL').all(p.id).map(r => r.enquiry_id));
    const list = [...by('projects', new Set([p.id])), ...by('boqs', ids('boqs')), ...by('boms', ids('boms')), ...by('material_approvals', ids('material_approvals')),
      ...(p.sales_order_id ? by('sales_orders', new Set([p.sales_order_id])) : []), ...by('enquiries', enq)]
      .map(f => ({ ...f, from: FROM[f.entity] || f.entity, rev: (m => (m ? Number(m[1]) : null))(String(f.note || '').match(SCOPE)), as_built: /^As-built/i.test(f.note || '') }));
    // newest scope revision first (★ latest), then as-built, then the rest by date
    const revs = list.filter(f => f.rev != null).map(f => f.rev), top = revs.length ? Math.max(...revs) : null;
    for (const f of list) f.latest = top != null && f.rev === top;
    list.sort((a, b) => (b.rev ?? -1) - (a.rev ?? -1) || Number(b.as_built) - Number(a.as_built) || String(b.at).localeCompare(String(a.at)));
    return { id: p.id, label: `${p.project_no || p.code || ''} ${p.name}`.trim(), site: p.site, stage: p.stage, drawings: list, ...designSteps(p, list) };
  });
  return { can_edit: mayEdit(user), rows };
}
// The design checklist of a project and its next action (in the order the work is done).
function designSteps(p, drawings) {
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const wo = one("SELECT b.id, b.boq_no, (SELECT COUNT(*) FROM boq_items i WHERE i.boq_id = b.id AND i.kind = 'Item') n FROM boqs b WHERE b.project_id = ? ORDER BY b.id DESC LIMIT 1", p.id);
  const so = p.sales_order_id ? one('SELECT id, so_no, status, approval_stage FROM sales_orders WHERE id = ?', p.sales_order_id) : null;
  const gate = String(p.created_at || '').slice(0, 10) >= '2026-12-01' && getSettings().order_release_gate !== 'No';
  const accepted = !!so && ['Approved', 'In Execution', 'Completed'].includes(so.status);
  const bom = one("SELECT b.id, b.bom_no, b.status, b.reviews, (SELECT COUNT(*) FROM bom_items i WHERE i.bom_id = b.id AND COALESCE(i.qty, 0) > 0) n, (SELECT COUNT(*) FROM bom_items i WHERE i.bom_id = b.id AND COALESCE(i.qty, 0) > 0 AND i.item_id IS NOT NULL) linked FROM boms b WHERE b.project_id = ? ORDER BY b.id DESC LIMIT 1", p.id);
  const reviews = (() => { try { return JSON.parse(bom?.reviews || '{}'); } catch { return {}; } })();
  const reviewed = !!bom && Object.keys(reviews).length > 0 && Object.values(reviews).every(r => r?.status === 'Reviewed' || r?.decision === 'Reviewed' || r === 'Reviewed');
  const final = !!bom && ['Final', 'Approved', 'In Progress', 'Completed'].includes(bom.status);
  const pct = bom?.n ? Math.round(100 * bom.linked / bom.n) : 0;
  const sub = one("SELECT id, submittal_no, revision, status FROM material_approvals WHERE project_id = ? AND category = 'Drawing' ORDER BY id DESC LIMIT 1", p.id);
  const approved = !!sub && ['Approved', 'Approved with Comments'].includes(sub.status);
  const steps = [
    ['Work order in the CRM', !!wo, wo ? `${wo.boq_no} · ${wo.n} lines` : null, wo ? `#/boq/${wo.id}` : '#/list/boqs'],
    ...(gate ? [['Order accepted (Finance + release)', accepted, so ? `${so.so_no} · ${accepted ? 'accepted' : so.approval_stage ? 'waiting for ' + so.approval_stage : so.status}` : null, so ? `#/view/sales_orders/${so.id}` : wo ? `#/boq/${wo.id}` : null]] : []),
    ['Drawings on the project', drawings.length > 0, drawings.length ? `${drawings.length} drawing(s)` : null, null],
    ['BOQ made', !!bom, bom ? `${bom.bom_no} · ${bom.n} components` : null, bom ? `#/bom/${bom.id}` : wo ? `#/boq/${wo.id}` : null],
    ['BOQ reviewed by the departments', reviewed || final, bom && !final ? bom.status : null, bom ? `#/bom/${bom.id}` : null],
    ['BOQ Final', final, null, bom ? `#/bom/${bom.id}` : null],
    ['Store items linked (80%+)', !!bom && pct >= 80, bom ? `${pct}% (${bom.linked} of ${bom.n})` : null, bom ? `#/item-links?doc=b:${bom.id}` : null],
    ['Drawings sent to the client', !!sub && sub.status !== 'Draft', sub ? `${sub.submittal_no || ''} rev ${sub.revision || 0} · ${sub.status}` : null, sub ? `#/view/material_approvals/${sub.id}` : `#/edit/material_approvals/new?project_id=${p.id}&category=Drawing`],
    ['Client approved the drawings', approved, null, sub ? `#/view/material_approvals/${sub.id}` : null],
  ].map(([label, done, note, href]) => ({ label, done, note, href }));
  const NEXT = { 'Work order in the CRM': 'Import the work order Excel', 'Order accepted (Finance + release)': 'Get the order accepted (🤝 Order acceptance on the work order)',
    'Drawings on the project': 'Add the drawings (⬆ Add drawing)', 'BOQ made': 'Generate the BOQ from the work order', 'BOQ reviewed by the departments': 'Send the BOQ for department review',
    'BOQ Final': 'Make the BOQ Final', 'Store items linked (80%+)': 'Link the BOQ components to store items', 'Drawings sent to the client': 'Send the drawings to the client (submittal)',
    'Client approved the drawings': 'Follow up the client approval of the drawings' };
  const todo = steps.find(s => !s.done);
  return { steps, done: steps.filter(s => s.done).length, next: todo ? { text: NEXT[todo.label], href: todo.href } : null };
}
export function uploadProjectDrawing(projectId, { filename, mime, note, kind }, buf, user) {
  if (!mayEdit(user)) throw new HttpError(403, 'Only the design team adds drawings here');
  if (!/\.(dwg|dxf)$/i.test(String(filename || ''))) throw new HttpError(400, 'Choose a DWG or DXF drawing');
  if (!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(Number(projectId))) throw new HttpError(404, 'Project not found');
  // the kind of drawing: client's, our scope (next revision of this project), or as-built
  let label = note || 'Design drawing';
  if (kind === 'scope') {
    const rev = Math.max(-1, ...db.prepare("SELECT note FROM attachments WHERE entity = 'projects' AND record_id = ? AND note LIKE 'WIESPL scope Rev %'").all(Number(projectId)).map(a => Number(String(a.note).match(SCOPE)?.[1]) || 0)) + 1;
    label = `WIESPL scope Rev ${rev}${note ? ' · ' + note : ''}`;
  } else if (kind === 'as-built') label = `As-built${note ? ' · ' + note : ''}`;
  else if (kind === 'client') label = `Client drawing${note ? ' · ' + note : ''}`;
  return saveAttachment('projects', Number(projectId), { filename, mime, note: label }, buf, user);
}
