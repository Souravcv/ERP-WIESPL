// Project costing: all projects together, Excel, alerts, and linking the POs to projects. The figures come from projectCost().
import ExcelJS from 'exceljs';
import { db, audit, getSettings, setSettings } from './db.js';
import { HttpError } from './crud.js';
import { hasFunction } from '../public/js/schema.js';
import { projectCost, mayOpen, isOn } from './projectcost.js';
import { unlinked, bestProject } from './business.js';
import { notify } from './notify.js';

const need = user => { if (!mayOpen(user)) throw new HttpError(403, isOn() ? 'Project costing is only for roles with "MD view: business results"' : 'Project costing is not switched on yet'); };
const rs = v => `${v < 0 ? '−' : ''}₹ ${Math.abs(Math.round(v)).toLocaleString('en-IN')}`;
// "WIESPL Store - Stock" is a project only to book stock purchases: it has no sales and no site
export const isStockProject = name => /\bstore\b.*\bstock\b/i.test(name || '');

// ---------------------------------------------------------------- limits of the alerts
export function alertRules() {
  const s = getSettings().project_cost_alerts || {};
  const n = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v) : d);
  return { over_pct: n(s.over_pct, 5), margin_pts: n(s.margin_pts, 5) };
}
export function saveAlertRules(body, user) {
  need(user);
  const over_pct = Number(body?.over_pct), margin_pts = Number(body?.margin_pts);
  if (!(over_pct >= 0 && over_pct <= 100) || !(margin_pts > 0 && margin_pts <= 100)) throw new HttpError(400, 'Give both limits between 0 and 100');
  setSettings({ project_cost_alerts: { over_pct, margin_pts } });
  audit(user.name, 'settings', null, 'update', `Project cost alerts: ${over_pct}% over budget, margin ${margin_pts} points down`);
  return alertRules();
}
export function alertsOf(c, rules = alertRules()) {
  const out = [];
  if (c.has_budget && c.budget > 0) {
    const over = (c.actual - c.budget) / c.budget * 100;
    if (over > rules.over_pct) out.push({ kind: 'over', step: Math.floor(over / 10), text: `Cost ${rs(c.actual)} is ${Math.round(over)}% over the budget of ${rs(c.budget)}` });
    else {
      const heads = c.heads.filter(h => h.budget > 0 && h.actual > h.budget * (1 + rules.over_pct / 100));
      if (heads.length) out.push({ kind: 'head', step: heads.length, text: `Over budget in ${heads.map(h => `${h.head} (${rs(h.actual)} of ${rs(h.budget)})`).join(', ')}` });
    }
  }
  if (c.forecast && c.planned_margin != null && c.planned_margin - c.forecast.margin >= rules.margin_pts)
    out.push({ kind: 'margin', step: Math.floor((c.planned_margin - c.forecast.margin) / rules.margin_pts), text: `Expected margin fell from ${c.planned_margin}% to ${c.forecast.margin}%` });
  if ((c.order_value > 0 && c.actual > c.order_value) || (c.forecast && c.forecast.profit < 0)) out.push({ kind: 'loss', step: 0, text: `Going into loss: cost ${rs(Math.max(c.actual, c.forecast?.cost || 0))} against an order of ${rs(c.order_value || c.est_sales)}` });
  return out;
}
// Each alert is told once; again only when it gets a step worse.
export function alertTick() {
  if (!isOn()) return 0;
  let told = 0;
  for (const p of db.prepare("SELECT id, name FROM projects WHERE status IN ('Active', 'On Hold')").all()) {
    if (isStockProject(p.name)) continue;
    for (const a of alertsOf(projectCost(p.id, { guesses: [] }))) {
      if (db.prepare('SELECT 1 FROM project_alerts WHERE project_id = ? AND kind = ? AND step >= ?').get(p.id, a.kind, a.step)) continue;
      db.prepare('INSERT INTO project_alerts (project_id, kind, step) VALUES (?, ?, ?)').run(p.id, a.kind, a.step);
      notify({ fn: 'see_business', kind: 'project_cost', title: `${a.kind === 'loss' ? '⛔' : '⚠'} ${p.name.trim()}`, body: a.text, link: `#/project-cost/${p.id}` });
      told++;
    }
  }
  return told;
}

// ---------------------------------------------------------------- all projects
const COLS = [['order_value', 'Order value'], ['budget', 'Estimated cost'], ['actual', 'Actual cost'], ['planned_profit', 'Estimated profit'], ['profit', 'Actual profit'], ['planned_margin', 'Est. margin %'], ['margin_pct', 'Actual margin %'],
  ['saving', 'Budget saving (− excess)'], ['sales', 'Total sales'], ['purchases', 'Total purchase'], ['expenses', 'Site expenses'], ['output', 'Output GST'], ['itc', 'Eligible ITC'], ['receivable', 'Outstanding receivable']];
function costs(all) {
  const guesses = unlinked().names;
  return db.prepare(`SELECT id, name FROM projects ${all ? "WHERE status <> 'Cancelled'" : "WHERE status IN ('Active', 'On Hold')"} ORDER BY id`).all().filter(p => !isStockProject(p.name)).map(p => projectCost(p.id, { guesses }));
}
export function allProjects(q, user) {
  need(user);
  const rules = alertRules();
  const rows = costs(q?.all === '1').map(c => ({ id: c.project.id, no: c.project.no, name: c.project.name, customer: c.project.customer, progress: c.project.progress,
    order_value: c.order_value, budget: c.has_budget ? c.budget : null, actual: c.actual, planned_profit: c.planned_profit, profit: c.profit, planned_margin: c.planned_margin, margin_pct: c.margin_pct,
    saving: c.has_budget ? c.saving : null, sales: c.revenue.net, purchases: c.purchase_total, expenses: c.expense_total, output: c.gst.output, itc: c.gst.itc, receivable: c.revenue.invoiced_incl - c.revenue.received,
    missing: c.missing.length, alerts: alertsOf(c, rules).map(a => a.text) }));
  const totals = Object.fromEntries(COLS.filter(([k]) => !/margin/.test(k)).map(([k]) => [k, Math.round(rows.reduce((s, x) => s + (Number(x[k]) || 0) * 100, 0)) / 100]));
  return { on: isOn(), rows, totals, cols: COLS, rules, incomplete: rows.filter(x => x.missing).length };
}

// ---------------------------------------------------------------- Excel: one project, or all
export async function workbook(id, q, user) {
  need(user);
  const list = id ? [projectCost(id)] : costs(q?.all === '1'), one = !!id;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'WIESPL CRM';
  const sheet = (name, heads, rows, note) => {
    const ws = wb.addWorksheet(name);
    ws.addRow([one ? `${list[0].project.no || ''} ${list[0].project.name}` : 'All projects', '', `as on ${new Date().toLocaleString('sv-SE').slice(0, 10)}`]).font = { bold: true, size: 13 };
    ws.addRow([note || 'Amounts in ₹ without GST']).font = { italic: true, color: { argb: 'FF666666' } };
    const hr = ws.addRow(heads);
    hr.eachCell(c => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E9A' } }; c.alignment = { wrapText: true, vertical: 'middle' }; });
    // a text from a user must never start a formula in Excel
    for (const r of rows) { const x = ws.addRow(r.cells.map(v => (typeof v === 'string' && /^[=+\-@]/.test(v) ? `'${v}` : v))); if (r.bold) x.font = { bold: true }; x.eachCell(c => { if (typeof c.value === 'number') c.numFmt = '#,##0.00;[Red]-#,##0.00'; }); }
    heads.forEach((h, i) => { ws.getColumn(i + 1).width = i < 2 ? 34 : Math.max(13, Math.min(30, String(h).length + 3)); });
    ws.views = [{ state: 'frozen', ySplit: 3 }];
  };
  const cells = (c, ...x) => ({ cells: one ? x : [c.project.name.trim(), ...x] }), H = (...h) => (one ? h : ['Project', ...h]);
  const bad = list.filter(c => !c.complete);
  const inc = bad.length ? `DATA INCOMPLETE${one ? '' : ` for ${bad.length} of ${list.length} projects`}: see the sheet "Missing data"` : '';
  if (!one) {
    const a = allProjects(q, user);
    sheet('All projects', ['Project', 'Client', 'Status', ...COLS.map(c => c[1]), 'Missing data'], [...a.rows.map(x => ({ cells: [x.name.trim(), x.customer || '', x.progress, ...COLS.map(([k]) => x[k]), x.missing] })),
      { bold: true, cells: ['Total', '', '', ...COLS.map(([k]) => a.totals[k] ?? null), ''] }], inc);
  }
  sheet('Profit & loss', H('', 'Amount'), list.flatMap(c => [cells(c, 'Total basic sales', c.revenue.basic), cells(c, '(−) Credit notes', -c.revenue.credit_notes), { ...cells(c, 'Net sales', c.revenue.net), bold: true },
    ...c.groups.map(g => cells(c, `(−) ${g.label}`, -g.actual)), { ...cells(c, 'NET PROJECT PROFIT / LOSS (before staff salary and office costs)', c.profit ?? 'no invoice yet'), bold: true }, cells(c, 'Profit margin %', c.margin_pct)]), inc);
  sheet('Budget vs actual', H('', 'Estimated', 'Actual', 'Saving (− excess)'), list.flatMap(c => [...c.groups.flatMap(g => [{ ...cells(c, g.label, g.budget, g.actual, g.saving), bold: true }, ...(g.heads.length > 1 ? g.heads.map(k => c.heads.find(h => h.head === k)).map(h => cells(c, `   ${h.head}`, h.budget, h.actual, h.saving)) : [])]),
    { ...cells(c, 'Total project cost', c.budget, c.actual, c.saving), bold: true }, cells(c, 'Project profit', c.planned_profit, c.profit, c.profit != null && c.planned_profit != null ? c.profit - c.planned_profit : null), cells(c, 'Profit margin %', c.planned_margin, c.margin_pct, null)]), inc);
  sheet('Sales', H('Invoice', 'Date', 'Client', 'Basic', 'CGST', 'SGST', 'IGST', 'Output GST', 'Invoice total', 'Credit note', 'Net sales'), list.flatMap(c => c.revenue.rows.map(x => cells(c, x.no, x.date, x.customer, x.basic, x.cgst, x.sgst, x.igst, x.gst, x.total, x.credit, x.net))));
  sheet('Purchase bills', H('Bill', 'Supplier', 'Date', 'Material', 'Basic', 'CGST', 'SGST', 'IGST', 'Input GST', 'Eligible ITC', 'Ineligible ITC', 'Return', 'Net purchase', 'Counted as'), list.flatMap(c => c.purchases.map(x => cells(c, x.no, x.vendor, x.date, x.what, x.basic, x.cgst, x.sgst, x.igst, x.gst, x.itc, x.blocked, x.returned, x.net, x.how))));
  sheet('Expenses', H('Voucher', 'Type', 'Date', 'Paid to', 'Basic', 'GST', 'Eligible ITC', 'Total', 'Status', 'Entered by', 'Approved by', 'Bill photo'), list.flatMap(c => c.expenses.map(x => cells(c, x.no, x.type, x.date, x.vendor, x.basic, x.gst, x.itc, x.total, x.status, x.by, x.approved, x.bill ? 'Yes' : 'No'))));
  sheet('GST & ITC', H('', 'IGST', 'CGST', 'SGST', 'Total'), list.flatMap(c => [cells(c, 'Output GST', c.gst.igst, c.gst.cgst, c.gst.sgst, c.gst.output), cells(c, 'Input GST', c.gst.in_igst, c.gst.in_cgst, c.gst.in_sgst, c.gst.input),
    cells(c, 'Eligible ITC', null, null, null, c.gst.itc), cells(c, 'Ineligible ITC (in the cost)', null, null, null, c.gst.blocked), { ...cells(c, 'Net GST payable', null, null, null, c.gst.payable), bold: true }, cells(c, 'GST credit balance', null, null, null, c.gst.credit)]), 'Indicative, for the CA to check: not the GST return');
  sheet('Missing data', H('What is missing'), list.flatMap(c => c.missing.map(m => cells(c, m.text))), 'The figures are right only when this list is empty');
  audit(user.name, 'projects', id ? Number(id) : null, 'export', `Project costing Excel${one ? '' : ' (all projects)'}`);
  return { buffer: await wb.xlsx.writeBuffer(), name: `Project costing ${one ? (list[0].project.no || id).replace(/[\\/:*?"<>|]+/g, '-') : 'all projects'}.xlsx` };
}

// ---------------------------------------------------------------- POs without a project, by the site written on them
const OPEN = "project_id IS NULL AND status NOT IN ('Cancelled', 'Rejected', 'Archived (old)') AND COALESCE(lines, '') NOT LIKE '%\"project_id\":%'";
const mayLink = user => hasFunction(user.role, 'see_business') || hasFunction(user.role, 'po_commercial');
export function poNames(user) {
  if (!mayLink(user)) throw new HttpError(403, 'Linking POs to projects is for Accounts, Purchase and the GM');
  const projects = db.prepare('SELECT p.id, p.name, p.site, c.name customer FROM projects p LEFT JOIN customers c ON c.id = p.customer_id ORDER BY p.name').all();
  const names = db.prepare(`SELECT TRIM(COALESCE(project_note, '')) name, COUNT(*) pos, SUM(COALESCE(subtotal, 0)) value, MAX(date) last, GROUP_CONCAT(po_no, ', ') nos FROM purchase_orders WHERE ${OPEN} GROUP BY 1 ORDER BY value DESC`).all();
  return { projects: projects.map(p => ({ id: p.id, name: p.name.trim() })), names: names.map(n => ({ ...n, value: Math.round(n.value), several: /\+/.test(n.name), suggest: n.name && !/\+/.test(n.name) ? bestProject(n.name, projects) : null })) };
}
export function linkPos(body, user) {
  if (!mayLink(user)) throw new HttpError(403, 'Linking POs to projects is for Accounts, Purchase and the GM');
  const name = String(body?.name ?? '').trim(), pid = Number(body?.project_id);
  if (!name) throw new HttpError(400, 'These POs name no site: open each PO and choose its project');
  const pr = db.prepare('SELECT name FROM projects WHERE id = ?').get(pid);
  if (!pr) throw new HttpError(400, 'Choose the project');
  const ids = db.prepare(`SELECT id FROM purchase_orders WHERE ${OPEN} AND TRIM(COALESCE(project_note, '')) = ?`).all(name).map(x => x.id);
  if (!ids.length) throw new HttpError(409, 'These POs are already linked');
  for (const id of ids) {
    db.prepare('UPDATE purchase_orders SET project_id = ? WHERE id = ?').run(pid, id);
    db.prepare('UPDATE vendor_bills SET project_id = ? WHERE po_id = ? AND project_id IS NULL').run(pid, id);
    audit(user.name, 'purchase_orders', id, 'linked to project', `${pr.name.trim()} (the PO says "${name}")`);
  }
  return { ok: true, pos: ids.length };
}
