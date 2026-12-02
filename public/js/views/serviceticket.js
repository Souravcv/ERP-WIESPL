// On a complaint: what the issue was and how it was solved, and its invoice (material at store value + company %,
// approval, then email or WhatsApp to the client). Server: server/servicebill.js (owner, 2 Dec 2026)
import { h, api, state, toast, modal, busy, badge, fmtDate, today, refOptions } from '../ui.js';
import { canWrite } from '../schema.js';
import { inr, round2 } from '../calc.js';
import { itemPicker, sendInvoiceDialog } from './form.js';

const rs = v => `₹ ${inr(v)}`;
const gap = (a, b) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 864e5));
const field = (k, v) => (v ? h('div', h('div.muted', { style: { fontSize: '12px' } }, k), h('div', { style: { whiteSpace: 'pre-wrap' } }, v)) : null);

export function ticketPanel(row, reload) {
  const bills = h('div', h('p.muted', 'Loading…')), done = ['Closed', 'Resolved'].includes(row.status), can = canWrite('service_tickets', state.user.role);
  const post = (url, body) => api(url, { method: 'POST', body: body || {} });

  // ---------------------------------------------------------------- how it was solved
  const solve = async () => {
    const text = h('textarea', { rows: 4, placeholder: 'What was found and what was done, e.g. "ODU 2 fan motor faulty, motor changed, gas topped up, cooling OK"' }); text.value = row.resolution || '';
    const who = h('input', { value: row.assigned_to || state.user.name, list: 'svc-people' }), day = h('input', { type: 'date', value: row.closed_date || today(), max: today(), min: row.date }), st = h('select', ['Closed', 'In Progress', 'Waiting for Parts'].map(s => h('option', { value: s }, s)));
    st.value = done || row.status === 'Open' ? 'Closed' : row.status;
    const ok = await modal(`How was ${row.ticket_no} solved?`, h('div.grid', h('p', h('b', 'Issue: '), row.complaint), h('label', 'Solution *', text), h('label', 'Attended by', who, h('datalist', { id: 'svc-people' }, (state.people || []).map(p => h('option', { value: p.name })))),
      h('label', 'Status', st), h('label', 'Date of completion', day)), [{ label: 'Cancel', value: false }, { label: '💾 Save', cls: 'primary', action: async () => {
      if (!text.value.trim()) throw new Error('Write how it was solved');
      await api(`/service_tickets/${row.id}`, { method: 'PUT', body: { resolution: text.value.trim(), assigned_to: who.value.trim() || null, status: st.value, closed_date: st.value === 'Closed' ? day.value : null } });
      return true;
    } }]);
    if (ok) { toast('Saved'); reload(); }
  };

  // ---------------------------------------------------------------- the invoice
  const load = () => api(`/service_tickets/${row.id}/bills`).then(draw).catch(e => bills.replaceChildren(h('p.muted', e.message)));
  function draw(d) {
    const step = (on, label, sub) => h('span.svc-step' + (on ? '.on' : ''), on ? '✓ ' : '○ ', label, sub ? h('span.muted', ` ${sub}`) : null);
    const one = b => h('div.svc-bill', h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' } }, h('b', b.no || 'Draft'), badge(b.status === 'Draft' ? (b.approval || 'Draft') : b.status), h('span', { style: { marginLeft: 'auto', fontWeight: 600 } }, rs(b.total))),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px 16px', margin: '6px 0', fontSize: '13px' } }, step(true, 'Made', fmtDate(b.date)), step(b.approval === 'Approved', 'Approved', b.approval === 'Approved' ? b.ap?.decided_by : b.approval === 'Pending Approval' ? 'waiting' : b.approval === 'Rejected' ? 'sent back' : ''), step(!!b.sent, 'Sent', b.sent), step(b.received > 0 && b.received >= b.total - 1, 'Paid', b.received > 0 ? rs(b.received) : '')),
      b.approval === 'Rejected' ? h('p', { style: { color: 'var(--bad)', margin: '4px 0' } }, `Sent back by ${b.ap?.decided_by || ''}${b.ap?.comments ? `: ${b.ap.comments}` : ''}. Change it and send it again.`) : null,
      h('div.table-wrap', h('table.data', { style: { fontSize: '13px' } }, h('thead', h('tr', h('th', 'Material / charges'), h('th.num', 'Qty'), h('th.num', 'Rate'), h('th.num', 'Amount'))),
        h('tbody', b.shown.map(l => h('tr', h('td', l.description), h('td.num', `${l.qty} ${l.uom || ''}`), h('td.num', inr(l.rate)), h('td.num', inr(round2(l.qty * l.rate))))), h('tr', h('td', { colspan: 3, style: { textAlign: 'right' } }, `GST ${rs(b.tax)} · Total`), h('td.num', h('b', inr(b.total))))))),
      b.cost != null && b.lines?.some(l => l.cost > 0) ? h('p.muted', { style: { fontSize: '12px' } }, `Only for approvers: the material is ${rs(b.cost)} at store value, sold at ${rs(b.material)} (company ${b.margin_pct}%).`) : null,
      h('div.toolbar', { style: { marginBottom: 0 } },
        b.may.decide ? h('a.btn.good', { href: `#/view/approvals/${b.may.decide}` }, '✔ Approve or send back') : null,
        b.may.edit ? h('button.btn', { type: 'button', onclick: busy(() => edit(d, b)) }, '✏ Change') : null,
        b.may.submit ? h('button.btn.primary', { type: 'button', onclick: busy(async () => { await post(`/invoices/${b.id}/service-submit`); toast('Sent for approval'); window.dispatchEvent(new Event('approvals-changed')); load(); }) }, '📨 Send for approval') : null,
        b.may.send ? h('button.btn.good', { type: 'button', onclick: busy(async () => { await sendInvoiceDialog(await api(`/invoices/${b.id}`)); load(); }) }, b.sent ? '📤 Send again' : '📤 Send to client') : null,
        h('a.btn', { href: `#/print/invoice/${b.id}`, target: '_blank' }, '🖨 PDF')));
    const cover = d.ticket.cover;
    bills.replaceChildren(...[
      cover ? h('p', h('span.badge' + (/chargeable/i.test(cover) ? '.warn' : '.good'), cover), /chargeable/i.test(cover) ? ' Charge the client for this call.' : ' Check the agreement: what it covers is not charged.') : h('p.muted', 'No AMC or warranty is linked to this complaint.'),
      ...d.bills.map(one),
      d.bills.length ? null : h('p.muted', 'No invoice yet. Add the material used: the price comes from the store value, and the invoice goes for approval before the client gets it.'),
      d.may.make ? h('button.btn' + (d.bills.some(b => b.status !== 'Cancelled') ? '' : '.primary'), { type: 'button', onclick: busy(() => edit(d, null)) }, d.bills.length ? '+ Another invoice' : '🧾 Add material and make the invoice') : null].filter(Boolean));
  }

  // Material, charges and the total; a store item brings its client price by itself.
  async function edit(d, b) {
    const items = await refOptions('items').catch(() => []), boss = d.may.approve;
    let lines = b ? b.lines.map(l => ({ item_id: l.item_id, description: l.name, qty: l.qty, uom: l.uom, rate: l.rate, gst: l.gst, store: !!l.item_id && l.auto > 0, cost: l.cost })) : [{}];
    let charges = b ? b.charges.map(c => ({ ...c })) : [{ what: 'Service / visit charges', amount: '' }];
    const body = h('div'), sum = h('div', { style: { textAlign: 'right', fontSize: '15px', margin: '10px 0' } }), terms = h('textarea', { rows: 2 }), margin = boss ? h('input', { type: 'number', min: 0, value: b?.margin_pct ?? d.margin_pct, style: { width: '90px' } }) : null;
    terms.value = b?.notes ?? d.terms;
    const total = () => {
      const net = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.rate) || 0), 0), gst = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.rate) || 0) * (l.gst ?? 18) / 100, 0), c = charges.reduce((s, x) => s + (Number(x.amount) || 0), 0);
      sum.replaceChildren(`Without GST ${rs(round2(net + c))} · GST ${rs(round2(gst + c * 0.18))} · `, h('b', `Total ${rs(round2(net + gst + c * 1.18))}`));
    };
    const num = (o, k, w, extra = {}) => h('input', { type: 'number', min: 0, step: 'any', value: o[k] ?? '', style: { width: w }, oninput: e => { o[k] = e.target.value; total(); }, ...extra });
    const paint = () => {
      body.replaceChildren(h('h3', 'Material'), ...lines.map((l, i) => h('div.svc-line',
        h('div', { style: { flex: '1 1 260px', minWidth: 0 } }, l.free ? h('input', { value: l.description || '', placeholder: 'Material not in the store list', style: { width: '100%' }, oninput: e => { l.description = e.target.value; } }) : itemPicker(items, l.item_id || null, { onPick: async id => {
          if (!id) { Object.assign(l, { item_id: null, rate: '', store: false }); paint(); return; }
          const x = await api(`/service/price/${id}`).catch(e => { toast(e.message, true); return null; });
          if (!x) return;
          Object.assign(l, { item_id: id, description: x.name, uom: x.uom, gst: x.gst, cost: x.cost, store: x.rate != null, rate: x.rate == null ? '' : boss && margin ? round2(x.cost * (1 + (Number(margin.value) || 0) / 100)) : x.rate, qty: l.qty || 1 });
          if (x.rate == null) toast(`${x.name} has no price in the store: type the price for the client`, true);
          paint();
        } })),
        h('label', 'Qty', num(l, 'qty', '80px')), h('label', 'Unit', l.free ? h('input', { value: l.uom || 'Nos', style: { width: '70px' }, oninput: e => { l.uom = e.target.value; } }) : h('input', { value: l.uom || '', readOnly: true, style: { width: '70px' } })),
        h('label', 'Rate ₹', num(l, 'rate', '110px', { readOnly: l.store && !boss, title: l.store && !boss ? 'From the store value; only who approves may change it' : '' })),
        h('button.icon-btn.del', { type: 'button', title: 'Remove', onclick: () => { lines.splice(i, 1); paint(); } }, '✕'), boss && l.cost > 0 ? h('div.muted', { style: { flexBasis: '100%', fontSize: '12px' } }, `Store value ${rs(l.cost)}`) : null)),
      h('div.toolbar', h('button.btn.small', { type: 'button', onclick: () => { lines.push({}); paint(); } }, '+ Store material'), h('button.btn.small', { type: 'button', onclick: () => { lines.push({ free: true, uom: 'Nos' }); paint(); } }, '+ Other material'),
        boss ? h('label', { style: { marginLeft: 'auto', display: 'flex', gap: '6px', alignItems: 'center' } }, 'Company %', margin) : null),
      h('h3', 'Charges'), ...charges.map((c, i) => h('div.svc-line', h('input', { value: c.what || '', placeholder: 'Service / visit / travel', style: { flex: '1 1 220px' }, oninput: e => { c.what = e.target.value; } }), h('label', 'Amount ₹ (without GST)', num(c, 'amount', '130px')), h('button.icon-btn.del', { type: 'button', title: 'Remove', onclick: () => { charges.splice(i, 1); paint(); } }, '✕'))),
      h('button.btn.small', { type: 'button', onclick: () => { charges.push({}); paint(); } }, '+ Charges'), sum, h('label', 'Terms (printed)', terms));
      total();
    };
    if (b) for (const l of lines) l.free = !l.item_id;
    if (margin) margin.onchange = () => { for (const l of lines) if (l.store && l.cost > 0) l.rate = round2(l.cost * (1 + (Number(margin.value) || 0) / 100)); paint(); };
    paint();
    const save = submit => async () => {
      const keep = lines.filter(l => l.item_id || String(l.description || '').trim());
      const r = await post(`/service_tickets/${row.id}/bill`, { invoice_id: b?.id, lines: keep.map(l => ({ item_id: l.item_id || null, description: l.description, qty: l.qty, uom: l.uom, rate: l.rate })), charges, terms: terms.value, submit, ...(margin ? { margin_pct: margin.value } : {}) });
      toast(submit ? `${r.invoice_no} sent for approval` : `${r.invoice_no} saved`);
      return true;
    };
    const waiting = b?.approval === 'Pending Approval';
    const ok = await modal(`${b ? `Change ${b.no}` : 'Invoice'} for ${d.customer?.name || row.hospital}`, h('div', d.customer ? null : h('p.muted', `${row.hospital} is not linked to a customer: the CRM looks it up by name and city, or makes it.`), body),
      waiting ? [{ label: 'Cancel', value: false }, { label: '💾 Save (stays in approval)', cls: 'primary', action: save(true) }] : [{ label: 'Cancel', value: false }, { label: '💾 Save as draft', action: save(false) }, { label: '📨 Save and send for approval', cls: 'primary', action: save(true) }], { wide: true });
    if (ok) { window.dispatchEvent(new Event('approvals-changed')); load(); }
  }

  load();
  return h('div', h('div.svc-two',
    h('div.card', h('h2', '❓ What was the issue'), h('div.grid', field('Problem', row.complaint), field('Part', row.equipment), field('Hospital', [row.hospital, row.city].filter(Boolean).join(', ')), field('Told by', [row.contact_person, row.contact_no].filter(Boolean).join(' · ')), field('Date', `${fmtDate(row.date)} · ${row.mode || ''}`))),
    h('div.card', { style: { borderLeft: `4px solid var(--${done ? 'good' : 'warn'})` } }, h('h2', done ? '✅ How it was solved' : '⏳ Not solved yet'), h('div.grid', row.resolution ? field('Solution', row.resolution) : h('p.muted', done ? 'The solution is not written.' : 'Write the solution when the work is done.'), field('Attended by', row.assigned_to),
      done ? field('Completed', row.closed_date ? `${fmtDate(row.closed_date)} · ${gap(row.date, row.closed_date)} day(s)` : 'Date not written') : field('Open for', `${gap(row.date, today())} day(s)`), field('Remark', row.remark)),
    can ? h('button.btn' + (done ? '' : '.primary'), { type: 'button', style: { marginTop: '10px' }, onclick: busy(solve) }, done ? '✏ Change the solution' : '✔ Write the solution') : null)),
  h('div.card', h('h2', '🧾 Invoice to the client'), bills));
}

// In the approval request of a service invoice: the complaint, and cost against price.
export function billApproval(invoiceId, ticketId) {
  const box = h('div.card', h('p.muted', 'Loading…'));
  Promise.all([api(`/service_tickets/${ticketId}/bills`), api(`/service_tickets/${ticketId}`).catch(() => null)]).then(([d, t]) => {
    const b = d.bills.find(x => x.id === Number(invoiceId));
    box.replaceChildren(h('h2', `🛠️ Complaint ${d.ticket.no}: ${[d.ticket.hospital, d.ticket.city].filter(Boolean).join(', ')}`), t ? h('div.grid', field('Issue', t.complaint), field('Solution', t.resolution || 'Not written yet'), field('Cover', t.cover || 'No AMC or warranty linked')) : null,
      b?.lines?.length ? h('div.table-wrap', { style: { marginTop: '10px' } }, h('table.data', { style: { fontSize: '13px' } }, h('thead', h('tr', h('th', 'Material'), h('th.num', 'Qty'), h('th.num', 'Store value ₹'), h('th.num', 'Client rate ₹'), h('th.num', 'Difference ₹'))),
        h('tbody', b.lines.map(l => h('tr', h('td', l.name, l.item_id ? null : h('div.muted', 'Not a store item')), h('td.num', `${l.qty} ${l.uom}`), h('td.num', l.cost > 0 ? inr(l.cost) : 'no price'), h('td.num', inr(l.rate)), h('td.num', l.cost > 0 ? inr(round2(l.qty * (l.rate - l.cost))) : '—')))))) : null,
      h('div.toolbar', { style: { marginTop: '10px' } }, h('a.btn', { href: `#/view/service_tickets/${ticketId}` }, 'Open the complaint to change the price')));
  }).catch(e => box.replaceChildren(h('p.muted', e.message)));
  return box;
}
