// 📦 Finished goods from Production to the main store (owner, 4 Dec 2026): what Production holds, tick, quantity, send.
// The store stock goes up at once and the store gets a pop-up (server/deptstore.js, deptMove).
import { h, api, state, toast, modal, today } from '../ui.js';
import { canWrite, hasFunction } from '../schema.js';
import { round2 } from '../calc.js';

export const maySendFg = () => canWrite('stock_moves', state.user.role) || hasFunction(state.user.role, 'production_post');

// only: item ids to show ticked (the goods of one production entry, or one row); without it every finished good, none ticked.
// Returns true when something was sent.
export async function sendFgToStore(only = null) {
  const ids = only ? new Set(only.map(Number)) : null;
  const held = (await api('/dept-stores/Production')).rows.filter(r => r.category === 'Finished Goods' && r.balance > 0);
  const rows = held.filter(r => !ids || ids.has(r.item_id));
  if (!rows.length) { toast(ids ? 'Production does not hold these finished goods any more: they are already in the store or sent on' : 'Production holds no finished goods now'); return false; }
  const picks = rows.map(r => {
    const tick = h('input', { type: 'checkbox', checked: !!ids, style: { width: 'auto' }, 'aria-label': r.name });
    const qty = h('input', { type: 'number', min: 0, max: r.balance, step: 'any', value: r.balance, style: { width: '90px' }, 'aria-label': `Quantity of ${r.name}` });
    qty.oninput = () => { tick.checked = Number(qty.value) > 0; };
    return { r, tick, qty };
  });
  const all = h('input', { type: 'checkbox', checked: !!ids, style: { width: 'auto' }, onchange: () => { for (const p of picks) p.tick.checked = all.checked; } });
  const date = h('input', { type: 'date', value: today(), max: today() }), note = h('input', { placeholder: 'optional' });
  const ok = await modal('📦 Transfer finished goods to the store', h('div.grid',
    h('p.muted', 'Tick what goes to the main store. It leaves the production stock and is in the store stock at once; the store gets a message.'),
    h('div.table-wrap', { style: { maxHeight: '50vh' } }, h('table.data', h('thead', h('tr', h('th', all), h('th', 'Finished good'), h('th.num', 'Production holds'), h('th.num', 'To the store'))),
      h('tbody', picks.map(p => h('tr', h('td', p.tick), h('td', [p.r.code, p.r.name].filter(Boolean).join(' · ')), h('td.num', `${round2(p.r.balance)} ${p.r.uom || ''}`), h('td.num', p.qty)))))),
    h('div.form-grid', h('label', 'Date', date), h('label', 'Remark', note))),
  [{ label: 'Cancel', value: false }, { label: '📦 Transfer to store', cls: 'good', value: true }], { wide: true });
  if (!ok) return false;
  const lines = picks.filter(p => p.tick.checked && Number(p.qty.value) > 0).map(p => ({ item_id: p.r.item_id, qty: Number(p.qty.value), uom: p.r.uom }));
  if (!lines.length) throw new Error('Tick at least one finished good');
  const r = await api('/stock/dept-move', { method: 'POST', body: { from: 'Production', to: 'Store', date: date.value, remarks: note.value, requested_by: state.user.name, lines } });
  toast(`${lines.length} finished good(s) are in the store: slip ${r.doc_no || ''}`);
  return true;
}
