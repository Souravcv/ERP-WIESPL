// The accounts rules (advance before dispatch, material of another site, invoice dependencies), alerts, reports and PO
// linking, through the running server on its own new, empty database. No real data is read or changed.
//   node tools/test-accounts-rules.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wiespl-rules-')), PORT = Number(process.env.TEST_PORT) || 3921;
const srv = spawn(process.execPath, ['--no-warnings', 'server/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), WIESPL_DATA_DIR: DIR }, stdio: ['ignore', 'ignore', 'pipe'] });
let errors = ''; srv.stderr.on('data', d => { errors += d; });
let bad = 0;
const ok = (n, c, x) => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : ` → ${JSON.stringify(x)?.slice(0, 300)}`}`); };
try {
  for (let i = 0; i < 100; i++) { try { await fetch(`http://localhost:${PORT}/api/me`); break; } catch { await new Promise(r => setTimeout(r, 200)); } }
  const db = new DatabaseSync(path.join(DIR, 'wiespl.db')); db.exec('PRAGMA busy_timeout = 5000');
  const as = {};
  for (const [k, role] of [['admin', 'admin'], ['acc', 'accounts'], ['store', 'store'], ['eng', 'engineer'], ['mgr', 'manager'], ['buy', 'purchase_head']]) {
    const id = Number(db.prepare("INSERT INTO users (username, name, role, pass_hash, active, must_change) VALUES (?, ?, ?, 'no-login', 1, 0)").run(`t_${k}`, `T ${k}`, role).lastInsertRowid), token = crypto.randomBytes(24).toString('hex');
    db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, id, new Date(Date.now() + 864e5).toISOString());
    as[k] = async (method, url, body) => { const r = await fetch(`http://localhost:${PORT}/api${url}`, { method, headers: { cookie: `sid=${token}; wiespl_sid=${token}; session=${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); const b = Buffer.from(await r.arrayBuffer()); let j; try { j = JSON.parse(b); } catch { j = { bytes: b.length }; } return { s: r.status, j, e: j?.error || '' }; };
  }
  const { admin, acc, store, eng, mgr } = as;
  const me = await admin('GET', '/me');
  if (me.s !== 200) throw new Error(`session cookie not accepted: ${JSON.stringify(me)}`);
  const add = async (t, b) => { const r = await admin('POST', `/${t}`, b); if (r.s >= 300) throw new Error(`${t}: ${r.e}`); return r.j; };
  const row = (sql, ...a) => db.prepare(sql).get(...a), told = (k, text) => row(`SELECT COUNT(*) n FROM notifications n JOIN users u ON u.id = n.user_id WHERE u.username = ? AND n.title LIKE ?`, `t_${k}`, `%${text}%`).n;
  const today = new Date().toLocaleString('sv-SE').slice(0, 10);

  const cust = await add('customers', { name: 'Rule Hospital' });
  const A = await add('projects', { name: 'Site A', customer_id: cust.id, status: 'Active', engineer: 'T eng' }), B = await add('projects', { name: 'Site B', customer_id: cust.id, status: 'Active' });
  db.prepare("UPDATE projects SET created_at = '2026-12-05 10:00:00' WHERE id = ?").run(A.id); // a project made after the rule
  db.prepare("UPDATE projects SET created_at = '2026-11-01 10:00:00' WHERE id = ?").run(B.id); // a running project
  const sheet = await add('items', { name: 'GI sheet', code: 'RM-1', uom: 'Nos', rate: 100 });
  const vendor = await add('vendors', { name: 'Steel vendor', gstin: '27AAAAA0000A1Z5' });

  console.log('\n1. Advance before dispatch');
  const challan = async (pid, extra = {}) => (await add('challans', { date: today, project_id: pid, ship_to: 'Site', challan_type: 'Non-Returnable', lines: [{ description: 'Panel', qty: 1, uom: 'Nos' }], ...extra })).id;
  const a1 = await challan(A.id), b1 = await challan(B.id);
  let r = await store('POST', `/challans/${a1}/dispatch`, {});
  ok('new project, no advance on file: held', r.s === 409 && /held/i.test(r.e), r);
  await new Promise(x => setTimeout(x, 200));
  ok('… Accounts is told', told('acc', 'Dispatch held') === 1, told('acc', 'Dispatch held'));
  ok('… and the challan stays a draft', row('SELECT status FROM challans WHERE id = ?', a1).status === 'Draft');
  r = await store('POST', `/challans/${b1}/dispatch`, {});
  ok('running project without an advance on file: not held', r.s === 200, r);
  r = await store('PUT', `/accounts-desk/${A.id}/advance`, { advance_due: 100000 }); ok('the store cannot set the advance', r.s === 403, r);
  r = await acc('PUT', `/accounts-desk/${A.id}/advance`, { advance_due: 100000 }); ok('Accounts sets it', r.s === 200 && r.j.state === 'Held', r);
  r = await acc('PUT', `/accounts-desk/${A.id}/advance`, { advance_due: 5000, reason: 'x' }); ok('Accounts cannot lower it', r.s === 403, r);
  r = await acc('POST', '/payments', { kind: 'Advance (against sales order)', project_id: A.id, amount: 60000, mode: 'NEFT / RTGS', reference: 'UTR1', date: today }); ok('a part comes: receipt against the project, no sales order', r.s < 300 && r.j.project_id === A.id && r.j.customer_id === cust.id, r);
  r = await store('POST', `/challans/${a1}/dispatch`, {}); ok('… still held, and says how much is missing', r.s === 409 && /40,000/.test(r.e), r);
  r = await acc('POST', `/accounts-desk/${A.id}/release`, { reason: 'x' }); ok('Accounts cannot release', r.s === 403, r);
  r = await mgr('POST', `/accounts-desk/${A.id}/release`, {}); ok('the GM needs a reason', r.s === 400, r);
  r = await mgr('POST', `/accounts-desk/${A.id}/release`, { reason: 'Cheque seen' }); ok('the GM releases', r.s === 200 && r.j.state === 'Released', r);
  r = await mgr('POST', `/accounts-desk/${A.id}/release`, { hold: true }); ok('… and holds again', r.j.state === 'Held', r);
  r = await acc('POST', '/payments', { kind: 'Advance (against sales order)', project_id: A.id, amount: 40000, mode: 'NEFT / RTGS', reference: 'UTR2', date: today });
  r = await store('POST', `/challans/${a1}/dispatch`, {}); ok('the rest comes: dispatched', r.s === 200 && r.j.status === 'Dispatched', r);
  r = await acc('PUT', `/accounts-desk/${B.id}/advance`, { advance_due: 50000 });
  const ret = await challan(B.id, { challan_type: 'Returnable' });
  r = await store('POST', `/challans/${ret}/dispatch`, {}); ok('a returnable challan (tools, job work) is not held', r.s === 200, r);
  const slip = async (project_id, issued_to, qty = 1, x = {}, type = 'OUTWARD') => { const d = await store('POST', '/stock/drafts', { type, date: today, project_id, ...(type === 'TRANSFER' ? { to_location: issued_to } : { issued_to }), lines: [{ item_id: sheet.id, qty, uom: 'Nos' }] }); if (d.s >= 300) return d; return store('POST', `/stock/drafts/${d.j.id}/post`, x); };
  r = await slip(B.id, 'Site B hospital'); ok('an issue slip to the site is held too', r.s === 409 && /held/i.test(r.e), r);
  r = await slip(B.id, 'Production'); ok('material to our Production is not', r.s === 200, r);

  console.log('\n2. Material bought for one site');
  await acc('POST', '/payments', { kind: 'Advance (against sales order)', project_id: B.id, amount: 50000, mode: 'NEFT / RTGS', reference: 'UTR3', date: today });
  const grn = await store('POST', '/stock/entry', { type: 'INWARD', date: today, project_id: A.id, vendor_id: vendor.id, reason: 'Urgent', lines: [{ item_id: sheet.id, qty: 11, rate: 100, uom: 'Nos' }] }); ok('10 sheets come in for site A (stock was −1)', grn.s === 200, grn);
  r = await slip(A.id, 'Site A', 2); ok('site A takes its own: no question', r.s === 200, r);
  r = await slip(B.id, 'Site B', 4); ok('site B takes 4: refused without a reason', r.s === 409 && /bought for Site A/.test(r.e), r);
  ok('… nothing is issued', row("SELECT COUNT(*) n FROM stock_moves WHERE type = 'OUTWARD' AND project_id = ? AND qty = 4", B.id).n === 0);
  r = await slip(B.id, 'Site B', 4, { site_reason: 'Urgent at B' }); ok('with a reason it goes', r.s === 200, r);
  const d = row('SELECT * FROM material_diversions'); ok('it is recorded: 4 from A to B with the reason', d && d.qty === 4 && d.from_project === A.id && d.to_project === B.id && d.reason === 'Urgent at B', d);
  ok('Accounts, Purchase, the GM and the engineer of site A are told once each', ['acc', 'buy', 'mgr', 'eng'].every(k => told(k, 'Material of Site A') === 1), ['acc', 'buy', 'mgr', 'eng'].map(k => told(k, 'Material of Site A')));
  r = await slip(null, 'Production', 1, {}, 'TRANSFER'); ok('moved to Production for no site: asked too', r.s === 409 && /bought for Site A/.test(r.e), r);
  const c2 = await challan(B.id, { lines: [{ item_id: sheet.id, description: 'GI sheet', qty: 1, uom: 'Nos' }] });
  r = await store('POST', `/challans/${c2}/dispatch`, { allowReserved: true, allowNegative: true }); ok('a challan cannot skip the reason', r.s === 409 && /bought for Site A/.test(r.e), r);
  r = await store('POST', `/challans/${c2}/dispatch`, { site_reason: 'Same truck' }); ok('… with a reason it is dispatched and recorded', r.s === 200 && row('SELECT COUNT(*) n FROM material_diversions').n === 2, r);

  console.log('\n3. Invoice dependencies');
  const inv = await add('invoices', { type: 'Tax Invoice', date: today, customer_id: cust.id, project_id: B.id, lines: [{ description: 'OT work', qty: 1, rate: 100000, gst: 18 }] });
  r = await acc('GET', `/invoices/${inv.id}/ready`); ok('the list of what is missing', !r.j.ok && r.j.checks.filter(x => !x.ok).length >= 3, r);
  r = await acc('POST', `/invoices/${inv.id}/issue`, { reason: 'please' }); ok('Accounts cannot issue it, also with a reason', r.s === 409 && /HSN/.test(r.e) && /order value/.test(r.e), r);
  await admin('PUT', `/customers/${cust.id}`, { address: 'Pune', state: 'Maharashtra' });
  await admin('PUT', `/projects/${B.id}`, { contract_value: 90000, project_no: 'WO-1' });
  await admin('PUT', `/invoices/${inv.id}`, { lines: [{ description: 'OT work', hsn: '9954', qty: 1, rate: 100000, gst: 18 }] });
  r = await acc('GET', `/invoices/${inv.id}/ready`); ok('only "more than the order value" is left', r.j.checks.filter(x => !x.ok).length === 1 && /within the order value/.test(r.j.checks.find(x => !x.ok).text), r.j.checks.filter(x => !x.ok));
  await admin('PUT', `/projects/${B.id}`, { contract_value: 500000 });
  r = await acc('POST', `/invoices/${inv.id}/issue`, {}); ok('all done: issued', r.s === 200 && !!r.j.invoice_no, r);
  r = await acc('GET', `/invoices/${inv.id}`); ok('the project advance of 50,000 is set off on it', r.j.advance_adjusted === 50000 && r.j.balance === 68000, [r.j.advance_adjusted, r.j.balance]);
  const i2 = await add('invoices', { type: 'Tax Invoice', date: today, customer_id: cust.id, lines: [{ description: 'Loose', hsn: '7308', qty: 1, rate: 500, gst: 18 }] });
  r = await mgr('POST', `/invoices/${i2.id}/issue`, { reason: 'Scrap sale' }); ok('the GM allows one with a reason, kept on the invoice', r.s === 200 && /Scrap sale/.test(r.j.issue_exception || ''), r);

  console.log('\n4. Costing: alerts, reports, PO links, switch');
  r = await mgr('GET', '/project-cost'); ok('off: the GM does not see it', r.s === 403, r);
  await admin('PUT', '/project-cost/switch', { on: true });
  await mgr('PUT', `/project-cost/${B.id}/budget`, { heads: { Sales: 500000, Material: 400 } });
  r = await mgr('GET', `/project-cost/${B.id}`); ok('over the budget: alert on the screen', r.j.alerts.some(x => /over the budget/.test(x)), r.j.alerts);
  r = await mgr('PUT', '/project-cost/alerts', { over_pct: 60, margin_pts: 5 }); r = await mgr('GET', `/project-cost/${B.id}`); ok('with a higher limit it is quiet', !r.j.alerts.some(x => /over the budget/.test(x)), r.j.alerts);
  r = await mgr('GET', '/project-cost'); ok('all projects with totals', r.s === 200 && r.j.rows.length === 2 && r.j.totals.sales === 100000, r.j.totals);
  r = await mgr('GET', '/project-cost/excel'); ok('Excel of all', r.s === 200 && r.j.bytes > 8000, r);
  r = await mgr('GET', `/project-cost/${B.id}/excel`); ok('Excel of one', r.s === 200 && r.j.bytes > 8000, r);
  for (const [k, u] of [['acc', '/project-cost'], ['eng', '/project-cost/excel'], ['eng', '/accounts-desk'], ['store', '/accounts-desk'], ['eng', '/po-links'], ['store', `/project-cost/${B.id}/excel`]]) { const x = await as[k]('GET', u); ok(`${k} cannot open ${u}`, x.s === 403, x); }
  r = await acc('GET', '/accounts-desk'); ok('Accounts opens the desk', r.s === 200 && r.j.clearance.length === 2 && r.j.moved.length === 2, r);
  const po = await add('purchase_orders', { vendor_id: vendor.id, date: today, project_note: 'WIESPL / 9 - Site B extra', lines: [{ description: 'x', qty: 1, rate: 10, gst: 18 }] });
  db.prepare("UPDATE purchase_orders SET status = 'Approved' WHERE id = ?").run(po.id);
  const before = row('SELECT status, total, lines FROM purchase_orders WHERE id = ?', po.id);
  r = await acc('POST', '/po-links', { name: 'WIESPL / 9 - Site B extra', project_id: B.id }); const after = row('SELECT status, total, lines, project_id FROM purchase_orders WHERE id = ?', po.id);
  ok('PO linked by its text; status, total and lines unchanged', r.j.pos === 1 && after.project_id === B.id && after.total === before.total && after.status === before.status && after.lines === before.lines, [r, after]);
  ok('no server error in the log', !/Error|error/.test(errors), errors.slice(0, 400));
  db.close();
} catch (e) { bad++; console.error('STOPPED', e.message, errors.slice(0, 600)); }
srv.kill(); await new Promise(r => setTimeout(r, 500));
try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* Windows still holds it: the temp folder cleans itself */ }
console.log(bad ? `\n${bad} FAILED` : '\nAll passed');
process.exit(bad ? 1 : 0);
