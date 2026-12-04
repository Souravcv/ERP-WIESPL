// What happened to every requisition (owner, 4 Dec 2026: the GM and others saw only "pending"): waiting for approval,
// approved without a PO, ordered (on which PO), received, or closed / rejected by whom.
// A PO belongs to a requisition when it was made from it or linked here. Purchase often makes the PO by hand; then the
// same store item on a PO of the next 60 days counts as "probably ordered", oldest requisition first, each PO quantity once.
import { db, tx, audit } from './db.js';
import { getRow, updateRow, HttpError } from './crud.js';
import { canApprove } from './workflows.js';
import { canView } from '../public/js/schema.js';

const r3 = n => Math.round((Number(n) || 0) * 1000) / 1000;
const arr = v => { try { const x = typeof v === 'string' ? JSON.parse(v || '[]') : v; return Array.isArray(x) ? x : []; } catch { return []; } };
const today = () => new Date().toLocaleString('sv-SE').slice(0, 10);
const stamp = () => new Date().toLocaleString('sv-SE').slice(0, 16);
const days = (a, b) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 864e5));
const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
const WINDOW = 60;
const DEAD = new Set(['Rejected', 'Cancelled', 'Archived (old)']);
export const STAGES = ['Not sent yet', 'Waiting for approval', 'Approved, no PO yet', 'Ordered', 'Received', 'Rejected', 'Closed'];

function build() {
  const reqs = db.prepare('SELECT r.*, p.name project FROM requisitions r LEFT JOIN projects p ON p.id = r.project_id ORDER BY r.date, r.id').all();
  const pos = db.prepare('SELECT id, po_no, date, status, approval_stage, requisition_id, delivery_date, lines FROM purchase_orders').all().filter(p => !DEAD.has(p.status))
    .map(p => ({ ...p, lines: arr(p.lines).filter(l => Number(l.qty) > 0).map(l => ({ item: Number(l.item_id) || null, name: norm(l.description), qty: Number(l.qty), left: Number(l.qty), received: Number(l.received) || 0 })) }));
  const aps = new Map();
  for (const a of db.prepare("SELECT * FROM approvals WHERE doc_type = 'Requisition' ORDER BY id").all()) aps.set(a.doc_id, a); // the last one counts
  const items = new Map(db.prepare('SELECT id, code, name FROM items').all().map(i => [i.id, i]));
  const out = reqs.map(r => {
    const links = new Set([...arr(r.po_links).map(Number), ...pos.filter(p => p.requisition_id === r.id).map(p => p.id)]);
    return { r, links, lines: arr(r.lines).filter(l => Number(l.qty) > 0 || l.description || l.item_id).map(l => {
      const item = Number(l.item_id) || null, it = items.get(item);
      return { item, name: norm(l.description), text: [l.description || it?.name || '', l.spec].filter(Boolean).join(' · '), code: it?.code || null, qty: Number(l.qty) || 0, uom: l.uom || '', site: l.site || '', ordered: 0, received: 0, pos: [] };
    }) };
  });
  const take = (l, p, sure) => {
    for (const x of p.lines) {
      const need = r3(l.qty - l.ordered);
      if (!(need > 0)) return;
      if (!(x.left > 0) || !(l.item && x.item ? l.item === x.item : sure && l.name && l.name === x.name)) continue;
      const q = Math.min(need, x.left), got = Math.min(q, Math.max(0, x.received - (x.qty - x.left)));
      x.left = r3(x.left - q); l.ordered = r3(l.ordered + q); l.received = r3(l.received + got);
      l.pos.push({ id: p.id, po_no: p.po_no, date: p.date, status: p.status, qty: q, received: r3(got), sure });
    }
  };
  // linked POs first, so that a guess never takes what belongs to another requisition
  for (const o of out) for (const p of pos) if (o.links.has(p.id)) for (const l of o.lines) take(l, p, true);
  const linked = new Set(out.flatMap(o => [...o.links]));
  for (const o of out) {
    if (['Draft', 'Rejected', 'Closed'].includes(o.r.status)) continue;
    for (const p of pos) if (!linked.has(p.id) && p.date >= o.r.date && days(o.r.date, p.date) <= WINDOW) for (const l of o.lines) take(l, p, false);
  }
  const t = today();
  return out.map(({ r, links, lines }) => {
    const ap = aps.get(r.id), n = lines.length;
    const ordered = lines.filter(l => l.qty > 0 && l.ordered >= l.qty - 1e-9).length, received = lines.filter(l => l.qty > 0 && l.received >= l.qty - 1e-9).length, some = lines.some(l => l.ordered > 0);
    const poList = [...new Map(lines.flatMap(l => l.pos).map(p => [p.id, { id: p.id, po_no: p.po_no, date: p.date, status: p.status, sure: p.sure }])).values()];
    for (const id of links) if (!poList.some(p => p.id === id)) { const p = pos.find(x => x.id === id); if (p) poList.push({ id, po_no: p.po_no, date: p.date, status: p.status, sure: true }); }
    const sure = links.size > 0, po = poList.map(p => p.po_no || `draft #${p.id}`).join(', ');
    const since = String(ap?.requested_at || r.date || '').slice(0, 10), wait = since ? days(since, t) : 0;
    let stage, text;
    if (r.status === 'Draft') { stage = 'Not sent yet'; text = 'Draft: not sent to Purchase yet'; }
    else if (r.status === 'Rejected') { stage = 'Rejected'; text = `Rejected${ap?.decided_by ? ` by ${ap.decided_by}` : ''}${ap?.comments ? `: ${ap.comments}` : ''}`; }
    else if (r.status === 'Closed') { stage = 'Closed'; text = r.decision_note || 'Closed'; }
    else if (n && received === n) { stage = 'Received'; text = `All ${n} item(s) received on PO ${po}`; }
    else if (r.status === 'Submitted') { stage = 'Waiting for approval'; text = `Waiting for approval by the Purchase Head for ${wait} day(s)`; }
    else if (sure || some || r.status === 'Converted to PO') { stage = 'Ordered'; text = `${ordered} of ${n} item(s) ordered${po ? ` on PO ${po}` : ''}, ${received} received`; }
    else { stage = 'Approved, no PO yet'; text = `Approved by ${r.approved_by || ap?.decided_by || ''}${r.approved_at ? ` on ${r.approved_at}` : ''}. No PO yet`; }
    if (stage === 'Waiting for approval' && some) text += `. ${lines.filter(l => l.ordered > 0).length} of ${n} item(s) ${sure ? 'are' : 'are probably already'} on PO ${po}`;
    return { id: r.id, req_no: r.req_no, date: r.date, required_by: r.required_by, project: r.project || r.project_name || '', requested_by: r.requested_by, department: r.department, status: r.status,
      stage, text, waiting_days: stage === 'Waiting for approval' ? wait : null, late: !!(r.required_by && r.required_by < t && !['Received', 'Rejected', 'Closed'].includes(stage)),
      items: n, ordered, received, pos: poList, sure, approved_by: r.approved_by, approved_at: r.approved_at, decision_note: r.decision_note, approval_id: ap?.status === 'Pending' ? ap.id : null, approval: ap || null, lines };
  });
}

const mayView = user => { if (!canView('requisitions', user.role)) throw new HttpError(403, 'No access to requisitions'); };
// Whoever may approve requisitions (Purchase Head, GM, MD, administrators) decides here too.
const mayDecide = user => canApprove('Requisition', 'Purchase Head', user);
const seen = (o, user) => {
  const { approval, ...x } = o, buys = canView('purchase_orders', user.role);
  return { ...x, may_decide: mayDecide(user) && !['Received', 'Rejected', 'Closed', 'Not sent yet'].includes(x.stage), open_po: buys };
};

export function track(user) {
  mayView(user);
  return build().reverse().map(o => seen(o, user));
}
export function trackOne(id, user) {
  mayView(user);
  const o = build().find(x => x.id === Number(id));
  if (!o) throw new HttpError(404, 'Requisition not found');
  const ap = o.approval, steps = [];
  const r = getRow('requisitions', id);
  steps.push({ what: 'Made', who: r.requested_by || r.created_by, at: r.created_at || r.date, done: true });
  if (ap) steps.push({ what: 'Sent for approval', who: ap.requested_by, at: ap.requested_at, done: true });
  if (ap?.status === 'Approved' || r.approved_by) steps.push({ what: 'Approved', who: ap?.decided_by || r.approved_by, at: ap?.decided_at || r.approved_at, note: ap?.comments, done: true });
  else if (ap?.status === 'Rejected') steps.push({ what: o.stage === 'Closed' ? 'Closed' : 'Rejected', who: ap.decided_by, at: ap.decided_at, note: ap.comments, done: true, bad: true });
  else if (r.status !== 'Draft') steps.push({ what: 'Approval by the Purchase Head', note: o.waiting_days != null ? `waiting for ${o.waiting_days} day(s)` : null, done: false });
  if (!['Rejected', 'Closed'].includes(o.stage)) {
    steps.push({ what: 'On a PO', note: o.pos.length ? `${o.ordered} of ${o.items} item(s)` : null, done: o.items > 0 && o.ordered === o.items });
    steps.push({ what: 'Received in the store', note: o.ordered ? `${o.received} of ${o.items} item(s)` : null, done: o.items > 0 && o.received === o.items });
  } else if (o.stage === 'Closed' && ap?.status !== 'Rejected') steps.push({ what: 'Closed', note: o.decision_note, done: true, bad: true });
  return { ...seen(o, user), steps };
}

// action 'ordered': the material is already on these POs (made by hand); 'close': it is not needed any more.
export function settle(id, body = {}, user) {
  mayView(user);
  if (!mayDecide(user)) throw new HttpError(403, 'Only those who approve requisitions can decide this');
  const r = getRow('requisitions', id), note = String(body.note || '').trim().slice(0, 300);
  if (!['Submitted', 'Approved', 'Converted to PO'].includes(r.status)) throw new HttpError(409, `${r.req_no} is ${r.status}`);
  let patch, what;
  if (body.action === 'ordered') {
    const ids = [...new Set((body.po_ids || []).map(Number))];
    if (!ids.length) throw new HttpError(400, 'Choose the PO the material is on');
    const pos = ids.map(x => db.prepare('SELECT id, po_no, status FROM purchase_orders WHERE id = ?').get(x));
    if (pos.some(p => !p || DEAD.has(p.status))) throw new HttpError(400, 'One of these POs is cancelled or does not exist');
    what = `Already ordered on PO ${pos.map(p => p.po_no || `draft #${p.id}`).join(', ')}`;
    patch = { status: 'Converted to PO', po_links: [...new Set([...arr(r.po_links).map(Number), ...ids])], ...(r.approved_by ? {} : { approved_by: user.name, approved_at: stamp() }) };
  } else if (body.action === 'close') {
    if (!note) throw new HttpError(400, 'Write why it is closed');
    what = 'Closed'; patch = { status: 'Closed' };
  } else throw new HttpError(400, 'Unknown decision');
  const text = `${what} – ${user.name}, ${stamp()}${note ? `: ${note}` : ''}`;
  return tx(() => {
    for (const a of db.prepare("SELECT id FROM approvals WHERE doc_type = 'Requisition' AND doc_id = ? AND status = 'Pending'").all(r.id)) {
      updateRow('approvals', a.id, { status: body.action === 'close' ? 'Rejected' : 'Approved', decided_by: user.name, decided_at: stamp(), comments: [what, note].filter(Boolean).join(': ') }, user, { system: true });
    }
    updateRow('requisitions', r.id, { ...patch, decision_note: text }, user, { system: true });
    audit(user.name, 'requisitions', r.id, body.action, text);
    return trackOne(r.id, user);
  });
}
