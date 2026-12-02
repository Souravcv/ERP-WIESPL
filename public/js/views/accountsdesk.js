// Accounts desk: dispatch clearance, invoices not ready, bills and expenses to finish, material moved between sites.
// Server: server/accountsgate.js
import { h, api, toast, busy, modal, fmtDate, badge } from '../ui.js';
import { inr } from '../calc.js';
import { newRecord } from './list.js';

const rs = v => (v == null ? '—' : `₹ ${inr(v, 0)}`);
const TONE = { Held: 'bad', 'Not set': 'warn', Released: 'info', Cleared: 'good' };
const WORD = { Held: 'Held', 'Not set': 'Not held: advance not entered', Released: 'Released by GM', Cleared: 'May go' };

export async function accountsDeskView(root, tab = 'dispatch') {
  const d = await api('/accounts-desk'), reload = () => accountsDeskView(root, tab);
  const notReady = d.invoices.filter(i => !i.ok).length;
  const held = d.clearance.filter(c => c.state === 'Held').length, unset = d.clearance.filter(c => c.state === 'Not set').length;
  const TABS = [['dispatch', '🚚 Dispatch', held + unset], ['invoices', '🧾 Invoices', d.invoices.length], ['bills', '📥 Bills & expenses', d.bills.length + d.expenses.length], ['material', '🔁 Material moved', d.moved.length]];
  const table = (heads, rows, empty) => (rows.length ? h('div.table-wrap', h('table.data', { style: { fontSize: '14px' } }, h('thead', h('tr', heads.map(x => h(x.startsWith('#') ? 'th.num' : 'th', x.replace('#', ''))))), h('tbody', rows))) : h('p.muted', empty));

  const advance = c => busy(async () => {
    const v = h('input', { type: 'number', min: 0, step: '1', inputmode: 'numeric', value: c.due ?? '' }), why = h('input', { placeholder: 'needed for 0 or a lower amount' });
    if (!(await modal(`Advance before dispatch: ${c.name}`, h('div.grid', h('label', 'Amount due before dispatch, with GST (₹)', v), h('label', 'Reason', why), h('p.muted', `Received so far ${rs(c.received)}. Until the rest has come, no challan of this project can be dispatched.`)),
      [{ label: 'Cancel', value: false }, { label: 'Save', cls: 'primary', value: true }]))) return;
    await api(`/accounts-desk/${c.id}/advance`, { method: 'PUT', body: { advance_due: v.value, reason: why.value } }); toast('Saved'); reload();
  });
  const release = c => busy(async () => {
    const hold = c.state === 'Released', why = h('textarea', { rows: 2 });
    if (!(await modal(hold ? `Hold ${c.name} again?` : `Release ${c.name} without the advance`, h('div.grid', h('label', hold ? 'Note' : 'Reason *', why)), [{ label: 'Cancel', value: false }, { label: hold ? 'Hold again' : 'Release', cls: hold ? 'primary' : 'danger solid', value: true }]))) return;
    await api(`/accounts-desk/${c.id}/release`, { method: 'POST', body: { reason: why.value, hold } }); toast(hold ? 'Held again' : 'Released; the store is told'); reload();
  });

  const views = {
    dispatch: () => h('div.card', h('h2', 'May material go to the site?'),
      h('p.muted', 'Held = the advance has not come, so challans and issue slips to the site are refused. The advance is taken from the sales order, or entered here. Running projects without an advance on file are not held until you enter it.'),
      d.clearance.length ? d.clearance.map(c => h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px 16px', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', borderTop: '1px solid var(--border)' } },
        h('div', { style: { flex: '1 1 240px', minWidth: 0 } }, h('a', { href: `#/view/projects/${c.id}` }, h('strong', c.name)), ' ', h(`span.badge.${TONE[c.state]}`, WORD[c.state]),
          h('div', { style: { fontSize: '13px' } }, c.due == null ? null : `Advance ${rs(c.due)}${c.from === 'Sales order' ? ' (sales order)' : ''} · received ${rs(c.received)}`, c.state === 'Held' && c.short ? h('strong', { style: { color: 'var(--bad)' } }, ` · ${rs(c.short)} to come`) : null),
          h('div.muted', { style: { fontSize: '12px' } }, [c.drafts ? `${c.drafts} draft challan(s) waiting` : null, c.last ? `last sent ${fmtDate(c.last)}` : null, c.release].filter(Boolean).join(' · '))),
        h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, d.may.advance ? h('button.btn', { onclick: advance(c) }, c.due == null ? 'Enter advance' : 'Change') : null,
          d.may.receipt ? h('button.btn', { onclick: () => newRecord('payments', { kind: 'Advance (against sales order)', ...(c.sales_order_id ? { sales_order_id: c.sales_order_id } : { project_id: c.id }), ...(c.customer_id ? { customer_id: c.customer_id } : {}), ...(c.short ? { amount: c.short } : {}) }) }, '💰 Received') : null,
          d.may.release && ['Held', 'Released'].includes(c.state) ? h('button.btn', { onclick: release(c) }, c.state === 'Released' ? 'Hold again' : 'Release') : null))) : h('p.muted', 'No running projects.')),
    invoices: () => h('div.card', h('h2', `Draft tax invoices: ${notReady} not ready`), h('p.muted', 'An invoice can be issued only when everything it depends on is done.'),
      table(['Invoice', '#Amount', 'Not done yet'], d.invoices.map(i => h('tr', h('td', h('a', { href: `#/view/invoices/${i.id}` }, i.customer || `Draft #${i.id}`), h('div.muted', { style: { fontSize: '12px' } }, [fmtDate(i.date), i.project, i.milestone].filter(Boolean).join(' · '))), h('td.num', rs(i.total)),
        h('td', i.ok ? h('span.badge.good', 'Ready to issue') : i.checks.filter(c => !c.ok).map(c => h('div', { style: { color: 'var(--bad)', fontSize: '13px' } }, `❌ ${c.text} `, c.href ? h('a', { href: c.href }, 'Open ›') : null)))), ), 'No draft invoices.')),
    bills: () => h('div', h('div.card', h('h2', 'Expenses waiting for approval'), table(['Voucher', 'For', '#Amount'], d.expenses.map(x => h('tr', h('td', h('a', { href: `#/view/expenses/${x.id}` }, x.voucher_no), h('div.muted', { style: { fontSize: '12px' } }, `${fmtDate(x.date)} · ${x.requested_by || ''}`)), h('td', `${x.category} – ${x.payee}`, h('div.muted', { style: { fontSize: '12px' } }, x.project || 'Office')), h('td.num', rs(x.amount)))), 'None.')),
      h('div.card', h('h2', 'Vendor bills to complete'), table(['Bill', '#Amount', 'Missing'], d.bills.map(b => h('tr', h('td', h('a', { href: `#/edit/vendor_bills/${b.id}` }, b.bill_no), h('div.muted', { style: { fontSize: '12px' } }, `${fmtDate(b.bill_date)} · ${b.vendor || ''}`)), h('td.num', rs(b.amount)), h('td', b.todo))), 'None.')),
      h('div.card', h('h2', `Material received, no vendor bill entered: ${d.no_bill.n} POs, ${rs(d.no_bill.value)}`), table(['PO', '#Received value', 'Last GRN', ''], d.no_bill.rows.map(x => h('tr', h('td', h('a', { href: `#/view/purchase_orders/${x.id}` }, x.po_no), h('div.muted', { style: { fontSize: '12px' } }, x.vendor || '')), h('td.num', rs(x.value)), h('td', fmtDate(x.last)), h('td', h('a', { href: `#/view/purchase_orders/${x.id}` }, 'Enter bill ›')))), 'None.')),
      d.pos_unlinked && d.may.link ? h('div.card', h('strong', `${d.pos_unlinked} POs have no project. `), h('a', { href: '#/po-links' }, 'Link them ›')) : null),
    material: () => h('div.card', h('h2', 'Material bought for one site, used for another'), h('p.muted', 'The cost goes to the site that used it. Purchase buys it again if the first site still needs it.'),
      table(['When', 'Material', 'From → to', 'Reason'], d.moved.map(m => h('tr', h('td', fmtDate(m.at), h('div.muted', { style: { fontSize: '12px' } }, m.by_user)), h('td', `${inr(m.qty, 3).replace(/\.?0+$/, '')} ${m.uom || ''} ${m.item}`, h('div.muted', { style: { fontSize: '12px' } }, m.doc_no || '')), h('td', `${m.from_name} → ${m.to_name || 'other use'}`), h('td', m.reason))), 'None yet.')),
  };
  root.replaceChildren(h('div.page-head', h('h1', '🧮 Accounts desk'), h('div.actions', h('a.btn', { href: '#/list/payments' }, '💰 Receipts'), h('a.btn', { href: '#/receivables' }, '📒 Receivables'), h('a.btn', { href: '#/payables' }, '💼 Payables'), h('a.btn', { href: '#/bank-reco' }, '🏦 Bank'))),
    h('div.tabs.wrap', TABS.map(([k, l, n]) => h('button', { class: k === tab ? 'active' : '', onclick: () => { location.hash = `#/accounts/${k}`; } }, n ? `${l} (${n})` : l))), (views[tab] || views.dispatch)());
}
