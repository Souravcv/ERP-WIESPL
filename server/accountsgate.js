// Accounts rules (owner, 2 Dec 2026):
//  1. No dispatch to a site before its advance has come (the GM / Finance Head may release it with a reason).
//  2. Material bought for one site goes to another only with a reason, and the people concerned are told.
//  3. A tax invoice is issued only when everything it depends on is done (the GM may allow it with a reason).
// And the Accounts desk: the screen where Accounts sees what waits for them.
import { db, audit } from './db.js';
import { HttpError, getRow } from './crud.js';
import { hasFunction, canView, canWrite } from '../public/js/schema.js';
import { notify } from './notify.js';
import { isStockProject } from './costreports.js';
import { placeOf } from './deptstore.js';
import { stockOf } from './stock.js';

const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const r3 = n => Math.round((Number(n) || 0) * 1000) / 1000;
const rs = n => `₹ ${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const arr = v => { try { const x = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(x) ? x : []; } catch { return []; } };
const stamp = () => new Date().toLocaleString('sv-SE').slice(0, 16);

export function migrateAccountsGate() {
  db.exec(`CREATE TABLE IF NOT EXISTS material_diversions (id INTEGER PRIMARY KEY, at TEXT DEFAULT (datetime('now','localtime')), by_user TEXT NOT NULL, item_id INTEGER NOT NULL REFERENCES items(id),
    qty REAL NOT NULL, from_project INTEGER NOT NULL REFERENCES projects(id), to_project INTEGER REFERENCES projects(id), to_text TEXT, doc_no TEXT, reason TEXT NOT NULL)`);
  // A dispatch held for the advance goes to Accounts as a request; they allow it (paid already, cheque, trusted …) or hold it (owner, 18 Dec 2026).
  db.exec(`CREATE TABLE IF NOT EXISTS dispatch_requests (id INTEGER PRIMARY KEY, at TEXT DEFAULT (datetime('now','localtime')), project_id INTEGER NOT NULL REFERENCES projects(id),
    doc TEXT NOT NULL, by_user TEXT, why TEXT, status TEXT NOT NULL DEFAULT 'Waiting', decided_by TEXT, decided_at TEXT, note TEXT)`);
  // what is being sent, so Accounts sees the material (owner, 18 Dec 2026)
  if (!db.prepare('PRAGMA table_info(dispatch_requests)').all().some(c => c.name === 'material')) db.exec('ALTER TABLE dispatch_requests ADD COLUMN material TEXT');
  // a request still waiting is in the pending approvals too (requests made before this had none)
  for (const r of db.prepare("SELECT r.*, p.name project FROM dispatch_requests r JOIN projects p ON p.id = r.project_id WHERE r.status = 'Waiting' AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.doc_type = 'Dispatch' AND a.doc_id = r.id)").all()) dispatchApproval(r);
}
// the approval row of a dispatch request: it shows in Approvals → pending, and is closed when Accounts decides
const materialText = (m, n = 4) => { const l = arr(m); return l.length ? l.slice(0, n).map(x => `${x.d} ${x.q ?? ''} ${x.u || ''}`.trim()).join(', ') + (l.length > n ? ` and ${l.length - n} more` : '') : ''; };
function dispatchApproval(r) {
  const a = advanceOf(r.project_id), what = materialText(r.material);
  db.prepare("INSERT INTO approvals (doc_type, doc_id, doc_ref, stage, title, amount, requested_by, requested_at, status) VALUES ('Dispatch', ?, ?, 'Accounts', ?, ?, ?, ?, 'Pending')")
    .run(r.id, r.doc, `${String(r.project).trim()}: ${what || r.doc} · ${r.why || 'advance not come'}`.slice(0, 400), a?.short ?? null, r.by_user || 'Store', String(r.at || stamp()).slice(0, 16));
}
// the lines of a challan or slip, as short text: description, qty, unit
const itemOf = db => { const q = db.prepare('SELECT name, uom FROM items WHERE id = ?'); return id => (id ? q.get(Number(id)) : null); };
export function materialOf(lines) {
  const it = itemOf(db);
  return arr(lines).filter(l => Number(l.qty) > 0 || l.description || l.item_id).map(l => { const i = it(l.item_id); return { d: String(l.description || i?.name || 'item').split('\n')[0].slice(0, 80), q: l.qty != null && l.qty !== '' ? Number(l.qty) : null, u: l.uom || i?.uom || '' }; }).slice(0, 60);
}

// ---------------------------------------------------------------- 1. the advance before dispatch
// Projects made before this rule are running without an advance on file: they are held only once Accounts enters one.
const RULE_FROM = '2026-12-03';
const ADVANCE = ['With PO / advance', 'Before dispatch'];
export function advanceOf(projectId) {
  const p = db.prepare(`SELECT p.id, p.name, p.created_at, p.advance_due, p.dispatch_release, p.sales_order_id, p.customer_id, s.order_value, s.gst_rate, s.milestones
    FROM projects p LEFT JOIN sales_orders s ON s.id = p.sales_order_id AND s.status <> 'Cancelled' WHERE p.id = ?`).get(Number(projectId) || 0);
  if (!p) return null;
  const so = p.sales_order_id || 0;
  const pct = arr(p.milestones).filter(m => ADVANCE.includes(m.trigger)).reduce((t, m) => t + (Number(m.percent) || 0), 0);
  const fromOrder = p.order_value > 0 && pct > 0 ? r2(p.order_value * (1 + (Number(p.gst_rate) || 0) / 100) * pct / 100) : null;
  const due = p.advance_due != null ? r2(p.advance_due) : fromOrder;
  const received = r2(db.prepare("SELECT SUM(amount + COALESCE(tds_amount, 0)) v FROM payments WHERE status = 'Received' AND (project_id = ? OR (sales_order_id = ? AND ? > 0) OR invoice_id IN (SELECT id FROM invoices WHERE project_id = ?))").get(p.id, so, so, p.id).v);
  const old = String(p.created_at || '') < RULE_FROM;
  const state = p.dispatch_release ? 'Released' : due == null ? (old ? 'Not set' : 'Held') : received >= due - 1 ? 'Cleared' : 'Held';
  return { id: p.id, name: p.name.trim(), due, from: p.advance_due != null ? 'Accounts' : fromOrder != null ? 'Sales order' : null, received, short: due == null ? null : r2(Math.max(0, due - received)), state, release: p.dispatch_release || null, sales_order_id: p.sales_order_id || null, customer_id: p.customer_id || null };
}
export function checkDispatch(projectId, what, user, material = []) {
  const a = advanceOf(projectId);
  if (!a || isStockProject(a.name) || a.state !== 'Held') return;
  const doc = String(what || 'material').slice(0, 120), by = user?.name || null;
  // Accounts allowed this one already: it goes now (the request is used up with it). Matched by project and kind, not by
  // the challan number: a new challan refused here is not saved, so it gets another number when it is entered again.
  const kind = doc.startsWith('challan') ? 'challan%' : 'an issue slip%';
  const ok = db.prepare("SELECT id FROM dispatch_requests WHERE project_id = ? AND doc LIKE ? AND status = 'Allowed' AND (by_user IS ? OR ? = 'challan%') ORDER BY id LIMIT 1").get(a.id, kind, by, kind);
  if (ok) { db.prepare("UPDATE dispatch_requests SET status = 'Sent' WHERE id = ?").run(ok.id); return; }
  const why = a.due == null ? `the advance for ${a.name} is not entered yet` : `${rs(a.short)} of the advance for ${a.name} has not come (due ${rs(a.due)}, received ${rs(a.received)})`;
  const open = db.prepare("SELECT id FROM dispatch_requests WHERE project_id = ? AND doc LIKE ? AND status = 'Waiting'").get(a.id, kind);
  // tried again while waiting: Accounts sees what is being sent now
  if (open && material.length) setTimeout(() => {
    try {
      const m = JSON.stringify(material), r = db.prepare('SELECT r.*, p.name project FROM dispatch_requests r JOIN projects p ON p.id = r.project_id WHERE r.id = ?').get(open.id);
      db.prepare('UPDATE dispatch_requests SET material = ?, doc = ? WHERE id = ?').run(m, doc, open.id);
      db.prepare("DELETE FROM approvals WHERE doc_type = 'Dispatch' AND doc_id = ? AND status = 'Pending'").run(open.id);
      dispatchApproval({ ...r, doc, material: m });
    } catch (e) { console.error('dispatch request', e.message); }
  }, 0);
  // saved and told after this step is undone (the refusal rolls the save back)
  if (!open) setTimeout(() => {
    try {
      const m = material.length ? JSON.stringify(material) : null;
      const r = db.prepare('INSERT INTO dispatch_requests (project_id, doc, by_user, why, material) VALUES (?, ?, ?, ?, ?)').run(a.id, doc, by, why, m);
      dispatchApproval({ id: Number(r.lastInsertRowid), project_id: a.id, project: a.name, doc, by_user: by, why, material: m, at: stamp() });
      const what = materialText(m);
      notify({ fn: 'pay_approve', kind: 'dispatch_hold', title: `Dispatch waiting for Accounts: ${a.name}`, body: `${by || 'The store'} wants to send ${doc}${what ? ` (${what})` : ''}: ${why}. Allow it (advance paid, cheque …) or hold it.`, link: '#/accounts/dispatch' }, user);
    } catch (e) { console.error('dispatch request', e.message); }
  }, 0);
  throw new HttpError(409, `${open ? 'Still waiting for Accounts' : 'Sent to Accounts'}: ${why}. You are told when Accounts allows it; then dispatch it again.`);
}
export function dispatchRequests() {
  return db.prepare(`SELECT r.*, p.name project FROM dispatch_requests r JOIN projects p ON p.id = r.project_id
    WHERE r.status = 'Waiting' OR r.at >= date('now', '-7 days') ORDER BY r.status <> 'Waiting', r.id DESC LIMIT 60`).all().map(r => ({ ...r, project: r.project.trim(), material: arr(r.material), advance: advanceOf(r.project_id) }));
}
// Accounts: allow (with what they know: paid already, cheque in hand …) or hold (with the reason); the requester is told.
export function decideDispatch(id, body, user, fromApprovals = false) {
  if (!hasFunction(user.role, 'pay_approve') && !hasFunction(user.role, 'pay_final')) throw new HttpError(403, 'Accounts decides on a held dispatch');
  const r = db.prepare('SELECT r.*, p.name project FROM dispatch_requests r JOIN projects p ON p.id = r.project_id WHERE r.id = ?').get(Number(id));
  if (!r) throw new HttpError(404, 'Request not found');
  if (r.status !== 'Waiting') throw new HttpError(409, `Already ${r.status.toLowerCase()} by ${r.decided_by || 'Accounts'}`);
  const allow = !!body?.allow, note = String(body?.note || '').trim();
  if (!note) throw new HttpError(400, allow ? 'Write why it may go (e.g. advance paid by NEFT on …, cheque received)' : 'Write why it is held');
  db.prepare("UPDATE dispatch_requests SET status = ?, decided_by = ?, decided_at = ?, note = ? WHERE id = ?").run(allow ? 'Allowed' : 'Held', user.name, stamp(), note.slice(0, 400), r.id);
  audit(user.name, 'projects', r.project_id, allow ? 'dispatch allowed by Accounts' : 'dispatch held by Accounts', `${r.doc}: ${note}`);
  if (fromApprovals) return { ok: true }; // the approval itself is closed and the requester told by Approvals
  db.prepare("UPDATE approvals SET status = ?, decided_by = ?, decided_at = ?, comments = ? WHERE doc_type = 'Dispatch' AND doc_id = ? AND status = 'Pending'").run(allow ? 'Approved' : 'Rejected', user.name, stamp(), note.slice(0, 400), r.id);
  notify({ userNames: [r.by_user].filter(Boolean), fn: r.by_user ? undefined : 'stock_post', kind: 'dispatch_hold', title: `${allow ? '✅ Dispatch allowed' : '⛔ Dispatch held'}: ${r.project.trim()}`,
    body: `${r.doc} · ${note} · by ${user.name}${allow ? '. Press Dispatch again.' : ''}`, link: '#/list/challans' }, user);
  return { ok: true };
}
// decided in Approvals (registered in index.js): Approved = allow, Rejected = hold; the comments are the reason
export function decideDispatchApproval(ap, decision, comments, user) {
  decideDispatch(ap.doc_id, { allow: decision === 'Approved', note: comments }, user, true);
}
// called from hooks.js when a challan is about to be Dispatched
export function checkChallan(row, existing) {
  if (row.status !== 'Dispatched' || existing?.status === 'Dispatched') return;
  const v = k => row[k] ?? existing?.[k];
  if (v('challan_type') === 'Returnable' || v('vendor_id')) return; // job work and tools that come back
  checkDispatch(v('project_id'), `challan ${v('challan_no') || ''}`.trim(), { name: v('dispatched_by')?.replace(/ \(.*$/, '') }, materialOf(v('lines')));
}
// an issue slip straight to a site; to one of our departments it is production, not dispatch
export function checkSlip(body, user) {
  if (body.type !== 'OUTWARD' || body.make_challan || body.boq_id || body.bom_id) return;
  const site = (body.lines || []).filter(l => { const to = placeOf(l.department || body.issued_to); return !to || to === 'Site / Installation' || !inHouse(to); });
  const pidOf = l => Number(l.project_id || body.project_id) || 0;
  for (const pid of new Set(site.map(pidOf).filter(Boolean))) checkDispatch(pid, 'an issue slip', user, materialOf(site.filter(l => pidOf(l) === pid)));
}
const inHouse = place => /^(production|electrical|electronics|hvac|store|quality|r&d|rnd|design|service|maintenance|bgm|project|office|management|factory)/i.test(place);

const mayDesk = user => canView('invoices', user.role) || hasFunction(user.role, 'pay_approve') || hasFunction(user.role, 'pay_final');
export function setAdvance(id, body, user) {
  if (!hasFunction(user.role, 'pay_approve') && !hasFunction(user.role, 'pay_final')) throw new HttpError(403, 'Accounts enters the advance');
  const a = advanceOf(id), v = Number(body?.advance_due);
  if (!a) throw new HttpError(404, 'Project not found');
  if (body?.advance_due === '' || body?.advance_due == null || !Number.isFinite(v) || v < 0 || v > 1e11) throw new HttpError(400, 'Enter the advance due before dispatch, with GST (0 = none agreed)');
  const boss = hasFunction(user.role, 'pay_final'), reason = String(body?.reason || '').trim();
  if ((v === 0 || (a.due != null && v < a.due)) && !boss) throw new HttpError(403, 'No advance, or a lower one, is set by the GM or the Finance Head');
  if ((v === 0 || (a.due != null && v < a.due)) && !reason) throw new HttpError(400, 'Write the reason for no advance or a lower one');
  db.prepare("UPDATE projects SET advance_due = ?, updated_at = datetime('now','localtime') WHERE id = ?").run(r2(v), a.id);
  audit(user.name, 'projects', a.id, 'advance before dispatch', `${a.due == null ? 'not set' : rs(a.due)} → ${rs(v)}${reason ? ` (${reason})` : ''}`);
  return advanceOf(id);
}
export function release(id, body, user) {
  if (!hasFunction(user.role, 'pay_final')) throw new HttpError(403, 'Only the GM or the Finance Head releases a dispatch without the advance');
  const a = advanceOf(id), reason = String(body?.reason || '').trim();
  if (!a) throw new HttpError(404, 'Project not found');
  if (body?.hold) {
    db.prepare('UPDATE projects SET dispatch_release = NULL WHERE id = ?').run(a.id);
    audit(user.name, 'projects', a.id, 'dispatch held again', reason);
  } else {
    if (!reason) throw new HttpError(400, 'Write the reason');
    db.prepare('UPDATE projects SET dispatch_release = ? WHERE id = ?').run(`${user.name} (${stamp()}): ${reason}`.slice(0, 400), a.id);
    audit(user.name, 'projects', a.id, 'dispatch released without the advance', `${reason}; due ${a.due == null ? 'not set' : rs(a.due)}, received ${rs(a.received)}`);
    notify({ fn: 'stock_post', kind: 'dispatch_hold', title: `Dispatch released: ${a.name}`, body: `${reason} · by ${user.name}`, link: '#/list/challans' }, user);
  }
  return advanceOf(id);
}

// ---------------------------------------------------------------- 2. material bought for one site, used for another
// What the store still holds of an item that came in for each project (received for it − sent for it, never more than the stock).
function heldFor(itemId, exceptProject) {
  const rows = db.prepare(`SELECT m.project_id, p.name, SUM(CASE WHEN m.type IN ('INWARD', 'JOB_IN', 'PRODUCED', 'RETURN') THEN m.qty WHEN m.type IN ('OUTWARD', 'TRANSFER', 'SCRAP', 'JOB_OUT') THEN -m.qty ELSE 0 END) q,
      SUM(CASE WHEN m.type = 'INWARD' THEN m.qty ELSE 0 END) bought
    FROM stock_moves m JOIN projects p ON p.id = m.project_id WHERE m.item_id = ? AND p.status IN ('Active', 'On Hold') GROUP BY m.project_id`).all(Number(itemId));
  return rows.filter(x => x.bought > 0 && x.q > 1e-9 && x.project_id !== Number(exceptProject) && !isStockProject(x.name)).map(x => ({ project_id: x.project_id, name: x.name.trim(), qty: r3(x.q) }));
}
export function siteConflicts(lines, projectId) {
  const want = new Map();
  for (const l of lines || []) if (l.item_id && Number(l.qty) > 0) want.set(Number(l.item_id), (want.get(Number(l.item_id)) || 0) + Number(l.qty));
  const out = [];
  for (const [itemId, qty] of want) {
    const others = heldFor(itemId, projectId);
    if (!others.length) continue;
    const stock = Math.max(0, stockOf(itemId));
    let left = Math.min(stock, others.reduce((s, o) => s + o.qty, 0)); // records can say more than is there
    let take = r3(Math.min(left, qty - (stock - left)));
    if (take <= 1e-9) continue;
    const it = db.prepare('SELECT code, name, uom FROM items WHERE id = ?').get(itemId), from = [];
    for (const o of others.sort((a, b) => b.qty - a.qty)) { const q = r3(Math.min(take, o.qty)); if (q > 0) { from.push({ ...o, qty: q }); take = r3(take - q); } if (take <= 1e-9) break; }
    out.push({ item_id: itemId, name: `${it?.code || ''} ${it?.name || ''}`.trim(), uom: it?.uom || '', stock: r3(stock), asked: qty, from });
  }
  return out;
}
export const conflictText = list => list.map(c => `${c.name}: ${c.from.map(f => `${f.qty} ${c.uom} bought for ${f.name}`).join(', ')} (asked ${c.asked}, in stock ${c.stock})`).join('\n');
export function recordDiversions(list, { reason, toProject, toText, doc }, user) {
  if (!list?.length) return;
  const to = toProject ? db.prepare('SELECT name, engineer FROM projects WHERE id = ?').get(Number(toProject)) : null;
  for (const c of list) for (const f of c.from) {
    db.prepare('INSERT INTO material_diversions (by_user, item_id, qty, from_project, to_project, to_text, doc_no, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(user.name, c.item_id, f.qty, f.project_id, Number(toProject) || null, toText || null, doc || null, reason);
    audit(user.name, 'projects', f.project_id, 'material used for another site', `${f.qty} ${c.uom} ${c.name} → ${to?.name || toText || 'other use'} (${doc || ''}): ${reason}`);
  }
  const froms = [...new Map(list.flatMap(c => c.from).map(f => [f.project_id, f])).values()];
  for (const f of froms) {
    const mine = list.filter(c => c.from.some(x => x.project_id === f.project_id)).map(c => `${c.from.find(x => x.project_id === f.project_id).qty} ${c.uom} ${c.name}`);
    const eng = db.prepare('SELECT engineer FROM projects WHERE id = ?').get(f.project_id)?.engineer;
    // Accounts, Purchase (to buy it again) and the GM by right; the engineers of both sites by name; one message each
    notify({ fn: 'po_commercial', userNames: [eng, to?.engineer, ...db.prepare("SELECT name FROM users WHERE active = 1 AND role IN ('manager', 'md', 'purchase', 'purchase_head', 'accounts')").all().map(u => u.name)].filter(Boolean), kind: 'material_moved',
      title: `⚠ Material of ${f.name} used for ${to?.name?.trim() || toText || 'another use'}`, body: `${mine.slice(0, 3).join(', ')}${mine.length > 3 ? ` +${mine.length - 3} more` : ''} · reason: ${reason} · by ${user.name}. Buy it again if the site still needs it.`, link: '#/accounts/material' }, user);
  }
}

// ---------------------------------------------------------------- 3. what a tax invoice depends on
const LATER = { 'On installation': ['Testing & Validation', 'Handover', 'Closed'], 'On commissioning / handover': ['Handover', 'Closed'] };
export function invoiceReady(id) {
  const inv = getRow('invoices', id), checks = [], add = (ok, text, href) => checks.push({ ok: !!ok, text, href: ok ? null : href || null });
  if (inv.type !== 'Tax Invoice') return { ok: true, checks };
  const cust = db.prepare('SELECT name, address, state, gstin FROM customers WHERE id = ?').get(inv.customer_id);
  add(cust?.address && cust?.state, 'The client has an address and a state', `#/edit/customers/${inv.customer_id}`);
  const lines = (inv.lines || []).filter(l => Number(l.qty) > 0);
  add(lines.length && lines.every(l => String(l.hsn || '').trim()), 'Every line has its HSN / SAC code', `#/edit/invoices/${inv.id}`);
  const service = inv.amc_id || inv.ticket_id;
  if (!service) {
    const pr = inv.project_id ? db.prepare('SELECT * FROM projects WHERE id = ?').get(inv.project_id) : null;
    const so = inv.sales_order_id ? getRow('sales_orders', inv.sales_order_id) : null;
    add(pr || so, 'It is for a project or a sales order', `#/edit/invoices/${inv.id}`);
    if (so) add(['Approved', 'In Execution', 'Completed'].includes(so.status), `Sales order ${so.so_no} is approved`, `#/view/sales_orders/${so.id}`);
    else if (pr) {
      add(Number(pr.contract_value) > 0, 'The order value is on the project', `#/edit/projects/${pr.id}`);
      add(String(inv.wo_number || pr.project_no || '').trim(), 'The work order number is known', `#/edit/invoices/${inv.id}`);
      if (Number(pr.contract_value) > 0) {
        const done = db.prepare("SELECT COALESCE(SUM(subtotal), 0) v FROM invoices WHERE project_id = ? AND type = 'Tax Invoice' AND status NOT IN ('Draft', 'Cancelled') AND id <> ?").get(pr.id, inv.id).v;
        add(done + Number(inv.subtotal) <= Number(pr.contract_value) + 1, `The bills stay within the order value (${rs(done + Number(inv.subtotal))} of ${rs(pr.contract_value)})`, `#/view/projects/${pr.id}`);
      }
    }
    if (pr || so) {
      const pid = pr?.id || db.prepare('SELECT id FROM projects WHERE sales_order_id = ? ORDER BY id LIMIT 1').get(so?.id || 0)?.id || 0;
      const stage = db.prepare('SELECT stage FROM projects WHERE id = ?').get(pid)?.stage, trig = so && inv.milestone_no ? (so.milestones || [])[inv.milestone_no - 1]?.trigger : '';
      const ch = db.prepare("SELECT SUM(status = 'Dispatched') road, SUM(status = 'Delivered') there FROM challans WHERE project_id = ? AND challan_type <> 'Returnable'").get(pid);
      if (LATER[trig]) add(LATER[trig].includes(stage), `The project has reached "${trig}" (its stage is ${stage || 'not set'})`, `#/edit/projects/${pid}`);
      else if (trig === 'On delivery') add(ch.there > 0 && !ch.road, ch.road ? `The site has confirmed every challan (${ch.road} not confirmed)` : 'The material is delivered', '#/list/challans');
      else if (!ADVANCE.includes(trig)) add((ch.there || 0) + (ch.road || 0) > 0, 'Material has gone to the site on a delivery challan', '#/list/challans');
    }
  }
  return { ok: checks.every(c => c.ok), checks };
}
export function checkInvoice(id, body, user) {
  const r = invoiceReady(id);
  if (r.ok) return null;
  const open = r.checks.filter(c => !c.ok).map(c => c.text), reason = String(body?.reason || '').trim();
  if (!reason || !hasFunction(user.role, 'pay_final')) throw new HttpError(409, `This invoice cannot be issued yet. Not done:\n${open.map(x => `• ${x}`).join('\n')}${hasFunction(user.role, 'pay_final') ? '\nAs GM you may allow it with a reason.' : '\nThe GM can allow it with a reason.'}`);
  return `${reason} – ${user.name}; not done: ${open.join('; ')}`.slice(0, 480);
}

// ---------------------------------------------------------------- the Accounts desk
export function desk(user) {
  if (!mayDesk(user)) throw new HttpError(403, 'The Accounts desk is for Accounts, the GM and Finance');
  const clearance = db.prepare("SELECT id, name FROM projects WHERE status IN ('Active', 'On Hold') ORDER BY id").all().filter(p => !isStockProject(p.name)).map(p => {
    const c = db.prepare("SELECT SUM(status = 'Draft') drafts, MAX(CASE WHEN status <> 'Draft' THEN date END) last FROM challans WHERE project_id = ? AND status <> 'Cancelled' AND challan_type <> 'Returnable'").get(p.id);
    return { ...advanceOf(p.id), drafts: c.drafts || 0, last: c.last };
  });
  const order = { Held: 0, 'Not set': 1, Released: 2, Cleared: 3 };
  clearance.sort((a, b) => order[a.state] - order[b.state] || b.drafts - a.drafts || String(b.last || '').localeCompare(String(a.last || '')));
  const invoices = db.prepare("SELECT i.id, i.date, i.total, i.milestone, c.name customer, p.name project FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN projects p ON p.id = i.project_id WHERE i.status = 'Draft' AND i.type = 'Tax Invoice' ORDER BY i.date DESC, i.id DESC LIMIT 50").all()
    .map(i => ({ ...i, ...invoiceReady(i.id) }));
  const bills = db.prepare(`SELECT b.id, b.bill_no, b.bill_date, b.amount, v.name vendor, b.project_id, b.taxable, b.cost_head, b.po_id, EXISTS (SELECT 1 FROM stock_moves m WHERE m.po_id = b.po_id AND m.type = 'INWARD') came
    FROM vendor_bills b LEFT JOIN vendors v ON v.id = b.vendor_id WHERE b.taxable IS NULL OR b.project_id IS NULL OR (b.cost_head IS NULL AND NOT EXISTS (SELECT 1 FROM stock_moves m WHERE m.po_id = b.po_id AND m.type = 'INWARD')) ORDER BY b.id DESC LIMIT 50`).all()
    .map(b => ({ ...b, todo: [b.taxable == null && 'value without GST', !b.project_id && 'project', !b.cost_head && !b.came && 'what it counts as in the project'].filter(Boolean).join(', ') }));
  const noBill = db.prepare(`SELECT po.id, po.po_no, v.name vendor, MAX(m.date) last, ROUND(SUM(m.qty * COALESCE(m.rate, 0))) value FROM stock_moves m JOIN purchase_orders po ON po.id = m.po_id LEFT JOIN vendors v ON v.id = po.vendor_id
    WHERE m.type = 'INWARD' AND NOT EXISTS (SELECT 1 FROM vendor_bills b WHERE b.po_id = po.id) GROUP BY po.id ORDER BY last DESC`).all();
  const expenses = db.prepare("SELECT (SELECT a.id FROM approvals a WHERE a.doc_type = 'Expense' AND a.doc_id = x.id AND a.status = 'Pending' ORDER BY a.id DESC LIMIT 1) approval_id, x.id, x.voucher_no, x.date, x.category, x.payee, x.amount, x.requested_by, p.name project FROM expenses x LEFT JOIN projects p ON p.id = x.project_id WHERE x.status = 'Pending Approval' ORDER BY x.id LIMIT 50").all();
  const moved = db.prepare(`SELECT d.id, d.at, d.by_user, d.qty, d.doc_no, d.reason, i.name item, i.uom, f.name from_name, COALESCE(t.name, d.to_text) to_name FROM material_diversions d JOIN items i ON i.id = d.item_id
    JOIN projects f ON f.id = d.from_project LEFT JOIN projects t ON t.id = d.to_project ORDER BY d.id DESC LIMIT 100`).all();
  const noLink = db.prepare("SELECT COUNT(*) n FROM purchase_orders WHERE project_id IS NULL AND status NOT IN ('Cancelled', 'Rejected', 'Archived (old)') AND COALESCE(lines, '') NOT LIKE '%\"project_id\":%'").get().n;
  // the GM (and Finance) see every expense voucher, not only those waiting (owner, 18 Dec 2026)
  const vouchers = hasFunction(user.role, 'pay_final') ? db.prepare("SELECT (SELECT a.id FROM approvals a WHERE a.doc_type = 'Expense' AND a.doc_id = x.id AND a.status = 'Pending' ORDER BY a.id DESC LIMIT 1) approval_id, x.id, x.voucher_no, x.date, x.category, x.payee, x.amount, x.mode, x.status, x.approved_by, x.requested_by, p.name project FROM expenses x LEFT JOIN projects p ON p.id = x.project_id WHERE x.status <> 'Draft' AND COALESCE(x.date, x.created_at) >= date('now', '-60 days') ORDER BY x.id DESC LIMIT 300").all() : null;
  return { clearance, requests: dispatchRequests(), vouchers, invoices, bills, no_bill: { n: noBill.length, value: noBill.reduce((s, x) => s + (x.value || 0), 0), rows: noBill.slice(0, 50) }, expenses, moved, pos_unlinked: noLink,
    may: { receipt: canWrite('payments', user.role), advance: hasFunction(user.role, 'pay_approve') || hasFunction(user.role, 'pay_final'), release: hasFunction(user.role, 'pay_final'), decide: hasFunction(user.role, 'pay_approve') || hasFunction(user.role, 'pay_final'), link: hasFunction(user.role, 'see_business') || hasFunction(user.role, 'po_commercial') } };
}
