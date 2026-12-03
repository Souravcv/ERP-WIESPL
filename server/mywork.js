// My work (owner, 3 Dec 2026): everybody enters what they did today and for what (a project, a production order or anything
// else), with a quantity, hours, photos and what is stuck. Kept in work_logs beside the in-charge's Daily Team Work
// (source = 'own'). Own entries are a diary: they give no target, quality or attendance marks on Performance.
// The entries with a project are that project's day-to-day progress (Site Material → Daily progress).
import path from 'node:path';
import { db, tx, audit } from './db.js';
import { HttpError } from './crud.js';
import { canView, hasFunction } from '../public/js/schema.js';
import { workFormat } from '../public/js/workformats.js';
import { saveAttachment, attachmentFile, removeAttachmentsOf } from './roles.js';
import { meOf, notLinked } from './performance.js';
import { notify } from './notify.js';

const today = () => new Date().toLocaleString('sv-SE').slice(0, 10);
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() + n); return x.toLocaleString('sv-SE').slice(0, 10); };
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const DAYS_BACK = 7;
const text = (v, n) => String(v ?? '').trim().slice(0, n) || null;
const number = (v, label, max) => {
  if (v === '' || v == null) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) throw new HttpError(400, `${label}: enter a number from 0 to ${max}`);
  return n;
};
const need = user => { const e = meOf(user); if (!e) throw notLinked(user); return e; };
const deptOf = e => e?.department || 'Not set';
export const siteUser = user => hasFunction(user.role, 'site_material') || hasFunction(user.role, 'site_recon');

const ROWS = `SELECT w.id, w.date, w.employee_id, w.department, w.work, w.project_id, w.order_id, w.for_text, w.done, w.uom, w.hours, w.people, w.progress, w.problem, w.remark, w.target, w.rejected, w.created_by, w.created_at,
    COALESCE(w.source, '') source, e.name person, e.designation, p.name project, COALESCE(NULLIF(p.project_no, ''), p.code) project_no, o.order_no
  FROM work_logs w LEFT JOIN employees e ON e.id = w.employee_id LEFT JOIN projects p ON p.id = w.project_id LEFT JOIN production_orders o ON o.id = w.order_id`;
function withPhotos(rows) {
  const by = new Map(rows.map(r => [r.id, (r.photos = [])]));
  if (rows.length) for (const a of db.prepare("SELECT id, record_id, filename FROM attachments WHERE entity = 'work_logs' AND record_id IN (SELECT value FROM json_each(?)) ORDER BY id").all(JSON.stringify([...by.keys()]))) by.get(a.record_id).push({ id: a.id, name: a.filename });
  return rows;
}

// My own day, and what the form needs.
export function myDay(user, q = {}) {
  const me = need(user), date = isDate(q.date) ? q.date : today(), site = siteUser(user);
  const planned = new Set(db.prepare('SELECT DISTINCT project_id FROM schedule_activities').all().map(r => r.project_id));
  const projects = db.prepare("SELECT id, COALESCE(NULLIF(project_no, ''), code) no, name, progress, engineer FROM projects WHERE COALESCE(status, '') NOT IN ('Completed', 'Cancelled') ORDER BY (engineer = ?) DESC, id DESC LIMIT 500").all(user.name)
    .map(p => ({ id: p.id, label: [p.no, p.name].filter(Boolean).join(' · '), mine: p.engineer === user.name, ...(site && !planned.has(p.id) ? { progress: p.progress ?? null, can_progress: true } : {}) }));
  const orders = db.prepare("SELECT id, order_no, description FROM production_orders WHERE status IN ('Released', 'In production') ORDER BY id DESC LIMIT 300").all().map(o => ({ id: o.id, label: `${o.order_no} · ${String(o.description || '').slice(0, 50)}` }));
  const fmt = workFormat(deptOf(me));
  // what this person wrote before comes first in the suggestions
  const used = db.prepare("SELECT work FROM work_logs WHERE employee_id = ? GROUP BY work ORDER BY MAX(id) DESC LIMIT 12").all(me.id).map(r => r.work);
  return { date, today: today(), min_date: addDays(today(), -DAYS_BACK), me: { name: me.name, department: me.department || null }, site, projects, orders, works: [...new Set([...used, ...fmt.works])], uom: fmt.uom,
    entries: withPhotos(db.prepare(`${ROWS} WHERE w.employee_id = ? AND w.date = ? ORDER BY w.id`).all(me.id, date)),
    days: db.prepare('SELECT date, COUNT(*) n, ROUND(SUM(hours), 1) hours FROM work_logs WHERE employee_id = ? AND date >= ? GROUP BY date ORDER BY date DESC').all(me.id, addDays(today(), -30)) };
}

const ownRow = (id, me) => {
  const r = db.prepare('SELECT * FROM work_logs WHERE id = ?').get(Number(id));
  if (!r) throw new HttpError(404, 'This entry no longer exists');
  if (r.employee_id !== me.id || r.source !== 'own') throw new HttpError(403, 'You can change only what you entered yourself');
  if (r.date < addDays(today(), -DAYS_BACK)) throw new HttpError(403, `Entries older than ${DAYS_BACK} days stay as they are`);
  return r;
};

export function save(user, body = {}) {
  const me = need(user), old = body.id ? ownRow(body.id, me) : null;
  const date = String(body.date || '');
  if (!isDate(date)) throw new HttpError(400, 'Choose the date');
  if (date > today()) throw new HttpError(400, 'The date cannot be in the future');
  if (date < addDays(today(), -DAYS_BACK)) throw new HttpError(400, `Work can be entered up to ${DAYS_BACK} days back`);
  const projectId = Number(body.project_id) || null, orderId = projectId ? null : Number(body.order_id) || null;
  const project = projectId ? db.prepare('SELECT id, name, status FROM projects WHERE id = ?').get(projectId) : null;
  if (projectId && !project) throw new HttpError(400, 'Choose a project from the list');
  if (orderId && !db.prepare('SELECT 1 FROM production_orders WHERE id = ?').get(orderId)) throw new HttpError(400, 'Choose a production order from the list');
  const row = { date, employee_id: me.id, department: deptOf(me), work: text(body.work, 500), project_id: projectId, order_id: orderId, for_text: projectId || orderId ? null : text(body.for_text, 120),
    done: number(body.done, 'Quantity', 1e6), uom: text(body.uom, 20), hours: number(body.hours, 'Hours', 24), people: number(body.people, 'People', 500), problem: text(body.problem, 500), remark: text(body.remark, 300), source: 'own' };
  if (!row.work) throw new HttpError(400, 'Write what work you did');
  if (!projectId && !orderId && !row.for_text) throw new HttpError(400, 'Choose the project, or write what the work was for');
  const others = db.prepare("SELECT COALESCE(SUM(hours), 0) h FROM work_logs WHERE employee_id = ? AND date = ? AND source = 'own' AND id <> ?").get(me.id, date, old?.id || 0).h;
  if (others + (row.hours || 0) > 24) throw new HttpError(400, `That makes ${others + row.hours} hours in one day`);
  // the site's own figure of the work done; a project with a plan gets it from the Project Planner
  const plan = projectId && db.prepare('SELECT 1 FROM schedule_activities WHERE project_id = ?').get(projectId);
  row.progress = projectId && !plan && siteUser(user) ? number(body.progress, 'Work done %', 100) : null;
  return tx(() => {
    const keys = Object.keys(row);
    let id = old?.id;
    if (old) db.prepare(`UPDATE work_logs SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = datetime('now','localtime') WHERE id = ?`).run(...Object.values(row), old.id);
    else id = Number(db.prepare(`INSERT INTO work_logs (${keys.join(', ')}, created_by, created_at) VALUES (${keys.map(() => '?').join(', ')}, ?, datetime('now','localtime'))`).run(...Object.values(row), user.name).lastInsertRowid);
    if (row.progress != null && !db.prepare('SELECT 1 FROM work_logs WHERE project_id = ? AND progress IS NOT NULL AND date > ?').get(projectId, date)) db.prepare('UPDATE projects SET progress = ? WHERE id = ?').run(row.progress, projectId);
    // something is stuck on a project: its engineer and the Projects head are told
    if (row.problem && row.problem !== old?.problem && project) notify({ fn: 'site_recon', userNames: db.prepare('SELECT engineer FROM projects WHERE id = ?').all(projectId).map(r => r.engineer).filter(Boolean), kind: 'site',
      title: `${project.name}: ${me.name} needs help`, body: row.problem, link: `#/site-material/${projectId}?tab=progress` }, user);
    audit(user.name, 'work_logs', id, old ? 'own work changed' : 'own work', `${date}: ${row.work.slice(0, 120)}`);
    return { id, date };
  });
}

export function remove(user, id) {
  const r = ownRow(id, need(user));
  removeAttachmentsOf('work_logs', r.id);
  db.prepare('DELETE FROM work_logs WHERE id = ?').run(r.id);
  audit(user.name, 'work_logs', r.id, 'own work deleted', `${r.date}: ${String(r.work).slice(0, 120)}`);
  return { deleted: 1 };
}

const IMAGE = /^image\/(jpeg|png|webp|heic|heif|gif)$/;
export function addPhoto(user, id, { name, type }, buf) {
  const r = ownRow(id, need(user));
  if (!IMAGE.test(type || '')) throw new HttpError(400, 'Choose a photo');
  if (db.prepare("SELECT COUNT(*) n FROM attachments WHERE entity = 'work_logs' AND record_id = ?").get(r.id).n >= 10) throw new HttpError(400, 'Up to 10 photos per entry');
  return saveAttachment('work_logs', r.id, { filename: name || `work photo${path.extname(name || '') || '.jpg'}`, mime: type, note: 'Work photo' }, buf, user);
}

// Who sees whose work: everybody (perf_all), the in-charge the department, whoever sees projects the work on projects, and each person their own.
function scopeSql(user) {
  if (hasFunction(user.role, 'perf_all')) return ['1 = 1', []];
  const me = meOf(user), or = ['w.employee_id = ?'], args = [me?.id ?? -1];
  if (me && hasFunction(user.role, 'work_log')) { or.push('w.department = ?'); args.push(deptOf(me)); }
  if (canView('projects', user.role)) or.push('w.project_id IS NOT NULL');
  return [`(${or.join(' OR ')})`, args];
}
export function photoFile(user, fileId) {
  const a = attachmentFile(fileId), [sql, args] = scopeSql(user);
  if (a.entity !== 'work_logs' || !db.prepare(`SELECT 1 FROM work_logs w WHERE w.id = ? AND ${sql}`).get(a.record_id, ...args)) throw new HttpError(403, 'You do not have access to this photo');
  return a;
}

export function everyone(user, q = {}) {
  const [sql, args] = scopeSql(user), where = [sql], to = isDate(q.to) ? q.to : today(), from = isDate(q.from) ? q.from : addDays(to, -6);
  if (from > to) throw new HttpError(400, 'The From date is after the To date');
  where.push('w.date BETWEEN ? AND ?'); args.push(from, to);
  if (Number(q.project)) { where.push('w.project_id = ?'); args.push(Number(q.project)); }
  if (q.department) { where.push('w.department = ?'); args.push(String(q.department)); }
  if (q.stuck === '1') where.push("COALESCE(w.problem, '') <> ''");
  for (const word of String(q.q || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6)) {
    where.push("instr(lower(COALESCE(e.name, '') || ' ' || COALESCE(w.work, '') || ' ' || COALESCE(p.name, '') || ' ' || COALESCE(p.project_no, '') || ' ' || COALESCE(o.order_no, '') || ' ' || COALESCE(w.for_text, '') || ' ' || COALESCE(w.remark, '') || ' ' || COALESCE(w.problem, '')), ?) > 0");
    args.push(word);
  }
  const rows = withPhotos(db.prepare(`${ROWS} WHERE ${where.join(' AND ')} ORDER BY w.date DESC, p.name, e.name, w.id LIMIT 1000`).all(...args));
  const all = hasFunction(user.role, 'perf_all');
  const out = { from, to, rows, sees: all ? 'all' : canView('projects', user.role) ? 'projects' : hasFunction(user.role, 'work_log') ? 'department' : 'own',
    departments: all ? db.prepare("SELECT DISTINCT department d FROM work_logs WHERE department IS NOT NULL ORDER BY 1").all().map(r => r.d) : [] };
  // who has entered nothing today (for those who see everybody)
  if (all && from === to && !q.project && !q.q && !q.department) out.missing = db.prepare(`SELECT e.name, COALESCE(e.department, '') department FROM employees e WHERE COALESCE(e.status, 'Active') = 'Active' AND COALESCE(e.login, '') <> ''
    AND NOT EXISTS (SELECT 1 FROM work_logs w WHERE w.employee_id = e.id AND w.date = ?) ORDER BY e.name`).all(from);
  return out;
}
