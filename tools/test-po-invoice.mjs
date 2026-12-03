// The Purchase approval of a PO (the Purchase Head's own POs start at Commercial) and the GST of invoices (IGST outside
// our state), through the running server on its own new, empty database. No real data is read or changed.
//   node tools/test-po-invoice.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { invoiceTaxes, sameState } from '../public/js/calc.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wiespl-poinv-')), PORT = Number(process.env.TEST_PORT) || 3927;
let errors = '', srv;
const start = async () => {
  srv = spawn(process.execPath, ['--no-warnings', 'server/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), WIESPL_DATA_DIR: DIR }, stdio: ['ignore', 'ignore', 'pipe'] });
  srv.stderr.on('data', d => { errors += d; });
  for (let i = 0; i < 100; i++) { try { await fetch(`http://localhost:${PORT}/api/me`); return; } catch { await new Promise(r => setTimeout(r, 200)); } }
};
const stop = () => new Promise(r => { srv.once('exit', r); srv.kill(); });
let bad = 0;
const ok = (n, c, x) => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : ` → ${JSON.stringify(x)?.slice(0, 400)}`}`); };
try {
  await start();
  const db = new DatabaseSync(path.join(DIR, 'wiespl.db')); db.exec('PRAGMA busy_timeout = 5000');
  const as = {};
  for (const [k, role] of [['admin', 'admin'], ['head', 'purchase_head'], ['exec', 'purchase'], ['acc', 'accounts'], ['gm', 'manager']]) {
    const id = Number(db.prepare("INSERT INTO users (username, name, role, pass_hash, active, must_change) VALUES (?, ?, ?, 'no-login', 1, 0)").run(`t_${k}`, `T ${k}`, role).lastInsertRowid), token = crypto.randomBytes(24).toString('hex');
    db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, id, new Date(Date.now() + 864e5).toISOString());
    as[k] = async (method, url, body) => { const r = await fetch(`http://localhost:${PORT}/api${url}`, { method, headers: { cookie: `wiespl_sid=${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }), j = await r.json().catch(() => null); return { s: r.status, j, e: j?.error }; };
  }
  const { admin, head, exec, acc, gm } = as;
  const row = (sql, ...a) => db.prepare(sql).get(...a), waiting = id => row("SELECT * FROM approvals WHERE doc_type = 'Purchase Order' AND doc_id = ? AND status = 'Pending'", id);
  const vendor = (await admin('POST', '/vendors', { name: 'Filter Maker', state: 'Maharashtra' })).j;
  const po = async who => { const r = await who('POST', '/purchase_orders', { vendor_id: vendor.id, lines: [{ description: 'HEPA filter', qty: 2, uom: 'Nos', rate: 5000, gst: 18 }] }); if (r.s >= 300) throw new Error(r.e); return r.j.id; };
  const submit = (who, id) => who('POST', `/purchase_orders/${id}/submit`), give = (who, ap) => who('POST', `/approvals/${ap.id}/decide`, { decision: 'Approved' });

  // ------------------------------------------------ the Purchase Head's own PO
  const a = await po(head);
  let r = await submit(head, a), p = row('SELECT * FROM purchase_orders WHERE id = ?', a);
  ok('her own PO starts at Commercial, with her Purchase approval', r.s === 200 && p.approval_stage === 'Commercial' && p.purchase_approved_by?.startsWith('T head ('), r.e || p);
  ok('the approval is in the history', row("SELECT decided_by d FROM approvals WHERE doc_id = ? AND stage = 'Purchase Approval' AND status = 'Approved'", a)?.d === 'T head');
  ok('she cannot give the Commercial step', (await give(head, waiting(a))).s === 403);
  ok('Accounts gives Commercial, then it waits for the GM', (await give(acc, waiting(a))).s === 200 && waiting(a)?.stage === 'Approved By (GM)', waiting(a));
  ok('Accounts cannot give the GM step', (await give(acc, waiting(a))).s === 403);
  r = await give(gm, waiting(a)); p = row('SELECT * FROM purchase_orders WHERE id = ?', a);
  ok('the GM approves it', p.status === 'Approved' && p.comm_approved_by?.startsWith('T acc') && p.approved_by?.startsWith('T gm'), p);
  r = await gm('POST', `/purchase_orders/${a}/revise`); p = row('SELECT * FROM purchase_orders WHERE id = ?', a);
  ok('revised: every approval starts again', p.status === 'Draft' && !p.purchase_approved_by, r.e || p);

  // ------------------------------------------------ somebody else's PO
  const b = await po(exec);
  await submit(exec, b);
  ok('a purchase executive\'s PO waits for the Purchase Head', waiting(b)?.stage === 'Purchase Approval', waiting(b));
  ok('Accounts cannot give the Purchase approval', (await give(acc, waiting(b))).s === 403);
  ok('the Purchase Head gives it', (await give(head, waiting(b))).s === 200 && waiting(b)?.stage === 'Commercial', waiting(b));
  const c = await po(admin); await submit(admin, c);
  ok('a PO an administrator submits still waits for Purchase', waiting(c)?.stage === 'Purchase Approval', waiting(c));

  // ------------------------------------------------ PO 481: the approval Accounts gave by mistake
  const d = await po(head); await submit(head, d);
  db.prepare("UPDATE purchase_orders SET po_no = '481/2026-27', purchase_approved_by = 'T acc (2026-12-03 14:44)' WHERE id = ?").run(d);
  db.prepare("UPDATE approvals SET decided_by = 'T acc', decided_at = '2026-12-03 14:44', requested_at = '2026-12-03 12:18' WHERE doc_id = ? AND stage = 'Purchase Approval'").run(d);
  db.prepare("DELETE FROM settings WHERE key = 'po_481_purchase_fix'").run();
  await stop(); await start();
  ok('corrected to the Purchase Head, once', row('SELECT purchase_approved_by x FROM purchase_orders WHERE id = ?', d).x === 'T head (2026-12-03 12:18)' && /by mistake/.test(row("SELECT comments x FROM approvals WHERE doc_id = ? AND stage = 'Purchase Approval'", d).x));
  ok('the next step still waits', waiting(d)?.stage === 'Commercial');
  ok('nothing else changed', row('SELECT purchase_approved_by x FROM purchase_orders WHERE id = ?', b).x.startsWith('T head ('));

  // ------------------------------------------------ invoices: IGST or CGST + SGST
  const cust = async (name, b) => (await admin('POST', '/customers', { name, ...b })).j.id;
  const mp = await cust('Patidar Test', { state: 'Madhya Pradesh', place: 'Ujjain' }), mh = await cust('Pune Test', { state: 'Maharashtra' }), gj = await cust('Gujarat Test', { state: 'Maharashtra', gstin: '24AAAAA0000A1Z5' });
  const inv = async (customer_id, more = {}) => { const x = await acc('POST', '/invoices', { customer_id, date: '2026-11-18', lines: [{ description: 'AMC of LAF System', hsn: '9954', qty: 2, uom: 'Nos', rate: 49000, gst: 18 }], ...more }); if (x.s >= 300) throw new Error(x.e); return x.j; };
  const one = await inv(mp);
  ok('the client\'s state is the place of supply', one.place_of_supply === 'Madhya Pradesh' && one.total === 115640, one);
  ok('a client in our state', (await inv(mh)).place_of_supply === 'Maharashtra');
  ok('the GST number says the state', (await inv(gj)).place_of_supply === 'Gujarat');
  ok('a place chosen by hand stays', (await inv(mp, { place_of_supply: 'Goa' })).place_of_supply === 'Goa');
  const t = invoiceTaxes(one.lines, sameState(one.place_of_supply, 'Maharashtra'));
  ok('IGST 18% as on invoice 83/2026-27', JSON.stringify(t.taxes) === '[["IGST",18,17640]]' && t.basic === 98000 && t.grand === 115640, t);
  ok('CGST 9% + SGST 9% in our state', JSON.stringify(invoiceTaxes(one.lines, sameState('maharashtra ', 'Maharashtra')).taxes) === '[["CGST",9,8820],["SGST",9,8820]]');
  ok('two rates', invoiceTaxes([{ qty: 1, rate: 100, gst: 18 }, { qty: 1, rate: 100, gst: 5 }, { description: 'OT 1' }], false).taxes.map(x => x.join(' ')).join() === 'IGST 5 5,IGST 18 18');
  r = await admin('PUT', '/admin/doc-numbers', { key: 'invoice', next: 83, fy: '26-27' });
  ok('the number series can start at 83', r.s === 200 && r.j.example === '83/2026-27', r);
  r = await acc('POST', `/invoices/${one.id}/issue`, {});
  if (r.s !== 200) r = await admin('POST', `/invoices/${one.id}/issue`, { reason: 'Test', exception: 'Test of the number' });
  ok('issued as 83/2026-27', r.j?.invoice_no === '83/2026-27', r);
  r = (await admin('GET', '/admin/doc-numbers?fy=26-27')).j.find(x => x.key === 'invoice');
  ok('the next one is 84', r.next === 84 && r.used === 83, r);
  ok('no server errors', !errors.trim(), errors);
} catch (e) { bad++; console.log('FAIL', e.stack, errors.slice(0, 800)); }
srv.kill();
await new Promise(r => setTimeout(r, 400));
try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* still open: the system clears its temp folder */ }
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
