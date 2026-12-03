// Staying logged in, and a clock-out that survives a lost connection, on a COPY of the data.
//   WIESPL_DATA_DIR=<folder with a copy of wiespl.db> node tools/test-login-stay.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword } from '../server/auth.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = process.env.WIESPL_DATA_DIR;
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
if (!DIR || !fs.existsSync(path.join(DIR, 'wiespl.db')) || same(DIR, path.join(ROOT, 'data')) || same(DIR, 'C:/Users/WIESPL/ERP-WIESPL/data')) { console.error('Set WIESPL_DATA_DIR to a folder with a copy of wiespl.db'); process.exit(2); }
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };

const db = new DatabaseSync(path.join(DIR, 'wiespl.db'));
db.exec('PRAGMA busy_timeout = 10000');
const pw = crypto.randomBytes(12).toString('hex');
const user = (username, name) => Number(db.prepare("INSERT INTO users (username, name, role, pass_hash, active, must_change) VALUES (?, ?, 'worker', ?, 1, 0)").run(username, name, hashPassword(pw)).lastInsertRowid);
const tag = crypto.randomBytes(3).toString('hex');
const uid = user(`ravi.test${tag}`, 'Ravi Test');
const emp = Number(db.prepare("INSERT INTO employees (name, login, status) VALUES ('Ravi Test', ?, 'Active')").run(`ravi.test${tag}`).lastInsertRowid);
const session = days => { const t = crypto.randomBytes(24).toString('hex'); db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(t, uid, new Date(Date.now() + days * 864e5).toISOString()); return t; };
const left = t => { const r = db.prepare('SELECT expires_at FROM sessions WHERE token = ?').get(t); return r ? (Date.parse(r.expires_at) - Date.now()) / 864e5 : null; };

const PORT = 3017, URL_ = `http://127.0.0.1:${PORT}/api`;
const srv = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
const PHONE = 'Mozilla/5.0 (Linux; Android 15; V2315; wv) WIESPL-Attendance-App/1.0', SERVICE = 'Dalvik/2.1.0 (Linux; U; Android 15)';
const call = async (p, { token, body, ua = PHONE } = {}) => {
  const r = await fetch(URL_ + p, { method: body ? 'POST' : 'GET', headers: { 'User-Agent': ua, ...(token ? { Cookie: `wiespl_sid=${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
  return { status: r.status, cookie: (r.headers.getSetCookie() || []).find(c => c.startsWith('wiespl_sid=')) || '', data: await r.json().catch(() => ({})) };
};
try {
  for (let i = 0; i < 60; i++) { try { await fetch(URL_ + '/me'); break; } catch { await new Promise(r => setTimeout(r, 500)); } }

  let t = session(0.01);
  let r = await call('/my-tasks', { token: t });
  ok(r.status === 200 && left(t) > 25, `a login about to end is renewed when the person uses the CRM (${left(t)?.toFixed(1)} days left)`);
  ok(/Max-Age=2\d{6}/.test(r.cookie) && r.cookie.includes(t), 'the phone gets the renewed cookie too');
  r = await call('/my-tasks', { token: t });
  ok(!r.cookie, 'not renewed on every request');
  r = await call('/me', { token: t });
  ok(r.cookie.includes(t), 'opening the CRM always refreshes the cookie on the phone');
  t = session(2);
  r = await call('/hr/check', { token: t, body: { lat: 18.6, lng: 73.8, accuracy: 10 }, ua: SERVICE });
  ok(!r.cookie && left(t) < 3, 'the background service (it cannot keep a cookie) does not use up the renewal');
  t = session(-0.01);
  r = await call('/me', { token: t });
  ok(r.status === 401, 'a login that has ended stays ended');

  for (const name of [`ravi.test${tag}`, `Ravi.Test${tag}`, `ravi test${tag}`, `ravi. test${tag} `]) {
    r = await call('/login', { body: { username: name, password: pw } });
    ok(r.status === 200, `sign in as "${name}"`);
  }
  r = await call('/login', { body: { username: 'ravi', password: pw } });
  ok(r.status === 401, 'part of a name is not enough');
  user(`ravite.st${tag}`, 'Other');
  r = await call('/login', { body: { username: `ravi test${tag}`, password: pw } });
  ok(r.status === 401, 'two users with the same letters: only the exact username works');

  // clock-out: the answer was lost, the phone sends it again
  t = session(20);
  const now = new Date().toLocaleString('sv-SE'), day = now.slice(0, 10);
  db.prepare("INSERT INTO attendance (date, employee_id, check_in, mode, status) VALUES (?, ?, ?, 'Travel / outstation', 'Working')").run(day, emp, `${day} 00:01:00`);
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('hr_clock_out_lock', '\"No\"')").run();
  const pos = { lat: 18.6, lng: 73.8, accuracy: 10 };
  r = await call('/hr/clock-out', { token: t, body: { ...pos, accuracy: 9000 } });
  ok(r.status === 400, 'a rough GPS is still refused');
  ok(!!db.prepare("SELECT 1 FROM audit WHERE user = 'Ravi Test' AND action = 'clock out failed' AND summary LIKE '%too rough%'").get(), 'and the reason is kept for HR / the admin');
  const a = await call('/hr/clock-out', { token: t, body: pos });
  const b = await call('/hr/clock-out', { token: t, body: { ...pos, retry: true } });
  ok(a.status === 200 && b.status === 200 && a.data.attendance.check_out === b.data.attendance.check_out, `sent again after a lost answer: the same clock-out, not an error (${a.status} ${b.status} ${b.data.error || ''})`);
  r = await call('/hr/clock-out', { token: t, body: pos });
  ok(r.status === 409, 'a new clock-out on a closed day is still refused');
  r = await call('/hr/clock-problem', { token: t, body: { action: 'clock out', message: 'No GPS fix in 20 seconds' } });
  ok(r.status === 200 && !!db.prepare("SELECT 1 FROM audit WHERE user = 'Ravi Test' AND summary LIKE '%No GPS fix%'").get(), 'a problem on the phone itself is kept too');
} finally { srv.kill(); db.close(); }
