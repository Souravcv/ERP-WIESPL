// ⏰ Personal reminders (owner, 5 Dec 2026: "tasks are started and forgotten after a few days").
// Anyone notes in a few seconds what to come back to, with a time and, if they like, the record it is about. At that
// time it comes once as a 🔔 pop-up and stays at the top of My tasks until it is done or snoozed. Only the person who
// made a reminder sees it. Behind the setting "reminders_on" (Off / Admins only / Everyone), Off by default.
// 7 Dec 2026: "daily reminders until those things end, I will update them until it is done … track how much time is
// taken and why": a reminder may repeat every day (or Mon–Sat) until Done; short dated updates stay as its log; when done,
// the days it took and the log are kept (the work log).
import { db, getSettings, tx } from './db.js';
import { HttpError } from './crud.js';
import { notify } from './notify.js';

const now = () => new Date().toLocaleString('sv-SE').slice(0, 16); // 'YYYY-MM-DD HH:MM', the server's time (IST)
const AT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
const MAX_OPEN = 200;
const REPEATS = ['daily', 'workdays']; // every day · Monday to Saturday

export function migrate() {
  db.exec(`CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, link TEXT,
      due_at TEXT NOT NULL, fired_at TEXT, done_at TEXT, snoozes INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT (datetime('now','localtime')));
    CREATE INDEX IF NOT EXISTS ix_reminders_due ON reminders(fired_at, done_at, due_at);
    CREATE INDEX IF NOT EXISTS ix_reminders_user ON reminders(user_id, done_at);
    CREATE TABLE IF NOT EXISTS reminder_notes (
      id INTEGER PRIMARY KEY, reminder_id INTEGER NOT NULL REFERENCES reminders(id) ON DELETE CASCADE, note TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now','localtime')));
    CREATE INDEX IF NOT EXISTS ix_reminder_notes ON reminder_notes(reminder_id, created_at);`);
  const cols = db.prepare('PRAGMA table_info(reminders)').all().map(c => c.name);
  if (!cols.includes('repeat')) db.exec('ALTER TABLE reminders ADD COLUMN repeat TEXT');       // null · daily · workdays
  if (!cols.includes('repeat_at')) db.exec('ALTER TABLE reminders ADD COLUMN repeat_at TEXT'); // 'HH:MM'
}

// The flag: who may use reminders now.
export function enabledFor(user) {
  const on = getSettings().reminders_on || 'Off';
  return on === 'Everyone' || (on === 'Admins only' && user?.role === 'admin');
}
const mustBeOn = user => { if (!enabledFor(user)) throw new HttpError(403, 'Reminders are not switched on for you (Settings → Reminders)'); };

const clean = body => {
  const title = String(body?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const dueAt = String(body?.due_at ?? '').replace('T', ' ').slice(0, 16);
  // only a screen of the CRM, never an outside address
  const link = body?.link ? String(body.link).trim().slice(0, 200) : null;
  if (link && !/^#\/[\w\-/?=&.%]*$/.test(link)) throw new HttpError(400, 'The link must be a screen of the CRM');
  const repeat = body?.repeat ? String(body.repeat) : null;
  if (repeat && !REPEATS.includes(repeat)) throw new HttpError(400, 'Repeat: once, every day or Monday to Saturday');
  return { title, dueAt, link, repeat };
};
const own = (id, user) => {
  const r = db.prepare('SELECT * FROM reminders WHERE id = ?').get(Number(id));
  if (!r || r.user_id !== user.id) throw new HttpError(404, 'Reminder not found');
  return r;
};
const days = (from, to) => Math.max(0, Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 864e5));

// Open reminders and the finished ones of the last 90 days (the work log), each with its updates and the days taken.
export function list(user) {
  if (!enabledFor(user)) return { on: false, rows: [] };
  const rows = db.prepare(`SELECT id, title, link, due_at, fired_at, done_at, snoozes, repeat, repeat_at, created_at FROM reminders
    WHERE user_id = ? AND (done_at IS NULL OR done_at >= date('now','localtime','-90 days')) ORDER BY done_at IS NOT NULL, due_at, done_at DESC`).all(user.id);
  const notes = db.prepare('SELECT id, note, created_at FROM reminder_notes WHERE reminder_id = ? ORDER BY created_at, id');
  const t = now();
  for (const r of rows) { r.notes = notes.all(r.id); r.days = days(r.created_at || t, r.done_at || t); }
  return { on: true, now: t, rows };
}

export function add(body, user) {
  mustBeOn(user);
  const { title, dueAt, link, repeat } = clean(body);
  if (title.length < 2) throw new HttpError(400, 'Write what to remind you of');
  if (!AT.test(dueAt)) throw new HttpError(400, 'Choose when');
  if (db.prepare('SELECT COUNT(*) n FROM reminders WHERE user_id = ? AND done_at IS NULL').get(user.id).n >= MAX_OPEN) throw new HttpError(400, `You have ${MAX_OPEN} open reminders: mark some done first`);
  const id = Number(db.prepare('INSERT INTO reminders (user_id, title, link, due_at, repeat, repeat_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(user.id, title, link, dueAt, repeat, repeat ? dueAt.slice(11) : null).lastInsertRowid);
  return db.prepare('SELECT * FROM reminders WHERE id = ?').get(id);
}

// action: 'snooze' (with due_at) · 'done' (with an optional last note) · 'open' (undo done) · 'edit' (title / due_at / link / repeat)
export function change(id, body, user) {
  mustBeOn(user);
  const r = own(id, user);
  const action = body?.action;
  if (action === 'done') tx(() => {
    if (body?.note) addNote(r.id, body.note);
    db.prepare('UPDATE reminders SET done_at = ? WHERE id = ?').run(now(), r.id);
  });
  else if (action === 'open') db.prepare('UPDATE reminders SET done_at = NULL WHERE id = ?').run(r.id);
  else if (action === 'snooze' || action === 'edit') {
    const c = clean({ title: r.title, link: r.link, due_at: r.due_at, repeat: r.repeat, ...body });
    if (!AT.test(c.dueAt)) throw new HttpError(400, 'Choose when');
    if (c.title.length < 2) throw new HttpError(400, 'Write what to remind you of');
    // a snooze moves only this time; an edit also sets the daily time
    const repeatAt = c.repeat ? (action === 'edit' ? c.dueAt.slice(11) : r.repeat_at || c.dueAt.slice(11)) : null;
    // a new time means it comes again at that time
    db.prepare('UPDATE reminders SET title = ?, link = ?, due_at = ?, fired_at = CASE WHEN ? OR ? <> due_at THEN NULL ELSE fired_at END, snoozes = snoozes + ?, repeat = ?, repeat_at = ?, done_at = NULL WHERE id = ?')
      .run(c.title, c.link, c.dueAt, action === 'snooze' ? 1 : 0, c.dueAt, action === 'snooze' ? 1 : 0, c.repeat, repeatAt, r.id);
  } else throw new HttpError(400, 'Unknown action');
  return db.prepare('SELECT * FROM reminders WHERE id = ?').get(r.id);
}

// 📝 An update: a short dated line under the reminder ("waiting for the vendor drawing"). On a repeating reminder an
// update today counts as today's look at it: it leaves My tasks until the next day.
function addNote(reminderId, text) {
  const note = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (note.length < 2) throw new HttpError(400, 'Write the update');
  db.prepare('INSERT INTO reminder_notes (reminder_id, note, created_at) VALUES (?, ?, ?)').run(reminderId, note, now());
}
export function note(id, body, user) {
  mustBeOn(user);
  const r = own(id, user);
  addNote(r.id, body?.note);
  return db.prepare('SELECT id, note, created_at FROM reminder_notes WHERE reminder_id = ? ORDER BY id DESC').get(r.id);
}

export function remove(id, user) {
  const r = own(id, user);
  tx(() => {
    db.prepare('DELETE FROM reminder_notes WHERE reminder_id = ?').run(r.id);
    db.prepare('DELETE FROM reminders WHERE id = ?').run(r.id);
  });
  return { ok: true };
}

const updatedOn = db => db.prepare('SELECT 1 FROM reminder_notes WHERE reminder_id = ? AND substr(created_at, 1, 10) = ?');

// Every minute: each reminder whose time has come pops up once. It is marked first, in the same transaction as the
// pop-up, so a restart or a second tick never sends it twice, and one missed while the server was off comes once later.
// A repeating one, once it has come on an earlier day, is set to today's time again (Mon–Sat ones not on a Sunday).
export function tick(at = now()) {
  return tx(() => {
    let sent = 0;
    const day = at.slice(0, 10), sunday = new Date(`${day}T12:00:00`).getDay() === 0;
    db.prepare(`UPDATE reminders SET due_at = ? || ' ' || repeat_at, fired_at = NULL
      WHERE repeat IS NOT NULL AND done_at IS NULL AND fired_at IS NOT NULL AND substr(fired_at, 1, 10) < ? AND substr(due_at, 1, 10) < ?
        AND repeat_at <= ? AND (repeat = 'daily' OR ?)`).run(day, day, day, at.slice(11), sunday ? 0 : 1);
    const due = db.prepare("SELECT r.*, u.name, u.role, u.active FROM reminders r JOIN users u ON u.id = r.user_id WHERE r.fired_at IS NULL AND r.done_at IS NULL AND r.due_at <= ?").all(at);
    const mark = db.prepare('UPDATE reminders SET fired_at = ? WHERE id = ? AND fired_at IS NULL');
    const updated = updatedOn(db);
    for (const r of due) {
      if (!mark.run(at, r.id).changes) continue;
      if (!r.active || !enabledFor(r)) continue; // kept, shown when the flag is on again
      if (r.repeat && updated.get(r.id, day)) continue; // already updated today: no need to remind
      const n = db.prepare('SELECT COUNT(*) n FROM reminder_notes WHERE reminder_id = ?').get(r.id).n;
      const body = r.repeat ? `day ${days(r.created_at || at, at) + 1}${n ? ` · ${n} update(s)` : ''} · add today's update or mark it done` : r.snoozes ? `snoozed ${r.snoozes}×` : 'your reminder';
      sent += notify({ userNames: [r.name], kind: 'reminder', title: `⏰ ${r.title}`, body, link: r.link || '#/reminders' }, { name: 'Reminder' });
    }
    return sent;
  });
}

// For My tasks: the reminders whose time has come (they stay there until done or snoozed; a repeating one until today's update).
export function dueItems(user) {
  if (!enabledFor(user)) return [];
  const t = now(), updated = updatedOn(db);
  return db.prepare('SELECT id, title, link, due_at, snoozes, repeat, created_at FROM reminders WHERE user_id = ? AND done_at IS NULL AND due_at <= ? ORDER BY due_at').all(user.id, t)
    .filter(r => !(r.repeat && updated.get(r.id, t.slice(0, 10))))
    .map(r => ({ title: `⏰ ${r.title}`, sub: `${r.due_at.slice(0, 10).split('-').reverse().join('-')} ${r.due_at.slice(11)}${r.repeat ? ` · 🔁 day ${days(r.created_at || t, t) + 1}` : ''}${r.snoozes ? ` · snoozed ${r.snoozes}×` : ''}`,
      link: r.link || '#/reminders', due: r.due_at.slice(0, 10), late: !r.repeat && r.due_at.slice(0, 10) < t.slice(0, 10), reminder_id: r.id, repeat: r.repeat }));
}
