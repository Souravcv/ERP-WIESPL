// Golden test of the project costing: one made-up project with every kind of document; the expected figures were worked
// out by hand (docs/superpowers/specs/2026-12-02-project-costing-design.md) and the code must give exactly these.
// Uses its own new, empty database in the temp folder: no real data is read or changed.
//   node tools/test-project-cost.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wiespl-golden-'));
process.env.WIESPL_DATA_DIR = DIR;
const { db, migrate, setSettings } = await import('../server/db.js');
migrate();
await import('../server/hooks.js');
const crud = await import('../server/crud.js');
const pc = await import('../server/projectcost.js');
pc.migrateProjectCost();
setSettings({ state: 'Maharashtra', gstin: '27AAAAA0000A1Z5', project_cost_on: '1' });

let bad = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${JSON.stringify(got)}${ok ? '' : ` (expected ${JSON.stringify(want)})`}`);
};
const refused = (name, fn, re) => {
  let m = null;
  try { fn(); } catch (e) { m = e.message; }
  eq(name, !!m && re.test(m), true);
  if (!m || !re.test(m)) console.log('     said:', m);
};
const admin = { id: 1, name: 'Golden Admin', role: 'admin', username: 'golden' };
const add = (t, r) => crud.insertRow(t, r, admin, { system: true });
const set = (t, id, r) => crud.updateRow(t, id, r, admin, { system: true });
// documents as the approval flow leaves them (the flow itself is not tested here)
const status = (t, id, s) => db.prepare(`UPDATE ${t} SET status = ? WHERE id = ?`).run(s, id);
const drop = (t, id) => db.prepare(`DELETE FROM ${t} WHERE id = ?`).run(id);

const cust = add('customers', { name: 'Golden Hospital' });
const P = add('projects', { name: 'Golden OT', customer_id: cust.id, contract_value: 2000000, status: 'Active' }).id;
const other = add('projects', { name: 'Other site', customer_id: cust.id, status: 'Active' }).id;
const vendor = add('vendors', { name: 'Golden Vendor', gstin: '27BBBBB0000B1Z5' }).id, far = add('vendors', { name: 'Vendor in Karnataka', gstin: '29CCCCC0000C1Z5' }).id;
const steel = add('items', { name: 'GI sheet', code: 'RM-G1', uom: 'Nos' }).id;
const door = add('items', { name: 'Door made in-house', code: 'FG-G1', uom: 'Nos' }).id;
const po = (rate, qty, vendor_id = vendor) => {
  const r = add('purchase_orders', { vendor_id, project_id: P, date: '2026-12-01', lines: [{ description: 'Golden line', item_id: steel, qty, rate, gst: 18 }] });
  status('purchase_orders', r.id, 'Approved');
  return r.id;
};

// ---- budget: 4,65,000
pc.saveBudget(P, { heads: { Material: 240000, Installation: 140000, Labour: 10000, 'Hotel & food': 20000, Transport: 15000, Other: 40000 } }, admin);

// ---- sales: one CGST + SGST invoice, one IGST invoice, a credit note on the first
const inv = (pid, taxable, place) => {
  const r = add('invoices', { type: 'Tax Invoice', date: '2026-12-01', customer_id: cust.id, project_id: pid, place_of_supply: place, lines: [{ description: 'Work', qty: 1, rate: taxable, gst: 18 }] });
  status('invoices', r.id, 'Issued');
  return r.id;
};
const i1 = inv(P, 800000, 'Maharashtra');
inv(P, 400000, 'Karnataka');
const cn = add('credit_notes', { date: '2026-12-01', invoice_id: i1, reason: 'Rate difference', description: 'Golden', taxable: 50000, gst_rate: 18 });
status('credit_notes', cn.id, 'Approved');

// ---- purchases: three vendor bills
const po1 = po(3000, 100), po2 = po(150000, 1, far), po3 = po(40000, 1);
const move = r => Number(db.prepare(`INSERT INTO stock_moves (date, uom, ${Object.keys(r).join(', ')}) VALUES ('2026-12-01', 'Nos', ${Object.keys(r).map(() => '?').join(', ')})`).run(...Object.values(r)).lastInsertRowid);
const bill = r => add('vendor_bills', { bill_date: '2026-12-01', ...r }).id;
const b2 = bill({ bill_no: 'V/2', po_id: po2, amount: 177000, taxable: 150000, cost_head: 'Installation' }); // direct to site, GST claimable
bill({ bill_no: 'V/3', po_id: po3, amount: 47200, taxable: 40000, cost_head: 'Other', itc: 'Not claimable' }); // direct, GST not claimable: part of the cost
move({ type: 'INWARD', item_id: steel, qty: 100, rate: 3000, po_id: po1, project_id: P });
move({ type: 'OUTWARD', item_id: steel, qty: 80, rate: 3000, project_id: P, doc_no: 'IS-1' });
move({ type: 'RETURN', item_id: steel, qty: 5, rate: 3000, project_id: P, doc_no: 'RT-1' });
const b1 = bill({ bill_no: 'V/1', po_id: po1, amount: 354000, taxable: 300000 }); // through the store: the issues are the cost, not the bill

// ---- five site expenses and the porter on a challan
const exp = (category, amount, gst_amount = null, itc = null, st = 'Approved') => {
  const r = add('expenses', { date: '2026-12-01', project_id: P, category, payee: 'Golden payee', description: 'Golden', amount, gst_amount, itc });
  status('expenses', r.id, st);
  return r.id;
};
const e1 = exp('Site expenses (petty)', 3500);
exp('Food / Lodging', 8400, 900, 'Not claimable');
exp('Transport', 11800, 1800, 'Claimable');
exp('Local labour', 12000, null, null, 'Paid');
exp('Repairs (small)', 2360.5, 360.08, 'Claimable');
const ch = add('challans', { date: '2026-12-01', project_id: P, porter_amount: 2500 });
status('challans', ch.id, 'Delivered');

const now = () => pc.projectCost(P);
const c = now();
const head = k => { const x = c.heads.find(y => y.head === k); return [x.budget, x.actual, x.saving]; };
eq('basic sales', c.revenue.basic, 1200000);
eq('credit notes', c.revenue.credit_notes, 50000);
eq('net sales', c.revenue.net, 1150000);
eq('Material [budget, actual, saving]', head('Material'), [240000, 225000, 15000]);
eq('Installation', head('Installation'), [140000, 150000, -10000]);
eq('Labour', head('Labour'), [10000, 12000, -2000]);
eq('Hotel & food', head('Hotel & food'), [20000, 7500, 12500]);
eq('Transport', head('Transport'), [15000, 12500, 2500]);
eq('Other', head('Other'), [40000, 45500.42, -5500.42]);
eq('GST not claimable, a line of its own', head('GST not claimable'), [0, 8100, -8100]);
eq('the groups of the comparison add up to the same total', [c.groups.length, Math.round(c.groups.reduce((s, g) => s + g.actual * 100, 0))], [7, 46060042]);
eq('site expenses (group)', c.groups.find(g => g.label === 'Site expenses').actual, 7500);
eq('total [budget, actual, saving]', [c.budget, c.actual, c.saving], [465000, 460600.42, 4399.58]);
eq('profit', c.profit, 689399.58);
eq('margin % of net sales', c.margin_pct, 59.95);
eq('GST on sales [IGST, CGST, SGST, total]', [c.gst.igst, c.gst.cgst, c.gst.sgst, c.gst.output], [72000, 67500, 67500, 207000]);
eq('GST claimable (ITC)', c.gst.itc, 83160.08);
eq('GST not claimable (in the cost)', c.gst.blocked, 8100);
eq('GST to pay, indicative [payable, credit balance]', [c.gst.payable, c.gst.credit], [123839.92, 0]);
eq('GST on purchases [IGST, CGST, SGST, total]', [c.gst.in_igst, c.gst.in_cgst, c.gst.in_sgst, c.gst.input], [27000, 32130.04, 32130.04, 91260.08]);
eq('estimated profit and margin (order − budget)', [c.planned_profit, c.planned_margin], [1535000, 76.75]);
eq('purchases and site expenses without GST', [c.purchase_total, c.expense_total], [490000, 35000.42]);
eq('ordered on POs without GST, not in the cost', c.committed, 490000);
eq('every head adds up to its documents', c.heads.every(x => Math.round(x.sources.reduce((s, d) => s + d.amount, 0) * 100) === Math.round(x.actual * 100)), true);
eq('every document can be opened', c.heads.every(x => x.sources.every(s => /^#\//.test(s.href))), true);

console.log('\nEdge cases');
exp('Other', 9999, null, null, 'Pending Approval');
for (const s of ['Rejected', 'Reversed', 'Draft']) exp('Other', 7777, null, null, s);
eq('expenses waiting, rejected, reversed or draft are not in the cost', now().actual, 460600.42);
eq('the waiting expense is listed as missing', now().missing.some(m => /1 expense.*9,999/.test(m.text)), true);
refused('the same vendor bill number twice', () => bill({ bill_no: 'v/2 ', po_id: po2, amount: 177000 }), /already entered/);
refused('a bill whose material came through the store cannot also be counted as direct', () => set('vendor_bills', b1, { cost_head: 'Material' }), /store/);
db.prepare("UPDATE vendor_bills SET cost_head = 'Material' WHERE id = ?").run(b1); // as if the store booked the material after the bill
eq('… booked into the store afterwards: left out and shown', [now().actual, now().missing.some(m => /V\/1.*store/.test(m.text))], [460600.42, true]);
db.prepare('UPDATE vendor_bills SET cost_head = NULL WHERE id = ?').run(b1);
const dn = add('debit_notes', { date: '2026-12-02', po_id: po2, bill_id: b2, reason: 'Rate difference', amount: 11800 }).id;
eq('a debit note on a direct bill lowers [cost, claimable GST]', [now().actual, now().gst.itc], [450600.42, 81360.08]);
drop('debit_notes', dn);
{ const id = inv(P, 100000, 'Maharashtra'); status('invoices', id, 'Draft'); eq('a draft invoice is not a sale', now().revenue.net, 1150000); drop('invoices', id); }
{ const id = exp('Other', 100); db.prepare("UPDATE expenses SET date = '2026-04-02' WHERE id = ?").run(id); const v = now();
  eq('a back-dated expense counts, on its own date', [v.actual, v.heads.find(x => x.head === 'Other').sources.some(s => s.date === '2026-04-02')], [460700.42, true]); drop('expenses', id); }
refused('GST above the bill amount', () => pc.setExpenseGst(e1, { gst_amount: 4000, itc: 'Claimable' }, admin), /GST/);
pc.setExpenseGst(e1, { gst_amount: 500, itc: 'Claimable' }, admin);
eq('Accounts sets the GST after approval: cost falls, the amount paid stays', [now().actual, crud.getRow('expenses', e1).amount], [460100.42, 3500]);
pc.setExpenseGst(e1, { gst_amount: null, itc: '' }, admin);
eq('… and both changes are in the activity log', db.prepare("SELECT COUNT(*) n FROM audit WHERE entity = 'expenses' AND record_id = ? AND action = 'GST on expense'").get(e1).n, 2);
eq('expenses without a bill photo are listed', now().missing.some(m => /without a bill photo/.test(m.text)), true);
move({ type: 'PRODUCED', item_id: door, qty: 4, rate: 9000, project_id: P });
move({ type: 'OUTWARD', item_id: door, qty: 4, rate: 9000, project_id: P, doc_no: 'IS-2' });
eq('4 doors made for the project: only their raw material counts', now().actual, 460600.42);
{ const id = move({ type: 'OUTWARD', item_id: door, qty: 1, rate: 9000, project_id: P, doc_no: 'IS-3' }); eq('… a fifth door taken from stock counts', now().actual, 469600.42); drop('stock_moves', id); }
{ const L = pc.projectCost(other); eq('nothing entered: no profit, no margin, marked incomplete', [L.order_value, L.profit, L.margin_pct, L.complete], [0, null, null, false]); }
move({ type: 'OUTWARD', item_id: steel, qty: 10, rate: 3000, project_id: other, doc_no: 'IS-4' });
eq('cost but no invoice: no false loss', [pc.projectCost(other).actual, pc.projectCost(other).profit], [30000, null]);
inv(other, 20000, 'Maharashtra');
eq('a real loss is negative [profit, margin]', [pc.projectCost(other).profit, pc.projectCost(other).margin_pct], [-10000, -50]);
refused('a project with a budget cannot be deleted from under it', () => drop('projects', P), /FOREIGN KEY/);
pc.approveBudget(P, admin);
eq('budget approved', now().budget_state.status, 'Approved');
refused('an approved budget changes only with a reason', () => pc.saveBudget(P, { heads: { Material: 250000 } }, admin), /reason/);
pc.saveBudget(P, { heads: { Material: 250000 }, reason: 'Steel price' }, admin);
eq('… then it is Rev 1 and waits for approval again', [now().budget_state.rev, now().budget_state.status, now().budget], [1, 'Draft', 475000]);
refused('a minus budget', () => pc.saveBudget(P, { heads: { Material: -5 } }, admin), /budget/i);
refused('the budget is for the named roles only', () => pc.saveBudget(P, { heads: { Material: 5 } }, { name: 'Site', role: 'engineer' }), /only/i);
setSettings({ project_cost_on: '' });
refused('switched off: hidden from everyone but the admin', () => pc.view(P, { name: 'GM', role: 'manager' }), /switched on/);

db.close();
fs.rmSync(DIR, { recursive: true, force: true });
console.log(bad ? `\n${bad} FAILED` : '\nAll passed');
process.exitCode = bad ? 1 : 0;
