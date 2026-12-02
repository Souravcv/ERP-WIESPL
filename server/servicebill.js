// The invoice of a complaint (owner, 2 Dec 2026): the service person adds the material and the charges on the complaint,
// the CRM prices the material from the store value + the company % for service, the proforma goes for approval, and only
// then to the client by email or WhatsApp. The store value itself is shown only to who approves (or may see prices).
import { db, tx, audit, getSettings } from './db.js';
import { getRow, insertRow, updateRow, HttpError } from './crud.js';
import { canWrite, canView, hasFunction } from '../public/js/schema.js';
import { notifyApprovalRequest } from './notify.js';
import { DECIDE } from './workflows.js';
import { customerFor, isServiceInvoice } from './service.js';
import { clientMatcher } from './clientimport.js';

const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
const stamp = () => new Date().toLocaleString('sv-SE').slice(0, 16);
const today = () => new Date().toLocaleString('sv-SE').slice(0, 10);
const DOC = 'Service Invoice', TERMS = 'Payment should be 100% advance with P.O.';
const arr = v => { try { const x = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(x) ? x : []; } catch { return []; } };
const mayApprove = u => hasFunction(u.role, 'service_invoice_ok');
const mayMake = u => canWrite('service_tickets', u.role) || canWrite('costing_sheets', u.role);
const seesCost = u => mayApprove(u) || hasFunction(u.role, 'see_stock_value');
const defaultMargin = () => Number(getSettings().service_margin_pct ?? 30) || 0;

export function migrateServiceBills() {
  db.exec(`CREATE TABLE IF NOT EXISTS service_bills (invoice_id INTEGER PRIMARY KEY, ticket_id INTEGER NOT NULL, margin_pct REAL NOT NULL, lines TEXT NOT NULL, charges TEXT, by_user TEXT, at TEXT)`);
}

// The price of one store item for a client: store value + company %.
const itemOf = id => db.prepare('SELECT id, code, name, uom, hsn, gst_rate, rate FROM items WHERE id = ?').get(Number(id) || 0);
export function itemPrice(id, user) {
  if (!mayMake(user) && !mayApprove(user)) throw new HttpError(403, 'No permission');
  const it = itemOf(id);
  if (!it) throw new HttpError(404, 'Item not found');
  return { id: it.id, name: it.name, uom: it.uom || 'Nos', gst: it.gst_rate ?? 18, rate: it.rate > 0 ? r2(it.rate * (1 + defaultMargin() / 100)) : null, ...(seesCost(user) ? { cost: it.rate || 0 } : {}) };
}

export function ticketBills(ticketId, user) {
  if (!canView('service_tickets', user.role) && !mayApprove(user)) throw new HttpError(403, 'No access to service');
  const t = getRow('service_tickets', ticketId), c = t.customer_id ? db.prepare('SELECT id, name, state, address, email, phone FROM customers WHERE id = ?').get(t.customer_id) : null;
  const bills = db.prepare("SELECT id FROM invoices WHERE ticket_id = ? AND type = 'Proforma Invoice' ORDER BY id DESC").all(t.id).map(x => {
    const i = getRow('invoices', x.id), b = db.prepare('SELECT * FROM service_bills WHERE invoice_id = ?').get(i.id);
    const ap = db.prepare('SELECT id, status, requested_by, decided_by, decided_at, comments FROM approvals WHERE doc_type = ? AND doc_id = ? ORDER BY id DESC LIMIT 1').get(DOC, i.id);
    const lines = b ? arr(b.lines) : null, cost = lines ? r2(lines.reduce((s, l) => s + l.qty * (l.cost || 0), 0)) : null, sell = lines ? r2(lines.filter(l => l.item_id).reduce((s, l) => s + l.qty * l.rate, 0)) : null;
    return { id: i.id, no: i.invoice_no, date: i.date, status: i.status, approval: i.service_approval || null, ap, subtotal: i.subtotal, tax: i.tax, total: i.total, received: i.received, sent: i.sent_to_client, notes: i.notes,
      customer: i.customer_id_label, shown: (i.lines || []).map(l => ({ description: l.description, qty: l.qty, uom: l.uom, rate: l.rate, gst: l.gst })),
      lines: lines?.map(l => ({ ...l, cost: seesCost(user) ? l.cost : undefined })), charges: b ? arr(b.charges) : [],
      ...(b && seesCost(user) ? { margin_pct: b.margin_pct, cost, material: sell } : {}),
      may: { edit: !!b && i.status === 'Draft' && (mayMake(user) || mayApprove(user)), submit: i.status === 'Draft' && i.service_approval !== 'Pending Approval' && mayMake(user), send: i.service_approval === 'Approved' && i.status !== 'Cancelled' && mayMake(user),
        decide: i.service_approval === 'Pending Approval' && mayApprove(user) ? ap?.id : null } };
  });
  return { ticket: { id: t.id, no: t.ticket_no, hospital: t.hospital, city: t.city, cover: t.cover }, customer: c, bills, terms: TERMS,
    may: { make: mayMake(user), approve: mayApprove(user) }, ...(mayApprove(user) ? { margin_pct: defaultMargin() } : {}) };
}

// body: { invoice_id?, lines: [{ item_id, qty, rate? } | { description, qty, uom, rate }], charges: [{ what, amount }], margin_pct?, terms, submit }
export function saveBill(ticketId, body, user) {
  if (!mayMake(user) && !mayApprove(user)) throw new HttpError(403, 'No permission to make service invoices');
  const t = getRow('service_tickets', ticketId), boss = mayApprove(user);
  const old = body?.invoice_id ? db.prepare('SELECT * FROM service_bills WHERE invoice_id = ? AND ticket_id = ?').get(Number(body.invoice_id), t.id) : null, inv = old && getRow('invoices', old.invoice_id);
  if (body?.invoice_id && !old) throw new HttpError(404, 'This invoice is not of this complaint');
  if (inv && inv.status !== 'Draft') throw new HttpError(409, `${inv.invoice_no} is ${inv.status.toLowerCase()}: make a new one`);
  const margin = boss && body.margin_pct !== '' && body.margin_pct != null ? Number(body.margin_pct) : old?.margin_pct ?? defaultMargin();
  if (!(margin >= 0 && margin <= 500)) throw new HttpError(400, 'The company % is not right');
  const lines = [];
  for (const l of Array.isArray(body?.lines) ? body.lines : []) {
    const qty = Number(l.qty);
    if (!l.item_id && !String(l.description || '').trim()) continue;
    const it = l.item_id ? itemOf(l.item_id) : null, name = it ? it.name : String(l.description).trim().slice(0, 300);
    if (l.item_id && !it) throw new HttpError(400, 'A chosen item is not in the store list any more');
    if (!(qty > 0)) throw new HttpError(400, `Enter the quantity of ${name}`);
    const cost = it?.rate > 0 ? it.rate : 0, auto = cost ? r2(cost * (1 + margin / 100)) : 0, typed = Number(l.rate) > 0 ? r2(l.rate) : 0;
    // a price from the store stays as it is worked out; only who approves may change it
    const rate = cost ? (boss && typed ? typed : auto) : typed;
    if (!(rate > 0)) throw new HttpError(400, `${name} has no price in the store: type the price for the client`);
    lines.push({ item_id: it?.id || null, name, qty, uom: it?.uom || String(l.uom || 'Nos').slice(0, 20), hsn: it?.hsn || '', gst: it?.gst_rate ?? 18, cost, auto, rate });
  }
  const charges = (Array.isArray(body?.charges) ? body.charges : []).map(c => ({ what: String(c.what || '').trim().slice(0, 120), amount: r2(c.amount) })).filter(c => c.amount > 0).map(c => ({ what: c.what || 'Service charges', amount: c.amount }));
  if (!lines.length && !charges.length) throw new HttpError(400, 'Add the material used or the service charges first');
  return tx(() => {
    const customer_id = t.customer_id || clientMatcher()(t.hospital, t.city)?.id || customerFor(t.hospital, { city: t.city, contact: t.contact_person, phone: t.contact_no }, user), c = getRow('customers', customer_id);
    const row = { customer_id, place_of_supply: c.state || 'Maharashtra', date: today(), notes: String(body.terms ?? inv?.notes ?? TERMS).trim().slice(0, 1000), milestone: `Service, complaint ${t.ticket_no}`,
      lines: [...lines.map(l => ({ description: l.name, hsn: l.hsn, qty: l.qty, uom: l.uom, rate: l.rate, gst: l.gst })), ...charges.map(x => ({ description: x.what, hsn: '9987', qty: 1, uom: 'Lot', rate: x.amount, gst: 18 }))] };
    const out = inv ? updateRow('invoices', inv.id, { ...row, service_approval: null }, user, { system: true }) : insertRow('invoices', { ...row, type: 'Proforma Invoice', status: 'Draft', ticket_id: t.id }, user, { system: true });
    db.prepare('INSERT INTO service_bills (invoice_id, ticket_id, margin_pct, lines, charges, by_user, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(invoice_id) DO UPDATE SET margin_pct = excluded.margin_pct, lines = excluded.lines, charges = excluded.charges, by_user = excluded.by_user, at = excluded.at')
      .run(out.id, t.id, margin, JSON.stringify(lines), JSON.stringify(charges), user.name, stamp());
    updateRow('service_tickets', t.id, { invoice_id: out.id, charges: out.total, ...(t.customer_id ? {} : { customer_id }) }, user, { system: true });
    audit(user.name, 'service_tickets', t.id, inv ? 'invoice changed' : 'invoice made', `${out.invoice_no} ₹ ${out.total}`);
    // what waits for approval stays waiting when the approver corrects it; the service person sends it again
    const waiting = db.prepare("SELECT requested_by FROM approvals WHERE doc_type = ? AND doc_id = ? AND status = 'Pending'").get(DOC, out.id);
    if (body.submit || waiting) submitBill(out.id, user, waiting && boss ? waiting.requested_by : user.name);
    return { id: out.id, invoice_no: out.invoice_no, total: out.total };
  });
}

export function submitBill(invoiceId, user, by = user.name) {
  const inv = getRow('invoices', invoiceId);
  if (!isServiceInvoice(inv)) throw new HttpError(400, 'This is not a service proforma');
  if (!mayMake(user) && !mayApprove(user) && !canWrite('invoices', user.role)) throw new HttpError(403, 'No permission');
  if (inv.status !== 'Draft') throw new HttpError(409, `${inv.invoice_no} is already ${inv.status.toLowerCase()}`);
  if (!(inv.total > 0)) throw new HttpError(400, 'The invoice has no amount');
  return tx(() => {
    db.prepare("UPDATE approvals SET status = 'Rejected', comments = COALESCE(comments, 'Sent again after a change') WHERE doc_type = ? AND doc_id = ? AND status = 'Pending'").run(DOC, inv.id);
    const ap = insertRow('approvals', { doc_type: DOC, doc_id: inv.id, doc_ref: inv.invoice_no, stage: 'Approval', title: `${inv.customer_id_label || ''}: ${inv.milestone || 'service'}`, amount: inv.total, requested_by: by, requested_at: stamp(), status: 'Pending' }, user, { system: true });
    updateRow('invoices', inv.id, { service_approval: 'Pending Approval' }, user, { system: true });
    notifyApprovalRequest(ap, user);
    audit(user.name, 'invoices', inv.id, 'sent for approval', inv.invoice_no);
    return { ok: true, approval_id: ap.id };
  });
}

// Approved: the proforma is issued and may go to the client. Rejected: back to the service person with the remarks.
DECIDE[DOC] = (ap, decision, comments, user) => {
  if (ap.requested_by === user.name && user.role !== 'admin') throw new HttpError(403, 'You made this invoice; someone else has to approve it');
  const inv = getRow('invoices', ap.doc_id);
  if (inv.status !== 'Draft') throw new HttpError(409, `${inv.invoice_no} is already ${inv.status.toLowerCase()}`);
  if (decision === 'Rejected') return updateRow('invoices', inv.id, { service_approval: 'Rejected' }, user, { system: true });
  const days = db.prepare('SELECT credit_days FROM customers WHERE id = ?').get(inv.customer_id)?.credit_days ?? 30, due = new Date(Date.parse(today()) + days * 864e5).toISOString().slice(0, 10);
  updateRow('invoices', inv.id, { service_approval: 'Approved', status: 'Issued', issued_by: `${user.name} (${stamp()})`, ...(inv.due_date ? {} : { due_date: due }) }, user, { system: true });
};

// A service proforma is changed on its complaint, not while it waits, and not after it is approved.
export function guardInvoice(id, deleting) {
  const inv = db.prepare('SELECT invoice_no, service_approval FROM invoices WHERE id = ?').get(Number(id));
  if (inv?.service_approval === 'Pending Approval') throw new HttpError(409, `${inv.invoice_no} waits for approval: the approver decides it first`);
  if (!deleting && db.prepare('SELECT 1 FROM service_bills WHERE invoice_id = ?').get(Number(id))) throw new HttpError(409, 'This proforma is made on the complaint: change it there');
}
export function invoiceDeleted(id) {
  db.prepare('DELETE FROM service_bills WHERE invoice_id = ?').run(Number(id));
  db.prepare('UPDATE service_tickets SET invoice_id = NULL, charges = NULL WHERE invoice_id = ?').run(Number(id));
}
