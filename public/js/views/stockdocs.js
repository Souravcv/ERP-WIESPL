// Stock movements by slip: one row per GRN / issue slip / transfer with all its items together, tabs per type like the
// stock entry, and editing a GRN (supplier, invoice, quantities, prices) to attach the PO it came against.
import { h, api, state, toast, fail, modal, refOptions, money, fmtDate, badge, busy, clearRefCache, download, setHashQuery } from '../ui.js';
import { MOVE_TYPES, hasFunction, canWrite, canDelete } from '../schema.js';
import { inr, round2 } from '../calc.js';
import { itemPicker } from './form.js';
import { poBox } from './stock.js';

const isoDay = (d, add = 0) => { const x = new Date(`${d || new Date().toLocaleString('sv-SE').slice(0, 10)}T12:00:00`); x.setDate(x.getDate() + add); return x.toLocaleString('sv-SE').slice(0, 10); };
const qs = () => Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));
const IN_TYPES = ['INWARD', 'JOB_IN', 'PRODUCED', 'RETURN', 'OPENING', 'ADJUST'], OUT_TYPES = ['OUTWARD', 'TRANSFER', 'SCRAP', 'JOB_OUT'];
const TABS = [['', 'All'], ['in', '⬇ All inward'], ['out', '⬆ All outward'], ['INWARD', '📥 Inward (GRN)'], ['OUTWARD', '📤 Issue / Outward'], ['TRANSFER', '🔀 Transfer (MTN)'], ['RETURN', '↩️ Return'],
  ['SCRAP', '🗑️ Scrap'], ['ADJUST', '⚖️ Adjustment'], ['JOB_OUT', '🛠️ Job Work Outward'], ['JOB_IN', '🛠️ Job Work Inward'], ['PRODUCED', '🏭 Production'], ['MOVE', '🔄 Dept transfer'], ['OPENING', '🏁 Opening']];
const PRICED = ['INWARD', 'OPENING', 'JOB_IN'];
const printUrl = r => `#/print/stockdoc/${r.type}?doc=${encodeURIComponent(r.doc_no || '')}`;
const editUrl = r => `#/grn-edit?doc=${encodeURIComponent(r.doc_key)}&date=${r.date}`;
const slipUrl = r => `#/slip-edit/${r.type}?doc=${encodeURIComponent(r.doc_key)}&date=${r.date}`;
const party = r => ({
  INWARD: [r.vendor || r.supplier, r.invoice_no && `inv. ${r.invoice_no}`],
  TRANSFER: [r.to_location && `→ ${r.to_location}`, r.project],
  JOB_OUT: [r.to_location && `→ ${r.to_location}`, r.project],
  JOB_IN: [r.vendor || r.supplier, r.invoice_no && `inv. ${r.invoice_no}`],
}[r.type] || [r.project, r.issued_to]).filter(Boolean).join(' · ') + (r.projects > 1 ? ` (+${r.projects - 1} projects)` : '');

export async function stockMovementsView(root) {
  const p = qs();
  if (/^\d{4}-\d\d-\d\d$/.test(p.day || '')) p.from = p.to = p.day;
  let type = TABS.some(t => t[0] === p.type) ? p.type : '';
  const mayEdit = hasFunction(state.user.role, 'stock_post');
  const mayChange = canWrite('stock_moves', state.user.role), mayDelete = canDelete('stock_moves', state.user.role);
  // Delete one line or the whole slip (a GRN line comes off its PO line too).
  const remove = (ids, what) => busy(async () => {
    const ok = await modal('Delete from the stock?', h('p', `${what} will be deleted and the stock changes back. This cannot be undone.`), [{ label: 'Cancel', value: false }, { label: 'Delete', cls: 'danger solid', value: true }]);
    if (!ok) return;
    const r = await api('/stock/delete', { method: 'POST', body: { ids } });
    toast(`${r.deleted} line(s) deleted`);
    clearRefCache();
    await load();
  });
  const [projects, items] = await Promise.all([refOptions('projects'), refOptions('items')]);
  let project = p.project === 'none' ? 'none' : Number(p.project) || null, item = Number(p.item) || null;
  let mode = p.mode === 'item' || item ? 'item' : 'slip'; // one row per slip, or one row per item line (the old item-wise list)
  const projectOpts = [{ id: -1, label: '— no project (general stock) —' }, ...projects];
  const projectPick = itemPicker(projectOpts, project === 'none' ? -1 : project, { onPick: id => { project = id === -1 ? 'none' : id || null; open.clear(); load(); } });
  const itemPick = itemPicker(items, item, { onPick: id => { item = id || null; if (item) mode = 'item'; open.clear(); load(); } });
  const modeBox = h('div.tabs', { style: { margin: 0 } });
  const f = {
    q: h('input.grow', { type: 'search', placeholder: 'Search slip no, supplier, invoice, PO, project or item…', value: p.q || '' }),
    from: h('input', { type: 'date', value: p.from || '' }), to: h('input', { type: 'date', value: p.to || '' }),
    po: h('select', { style: { width: 'auto' } }, h('option', { value: '' }, 'With and without PO'), h('option', { value: 'without' }, 'GRNs without a PO'), h('option', { value: 'with' }, 'GRNs against a PO')),
  };
  f.po.value = p.po || '';
  const tabs = h('div.tabs.wrap');
  const out = h('div');
  // The work of one day: step through the days; the totals of that day stand above the list.
  const oneDay = () => (f.from.value && f.from.value === f.to.value ? f.from.value : '');
  const setDay = d => { f.from.value = f.to.value = d; open.clear(); load(); };
  const dayBar = h('div.toolbar'), daySum = h('div');
  function drawDay(rows) {
    const d = oneDay();
    dayBar.replaceChildren(h('button.btn', { type: 'button', title: 'The day before', onclick: () => setDay(isoDay(d, -1)) }, '◀'),
      h('button', { type: 'button', class: `btn${d === isoDay() ? ' primary' : ''}`, title: 'Everything received, issued and moved today', onclick: () => setDay(isoDay()) }, '📅 Today'),
      h('button.btn', { type: 'button', title: 'The day after', disabled: !d || d >= isoDay(), onclick: () => setDay(isoDay(d, 1)) }, '▶'),
      d ? h('b', fmtDate(d)) : h('span.muted', 'the work of one day'), d ? h('button.btn.small', { type: 'button', onclick: () => setDay('') }, 'All days') : '', d ? h('button.btn.small', { type: 'button', onclick: () => window.print() }, '🖨 Print the day') : '');
    if (!d) { daySum.replaceChildren(); return; }
    const kinds = [['Received (GRN)', ['INWARD']], ['Issued / sent', ['OUTWARD']], ['Transferred', ['TRANSFER', 'MOVE']], ['Returned', ['RETURN']], ['Production', ['PRODUCED']], ['Job work', ['JOB_OUT', 'JOB_IN']], ['Scrap & adjustment', ['SCRAP', 'ADJUST']]];
    daySum.replaceChildren(h('div.kpis', kinds.map(([label, types]) => {
      const own = rows.filter(r => types.includes(r.type));
      if (!own.length) return null;
      const n = own.reduce((a, r) => a + r.items, 0), value = types[0] === 'INWARD' ? own.reduce((a, r) => a + (Number(r.value) || 0), 0) : 0;
      return h('div.kpi', h('div.label', label), h('div.value', `${own.length} slip${own.length === 1 ? '' : 's'}`), h('div.sub', [`${n} item${n === 1 ? '' : 's'}`, value ? money(value) : ''].filter(Boolean).join(' · ')));
    })));
  }
  const open = new Set();

  // the project of a stock line, set or corrected where the slip is opened (blank = general stock)
  const projectSel = m => {
    const s = h('select', { style: { maxWidth: '260px' } }, h('option', { value: '' }, '— no project (stock) —'), projects.map(o => h('option', { value: o.id, selected: Number(m.project_id) === o.id }, o.label)));
    s.onchange = busy(async () => { await api('/stock/set-project', { method: 'POST', body: { ids: [m.id], project_id: s.value ? Number(s.value) : null } }); m.project_id = s.value ? Number(s.value) : null; toast('Project saved'); });
    return s;
  };
  async function lines(r, cell) {
    try {
      const d = await api(`/stock/doc?type=${r.type}&doc=${encodeURIComponent(r.doc_key)}&date=${r.date}`);
      const priced = PRICED.includes(r.type);
      cell.replaceChildren(h('div', { style: { padding: '6px 0 10px' } },
        h('table.data', h('thead', h('tr', ['#', 'Item', 'Qty', 'UOM', priced ? 'Rate' : null, priced ? 'Value' : null, r.type === 'INWARD' ? 'PO' : null, 'Project', 'Remark', ''].filter(x => x !== null).map((x, i) => h('th' + (['Qty', 'Rate', 'Value'].includes(x) ? '.num' : ''), x)))),
          h('tbody', d.moves.map((m, i) => h('tr', h('td.muted', i + 1), h('td', h('a', { href: `#/view/items/${m.item_id}` }, m.item_id_label)), h('td.num', m.qty), h('td', m.uom || ''),
            priced ? h('td.num', inr(m.rate)) : null, priced ? h('td.num', inr(m.value)) : null,
            r.type === 'INWARD' ? h('td', m.po_no || h('span', { style: { color: 'var(--warn)' } }, 'no PO')) : null, h('td', { style: { minWidth: '200px' } }, mayChange ? projectSel(m) : (m.project_id_label || '')), h('td', m.remarks || ''),
            h('td.nowrap', h('a.icon-btn', { href: `#/view/stock_moves/${m.id}`, title: 'Open this line' }, '👁'),
              mayChange && r.type !== 'INWARD' ? h('a.icon-btn', { href: slipUrl(r), title: 'Edit the slip (all lines)' }, '✏️') : null,
              mayDelete ? h('button.icon-btn.del', { type: 'button', title: 'Delete this line', onclick: remove([m.id], `Line ${i + 1} (${m.item_id_label}, ${m.qty} ${m.uom || ''})`) }, '🗑') : null)))),
          h('tfoot', h('tr', h('td'), h('td', h('b', `Total (${d.moves.length} item${d.moves.length === 1 ? '' : 's'})`)), h('td.num', h('b', round2(d.moves.reduce((a, m) => a + (Number(m.qty) || 0), 0)))), h('td'),
            priced ? h('td') : null, priced ? h('td.num', h('b', inr(d.moves.reduce((a, m) => a + (Number(m.value) || 0), 0)))) : null, r.type === 'INWARD' ? h('td') : null, h('td'), h('td'), h('td')))),
        h('div', { style: { display: 'flex', gap: '8px', marginTop: '8px' } },
          h('a.btn.small', { href: printUrl(r), target: '_blank' }, '🖨 Print'),
          r.type === 'INWARD' ? h('a.btn.small', { href: `#/print/iqc/x?doc=${encodeURIComponent(r.doc_no || '')}&date=${r.date}`, target: '_blank', title: 'Incoming inspection report of this GRN' }, '🔍 IQC report') : null,
          r.type === 'INWARD' && mayEdit ? h('a.btn.small.primary', { href: editUrl(r) }, r.with_po ? '✏ Edit GRN / change PO' : '📎 Attach PO / edit GRN') : null,
          r.type !== 'INWARD' && mayChange ? h('a.btn.small.primary', { href: slipUrl(r) }, '✏ Edit slip (all lines)') : null,
          mayDelete ? h('button.btn.small.danger', { type: 'button', style: { marginLeft: 'auto' }, onclick: remove(d.moves.map(m => m.id), `The whole slip ${r.doc_no || ''} (${d.moves.length} line${d.moves.length === 1 ? '' : 's'})`) }, '🗑 Delete slip') : null)));
    } catch (e) { fail(e); }
  }

  const one = () => type && !['in', 'out'].includes(type); // a single movement type is chosen
  const query = () => new URLSearchParams(Object.entries({ ...(one() ? { type } : type ? { dir: type } : {}), q: f.q.value, from: f.from.value, to: f.to.value,
    po: type === 'INWARD' || !one() ? f.po.value : '', project: project || '', item: item || '' }).filter(([, v]) => v)).toString();
  const lineActions = (m, label) => h('td.nowrap', h('a.icon-btn', { href: `#/view/stock_moves/${m.id}`, title: 'Open this line' }, '👁'),
    mayChange && m.type !== 'INWARD' ? h('a.icon-btn', { href: slipUrl(m), title: 'Edit its slip (all lines)' }, '✏️') : null,
    mayChange && m.type === 'INWARD' && mayEdit ? h('a.icon-btn', { href: editUrl({ doc_key: m.doc_key, date: m.date }), title: 'Edit this GRN / change its PO' }, '✏️') : null,
    mayDelete ? h('button.icon-btn.del', { type: 'button', title: 'Delete this line', onclick: remove([m.id], label) }, '🗑') : null);

  // Item by item: every line with its project, supplier / site and PO; open, edit or delete each.
  async function loadItems(counts) {
    const rows = await api(`/stock/lines?${query()}&limit=2000`);
    const priced = !one() || PRICED.includes(type);
    const sign = m => (IN_TYPES.includes(m.type) ? 1 : OUT_TYPES.includes(m.type) ? -1 : 0);
    const inQ = round2(rows.filter(m => sign(m) > 0).reduce((a, m) => a + (Number(m.qty) || 0), 0));
    const outQ = round2(rows.filter(m => sign(m) < 0).reduce((a, m) => a + (Number(m.qty) || 0), 0));
    out.replaceChildren(
      h('p.muted', `${rows.length}${rows.length >= 2000 ? '+' : ''} lines · in ${inQ} · out ${outQ}${item ? ` · net ${round2(inQ - outQ)}` : ''}. Choose a project and / or an item above to see just those.`),
      rows.length ? h('div.card.flush', h('div.table-wrap', h('table.data',
        h('thead', h('tr', h('th', 'Date'), !one() ? h('th', 'Type') : null, h('th', 'No'), h('th', 'Item'), h('th.num', 'In'), h('th.num', 'Out'), h('th', 'UOM'),
          priced ? h('th.num', 'Rate') : null, priced ? h('th.num', 'Value') : null, h('th', 'Project'), h('th', 'Supplier / site / to'), h('th', 'PO'), h('th', 'Remark'), h('th'))),
        h('tbody', rows.map(m => h('tr', h('td.nowrap', fmtDate(m.date)), !one() ? h('td.nowrap', MOVE_TYPES[m.type]?.label || m.type) : null,
          h('td.nowrap', h('a', { href: printUrl(m), target: '_blank', title: 'Print the slip' }, m.doc_no || '—')),
          h('td', { style: { minWidth: '220px' } }, h('a', { href: `#/view/items/${m.item_id}` }, [m.code, m.item].filter(Boolean).join(' · '))),
          h('td.num', sign(m) >= 0 ? round2(m.qty) : ''), h('td.num', sign(m) < 0 ? round2(m.qty) : ''), h('td', m.uom || ''),
          priced ? h('td.num', PRICED.includes(m.type) ? inr(m.rate) : '') : null, priced ? h('td.num', PRICED.includes(m.type) ? inr(m.value) : '') : null,
          h('td', m.project || h('span.muted', 'stock')), h('td.clip', [m.party, m.issued_to, m.to_location && `→ ${m.to_location}`].filter(Boolean).join(' · ')),
          h('td.nowrap', m.po_no || ''), h('td.clip', m.remarks || ''), lineActions(m, `${m.item} × ${m.qty} on ${m.doc_no || 'this slip'}`)))),
        h('tfoot', h('tr', h('td', { colspan: !one() ? 4 : 3 }, h('b', 'Total')), h('td.num', h('b', inQ)), h('td.num', h('b', outQ)), h('td'),
          priced ? h('td') : null, priced ? h('td.num', h('b', money(rows.filter(m => PRICED.includes(m.type)).reduce((a, m) => a + (Number(m.value) || 0), 0)))) : null,
          h('td', { colspan: 5 })))))) : h('div.empty', 'No lines match'));
  }

  async function load() {
    try {
      setHashQuery(new URLSearchParams(Object.entries({ type, mode: mode === 'item' ? 'item' : '', project: project || '', item: item || '', q: f.q.value.trim(), from: f.from.value, to: f.to.value, po: f.po.value }).filter(([, v]) => v)).toString());
      const { rows, counts } = await api(`/stock/docs?${query()}`);
      drawDay(rows);
      const countOf = t => (t === 'in' ? IN_TYPES : t === 'out' ? OUT_TYPES : t ? [t] : Object.keys(counts)).reduce((a, k) => a + (counts[k] || 0), 0);
      tabs.replaceChildren(...TABS.map(([t, l]) => h('button', { class: t === type ? 'active' : '', onclick: () => { type = t; open.clear(); load(); } },
        l, h('span.muted', { style: { marginLeft: '4px', fontSize: '11px' } }, countOf(t)))));
      modeBox.replaceChildren(...[['slip', '🗂️ By slip'], ['item', '☰ Item by item']].map(([k, l]) => h('button', { class: k === mode ? 'active' : '', onclick: () => { mode = k; load(); } }, l)));
      if (mode === 'item') return await loadItems(counts);
      const priced = !one() || PRICED.includes(type);
      const noPo = rows.filter(r => r.type === 'INWARD' && !r.with_po).length;
      const body = [];
      for (const r of rows) {
        const key = `${r.type}|${r.doc_key}|${r.date}`;
        const exp = open.has(key);
        const cell = h('td', { colspan: 10 });
        body.push(h('tr.clickable', { onclick: () => { exp ? open.delete(key) : open.add(key); load(); } },
          h('td', exp ? '▾' : '▸'), h('td.nowrap', fmtDate(r.date)), h('td.nowrap', h('b', r.doc_no || '—')),
          !one() ? h('td.nowrap', MOVE_TYPES[r.type]?.label || r.type) : null,
          h('td.clip', { title: party(r) }, party(r)),
          type === 'INWARD' || !one() ? h('td.nowrap', r.type !== 'INWARD' ? '' : r.with_po ? r.po_no : h('span', { style: { color: 'var(--warn)' } }, 'no PO')) : null,
          h('td.num', `${r.items} item${r.items === 1 ? '' : 's'}`), h('td.num', round2(r.qty)), priced ? h('td.num', PRICED.includes(r.type) ? inr(r.value) : '') : null, h('td.muted', r.created_by || '')));
        if (exp) { body.push(h('tr', cell)); lines(r, cell); }
      }
      out.replaceChildren(
        h('p.muted', `${rows.length}${rows.length >= 300 ? '+' : ''} slips${noPo && (type === 'INWARD' || !one()) ? ` · ${noPo} GRN(s) without a PO: open one and use “Attach PO”` : ''}. Click a slip to see its items: open, edit or delete them there. “Item by item” lists every line.`),
        rows.length ? h('div.card.flush', h('div.table-wrap', h('table.data',
          h('thead', h('tr', h('th'), h('th', 'Date'), h('th', 'No'), !one() ? h('th', 'Type') : null, h('th', type === 'INWARD' ? 'Supplier · invoice' : 'Project / to'),
            type === 'INWARD' || !one() ? h('th', 'PO') : null, h('th.num', 'Items'), h('th.num', 'Total Qty'), priced ? h('th.num', 'Value') : null, h('th', 'By'))),
          h('tbody', body),
          h('tfoot', h('tr', h('td'), h('td', { colspan: !one() ? 3 : 2 }, h('b', `Total of ${rows.length} slip${rows.length === 1 ? '' : 's'}`)), h('td'), type === 'INWARD' || !one() ? h('td') : null,
            h('td.num', h('b', `${rows.reduce((a, r) => a + r.items, 0)} items`)), h('td.num', h('b', round2(rows.reduce((a, r) => a + (Number(r.qty) || 0), 0)))),
            priced ? h('td.num', h('b', money(rows.filter(r => PRICED.includes(r.type)).reduce((a, r) => a + (Number(r.value) || 0), 0)))) : null, h('td')))))) : h('div.empty', 'No slips match'));
    } catch (e) { fail(e); }
  }
  let timer;
  for (const el of Object.values(f)) el.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 300); });
  root.replaceChildren(
    h('div.page-head', h('h1', '🔁 Stock Movements'), h('div.actions',
      h('a.btn.primary', { href: '#/stock-entry' }, '+ Stock Entry'), h('button.btn', { title: 'What this tab and filter show: one sheet by GRN / slip, one sheet item by item', onclick: () => download(`/api/export/stock-movements?${query()}`) }, '⬇ Export Excel'), h('a.btn', { href: '#/list/stock_drafts?status=Draft' }, '📝 Drafts'),
      h('a.btn', { href: '#/project-store' }, '🏗️ Project Store'), h('a.btn', { href: '#/stock-summary' }, '📊 Stock Summary'))),
    tabs, dayBar,
    h('div.toolbar', modeBox, h('label', { style: { minWidth: '240px' } }, 'Project', projectPick), h('label', { style: { minWidth: '260px' } }, 'Item', itemPick)),
    h('div.toolbar', f.q, f.po, h('span.muted', 'From'), f.from, h('span.muted', 'to'), f.to), daySum, out);
  await load();
}

// ---------------------------------------------------------------- edit a GRN / attach its PO
export async function grnEditView(root) {
  const p = qs();
  const [d, vendors, allPos] = await Promise.all([api(`/stock/doc?type=INWARD&doc=${encodeURIComponent(p.doc)}&date=${p.date}`), refOptions('vendors'), api('/purchase_orders?limit=5000')]);
  const m0 = d.moves[0];
  const head = { date: m0.date, vendor_id: m0.vendor_id, supplier: m0.supplier || '', invoice_no: m0.invoice_no || '', invoice_date: m0.invoice_date || '' };
  const lines = d.moves.map(m => ({ id: m.id, item_id: m.item_id, label: m.item_id_label, uom: m.uom, qty: m.qty, rate: m.rate, po_id: m.po_id || null, po_line: m.po_id ? m.po_line : null, project_id: m.project_id || null }));
  const projects = await refOptions('projects');
  const poChoices = allPos.filter(x => !['Draft', 'Cancelled', 'Rejected', 'Pending Approval'].includes(x.status))
    .map(x => ({ id: x.id, label: `${x.po_no} · ${x.vendor_id_label || ''}${x.status === 'Archived (old)' ? ' · old' : x.status === 'Approved' || x.status === 'Sent' ? '' : ' · ' + x.status}`, vendor_id: x.vendor_id }));
  const pos = await Promise.all([...new Set(d.moves.map(m => m.po_id).filter(Boolean))].map(id => api(`/purchase_orders/${id}`)));
  const body = h('div');
  const field = (label, el, hint) => h('label', label, hint ? h('span.hint', hint) : null, el);
  const v = (k, el) => { el.value = head[k] ?? ''; el.oninput = el.onchange = () => { head[k] = el.value; }; return el; };

  // PO lines this item may have come against (same item first), and the default when nothing is chosen.
  const poLines = () => pos.flatMap(po => (po.lines || []).map((l, i) => ({ po, i, l, key: `${po.id}:${i}` }))).filter(x => Number(x.l.qty) > 0);
  const lineLabel = ({ po, i, l }) => `${pos.length > 1 ? `PO ${po.po_no} · ` : ''}${i + 1}. ${[l.description, String(l.spec || '').split('\n')[0]].filter(Boolean).join(' – ').slice(0, 80)} · ordered ${l.qty} ${l.uom || ''}, received ${l.received || 0}`;
  const guess = ln => { const c = poLines(); return (c.find(x => Number(x.l.item_id) === Number(ln.item_id) && (Number(x.l.received) || 0) < Number(x.l.qty)) || c.find(x => Number(x.l.item_id) === Number(ln.item_id))) || null; };

  // A line without a PO takes the matching line of the PO just added (with one PO only: that PO, matched by the item on saving).
  const fill = () => { for (const ln of lines) if (!ln.po_id) { const x = guess(ln); if (x) Object.assign(ln, { po_id: x.po.id, po_line: x.i }); else if (pos.length === 1) ln.po_id = pos[0].id; } };
  async function addPo(id) {
    if (!id || pos.some(x => x.id === id)) return;
    const po = await api(`/purchase_orders/${id}`);
    pos.push(po);
    if (!head.vendor_id) head.vendor_id = po.vendor_id;
    fill();
    render();
  }
  function removePo(id) {
    pos.splice(pos.findIndex(x => x.id === id), 1);
    for (const ln of lines) if (ln.po_id === id) Object.assign(ln, { po_id: null, po_line: null });
    if (pos.length) fill();
    render();
  }

  function render() {
    const total = h('b');
    const sum = () => { total.textContent = money(lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.rate) || 0), 0)); };
    const opts = poLines();
    body.replaceChildren(
      h('div.card', h('div.form-grid',
        field('GRN No', h('input', { value: d.doc_no, disabled: true })), field('Date', v('date', h('input', { type: 'date' }))),
        h('div', { style: { display: 'grid', gap: '6px', gridColumn: '1 / -1' } }, pos.length ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' } }, h('span', 'Against'), pos.map(x => h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '4px 6px 4px 10px', border: '1px solid var(--border)', borderRadius: '6px', background: 'var(--bg)' } },
          h('b', `PO ${x.po_no}${x.revision ? ` Rev. ${x.revision}` : ''}`), h('span', x.vendor_id_label || ''), badge(x.status), h('button.icon-btn.del', { type: 'button', title: `Take PO ${x.po_no} off this GRN`, onclick: () => removePo(x.id) }, '✕')))) : null,
          field(pos.length ? '+ Add another PO' : 'Against PO', poBox(itemPicker(poChoices.filter(o => !pos.some(x => x.id === o.id)), null, { onPick: id => { addPo(id).catch(fail); } })), 'type the PO number; old (archived) POs are listed too')),
        field('Supplier', itemPicker(vendors, head.vendor_id ? Number(head.vendor_id) : null, { onPick: id => { head.vendor_id = id; } })),
        field('Supplier name (if not in list)', v('supplier', h('input'))), field('Supplier Invoice No', v('invoice_no', h('input'))),
        field('Invoice Date', v('invoice_date', h('input', { type: 'date' }))))),
      pos.length ? h('p.muted', 'Choose the PO line each item came against; the received quantities of the POs are updated when you save.') : h('p.muted', 'No PO attached. Choose the PO above to link this GRN to it.'),
      h('div.card.flush', h('div.table-wrap', h('table.data.lines',
        h('thead', h('tr', h('th', '#'), h('th', 'Item'), h('th', 'Qty *'), h('th', 'UOM'), h('th', 'Price / piece'), h('th.num', 'Value'), h('th', 'Project'), pos.length ? h('th', 'PO line') : null)),
        h('tbody', lines.map((ln, i) => {
          const val = h('td.num', inr((Number(ln.qty) || 0) * (Number(ln.rate) || 0)));
          const upd = () => { val.textContent = inr((Number(ln.qty) || 0) * (Number(ln.rate) || 0)); sum(); };
          // "<po>:" = that PO, the line found by the item
          const sel = pos.length ? h('select', { style: { maxWidth: '420px' } }, pos.map(x => h('option', { value: `${x.id}:` }, pos.length > 1 ? `PO ${x.po_no} · (match by item)` : '(match by item)')), pos.length > 1 ? h('option', { value: '' }, 'no PO') : null, opts.map(o => h('option', { value: o.key }, lineLabel(o)))) : null;
          if (sel) { sel.value = ln.po_id ? `${ln.po_id}:${ln.po_line ?? ''}` : ''; sel.onchange = () => { const [a, b] = sel.value.split(':'); ln.po_id = Number(a) || null; ln.po_line = b ? Number(b) : null; }; }
          return h('tr', h('td.muted', i + 1), h('td', ln.label),
            h('td', h('input', { type: 'number', step: 'any', value: ln.qty, style: { width: '90px' }, oninput: e => { ln.qty = e.target.value; upd(); } })), h('td', ln.uom || ''),
            h('td', h('input', { type: 'number', step: 'any', value: ln.rate ?? '', style: { width: '110px' }, oninput: e => { ln.rate = e.target.value; upd(); } })), val,
            h('td', (() => { const ps = h('select', { style: { maxWidth: '240px' } }, h('option', { value: '' }, '— no project (stock) —'), projects.map(o => h('option', { value: o.id, selected: Number(ln.project_id) === o.id }, o.label))); ps.onchange = () => { ln.project_id = ps.value ? Number(ps.value) : null; }; return ps; })()),
            sel ? h('td', sel) : null);
        })),
        h('tfoot', h('tr', h('td', { colspan: 5 }, 'Total'), h('td.num', total), h('td'), pos.length ? h('td') : null))))));
    sum();
  }

  async function save(allowNegative = false) {
    const payload = { doc: p.doc, date: p.date, ...head, po_id: null, allowNegative,
      lines: lines.map(l => ({ id: l.id, qty: Number(l.qty), rate: l.rate === '' || l.rate == null ? null : Number(l.rate), po_id: l.po_id || null, po_line: l.po_line, project_id: l.project_id || null })) };
    if (!pos.length) payload.po_no = null;
    try {
      const r = await api('/stock/grn', { method: 'PUT', body: payload });
      clearRefCache('items');
      toast(`GRN ${r.doc_no} saved${r.pos.length ? ` against PO ${r.pos.map(x => x.po_no).join(', ')}` : ''}`);
      location.hash = `#/stock-movements?type=INWARD&q=${encodeURIComponent(r.doc_no)}`;
    } catch (e) {
      if (/Not enough stock/.test(e.message) && !allowNegative && hasFunction(state.user.role, 'allow_negative')) {
        const ok = await modal('Not enough stock', h('pre', { style: { whiteSpace: 'pre-wrap' } }, e.message), [{ label: 'Cancel', value: false }, { label: 'Save anyway', cls: 'danger solid', value: true }]);
        if (ok) return save(true);
        return;
      }
      throw e;
    }
  }
  root.replaceChildren(
    h('div.page-head', h('h1', `✏ GRN ${d.doc_no}`), h('div.actions',
      h('a.btn', { href: `#/print/stockdoc/INWARD?doc=${encodeURIComponent(d.doc_no)}`, target: '_blank' }, '🖨 Print'),
      h('a.btn', { href: '#/stock-movements?type=INWARD' }, 'Cancel'),
      h('button.btn.primary', { onclick: busy(() => save()) }, '💾 Save GRN'))),
    h('p.muted', 'Changing a quantity changes the stock. Moving the GRN to another PO takes the quantities off the old PO and puts them on the new one.'),
    body);
  render();
}

// ---------------------------------------------------------------- edit a whole slip (issue, transfer, return, scrap …)
// All lines of the slip on one screen: the header once, every line's item / qty / project / remark, add or remove lines,
// one Save. (GRNs have their own editor above.)
const SLIP_FIELDS = { // header fields shown per movement type
  OUTWARD: [['issued_to', 'Issued To / Site / Department'], ['requested_by', 'Requested By']],
  TRANSFER: [['from_location', 'From Location'], ['to_location', 'To Location'], ['requested_by', 'Requested By'], ['purpose', 'Purpose']],
  RETURN: [['issued_to', 'Returned From / Site'], ['against_issue_no', 'Original Issue No'], ['reason', 'Reason']],
  SCRAP: [['issued_to', 'From / Site'], ['reason', 'Reason']],
  JOB_OUT: [['to_location', 'Sent To'], ['purpose', 'Work']],
  JOB_IN: [['invoice_no', 'Challan / Invoice No'], ['purpose', 'Work']],
  ADJUST: [['reason', 'Reason']],
  OPENING: [],
  PRODUCED: [['purpose', 'Purpose']],
  MOVE: [['from_location', 'From'], ['to_location', 'To'], ['purpose', 'Purpose']],
};
export async function slipEditView(root) {
  // #/slip-edit/<TYPE>?doc=…&date=…
  const p = { ...qs(), type: decodeURIComponent(location.hash.split('?')[0].split('/')[2] || '') };
  if (p.type === 'INWARD') { location.hash = `#/grn-edit?doc=${encodeURIComponent(p.doc)}&date=${p.date}`; return; }
  const [d, items, projects] = await Promise.all([api(`/stock/doc?type=${encodeURIComponent(p.type)}&doc=${encodeURIComponent(p.doc)}&date=${p.date}`), refOptions('items'), refOptions('projects')]);
  const mayDelete = canDelete('stock_moves', state.user.role);
  const m0 = d.moves[0];
  const fields = [['date', 'Date', 'date'], ...(SLIP_FIELDS[p.type] || []), ['department', 'Department']];
  const head = Object.fromEntries(fields.map(([k]) => [k, m0[k] ?? '']));
  const lines = d.moves.map(m => ({ id: m.id, item_id: m.item_id, label: m.item_id_label, uom: m.uom, qty: m.qty, project_id: m.project_id || null, remarks: m.remarks || '' }));
  const removed = [];
  const body = h('div');
  const typeName = MOVE_TYPES[p.type]?.label || p.type;

  function render() {
    body.replaceChildren(
      h('div.card', h('div.form-grid',
        h('label', 'Slip No', h('input', { value: d.doc_no || '', disabled: true })),
        fields.map(([k, label, t]) => { const el = h('input', { type: t || 'text' }); el.value = head[k] ?? ''; el.oninput = () => { head[k] = el.value; }; return h('label', label, el); }))),
      h('div.card.flush', h('div.table-wrap', h('table.data.lines',
        h('thead', h('tr', h('th', '#'), h('th', 'Item *'), h('th', 'Qty *'), h('th', 'UOM'), h('th', 'Project'), h('th', 'Remark'), h('th'))),
        h('tbody', lines.map((ln, i) => h('tr',
          h('td.muted', i + 1),
          h('td', { style: { minWidth: '240px' } }, itemPicker(items, ln.item_id ? Number(ln.item_id) : null, { onPick: id => { ln.item_id = id || null; const it = items.find(x => x.id === id); if (it?.uom) { ln.uom = it.uom; render(); } } })),
          h('td', (() => { const q = h('input', { type: 'number', step: 'any', min: 0, style: { width: '90px' } }); q.value = ln.qty ?? ''; q.oninput = () => { ln.qty = q.value; }; return q; })()),
          h('td', ln.uom || ''),
          h('td', (() => { const ps = h('select', { style: { minWidth: '170px', maxWidth: '240px' } }, h('option', { value: '' }, '— no project (stock) —'), projects.map(o => h('option', { value: o.id, selected: Number(ln.project_id) === o.id }, o.label))); ps.onchange = () => { ln.project_id = ps.value ? Number(ps.value) : null; }; return ps; })()),
          h('td', (() => { const r = h('input', { style: { minWidth: '140px' } }); r.value = ln.remarks; r.oninput = () => { ln.remarks = r.value; }; return r; })()),
          h('td', (ln.id ? mayDelete : true) && lines.length > 1 ? h('button.icon-btn.del', { type: 'button', title: 'Remove this line', onclick: () => { if (ln.id) removed.push(ln.id); lines.splice(i, 1); render(); } }, '🗑') : null))))))),
      h('div', { style: { display: 'flex', gap: '8px', margin: '8px 0' } },
        h('button.btn', { type: 'button', onclick: () => { lines.push({ id: null, item_id: null, qty: '', uom: '', project_id: lines.at(-1)?.project_id ?? null, remarks: '' }); render(); } }, '+ Add line'),
        removed.length ? h('span.muted', { style: { alignSelf: 'center' } }, `${removed.length} line(s) will be removed when you save`) : null));
  }

  async function save(allowNegative = false) {
    const bad = lines.findIndex(l => !l.item_id || !(Number(l.qty) > 0 || p.type === 'ADJUST'));
    if (bad >= 0) { toast(`Line ${bad + 1}: choose the item and enter the quantity`, true); return; }
    const payload = { type: p.type, doc: p.doc, date: p.date, head, remove: removed, allowNegative,
      lines: lines.map(l => ({ id: l.id || undefined, item_id: Number(l.item_id), qty: Number(l.qty), project_id: l.project_id || null, remarks: l.remarks || '' })) };
    try {
      const r = await api('/stock/slip', { method: 'PUT', body: payload });
      clearRefCache('items');
      toast(`${typeName} ${r.doc || ''} saved: ${r.changed} changed, ${r.added} added, ${r.removed} removed`);
      location.hash = `#/stock-movements?type=${p.type}&q=${encodeURIComponent(r.doc || '')}`;
    } catch (e) {
      if (/Not enough stock/.test(e.message) && !allowNegative && hasFunction(state.user.role, 'allow_negative')) {
        const ok = await modal('Not enough stock', h('pre', { style: { whiteSpace: 'pre-wrap' } }, e.message), [{ label: 'Cancel', value: false }, { label: 'Save anyway', cls: 'danger solid', value: true }]);
        if (ok) return save(true);
        return;
      }
      throw e;
    }
  }
  root.replaceChildren(
    h('div.page-head', h('h1', `✏ ${typeName} ${d.doc_no || ''}`), h('div.actions',
      h('a.btn', { href: `#/print/stockdoc/${p.type}?doc=${encodeURIComponent(d.doc_no || '')}`, target: '_blank' }, '🖨 Print'),
      h('a.btn', { href: `#/stock-movements?type=${p.type}` }, 'Cancel'),
      h('button.btn.primary', { onclick: busy(() => save()) }, '💾 Save slip'))),
    h('p.muted', 'Change any line, add or remove lines, then save once. The date and the fields at the top apply to every line. Changing a quantity or item changes the stock.'),
    body);
  render();
}
