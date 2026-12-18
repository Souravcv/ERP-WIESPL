// Advances to staff (engineers on site, anyone who spends for the company) and their daily sheet (owner, 18 Dec 2026).
// Accounts gives an advance (or takes back what is left); the person sends expense vouchers with the bill as proof,
// marked "paid from my advance". Once Accounts approves such a voucher it is settled from the advance (Paid), and the
// sheet shows day by day: advance in, spent, waiting for approval, balance in hand.
import { db, audit, tx } from './db.js';
import { HttpError } from './crud.js';
import { hasFunction } from '../public/js/schema.js';
import { notify } from './notify.js';

export const FROM_ADVANCE = 'From advance';
const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const rs = n => `₹ ${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const today = () => new Date().toLocaleString('sv-SE').slice(0, 10);
const stamp = () => new Date().toLocaleString('sv-SE').slice(0, 16);

export function migrateAdvances() {
  db.exec(`CREATE TABLE IF NOT EXISTS staff_advances (id INTEGER PRIMARY KEY, date TEXT NOT NULL, person TEXT NOT NULL, project_id INTEGER REFERENCES projects(id),
    amount REAL NOT NULL, mode TEXT, reference TEXT, note TEXT, by_user TEXT, at TEXT DEFAULT (datetime('now','localtime')))`);
  db.exec('CREATE INDEX IF NOT EXISTS staff_advances_person ON staff_advances(person)');
}

export const mayGive = user => hasFunction(user.role, 'pay_record') || hasFunction(user.role, 'pay_approve') || hasFunction(user.role, 'pay_final');
const SPENT = "('Pending Approval', 'Approved', 'Paid')";

// The sheet of one person: every day with an advance or a voucher paid from it, oldest first, with the running balance.
export function sheet(person) {
  const adv = db.prepare('SELECT a.id, a.date, a.amount, a.mode, a.reference, a.note, a.by_user, p.name project FROM staff_advances a LEFT JOIN projects p ON p.id = a.project_id WHERE a.person = ? ORDER BY a.date, a.id').all(person);
  const exp = db.prepare(`SELECT x.id, x.voucher_no, x.date, x.category, x.payee, x.amount, x.description, x.status, x.approval_stage, p.name project,
      (SELECT a.id FROM attachments a WHERE a.entity = 'expenses' AND a.record_id = x.id ORDER BY a.id LIMIT 1) photo
    FROM expenses x LEFT JOIN projects p ON p.id = x.project_id WHERE x.requested_by = ? AND x.mode = '${FROM_ADVANCE}' AND x.status IN ${SPENT} ORDER BY x.date, x.id`).all(person);
  const days = new Map(), day = d => { if (!days.has(d)) days.set(d, { date: d, given: 0, spent: 0, waiting: 0, items: [] }); return days.get(d); };
  for (const a of adv) { const d = day(a.date); d.given += a.amount; d.items.push({ kind: a.amount >= 0 ? 'Advance given' : 'Returned to Accounts', amount: a.amount, text: [a.project, a.mode, a.reference, a.note, a.by_user && `by ${a.by_user}`].filter(Boolean).join(' · ') }); }
  for (const x of exp) {
    const d = day(x.date), waiting = x.status === 'Pending Approval';
    if (waiting) d.waiting += x.amount; else d.spent += x.amount;
    d.items.push({ kind: waiting ? 'Spent, waiting for approval' : 'Spent (approved)', amount: -x.amount, voucher: x.voucher_no, id: x.id, photo: x.photo, text: [`${x.category} – ${x.payee}`, x.project, x.description !== x.category ? x.description : null].filter(Boolean).join(' · ') });
  }
  let bal = 0;
  const rows = [...days.values()].sort((a, b) => a.date.localeCompare(b.date)).map(d => { bal += d.given - d.spent - d.waiting; return { ...d, given: r2(d.given), spent: r2(d.spent), waiting: r2(d.waiting), balance: r2(bal) }; });
  const given = r2(adv.reduce((s, a) => s + a.amount, 0)), spent = r2(exp.filter(x => x.status !== 'Pending Approval').reduce((s, x) => s + x.amount, 0)), waiting = r2(exp.filter(x => x.status === 'Pending Approval').reduce((s, x) => s + x.amount, 0));
  return { person, given, spent, waiting, balance: r2(given - spent - waiting), rows: rows.reverse() };
}

export function mySheet(user) { return sheet(user.name); }

// Accounts: everyone with an advance, what is left with each.
export function people(user) {
  if (!mayGive(user)) throw new HttpError(403, 'Advances are given by Accounts');
  const names = db.prepare(`SELECT person FROM staff_advances UNION SELECT requested_by FROM expenses WHERE mode = '${FROM_ADVANCE}' AND requested_by IS NOT NULL`).all().map(x => x.person);
  return {
    people: names.map(n => { const s = sheet(n); return { person: n, given: s.given, spent: s.spent, waiting: s.waiting, balance: s.balance, last: s.rows[0]?.date || null }; }).sort((a, b) => b.balance - a.balance),
    users: db.prepare('SELECT name, role FROM users WHERE active = 1 ORDER BY name').all(),
    projects: db.prepare("SELECT id, name FROM projects WHERE status IN ('Active', 'On Hold') ORDER BY name").all(),
  };
}
export function personSheet(name, user) {
  if (!mayGive(user) && name !== user.name) throw new HttpError(403, 'Only Accounts sees the advance of someone else');
  return sheet(name);
}

// Give an advance (amount > 0) or take back what is left (returned: true).
export function give(b, user) {
  if (!mayGive(user)) throw new HttpError(403, 'Advances are given by Accounts');
  const person = String(b?.person || '').trim(), amount = Number(b?.amount), date = String(b?.date || today());
  if (!db.prepare('SELECT 1 FROM users WHERE name = ? AND active = 1').get(person)) throw new HttpError(400, 'Choose the person (someone with a CRM login)');
  if (!(amount > 0) || amount > 1e7) throw new HttpError(400, 'Enter the amount');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today()) throw new HttpError(400, 'The date cannot be in the future');
  const mode = ['Cash', 'NEFT / RTGS', 'UPI', 'Cheque'].includes(b?.mode) ? b.mode : 'Cash', ref = String(b?.reference || '').trim();
  if (mode !== 'Cash' && !ref) throw new HttpError(400, 'Enter the UTR / cheque no');
  const back = !!b?.returned;
  if (back && amount > sheet(person).balance + 0.5) throw new HttpError(400, `${person} has only ${rs(sheet(person).balance)} of advance left`);
  const pid = Number(b?.project_id) || null;
  return tx(() => {
    const id = db.prepare('INSERT INTO staff_advances (date, person, project_id, amount, mode, reference, note, by_user) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(date, person, pid, r2(back ? -amount : amount), mode, ref || null, String(b?.note || '').trim().slice(0, 300) || null, user.name).lastInsertRowid;
    audit(user.name, 'staff_advances', Number(id), back ? 'advance returned' : 'advance given', `${person} ${rs(amount)} ${mode} ${ref}`);
    if (!back) notify({ userNames: [person], kind: 'advance', title: `Advance given to you: ${rs(amount)}`, body: `${mode}${ref ? ' ' + ref : ''} · by ${user.name}. Send each expense with its bill in “My expenses & advance”.`, link: '#/site-expense' }, user);
    return sheet(person);
  });
}

// Called when an expense voucher is finally approved: one paid from an advance is settled from it at once.
export function settleApproved(id, user) {
  const x = db.prepare('SELECT id, mode, status, requested_by, amount FROM expenses WHERE id = ?').get(Number(id));
  if (!x || x.mode !== FROM_ADVANCE || x.status !== 'Approved') return false;
  db.prepare("UPDATE expenses SET status = 'Paid', paid_by = ?, updated_at = datetime('now','localtime') WHERE id = ?").run(`From the advance of ${x.requested_by} (${user.name}, ${stamp()})`, x.id);
  audit(user.name, 'expenses', x.id, 'settled from advance', `${x.requested_by} ${rs(x.amount)}`);
  return true;
}
