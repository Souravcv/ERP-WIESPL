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
