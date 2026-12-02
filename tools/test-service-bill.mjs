// The invoice of a complaint (material at store value, approval, sending) and the AMC register import, through the
// running server on its own new, empty database. No real data is read or changed, nothing is sent.
//   node tools/test-service-bill.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import ExcelJS from 'exceljs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wiespl-bill-')), PORT = Number(process.env.TEST_PORT) || 3923;
const srv = spawn(process.execPath, ['--no-warnings', 'server/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), WIESPL_DATA_DIR: DIR }, stdio: ['ignore', 'ignore', 'pipe'] });
let errors = ''; srv.stderr.on('data', d => { errors += d; });
let bad = 0;
const ok = (n, c, x) => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : ` → ${JSON.stringify(x)?.slice(0, 400)}`}`); };
try {
  for (let i = 0; i < 100; i++) { try { await fetch(`http://localhost:${PORT}/api/me`); break; } catch { await new Promise(r => setTimeout(r, 200)); } }
  const db = new DatabaseSync(path.join(DIR, 'wiespl.db')); db.exec('PRAGMA busy_timeout = 5000');
  const as = {};
  for (const [k, role] of [['admin', 'admin'], ['svc', 'service'], ['gm', 'manager'], ['acc', 'accounts'], ['prod', 'production']]) {
    const id = Number(db.prepare("INSERT INTO users (username, name, role, pass_hash, active, must_change) VALUES (?, ?, ?, 'no-login', 1, 0)").run(`t_${k}`, `T ${k}`, role).lastInsertRowid), token = crypto.randomBytes(24).toString('hex');
    db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, id, new Date(Date.now() + 864e5).toISOString());
    as[k] = async (method, url, body, raw) => { const r = await fetch(`http://localhost:${PORT}/api${url}`, { method, headers: { cookie: `wiespl_sid=${token}`, 'Content-Type': raw ? 'application/octet-stream' : 'application/json' }, body: raw || (body && JSON.stringify(body)) }); const j = await r.json().catch(() => ({})); return { s: r.status, j, e: j?.error || '' }; };
  }
  const { admin, svc, gm, acc, prod } = as, add = async (t, b) => { const r = await admin('POST', `/${t}`, b); if (r.s >= 300) throw new Error(`${t}: ${r.e}`); return r.j; };
  const row = (sql, ...a) => db.prepare(sql).get(...a), told = (k, t) => row('SELECT COUNT(*) n FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.username = ? AND n.title LIKE ?', `t_${k}`, `%${t}%`).n;
  const cust = await add('customers', { name: 'Alpha Hospital', place: 'Pune', state: 'Maharashtra' });
  const belt = await add('items', { name: 'Motor belt', code: 'S-1', uom: 'Nos', rate: 1000, gst_rate: 18 }), free = await add('items', { name: 'New sensor', code: 'S-2', uom: 'Nos', rate: 0 });
  const t = (await svc('POST', '/service_tickets', { hospital: 'Alpha Hospital', city: 'Pune', complaint: 'AHU not working', equipment: 'AHU' })).j;

  // ------------------------------------------------ prices
  let r = await svc('GET', `/service/price/${belt.id}`);
  ok('client price = store value + 30%, without the store value', r.j.rate === 1300 && !('cost' in r.j), r);
  ok('the approver sees the store value', (await gm('GET', `/service/price/${belt.id}`)).j.cost === 1000);
  ok('an item without a price', (await svc('GET', `/service/price/${free.id}`)).j.rate === null);
  ok('production may not', (await prod('POST', `/service_tickets/${t.id}/bill`, { lines: [] })).s === 403 && (await prod('GET', `/service/price/${belt.id}`)).s === 403);

  // ------------------------------------------------ the invoice
  r = await svc('POST', `/service_tickets/${t.id}/bill`, { lines: [{ item_id: free.id, qty: 1 }] });
  ok('no price in the store: the price is asked', r.s === 400 && /no price in the store/.test(r.e), r);
  ok('nothing on it', (await svc('POST', `/service_tickets/${t.id}/bill`, { lines: [], charges: [] })).s === 400);
  r = await svc('POST', `/service_tickets/${t.id}/bill`, { lines: [{ item_id: belt.id, qty: 2, rate: 1 }, { item_id: free.id, qty: 1, rate: 500 }, { description: 'Local cable', qty: 3, uom: 'Mtr', rate: 50 }], charges: [{ what: 'Visit', amount: 1000 }], submit: false });
  const inv = r.j.id, I = () => row('SELECT * FROM invoices WHERE id = ?', inv);
  ok('a service person cannot change the store price', JSON.parse(I().lines)[0].rate === 1300, I().lines);
  ok('total with GST', I().subtotal === 4250 && I().total === 5015 && /^PI\//.test(I().invoice_no), I());
  ok('the store value is not on the invoice', !/cost|1000,/.test(I().lines.replace(/"rate":1000/g, '')), I().lines);
  ok('the complaint: customer found, charges, invoice', (x => x.customer_id === cust.id && x.charges === 5015 && x.invoice_id === inv)(row('SELECT * FROM service_tickets WHERE id = ?', t.id)), row('SELECT * FROM service_tickets WHERE id = ?', t.id));
  let b = (await svc('GET', `/service_tickets/${t.id}/bills`)).j.bills[0];
  ok('service sees prices, not costs', b.lines[0].rate === 1300 && b.lines[0].cost === undefined && b.cost === undefined && b.may.edit && b.may.submit && !b.may.send, b);

  // ------------------------------------------------ approval before anything goes out
  ok('cannot be sent before the approval', (await svc('POST', `/invoices/${inv}/sent`, { how: 'WhatsApp', to: '9800000000' })).s === 409 && (await admin('POST', `/invoices/${inv}/send-mail`, { to: 'a@b.co' })).s === 409);
  ok('cannot be issued by hand', (await acc('POST', `/invoices/${inv}/issue`)).s === 409);
  r = await svc('POST', `/invoices/${inv}/service-submit`);
  ok('sent for approval, the GM is told', r.s === 200 && I().service_approval === 'Pending Approval' && told('gm', 'Service Invoice') === 1, r);
  ok('while waiting it cannot be changed or deleted on the invoice', (await acc('PUT', `/invoices/${inv}`, { notes: 'x' })).s === 409 && (await admin('DELETE', `/invoices/${inv}`)).s === 409);
  let ap = row("SELECT * FROM approvals WHERE doc_type = 'Service Invoice' AND status = 'Pending'");
  ok('service cannot approve', (await svc('POST', `/approvals/${ap.id}/decide`, { decision: 'Approved' })).s === 403);
  r = await gm('GET', `/service_tickets/${t.id}/bills`);
  ok('the approver sees cost and company %', r.j.bills[0].cost === 2000 && r.j.bills[0].margin_pct === 30 && r.j.bills[0].may.decide === ap.id, r.j.bills[0]);
  r = await gm('POST', `/approvals/${ap.id}/decide`, { decision: 'Rejected', comments: 'Visit is free' });
  ok('sent back with the reason', r.s === 200 && I().service_approval === 'Rejected' && I().status === 'Draft' && told('svc', 'rejected') === 1, r);
  r = await svc('POST', `/service_tickets/${t.id}/bill`, { invoice_id: inv, lines: [{ item_id: belt.id, qty: 2 }], charges: [], submit: true });
  ok('changed and sent again: the same number', r.j.id === inv && I().total === 3068 && I().service_approval === 'Pending Approval', I());
  r = await gm('POST', `/service_tickets/${t.id}/bill`, { invoice_id: inv, lines: [{ item_id: belt.id, qty: 2, rate: 1200 }], charges: [], margin_pct: 20, submit: true });
  ok('the approver changes the price; it stays the request of the service person', r.s === 200 && I().total === 2832 && row("SELECT requested_by FROM approvals WHERE doc_type = 'Service Invoice' AND status = 'Pending'").requested_by === 'T svc', [r, I()]);
  ap = row("SELECT * FROM approvals WHERE doc_type = 'Service Invoice' AND status = 'Pending'");
  ok('one request waits, with the new amount', ap.amount === 2832 && row("SELECT COUNT(*) n FROM approvals WHERE doc_type = 'Service Invoice' AND status = 'Pending'").n === 1, ap);
  r = await gm('POST', `/approvals/${ap.id}/decide`, { decision: 'Approved' });
  ok('approved = issued', r.s === 200 && I().status === 'Issued' && I().service_approval === 'Approved' && /T gm/.test(I().issued_by) && I().due_date > I().date && told('svc', 'approved') === 1, [r, I()]);
  ok('after that it cannot be changed', (await svc('POST', `/service_tickets/${t.id}/bill`, { invoice_id: inv, lines: [{ item_id: belt.id, qty: 1 }] })).s === 409);
  r = await svc('POST', `/invoices/${inv}/sent`, { how: 'WhatsApp', to: '9800000000' });
  ok('now it is sent; the number is kept on the client', r.s === 200 && /WhatsApp to 9800000000 by T svc/.test(I().sent_to_client) && row('SELECT phone FROM customers WHERE id = ?', cust.id).phone === '9800000000', r);
  ok('email without a mail server says so', /mail server/.test((await svc('POST', `/invoices/${inv}/send-mail`, { to: 'a@b.co' })).e));
  ok('production cannot send', (await prod('POST', `/invoices/${inv}/sent`, { to: '1' })).s === 403);
  const t2 = (await svc('POST', '/service_tickets', { hospital: 'Alpha Hospital', city: 'Pune', complaint: 'Door' })).j, own = (await gm('POST', `/service_tickets/${t2.id}/bill`, { lines: [{ item_id: belt.id, qty: 1 }], submit: true })).j;
  ok('who made it cannot approve it', (await gm('POST', `/approvals/${row("SELECT id FROM approvals WHERE doc_type = 'Service Invoice' AND status = 'Pending'").id}/decide`, { decision: 'Approved' })).s === 403, own);
  const acInv = await add('invoices', { type: 'Proforma Invoice', customer_id: cust.id, lines: [{ description: 'x', qty: 1, rate: 100, gst: 18 }] });
  ok('a proforma of Accounts works as before', (await acc('POST', `/invoices/${acInv.id}/issue`)).s === 200);

  // ------------------------------------------------ the AMC register
  const H = ['Client ID', 'Hospital Name', 'Customer Name', 'City', 'State', 'System Details', 'Warranty Duration in Month(s)', 'Warranty Start Date', 'End of Warranty Date', 'No. of services covered In-warranty', 'S1', 'S2', 'S3', 'Start of AMC', 'End of AMC', 'AMC Amount as per Original Agreement', 'AMC Amount'];
  const D = s => new Date(s + 'T00:00:00Z'), Y = Number(new Date().toISOString().slice(0, 4)), wb = new ExcelJS.Workbook();
  wb.addWorksheet('26-27').addRows([['AMC Service Record'], H,
    [1, 'Alpha Hospital', 'Dr. A', 'Pune', 'Maharashtra', 'MOD', 12, null, null, 3, D(`${Y - 1}-07-01`), D(`${Y}-11-01`), D(`${Y}-03-01`), D(`${Y - 1}-01-01`), D(`${Y + 1}-12-31`), 59000, 59000],
    [2, 'Beta Hospital', '', 'Nashik', 'Maharashtra', 'MOD', 12, null, null, 3, null, null, null, D('2022-12-01'), D('2023-11-30'), 100, 100], [2, 'Beta Hospital', '', 'Nashik', 'Maharashtra', 'MOD', null, null, null, null, null, null, null, D('2023-12-01'), '31/11/2024', 200, 200],
    [3, 'Gamma Hospital', '', 'Barshi', 'Maharashtra', 'MOD', D('2023-01-31'), D('2024-01-31'), 12, null, null, null, null, null, null, null, null], [4, 'Delta Hospital', '', 'Lucknow', 'Uttar Pradesh', 'MOD', 12, null, null, null, 3, D('2025-09-25'), D('2026-01-25'), D('2023-06-01'), D('2023-05-31'), 1, 1]]);
  const file = Buffer.from(await wb.xlsx.writeBuffer());
  r = await svc('POST', '/import/preview/amc', null, file);
  ok('AMC preview', r.s === 200 && r.j.counts.new === 4 && r.j.amc.active === 1 && r.j.amc.value === 59000 && r.j.amc.linked === 1, r.j.error || r.j);
  ok('corrections are told', [/does not exist/, /one column to the left/, /one column to the right/, /ends before it starts/, /earlier AMC year/].every(re => r.j.notes.some(n => re.test(n))), r.j.notes);
  r = await svc('POST', '/import/commit', { token: r.j.token, mode: 'update' });
  const A = h => row('SELECT * FROM amc_contracts WHERE hospital = ?', h);
  ok('the newest year is the record, the older in the notes', A('Beta Hospital').amc_start === '2023-12-01' && A('Beta Hospital').amc_end === '2024-11-30' && /01\/12\/2022 to 30\/11\/2023, ₹ 100/.test(A('Beta Hospital').notes), A('Beta Hospital'));
  ok('shifted columns read right', A('Gamma Hospital').warranty_start === '2023-01-31' && A('Gamma Hospital').warranty_end === '2024-01-31' && A('Gamma Hospital').warranty_months === 12 && A('Gamma Hospital').coverage === 'Warranty' && A('Delta Hospital').services_covered === 3 && JSON.parse(A('Delta Hospital').service_plan).length === 2 && A('Delta Hospital').amc_end === '2024-05-31', [A('Gamma Hospital'), A('Delta Hospital')]);
  ok('complaints get the AMC that covered them', r.j.covered === 2 && row('SELECT cover FROM service_tickets WHERE id = ?', t.id).cover === 'In AMC', [r.j, row('SELECT cover, amc_id FROM service_tickets WHERE id = ?', t.id)]);
  ok('a new complaint finds it by itself', (await svc('POST', '/service_tickets', { customer_id: cust.id, hospital: 'Alpha Hospital', complaint: 'New' })).j.cover === 'In AMC');
  r = await svc('POST', '/import/preview/amc', null, file); r = await svc('POST', '/import/commit', { token: r.j.token, mode: 'update' });
  ok('the same file again changes nothing', r.j.created === 0 && r.j.updated === 0, r.j);
  ok('no server error in the log', !/Error/.test(errors), errors.slice(0, 600));
  db.close();
} catch (e) { bad++; console.error(e, errors.slice(0, 1500)); } finally { srv.kill(); }
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
