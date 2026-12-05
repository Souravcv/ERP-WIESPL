// ⏰ Personal reminders (owner, 5 Dec 2026: "tasks are started and forgotten after a few days").
// Anyone notes in a few seconds what to come back to, with a time and, if they like, the record it is about. At that
// time it comes once as a 🔔 pop-up and stays at the top of My tasks until it is done or snoozed. Only the person who
// made a reminder sees it. Behind the setting "reminders_on" (Off / Admins only / Everyone), Off by default.
import { db, getSettings, tx } from './db.js';
import { HttpError } from './crud.js';
import { notify } from './notify.js';

const now = () => new Date().toLocaleString('sv-SE').slice(0, 16); // 'YYYY-MM-DD HH:MM', the server's time (IST)
const AT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
const MAX_OPEN = 200;

export function migrate() {
  db.exec(`CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, link TEXT,
      due_at TEXT NOT NULL, fired_at TEXT, done_at TEXT, snoozes INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT (datetime('now','localtime')));
    CREATE INDEX IF NOT EXISTS ix_reminders_due ON reminders(fired_at, done_at, due_at);
    CREATE INDEX IF NOT EXISTS ix_reminders_user ON reminders(user_id, done_at);`);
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
  return { title, dueAt, link };
};
const own = (id, user) => {
  const r = db.prepare('SELECT * FROM reminders WHERE id = ?').get(Number(id));
  if (!r || r.user_id !== user.id) throw new HttpError(404, 'Reminder not found');
  return r;
};

export function list(user) {
  if (!enabledFor(user)) return { on: false, rows: [] };
  const rows = db.prepare(`SELECT id, title, link, due_at, fired_at, done_at, snoozes FROM reminders
    WHERE user_id = ? AND (done_at IS NULL OR done_at >= date('now','localtime','-7 days')) ORDER BY done_at IS NOT NULL, due_at, done_at DESC`).all(user.id);
  return { on: true, now: now(), rows };
}

export function add(body, user) {
  mustBeOn(user);
  const { title, dueAt, link } = clean(body);
  if (title.length < 2) throw new HttpError(400, 'Write what to remind you of');
  if (!AT.test(dueAt)) throw new HttpError(400, 'Choose when');
  if (db.prepare('SELECT COUNT(*) n FROM reminders WHERE user_id = ? AND done_at IS NULL').get(user.id).n >= MAX_OPEN) throw new HttpError(400, `You have ${MAX_OPEN} open reminders: mark some done first`);
  const id = Number(db.prepare('INSERT INTO reminders (user_id, title, link, due_at) VALUES (?, ?, ?, ?)').run(user.id, title, link, dueAt).lastInsertRowid);
  return db.prepare('SELECT * FROM reminders WHERE id = ?').get(id);
}

// action: 'snooze' (with due_at) · 'done' · 'open' (undo done) · 'edit' (title / due_at / link)
export function change(id, body, user) {
  mustBeOn(user);
  const r = own(id, user);
  const action = body?.action;
  if (action === 'done') db.prepare('UPDATE reminders SET done_at = ? WHERE id = ?').run(now(), r.id);
  else if (action === 'open') db.prepare('UPDATE reminders SET done_at = NULL WHERE id = ?').run(r.id);
  else if (action === 'snooze' || action === 'edit') {
    const c = clean({ title: r.title, link: r.link, due_at: r.due_at, ...body });
    if (!AT.test(c.dueAt)) throw new HttpError(400, 'Choose when');
    if (c.title.length < 2) throw new HttpError(400, 'Write what to remind you of');
    // a new time means it comes again at that time
    db.prepare('UPDATE reminders SET title = ?, link = ?, due_at = ?, fired_at = CASE WHEN ? OR ? <> due_at THEN NULL ELSE fired_at END, snoozes = snoozes + ?, done_at = NULL WHERE id = ?')
      .run(c.title, c.link, c.dueAt, action === 'snooze' ? 1 : 0, c.dueAt, action === 'snooze' ? 1 : 0, r.id);
  } else throw new HttpError(400, 'Unknown action');
  return db.prepare('SELECT * FROM reminders WHERE id = ?').get(r.id);
}

export function remove(id, user) {
  const r = own(id, user);
  db.prepare('DELETE FROM reminders WHERE id = ?').run(r.id);
  return { ok: true };
}

// Every minute: each reminder whose time has come pops up once. It is marked first, in the same transaction as the
// pop-up, so a restart or a second tick never sends it twice, and one missed while the server was off comes once later.
export function tick(at = now()) {
  return tx(() => {
    let sent = 0;
    const due = db.prepare("SELECT r.*, u.name, u.role, u.active FROM reminders r JOIN users u ON u.id = r.user_id WHERE r.fired_at IS NULL AND r.done_at IS NULL AND r.due_at <= ?").all(at);
    const mark = db.prepare('UPDATE reminders SET fired_at = ? WHERE id = ? AND fired_at IS NULL');
    for (const r of due) {
      if (!mark.run(at, r.id).changes) continue;
      if (!r.active || !enabledFor(r)) continue; // kept, shown when the flag is on again
      sent += notify({ userNames: [r.name], kind: 'reminder', title: `⏰ ${r.title}`, body: r.snoozes ? `snoozed ${r.snoozes}×` : 'your reminder', link: r.link || '#/tasks' }, { name: 'Reminder' });
    }
    return sent;
  });
}

// For My tasks: the reminders whose time has come (they stay there until done or snoozed).
export function dueItems(user) {
  if (!enabledFor(user)) return [];
  const t = now();
  return db.prepare('SELECT id, title, link, due_at, snoozes FROM reminders WHERE user_id = ? AND done_at IS NULL AND due_at <= ? ORDER BY due_at').all(user.id, t)
    .map(r => ({ title: `⏰ ${r.title}`, sub: `${r.due_at.slice(0, 10).split('-').reverse().join('-')} ${r.due_at.slice(11)}${r.snoozes ? ` · snoozed ${r.snoozes}×` : ''}`,
      link: r.link || '#/tasks', due: r.due_at.slice(0, 10), late: r.due_at.slice(0, 10) < t.slice(0, 10), reminder_id: r.id }));
}
