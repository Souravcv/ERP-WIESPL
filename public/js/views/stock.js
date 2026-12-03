// Store screens: multi-line stock entry, stock summary, PO line tracker.
import { h, api, state, toast, fail, modal, confirmBox, refOptions, clearRefCache, money, fmtDate, today, download, badge, busy, redirect, setHashQuery, overBoqReason, siteReason, firstUseHint } from '../ui.js';
import { MOVE_TYPES, ITEM_CATEGORIES, canWrite, canView, hasFunction, COMPANY_DEPARTMENTS } from '../schema.js';
import { inr, round2, fyOf } from '../calc.js';
import { itemPicker, bomRows } from './form.js';

const qs = () => Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));
const ENTRY_TYPES = ['INWARD', 'OUTWARD', 'TRANSFER', 'RETURN', 'SCRAP', 'ADJUST', 'JOB_OUT', 'JOB_IN'];
// Issue and Delivery Challan are both stock going out: one Outward tab, and the slip says which of the two it is.
const TABS = ['INWARD', 'OUTWARD', 'TRANSFER', 'RETURN', 'SCRAP', 'ADJUST', 'JOB_OUT', 'JOB_IN'];
// Why material may be received before / without a PO (the GRN asks for one; Purchase, Accounts and the GM see it in the pop-up).
const NO_PO_REASONS = ['Material received on urgent production requirement.', 'Material received against verbal approval from management.', 'PO is under process by the Purchase Department.', 'Material received for emergency maintenance work.', 'Material received against sample or trial requirement.', 'Material received directly from the customer.', 'Material received for replacement against defective material.', 'Material received before PO release due to urgent site requirement.'];
const RETURN_REASONS = ['Unused Material – Site Work Completed', 'Excess Material – Site Requirement Completed', 'Reusable Material – Returned from Site', 'Faulty', 'Rework', 'Excess', 'Physical count'];
const TITLES = { INWARD: '📥 Inward (GRN)', OUTWARD: '📤 Outward', TRANSFER: '🔀 Material Transfer (MTN)', RETURN: '↩️ Return Material', SCRAP: '🗑️ Scrap', OPENING: '🏁 Opening Stock', ADJUST: '⚖️ Adjustment', JOB_OUT: '🛠️ Job Work Outward', JOB_IN: '🛠️ Job Work Inward' };
const PRICED = ['INWARD', 'OPENING', 'JOB_IN'];
// the HSN codes already in use (item master, POs, challans), loaded once for the GRN's HSN boxes
function hsnList() {
  if (!document.getElementById('dl-hsn-grn')) {
    const dl = h('datalist', { id: 'dl-hsn-grn' });
    document.body.append(dl);
    api('/items/hsn-codes').then(rows => dl.replaceChildren(...rows.map(r => h('option', { value: r.value, label: r.label })))).catch(() => {});
  }
  return 'dl-hsn-grn';
}
export const poBox = w => { (w.matches('input') ? w : w.querySelector('input')).placeholder = 'PO number or supplier…'; return w; };
const field = (label, el, hint) => h('label', label, hint ? h('span.hint', hint) : null, el);
const DRAFTED = ['OUTWARD', 'TRANSFER']; // saved as a draft; the store posts it
const CHALLAN_KEYS = ['vendor_id', 'ship_to', 'receiver_name', 'site_contact', 'section', 'vehicle_no', 'driver', 'porter_amount', 'challan_type'];

// Post a draft slip (stock goes down, the number is given). Short or reserved stock asks first. null = not posted.
export const postDraft = (id, extra = {}) => withStockChecks(x => api(`/stock/drafts/${id}/post`, { method: 'POST', body: x }), extra);
export async function withStockChecks(call, extra = {}) {
  try {
    return await call(extra);
  } catch (e) {
    if (/Not enough stock/.test(e.message) && !extra.allowNegative) {
      const may = hasFunction(state.user.role, 'allow_negative');
      const ok = await modal('Not enough stock', h('div', h('pre', { style: { whiteSpace: 'pre-wrap' } }, e.message),
        h('p', may ? 'Post anyway? Stock will go negative for these items.' : 'Reduce the quantity on the draft, record the inward first, or ask someone allowed to issue more than the available stock.')),
        may ? [{ label: 'Cancel', value: false }, { label: 'Post anyway', cls: 'danger solid', value: true }] : [{ label: 'OK', value: false }]);
      return ok ? withStockChecks(call, { ...extra, allowNegative: true }) : null;
    }
    const site = await siteReason(e);
    if (site === null) return null;
    if (site) return withStockChecks(call, { ...extra, site_reason: site });
    const why = await overBoqReason(e);
    if (why === null) return null;
    if (why) return withStockChecks(call, { ...extra, force: true, overrun_reason: why });
    if (/^Reserved for other projects/.test(e.message) && !extra.allowReserved) {
      const ok = await modal('Stock reserved for other projects', h('pre', { style: { whiteSpace: 'pre-wrap' } }, e.message), [{ label: 'Cancel', value: false }, { label: 'Post anyway', cls: 'danger solid', value: true }]);
      return ok ? withStockChecks(call, { ...extra, allowReserved: true }) : null;
    }
    throw e;
  }
}
export async function postedDialog(r) {
  clearRefCache('items');
  const open = url => { window.open(url, '_blank'); return false; };
  await modal('Posted', h('p', `${MOVE_TYPES[r.type]?.label || r.type} ${r.doc_no} posted with ${r.count} item(s); stock is updated.${r.challan ? ` Delivery challan ${r.challan.challan_no} is Dispatched.` : ''}`), [
    { label: '🖨 Print issue slip', action: () => open(`#/print/stockdoc/${r.type}?doc=${encodeURIComponent(r.doc_no)}`) },
    r.challan ? { label: '🖨 Print challan', action: () => open(`#/print/challan/${r.challan.id}`) } : null,
    { label: 'OK', cls: 'primary', value: true }].filter(Boolean));
}
const suggest = (list, attrs = {}) => {
  const id = 'sg-' + Math.random().toString(36).slice(2);
  return h('span', { style: { display: 'contents' } }, h('input', { list: id, ...attrs }), h('datalist', { id }, list.map(v => h('option', { value: v }))));
};

// What has come in against a PO so far, line by line (✓ = fully received).
function poStatus(po) {
  let heading = '';
  const rows = (po.lines || []).map(l => {
    if (l.description) heading = l.description;
    const qty = Number(l.qty) || 0;
    if (!qty) return null;
    const rec = Number(l.received) || 0, pend = round2(Math.max(0, qty - rec));
    return h('tr', h('td', { style: { color: pend ? 'var(--muted)' : 'var(--good)', fontSize: '16px' } }, pend ? (rec ? '◐' : '○') : '✓'),
      h('td', [l.description || heading, !l.description && l.spec ? String(l.spec).split('\n')[0] : ''].filter(Boolean).join(' – ')),
      h('td', l.uom || ''), h('td.num', qty), h('td.num', rec), h('td.num', { style: { fontWeight: 600, color: pend ? 'var(--warn)' : '' } }, pend));
  }).filter(Boolean);
  return h('div.card', h('h2', `PO ${po.po_no} – ${po.vendor_id_label || ''}: received so far`, ' ', badge(po.status)),
    h('table.data', h('thead', h('tr', ['', 'Item', 'UOM', 'Ordered', 'Received', 'Pending'].map((x, i) => h('th' + (i >= 3 ? '.num' : ''), x)))), h('tbody', rows)),
    h('p.muted', { style: { fontSize: '12px', margin: '6px 0 0' } }, 'Lines still pending are pre-filled below with the pending quantity. Change the quantities to what actually arrived.'));
}

// ---------------------------------------------------------------- Stock entry (one slip, many items)
export async function stockEntryView(root) {
  const p = qs();
  // Editing a draft: open the slip as it was saved (a draft against a BOQ / work order reloads with its pending list).
  const draft = p.draft ? await api(`/stock_drafts/${p.draft}`) : null;
  if (draft && draft.status !== 'Draft') { toast(`That slip is already ${draft.status}`); redirect(`#/view/stock_drafts/${draft.id}`); return; }
  const dp = draft?.payload || {};
  if (draft && dp.bom_id && !p.bom) { redirect(`#/stock-entry?type=OUTWARD&bom=${dp.bom_id}&draft=${draft.id}`); return; }
  if (draft && dp.boq_id && !p.boq) { redirect(`#/stock-entry?type=OUTWARD&boq=${dp.boq_id}&draft=${draft.id}`); return; }
  if (draft) p.type = draft.type;
  let type = ENTRY_TYPES.includes(p.type) ? p.type : 'OUTWARD';
  const startDc = p.type === 'DC';
  const [items, vendors, projects, allPos, boqOpts, bomOpts] = await Promise.all([api('/items?limit=20000'), refOptions('vendors'), refOptions('projects'),
    canView('purchase_orders', state.user.role) ? api('/purchase_orders').catch(() => []) : [],
    canView('boqs', state.user.role) ? api('/boqs?status=Open').then(r => r.map(b => ({ id: b.id, label: `${b.boq_no} · ${b.title}` }))).catch(() => []) : [],
    canView('boms', state.user.role) ? api('/boms').then(r => r.filter(b => b.status !== 'Completed').map(b => ({ id: b.id, label: `${b.bom_no} · ${b.client || ''}` }))).catch(() => []) : []]);
  const openPos = allPos.filter(x => ['Approved', 'Sent', 'Partially Received'].includes(x.status)).map(x => ({ id: x.id, label: `${x.po_no} · ${x.vendor_id_label || ''}` }));
  const itemById = new Map(items.map(i => [i.id, i]));
  const itemOpts = items.map(i => ({ id: i.id, label: `${i.code} · ${i.name}` }));
  const header = {};
  let lines = [];
  let po = null; // the first PO chosen (null = none)
  const pos = []; // all POs this GRN is entered against
  const bills = {}; // POs of several suppliers: supplier id → its invoice no. and date
  let headPicked = false; // the Project at the top was chosen by hand: it goes on every line without its own
  let boq = null;
  let bom = null;
  let makeChallan = startDc;
  const tabOf = () => (type === 'OUTWARD' && (makeChallan || boq || bom) ? 'DC' : type);
  // Pending material of the chosen work order / BOQ: offered as suggestions on each line, nothing is filled in by itself.
  const pendingOpts = [];
  const poOpts = []; // lines of the chosen PO, offered on each GRN line
  const ch = {}; // delivery challan details (ship-to address, vehicle …)
  if (startDc) ch.challan_type = 'Non-Returnable';
  const poOptId = (poId, i) => poId * 1000 + i + 1;
  // the suppliers of the chosen POs, each with its POs
  const suppliers = () => [...new Set(pos.map(x => x.vendor_id || 0))].map(id => { const own = pos.filter(x => (x.vendor_id || 0) === id); return { id, name: own[0].vendor_id_label || 'no supplier on the PO', pos: own }; });
  // After a PO is added or taken off: the material offered on the lines, the supplier and the project follow the chosen POs.
  function syncPos() {
    po = pos[0] || null;
    poOpts.length = 0;
    for (const x of pos) {
      let heading = '';
      x.lines.forEach((l, i) => {
        if (l.description) heading = l.description;
        const pending = Math.max(0, round2((Number(l.qty) || 0) - (Number(l.received) || 0)));
        if (!(Number(l.qty) > 0)) return;
        const note = [l.description || heading, !l.description && l.spec ? String(l.spec).split('\n')[0] : ''].filter(Boolean).join(' – ');
        poOpts.push({ id: poOptId(x.id, i), po_id: x.id, po_line: i, label: `${pos.length > 1 ? `PO ${x.po_no} · ` : ''}${note} · ordered ${l.qty} ${l.uom || ''}, received ${l.received || 0}, pending ${pending}`, item_id: l.item_id || null, pending, rate: l.rate, gst: l.gst, hsn: l.hsn, uom: l.uom });
      });
    }
    const many = suppliers().length > 1;
    if (many) { for (const s of suppliers()) bills[s.id] ||= { invoice_no: '', invoice_date: '' }; header.doc_no = ''; }
    header.po_id = pos.length === 1 ? po.id : null;
    header.vendor_id = po && !many ? po.vendor_id : null;
    // one project for all the material: it stands at the top; else each line keeps the project of its PO line
    if (!headPicked) {
      const sites = new Set(pos.flatMap(x => { const on = x.lines.flatMap(l => (l.split?.length ? l.split.map(s => s.project_id) : [l.project_id])).filter(Boolean); return x.project_id ? [x.project_id, ...(pos.length > 1 ? on : [])] : on; }).map(Number));
      header.project_id = sites.size === 1 && (pos.length === 1 || pos.every(x => x.project_id || x.lines.some(l => l.project_id || l.split?.length))) ? [...sites][0] : null;
    }
    if (pos.length && !poOpts.some(o => o.pending > 0)) toast(`Everything on PO ${pos.map(x => x.po_no).join(', ')} has been received`);
  }
  // Added and removed on the open slip, so what is already typed stays.
  async function addPo(id) {
    if (!id || pos.some(x => x.id === id)) return;
    pos.push(await api(`/purchase_orders/${id}`));
    poChanged();
  }
  function removePo(id) {
    pos.splice(pos.findIndex(x => x.id === id), 1);
    lines = lines.filter(l => l.po_id !== id);
    if (!lines.length) lines.push({ item_id: null, qty: '' });
    poChanged();
  }
  function poChanged() { syncPos(); setHashQuery(`type=INWARD${pos.length ? `&po=${pos.map(x => x.id).join(',')}` : ''}`); draw(); }

  if (p.po) {
    type = 'INWARD';
    for (const id of [...new Set(String(p.po).split(',').map(Number).filter(Boolean))]) pos.push(await api(`/purchase_orders/${id}`));
    syncPos();
  }
  if (p.boq) {
    type = 'OUTWARD';
    boq = await api(`/boqs/${p.boq}`);
    Object.assign(header, { boq_id: boq.id, project_id: boq.project_id });
    const boqRows = (await api(`/boq_items?boq_id=${boq.id}&limit=20000`)).sort((a, b) => (a.sort ?? a.id) - (b.sort ?? b.id));
    for (const b of boqRows) {
      if (b.kind === 'Heading' || ['Dispatched', 'Delivered'].includes(b.delivery_status)) continue;
      const note = `${b.section} ${b.sr_no || ''} – ${[b.heading, String(b.description).split('\n')[0]].filter(Boolean).join(' › ').slice(0, 110)}`;
      pendingOpts.push({ id: b.id, label: `${note} · pending ${b.pending ?? 'qty TBD'} ${b.uom || ''}`, item_id: b.item_id || null, pending: b.pending, uom: b.uom, note, section: b.section });
    }
    if (!pendingOpts.length) toast('Everything in this work order has already been sent');
  }
  if (p.bom) {
    type = 'OUTWARD';
    bom = await api(`/boms/${p.bom}`);
    // a BOQ without its own project takes the project of its work order
    Object.assign(header, { bom_id: bom.id, project_id: bom.project_id || (bom.work_order_id ? (await api(`/boqs/${bom.work_order_id}`)).project_id : null) });
    for (const b of bomRows(await api(`/bom_items?bom_id=${bom.id}&limit=20000`))) {
      if (!(b.pending > 0)) continue;
      const note = `${b.section || ''} ${b.sr_no || ''} – ${[b.component_name, b.dimensions].filter(Boolean).join(' ').slice(0, 110)}`;
      pendingOpts.push({ id: b.id, label: `${note} · pending ${b.pending} ${b.uom || ''}`, item_id: b.item_id || null, pending: b.pending, uom: b.uom, note, section: b.section });
    }
    if (!pendingOpts.length) toast('Everything in this BOQ has already been sent');
  }
  if (draft) {
    for (const k of ['date', 'doc_no', 'project_id', 'issued_to', 'requested_by', 'from_location', 'to_location', 'purpose', 'remarks']) if (dp[k] != null) header[k] = dp[k];
    lines = (dp.lines || []).map(l => ({ ...l }));
    makeChallan = !!dp.make_challan;
    Object.assign(ch, dp.challan || {}, Object.fromEntries(CHALLAN_KEYS.filter(k => dp[k] != null).map(k => [k, dp[k]])));
  }
  const sectionOpts = [...new Set(pendingOpts.map(o => o.section).filter(Boolean))];
  if (p.item) lines.push({ item_id: Number(p.item), qty: '' });
  if (p.project) header.project_id = Number(p.project);
  if (p.vendor) header.vendor_id = Number(p.vendor);
  if (p.from) header.from_location = p.from;
  // a transfer from a department / place (not the main store): what that place holds, shown and checked per line
  let deptHeld = null;
  const fromDept = () => type === 'TRANSFER' && header.from_location && !/^\s*(main\s+)?store\s*$/i.test(header.from_location);
  async function loadHeld() {
    deptHeld = null;
    if (fromDept()) { try { deptHeld = new Map((await api(`/dept-stores/${encodeURIComponent(header.from_location.trim())}`)).rows.map(r => [r.item_id, r.balance])); } catch { deptHeld = new Map(); } }
    render();
    saveLabel();
  }
  if (!lines.length) lines.push({ item_id: null, qty: '' });

  // Line picker: type part of the material and choose from what is still pending on the BOQ / work order.
  const linkKey = () => (bom ? 'bom_item_id' : 'boq_item_id');
  // Project of a GRN line: chosen on the line, else the Project chosen at the top, else what the PO line says.
  const poOf = l => pos.find(x => x.id === l.po_id) || null;
  const poLineOf = l => (Number.isInteger(l.po_line) ? poOf(l)?.lines[l.po_line] || null : null);
  const splitOf = l => (!l.project_id && poLineOf(l)?.split?.length > 1 ? poLineOf(l).split : null);
  const lineProject = l => l.project_id || (headPicked ? header.project_id : poLineOf(l)?.project_id || header.project_id || poOf(l)?.project_id) || null;
  const projectName = id => projects.find(x => x.id === Number(id))?.label || 'stock';
  // Every slip can carry several projects: a project per line (blank = the one at the top). Not for a work order / BOQ (its own project).
  const perLine = () => !(boq || bom);
  function lineProjectCell(l, i) {
    const split = splitOf(l);
    if (!split && l.psplit?.length > 1) return h('td', { style: { minWidth: '200px' } }, h('div', { style: { fontSize: '12px', lineHeight: 1.5 } }, l.psplit.map(s => h('div', `${projectName(s.project_id)}: ${s.qty}`))),
      h('button.btn.small', { type: 'button', onclick: () => projectSplit(l) }, '✎ Projects & qty'));
    return h('td', { style: { minWidth: '220px' } }, h('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } },
      split ? h('span.muted', split.map(s => `${projectName(s.project_id)}: ${s.qty}`).join(', '))
        : h('div', { style: { flex: 1, minWidth: 0 } }, itemPicker(projects, lineProject(l) ? Number(lineProject(l)) : null, { onPick: id => { l.project_id = id; render(); } })),
      split ? null : h('button.icon-btn', { type: 'button', title: 'Same material for several projects: one line, give each project its quantity', onclick: () => projectSplit(l) }, '⇉')),
      null);
  }
  // Same material for several projects: one line, each project its quantity (as on the PO); saved as a line per project.
  async function projectSplit(l) {
    let rows = l.psplit?.length ? l.psplit.map(s => ({ ...s })) : [{ project_id: lineProject(l) ? Number(lineProject(l)) : null, qty: Number(l.qty) || null }, { project_id: null, qty: null }];
    const box = h('div'), total = h('b');
    const draw = () => {
      total.textContent = round2(rows.reduce((a, r) => a + (Number(r.qty) || 0), 0));
      box.replaceChildren(h('table.data', h('thead', h('tr', h('th', 'Project'), h('th', 'Qty'), h('th'))), h('tbody', rows.map((r, k) => {
        const sel = h('select', h('option', { value: '' }, '— choose project —'), projects.map(o => h('option', { value: o.id, selected: Number(r.project_id) === o.id }, o.label)));
        sel.onchange = () => { r.project_id = sel.value ? Number(sel.value) : null; };
        const q = h('input', { type: 'number', step: 'any', min: 0, value: r.qty ?? '', style: { width: '100px' }, oninput: e => { r.qty = e.target.value === '' ? null : Number(e.target.value); total.textContent = round2(rows.reduce((a, x) => a + (Number(x.qty) || 0), 0)); } });
        return h('tr', h('td', sel), h('td', q), h('td', h('button.icon-btn.del', { type: 'button', onclick: () => { rows.splice(k, 1); draw(); } }, '✕')));
      }))), h('div', { style: { display: 'flex', gap: '12px', alignItems: 'center', marginTop: '8px' } },
        h('button.btn.small', { type: 'button', onclick: () => { rows.push({ project_id: null, qty: null }); draw(); } }, '+ Project'), h('span', 'Total quantity: ', total, ` ${l.uom || ''}`)));
    };
    draw();
    const ok = await modal('Projects and quantity', h('div.grid', h('p.muted', 'One line for the material; each project gets its own quantity. The line quantity is the total.'), box),
      [{ label: 'Cancel', value: false }, { label: 'Apply', cls: 'primary', value: true }]);
    if (!ok) return;
    const good = rows.filter(r => r.project_id && Number(r.qty) > 0);
    if (good.length > 1) { l.psplit = good.map(r => ({ project_id: r.project_id, qty: Number(r.qty) })); l.qty = round2(good.reduce((a, r) => a + Number(r.qty), 0)); l.project_id = null; }
    else if (good.length === 1) { delete l.psplit; l.project_id = good[0].project_id; l.qty = Number(good[0].qty); }
    else delete l.psplit;
    render();
  }
  // a line split over projects goes to the server as one line per project
  const expandLines = () => lines.flatMap(l => (l.psplit?.length > 1 ? l.psplit.map(s => ({ ...l, psplit: undefined, qty: s.qty, project_id: s.project_id })) : [l]));
  // Several departments on one slip: a department per line (blank = the one at the top: issued to / transfer to / department).
  const lineDeptCell = (l, i) => h('td', { style: { minWidth: '160px' } },
    h('select', { onchange: e => { l.department = e.target.value || null; } }, h('option', { value: '' }, '(as above)'), COMPANY_DEPARTMENTS.map(d => h('option', { value: d, selected: l.department === d }, d))),
    h('button.btn.small', { type: 'button', title: 'Part of this material is for another department: add a second line for it', style: { marginTop: '4px' },
      onclick: () => { lines.splice(i + 1, 0, { ...l, qty: '', department: null }); render(); } }, '+ Another department'));
  const deptCol = () => !fromDept();
  function poPicker(l) {
    const cur = Number.isInteger(l.po_line) ? poOptId(l.po_id, l.po_line) : null;
    const used = new Set(lines.filter(x => x !== l && Number.isInteger(x.po_line)).map(x => poOptId(x.po_id, x.po_line)));
    return h('span', { style: { display: 'contents' } }, itemPicker(poOpts.filter(o => !used.has(o.id) || o.id === cur), cur, { onPick: id => {
      const o = poOpts.find(x => x.id === id);
      if (o) Object.assign(l, { po_id: o.po_id, po_line: o.po_line, item_id: l.item_id || o.item_id, qty: o.pending || l.qty, rate: o.rate, gst: o.gst, hsn: o.hsn, uom: o.uom, poPending: o.pending });
      else { delete l.po_line; delete l.po_id; }
      render();
    } }), cur && l.poPending != null ? h('div.muted', { style: { fontSize: '12px' } }, `pending on PO: ${l.poPending} ${l.uom || ''}`) : null);
  }
  // "All pending" fills one line per pending PO / BOQ / work order material, for when everything has arrived.
  function addAllPending() {
    lines = lines.filter(l => l.item_id || Number(l.qty));
    if (po) for (const o of poOpts) { if (o.pending > 0 && !lines.some(l => l.po_id === o.po_id && l.po_line === o.po_line)) lines.push({ po_id: o.po_id, po_line: o.po_line, item_id: o.item_id, qty: o.pending, rate: o.rate, gst: o.gst, hsn: o.hsn, uom: o.uom, poPending: o.pending }); }
    else for (const o of pendingOpts) { if (o.pending > 0 && !lines.some(l => l[linkKey()] === o.id)) lines.push({ [linkKey()]: o.id, item_id: o.item_id, qty: o.pending, uom: o.uom, boqPending: o.pending }); }
    if (!lines.length) lines.push({ item_id: null, qty: '' });
    render();
  }
  function materialPicker(l) {
    const used = new Set(lines.filter(x => x !== l).map(x => x[linkKey()]).filter(Boolean));
    const opts = pendingOpts.filter(o => !used.has(o.id));
    return h('span', { style: { display: 'contents' } }, itemPicker(opts, l[linkKey()] || null, { onPick: id => {
      const o = pendingOpts.find(x => x.id === id);
      l[linkKey()] = o ? o.id : null;
      if (o) Object.assign(l, { item_id: l.item_id || o.item_id, qty: o.pending ?? l.qty, uom: o.uom, boqPending: o.pending });
      render();
    } }), l[linkKey()] && l.boqPending != null ? h('div.muted', { style: { fontSize: '12px' } }, `pending ${l.boqPending} ${l.uom || ''}`) : null,
    !pendingOpts.length ? h('div.muted', 'nothing pending') : null);
  }

  function headerFields() {
    const v = (k, el) => { el.value = header[k] ?? ''; el.oninput = el.onchange = () => { header[k] = el.value; }; return el; };
    const sv = (k, list) => { const w = suggest(list); v(k, w.firstChild); return w; };
    const pick = (k, opts, label, hint) => field(label, itemPicker(opts, header[k] ? Number(header[k]) : null, { onPick: id => { header[k] = id; if (k === 'project_id') { headPicked = true; render(); } } }), hint);
    const date = v('date', h('input', { type: 'date' }));
    if (!header.date) { header.date = type === 'OPENING' ? `20${fyOf(today()).slice(0, 2)}-04-01` : today(); date.value = header.date; }
    const F = [field('Date *', date), type === 'OUTWARD' ? field(tabOf() === 'DC' ? 'Challan No' : 'Issue No', v('doc_no', h('input', { placeholder: 'Type it, or leave blank for the next number' })))
      : type === 'TRANSFER' ? field('Transfer No', h('input', { value: 'given when the store posts it', disabled: true }))
      : field({ INWARD: 'GRN No', JOB_IN: 'GRN No', JOB_OUT: 'Vendor DC No', RETURN: 'Return No', SCRAP: 'Scrap No' }[type] || 'Doc No', type === 'INWARD' && suppliers().length > 1 ? h('input', { value: 'one number per supplier, given on saving', disabled: true }) : v('doc_no', h('input', { placeholder: 'Auto (001/2026-27)' })))];
    if (type === 'OUTWARD') {
      const doc = h('select', [['issue', 'Issue'], ['dc', 'Delivery Challan (DC)']].map(([v2, l]) => h('option', { value: v2 }, l)));
      doc.value = tabOf() === 'DC' ? 'dc' : 'issue';
      doc.disabled = !!draft || !!boq || !!bom;
      doc.onchange = () => { makeChallan = doc.value === 'dc'; if (makeChallan) ch.challan_type ||= 'Non-Returnable'; render(); };
      F.unshift(field('Issue or DC *', doc));
    }
    if (type === 'INWARD') {
      // One PO or several: everything that came in can be entered together.
      const left = openPos.filter(o => !pos.some(x => x.id === o.id));
      F.push(h('div', { style: { display: 'grid', gap: '6px', gridColumn: '1 / -1' } }, h('b', { style: { fontSize: '13px' } }, pos.length > 1 ? `Against ${pos.length} POs` : 'Against PO'),
        pos.length ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } }, pos.map(x => h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '4px 6px 4px 10px', border: '1px solid var(--border)', borderRadius: '6px', background: 'var(--bg)' } },
          h('b', x.po_no), h('span', x.vendor_id_label || ''), h('button.icon-btn.del', { type: 'button', title: `Take PO ${x.po_no} and its lines off this entry`, onclick: () => removePo(x.id) }, '✕')))) : null,
        left.length ? h('label', { style: { maxWidth: '480px' } }, pos.length ? '+ Add another PO' : 'Choose the PO', h('span.hint', pos.length ? 'for material of another PO that came in the same day, also of another supplier' : 'approved POs with material pending; more POs can be added after the first'),
          poBox(itemPicker(left, null, { onPick: id => { addPo(id).catch(fail); } }))) : h('span.muted', 'No other approved PO with material pending')));
      F.push(field('Project', itemPicker(projects, header.project_id ? Number(header.project_id) : null, { onPick: id => { header.project_id = id; headPicked = true; render(); } }), 'For all lines. Material for several projects: choose the project on each line below (+ Another project splits a line); blank = stock'));
      for (const x of pos) if (x.project_note) F.push(h('div.span-2', { style: { whiteSpace: 'pre-wrap', padding: '8px 10px', background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: '6px' } }, h('b', pos.length > 1 ? `Projects written on PO ${x.po_no}: ` : 'Projects written on this PO: '), x.project_note));
      if (suppliers().length > 1) F.push(h('div', { style: { gridColumn: '1 / -1' } }, h('b', { style: { fontSize: '13px' } }, 'Invoice of each supplier'), h('p.muted', { style: { margin: '2px 0 6px' } }, 'Each supplier gets its own GRN number when you save.'),
        h('div.table-wrap', h('table.data.lines', h('thead', h('tr', ['Supplier', 'POs', 'Invoice No', 'Invoice Date'].map(x => h('th', x)))), h('tbody', suppliers().map(s => {
          const b = bills[s.id], inp = (k, a) => h('input', { ...a, value: b[k] || '', 'aria-label': `${a.type === 'date' ? 'Invoice date' : 'Invoice no'} of ${s.name}`, oninput: e => { b[k] = e.target.value; } });
          return h('tr', h('td', s.name), h('td', s.pos.map(x => x.po_no).join(', ')), h('td', inp('invoice_no', { type: 'text' })), h('td', inp('invoice_date', { type: 'date' })));
        }))))));
      else F.push(pick('vendor_id', vendors, 'Supplier'), field('Supplier name (if not in list)', v('supplier', h('input'))),
        field('Supplier Invoice No', v('invoice_no', h('input'))), field('Invoice Date', v('invoice_date', h('input', { type: 'date' }))));
      if (!po) F.push(field('or PO No', v('po_no', h('input', { placeholder: 'e.g. 020/2026-27' })), 'an approved PO in the CRM'),
        h('label.span-2', 'Reason for receiving without a PO (if there is no PO) *', h('span.hint', 'Purchase, Accounts and the GM are told, so the PO can be raised or attached'),
          v('reason', h('select', [''].concat(NO_PO_REASONS).map(o => h('option', { value: o }, o || '— choose the reason —'))))));
    }
    // Job work: parts sent to a vendor for a process, and parts received from the vendor
    if (['JOB_OUT', 'JOB_IN'].includes(type)) {
      F.push(pick('vendor_id', vendors, 'Job work vendor *'), field('Vendor name (if not in list)', v(type === 'JOB_OUT' ? 'to_location' : 'supplier', h('input'))));
      if (type === 'JOB_IN') F.push(field('Supplier Invoice No', v('invoice_no', h('input'))), field('Invoice Date', v('invoice_date', h('input', { type: 'date' }))), field('Process', sv('purpose', ['Powder coating', 'Fabrication', 'Perforation', 'Bending', 'Laser cutting'])));
      else F.push(pick('project_id', projects, 'Project'), field('Project / Purpose', sv('purpose', ['Powder coating', 'Fabrication', 'Perforation', 'Bending', 'Laser cutting'])));
    }
    if (tabOf() === 'DC' && !boq && bomOpts.length) F.push(field('Against BOQ', itemPicker(bomOpts, bom?.id ?? null, { onPick: id => { location.hash = id ? `#/stock-entry?type=OUTWARD&bom=${id}` : '#/stock-entry?type=DC'; } }), 'fills the work order and project; components still to send are listed below'));
    if (tabOf() === 'DC' && !bom && boqOpts.length) F.push(field('Against Work Order', itemPicker(boqOpts, boq?.id ?? null, { onPick: id => { location.hash = id ? `#/stock-entry?type=OUTWARD&boq=${id}` : '#/stock-entry?type=DC'; } }), 'fills the project; pending work order material is listed below'));
    if (bom) F.push(field('Work Order', h('input', { value: bom.work_order_id_label || 'none on this BOQ', disabled: true }), 'from the BOQ'));
    if (type === 'TRANSFER') {
      const opts = [['slip', 'Material Transfer Note (MTN)'], ['challan', 'MTN with delivery challan']];
      const doc = h('select', opts.map(([v2, l]) => h('option', { value: v2 }, l)));
      doc.value = makeChallan ? 'challan' : 'slip';
      doc.onchange = () => { makeChallan = doc.value === 'challan'; ch.challan_type ||= 'Returnable'; render(); };
      F.push(field('Document *', doc));
    }
    if (boq || bom || makeChallan) {
      const cv = (k, el) => { el.value = ch[k] ?? ''; el.oninput = el.onchange = () => { ch[k] = el.value; }; return el; };
      F.push(field('Vendor (if the material goes to a vendor)', itemPicker(vendors, ch.vendor_id ?? null, { onPick: id => { ch.vendor_id = id; } }), 'ship-to is taken from the vendor'),
        h('label.span-2', 'Ship to (address on the challan)', h('span.hint', 'leave blank to use the vendor / project site address'), cv('ship_to', h('textarea', { rows: 3, placeholder: 'Hospital / site / vendor name\nAddress\nCity' }))),
        field('Receiver Name', cv('receiver_name', h('input'))), field('Receiver Contact', cv('site_contact', h('input', { type: 'tel', placeholder: 'mobile' }))),
        field('Section', h('span', { style: { display: 'contents' } }, cv('section', h('input', { list: 'dc-sections', placeholder: 'e.g. MOT PPGL' })), h('datalist', { id: 'dc-sections' }, sectionOpts.map(x => h('option', { value: x })))), 'section of the work order'),
        field('Vehicle No', cv('vehicle_no', h('input', { placeholder: 'MH14 AB 1234' }))), field('Driver', cv('driver', h('input', { placeholder: 'name / phone' }))),
        field('Porter Amount (₹)', cv('porter_amount', h('input', { type: 'number', min: 0, step: 'any' })), 'added to the project cost; not printed'));
      if (makeChallan) F.push(field('Challan type', cv('challan_type', h('select', ['Non-Returnable', 'Returnable'].map(x => h('option', x))))));
    }
    if (type === 'OUTWARD' && (bom || boq)) F.push(field('Project', h('input', { value: projects.find(x => x.id === Number(header.project_id))?.label || 'none', disabled: true }), `from the ${bom ? 'BOQ' : 'work order'}`));
    else if (['OUTWARD', 'RETURN', 'TRANSFER', 'SCRAP', 'ADJUST', 'OPENING', 'JOB_IN'].includes(type)) F.push(pick('project_id', projects, 'Project', 'For all lines; for several projects choose the project on each line below'));
    if (tabOf() !== 'DC' && ['OUTWARD', 'RETURN', 'SCRAP'].includes(type)) F.push(field(type === 'RETURN' ? 'Returned from (site / department)' : 'Issued to (site / department)', type === 'RETURN' ? sv('issued_to', COMPANY_DEPARTMENTS) : v('issued_to', h('input', { placeholder: 'e.g. D.Y Patil Pune, Production, BGM' }))));
    if (['OUTWARD', 'TRANSFER'].includes(type)) F.push(field('Requested By', sv('requested_by', state.people.map(x => x.name))), field('Purpose', v('purpose', h('input'))));
    // To a department (traced in Store → Department Stores), a job-work vendor or a site
    if (type === 'TRANSFER') F.push(field('From', (() => { const w = sv('from_location', ['Store', ...COMPANY_DEPARTMENTS.filter(d => !['Management', 'Admin / HR', 'Accounts'].includes(d)), 'VRS Engineering', 'Shree Perforater', 'Aradhya Powder Coating']); w.firstChild.addEventListener('change', () => loadHeld()); return w; })(), 'Store, or a department / place sending material on (to the store or anywhere)'), field('To (department / place) *', sv('to_location', [...COMPANY_DEPARTMENTS.filter(d => !['Management', 'Admin / HR', 'Accounts'].includes(d)), 'VRS Engineering', 'Shree Perforater', 'Aradhya Powder Coating', 'Site'])));
    if (!['OUTWARD', 'RETURN', 'SCRAP', 'TRANSFER'].includes(type)) F.push(field('Department', sv('department', COMPANY_DEPARTMENTS), 'For all lines; for several departments choose it on each line below'));
    if (type === 'RETURN') F.push(field('Original Issue No', v('against_issue_no', h('input'))));
    if (type === 'RETURN') F.push(field('Reason for Entry *', v('reason', h('select', [''].concat(RETURN_REASONS).map(o => h('option', { value: o }, o || '— choose the reason —'))))));
    else if (['SCRAP', 'ADJUST'].includes(type)) F.push(field('Reason', sv('reason', type === 'SCRAP' ? ['Rusting', 'Expiry', 'Faulty', 'Cut', 'Damaged'] : ['Faulty', 'Rework', 'Excess', 'Physical count'])));
    F.push(h('label.span-2', 'Remarks', v('remarks', h('input'))));
    if (type === 'TRANSFER' && !header.from_location) header.from_location = 'Store';
    return F;
  }

  const body = h('div');
  function render() {
    const priced = PRICED.includes(type);
    const totalValue = h('b');
    const recalc = () => { totalValue.textContent = money(lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.rate ?? itemById.get(l.item_id)?.rate) || 0), 0)); };
    const rows = lines.map((l, i) => {
      const it = itemById.get(l.item_id);
      const stockCell = h('td.num', !it ? '' : deptHeld ? h('span', { title: `What ${header.from_location} holds` }, `${round2(deptHeld.get(it.id) || 0)} ${it.uom || ''}`) : `${round2(it.stock)} ${it.uom || ''}`);
      const short = () => ['OUTWARD', 'TRANSFER', 'SCRAP', 'JOB_OUT'].includes(type) && it && Number(l.qty) > it.stock;
      const qty = h('input', { type: 'number', step: 'any', value: l.qty ?? '', style: { width: '90px' } });
      if (l.psplit?.length > 1) { qty.readOnly = true; qty.title = 'Total of the projects: change it with “Projects & qty”'; }
      const rate = h('input', { type: 'number', step: 'any', value: l.rate ?? '', placeholder: type === 'JOB_IN' ? 'if charged' : 'required', style: { width: '110px' } });
      const value = h('td.num');
      const upd = () => {
        value.textContent = inr((Number(l.qty) || 0) * (Number(l.rate ?? it?.rate) || 0));
        qty.style.borderColor = short() ? 'var(--bad)' : '';
        qty.title = short() ? `Only ${round2(it.stock)} in stock` : '';
        recalc();
      };
      qty.oninput = () => { l.qty = qty.value === '' ? '' : Number(qty.value); upd(); };
      rate.oninput = () => { l.rate = rate.value === '' ? null : Number(rate.value); upd(); };
      upd();
      return h('tr',
        h('td.muted', i + 1),
        (boq || bom) ? h('td', { style: { minWidth: '280px' } }, materialPicker(l)) : null,
        po && type === 'INWARD' ? h('td', { style: { minWidth: '280px' } }, poPicker(l)) : null,
        h('td', itemPicker(itemOpts, l.item_id, { onPick: id => { l.item_id = id; if (!priced) l.rate = null; render(); } }),
          null),
        // HSN of the material received: from the PO line or the item, else typed / chosen from the codes already in use
        type === 'INWARD' ? h('td', h('input', { value: l.hsn ?? it?.hsn ?? '', list: hsnList(), placeholder: 'HSN', style: { width: '100px' }, oninput: e => { l.hsn = e.target.value.trim(); } })) : null,
        stockCell, h('td', qty), priced ? h('td', rate) : null, priced ? value : null,
        type === 'INWARD' ? h('td', h('input', { value: l.batch_no || '', placeholder: 'batch / lot', style: { width: '100px' }, oninput: e => { l.batch_no = e.target.value; } })) : null,
        type === 'INWARD' ? h('td', h('input', { value: l.rack ?? it?.location ?? '', placeholder: 'rack / bin', style: { width: '90px' }, oninput: e => { l.rack = e.target.value; } })) : null,
        perLine() ? lineProjectCell(l, i) : null,
        deptCol() ? lineDeptCell(l, i) : null,
        h('td', h('input', { value: l.remark || '', placeholder: 'remark', oninput: e => { l.remark = e.target.value; } })),
        h('td', h('button.icon-btn.del', { title: 'Remove', onclick: () => { lines.splice(i, 1); if (!lines.length) lines.push({ item_id: null, qty: '' }); render(); } }, '✕')));
    });
    body.replaceChildren(
      h('div.card', h('div.form-grid', headerFields())),
      type === 'INWARD' ? pos.map(poStatus) : null,
      h('div.card.flush', h('div.table-wrap', h('table.data.lines',
        h('thead', h('tr', h('th', '#'), (boq || bom) ? h('th', `${bom ? 'BOQ' : 'Work order'} material being sent *`) : null, po && type === 'INWARD' ? h('th', 'PO material received *') : null, h('th', (boq || bom || po) ? 'Store item *' : 'Item *'), type === 'INWARD' ? h('th', 'HSN Code') : null, h('th.num', 'In stock'), h('th', type === 'ADJUST' ? 'Qty (+/-) *' : 'Qty *'), priced ? h('th', type === 'JOB_IN' ? 'Price / piece' : 'Price / piece *') : null, priced ? h('th.num', 'Value') : null, type === 'INWARD' ? h('th', 'Batch / lot') : null, type === 'INWARD' ? h('th', 'Rack / bin') : null, perLine() ? h('th', 'Project') : null, deptCol() ? h('th', 'Department') : null, h('th', 'Remark'), h('th'))),
        h('tbody', rows))),
        h('div', { style: { display: 'flex', gap: '12px', alignItems: 'center', padding: '10px' } },
          h('button.btn.small', { onclick: () => { lines.push({ item_id: null, qty: '' }); render(); } }, '+ Add item'),
          (po && type === 'INWARD' && poOpts.some(o => o.pending > 0)) || ((boq || bom) && pendingOpts.some(o => o.pending > 0)) ? h('button.btn.small', { onclick: addAllPending, title: 'One line for every material still pending' }, '+ All pending') : null,
          priced ? h('span', { style: { marginLeft: 'auto' } }, 'Total value: ', totalValue) : null)));
    recalc();
  }

  // Outward / transfer: saved as a draft (no stock change); someone allowed to post checks and posts it.
  async function saveDraft() {
    const payload = { ...header, ...((boq || bom) ? ch : {}), type, lines: expandLines().filter(l => l.item_id && l.qty !== '' && Number(l.qty)).map(l => ({ ...l, rate: itemById.get(l.item_id)?.rate ?? null, ...(perLine() ? { project_id: lineProject(l) } : {}) })) };
    if (type !== 'OUTWARD') delete payload.doc_no;
    if (makeChallan && !boq && !bom) Object.assign(payload, { make_challan: true, challan: ch });
    if ((boq || bom) && lines.some(l => Number(l.qty) && !l[linkKey()])) throw new Error(`Pick the ${bom ? 'BOQ' : 'work order'} material on every line (type part of its name and choose it)`);
    if (lines.some(l => !l.item_id && Number(l.qty))) throw new Error('Pick an item on every line that has a quantity');
    if (type === 'TRANSFER' && !header.to_location) throw new Error('Enter where the material is transferred to');
    const d = draft ? await api(`/stock/drafts/${draft.id}`, { method: 'PUT', body: payload }) : await api('/stock/drafts', { method: 'POST', body: payload });
    const may = hasFunction(state.user.role, 'stock_post');
    const choice = await modal('Draft saved', h('p', `Draft #${d.id} (${d.doc_kind}, ${d.item_count} item(s)) is saved. Nothing has left the stock yet: ${may ? 'post it now, or later from Store → Draft Issues & Transfers.' : 'the store checks and posts it.'}`), [
      may ? { label: '✔ Post now', cls: 'good', value: 'post' } : null, { label: 'Open draft', value: 'open' }, { label: 'New entry', cls: 'primary', value: 'new' }].filter(Boolean));
    if (choice === 'post') { const r = await postDraft(d.id); if (r) await postedDialog(r); location.hash = r ? `#/stock-entry?type=${tabOf()}&t=${Date.now()}` : `#/view/stock_drafts/${d.id}`; return; }
    if (choice === 'open') { location.hash = `#/view/stock_drafts/${d.id}`; return; }
    location.hash = `#/stock-entry?type=${tabOf()}&t=${Date.now()}`;
  }

  async function save(allowNegative = false, allowReserved = false, site_reason = null) {
    if (type === 'RETURN' && !header.reason) throw new Error('Choose the reason for the return');
    // from a department / place: back to the store (a return) or on to another department / place, posted at once
    if (fromDept()) {
      if (!String(header.to_location || '').trim()) throw new Error('Enter where the material goes (Store, or a department / place)');
      const r = await api('/stock/dept-move', { method: 'POST', body: { from: header.from_location, to: header.to_location, date: header.date, project_id: header.project_id, requested_by: header.requested_by, remarks: header.remarks, purpose: header.purpose,
        lines: lines.filter(l => l.item_id && Number(l.qty)).map(l => ({ item_id: l.item_id, qty: Number(l.qty), uom: l.uom, remark: l.remark, project_id: l.project_id })) } });
      await postedDialog(r);
      location.hash = `#/dept-stores?place=${encodeURIComponent(header.from_location.trim())}`;
      return;
    }
    if (DRAFTED.includes(type)) return saveDraft();
    // Outward slips carry no price on screen; the item price is still stored for the consumption value in the stock summary.
    const payload = { ...header, ...((boq || bom) ? ch : {}), type, lines: expandLines().filter(l => l.item_id && l.qty !== '' && Number(l.qty)).map(l => ({ ...l, rack: l.rack ?? itemById.get(l.item_id)?.location ?? null, rate: PRICED.includes(type) ? l.rate ?? null : itemById.get(l.item_id)?.rate ?? null, ...(perLine() && !splitOf(l) ? { project_id: lineProject(l) } : {}) })), allowNegative, allowReserved, site_reason };
    if (type === 'INWARD' && suppliers().length > 1) payload.bills = bills;
    if (makeChallan && !boq && !bom && ['OUTWARD', 'TRANSFER'].includes(type)) Object.assign(payload, { make_challan: true, challan: ch });
    if ((boq || bom) && lines.some(l => Number(l.qty) && !l[linkKey()])) throw new Error(`Pick the ${bom ? 'BOQ' : 'work order'} material on every line (type part of its name and choose it)`);
    if (type === 'JOB_OUT' && !header.vendor_id && !String(header.to_location || '').trim()) throw new Error('Choose the job work vendor (or type the name)');
    if (type === 'JOB_IN' && !header.vendor_id && !String(header.supplier || '').trim()) throw new Error('Choose the job work vendor (or type the name)');
    if (type === 'INWARD' && !po && !String(header.po_no || '').trim()) {
      if (!header.vendor_id && !String(header.supplier || '').trim()) throw new Error('Without a PO, choose the supplier (or type its name)');
      if (!String(header.reason || '').trim()) throw new Error('Without a PO, write the reason for receiving without one');
      if (!(await confirmBox('This GRN has no purchase order. It will be saved, and Purchase, Accounts and the GM get a pop-up so the PO can be raised or attached. Save it?', 'Save without PO'))) return;
    }
    if (type === 'INWARD' && po && lines.some(l => Number(l.qty) && !Number.isInteger(l.po_line))) throw new Error('Pick the PO material on every line (type part of its name and choose it)');
    if (lines.some(l => !l.item_id && Number(l.qty))) throw new Error('Pick an item on every line that has a quantity');
    if (type === 'TRANSFER' && !header.to_location) throw new Error('Enter where the material is transferred to');
    try {
      const r = await api('/stock/entry', { method: 'POST', body: payload });
      clearRefCache('items');
      const against = bom ? bom.bom_no : boq ? boq.boq_no : null;
      const open = url => { window.open(url, '_blank'); return false; }; // keep the dialog open to print the other one too
      await modal('Saved', h('div.grid', h('p', r.challan && against
        ? `Issued ${r.count} item(s) against ${against}. Delivery challan ${r.challan.challan_no} was created automatically and the ${bom ? 'BOQ' : 'work order'} now shows this material as sent.`
        : r.docs?.length > 1 ? `${r.docs.length} GRNs saved, one per supplier: ${r.docs.map(d => `${d.doc_no} ${d.vendor} (PO ${d.pos.join(', ')}, ${d.count} item${d.count === 1 ? '' : 's'})`).join('; ')}.`
        : `${MOVE_TYPES[type].label} ${r.doc_no} saved with ${r.count} item(s)${r.docs?.[0].pos.length > 1 ? ` against POs ${r.docs[0].pos.join(', ')}` : ''}.${r.challan ? ` Delivery challan ${r.challan.challan_no} made with it.` : ''}${r.without_po ? ` No PO: ${r.told} person(s) in Purchase / Accounts / GM were told.` : ''}`)), [
        ...(r.docs || [r]).map(d => ({ label: `🖨 Print ${type === 'INWARD' ? `GRN${r.docs?.length > 1 ? ` ${d.doc_no}` : ''}` : 'issue slip'}`, action: () => open(`#/print/stockdoc/${type}?doc=${encodeURIComponent(d.doc_no)}`) })),
        r.challan ? { label: '🖨 Print challan', action: () => open(`#/print/challan/${r.challan.id}`) } : null,
        r.challan && against ? { label: bom ? '📑 Open BOQ' : '📂 Open work order', action: () => { location.hash = bom ? `#/bom/${bom.id}` : `#/boq/${boq.id}`; return true; } } : null,
        { label: 'New entry', cls: 'primary', value: true }].filter(Boolean));
      if (r.challan && /^#\/bo[mq]\//.test(location.hash)) return;
      location.hash = `#/stock-entry?type=${type}&t=${Date.now()}`;
    } catch (e) {
      if (/Not enough stock/.test(e.message) && !allowNegative) {
        const may = hasFunction(state.user.role, 'allow_negative');
        const ok = await modal('Not enough stock', h('div', h('pre', { style: { whiteSpace: 'pre-wrap' } }, e.message),
          h('p', may ? 'Save anyway? Stock will go negative for these items.' : 'Reduce the quantity, record the inward first, or ask someone allowed to issue more than the available stock.')),
          may ? [{ label: 'Cancel', value: false }, { label: 'Save anyway', cls: 'danger solid', value: true }] : [{ label: 'OK', value: false }]);
        if (ok) return save(true, allowReserved, site_reason);
        return;
      }
      const site = await siteReason(e);
      if (site === null) return;
      if (site) return save(allowNegative, allowReserved, site);
      if (/^Reserved for other projects/.test(e.message) && !allowReserved) {
        const ok = await modal('Stock reserved for other projects', h('pre', { style: { whiteSpace: 'pre-wrap' } }, e.message),
          [{ label: 'Cancel', value: false }, { label: 'Issue anyway', cls: 'danger solid', value: true }]);
        if (ok) return save(allowNegative, true, site_reason);
        return;
      }
      throw e;
    }
  }

  const saveBtn = h('button.btn.primary', { onclick: busy(() => save()) });
  const saveLabel = () => { saveBtn.textContent = fromDept() ? '💾 Post the transfer' : DRAFTED.includes(type) ? `💾 ${draft ? 'Update' : 'Save'} draft` : '💾 Save Entry'; };
  saveLabel();
  const tabs = h('div.tabs.wrap', TABS.map(t => h('button', { class: t === type ? 'active' : '', disabled: (!!po && t !== 'INWARD') || ((!!boq || !!bom) && t !== 'OUTWARD') || (!!draft && t !== type), onclick: () => { type = t; makeChallan = false; setHashQuery(`type=${t}`); lines = lines.map(l => ({ ...l, rate: null })); header.doc_no = ''; draw(); } }, TITLES[t])));
  function draw() {
    tabs.querySelectorAll('button').forEach((b, i) => { b.classList.toggle('active', TABS[i] === type); if (!boq && !bom && !draft) b.disabled = pos.length > 0 && TABS[i] !== 'INWARD'; });
    saveLabel();
    render();
  }
  root.replaceChildren(
    h('div.page-head', h('h1', draft ? `🔁 Stock Entry – draft #${draft.id}` : '🔁 Stock Entry'), h('div.actions', h('a.btn', { href: '#/list/stock_drafts?status=Draft' }, '📝 Drafts'),
      h('a.btn', { href: `#/stock-movements?day=${today()}`, title: 'Everything received and issued today' }, '📅 Today’s entries'), h('a.btn', { href: '#/stock-summary' }, '📊 Stock Summary'), h('a.btn', { href: '#/stock-movements' }, '🗂️ All movements'),
      canWrite('stock_moves', state.user.role) ? h('a.btn', { href: '#/import?kind=items', title: 'Upload the WIESPL Smart Store workbook (items, opening stock and all inward / outward / transfer / return / scrap entries), or a stock movements sheet' }, '📥 Import Excel') : null,
      canWrite('stock_moves', state.user.role) ? saveBtn : null)),
    firstUseHint('stock-entry'),
    h('p.muted', 'Closing stock = Opening + Inward − Outward − Transfer + Return − Scrap − Job Work Outward + Job Work Inward. Issue slips, dispatch challans and transfers are saved as a draft and reduce the stock only when the store posts them. Numbers like 001/2026-27 are given per type and restart every April (Settings → Document numbers to continue your own series).'),
    tabs, body);
  render();
  if (fromDept()) loadHeld(); // opened as "send from <department>": show what it holds
}

// ---------------------------------------------------------------- Stock summary
export async function stockSummaryView(root) {
  const p = qs();
  const fy = fyOf(today());
  const f = {
    from: h('input', { type: 'date', value: p.from || `20${fy.slice(0, 2)}-04-01` }), to: h('input', { type: 'date', value: p.to || today() }),
    category: h('select', h('option', { value: '' }, 'All categories'), ITEM_CATEGORIES.map(c => h('option', c))),
    only: h('select', h('option', { value: '' }, 'All items'), h('option', { value: 'instock' }, 'In stock'), h('option', { value: 'low' }, 'Below minimum'), h('option', { value: 'negative' }, 'Negative stock')),
    fsn: h('select', h('option', { value: '' }, 'Fast / slow / non-moving'), h('option', { value: 'FAST' }, 'Fast moving'), h('option', { value: 'SLOW' }, 'Slow moving'), h('option', { value: 'NON-M' }, 'Non-moving')),
    abc: h('select', h('option', { value: '' }, 'ABC: all'), ['A', 'B', 'C'].map(c => h('option', { value: c }, `ABC: ${c}`))),
    q: h('input.grow', { type: 'search', placeholder: 'Search code or name… (or type “slow moving”, “fast”, “non moving”)', value: p.q || '' }),
  };
  if (p.only) f.only.value = p.only;
  if (p.fsn) f.fsn.value = p.fsn;
  if (p.abc) f.abc.value = p.abc;
  const out = h('div');
  const query = () => new URLSearchParams(Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value]).filter(([, v]) => v))).toString();
  let page = 0, data = null, sort = null;
  const COLS = [['code', 'Code'], ['name', 'Item'], ['category', 'Category'], ['abc', 'ABC'], ['fsn', 'FSN'], ['uom', 'UOM'], ['rate', 'Price', 1], ['opening', 'Opening', 1], ['inward', 'Inward', 1],
    ['outward', 'Outward', 1], ['transfer', 'Transfer', 1], ['return', 'Return', 1], ['scrap', 'Scrap', 1], ['job_out', 'Job Work Out', 1], ['job_in', 'Job Work In', 1], ['closing', 'Closing', 1], ['closing_value', 'Closing Value', 1], ['last_out', 'Last Issued']];
  function draw() {
    let rows = data.rows;
    if (sort) rows = [...rows].sort((a, b) => (typeof a[sort.k] === 'number' ? a[sort.k] - b[sort.k] : String(a[sort.k] ?? '').localeCompare(String(b[sort.k] ?? ''), undefined, { numeric: true })) * sort.d);
    const per = 100, pages = Math.max(1, Math.ceil(rows.length / per));
    page = Math.min(page, pages - 1);
    const sum = k => rows.reduce((s, r) => s + (r[k] || 0), 0);
    out.replaceChildren(
      h('div.kpis',
        h('div.kpi', h('div.label', 'Items'), h('div.value', rows.length)),
        h('div.kpi', h('div.label', 'Closing stock value'), h('div.value', money(sum('closing_value')).replace('.00', ''))),
        h('div.kpi', h('div.label', 'Inward value'), h('div.value', money(sum('inward_value')).replace('.00', ''))),
        h('div.kpi', h('div.label', 'Consumption value'), h('div.value', money(sum('consumption_value')).replace('.00', '')), h('div.sub', 'outward + transfer')),
        h('div.kpi', h('div.label', 'Below minimum'), h('div.value', rows.filter(r => r.low).length)),
        h('div.kpi', h('div.label', 'Negative stock'), h('div.value', rows.filter(r => r.closing < 0).length))),
      h('div.card.flush', h('div.table-wrap', h('table.data',
        h('thead', h('tr', COLS.map(([k, l, n]) => h('th' + (n ? '.num' : ''), { onclick: () => { sort = { k, d: sort?.k === k ? -sort.d : 1 }; draw(); } }, l, sort?.k === k ? (sort.d > 0 ? ' ▲' : ' ▼') : '')))),
        h('tbody', rows.slice(page * per, (page + 1) * per).map(r => h('tr.clickable', { onclick: () => (location.hash = `#/view/items/${r.id}`) },
          COLS.map(([k, , n]) => {
            const v = r[k];
            if (k === 'closing') return h('td.num', { style: { color: v < 0 ? 'var(--bad)' : r.low ? 'var(--warn)' : '', fontWeight: 600 } }, v);
            if (k === 'closing_value' || k === 'rate') return h('td.num', inr(v));
            if (k === 'last_out') return h('td.nowrap', v ? fmtDate(v) : h('span.muted', 'never'));
            if (k === 'name') return h('td.clip', { title: v }, v);
            return h('td' + (n ? '.num' : ''), v === 0 && n ? h('span.muted', '0') : v ?? '');
          })))),
        h('tfoot', h('tr', COLS.map(([k]) => h('td.num', k === 'closing_value' ? inr(sum('closing_value')) : k === 'code' ? 'Total' : '')))))),
        pages > 1 ? h('div.pager', `${rows.length} items · page ${page + 1} of ${pages}`,
          h('button.btn.small', { disabled: page === 0, onclick: () => { page--; draw(); } }, '‹ Prev'),
          h('button.btn.small', { disabled: page >= pages - 1, onclick: () => { page++; draw(); } }, 'Next ›')) : null));
  }
  async function load() { try { data = await api(`/stock/summary?${query()}`); page = 0; draw(); } catch (e) { fail(e); } }
  let timer;
  for (const el of Object.values(f)) el.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 300); });
  const canCarry = hasFunction(state.user.role, 'stock_opening');
  root.replaceChildren(
    h('div.page-head', h('h1', '📊 Stock Summary'), h('div.actions',
      h('a.btn', { href: '#/stock-entry' }, '🔁 Stock Entry'),
      h('a.btn', { href: '#/min-levels' }, '📉 Set minimum levels'),
      h('button.btn', { onclick: () => download(`/api/export/stock-summary?${query()}`) }, '⬇ Export Excel'),
      canCarry ? h('button.btn', { onclick: () => carryForward().catch(fail) }, '🏁 1 April Opening Stock') : null)),
    h('div.toolbar', f.q, f.category, f.fsn, f.abc, f.only, h('span.muted', 'From'), f.from, h('span.muted', 'to'), f.to),
    h('p.muted', 'ABC: items making up 70% of consumption value are A, the next 20% B, the rest C. FSN: issued in 4+ months = FAST, 1–3 = SLOW, none = NON-M (non-moving).'),
    out);
  await load();

  async function carryForward() {
    const sel = h('select', [0, 1].map(n => { const [a] = fy.split('-').map(Number); const v = `${String(a + n).padStart(2, '0')}-${String(a + n + 1).padStart(2, '0')}`; return h('option', { value: v }, `FY 20${v} (1 April 20${v.slice(0, 2)})`); }));
    const ok = await modal('Create 1 April opening stock', h('div.grid',
      h('p', 'For every item, the closing stock on 31 March becomes an "Opening Stock" entry dated 1 April. Stock from then on counts from this opening. Items that already have an opening entry on that date are skipped.'),
      h('label', 'Financial year', sel)), [{ label: 'Cancel', value: false }, { label: 'Create opening entries', cls: 'primary', value: true }]);
    if (!ok) return;
    const r = await api('/stock/opening', { method: 'POST', body: { fy: sel.value } });
    toast(`Opening stock dated ${fmtDate(r.date)}: ${r.created} items created, ${r.skipped} skipped`);
    load();
  }
}

// ---------------------------------------------------------------- PO tracker
export async function poTrackerView(root) {
  const q = h('input.grow', { type: 'search', placeholder: 'Search PO no, vendor, item or project…', value: qs().q || '' });
  const pending = h('select', { style: { width: 'auto' } }, h('option', { value: '' }, 'All lines'), h('option', { value: 'pending' }, 'Pending (not fully received)'), h('option', { value: 'Partly received' }, '◐ Partly received'), h('option', { value: 'Pending' }, '○ Nothing received yet'), h('option', { value: 'procured' }, 'Procured (fully received)'), h('option', { value: 'Not approved yet' }, 'PO not approved yet'));
  pending.value = qs().state || '';
  const out = h('div');
  async function load() {
    try {
      const rows = await api(`/reports/po-lines?q=${encodeURIComponent(q.value)}${pending.value ? '&state=' + encodeURIComponent(pending.value) : ''}`);
      const sum = k => rows.reduce((s, r) => s + (r[k] || 0), 0);
      const cnt = st => rows.filter(r => r.line_status === st).length;
      out.replaceChildren(rows.length ? h('div.kpis', h('div.kpi', h('div.label', 'PO lines'), h('div.value', rows.length)), h('div.kpi', h('div.label', '✓ Procured'), h('div.value', cnt('Procured'))),
        h('div.kpi', h('div.label', '◐ Partly received'), h('div.value', cnt('Partly received'))), h('div.kpi', h('div.label', '○ Pending'), h('div.value', cnt('Pending'))), h('div.kpi', h('div.label', 'Not approved yet'), h('div.value', cnt('Not approved yet')))) : null,
      rows.length ? h('div.card.flush', h('div.table-wrap', h('table.data',
        h('thead', h('tr', ['PO No', 'Date', 'Vendor', 'Project / BOQ', 'Item', 'UOM', 'Ordered', 'Approved', 'Received', 'Pending', 'Rate', 'Value', 'Procurement', 'PO Status'].map((t, i) => h('th' + (i >= 6 && i <= 11 ? '.num' : ''), t)))),
        h('tbody', rows.slice(0, 1000).map(r => h('tr.clickable', { onclick: () => (location.hash = `#/view/purchase_orders/${r.po_id}`) },
          h('td.nowrap', r.po_no), h('td.nowrap', fmtDate(r.date)), h('td.clip', r.vendor || ''), h('td.clip', [r.project, r.bom_no].filter(Boolean).join(' · ')), h('td.clip', { title: r.item }, r.item), h('td', r.uom || ''),
          h('td.num', r.ordered), h('td.num', r.approved), h('td.num', r.received), h('td.num', { style: { fontWeight: 600, color: r.pending > 0 ? 'var(--warn)' : '' } }, r.pending),
          h('td.num', inr(r.rate)), h('td.num', inr(r.value)), h('td.nowrap', { style: { color: r.line_status === 'Procured' ? 'var(--good)' : r.line_status === 'Pending' ? 'var(--warn)' : '' } }, { Procured: '✓ ', 'Partly received': '◐ ', Pending: '○ ' }[r.line_status] || '', r.line_status), h('td', badge(r.status))))),
        h('tfoot', h('tr', h('td', { colspan: 6 }, `${rows.length} lines`), h('td.num', round2(sum('ordered'))), h('td.num', round2(sum('approved'))), h('td.num', round2(sum('received'))), h('td.num', round2(sum('pending'))), h('td'), h('td.num', inr(sum('value'))), h('td'), h('td'))))))
        : h('div.empty', 'No PO lines match'));
    } catch (e) { fail(e); }
  }
  let timer;
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 300); });
  pending.addEventListener('change', load);
  root.replaceChildren(h('div.page-head', h('h1', '🔎 PO Tracker'), h('div.actions', h('a.btn', { href: '#/list/purchase_orders' }, 'Purchase Orders'))),
    h('p.muted', 'Every line of every purchase order: ordered, approved, received and still pending. A GRN against the PO (or with its PO number typed in) updates it automatically.'),
    h('div.toolbar', q, pending), out);
  await load();
}
