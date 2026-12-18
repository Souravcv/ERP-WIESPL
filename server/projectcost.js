// Project costing (Dec 2026): budget per project, actual cost and profit worked out from the documents already entered.
// The formulas, with the reasons and the questions for the CA: docs/superpowers/specs/2026-12-02-project-costing-design.md
//
// Every cost has ONE source, so a purchase is never counted twice:
// - material through the store: the store issue (the vendor bill is stock, not cost)
// - direct to site, service, labour: the vendor bill, when Accounts gave it a "Count in project as" head
// - no PO: the expense voucher (Approved or Paid); porter: the delivery challan
// POs are shown as ordered, never as cost. Everything is without GST, except GST we cannot claim: that is a cost.
// Money is added in whole paise; each document line is rounded to a paisa once.
import { db, audit, getSettings, setSettings, tx } from './db.js';
import { HttpError, getRow, insertRow, updateRow } from './crud.js';
import { hasFunction, canView, COST_HEADS, COST_GROUPS, BLOCKED_HEAD, EXPENSE_HEAD, SITE_EXPENSE_CATEGORIES, EXPENSE_CATEGORIES } from '../public/js/schema.js';
import * as adv from './advances.js';
import { LIVE_TAX, unlinked } from './business.js';
import { saveAttachment } from './roles.js';
import * as pay from './payments.js';
import * as wf from './workflows.js';

const p = v => Math.round((Number(v) || 0) * 100 + 1e-6 * Math.sign(Number(v) || 0)); // rupees → paise
const r = v => v / 100;
const rs = v => '₹ ' + (Number(v) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const today = () => new Date().toLocaleString('sv-SE').slice(0, 10);
const arr = v => { try { const x = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(x) ? x : []; } catch { return []; } };

export function migrateProjectCost() {
  db.exec(`CREATE TABLE IF NOT EXISTS project_budgets (
    id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id), head TEXT NOT NULL,
    amount_paise INTEGER NOT NULL CHECK (amount_paise >= 0), entered_by TEXT NOT NULL,
    updated_at TEXT DEFAULT (datetime('now','localtime')), UNIQUE (project_id, head));
    CREATE TABLE IF NOT EXISTS project_budget_state (project_id INTEGER PRIMARY KEY REFERENCES projects(id), rev INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Draft', changed_by TEXT, approved_by TEXT, approved_at TEXT, reason TEXT);
    CREATE TABLE IF NOT EXISTS project_alerts (project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, kind TEXT NOT NULL, step INTEGER NOT NULL,
      at TEXT DEFAULT (datetime('now','localtime')), PRIMARY KEY (project_id, kind, step))`);
}

// ---------------------------------------------------------------- switch and rights
export const isOn = () => String(getSettings().project_cost_on || '') === '1';
export const mayOpen = user => !!user && hasFunction(user.role, 'see_business') && (isOn() || user.role === 'admin');
function need(user) {
  if (!hasFunction(user?.role, 'see_business')) throw new HttpError(403, 'Project costing is only for roles with "MD view: business results"');
  if (!mayOpen(user)) throw new HttpError(403, 'Project costing is not switched on yet');
}
export function setSwitch(on, user) {
  if (user.role !== 'admin') throw new HttpError(403, 'Only the admin switches project costing on or off');
  setSettings({ project_cost_on: on ? '1' : '' });
  audit(user.name, 'settings', null, 'update', `Project costing switched ${on ? 'on' : 'off'}`);
  return { on: isOn() };
}

// ---------------------------------------------------------------- one project
// Store lines of the project. A finished good made FOR this project is free up to the quantity made, because its raw
// material was already charged when it left the store for the project; more of it, taken from stock, counts at its rate.
function materialLines(pid) {
  const made = new Map(db.prepare("SELECT item_id, SUM(qty) q FROM stock_moves WHERE type = 'PRODUCED' AND project_id = ? GROUP BY item_id").all(pid).map(x => [x.item_id, x.q]));
  const free = new Map();
  const rows = db.prepare(`SELECT m.id, m.type, m.date, m.doc_no, m.item_id, m.qty, COALESCE(NULLIF(m.rate, 0), i.rate, 0) rate, i.name
    FROM stock_moves m JOIN items i ON i.id = m.item_id WHERE m.project_id = ? AND m.type IN ('OUTWARD', 'TRANSFER', 'RETURN') ORDER BY m.date, m.id`).all(pid);
  const docs = new Map();
  let noRate = 0;
  for (const m of rows) {
    let qty = Number(m.qty) || 0;
    const back = m.type === 'RETURN', pool = back ? free : made;
    const f = Math.min(qty, pool.get(m.item_id) || 0);
    if (f > 0) { pool.set(m.item_id, pool.get(m.item_id) - f); const o = back ? made : free; o.set(m.item_id, (o.get(m.item_id) || 0) + f); qty -= f; }
    if (qty <= 0) continue;
    if (!Number(m.rate)) { noRate++; continue; }
    const key = `${m.type}|${m.doc_no || m.id}`;
    const d = docs.get(key) || { kind: back ? 'Store return' : 'Store issue', no: m.doc_no || `#${m.id}`, date: m.date, what: m.name, n: 0, paise: 0, href: `#/view/stock_moves/${m.id}` };
    d.n++; d.paise += (back ? -1 : 1) * p(qty * m.rate);
    docs.set(key, d);
  }
  return { docs: [...docs.values()].map(d => ({ ...d, what: d.n > 1 ? `${d.what} + ${d.n - 1} more` : d.what })), noRate };
}

// The part of a PO that is for this project (the project on the line, or split over sites, else on the PO), without GST.
function ordered(pid) {
  let sum = 0;
  for (const po of db.prepare("SELECT project_id, lines FROM purchase_orders WHERE status NOT IN ('Draft', 'Pending Approval', 'Cancelled', 'Rejected', 'Archived (old)') AND (project_id = ? OR lines LIKE '%project_id%')").all(pid)) {
    for (const l of arr(po.lines)) {
      const q = l.split?.length ? l.split.filter(x => Number(x.project_id) === pid).reduce((s, x) => s + (Number(x.qty) || 0), 0)
        : Number(l.project_id || po.project_id) === pid ? Number(l.qty) || 0 : 0;
      sum += p(q * (Number(l.rate) || 0) * (1 - (Number(l.discount) || 0) / 100));
    }
  }
  return sum;
}
// material of this PO that came into the store (its cost is the store issue)
const inStore = poId => !!db.prepare("SELECT 1 FROM stock_moves WHERE po_id = ? AND type = 'INWARD' LIMIT 1").get(Number(poId) || 0);

export function projectCost(id, { guesses = null } = {}) {
  const pid = Number(id);
  const pr = db.prepare(`SELECT p.id, p.code, p.project_no, p.name, p.status, p.stage, p.site, p.site_address, p.start_date, p.target_date, p.completion_date, p.customer_id, p.sales_order_id, p.contract_value, c.name customer,
    s.order_value so_value, s.est_material, s.est_labour, s.est_travel, s.est_transport, s.est_other, s.hidden_costs
    FROM projects p LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN sales_orders s ON s.id = p.sales_order_id AND s.status <> 'Cancelled' WHERE p.id = ?`).get(pid);
  if (!pr) throw new HttpError(404, 'Project not found');
  const so = pr.sales_order_id || 0, missing = [];
  const miss = (text, href) => missing.push({ text, href });
  const state = getSettings().state || 'Maharashtra';

  // ---- sales: issued tax invoices less approved credit notes, without GST
  const started = !!db.prepare('SELECT 1 FROM stock_moves WHERE project_id = ? LIMIT 1').get(pid);
  const IV = '(iv.project_id = ? OR (iv.sales_order_id = ? AND ? > 0))';
  const invoices = db.prepare(`SELECT iv.id, iv.invoice_no, iv.date, iv.subtotal, iv.tax, iv.place_of_supply, (SELECT name FROM customers c WHERE c.id = iv.customer_id) customer FROM invoices iv WHERE ${IV} AND ${LIVE_TAX} ORDER BY iv.date, iv.id`).all(pid, so, so);
  const credits = db.prepare(`SELECT cn.id, cn.invoice_id, cn.cn_no, cn.date, cn.taxable, cn.tax, iv.place_of_supply FROM credit_notes cn JOIN invoices iv ON iv.id = cn.invoice_id WHERE cn.status = 'Approved' AND ${IV} ORDER BY cn.date, cn.id`).all(pid, so, so);
  const basic = invoices.reduce((s, x) => s + p(x.subtotal), 0), cnote = credits.reduce((s, x) => s + p(x.taxable), 0), net = basic - cnote;
  const gst = { igst: 0, cgst: 0, sgst: 0, itc: 0, blocked: 0, in_igst: 0, in_cgst: 0, in_sgst: 0 };
  for (const [x, sign] of [...invoices.map(x => [x, 1]), ...credits.map(x => [x, -1])]) {
    const t = p(x.tax) * sign;
    if ((x.place_of_supply || state) === state) { const half = Math.round(t / 2); gst.cgst += half; gst.sgst += t - half; } else gst.igst += t;
  }

  // ---- costs, each line with the document it comes from
  const heads = new Map([...COST_HEADS, BLOCKED_HEAD].map(k => [k, []]));
  const cost = (head, d) => (heads.get(head) || heads.get('Other')).push(d);
  // GST of a bill: claimable is kept apart, the rest is a cost line of its own
  const tax = (paise, claimable, igst, doc) => {
    if (igst) gst.in_igst += paise; else { const half = Math.round(paise / 2); gst.in_cgst += half; gst.in_sgst += paise - half; }
    if (claimable) gst.itc += paise; else { gst.blocked += paise; if (paise) cost(BLOCKED_HEAD, { ...doc, paise }); }
  };
  const ourCode = String(getSettings().gstin || '').slice(0, 2);
  const purchases = [], expenses = [];

  const mat = materialLines(pid);
  for (const d of mat.docs) cost('Material', d);
  if (mat.noRate) miss(`${mat.noRate} store line(s) have no rate, so they count as ₹ 0`, '#/list/items');

  const bills = db.prepare(`SELECT b.id, b.bill_no, b.bill_date, b.amount, b.taxable, b.itc, b.cost_head, b.po_id, v.name vendor, v.gstin vgst, v.state vstate, (SELECT po.lines FROM purchase_orders po WHERE po.id = b.po_id) po_lines,
      (SELECT COALESCE(SUM(d.amount), 0) FROM debit_notes d WHERE d.bill_id = b.id) debit
    FROM vendor_bills b LEFT JOIN vendors v ON v.id = b.vendor_id WHERE b.project_id = ? ORDER BY b.bill_date, b.id`).all(pid);
  for (const b of bills) {
    const href = `#/view/vendor_bills/${b.id}`, doc = { no: b.bill_no, date: b.bill_date, what: b.vendor || '', href };
    if (b.taxable == null) miss(`Vendor bill ${b.bill_no}: the value without GST is not entered, so it is not in the cost`, href);
    if (b.taxable == null) continue;
    const amount = p(b.amount), base = p(b.taxable), dr = amount ? p(b.debit) : 0, drBase = dr ? Math.round(dr * base / amount) : 0;
    const claim = b.itc !== 'Not claimable';
    const igst = ourCode && /^\d\d/.test(b.vgst || '') ? b.vgst.slice(0, 2) !== ourCode : !!b.vstate && b.vstate !== state;
    const billGst = amount - base - (dr - drBase);
    tax(billGst, claim, igst, { kind: 'Vendor bill', ...doc });
    const half = igst ? 0 : Math.round(billGst / 2);
    purchases.push({ no: b.bill_no, date: b.bill_date, vendor: b.vendor || '', what: arr(b.po_lines).map(l => l.description).filter(Boolean).slice(0, 3).join(', '), basic: r(base), igst: igst ? r(billGst) : 0, cgst: r(half), sgst: igst ? 0 : r(billGst - half),
      gst: r(billGst), itc: claim ? r(billGst) : 0, blocked: claim ? 0 : r(billGst), returned: r(drBase), net: r(base - drBase), how: b.cost_head || 'Through the store', href });
    const direct = !!b.cost_head, came = inStore(b.po_id), stored = direct && came;
    if (!direct && !came) miss(`Vendor bill ${b.bill_no}: nothing of its PO came into the store and it has no "Count in project as", so it is not in the cost`, href);
    if (stored) miss(`Vendor bill ${b.bill_no} is marked "${b.cost_head}", but its material came through the store and is counted when issued: the bill is left out`, href);
    if (direct && !stored) {
      cost(b.cost_head, { kind: 'Vendor bill', ...doc, paise: base });
      if (dr) cost(b.cost_head, { kind: 'Debit note', ...doc, paise: -drBase });
    }
  }

  const exps = db.prepare(`SELECT x.id, x.voucher_no, x.date, x.category, x.payee, x.amount, x.gst_amount, x.itc, x.status, x.requested_by, x.approved_by,
    (SELECT COUNT(*) FROM attachments a WHERE a.entity = 'expenses' AND a.record_id = x.id) files FROM expenses x WHERE x.project_id = ? AND x.status IN ('Approved', 'Paid', 'Pending Approval') ORDER BY x.date, x.id`).all(pid);
  const live = exps.filter(x => x.status !== 'Pending Approval'), waiting = exps.filter(x => x.status === 'Pending Approval');
  for (const x of live) {
    const g = p(x.gst_amount), href = `#/view/expenses/${x.id}`, doc = { kind: 'Expense', no: x.voucher_no, date: x.date, what: `${x.category} – ${x.payee || ''}`, href };
    if (g) tax(g, x.itc === 'Claimable', false, doc); // bills at site carry CGST + SGST
    if (g && !x.itc) miss(`Expense ${x.voucher_no}: Accounts has not said if its GST can be claimed`, href);
    cost(EXPENSE_HEAD[x.category] || 'Other', { ...doc, paise: p(x.amount) - g });
    expenses.push({ no: x.voucher_no, date: x.date, type: x.category, vendor: x.payee || '', basic: r(p(x.amount) - g), gst: r(g), itc: x.itc === 'Claimable' ? r(g) : 0, total: r(p(x.amount)), status: x.status, by: x.requested_by || '', approved: x.approved_by || '', bill: x.files > 0, href });
  }
  if (waiting.length) miss(`${waiting.length} expense(s) of ${rs(r(waiting.reduce((s, x) => s + p(x.amount), 0)))} waiting for approval, not in the cost`.replace(/^1 expense\(s\)/, '1 expense'), '#/list/approvals');
  const noBill = live.filter(x => !x.files).length;
  if (noBill) miss(`${noBill} approved expense(s) without a bill photo`, '#/list/expenses');

  for (const c of db.prepare("SELECT id, challan_no, date, porter_amount FROM challans WHERE project_id = ? AND status IN ('Dispatched', 'Delivered') AND COALESCE(porter_amount, 0) > 0 ORDER BY date, id").all(pid))
    cost('Transport', { kind: 'Porter', no: c.challan_no, date: c.date, what: 'Delivery challan', href: `#/view/challans/${c.id}`, paise: p(c.porter_amount) });

  // ---- budget and result
  const budget = new Map(db.prepare('SELECT head, amount_paise FROM project_budgets WHERE project_id = ?').all(pid).map(x => [x.head, x.amount_paise]));
  const rows = [...heads].map(([head, list]) => {
    const actual = list.reduce((s, d) => s + d.paise, 0), b = budget.get(head) ?? 0;
    return { head, budget: r(b), actual: r(actual), saving: r(b - actual), sources: list.map(({ paise, n, ...d }) => ({ ...d, amount: r(paise) })), a: actual, b };
  });
  const actual = rows.reduce((s, x) => s + x.a, 0), planned = rows.reduce((s, x) => s + x.b, 0);
  const groups = COST_GROUPS.map(([label, list]) => { const g = rows.filter(x => list.includes(x.head)), a = g.reduce((t, x) => t + x.a, 0), b = g.reduce((t, x) => t + x.b, 0); return { label, budget: r(b), actual: r(a), saving: r(b - a), heads: list }; });
  const order = p(pr.so_value) || p(pr.contract_value);
  const hasBudget = rows.some(x => x.b > 0), state_ = db.prepare('SELECT rev, status, changed_by, approved_by, approved_at, reason FROM project_budget_state WHERE project_id = ?').get(pid) || null;
  const estSales = budget.get('Sales') || order; // the estimate of the sales value, else the order
  // where the project ends if the heads already over budget stay there and the others use their whole budget
  const forecast = rows.reduce((t, x) => t + Math.max(x.a, x.b), 0);
  const pct = (v, of) => (of > 0 ? Math.round(v / of * 1e4) / 100 : null);
  const profit = invoices.length ? net - actual : null; // before the first invoice "profit" would only be a false loss
  if (!pr.customer_id) miss('The project has no client', `#/edit/projects/${pid}`);
  if (!order) miss('The order value is not entered', `#/edit/projects/${pid}`);
  if (!hasBudget) miss('The budget is not entered', null);
  else if (state_?.status !== 'Approved') miss('The budget is not approved yet', null);
  if (!invoices.length) miss('No tax invoice is issued in the CRM for this project', '#/list/invoices');
  if (!ordered(pid)) miss('No purchase order is linked to this project, so "Ordered" is empty', '#/list/purchase_orders');
  const names = (guesses || unlinked().names).filter(x => x.suggest?.id === pid);
  if (names.length) miss(`${rs(names.reduce((s, x) => s + x.value, 0))} of store issues look like this project but are not linked to it (${names.slice(0, 3).map(x => `"${x.name}"`).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''})`, '#/business');
  const out = gst.igst + gst.cgst + gst.sgst;
  const received = p(db.prepare("SELECT SUM(amount + COALESCE(tds_amount, 0)) v FROM payments WHERE status = 'Received' AND (project_id = ? OR (sales_order_id = ? AND ? > 0))").get(pid, so, so).v);

  return {
    project: { id: pid, no: pr.project_no || pr.code, name: pr.name, customer: pr.customer, status: pr.status, stage: pr.stage, site: pr.site_address || pr.site, start: pr.start_date, target: pr.target_date, completed: pr.completion_date,
      progress: pr.status === 'Completed' ? 'Completed' : pr.status === 'Active' ? (started || invoices.length || live.length ? 'In progress' : 'Pending') : pr.status },
    order_value: r(order), est_sales: r(estSales), planned_profit: estSales && hasBudget ? r(estSales - planned) : null, planned_margin: estSales && hasBudget ? pct(estSales - planned, estSales) : null,
    forecast: estSales && hasBudget ? { cost: r(forecast), profit: r(estSales - forecast), margin: pct(estSales - forecast, estSales) } : null,
    budget_state: hasBudget ? state_ || { rev: 0, status: 'Draft' } : null, groups, purchases, expenses,
    purchase_total: r(Math.round(purchases.reduce((t, x) => t + x.net * 100, 0))), expense_total: r(Math.round(expenses.reduce((t, x) => t + x.basic * 100, 0))),
    revenue: { basic: r(basic), credit_notes: r(cnote), net: r(net), received: r(received), invoiced_incl: r(invoices.reduce((s, x) => s + p(x.subtotal) + p(x.tax), 0) - credits.reduce((s, x) => s + p(x.taxable) + p(x.tax), 0)),
      rows: invoices.map(x => { const t = p(x.tax), intra = (x.place_of_supply || state) === state, h = intra ? Math.round(t / 2) : 0, cr = credits.filter(c => c.invoice_id === x.id).reduce((q, c) => q + p(c.taxable), 0);
        return { no: x.invoice_no, date: x.date, customer: x.customer || pr.customer || '', basic: r(p(x.subtotal)), cgst: r(h), sgst: intra ? r(t - h) : 0, igst: intra ? 0 : r(t), gst: r(t), total: r(p(x.subtotal) + t), credit: r(cr), net: r(p(x.subtotal) - cr), href: `#/view/invoices/${x.id}` }; }),
      sources: [...invoices.map(x => ({ kind: 'Invoice', no: x.invoice_no, date: x.date, amount: r(p(x.subtotal)), href: `#/view/invoices/${x.id}` })),
        ...credits.map(x => ({ kind: 'Credit note', no: x.cn_no, date: x.date, amount: -r(p(x.taxable)), href: `#/view/credit_notes/${x.id}` }))] },
    heads: rows.map(({ a, b, ...x }) => x), has_budget: hasBudget, budget: r(planned), actual: r(actual), saving: r(planned - actual),
    profit: profit == null ? null : r(profit), margin_pct: profit == null || net <= 0 ? null : Math.round(profit / net * 1e4) / 100,
    committed: r(ordered(pid)),
    gst: { igst: r(gst.igst), cgst: r(gst.cgst), sgst: r(gst.sgst), output: r(out), in_igst: r(gst.in_igst), in_cgst: r(gst.in_cgst), in_sgst: r(gst.in_sgst), input: r(gst.itc + gst.blocked), itc: r(gst.itc), blocked: r(gst.blocked), net: r(out - gst.itc), payable: r(Math.max(0, out - gst.itc)), credit: r(Math.max(0, gst.itc - out)) },
    missing, complete: !missing.length,
    from_order: pr.so_value != null ? orderEstimate(pr) : null,
  };
}

// The estimate of the order acceptance, as a first budget
function orderEstimate(s) {
  const hidden = arr(s.hidden_costs).reduce((t, x) => t + (Number(x.amount) || 0), 0);
  const e = { Material: s.est_material, Installation: s.est_labour, 'Travel & fuel': s.est_travel, Transport: s.est_transport, Other: (Number(s.est_other) || 0) + hidden };
  return Object.values(e).some(v => Number(v) > 0) ? Object.fromEntries(Object.entries(e).map(([k, v]) => [k, Number(v) || 0])) : null;
}

export function view(id, user) { need(user); return { ...projectCost(id), on: isOn(), admin: user.role === 'admin', may_approve: hasFunction(user.role, 'pay_final') }; }

export function saveBudget(id, body, user) {
  need(user);
  const pid = Number(id), heads = body?.heads || {};
  if (!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(pid)) throw new HttpError(404, 'Project not found');
  const rows = Object.entries(heads).map(([head, v]) => {
    if (head !== 'Sales' && !COST_HEADS.includes(head)) throw new HttpError(400, `Unknown budget head: ${head}`);
    const n = Number(v || 0);
    if (!Number.isFinite(n) || n < 0 || n > 1e11) throw new HttpError(400, `The budget for ${head} must be 0 or more`);
    return [head, p(n)];
  });
  const st = db.prepare('SELECT * FROM project_budget_state WHERE project_id = ?').get(pid), why = String(body?.reason || '').trim();
  if (st?.status === 'Approved' && !why) throw new HttpError(400, 'This budget is approved. Write the reason for changing it; it then needs approval again');
  tx(() => {
    db.prepare(`INSERT INTO project_budget_state (project_id, rev, status, changed_by, reason) VALUES (?, 0, 'Draft', ?, ?)
      ON CONFLICT(project_id) DO UPDATE SET rev = rev + (status = 'Approved'), status = 'Draft', changed_by = excluded.changed_by, reason = excluded.reason, approved_by = NULL, approved_at = NULL`).run(pid, user.name, why || null);
    if (why) audit(user.name, 'projects', pid, 'budget revised', why);
    for (const [head, paise] of rows) {
      const old = db.prepare('SELECT amount_paise v FROM project_budgets WHERE project_id = ? AND head = ?').get(pid, head)?.v;
      if (old === paise) continue;
      db.prepare(`INSERT INTO project_budgets (project_id, head, amount_paise, entered_by) VALUES (?, ?, ?, ?)
        ON CONFLICT(project_id, head) DO UPDATE SET amount_paise = excluded.amount_paise, entered_by = excluded.entered_by, updated_at = datetime('now','localtime')`).run(pid, head, paise, user.name);
      audit(user.name, 'projects', pid, 'budget', `${head}: ${old == null ? 'not set' : rs(r(old))} → ${rs(r(paise))}`);
    }
  });
  return { ok: true };
}

export function approveBudget(id, user) {
  need(user);
  if (!hasFunction(user.role, 'pay_final')) throw new HttpError(403, 'The budget is approved by the GM, the MD or the Finance Head');
  const pid = Number(id), st = db.prepare('SELECT * FROM project_budget_state WHERE project_id = ?').get(pid);
  if (!st) throw new HttpError(400, 'Enter the budget first');
  if (st.status === 'Approved') throw new HttpError(409, `Already approved by ${st.approved_by}`);
  db.prepare("UPDATE project_budget_state SET status = 'Approved', approved_by = ?, approved_at = datetime('now','localtime') WHERE project_id = ?").run(user.name, pid);
  audit(user.name, 'projects', pid, 'budget approved', `Rev ${st.rev}`);
  return { ok: true };
}

// Accounts says how much GST is on an expense bill and if it can be claimed; the amount approved never changes here.
export function setExpenseGst(id, body, user) {
  if (!hasFunction(user.role, 'pay_approve') && !hasFunction(user.role, 'pay_final')) throw new HttpError(403, 'Only Accounts sets the GST of an expense');
  const x = getRow('expenses', id);
  const g = body?.gst_amount === '' || body?.gst_amount == null ? null : Number(body.gst_amount), itc = g ? String(body.itc || '') : '';
  if (g != null && (!Number.isFinite(g) || g < 0 || g >= Number(x.amount))) throw new HttpError(400, `The GST must be less than the bill amount (${rs(x.amount)})`);
  if (g && !['Claimable', 'Not claimable'].includes(itc)) throw new HttpError(400, 'Say if this GST can be claimed');
  db.prepare("UPDATE expenses SET gst_amount = ?, itc = ?, updated_at = datetime('now','localtime') WHERE id = ?").run(g, itc || null, x.id);
  audit(user.name, 'expenses', x.id, 'GST on expense', `${x.gst_amount ? `${rs(x.gst_amount)} ${x.itc || ''}` : 'none'} → ${g ? `${rs(g)} ${itc}` : 'none'}`);
  return getRow('expenses', x.id);
}

// A direct cost head on a vendor bill: refused when its material came through the store (called from hooks.js)
export function checkBillHead(row, existing) {
  const head = row.cost_head ?? existing?.cost_head, poId = row.po_id ?? existing?.po_id;
  if (head && inStore(poId)) throw new HttpError(409, 'Material of this PO was received in the store: it is counted in the project when it is issued. Leave "Count in project as" empty');
}

// ---------------------------------------------------------------- my expenses: own vouchers, from the phone
// Everyone (owner, 18 Dec 2026) sends their own expense vouchers here with the bill as proof, for a project or the office,
// paid from their own money (Accounts pays it back) or from the advance Accounts gave them. They see only theirs.
const ALL_CATEGORIES = [...new Set([...SITE_EXPENSE_CATEGORIES, ...EXPENSE_CATEGORIES])];
export function siteExpenses(user) {
  return {
    categories: SITE_EXPENSE_CATEGORIES, office_categories: EXPENSE_CATEGORIES.filter(c => !['Salary / Wages', 'Rent', 'Electricity / Utilities', 'Statutory / Govt fees'].includes(c)), // what staff spend
    projects: db.prepare("SELECT id, COALESCE(NULLIF(project_no, ''), code) no, name FROM projects WHERE status IN ('Active', 'On Hold') ORDER BY name").all(),
    mine: db.prepare(`SELECT x.id, x.voucher_no, x.date, x.category, x.payee, x.amount, x.description, x.status, x.approval_stage, x.mode, p.name project,
      (SELECT a.id FROM attachments a WHERE a.entity = 'expenses' AND a.record_id = x.id ORDER BY a.id LIMIT 1) photo
      FROM expenses x LEFT JOIN projects p ON p.id = x.project_id WHERE x.requested_by = ? ORDER BY x.id DESC LIMIT 40`).all(user.name),
    advance: adv.mySheet(user),
  };
}
export function addSiteExpense(b, user) {
  const pid = Number(b?.project_id) || null, amount = Number(b?.amount), date = String(b?.date || today());
  if (pid && !db.prepare("SELECT 1 FROM projects WHERE id = ? AND status IN ('Active', 'On Hold')").get(pid)) throw new HttpError(400, 'Choose the project');
  if (!ALL_CATEGORIES.includes(b.category)) throw new HttpError(400, 'Choose what it was');
  if (!(amount > 0) || amount > 1e7) throw new HttpError(400, 'Enter the amount paid');
  if (!String(b.payee || '').trim()) throw new HttpError(400, 'Who was paid?');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today()) throw new HttpError(400, 'The date cannot be in the future');
  const gst = b.gst_amount === '' || b.gst_amount == null ? null : Number(b.gst_amount);
  if (gst != null && (!Number.isFinite(gst) || gst < 0 || gst >= amount)) throw new HttpError(400, 'The GST must be less than the amount paid');
  // the proof: a photo of the bill / receipt, or its PDF
  const img = String(b.photo || '').match(/^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/);
  if (!img) throw new HttpError(400, b.photo ? 'The proof must be a photo or a PDF of the bill' : 'Add the proof: a photo or PDF of the bill / receipt');
  const fromAdvance = b.paid_from === 'advance';
  if (fromAdvance && amount > adv.mySheet(user).balance + 0.5) throw new HttpError(400, `Your advance left is ${adv.mySheet(user).balance.toLocaleString('en-IN')} ₹: send the rest as paid from your own money`);
  // a second tap on Send, or the same bill again
  const same = db.prepare("SELECT voucher_no FROM expenses WHERE requested_by = ? AND COALESCE(project_id, 0) = ? AND date = ? AND category = ? AND amount = ? AND lower(trim(payee)) = lower(?) AND status NOT IN ('Rejected', 'Reversed')")
    .get(user.name, pid || 0, date, b.category, amount, String(b.payee).trim());
  if (same && !b.again) throw new HttpError(409, `You already sent this expense (${same.voucher_no})`);
  return tx(() => {
    const x = insertRow('expenses', { date, project_id: pid, category: b.category, payee: String(b.payee).trim().slice(0, 120), amount: r(p(amount)), gst_amount: gst ? r(p(gst)) : null,
      description: String(b.description || '').trim().slice(0, 500) || b.category, mode: fromAdvance ? adv.FROM_ADVANCE : 'Cash', requested_by: user.name }, user, { system: true });
    const ext = img[1] === 'application/pdf' ? 'pdf' : img[1].split('/')[1].replace('jpeg', 'jpg');
    saveAttachment('expenses', x.id, { filename: `bill-${x.id}.${ext}`, mime: img[1], note: 'Bill / proof' }, Buffer.from(img[2], 'base64'), user);
    pay.prepareSubmit('expenses', x.id, user);
    wf.submitForApproval('Expense', x.id, user);
    return { ok: true, id: x.id, voucher_no: x.voucher_no };
  });
}
export function siteExpensePhoto(id, user) {
  const a = db.prepare("SELECT a.id FROM attachments a JOIN expenses x ON x.id = a.record_id WHERE a.id = ? AND a.entity = 'expenses' AND x.requested_by = ?").get(Number(id), user.name);
  if (!a) throw new HttpError(404, 'File not found');
  return a.id;
}
