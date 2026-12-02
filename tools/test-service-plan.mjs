// Service planner, own visits of a technician, the report with air balancing and its PDF, through the running server on
// its own new, empty database. No real data is read or changed, nothing is sent.
//   node tools/test-service-plan.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { newRoom, opening, PLENUMS } from '../public/js/airbalance.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wiespl-plan-')), PORT = Number(process.env.TEST_PORT) || 3925;
const srv = spawn(process.execPath, ['--no-warnings', 'server/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), WIESPL_DATA_DIR: DIR }, stdio: ['ignore', 'ignore', 'pipe'] });
let errors = ''; srv.stderr.on('data', d => { errors += d; });
let bad = 0;
const ok = (n, c, x) => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : ` → ${JSON.stringify(x)?.slice(0, 500)}`}`); };
const iso = d => d.toLocaleString('sv-SE').slice(0, 10), shift = (m, d = 0) => { const x = new Date(); x.setDate(1); x.setMonth(x.getMonth() + m); x.setDate(1 + d); return iso(x); }, today = iso(new Date()), plus = n => iso(new Date(Date.now() + n * 864e5));
try {
  for (let i = 0; i < 100; i++) { try { await fetch(`http://localhost:${PORT}/api/me`); break; } catch { await new Promise(r => setTimeout(r, 200)); } }
  const db = new DatabaseSync(path.join(DIR, 'wiespl.db')); db.exec('PRAGMA busy_timeout = 5000');
  const as = {};
  for (const [k, role] of [['admin', 'admin'], ['svc', 'service'], ['tech', 'hvac_technician'], ['tech2', 'electrical_technician'], ['sales', 'sales']]) {
    const id = Number(db.prepare("INSERT INTO users (username, name, role, pass_hash, active, must_change) VALUES (?, ?, ?, 'no-login', 1, 0)").run(`t_${k}`, `T ${k}`, role).lastInsertRowid), token = crypto.randomBytes(24).toString('hex');
    db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, id, new Date(Date.now() + 864e5).toISOString());
    as[k] = async (method, url, body, raw) => { const r = await fetch(`http://localhost:${PORT}/api${url}`, { method, headers: { cookie: `wiespl_sid=${token}`, 'Content-Type': raw ? 'application/octet-stream' : 'application/json', ...(raw ? { 'x-file-type': 'image/png' } : {}) }, body: raw || (body && JSON.stringify(body)) }), b = Buffer.from(await r.arrayBuffer()); let j = {}; try { j = JSON.parse(b); } catch { j = { b, type: r.headers.get('content-type') }; } return { s: r.status, j, e: j?.error || '' }; };
  }
  const { admin, svc, tech, tech2, sales } = as, add = async (t, b) => { const r = await admin('POST', `/${t}`, b); if (r.s >= 300) throw new Error(`${t}: ${r.e}`); return r.j; };
  const row = (sql, ...a) => db.prepare(sql).get(...a), told = (k, t) => row('SELECT COUNT(*) n FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.username = ? AND n.title LIKE ?', `t_${k}`, `%${t}%`).n, plan = id => JSON.parse(row('SELECT service_plan p FROM amc_contracts WHERE id = ?', id).p || '[]');

  // ------------------------------------------------ the 4-monthly plan
  const A = await add('amc_contracts', { hospital: 'Alpha Hospital', city: 'Pune', amc_start: shift(-5), amc_end: shift(7, -1), amc_amount: 59000, mobile: '9800000000' });
  ok('a new AMC: visits at the start, after 4 and 8 months', JSON.stringify(plan(A.id).map(p => p.planned)) === JSON.stringify([shift(-5), shift(-1), shift(3)]), plan(A.id));
  const B = await add('amc_contracts', { hospital: 'Beta Hospital', city: 'Nashik', amc_start: shift(-2), amc_end: shift(10, -1), services_covered: 2 });
  ok('2 services agreed: every 6 months', plan(B.id).length === 2, plan(B.id));
  const C = await add('amc_contracts', { hospital: 'Gamma Hospital', city: 'Pune', amc_start: shift(-14), amc_end: shift(-2, -1) });
  let d = (await svc('GET', '/service-plan')).j;
  ok('an AMC that is over is not planned', !d.rows.some(x => x.hospital === 'Gamma Hospital') && d.over === 1, d);
  const a = d.rows.filter(x => x.amc_id === A.id);
  ok('late and near', a.filter(x => x.kind === 'visit').map(x => x.state).join() === 'late,late,later', a.map(x => [x.visit, x.day, x.state]));
  ok('a particle count is asked once, at the next visit', a.filter(x => x.kind === 'particle').length === 1 && a.find(x => x.kind === 'particle').day === shift(3) && !a.find(x => x.kind === 'particle').known, a);
  await admin('PUT', `/amc_contracts/${C.id}`, { amc_start: shift(-2), amc_end: shift(10, -1) });
  ok('renewed: the new year gets its visits, the old ones stay', plan(C.id).filter(p => p.planned >= shift(-2) && !p.skip).length === 3 && plan(C.id).length === 6 && plan(C.id).filter(p => p.skip).length === 3, plan(C.id));
  db.prepare("UPDATE amc_contracts SET service_plan = '[]' WHERE id = ?").run(B.id);
  ok('without a plan it is told and made', (await svc('GET', '/service-plan')).j.no_plan.length === 1 && (await svc('POST', '/service-plan/make', {})).j.made.length === 1 && plan(B.id).length === 2, plan(B.id));

  // ------------------------------------------------ day and person
  const S = v => ({ amc_id: A.id, kind: 'visit', visit: v });
  ok('who may plan', (await sales('GET', '/service-plan')).s === 403 && (await tech('POST', '/service-plan/assign', { items: [S('S1')], person: 'T tech' })).s === 403);
  ok('not in the past, not for nobody known', (await svc('POST', '/service-plan/assign', { items: [S('S2')], date: shift(-3) })).s === 400 && (await svc('POST', '/service-plan/assign', { items: [S('S2')], person: ['Nobody X'] })).s === 400);
  let r = await svc('POST', '/service-plan/settle', { items: [S('S1')], done: shift(-4) });
  ok('a visit done before the CRM', r.s === 200 && plan(A.id)[0].done === shift(-4), r);
  r = await svc('POST', '/service-plan/assign', { items: [S('S2'), { amc_id: A.id, kind: 'particle', visit: 'Particle count' }], date: plus(3), person: ['T tech', 'T tech2'], note: 'Carry filters' });
  ok('planned: day, people, told once', r.s === 200 && plan(A.id)[1].fixed === plus(3) && plan(A.id)[1].person === 'T tech, T tech2' && told('tech', '2 service visits are given to you') === 1 && told('tech2', '2 service visits') === 1, [r, plan(A.id)]);
  ok('its due date stays, it is not late any more', (x => x.due === shift(-1) && x.state === 'near')((await svc('GET', '/service-plan')).j.rows.find(x => x.amc_id === A.id && x.visit === 'S2')));
  r = await svc('POST', '/service-plan/settle', { items: [{ amc_id: B.id, kind: 'visit', visit: 'S1' }], skip: 'Done with the next one' });
  ok('a visit left out with the reason', r.s === 200 && plan(B.id)[0].skip === 'Yes' && !(await svc('GET', '/service-plan')).j.rows.some(x => x.amc_id === B.id && x.visit === 'S1'), r);

  // ------------------------------------------------ the technician: only the own visits
  let m = (await tech('GET', '/my-visits')).j;
  ok('my visits', m.rows.length === 2 && m.rows.every(x => x.hospital === 'Alpha Hospital' && x.day === plus(3)) && !JSON.stringify(m).includes('59000'), m);
  ok('nothing else of the service module', (await tech('GET', '/amc_contracts')).s === 403 && (await tech('GET', '/service_reports')).s === 403 && (await tech('GET', '/service-plan')).s === 403 && (await tech('GET', '/service_tickets')).s === 403);
  ok('a visit of somebody else cannot be started', (await tech('POST', '/my-visits/start', { amc_id: B.id, visit: 'S2' })).s === 403);
  const id = (await tech('POST', '/my-visits/start', { amc_id: A.id, visit: 'S2' })).j.id, P = `/my-visits/report/${id}`;
  ok('started once', id > 0 && (await tech('POST', '/my-visits/start', { amc_id: A.id, visit: 'S2' })).j.id === id);
  ok('another technician cannot open it', (await tech2('GET', P)).s === 403 && (await tech2('GET', `${P}/pdf`)).s === 403 && (await sales('GET', `${P}/pdf`)).s === 403);
  const room = { ...newRoom('OT 1', '4600'), len: '20', wid: '20', hgt: '10', temp: '21', rh: '50', pa: '12', plenum: '6 ft × 8 ft, 1 × 1 lamp', supply: PLENUMS['6 ft × 8 ft, 1 × 1 lamp'].map(s => ({ ...opening(...s), v: [75, 70, 70, 72, 73] })), ret: [1, 2, 3, 4].map(() => ({ ...opening(450, 450), v: [450, 450, 450, 450, 450] })), particle: { unit: 'm³', spots: Array.from({ length: 10 }, (_, i) => ({ at: i ? '' : 'Table', a: '3000', b: '20' })) } };
  r = await tech('PUT', P, { work_done: 'Filters cleaned, belt tight (OK)', result: 'Solved', balance: [room], particle_count: 'Done', status: 'Completed', report_no: 'X', attended_by: 'T sales' });
  ok('the readings are saved; number, status and person cannot be changed', r.s === 200 && r.j.status === 'Draft' && /^SR-/.test(r.j.report_no) && r.j.attended_by === 'T tech' && r.j.balance[0].supply.length === 8, r);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGNkYPj/n4GBgYGJAQoAHxIDAZl3W2sAAAAASUVORK5CYII=', 'base64');
  r = await tech('POST', `${P}/photos?name=a.png&note=Before`, null, png);
  ok('photos', r.s === 200 && (await tech('GET', `${P}/photos`)).j.length === 1 && (await tech2('GET', `${P}/photos/${r.j.id}`)).s === 403 && (await tech('GET', `${P}/photos/${r.j.id}`)).j.type === 'image/png', r);
  const text = async buf => { const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs'), doc = await getDocument({ data: new Uint8Array(buf), verbosity: 0 }).promise; let t = ''; for (let i = 1; i <= doc.numPages; i++) t += (await (await doc.getPage(i)).getTextContent()).items.map(z => z.str).join(' ') + '\n'; return t.replace(/ +/g, ' '); };
  r = await tech('GET', `${P}/pdf`);
  let t = r.j.b ? await text(r.j.b) : '';
  ok('PDF: draft, hospital, calculations', r.j.type === 'application/pdf' && /DRAFT/.test(t) && /Alpha Hospital/.test(t) && /AIR BALANCING REPORT/.test(t) && /Within limits/.test(t) && /ISO 5/.test(t) && /4,\d{3}/.test(t) && /Filters cleaned, belt tight \(OK\)/.test(t) && !/59,?000/.test(t), t.slice(0, 900));
  ok('not emailed before the client signs', (await tech('POST', `${P}/send-mail`, { to: 'a@b.co' })).s === 409);
  const sign = 'data:image/png;base64,' + png.toString('base64') + 'A'.repeat(0); void sign;
  r = await tech('POST', `${P}/complete`, { result: 'Solved', name: 'Dr. Rao', designation: 'Doctor', sign: 'data:image/png;base64,' + Buffer.concat([png, Buffer.alloc(200)]).toString('base64') });
  ok('the client signs', r.s === 200 && r.j.report.status === 'Completed', r);
  const pl = plan(A.id), am = row('SELECT * FROM amc_contracts WHERE id = ?', A.id);
  ok('exactly this visit is done, not the next one too', pl[1].done && pl[1].report === r.j.report.report_no && !pl[2].done && pl.length === 3, pl);
  ok('the particle count is done, the next in a year', am.particle_count_date === today && am.particle_next > plus(360) && am.particle_next < plus(370) && !am.particle_person, [am.particle_count_date, am.particle_next]);
  ok('signed: no change, also through the other way', (await tech('PUT', P, { work_done: 'x' })).s === 409 && (await svc('PUT', `/service_reports/${id}`, { work_done: 'x' })).s === 409 && (await tech('POST', `${P}/photos?name=a.png`, null, png)).s === 409);
  t = await text((await tech('GET', `${P}/pdf`)).j.b);
  ok('PDF: signed', !/DRAFT/.test(t) && /Dr\. Rao, Doctor/.test(t), t.slice(-400));
  ok('sent is written down; email needs a mail server', (await tech('POST', `${P}/sent`, { how: 'WhatsApp', to: '9800000000' })).j.sent.startsWith('WhatsApp to 9800000000 by T tech') && /mail server/.test((await tech('POST', `${P}/send-mail`, { to: 'a@b.co' })).e));
  ok('it left my list', !(await tech('GET', '/my-visits')).j.rows.length && (await tech('GET', '/my-visits')).j.reports[0].sent_to_client.startsWith('WhatsApp'));

  // ------------------------------------------------ the next time, and a complaint
  await svc('POST', '/service-plan/assign', { items: [S('S3')], person: 'T tech2' });
  const id2 = (await tech2('POST', '/my-visits/start', { amc_id: A.id, visit: 'S3' })).j.id;
  ok('the sizes of the last balancing come along', (await tech2('GET', `/my-visits/report/${id2}`)).j.last?.balance?.[0]?.ot === 'OT 1');
  const tk = await add('service_tickets', { hospital: 'Delta Hospital', complaint: 'Cooling issue', assigned_to: 'T tech2' });
  m = (await tech2('GET', '/my-visits')).j;
  ok('an assigned complaint is in my visits', m.rows.some(x => x.ticket_id === tk.id && x.note === 'Cooling issue'), m);
  const id3 = (await tech2('POST', '/my-visits/start', { ticket_id: tk.id })).j.id;
  ok('its report knows the complaint', row('SELECT * FROM service_reports WHERE id = ?', id3).ticket_id === tk.id);
  ok('no server error in the log', !/Error/.test(errors), errors.slice(0, 800));
  db.close();
} catch (e) { bad++; console.error(e, errors.slice(0, 1500)); } finally { srv.kill(); }
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
