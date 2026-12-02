// Business results for the MD: profit per project, the company's monthly P&L and cash, and what is still
// missing for the figures to be complete. Read-only, except linking store issues (by the "issued to" text) to a project.
//
// Rules (Dec 2026):
// - Sales = tax invoices issued (taxable value, without GST) less approved credit notes.
// - Material = value that left the main store: issues (OUTWARD) and transfers, less returns. GRN value is shown
//   as purchases but is not a cost (material still in the store is stock, not expense).
// - Payroll = expenses booked as "Salary / Wages" in a month; with none, the salary register (gross + employer PF/ESIC
//   of every active employee) as an estimate.
// - Project cost = material out of the store for that project + porter charges + paid site expenses.
import { db, audit } from './db.js';
import { HttpError, insertRow } from './crud.js';
import { stockSummary } from './stock.js';
import { isOn, projectCost } from './projectcost.js';

const r0 = n => Math.round(Number(n) || 0);
const today = () => new Date().toLocaleString('sv-SE').slice(0, 10);
const MONTHS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
export const LIVE_TAX = "type = 'Tax Invoice' AND status NOT IN ('Draft', 'Cancelled')";
export const CN_OK = "status = 'Approved'";
export const MOVE_COST = "CASE WHEN m.type IN ('OUTWARD', 'TRANSFER') THEN 1 WHEN m.type = 'RETURN' THEN -1 ELSE 0 END * m.qty * COALESCE(m.rate, i.rate, 0)";

// The financial year starting in April of `start` (2026 → Apr 2026 – Mar 2027).
export function fyRange(start) {
  const t = today();
  const y = Number(start) || (Number(t.slice(5, 7)) >= 4 ? Number(t.slice(0, 4)) : Number(t.slice(0, 4)) - 1);
  const months = MONTHS.map((m, i) => { const yy = i < 9 ? y : y + 1, mm = ((i + 3) % 12) + 1; return { key: `${yy}-${String(mm).padStart(2, '0')}`, label: `${m} ${String(yy).slice(2)}` }; });
  return { fy: y, label: `${y}-${String(y + 1).slice(2)}`, from: `${y}-04-01`, to: `${y + 1}-03-31`, months };
}

const byMonth = (sql, ...args) => Object.fromEntries(db.prepare(sql).all(...args).map(r => [r.mo, Number(r.v) || 0]));

// Salary register for one month: the latest revision effective by the month's end, for employees on the rolls then.
function payrollEstimate(monthKey) {
  const end = `${monthKey}-31`, start = `${monthKey}-01`;
  return db.prepare(`SELECT COALESCE(SUM(COALESCE(s.monthly_gross, 0) + COALESCE(s.employer_pf, 0)), 0) v FROM employees e
    JOIN salaries s ON s.id = (SELECT s2.id FROM salaries s2 WHERE s2.employee_id = e.id AND s2.effective_from <= ? AND COALESCE(s2.status, '') <> 'Planned' ORDER BY s2.effective_from DESC, s2.id DESC LIMIT 1)
    WHERE (e.joining_date IS NULL OR e.joining_date <= ?) AND (e.leaving_date IS NULL OR e.leaving_date = '' OR e.leaving_date >= ?)`).get(end, end, start).v || 0;
}

export function overview(q = {}) {
  const fy = fyRange(q.fy);
  const { from, to } = fy;
  const sales = byMonth(`SELECT substr(date, 1, 7) mo, SUM(COALESCE(subtotal, 0)) v FROM invoices WHERE ${LIVE_TAX} AND date BETWEEN ? AND ? GROUP BY 1`, from, to);
  const credits = byMonth(`SELECT substr(date, 1, 7) mo, SUM(COALESCE(taxable, 0)) v FROM credit_notes WHERE ${CN_OK} AND date BETWEEN ? AND ? GROUP BY 1`, from, to);
  const material = byMonth(`SELECT substr(m.date, 1, 7) mo, SUM(${MOVE_COST}) v FROM stock_moves m JOIN items i ON i.id = m.item_id WHERE m.date BETWEEN ? AND ? GROUP BY 1`, from, to);
  const purchases = byMonth(`SELECT substr(m.date, 1, 7) mo, SUM(m.qty * COALESCE(m.rate, i.rate, 0)) v FROM stock_moves m JOIN items i ON i.id = m.item_id WHERE m.type IN ('INWARD', 'JOB_IN') AND m.date BETWEEN ? AND ? GROUP BY 1`, from, to);
  const porter = byMonth("SELECT substr(date, 1, 7) mo, SUM(COALESCE(porter_amount, 0)) v FROM challans WHERE status IN ('Dispatched', 'Delivered') AND date BETWEEN ? AND ? GROUP BY 1", from, to);
  const salaryExp = byMonth("SELECT substr(date, 1, 7) mo, SUM(amount) v FROM expenses WHERE status = 'Paid' AND category = 'Salary / Wages' AND date BETWEEN ? AND ? GROUP BY 1", from, to);
  const otherExp = byMonth("SELECT substr(date, 1, 7) mo, SUM(amount) v FROM expenses WHERE status = 'Paid' AND category <> 'Salary / Wages' AND date BETWEEN ? AND ? GROUP BY 1", from, to);
  const cashIn = byMonth("SELECT substr(date, 1, 7) mo, SUM(amount) v FROM payments WHERE status = 'Received' AND date BETWEEN ? AND ? GROUP BY 1", from, to);
  const vendorPaid = byMonth("SELECT substr(date, 1, 7) mo, SUM(COALESCE(net_amount, amount)) v FROM vendor_payments WHERE status = 'Paid' AND date BETWEEN ? AND ? GROUP BY 1", from, to);
  const expPaid = byMonth("SELECT substr(date, 1, 7) mo, SUM(amount) v FROM expenses WHERE status = 'Paid' AND date BETWEEN ? AND ? GROUP BY 1", from, to);

  const now = today().slice(0, 7);
  const rows = fy.months.map(m => {
    const k = m.key, future = k > now;
    const payrollBooked = salaryExp[k] || 0;
    const payroll = future ? 0 : payrollBooked || payrollEstimate(k);
    const s = (sales[k] || 0) - (credits[k] || 0), mat = material[k] || 0, por = porter[k] || 0, exp = otherExp[k] || 0;
    const gross = s - mat - por;
    return { month: k, label: m.label, future, sales: r0(s), material: r0(mat), porter: r0(por), gross: r0(gross), payroll: r0(payroll), payroll_estimated: !future && !payrollBooked && payroll > 0,
      expenses: r0(exp), net: r0(gross - payroll - exp), purchases: r0(purchases[k] || 0),
      cash_in: r0(cashIn[k] || 0), cash_out: r0((vendorPaid[k] || 0) + (expPaid[k] || 0)) };
  });
  const tot = k => r0(rows.reduce((s, r) => s + r[k], 0));
  const totals = Object.fromEntries(['sales', 'material', 'porter', 'gross', 'payroll', 'expenses', 'net', 'purchases', 'cash_in', 'cash_out'].map(k => [k, tot(k)]));

  // Today's position
  const receivable = db.prepare(`SELECT COALESCE(SUM(total), 0) inv FROM invoices WHERE ${LIVE_TAX}`).get().inv
    - db.prepare("SELECT COALESCE(SUM(amount + COALESCE(tds_amount, 0)), 0) v FROM payments WHERE status = 'Received'").get().v
    - db.prepare(`SELECT COALESCE(SUM(total), 0) v FROM credit_notes WHERE ${CN_OK}`).get().v;
  const payable = db.prepare("SELECT COALESCE(SUM(amount), 0) v FROM vendor_bills").get().v
    - db.prepare("SELECT COALESCE(SUM(amount), 0) v FROM vendor_payments WHERE status = 'Paid'").get().v
    - db.prepare("SELECT COALESCE(SUM(amount), 0) v FROM debit_notes").get().v;
  let stockValue = 0;
  try { stockValue = stockSummary({ to: today() }).rows.reduce((s, r) => s + (Number(r.closing_value) || 0), 0); } catch { /* summary unavailable */ }
  const orderBook = db.prepare("SELECT COALESCE(SUM(order_value), 0) v, COUNT(*) n FROM sales_orders WHERE status IN ('Approved', 'In Execution')").get();
  const position = { receivable: r0(receivable), payable: r0(payable), stock_value: r0(stockValue), order_book: r0(orderBook.v), order_book_n: orderBook.n };

  return { fy: fy.fy, fy_label: fy.label, rows, totals, position, coverage: coverage(fy), today: today() };
}

// What is entered and what is not, so the MD knows how far to trust each figure.
function coverage(fy) {
  const n = (sql, ...a) => db.prepare(sql).get(...a).n;
  const unlinked = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(m.qty * COALESCE(m.rate, i.rate, 0)), 0) v FROM stock_moves m JOIN items i ON i.id = m.item_id WHERE m.project_id IS NULL AND m.type = 'OUTWARD' AND m.date BETWEEN ? AND ?").get(fy.from, fy.to);
  const projects = n("SELECT COUNT(*) n FROM projects WHERE status IN ('Active', 'On Hold')");
  const noValue = n(`SELECT COUNT(*) n FROM projects p WHERE p.status IN ('Active', 'On Hold') AND COALESCE(p.contract_value, 0) = 0
    AND NOT EXISTS (SELECT 1 FROM sales_orders s WHERE s.id = p.sales_order_id AND COALESCE(s.order_value, 0) > 0)`);
  const items = [
    { key: 'invoices', label: 'Tax invoices issued', n: n(`SELECT COUNT(*) n FROM invoices WHERE ${LIVE_TAX} AND date BETWEEN ? AND ?`, fy.from, fy.to), need: 'Sales', href: '#/list/invoices' },
    { key: 'payments', label: 'Customer receipts', n: n("SELECT COUNT(*) n FROM payments WHERE status = 'Received' AND date BETWEEN ? AND ?", fy.from, fy.to), need: 'Cash in', href: '#/list/payments' },
    { key: 'vendor_bills', label: 'Vendor bills', n: n('SELECT COUNT(*) n FROM vendor_bills WHERE bill_date BETWEEN ? AND ?', fy.from, fy.to), need: 'Payables', href: '#/list/vendor_bills' },
    { key: 'vendor_payments', label: 'Vendor payments made', n: n("SELECT COUNT(*) n FROM vendor_payments WHERE status = 'Paid' AND date BETWEEN ? AND ?", fy.from, fy.to), need: 'Cash out', href: '#/list/vendor_payments' },
    { key: 'expenses', label: 'Expenses paid', n: n("SELECT COUNT(*) n FROM expenses WHERE status = 'Paid' AND date BETWEEN ? AND ?", fy.from, fy.to), need: 'Overheads', href: '#/list/expenses' },
    { key: 'salaries', label: 'Employees with a salary', n: n("SELECT COUNT(DISTINCT employee_id) n FROM salaries"), of: n("SELECT COUNT(*) n FROM employees WHERE status = 'Active'"), need: 'Payroll', href: '#/list/salaries' },
    { key: 'project_values', label: 'Active projects with an order value', n: projects - noValue, of: projects, need: 'Project profit', href: '#/list/projects' },
  ];
  return { items, unlinked_issues: { n: unlinked.n, value: r0(unlinked.v) } };
}

// Profit per project: order value against the cost so far, billing and collection.
export function projects(q = {}) {
  const status = q.all ? '' : "WHERE p.status IN ('Active', 'On Hold')";
  const list = db.prepare(`SELECT p.id, p.code, p.project_no, p.name, p.status, p.stage, COALESCE(p.progress, 0) progress, p.sales_order_id, COALESCE(p.contract_value, 0) contract_value,
      c.name customer, s.order_value so_value
    FROM projects p LEFT JOIN customers c ON c.id = p.customer_id LEFT JOIN sales_orders s ON s.id = p.sales_order_id AND s.status <> 'Cancelled' ${status} ORDER BY p.id`).all();
  const one = (sql, ...a) => Number(db.prepare(sql).get(...a)?.v) || 0;
  const out = list.map(p => {
    const so = p.sales_order_id || 0;
    const order = Number(p.so_value) || Number(p.contract_value) || 0;
    const invoiced = one(`SELECT SUM(COALESCE(subtotal, 0)) v FROM invoices WHERE (project_id = ? OR (sales_order_id = ? AND ? > 0)) AND ${LIVE_TAX}`, p.id, so, so)
      - one(`SELECT SUM(COALESCE(cn.taxable, 0)) v FROM credit_notes cn JOIN invoices iv ON iv.id = cn.invoice_id WHERE cn.status = 'Approved' AND (iv.project_id = ? OR (iv.sales_order_id = ? AND ? > 0))`, p.id, so, so);
    const received = one("SELECT SUM(amount + COALESCE(tds_amount, 0)) v FROM payments WHERE status = 'Received' AND (project_id = ? OR (sales_order_id = ? AND ? > 0))", p.id, so, so);
    const material = one(`SELECT SUM(${MOVE_COST}) v FROM stock_moves m JOIN items i ON i.id = m.item_id WHERE m.project_id = ?`, p.id);
    const porter = one("SELECT SUM(porter_amount) v FROM challans WHERE project_id = ? AND status IN ('Dispatched', 'Delivered')", p.id);
    const expenses = one("SELECT SUM(amount) v FROM expenses WHERE project_id = ? AND status = 'Paid'", p.id);
    const committed = one(`SELECT SUM(json_extract(j.value, '$.qty') * json_extract(j.value, '$.rate')) v FROM purchase_orders po, json_each(po.lines) j
      WHERE po.status NOT IN ('Draft', 'Cancelled', 'Rejected', 'Archived (old)') AND (COALESCE(json_extract(j.value, '$.project_id'), po.project_id) = ?)`, p.id);
    // with project costing on: the same cost as its Budget & profit screen (also vendor bills direct to the project)
    const cost = isOn() ? projectCost(p.id, { guesses: [] }).actual : material + porter + expenses;
    const spentPct = order ? Math.round(cost / order * 100) : null;
    const flags = [];
    if (!order) flags.push('No order value');
    if (order && spentPct > 100) flags.push('Cost above order value');
    else if (order && spentPct != null && spentPct > Number(p.progress) + 15) flags.push('Cost ahead of progress');
    if (invoiced && received < invoiced * 0.5) flags.push('Collection slow');
    return { id: p.id, no: p.project_no || p.code, name: p.name, customer: p.customer, status: p.status, stage: p.stage, progress: Number(p.progress) || 0,
      order_value: r0(order), order_from: p.so_value ? 'Sales order' : p.contract_value ? 'Project' : '', invoiced: r0(invoiced), received: r0(received),
      material: r0(material), porter: r0(porter), expenses: r0(expenses), cost: r0(cost), committed: r0(committed),
      margin: order ? r0(order - cost) : null, spent_pct: spentPct, billed_pct: order ? Math.round(invoiced / order * 100) : null, flags };
  });
  const sum = k => r0(out.reduce((s, r) => s + (Number(r[k]) || 0), 0));
  return { projects: out, totals: { order_value: sum('order_value'), invoiced: sum('invoiced'), received: sum('received'), cost: sum('cost'), committed: sum('committed') } };
}

// ---------------------------------------------------------------- store issues not linked to a project
const STOP = new Set(['hospital', 'hospitals', 'pvt', 'ltd', 'limited', 'medical', 'college', 'and', 'research', 'centre', 'center', 'the', 'super', 'speciality', 'specialty',
  'multispeciality', 'multi', 'ot', 'dr', 'institute', 'of', 'science', 'sciences', 'services', 'infra', 'work', 'order', 'no', 'wiespl', 'mot', 'icu', 'micu', 'production', 'panel', 'panels', 'passage', 'electrical', 'ahu', 'eye', 'care', 'lifeline']);
// A shared city alone is not a match (two hospitals in Pune are different projects).
const CITY = new Set(['pune', 'mumbai', 'nagpur', 'delhi', 'solapur', 'amravati', 'lucknow', 'bhopal', 'jodhpur', 'akola', 'ranchi', 'chinchwad', 'baner', 'hadapsar', 'hadasper', 'jejuri', 'nashik', 'aurangabad', 'kolhapur', 'satara', 'latur', 'indore', 'india']);
const words = s => new Set(String(s || '').toLowerCase().replace(/[^a-z]+/g, ' ').split(' ').filter(w => w.length > 2 && !STOP.has(w)));

const sorted = w => [...w].sort().join(''); // "nobel" = "noble"
export function bestProject(name, projectsList) {
  const a = words(name);
  if (!a.size) return null;
  let best = null, tie = false;
  for (const p of projectsList) {
    const b = words(`${p.name} ${p.site || ''} ${p.customer || ''}`);
    if (!b.size) continue;
    let shared = 0, named = 0;
    for (const w of a) if (b.has(w) || [...b].some(x => (x.length > 4 && w.length > 4) && (x.startsWith(w.slice(0, 5)) || w.startsWith(x.slice(0, 5)))) || [...b].some(x => x.length === w.length && x.length > 3 && sorted(x) === sorted(w))) { shared++; if (!CITY.has(w)) named++; }
    if (!named) continue;
    const score = shared / Math.min(a.size, b.size);
    if (!shared || score < 0.5) continue;
    if (best && Math.abs(score - best.score) < 0.01) tie = true;
    else if (!best || score > best.score) { best = { id: p.id, name: p.name, score: Math.round(score * 100) / 100 }; tie = false; }
  }
  return tie ? null : best; // two equally good projects: let a person choose
}

export function unlinked() {
  const rows = db.prepare(`SELECT TRIM(m.issued_to) name, COUNT(*) lines, SUM(CASE WHEN m.type = 'RETURN' THEN -1 ELSE 1 END * m.qty * COALESCE(m.rate, i.rate, 0)) value, MIN(m.date) first, MAX(m.date) last
    FROM stock_moves m JOIN items i ON i.id = m.item_id
    WHERE m.project_id IS NULL AND m.type IN ('OUTWARD', 'RETURN') AND TRIM(COALESCE(m.issued_to, '')) <> '' GROUP BY 1 ORDER BY value DESC`).all();
  const plist = db.prepare('SELECT p.id, p.name, p.site, c.name customer FROM projects p LEFT JOIN customers c ON c.id = p.customer_id').all();
  return { names: rows.map(r => ({ name: r.name, lines: r.lines, value: r0(r.value), first: r.first, last: r.last, suggest: bestProject(r.name, plist) })),
    projects: plist.map(p => ({ id: p.id, name: p.name })) };
}

// Link every unlinked issue / return with this "issued to" text to a project; with create, make the project first.
export function link(body, user) {
  const name = String(body?.name || '').trim();
  if (!name) throw new HttpError(400, 'Which site name?');
  let pid = Number(body.project_id) || null;
  if (!pid && body.create) pid = insertRow('projects', { name, status: 'Active' }, user).id;
  if (!pid || !db.prepare('SELECT 1 FROM projects WHERE id = ?').get(pid)) throw new HttpError(400, 'Choose a project');
  const r = db.prepare("UPDATE stock_moves SET project_id = ? WHERE project_id IS NULL AND type IN ('OUTWARD', 'RETURN') AND TRIM(issued_to) = ?").run(pid, name);
  audit(user.name, 'projects', pid, 'store issues linked', `${r.changes} line(s) issued to "${name}"`);
  return { ok: true, lines: r.changes, project_id: pid };
}
