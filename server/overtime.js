// Overtime (owner, 1 Dec 2026): HR decides from what time overtime starts (the end of each person's shift, or a fixed
// clock time), the least that counts, whether work on a weekly off / holiday is overtime, and to whom it applies.
// Performance shows each person's overtime hours from the clock-in / clock-out times.
import { db, getSettings, setSettings, audit } from './db.js';
import { HttpError } from './crud.js';
import { hasFunction } from '../public/js/schema.js';
import { shiftOf } from './hr.js';
import { isOffDay } from './hrpolicy.js';

const DEFAULTS = { from: 'shift', min_minutes: 30, off_days: true, employees: [], departments: [] };
export function otRules() {
  const s = getSettings().ot_rules;
  const r = { ...DEFAULTS, ...(s && typeof s === 'object' ? s : {}) };
  r.employees = Array.isArray(r.employees) ? r.employees.map(Number).filter(Boolean) : [];
  r.departments = Array.isArray(r.departments) ? r.departments.filter(Boolean) : []; // a whole department: its new people too
  return r;
}
export const maySetOt = user => hasFunction(user.role, 'hr_manage') || hasFunction(user.role, 'perf_all');

const clock = t => { const m = String(t || '').match(/^(\d{1,2}):(\d{2})$/); return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null; };
const minOf = ts => { const m = String(ts || '').match(/(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})/); return m ? { date: m[1], min: Number(m[2]) * 60 + Number(m[3]) } : null; };
const fmt = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

// One person's overtime over attendance rows ({ date, check_in, check_out }); null when overtime does not apply to them.
export function overtimeOf(emp, rows, holidays, rules = otRules()) {
  if (!rules.employees.includes(emp.id) && !(rules.departments || []).includes(emp.department || 'Not set')) return null;
  const startAt = rules.from === 'shift' ? shiftOf(emp).stop : clock(rules.from) ?? shiftOf(emp).stop;
  let minutes = 0, days = 0;
  for (const a of rows) {
    const i = minOf(a.check_in), o = minOf(a.check_out);
    if (!i || !o) continue;
    const out = o.min + (o.date > i.date ? 1440 : 0);
    let ot;
    if (rules.off_days && isOffDay(emp, a.date, holidays)) ot = out - i.min;          // a weekly off / holiday worked: all of it
    else ot = out - Math.max(startAt, i.min);
    if (ot >= (Number(rules.min_minutes) || 0) && ot > 0) { minutes += ot; days++; }
  }
  return { hours: Math.round(minutes / 6) / 10, days, starts: rules.from === 'shift' ? `shift end (${fmt(startAt)})` : fmt(startAt) };
}

// The rules and everyone they could apply to (for the HR screen).
export function getRules(user) {
  if (!maySetOt(user)) throw new HttpError(403, 'Only HR sets the overtime rules');
  const people = db.prepare("SELECT id, name, emp_code, department, designation, shift_start, shift_end FROM employees WHERE COALESCE(status, 'Active') = 'Active' ORDER BY COALESCE(department, 'zz'), name").all()
    .map(e => ({ ...e, department: e.department || 'Not set', shift_end: shiftOf(e).to }));
  return { rules: otRules(), people };
}
export function saveRules(user, body = {}) {
  if (!maySetOt(user)) throw new HttpError(403, 'Only HR sets the overtime rules');
  const from = body.from === 'shift' ? 'shift' : clock(body.from) != null ? body.from : null;
  if (!from) throw new HttpError(400, 'Overtime starts at the end of the shift or at a time like 18:30');
  const min = Number(body.min_minutes);
  if (!Number.isFinite(min) || min < 0 || min > 600) throw new HttpError(400, 'The least overtime that counts is 0 to 600 minutes');
  const ok = new Set(db.prepare('SELECT id FROM employees').all().map(r => r.id));
  const employees = [...new Set((body.employees || []).map(Number))].filter(id => ok.has(id));
  const departments = [...new Set((body.departments || []).map(String).filter(Boolean))];
  const rules = { from, min_minutes: Math.round(min), off_days: body.off_days !== false, employees, departments };
  setSettings({ ot_rules: rules });
  audit(user.name, 'settings', null, 'update', `Overtime rules: from ${from === 'shift' ? 'shift end' : from}, at least ${rules.min_minutes} min, ${employees.length} people${departments.length ? ', departments ' + departments.join(', ') : ''}`);
  return rules;
}
