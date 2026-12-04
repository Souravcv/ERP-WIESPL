// Finished goods from Production to the store, BOQ lines that name only the item family (Production chooses the size),
// and what happened to each requisition; through the running server on its own new, empty database. No real data.
//   node tools/test-fg-sizes-reqs.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wiespl-fgreq-')), PORT = Number(process.env.TEST_PORT) || 3931;
let errors = '', bad = 0;
const srv = spawn(process.execPath, ['--no-warnings', 'server/index.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), WIESPL_DATA_DIR: DIR }, stdio: ['ignore', 'ignore', 'pipe'] });
srv.stderr.on('data', d => { errors += d; });
const ok = (n, c, x) => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : ` → ${JSON.stringify(x)?.slice(0, 400)}`}`); };
try {
  for (let i = 0; i < 100; i++) { try { await fetch(`http://localhost:${PORT}/api/me`); break; } catch { await new Promise(r => setTimeout(r, 200)); } }
  const db = new DatabaseSync(path.join(DIR, 'wiespl.db')); db.exec('PRAGMA busy_timeout = 5000');
  const as = {}, today = new Date().toLocaleString('sv-SE').slice(0, 10);
  for (const [k, role] of [['admin', 'admin'], ['head', 'purchase_head'], ['store', 'store'], ['prod', 'production_manager'], ['gm', 'manager'], ['tech', 'hvac_technician']]) {
    const id = Number(db.prepare("INSERT INTO users (username, name, role, pass_hash, active, must_change) VALUES (?, ?, ?, 'no-login', 1, 0)").run(`t_${k}`, `T ${k}`, role).lastInsertRowid), token = crypto.randomBytes(24).toString('hex');
    db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, id, new Date(Date.now() + 864e5).toISOString());
    as[k] = async (method, url, body) => { const r = await fetch(`http://localhost:${PORT}/api${url}`, { method, headers: { cookie: `wiespl_sid=${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); const j = await r.json().catch(() => null); return { s: r.status, j, e: j?.error }; };
  }
  const { admin, head, store, prod, gm, tech } = as;
  const make = async (who, url, body) => { const r = await who('POST', url, body); if (r.s >= 300) throw new Error(`${url}: ${r.e}`); return r.j; };
  const item = (name, category, more = {}) => make(admin, '/items', { name, category, uom: 'Nos', ...more });

  // ------------------------------------------------ finished goods to the store
  const door = await item('Swing door single', 'Finished Goods'), sheet = await item('GI sheet', 'Raw Material');
  await make(store, '/stock/entry', { type: 'OPENING', date: today, lines: [{ item_id: door.id, qty: 5, uom: 'Nos' }, { item_id: sheet.id, qty: 10, uom: 'Nos' }] });
  const slip = await make(store, '/stock/drafts', { type: 'TRANSFER', date: today, to_location: 'Production', reason: 'Work', requested_by: 'T prod', lines: [{ item_id: door.id, qty: 4, uom: 'Nos' }, { item_id: sheet.id, qty: 6, uom: 'Nos' }] });
  await make(store, `/stock/drafts/${slip.id}/post`, {});
  const move = (who, id, qty, to = 'Store') => who('POST', '/stock/dept-move', { from: 'Production', to, date: today, lines: [{ item_id: id, qty, uom: 'Nos' }] });
  const holds = async id => (await admin('GET', '/dept-stores/Production')).j.rows.find(r => r.item_id === id)?.balance || 0;
  let r = await move(prod, door.id, 3);
  ok('Production sends finished goods to the store', r.s === 200 && await holds(door.id) === 1, r);
  ok('the store gets a message', !!db.prepare("SELECT 1 FROM notifications WHERE title LIKE 'Production sent finished goods%'").get());
  ok('not more than it holds', (await move(prod, door.id, 2)).s === 409);
  ok('raw material goes back through the store', (await move(prod, sheet.id, 1)).s === 403 && await holds(sheet.id) === 6);
  ok('Production does not send to another department', (await move(prod, door.id, 1, 'Electrical')).s === 403);

  // ------------------------------------------------ a BOQ line with only the family
  const h4 = await item('Hinge 4 inch', 'Hardware', { family: 'Hinges' }), h5 = await item('Hinge 5 inch', 'Hardware', { family: 'Hinges' });
  await make(store, '/stock/entry', { type: 'OPENING', date: today, lines: [{ item_id: h4.id, qty: 20, uom: 'Nos' }] });
  const bom = await make(admin, '/boms', { client: 'Test Hospital', date: today });
  const line = await make(admin, '/bom_items', { bom_id: bom.id, component: 'Hinges', qty: 10, uom: 'Nos', item_family: 'hinges', department: 'Design' });
  ok('the family is written as in the store', line.item_family === 'Hinges', line);
  ok('a family the store does not have is refused', (await admin('POST', '/bom_items', { bom_id: bom.id, component: 'X', qty: 1, item_family: 'No such family' })).s === 400);
  const check = async () => (await admin('GET', `/boms/${bom.id}/stock-check`)).j;
  let c = await check();
  ok('nothing is requisitioned before the size is chosen', c.rows[0].no_size && !c.rows[0].to_requisition && c.summary.no_size_lines === 1, c);
  const sizes = (who, id, picks) => who('POST', `/boms/${bom.id}/sizes/${id}`, { picks });
  ok('Production sees the sizes of the family', (await prod('GET', `/boms/${bom.id}/sizes/${line.id}`)).j.items.length === 2);
  ok('not more than the BOQ has', (await sizes(prod, line.id, [{ item_id: h4.id, qty: 11 }])).s === 400);
  ok('not an item of another family', (await sizes(prod, line.id, [{ item_id: sheet.id, qty: 1 }])).s === 400);
  ok('others do not choose', (await sizes(tech, line.id, [{ item_id: h4.id, qty: 1 }])).s === 403);
  r = await sizes(prod, line.id, [{ item_id: h4.id, qty: 4 }, { item_id: h5.id, qty: 3 }]);
  const rows = () => db.prepare('SELECT id, qty, item_id, dimensions, size_by FROM bom_items WHERE bom_id = ? ORDER BY id').all(bom.id);
  ok('two sizes, the rest stays open', r.j?.open === 3 && rows().reduce((s, x) => s + x.qty, 0) === 10 && rows().filter(x => x.item_id).length === 2 && rows()[0].qty === 3, rows());
  r = await sizes(prod, line.id, [{ size: '6 x 3 inch SS', qty: 3 }]);
  ok('a size the store does not have', r.j?.open === 0 && rows()[0].dimensions === '6 x 3 inch SS' && rows()[0].size_by.startsWith('T prod'), rows());
  c = await check();
  ok('then the store check counts them', c.summary.no_size_lines === 0 && c.rows.some(x => x.item_id === h4.id && !x.shortage), c.summary);

  // ------------------------------------------------ what happened to a requisition
  const req = async () => { const q = await make(store, '/requisitions', { date: today, requested_by: 'T store', lines: [{ item_id: h5.id, description: 'Hinge 5 inch', qty: 8, uom: 'Nos' }] }); return q.id; };
  const st = async id => (await gm('GET', `/req-track/${id}`)).j;
  const a = await req();
  ok('not sent yet', (await st(a)).stage === 'Not sent yet', await st(a));
  await make(store, `/requisitions/${a}/submit`); let x = await st(a);
  ok('waiting; the GM may decide', x.stage === 'Waiting for approval' && x.may_decide && x.approval_id, x);
  ok('the store sees it but does not decide', (await store('GET', `/req-track/${a}`)).j.may_decide === false && (await store('POST', `/req-track/${a}/settle`, { action: 'close', note: 'x' })).s === 403);
  ok('the GM approves it', (await gm('POST', `/approvals/${x.approval_id}/decide`, { decision: 'Approved' })).s === 200 && (await st(a)).stage === 'Approved, no PO yet', await st(a));
  const vendor = await make(admin, '/vendors', { name: 'Hinge maker', state: 'Maharashtra' });
  const po = await make(head, '/purchase_orders', { vendor_id: vendor.id, date: today, lines: [{ item_id: h5.id, description: 'Hinge 5 inch', qty: 8, uom: 'Nos', rate: 100, gst: 18 }] });
  x = await st(a); ok('the same item on a PO: probably ordered', x.stage === 'Ordered' && !x.sure && x.pos[0]?.id === po.id, x);
  const b = await req(); await make(store, `/requisitions/${b}/submit`);
  ok('a PO quantity counts once', (await st(b)).ordered === 0, await st(b));
  r = await gm('POST', `/req-track/${a}/settle`, { action: 'ordered', po_ids: [po.id] });
  ok('linked to the PO by the GM', r.s === 200 && r.j.sure && r.j.status === 'Converted to PO', r);
  ok('closing needs a reason', (await gm('POST', `/req-track/${b}/settle`, { action: 'close' })).s === 400);
  r = await gm('POST', `/req-track/${b}/settle`, { action: 'close', note: 'Not needed now' });
  ok('closed, with who and why, and no approval waits', r.j?.stage === 'Closed' && /T gm.*Not needed now/.test(r.j.text) && !db.prepare("SELECT 1 FROM approvals WHERE doc_id = ? AND doc_type = 'Requisition' AND status = 'Pending'").get(b), r);
  ok('a technician does not see requisitions', (await tech('GET', '/req-track')).s === 403);

  r = await tech('GET', '/my-visits/letterhead');
  ok('a technician gets the letterhead for the print, nothing else of the settings', r.s === 200 && 'reg_address' in r.j && Object.keys(r.j).length === 8 && (await tech('GET', '/settings')).s === 403, r);
  ok('no server errors', !errors.trim(), errors);
  db.close();
} catch (e) { bad++; console.log('FAIL', e.stack, errors.slice(0, 800)); }
srv.kill();
await new Promise(r => setTimeout(r, 400));
try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* still open: the system clears its temp folder */ }
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
