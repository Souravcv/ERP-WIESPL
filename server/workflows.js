import { db, tx, getSettings, audit } from './db.js';
import { insertRow, updateRow, getRow, HttpError } from './crud.js';
import { round2 } from '../public/js/calc.js';
import { APPROVAL_FLOWS, FUNCTIONS, hasFunction, canView, canWrite, EXTRA_STAGE, WORKER_ROLES } from '../public/js/schema.js';
import { notify, notifyApprovalRequest, notifyDecision, notifyNew } from './notify.js';
import { JOURNEY_DOC, mayDecide } from '../public/js/journey.js';
import { approvalDecided as journeyDecided } from './journey.js';
import { checkPoTds, tdsNote, markNeedsTds } from './tds.js';
import { settleApproved } from './advances.js';

const stamp = () => new Date().toLocaleString('sv-SE').slice(0, 16);

const DOCS = {
  Quotation: { entity: 'quotations', ref: 'quote_no', amount: 'grand_total', title: r => `${r.subject || 'Quotation'} — ${r.customer_id_label || ''}`, settingKey: 'require_quote_approval' },
  'Sales Order': { entity: 'sales_orders', ref: 'so_no', amount: 'total_value', noLines: true,
    title: r => `Order acceptance – ${r.customer_id_label || ''}${r.client_po_no ? ' – client PO ' + r.client_po_no : ''} · margin ${r.est_margin_pct != null ? r.est_margin_pct + '%' : '?'} (₹${Math.round(Number(r.est_margin) || 0).toLocaleString('en-IN')}) · ${String(r.payment_terms || '').slice(0, 80)}`,
    // the Release step can also be given by the person named in Settings → Order acceptance (the MD, or anyone)
    alsoBy: (r, step) => (step?.stage === 'Release' ? String(getSettings().order_release_approver || '').trim() || null : null) },
  'Purchase Order': { entity: 'purchase_orders', ref: 'po_no', amount: 'total', title: r => `PO to ${r.vendor_id_label || ''}${tdsNote(r)}`, settingKey: 'require_po_approval' },
  TDS: { entity: 'tds_sheets', ref: 'tds_no', amount: null, noLines: true, title: r => `TDS ${r.title || ''} – ${r.item_id_label || ''}${r.make ? ` (${r.make}${r.model ? ' ' + r.model : ''})` : ''}${Number(r.rev) ? ` rev ${r.rev}` : ''}` },
  Requisition: { entity: 'requisitions', ref: 'req_no', amount: null, title: r => `Requisition – ${r.project_name || r.project_id_label || ''} (${(r.lines || []).length} items)` },
  'Small Purchase': { entity: 'requisitions', ref: 'req_no', amount: 'est_value', title: r => `Small purchase: ${(r.lines || []).filter(l => Number(l.qty) > 0).map(l => `${l.qty} ${l.uom || ''} ${l.description || ''}`.trim()).slice(0, 3).join(', ')}${(r.lines || []).length > 3 ? ' …' : ''} – ${r.project_name || r.project_id_label || r.department || 'office'}` },
  Payment: { entity: 'vendor_payments', ref: 'payment_no', amount: 'amount', noLines: true,
    title: r => `Pay ${r.vendor_id_label || ''} – PO ${r.po_id_label || ''}${r.off_terms === 'Yes' ? ' – OUTSIDE PO TERMS' : ''}` },
  Expense: { entity: 'expenses', ref: 'voucher_no', amount: 'amount', noLines: true, title: r => `${r.category}: ${r.payee} – ${String(r.description || '').slice(0, 60)}` },
  Leave: { entity: 'leave_requests', ref: 'leave_no', amount: null, noLines: true,
    title: r => `${r.type} – ${r.employee_id_label || ''} – ${r.days} day(s), ${r.from_date}${r.to_date && r.to_date !== r.from_date ? ' to ' + r.to_date : ''}${r.half_day === 'Yes' ? ' (half day)' : ''}${r.balance_note ? ' · ' + r.balance_note : ''} · ${String(r.reason || '').slice(0, 80)}`,
    // HR Policy: the head of the department (the reporting manager when set) approves first, then HR.
    alsoBy: (r, step) => (step?.stage === 'HOD' ? hodOf(r) : null) },
  // Probation decision (Onboarding Policy 12): management approves confirmation, extension or separation.
  Confirmation: { entity: 'probation_reviews', ref: 'review_no', amount: null, noLines: true, submitFrom: ['Due', 'Done'],
    title: r => `${r.recommendation || 'Decision'} – ${r.employee_id_label || ''} – ${r.stage}${r.score != null ? ' – score ' + r.score + '%' : ''}${r.recommendation === 'Extend probation' ? ' by ' + (r.extend_months || 1) + ' month(s)' : ''}${r.effective_date ? ' w.e.f. ' + r.effective_date : ''}` },
  'Schedule Baseline': { entity: 'schedule_baselines', ref: 'rev', amount: null, noLines: true, title: r => `Project schedule baseline ${r.rev} – ${r.project_id_label || ''}${r.finish ? ' – finish ' + r.finish : ''}` },
  'Production Plan': { entity: 'production_plans', ref: 'plan_no', amount: null, noLines: true,
    title: r => `Production plan ${r.month}${r.rev ? ' rev ' + r.rev : ''} – ${(r.lines || []).length} order(s), target ${(r.lines || []).reduce((s, l) => s + (Number(l.target) || 0), 0)}` },
  'Credit Note': { entity: 'credit_notes', ref: 'cn_no', amount: 'total', noLines: true, title: r => `Credit note to ${r.customer_id_label || ''} on ${r.invoice_id_label || ''} – ${r.reason}` },
};
// Payments: the GM step only above the approval limit or outside the PO terms. Expenses: Accounts decides, whatever the
// amount: approve it (then it can be paid) or forward it for approval, see forwardExpense (owner, 24 Dec 2026).
const gmNeeded = (docType, row) => {
  if (docType === 'Expense') return false;
  const lim = Number(getSettings().payment_approval_limit ?? 50000) || 50000;
  return (Number(row.amount) || 0) > lim || row.off_terms === 'Yes';
};
const STAGED = ['tds_sheets', 'purchase_orders', 'vendor_payments', 'expenses', 'credit_notes', 'sales_orders', 'leave_requests', 'schedule_baselines', 'probation_reviews', 'production_plans'];

// Who sees an approval (owner, 1 Dec 2026: purchase approvals were shown to everyone): the GM, the MD and admins see
// all; anyone else only the ones they asked for, can give (their step), were asked to give, or gave.
export const SEES_ALL_APPROVALS = ['admin', 'manager', 'md'];
// The HOD of a leave: the employee's reporting manager (an active login), else a head of the same department (a login
// with the "leave of my department" right whose employee record is in that department); null when there is none.
const deptOfLogin = username => db.prepare("SELECT department FROM employees WHERE lower(trim(login)) = lower(?) AND COALESCE(status, 'Active') = 'Active'").get(username || '')?.department || null;
export function hodOf(lv) {
  const emp = db.prepare('SELECT id, login, department, reporting_to FROM employees WHERE id = ?').get(lv.employee_id);
  if (!emp) return null;
  const users = db.prepare('SELECT name, username, role FROM users WHERE active = 1').all();
  const self = u => emp.login && String(u.username || '').toLowerCase() === String(emp.login).trim().toLowerCase();
  if (emp.reporting_to && users.some(u => u.name === emp.reporting_to && !self(u))) return emp.reporting_to;
  if (!emp.department) return null;
  return users.find(u => !self(u) && hasFunction(u.role, 'leave_hod') && deptOfLogin(u.username) === emp.department)?.name || null;
}
const leaveDept = leaveId => db.prepare('SELECT e.department FROM leave_requests l JOIN employees e ON e.id = l.employee_id WHERE l.id = ?').get(Number(leaveId))?.department || null;
export function approvalVisible(ap, user) {
  if (!ap || !user) return false;
  if (SEES_ALL_APPROVALS.includes(user.role)) return true;
  if ([ap.requested_by, ap.also_by, ap.decided_by].includes(user.name)) return true;
  return canApprove(ap.doc_type, ap.stage, user, ap);
}
export function canApprove(docType, stage, user, ap = null) {
  // the HOD step of a leave: the HOD named on it, a head of the same department, or the GM / MD
  if (docType === 'Leave' && stage === 'HOD') return SEES_ALL_APPROVALS.includes(user.role) || (!!ap?.also_by && ap.also_by === user.name)
    || (hasFunction(user.role, 'leave_hod') && !!ap && deptOfLogin(user.username) && deptOfLogin(user.username) === leaveDept(ap.doc_id));
  if (docType === JOURNEY_DOC) return !!ap && mayDecide(user.role, ap.approver_role);
  if (stage === EXTRA_STAGE) return user.role === 'admin' || (!!ap?.also_by && ap.also_by === user.name);
  const step = (APPROVAL_FLOWS[docType] || []).find(s => s.stage === stage) || (APPROVAL_FLOWS[docType] || [])[0];
  return !!step && (hasFunction(user.role, step.fn) || (!!ap?.also_by && ap.also_by === user.name));
}

function openStep(docType, docId, row, stepIndex, user, requestedBy = user.name) {
  const d = DOCS[docType];
  const step = APPROVAL_FLOWS[docType][stepIndex];
  const alsoBy = d.alsoBy?.(row, step) || null;
  const ap = insertRow('approvals', {
    doc_type: docType, doc_id: Number(docId), doc_ref: row[d.ref] || `draft #${docId}`, stage: step.stage, title: d.title(row),
    amount: d.amount ? row[d.amount] : null, requested_by: requestedBy, requested_at: stamp(), status: 'Pending', also_by: alsoBy !== requestedBy ? alsoBy : null,
  }, user, { system: true });
  if (!(docType === 'Leave' && step.stage === 'HOD')) notifyApprovalRequest(ap, user); // a leave's HOD step goes to its HOD only
  if (ap.also_by) notify({ userNames: [ap.also_by], kind: 'approval', title: `Approval needed: ${docType} ${ap.doc_ref || ''}`, body: `${ap.title} · requested by ${requestedBy}`, link: `#/view/approvals/${ap.id}` }, user);
  return step;
}

// Whoever gives the Purchase approval as their own job (the Purchase Head). The GM, the MD and admins may give it too,
// but a PO they submit for Purchase still waits for it.
const purchaseOwn = user => !SEES_ALL_APPROVALS.includes(user.role) && hasFunction(user.role, 'po_check');

export function submitForApproval(docType, id, user) {
  const d = DOCS[docType];
  const row = getRow(d.entity, id);
  if (docType === 'Purchase Order' && row.vendor_id) {
    const v = db.prepare('SELECT name, vendor_status, blacklist_reason FROM vendors WHERE id = ?').get(row.vendor_id);
    if (v?.vendor_status === 'Blacklisted') throw new HttpError(409, `${v.name} is blacklisted (${v.blacklist_reason || 'see the vendor'}): choose another vendor`);
  }
  if (docType === 'Small Purchase' && !(Number(row.est_value) > 0)) throw new HttpError(400, 'Enter the estimated cost of the small purchase');
  if (docType === 'Purchase Order') checkPoTds(row); // Block: stops here; Warn: the approval title says which TDS is missing
  if (docType === 'TDS') markNeedsTds(row.item_id);
  if (!['Draft', 'Rejected', ...(d.submitFrom || [])].includes(row.status)) throw new HttpError(400, `Only Draft or Rejected documents can be submitted (current: ${row.status})`);
  if (docType === 'Confirmation' && !['Confirm', 'Extend probation', 'Not suitable – separate'].includes(row.recommendation)) throw new HttpError(400, 'Choose the recommendation (confirm, extend or not suitable) first');
  if (docType === 'Production Plan' && !(row.lines || []).some(l => l.order_id && Number(l.target) > 0)) throw new HttpError(400, 'Give at least one production order a target for the month');
  if (docType === 'Sales Order') {
    const miss = [];
    if (!(Number(row.order_value) > 0)) miss.push('the order value');
    if (!String(row.payment_terms || '').trim()) miss.push('the payment terms');
    if (!(Number(row.est_cost) > 0)) miss.push('the cost estimate (material, labour, travel …)');
    const open = (row.hidden_costs || []).filter(x => String(x.item || '').trim() && !x.who);
    if (open.length) miss.push(`who pays for: ${open.map(x => x.item).slice(0, 4).join(', ')}${open.length > 4 ? ` and ${open.length - 4} more` : ''}`);
    if ((row.hidden_costs || []).some(x => x.who === 'Our cost (not in price)' && !(Number(x.amount) > 0))) miss.push('the amount of each "Our cost" item');
    if (miss.length) throw new HttpError(400, `Before Finance can check the order, fill in ${miss.join('; ')}`);
  }
  if (docType !== 'Quotation' && !d.noLines && !(row.lines || []).some(l => Number(l.qty) > 0)) throw new HttpError(400, 'Add at least one line with a quantity first');
  const flow = APPROVAL_FLOWS[docType];
  if (d.settingKey && getSettings()[d.settingKey] === 'No') {
    const patch = { status: 'Approved', approved_by: `${user.name} (auto)` };
    if (d.entity === 'quotations') patch.approved_at = stamp();
    if (d.entity === 'purchase_orders') patch.approval_stage = null;
    return updateRow(d.entity, id, patch, user, { system: true });
  }
  return tx(() => {
    db.prepare("UPDATE approvals SET status = 'Rejected', comments = COALESCE(comments, 'Superseded by resubmission') WHERE doc_type = ? AND doc_id = ? AND status = 'Pending'").run(docType, Number(id));
    // the Purchase Head's own PO: submitting it is the Purchase approval, so it goes straight to Commercial
    const own = docType === 'Purchase Order' && purchaseOwn(user);
    if (own) insertRow('approvals', { doc_type: docType, doc_id: Number(id), doc_ref: row[d.ref], stage: flow[0].stage, title: d.title(row), amount: row[d.amount], requested_by: user.name, requested_at: stamp(),
      status: 'Approved', decided_by: user.name, decided_at: stamp(), comments: 'Given with the submission by the Purchase Head' }, user, { system: true });
    // a leave with no HOD (no reporting manager, no head in the department) goes straight to HR
    const step = openStep(docType, id, row, own || (docType === 'Leave' && !hodOf(row)) ? 1 : 0, user);
    const patch = { status: d.entity === 'requisitions' ? 'Submitted' : 'Pending Approval' };
    if (d.entity === 'purchase_orders') Object.assign(patch, { approval_stage: step.stage, purchase_approved_by: own ? `${user.name} (${stamp()})` : null, tech_approved_by: null, comm_approved_by: null, approved_by: null, extra_approval: null });
    if (d.noLines) Object.assign(patch, { approval_stage: step.stage, approved_by: null });
    return updateRow(d.entity, id, patch, user, { system: true });
  });
}

// POs used to have a Technical step; the ones waiting there move on to Commercial (once, at start-up).
export function migratePoSteps() {
  // Once (3 Dec 2026): draft POs made before their vendor's contact was changed take the new contact.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'po_vendor_contact_v1'").get()) {
    db.prepare(`UPDATE purchase_orders SET vendor_contact = v.contact_person, vendor_phone = COALESCE(v.phone, vendor_phone) FROM vendors v
      WHERE v.id = purchase_orders.vendor_id AND purchase_orders.status = 'Draft' AND COALESCE(purchase_orders.vendor_contact, '') = '' AND v.contact_person <> '' AND v.updated_at > purchase_orders.created_at`).run();
    db.prepare("INSERT INTO settings (key, value) VALUES ('po_vendor_contact_v1', '\"1\"')").run();
  }
  // Once (owner, 3 Dec 2026): the Account Manager gave the Purchase approval of PO 481/2026-27 by mistake. The PO was made
  // and submitted by the Purchase Head, so that approval is hers, at the time she submitted it.
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'po_481_purchase_fix'").get()) {
    const a = db.prepare(`SELECT a.id, a.doc_id, a.requested_by, a.requested_at, a.decided_by, a.decided_at FROM approvals a JOIN purchase_orders p ON p.id = a.doc_id
      JOIN users r ON r.name = a.requested_by AND r.role = 'purchase_head' JOIN users u ON u.name = a.decided_by AND u.role = 'accounts'
      WHERE a.doc_type = 'Purchase Order' AND a.stage = 'Purchase Approval' AND a.status = 'Approved' AND p.po_no = '481/2026-27' AND p.purchase_approved_by LIKE a.decided_by || ' (%'`).get();
    tx(() => {
      if (a) {
        const note = `Given by ${a.decided_by} on ${a.decided_at} by mistake and removed; the Purchase Head's submission is the Purchase approval`;
        db.prepare('UPDATE approvals SET decided_by = ?, decided_at = ?, comments = ? WHERE id = ?').run(a.requested_by, a.requested_at, note, a.id);
        db.prepare('UPDATE purchase_orders SET purchase_approved_by = ? WHERE id = ?').run(`${a.requested_by} (${a.requested_at})`, a.doc_id);
        audit('System', 'purchase_orders', a.doc_id, 'purchase approval corrected', note);
      }
      db.prepare("INSERT INTO settings (key, value) VALUES ('po_481_purchase_fix', '\"1\"')").run();
    });
  }
  const n = db.prepare("UPDATE approvals SET stage = 'Commercial' WHERE doc_type = 'Purchase Order' AND stage = 'Technical Approval' AND status = 'Pending'").run().changes;
  db.prepare("UPDATE purchase_orders SET approval_stage = 'Commercial' WHERE approval_stage = 'Technical Approval'").run();
  return n;
}

// The GM approves a PO and asks one more person (with remarks): the PO waits for that person, who gives the last approval.
function askExtra(ap, extra, comments, user) {
  const name = String(extra?.name || '').trim();
  const remarks = String(extra?.remarks || comments || '').trim();
  if (!name) throw new HttpError(400, 'Choose who else should approve');
  if (!remarks) throw new HttpError(400, 'Write the remarks: what that person should check');
  const who = db.prepare('SELECT name, role FROM users WHERE name = ? AND active = 1').get(name);
  if (!who) throw new HttpError(400, `${name} has no active login`);
  if (name === user.name) throw new HttpError(400, 'Choose somebody else: you are approving it now');
  if (!canView('approvals', who.role)) throw new HttpError(400, `${name} cannot open approvals in the CRM (Roles & Permissions)`);
  const po = getRow('purchase_orders', ap.doc_id);
  const step = APPROVAL_FLOWS['Purchase Order'].find(s => s.stage === ap.stage);
  const nx = insertRow('approvals', { doc_type: ap.doc_type, doc_id: ap.doc_id, doc_ref: ap.doc_ref, stage: EXTRA_STAGE, title: `${ap.title} · asked by ${user.name}: ${remarks}`,
    amount: ap.amount, requested_by: ap.requested_by || user.name, requested_at: stamp(), status: 'Pending', also_by: name, comments: null }, user, { system: true });
  notify({ userNames: [name], kind: 'approval', title: `Approval needed: PO ${po.po_no || ''}`, body: `${user.name} asks you to approve it too: ${remarks}`, link: `#/view/approvals/${nx.id}` }, user);
  updateRow('purchase_orders', ap.doc_id, { [step.field]: `${user.name} (${stamp()})`, approval_stage: EXTRA_STAGE, extra_approval: `Asked ${name} by ${user.name}: ${remarks}` }, user, { system: true });
}

// Accounts forwards an expense voucher instead of approving it: to the GM (no name), or to one person. That approval is
// then the last one, and Accounts pays. The person who made the voucher may forward it too: that is not an approval.
const mayGetExpense = (role, name, ap) => canView('approvals', role) && canView('expenses', role) && !WORKER_ROLES.includes(role) && name !== ap.requested_by;
// who a voucher can be forwarded to (the server knows every role's own rights, the browser only its user's)
export function forwardPeople(approvalId, user) {
  const ap = getRow('approvals', approvalId);
  if (ap.doc_type !== 'Expense' || !canApprove(ap.doc_type, 'Accounts', user, ap)) throw new HttpError(403, 'Only Accounts can forward an expense voucher');
  return db.prepare('SELECT name, role FROM users WHERE active = 1 ORDER BY name').all().filter(u => u.name !== user.name && mayGetExpense(u.role, u.name, ap));
}
export function forwardExpense(approvalId, body, user) {
  const ap = getRow('approvals', approvalId);
  if (ap.doc_type !== 'Expense') throw new HttpError(400, 'Only an expense voucher can be forwarded');
  if (ap.status !== 'Pending') throw new HttpError(400, `Already ${ap.status}`);
  if (ap.stage !== 'Accounts') throw new HttpError(400, `This voucher is already forwarded: it waits for ${ap.also_by || 'the GM'}`);
  if (!canApprove(ap.doc_type, ap.stage, user, ap)) throw new HttpError(403, 'Only Accounts can forward an expense voucher');
  const name = String(body?.name || '').trim(), remarks = String(body?.remarks || '').trim();
  if (name) {
    const who = db.prepare('SELECT name, role FROM users WHERE name = ? AND active = 1').get(name);
    if (!who) throw new HttpError(400, `${name} has no active login`);
    if (name === user.name) throw new HttpError(400, 'Choose somebody else, or approve it yourself');
    if (name === ap.requested_by) throw new HttpError(400, `${name} made this voucher; choose somebody else`);
    if (!mayGetExpense(who.role, name, ap)) throw new HttpError(400, `${name} cannot open expense vouchers in the CRM (Roles & Permissions)`);
  }
  return tx(() => {
    updateRow('approvals', ap.id, { status: 'Forwarded', decided_by: user.name, decided_at: stamp(), comments: `Forwarded to ${name || 'the GM'}${remarks ? ': ' + remarks : ''}` }, user, { system: true });
    const row = getRow('expenses', ap.doc_id), title = `${DOCS.Expense.title(row)} · forwarded by ${user.name}${remarks ? ': ' + remarks : ''}`;
    const nx = insertRow('approvals', { doc_type: 'Expense', doc_id: ap.doc_id, doc_ref: ap.doc_ref, stage: name ? EXTRA_STAGE : 'GM', title, amount: row.amount,
      requested_by: ap.requested_by || user.name, requested_at: stamp(), status: 'Pending', also_by: name || null }, user, { system: true });
    if (name) notify({ userNames: [name], kind: 'approval', title: `Approval needed: Expense ${ap.doc_ref || ''}`, body: `₹ ${Number(row.amount || 0).toLocaleString('en-IN')} · ${title}`, link: `#/view/approvals/${nx.id}` }, user);
    else notifyApprovalRequest(nx, user);
    updateRow('expenses', ap.doc_id, { approval_stage: nx.stage }, user, { system: true });
    return nx;
  });
}

export function poForExtra(approvalId, user) {
  const ap = getRow('approvals', approvalId);
  if (ap.doc_type !== 'Purchase Order' || ap.stage !== EXTRA_STAGE || !canApprove(ap.doc_type, ap.stage, user, ap)) throw new HttpError(403, 'This PO was not sent to you for approval');
  return getRow('purchase_orders', ap.doc_id);
}

// Documents decided by their own module (server/servicebill.js): DECIDE[doc type](approval, decision, comments, user).
export const DECIDE = {};
// the answer to a forwarded voucher goes to the Accounts person who forwarded it: approved = pay it now
function tellForwarder(ap, decision, comments, user) {
  if (ap.stage === 'Accounts') return;
  const f = db.prepare("SELECT decided_by FROM approvals WHERE doc_type = 'Expense' AND doc_id = ? AND status = 'Forwarded' AND id < ? ORDER BY id DESC LIMIT 1").get(ap.doc_id, ap.id);
  if (!f?.decided_by || f.decided_by === ap.requested_by) return; // the maker is told anyway
  const x = getRow('expenses', ap.doc_id);
  notify({ userNames: [f.decided_by], kind: 'decision', title: `Expense ${ap.doc_ref || ''} ${decision === 'Rejected' ? 'rejected' : x.status === 'Paid' ? 'approved, taken off the advance' : 'approved: pay it now'}`, body: `by ${user.name}${comments ? ' · ' + comments : ''}`, link: `#/view/expenses/${ap.doc_id}` }, user);
}
export function decide(approvalId, decision, comments, user, extra = null) {
  if (!['Approved', 'Rejected'].includes(decision)) throw new HttpError(400, 'Decision must be Approved or Rejected');
  const ap = getRow('approvals', approvalId);
  if (ap.status !== 'Pending') throw new HttpError(400, `Already ${ap.status}`);
  if (!canApprove(ap.doc_type, ap.stage, user, ap)) {
    const step = (APPROVAL_FLOWS[ap.doc_type] || []).find(s => s.stage === ap.stage) || (APPROVAL_FLOWS[ap.doc_type] || [])[0];
    throw new HttpError(403, `Your role is not allowed to give “${ap.stage || 'this'}” approval (${FUNCTIONS[step?.fn] || 'approval'}). An admin can allow it under Roles & Permissions.`);
  }
  const d = DOCS[ap.doc_type];
  // Maker-checker: a payment or expense is approved by someone other than the person who prepared it.
  if (d?.noLines && ap.requested_by === user.name && user.role !== 'admin') throw new HttpError(403, `You prepared this ${ap.doc_type.toLowerCase()}; someone else has to approve it`);
  if (ap.doc_type === 'Purchase Order' && ap.stage === 'Commercial' && decision === 'Approved') {
    const po = getRow('purchase_orders', ap.doc_id);
    if ((po.lines || []).some(l => Number(l.qty) > 0 && !(Number(l.rate) > 0))) throw new HttpError(400, `Open PO ${po.po_no} and enter the prices in its Commercial step before approving`);
  }
  return tx(() => {
    updateRow('approvals', approvalId, { status: decision, decided_by: user.name, decided_at: stamp(), comments: comments || ap.comments }, user, { system: true });
    if (ap.doc_type === JOURNEY_DOC) { journeyDecided(ap, decision, comments, user); return getRow('approvals', approvalId); }
    if (DECIDE[ap.doc_type]) { DECIDE[ap.doc_type](ap, decision, comments, user); notifyDecision({ ...ap, comments }, decision, true, user); return getRow('approvals', approvalId); }
    if (!d) return getRow('approvals', approvalId);
    const flow = APPROVAL_FLOWS[ap.doc_type];
    const isExtra = ap.stage === EXTRA_STAGE;
    const idx = isExtra ? flow.length - 1 : Math.max(0, flow.findIndex(s => s.stage === ap.stage));
    const step = flow[idx];
    if (decision === 'Approved' && extra?.name && ap.doc_type === 'Purchase Order' && !isExtra && idx === flow.length - 1) {
      askExtra(ap, extra, comments, user);
      return getRow('approvals', approvalId);
    }
    if (decision === 'Rejected') {
      updateRow(d.entity, ap.doc_id, { status: 'Rejected', ...(STAGED.includes(d.entity) ? { approval_stage: null } : {}) }, user, { system: true });
      if (ap.doc_type === 'Expense') tellForwarder(ap, decision, comments, user);
      notifyDecision({ ...ap, comments }, decision, true, user);
      return getRow('approvals', approvalId);
    }
    const patch = {};
    if (d.entity === 'purchase_orders' && !isExtra) patch[step.field] = `${user.name} (${stamp()})`;
    if (d.entity === 'purchase_orders' && isExtra) patch.extra_approval = `${getRow(d.entity, ap.doc_id).extra_approval || ''} · approved by ${user.name} (${stamp()})`;
    if (d.noLines) patch.approved_by = [getRow(d.entity, ap.doc_id).approved_by, `${user.name} (${ap.stage}, ${stamp()})`].filter(Boolean).join(' · ');
    // payments / expenses: the GM step only when needed, and not when the GM (or Finance Head) approved already (owner, 18 Dec 2026)
    const gmGave = ['Payment', 'Expense'].includes(ap.doc_type) && hasFunction(user.role, 'pay_final');
    const moreSteps = !isExtra && idx + 1 < flow.length && !gmGave && (!d.noLines || !['Payment', 'Expense'].includes(ap.doc_type) || gmNeeded(ap.doc_type, getRow(d.entity, ap.doc_id)));
    if (moreSteps) {
      const row = getRow(d.entity, ap.doc_id);
      // The next step is still the original requester's request, so the final decision reaches them.
      const next = openStep(ap.doc_type, ap.doc_id, row, idx + 1, user, ap.requested_by || user.name);
      patch.approval_stage = next.stage;
    } else {
      patch.status = 'Approved';
      // A revised PO with material already in: back to partly received (or closed when everything is in).
      if (d.entity === 'purchase_orders') {
        const lines = (getRow(d.entity, ap.doc_id).lines || []).filter(l => Number(l.qty) > 0);
        if (lines.some(l => Number(l.received) > 0)) patch.status = lines.every(l => Number(l.received) >= Number(l.qty) - 1e-9) ? 'Closed' : 'Partially Received';
      }
      if (STAGED.includes(d.entity)) patch.approval_stage = null;
      if (d.entity !== 'purchase_orders' && !d.noLines) patch.approved_by = user.name;
      if (d.entity === 'quotations' || d.entity === 'requisitions') patch.approved_at = stamp();
    }
    updateRow(d.entity, ap.doc_id, patch, user, { system: true });
    if (d.entity === 'expenses' && patch.status === 'Approved') {
      settleApproved(ap.doc_id, user); // paid from the person's advance: settled now
      // approved by Accounts alone (any amount): the GM is told, so he sees every voucher (owner, 18 Dec 2026)
      if (!hasFunction(user.role, 'pay_final')) {
        const x = getRow('expenses', ap.doc_id);
        notify({ fn: 'pay_final', kind: 'expense', title: `Expense approved by ${isExtra ? user.name : 'Accounts'}: ${x.voucher_no || ap.doc_ref || ''}`, body: [`₹ ${Number(x.amount || 0).toLocaleString('en-IN')}`, `${x.category || ''}: ${x.payee || ''}`, x.project_id_label, `asked by ${ap.requested_by || ''}`, `approved by ${user.name}`].filter(Boolean).join(' · '), link: `#/view/expenses/${ap.doc_id}` }, user);
      }
    }
    if (ap.doc_type === 'Expense') tellForwarder(ap, decision, comments, user);
    notifyDecision({ ...ap, comments }, decision, !moreSteps, user);
    return getRow('approvals', approvalId);
  });
}

// Approved requisition → draft PO for the chosen vendor (lines carry over with item prices).
export function requisitionToPO(id, body, user) {
  const r = getRow('requisitions', id);
  if (r.status !== 'Approved') throw new HttpError(400, 'Only an approved requisition can be converted to a PO');
  if (!body?.vendor_id) throw new HttpError(400, 'Choose a vendor');
  const itemStmt = db.prepare('SELECT name, code, hsn, rate, gst_rate, uom FROM items WHERE id = ?');
  const lines = (r.lines || []).filter(l => Number(l.qty) > 0).map(l => {
    const it = l.item_id ? itemStmt.get(l.item_id) : null;
    return {
      item_id: l.item_id || null, description: l.description || it?.name || '', hsn: it?.hsn || '', spec: l.spec || '',
      qty: Number(l.qty), uom: l.uom || it?.uom || 'Nos', rate: it?.rate || 0, gst: it?.gst_rate ?? 18,
      ...(l.bom_item_id ? { bom_item_id: l.bom_item_id } : {}), ...(l.bom_id ? { bom_id: l.bom_id } : {}), ...(l.project_id ? { project_id: l.project_id } : {}), ...(l.site ? { site: l.site } : {}),
      ...(l.split?.length ? { split: l.split.map(s => ({ ...s })) } : {}),
    };
  });
  return tx(() => {
    const po = insertRow('purchase_orders', {
      vendor_id: Number(body.vendor_id), project_id: r.project_id, project_note: r.project_id ? undefined : r.project_name || undefined, requisition_id: r.id, bom_id: r.bom_id || null, lines, status: 'Draft', prepared_by: user.name,
    }, user, { system: true });
    updateRow('requisitions', id, { status: 'Converted to PO' }, user, { system: true });
    notifyNew('purchase_orders', po, user);
    return po;
  });
}

export function quotationFromEnquiry(enquiryId, user) {
  const e = getRow('enquiries', enquiryId);
  const s = getSettings();
  const cust = e.customer_id ? getRow('customers', e.customer_id) : null;
  const toAddress = [e.client_name, e.hospital_name || cust?.name, cust?.address, [e.place, e.state, e.pin_code].filter(Boolean).join(', ')].filter(Boolean).join('\n');
  return tx(() => {
    const q = insertRow('quotations', {
      enquiry_id: e.id, customer_id: e.customer_id, to_address: toAddress, subject: s.default_subject,
      status: 'Draft', gst_rate: 18, discount_pct: 0, prepared_by: user.name,
      data: { rooms: [], lines: [], optionals: [], terms: s.terms, client_scope: s.client_scope, scope_matrix: s.scope_matrix, letter_intro: s.letter_intro, boq_title: 'WIESPL ESTIMATE FOR LAMINAR AIR FLOW, CONTROL PANEL WITH MODULAR OT - PPGL' },
    }, user, { system: true });
    if (['New', '', null].includes(e.status)) db.prepare("UPDATE enquiries SET status = 'In Process' WHERE id = ?").run(e.id);
    return q;
  });
}

export function reviseQuotation(id, user) {
  const q = getRow('quotations', id);
  const base = q.quote_no.replace(/-R\d+$/, '');
  const maxRev = db.prepare("SELECT MAX(revision) m FROM quotations WHERE quote_no = ? OR quote_no LIKE ?").get(base, `${base}-R%`).m || 0;
  return tx(() => {
    const copy = insertRow('quotations', {
      enquiry_id: q.enquiry_id, customer_id: q.customer_id, to_address: q.to_address, subject: q.subject, date: new Date().toLocaleString('sv-SE').slice(0, 10),
      gst_rate: q.gst_rate, discount_pct: q.discount_pct, data: q.data, status: 'Draft', prepared_by: user.name,
      revision: maxRev + 1, quote_no: `${base}-R${maxRev + 1}`,
    }, user, { system: true });
    if (!['Won', 'Lost'].includes(q.status)) updateRow('quotations', id, { status: 'Superseded' }, user, { system: true });
    return copy;
  });
}

export function convertToSalesOrder(id, body, user) {
  const q = getRow('quotations', id);
  if (!['Approved', 'Sent', 'Won'].includes(q.status)) throw new HttpError(400, 'Quotation must be Approved or Sent before converting to a Sales Order');
  if (!q.customer_id) throw new HttpError(400, 'Link the quotation to a customer first');
  const existing = db.prepare('SELECT id FROM sales_orders WHERE quotation_id = ?').get(q.id);
  if (existing) throw new HttpError(409, 'A Sales Order already exists for this quotation');
  return tx(() => {
    const so = insertRow('sales_orders', {
      customer_id: q.customer_id, quotation_id: q.id, enquiry_id: q.enquiry_id,
      client_po_no: body?.client_po_no || null, client_po_date: body?.client_po_date || null,
      order_value: q.basic_total, gst_rate: q.gst_rate, status: 'Draft',
    }, user, { system: true });
    updateRow('quotations', id, { status: 'Won' }, user, { system: true });
    return so;
  });
}

export function projectFromSalesOrder(soId, user) {
  const so = getRow('sales_orders', soId);
  const cust = getRow('customers', so.customer_id);
  return insertRow('projects', {
    name: `${cust.name}${cust.place ? ' - ' + cust.place : ''}`, customer_id: so.customer_id, sales_order_id: so.id,
    site_address: cust.address, start_date: new Date().toLocaleString('sv-SE').slice(0, 10), stage: 'Drawing Preparation', status: 'Active', progress: 0,
  }, user, { system: true });
}

// Commercial step of a PO: prices, GST, payment terms and the payment schedule (due dates) are entered here,
// while the PO waits for this step. Approving the step then makes the PO Approved.
export function poCommercial(id, body, user) {
  const po = getRow('purchase_orders', id);
  if (po.status !== 'Pending Approval' || po.approval_stage !== 'Commercial') throw new HttpError(400, 'Prices and payment terms are entered when the PO is at the Commercial step');
  if (!canApprove('Purchase Order', 'Commercial', user)) throw new HttpError(403, 'Your role is not allowed to do the commercial step of POs');
  const lines = (po.lines || []).map((l, i) => {
    const c = (body?.lines || [])[i];
    if (!c) return l;
    return { ...l, ...(c.rate !== undefined && c.rate !== '' ? { rate: Number(c.rate) } : {}), ...(c.gst !== undefined && c.gst !== '' ? { gst: Number(c.gst) } : {}) };
  });
  const patch = { lines };
  for (const k of ['term_advance', 'term_balance', 'term_delivery', 'term_freight', 'term_validity', 'quotation_ref', 'remarks',
    'freight_charges', 'packing_charges', 'installation_charges', 'transport_charges', 'other_charges', 'other_charges_label', 'charges_gst']) if (body?.[k] !== undefined) patch[k] = body[k];
  if (Array.isArray(body?.payment_schedule)) patch.payment_schedule = body.payment_schedule.filter(p => p.due_date || p.amount || p.percent || p.description || p.trigger === 'After inward (GRN)');
  return updateRow('purchase_orders', id, patch, user, { system: true });
}

// An approved / sent / partly received PO changes only through Revise: back to Draft as the next revision, then the
// approvals again. Material already received stays on its lines; after approval the PO is "Partially Received" again.
export function revisePO(id, user) {
  const po = getRow('purchase_orders', id);
  if (!['Approved', 'Sent', 'Partially Received'].includes(po.status)) throw new HttpError(400, `Only an approved, sent or partly received PO is revised (this one is ${po.status})`);
  return tx(() => {
    db.prepare("UPDATE approvals SET status = 'Rejected', comments = COALESCE(comments, 'Superseded by revision') WHERE doc_type = 'Purchase Order' AND doc_id = ? AND status = 'Pending'").run(Number(id));
    const out = updateRow('purchase_orders', po.id, { status: 'Draft', revision: (Number(po.revision) || 0) + 1, approval_stage: null, approved_by: null,
      purchase_approved_by: null, tech_approved_by: null, comm_approved_by: null, extra_approval: null }, user, { system: true });
    audit(user.name, 'purchase_orders', po.id, `revised to Rev. ${out.revision}`, `was ${po.status}, total ${po.total}`);
    return out;
  });
}

// A document waiting for approval may still be changed until the next step decides (owner, 17-18 Dec 2026): by the person
// who sent it (or made it), by the Purchase Head for a PO, and by admins. The step stays where it is; its amount and
// title follow the change, the approvers are told and the change is in the history.
export const WAITING = ['Pending Approval', 'Submitted'];
const FLOW_KEYS = ['status', 'approval_stage', 'purchase_approved_by', 'tech_approved_by', 'comm_approved_by', 'approved_by', 'approved_at', 'extra_approval', 'revision', 'paid_by', 'issued_by', 'service_approval'];
const typesOf = entity => Object.keys(DOCS).filter(t => DOCS[t].entity === entity);
const openApprovals = (entity, id) => { const t = typesOf(entity); return t.length ? db.prepare(`SELECT * FROM approvals WHERE doc_id = ? AND status = 'Pending' AND doc_type IN (${t.map(() => '?').join(', ')})`).all(Number(id), ...t) : []; };
export function mayEditWaiting(entity, row, user) {
  if (!row || !WAITING.includes(row.status) || !typesOf(entity).length || !canWrite(entity, user.role)) return false;
  const open = openApprovals(entity, row.id);
  if (!open.length) return false;
  if (user.role === 'admin' || (entity === 'purchase_orders' && hasFunction(user.role, 'po_check'))) return true;
  return [row.created_by, row.requested_by, ...open.map(a => a.requested_by)].includes(user.name);
}
export function editWaiting(entity, id, body, user) {
  const before = getRow(entity, id);
  if (!mayEditWaiting(entity, before, user)) throw new HttpError(409, `This document is ${before.status} and locked.`);
  const patch = { ...(body || {}) };
  for (const k of FLOW_KEYS) delete patch[k];
  for (const t of typesOf(entity)) delete patch[DOCS[t].ref];
  return tx(() => {
    const row = updateRow(entity, id, patch, user);
    for (const ap of openApprovals(entity, id)) {
      const d = DOCS[ap.doc_type], amt = d.amount ? row[d.amount] ?? null : ap.amount;
      const title = ap.stage === EXTRA_STAGE ? ap.title : d.title(row);
      db.prepare('UPDATE approvals SET amount = ?, title = ? WHERE id = ?').run(amt, title, ap.id);
      const step = APPROVAL_FLOWS[ap.doc_type].find(s => s.stage === ap.stage);
      const was = d.amount ? before[d.amount] : null, changed = d.amount && Number(was) !== Number(amt) ? ` · amount ${was} → ${amt}` : '';
      notify({ fn: ap.also_by ? undefined : step?.fn, userNames: [ap.also_by].filter(Boolean), kind: 'approval', title: `${ap.doc_type} ${row[d.ref] || ap.doc_ref || ''} changed while waiting for your approval`,
        body: `Changed by ${user.name} at the ${ap.stage} step${changed}`, link: `#/view/approvals/${ap.id}` }, user);
    }
    audit(user.name, entity, row.id, `changed while waiting at ${before.approval_stage || 'approval'}`, Object.keys(patch).slice(0, 12).join(', '));
    return row;
  });
}
export const docTitle = (type, row) => DOCS[type]?.title(row) || null;
