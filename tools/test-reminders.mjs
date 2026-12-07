// ⏰ Personal reminders: the setting, who sees what, the pop-up once (also after a restart), snooze, done, My tasks.
// Through the running server on its own new, empty database; the tick is also called from here. No real data.
//   node tools/test-reminders.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wiespl-remind-')), PORT = Number(process.env.TEST_PORT) || 3933;
process.env.WIESPL_DATA_DIR = DIR;
let errors = '', bad = 0, srv;
const start = async () => {
  srv = spawn(process.execPath, ['--no-warnings', 'server/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), WIESPL_DATA_DIR: DIR }, stdio: ['ignore', 'ignore', 'pipe'] });
  srv.stderr.on('data', d => { errors += d; });
  for (let i = 0; i < 100; i++) { try { await fetch(`http://localhost:${PORT}/api/me`); return; } catch { await new Promise(r => setTimeout(r, 200)); } }
};
const stop = () => new Promise(r => { srv.once('exit', r); srv.kill(); });
const ok = (n, c, x) => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : ` → ${JSON.stringify(x)?.slice(0, 400)}`}`); };
const pad = n => String(n).padStart(2, '0');
const at = (mins = 0) => { const d = new Date(Date.now() + mins * 60e3); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
try {
  await start();
  const db = new DatabaseSync(path.join(DIR, 'wiespl.db')); db.exec('PRAGMA busy_timeout = 5000');
  const rem = await import(pathToFileURL(path.join(ROOT, 'server/reminders.js')).href); // the same database, from this process
  const as = {};
  for (const [k, role] of [['admin', 'admin'], ['other', 'admin'], ['buyer', 'purchase'], ['tech', 'hvac_technician']]) {
    const id = Number(db.prepare("INSERT INTO users (username, name, role, pass_hash, active, must_change) VALUES (?, ?, ?, 'no-login', 1, 0)").run(`t_${k}`, `T ${k}`, role).lastInsertRowid), token = crypto.randomBytes(24).toString('hex');
    db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, id, new Date(Date.now() + 864e5).toISOString());
    as[k] = async (method, url, body) => { const r = await fetch(`http://localhost:${PORT}/api${url}`, { method, headers: { cookie: `wiespl_sid=${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); const j = await r.json().catch(() => null); return { s: r.status, j, e: j?.error }; };
  }
  const { admin, other, buyer, tech } = as;
  const pops = id => db.prepare("SELECT COUNT(*) n FROM notifications WHERE kind = 'reminder' AND title = (SELECT '⏰ ' || title FROM reminders WHERE id = ?)").get(id).n;
  const setFlag = v => admin('PUT', '/settings', { reminders_on: v });

  // ------------------------------------------------ the setting
  let r = await admin('GET', '/reminders');
  ok('off by default: nothing shows', r.s === 200 && r.j.on === false, r);
  ok('off: cannot add', (await admin('POST', '/reminders', { title: 'Call vendor', due_at: at(60) })).s === 403);
  ok('only an admin changes the setting', (await buyer('PUT', '/settings', { reminders_on: 'Everyone' })).s === 403);
  await setFlag('Admins only');
  ok('"Admins only": an admin may', (await admin('GET', '/reminders')).j.on === true);
  ok('"Admins only": others not yet', (await buyer('GET', '/reminders')).j.on === false && (await buyer('POST', '/reminders', { title: 'x y', due_at: at(5) })).s === 403);

  // ------------------------------------------------ adding
  ok('a title is needed', (await admin('POST', '/reminders', { title: ' ', due_at: at(5) })).s === 400);
  ok('a time is needed', (await admin('POST', '/reminders', { title: 'Call vendor', due_at: 'tomorrow' })).s === 400);
  ok('a link must be a CRM screen', (await admin('POST', '/reminders', { title: 'Call vendor', due_at: at(5), link: 'javascript:alert(1)' })).s === 400
    && (await admin('POST', '/reminders', { title: 'Call vendor', due_at: at(5), link: 'https://example.com' })).s === 400);
  const a = (await admin('POST', '/reminders', { title: 'Chase PO 012 delivery date', due_at: at(-1), link: '#/view/purchase_orders/12' })).j;
  const later = (await admin('POST', '/reminders', { title: 'Check BOQ-012 sizes', due_at: at(120) })).j;
  ok('saved, from the date-time box too', a?.id && (await admin('POST', '/reminders', { title: 'From the box', due_at: at(30).replace(' ', 'T') })).s === 200, a);

  // ------------------------------------------------ only the owner
  ok('another person does not see them', (await other('GET', '/reminders')).j.rows.length === 0);
  ok('another person cannot snooze, close or delete them', (await other('PUT', `/reminders/${a.id}`, { action: 'done' })).s === 404 && (await other('DELETE', `/reminders/${a.id}`)).s === 404);

  // ------------------------------------------------ the pop-up: once
  rem.tick(); rem.tick();
  ok('due: one pop-up, even when checked twice', pops(a.id) === 1, pops(a.id));
  ok('not due yet: no pop-up', pops(later.id) === 0);
  const n = db.prepare("SELECT * FROM notifications WHERE kind = 'reminder'").get();
  ok('the pop-up goes to the owner only and opens the record', db.prepare("SELECT COUNT(DISTINCT user_id) n FROM notifications WHERE kind = 'reminder'").get().n === 1 && n.link === '#/view/purchase_orders/12', n);
  r = (await admin('GET', '/my-tasks')).j;
  const g = r.groups[0];
  ok('at the top of My tasks until done, and counted', g?.key === 'remind' && g.items.length === 1 && g.items[0].reminder_id === a.id && r.count >= 1, r.groups.map(x => x.key));

  // ------------------------------------------------ snooze, done
  r = await admin('PUT', `/reminders/${a.id}`, { action: 'snooze', due_at: at(-0.5) });
  ok('snoozed: a new time, comes again', r.s === 200 && r.j.fired_at === null && r.j.snoozes === 1, r);
  rem.tick(); rem.tick();
  ok('after the snooze: once more, not twice', pops(a.id) === 2, pops(a.id));
  await admin('PUT', `/reminders/${a.id}`, { action: 'done' });
  rem.tick();
  ok('done: it stops and leaves My tasks', pops(a.id) === 2 && !(await admin('GET', '/my-tasks')).j.groups.some(x => x.key === 'remind'));
  ok('done today is still listed (to undo)', (await admin('GET', '/reminders')).j.rows.some(x => x.id === a.id && x.done_at));

  // ------------------------------------------------ restart: nothing repeated, nothing lost
  const c = (await admin('POST', '/reminders', { title: 'Due while the server is off', due_at: at(60) })).j;
  await stop();
  db.prepare('UPDATE reminders SET due_at = ? WHERE id = ?').run(at(-30), c.id); // its time passed while the server was off
  await start();
  rem.tick(); rem.tick();
  ok('missed while off: comes once after the restart', pops(c.id) === 1, pops(c.id));
  ok('the earlier ones are not repeated', pops(a.id) === 2);

  // ------------------------------------------------ every day until done, updates, the time taken (owner, 7 Dec 2026)
  const next = (n, hm) => { const x = new Date(Date.now() + n * 864e5); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())} ${hm}`; };
  const d = (await admin('POST', '/reminders', { title: 'Daily: AHU drawing approval', due_at: at(-1), repeat: 'daily' })).j;
  ok('a daily reminder keeps its time', d?.repeat === 'daily' && d.repeat_at === at(-1).slice(11), d);
  ok('repeat must be a known one', (await admin('POST', '/reminders', { title: 'x y', due_at: at(5), repeat: 'hourly' })).s === 400);
  rem.tick(); rem.tick();
  ok('daily: today once', pops(d.id) === 1, pops(d.id));
  if (d.repeat_at > '00:00') { rem.tick(next(1, '00:00')); ok('daily: not before its time the next day', pops(d.id) === 1); }
  rem.tick(next(1, d.repeat_at)); rem.tick(next(1, d.repeat_at));
  ok('daily: the next day once more, at its time', pops(d.id) === 2 && db.prepare('SELECT due_at FROM reminders WHERE id = ?').get(d.id).due_at === next(1, d.repeat_at), pops(d.id));
  ok('an update: only the owner, and not empty', (await other('POST', `/reminders/${d.id}/notes`, { note: 'x y z' })).s === 404 && (await admin('POST', `/reminders/${d.id}/notes`, { note: ' ' })).s === 400);
  r = await admin('POST', `/reminders/${d.id}/notes`, { note: 'Sent the drawing; waiting for the consultant' });
  ok('an update is saved, dated', r.s === 200 && r.j.note.startsWith('Sent') && r.j.created_at, r);
  ok('updated today: out of My tasks until tomorrow', !(await admin('GET', '/my-tasks')).j.groups.some(g => g.items.some(x => x.reminder_id === d.id)));
  db.prepare('INSERT INTO reminder_notes (reminder_id, note, created_at) VALUES (?, ?, ?)').run(d.id, 'Consultant asked for changes', next(2, '08:00'));
  rem.tick(next(2, d.repeat_at));
  ok('a day with an update: no pop-up that day', pops(d.id) === 2, pops(d.id));
  rem.tick(next(3, d.repeat_at));
  ok('the next day without one: it comes again', pops(d.id) === 3, pops(d.id));
  r = (await admin('GET', '/reminders')).j.rows.find(x => x.id === d.id);
  ok('the list carries the updates and the days so far', r?.notes.length === 2 && r.days === 0, r);
  db.prepare("UPDATE reminders SET created_at = datetime('now','localtime','-4 days') WHERE id = ?").run(d.id); // started 4 days ago
  await admin('PUT', `/reminders/${d.id}`, { action: 'done', note: 'Approved after the second revision' });
  r = (await admin('GET', '/reminders')).j.rows.find(x => x.id === d.id);
  ok('done: in the work log with the days taken and the last note', r?.done_at && r.days === 4 && r.notes.some(n => n.note.startsWith('Approved')), r);
  rem.tick(next(4, d.repeat_at)); rem.tick(next(5, d.repeat_at));
  ok('done: a daily one stops for good', pops(d.id) === 3, pops(d.id));
  const w = (await admin('POST', '/reminders', { title: 'Mon-Sat: site follow-up', due_at: at(-1), repeat: 'workdays' })).j;
  rem.tick();
  ok('a repeating one in My tasks carries its repeat (📝 Update there)', (await admin('GET', '/my-tasks')).j.groups[0].items.some(x => x.reminder_id === w.id && x.repeat === 'workdays'));
  let k = 1; while (new Date(next(k, '12:00').replace(' ', 'T')).getDay() !== 0) k++;
  rem.tick(next(k, w.repeat_at));
  ok('Monday to Saturday: not on a Sunday', pops(w.id) === 1, pops(w.id));
  rem.tick(next(k + 1, w.repeat_at));
  ok('… and again on the Monday', pops(w.id) === 2, pops(w.id));
  ok('deleting a reminder deletes its updates', (await admin('DELETE', `/reminders/${d.id}`)).s === 200 && !db.prepare('SELECT 1 FROM reminder_notes WHERE reminder_id = ?').get(d.id));

  // ------------------------------------------------ everyone, the phone roles, the flag off again
  await setFlag('Everyone');
  r = await tech('POST', '/reminders', { title: 'Bring the anemometer back', due_at: at(-1) });
  ok('"Everyone": a technician too (phone app roles)', r.s === 200, r);
  ok('the record\'s amounts are never in the pop-up: only the own words', !db.prepare("SELECT 1 FROM notifications WHERE kind = 'reminder' AND (body LIKE '%₹%' OR body LIKE '%rate%')").get());
  await setFlag('Off');
  rem.tick();
  ok('off again: no pop-up, the reminder is kept', pops(r.j.id) === 0 && db.prepare('SELECT 1 FROM reminders WHERE id = ?').get(r.j.id));
  ok('off again: nothing in My tasks', !(await admin('GET', '/my-tasks')).j.groups.some(x => x.key === 'remind'));
  await setFlag('Admins only');
  ok('deleted by the owner', (await admin('DELETE', `/reminders/${later.id}`)).s === 200 && !db.prepare('SELECT 1 FROM reminders WHERE id = ?').get(later.id));
  ok('no server errors', !errors.trim(), errors);
  db.close();
} catch (e) { bad++; console.log('FAIL', e.stack, errors.slice(0, 800)); }
srv?.kill();
await new Promise(r => setTimeout(r, 400));
try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* still open: the system clears its temp folder */ }
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
