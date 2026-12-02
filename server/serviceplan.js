// Service planner (owner, 2 Dec 2026): the AMC / warranty visits (every 4 months) and the yearly particle count, what is late and
// what is near, the day and the person of each, and "My service visits": the person sees and fills only the own visits.
import { db, tx, audit } from './db.js';
import { getRow, listRows, insertRow, updateRow, HttpError } from './crud.js';
import { canView, canWrite } from '../public/js/schema.js';
import { notify } from './notify.js';

const today = () => new Date().toLocaleString('sv-SE').slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
export const addMonths = (d, n) => { const [y, m, x] = d.split('-').map(Number), last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate(); return new Date(Date.UTC(y, m - 1 + n, Math.min(x, last))).toISOString().slice(0, 10); };
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5), dmy = d => (d ? d.split('-').reverse().join('/') : '');
const LIVE = ['AMC Active', 'Renewal Due', 'In Warranty'], DAY = /^\d{4}-\d{2}-\d{2}$/, MONTHS = 4;
export const isOpen = p => !!p.planned && !p.done && !p.skip;
const coverOf = a => (a.amc_end && (a.cover_status !== 'In Warranty' || a.amc_start) ? { from: a.amc_start, to: a.amc_end } : { from: a.warranty_start, to: a.warranty_end });
const mayPlan = u => { if (!canWrite('amc_contracts', u.role)) throw new HttpError(403, 'Only the service team plans the visits'); };
const people = v => [...new Set([].concat(v || []).flatMap(x => String(x).split(',')).map(x => x.trim()).filter(Boolean))];

// The visits of a cover: the first at its start (or 4 months after the last visit), then every 4 months; what is done stays.
export const everyOf = a => Number(a.service_every) || (Number(a.services_covered) > 0 ? Math.max(1, Math.round(12 / Number(a.services_covered))) : MONTHS);
export function makeVisits(a, every = everyOf(a)) {
  const c = coverOf(a), old = (a.service_plan || []).map(p => (isOpen(p) && !p.fixed && c.from && p.planned < c.from ? { ...p, skip: 'Yes', remark: p.remark || 'Not marked done in that AMC year' } : { ...p })), keep = old.filter(p => p.done || p.skip || p.fixed);
  if (!c.from || !c.to) throw new HttpError(400, `Give the start and the end of the AMC or warranty of ${a.hospital} first`);
  const last = old.map(p => p.done || (p.planned < c.from ? p.planned : '')).filter(Boolean).sort().pop(), slots = [];
  for (let k = 0, d = last && addMonths(last, every) > c.from ? addMonths(last, every) : c.from; d <= c.to && k < 24; k++, d = addMonths(d, every)) slots.push(d);
  const near = keep.filter(p => (p.planned || p.done) >= c.from), free = slots.filter(d => !near.some(p => Math.abs(days(d, p.fixed || p.planned || p.done)) < every * 15)), past = keep.filter(p => !near.includes(p));
  const now = [...near, ...free.map(d => ({ visit: '', planned: d, done: '', report: '', remark: '' }))].sort((x, y) => String(x.planned || x.done).localeCompare(String(y.planned || y.done)));
  now.forEach((p, i) => { p.visit = `S${i + 1}`; });
  return [...past.map(p => ({ ...p, visit: /earlier/.test(p.visit) ? p.visit : `${p.visit} (earlier)` })), ...now];
}
// When the particle count is due: a year after the last one; with no count on file, at the next visit.
export function particleDue(a) {
  if (a.particle_next) return { date: a.particle_next, known: true };
  const T = today(), c = coverOf(a), next = (a.service_plan || []).filter(p => isOpen(p) && (p.fixed || p.planned) >= T).map(p => p.fixed || p.planned).sort()[0];
  return { date: next || (c.to && c.to < addDays(T, 60) ? c.to : addDays(T, 30)), known: false };
}

export function planBoard(user) {
  if (!canView('amc_contracts', user.role)) throw new HttpError(403, 'No access to the AMC register');
  const T = today(), rows = [], noPlan = [], all = listRows('amc_contracts', { limit: 20000 });
  const last = db.prepare("SELECT date, ticket_no, resolution, complaint FROM service_tickets WHERE customer_id = ? AND status IN ('Closed', 'Resolved') AND COALESCE(resolution, '') <> '' ORDER BY COALESCE(closed_date, date) DESC LIMIT 1");
  const lastRep = db.prepare("SELECT date, report_no FROM service_reports WHERE amc_id = ? AND status = 'Completed' ORDER BY date DESC LIMIT 1");
  for (const a of all) {
    if (!LIVE.includes(a.cover_status)) continue;
    const c = coverOf(a), t = a.customer_id ? last.get(a.customer_id) : null, rep = lastRep.get(a.id);
    const base = { amc_id: a.id, hospital: a.hospital, city: a.city || '', contact: [a.contact_person, a.mobile].filter(Boolean).join(', '), mobile: a.mobile || '', cover: c.to ? `${a.cover_status === 'In Warranty' ? 'Warranty' : 'AMC'} to ${dmy(c.to)}` : '', attended: rep ? `${dmy(rep.date)}, report ${rep.report_no}` : t ? `${dmy(t.date)}, complaint ${t.ticket_no}` : '' };
    const add = x => { const day = x.fixed || x.due; rows.push({ ...base, ...x, day, late: day < T ? days(day, T) : 0, in: days(T, day), state: day < T ? 'late' : days(T, day) <= 30 ? 'near' : 'later' }); };
    const open = (a.service_plan || []).filter(p => isOpen(p) && (!c.from || p.planned >= c.from || p.fixed));
    if (!open.length && !(a.service_plan || []).some(p => (p.done || p.skip) && (p.planned || p.done) >= (c.from || ''))) noPlan.push({ amc_id: a.id, hospital: a.hospital, city: a.city || '', cover: base.cover });
    for (const p of open) add({ kind: 'visit', visit: p.visit, due: p.planned, fixed: p.fixed || null, person: p.person || '', note: p.remark || '' });
    const pc = particleDue(a);
    add({ kind: 'particle', visit: 'Particle count', due: pc.date, known: pc.known, fixed: a.particle_plan || null, person: a.particle_person || '', last: a.particle_count_date || null });
  }
  rows.sort((x, y) => x.day.localeCompare(y.day) || x.hospital.localeCompare(y.hospital));
  return { today: T, rows, no_plan: noPlan, people: db.prepare('SELECT name, role FROM users WHERE active = 1 ORDER BY name').all().map(u => ({ name: u.name, role: u.role })), may: canWrite('amc_contracts', user.role),
    no_dates: all.filter(a => a.cover_status === 'No Cover').length, over: all.filter(a => a.cover_status === 'Expired').length };
}

const lineOf = (a, visit) => { const plan = (a.service_plan || []).map(p => ({ ...p })), p = plan.find(x => x.visit === visit && isOpen(x)); if (!p) throw new HttpError(409, `${visit} of ${a.hospital} is not open any more: refresh the page`); return { plan, p }; };
// body: { items: [{ amc_id, kind, visit }], date?, person?, note? }: the day and / or the person of one or many visits
export function assign(body, user) {
  mayPlan(user);
  const items = Array.isArray(body?.items) ? body.items.slice(0, 200) : [], date = body?.date || null, who = body?.person === undefined ? null : people(body.person);
  if (!items.length) throw new HttpError(400, 'Choose the visits first');
  if (date && (!DAY.test(date) || date < today())) throw new HttpError(400, 'The day of the visit is today or later');
  if (!date && who === null) throw new HttpError(400, 'Give the day or the person');
  const known = new Set(db.prepare('SELECT name FROM users WHERE active = 1').all().map(u => u.name)), wrong = (who || []).find(p => !known.has(p));
  if (wrong) throw new HttpError(400, `${wrong} has no active login`);
  const told = new Map();
  tx(() => {
    for (const it of items) {
      const a = getRow('amc_contracts', it.amc_id);
      let day, name;
      if (it.kind === 'particle') {
        day = date || a.particle_plan || particleDue(a).date; name = 'Particle count';
        updateRow('amc_contracts', a.id, { ...(date ? { particle_plan: date } : {}), ...(who ? { particle_person: who.join(', ') || null } : {}) }, user, { system: true });
      } else {
        const { plan, p } = lineOf(a, it.visit);
        if (date) p.fixed = date;
        if (who) p.person = who.join(', ');
        if (body.note) p.remark = String(body.note).slice(0, 200);
        day = p.fixed || p.planned; name = `Service visit ${p.visit}`;
        updateRow('amc_contracts', a.id, { service_plan: plan }, user, { system: true });
        if (!who && p.person) for (const w of people(p.person)) (told.get(w) || told.set(w, []).get(w)).push(`${name}: ${a.hospital}${a.city ? ', ' + a.city : ''} on ${dmy(day)}`);
      }
      for (const w of who || []) (told.get(w) || told.set(w, []).get(w)).push(`${name}: ${a.hospital}${a.city ? ', ' + a.city : ''} on ${dmy(day)}`);
      audit(user.name, 'amc_contracts', a.id, 'visit planned', `${name}${date ? ` on ${dmy(date)}` : ''}${who ? ` for ${who.join(', ') || 'nobody'}` : ''}`);
    }
  });
  for (const [w, list] of told) notify({ userNames: [w], kind: 'service', title: list.length === 1 ? list[0] : `${list.length} service visits are given to you`, body: list.length === 1 ? 'Open My service visits to see it and to fill the report there.' : list.slice(0, 6).join('\n'), link: '#/my-visits' }, user);
  return { ok: true, n: items.length };
}

// A visit that happened before the CRM, or one that will not happen. body: { items, done: date } or { items, skip: reason }
export function settle(body, user) {
  mayPlan(user);
  const items = Array.isArray(body?.items) ? body.items.slice(0, 200) : [], done = body?.done || null, why = String(body?.skip || '').trim();
  if (!items.length) throw new HttpError(400, 'Choose the visits first');
  if (done ? !DAY.test(done) || done > today() : !why) throw new HttpError(400, done ? 'The day it was done is today or earlier' : 'Write why the visit is not done');
  tx(() => {
    for (const it of items) {
      const a = getRow('amc_contracts', it.amc_id);
      if (it.kind === 'particle') { if (!done) throw new HttpError(400, 'A particle count is planned or done; it is not left out'); updateRow('amc_contracts', a.id, { particle_count_date: done, particle_next: addMonths(done, Number(a.particle_every) || 12), particle_plan: null, particle_person: null }, user, { system: true }); }
      else { const { plan, p } = lineOf(a, it.visit); if (done) { p.done = done; p.report = p.report || 'before the CRM'; } else { p.skip = 'Yes'; p.remark = why.slice(0, 200); } updateRow('amc_contracts', a.id, { service_plan: plan }, user, { system: true }); }
      audit(user.name, 'amc_contracts', a.id, done ? 'visit done' : 'visit left out', `${it.kind === 'particle' ? 'Particle count' : it.visit}: ${done ? dmy(done) : why}`);
    }
  });
  return { ok: true, n: items.length };
}
// Make the 4-monthly plan of one AMC again (done and fixed visits stay), or of every running AMC without a plan.
export function makePlan(body, user) {
  mayPlan(user);
  const every = Number(body?.every) || null;
  if (every && ![2, 3, 4, 6, 12].includes(every)) throw new HttpError(400, 'Every 2, 3, 4, 6 or 12 months');
  const ids = body?.amc_id ? [Number(body.amc_id)] : planBoard(user).no_plan.map(x => x.amc_id);
  return tx(() => ({ ok: true, made: ids.map(id => { const a = getRow('amc_contracts', id), plan = makeVisits(a, every || everyOf(a)); updateRow('amc_contracts', id, { service_plan: plan, ...(every ? { service_every: every } : {}) }, user, { system: true }); audit(user.name, 'amc_contracts', id, 'visits planned', `every ${every || everyOf(a)} months`); return { amc_id: id, hospital: a.hospital, visits: plan.filter(isOpen).map(p => p.planned) }; }) }));
}

// After the client signs: the visit of the report is done; a particle count gives the next one. (called in completeReport)
export function visitDone(r, user) {
  const a = getRow('amc_contracts', r.amc_id), on = r.end_date || r.date || today(), patch = {};
  if (['AMC Service Visit', 'Warranty'].includes(r.call_type) && !(a.service_plan || []).some(p => p.report === r.report_no)) {
    const plan = (a.service_plan || []).map(p => ({ ...p })), open = plan.filter(isOpen).sort((x, y) => (x.fixed || x.planned).localeCompare(y.fixed || y.planned)), p = open.find(x => x.visit === r.visit) || (r.visit ? null : open[0]);
    if (p) { p.done = on; p.report = r.report_no; } else if (r.call_type === 'AMC Service Visit' && r.visit !== 'Particle count') plan.push({ visit: `S${plan.length + 1}`, planned: '', done: on, report: r.report_no, remark: 'extra visit' });
    patch.service_plan = plan;
  }
  if (r.particle_count === 'Done') Object.assign(patch, { particle_count_date: on, particle_next: addMonths(on, Number(a.particle_every) || 12), particle_plan: null, particle_person: null });
  if (Object.keys(patch).length) updateRow('amc_contracts', a.id, patch, user, { system: true });
}

// ---------------------------------------------------------------- my service visits
const mine = (text, user) => people(text).includes(user.name);
export function myVisits(user) {
  const T = today(), rows = [];
  for (const a of listRows('amc_contracts', { limit: 20000 })) {
    const base = { amc_id: a.id, hospital: a.hospital, city: a.city || '', address: a.address || '', contact: a.contact_person || '', mobile: a.mobile || '' };
    for (const p of a.service_plan || []) if (isOpen(p) && mine(p.person, user)) rows.push({ ...base, kind: 'visit', visit: p.visit, day: p.fixed || p.planned, note: p.remark || '' });
    if (mine(a.particle_person, user)) rows.push({ ...base, kind: 'particle', visit: 'Particle count', day: a.particle_plan || particleDue(a).date, note: '' });
  }
  for (const t of db.prepare("SELECT id, ticket_no, date, hospital, city, contact_person, contact_no, complaint, assigned_to FROM service_tickets WHERE status NOT IN ('Closed', 'Resolved') AND COALESCE(assigned_to, '') <> ''").all()) if (mine(t.assigned_to, user)) rows.push({ kind: 'complaint', ticket_id: t.id, visit: `Complaint ${t.ticket_no}`, hospital: t.hospital, city: t.city || '', address: '', contact: t.contact_person || '', mobile: t.contact_no || '', day: t.date, note: t.complaint || '' });
  rows.sort((x, y) => x.day.localeCompare(y.day));
  const reports = db.prepare('SELECT id, report_no, date, hospital, status, attended_by, amc_id, ticket_id, visit, sent_to_client FROM service_reports ORDER BY id DESC LIMIT 2000').all().filter(r => mine(r.attended_by, user));
  for (const x of rows) { const r = reports.find(y => y.status === 'Draft' && (x.ticket_id ? y.ticket_id === x.ticket_id : y.amc_id === x.amc_id && y.visit === x.visit)); if (r) x.report_id = r.id; }
  return { today: T, rows, reports: reports.slice(0, 40) };
}
// A report the person may open without access to the Service module: the own one.
export function ownReport(id, user, write) {
  const r = getRow('service_reports', id);
  if (canView('service_reports', user.role) && (!write || canWrite('service_reports', user.role))) return r;
  if (!mine(r.attended_by, user)) throw new HttpError(403, 'This service report is not yours');
  return r;
}
export function startReport(body, user) {
  const v = myVisits(user).rows.find(x => (body?.ticket_id ? x.ticket_id === Number(body.ticket_id) : x.amc_id === Number(body?.amc_id) && x.visit === body?.visit));
  if (!v) throw new HttpError(403, 'This visit is not given to you');
  if (v.report_id) return { id: v.report_id };
  const t = v.ticket_id ? getRow('service_tickets', v.ticket_id) : null, a = v.amc_id ? getRow('amc_contracts', v.amc_id) : null;
  const r = insertRow('service_reports', { date: today(), time_in: new Date().toLocaleTimeString('en-GB').slice(0, 5), hospital: v.hospital, customer_id: (t || a).customer_id || null, amc_id: a?.id || t?.amc_id || null, ticket_id: t?.id || null, attended_by: user.name,
    call_type: t ? (t.cover === 'Within warranty' ? 'Warranty' : 'Break Down Call') : a.cover_status === 'In Warranty' ? 'Warranty' : 'AMC Service Visit', visit: t ? null : v.visit, problem: t?.complaint || null, contact_name: v.contact || null, mobile: v.mobile || null, email: a?.email || null, status: 'Draft' }, user, { system: true });
  return { id: r.id };
}
// The rooms, sizes and design air of the last balancing there, so only the readings are typed.
export function lastBalance(r) {
  const rows = db.prepare(`SELECT report_no, date, balance FROM service_reports WHERE id <> ? AND balance IS NOT NULL AND balance <> '[]' AND ${r.amc_id ? 'amc_id = ?' : 'hospital = ?'} ORDER BY date DESC, id DESC LIMIT 1`).all(Number(r.id) || 0, r.amc_id || r.hospital || '');
  const x = rows[0];
  try { return x ? { report_no: x.report_no, date: x.date, balance: JSON.parse(x.balance) } : null; } catch { return null; }
}
