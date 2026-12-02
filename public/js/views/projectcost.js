// Project budget & profit (one project) and the site expense form (phone). Server: server/projectcost.js
import { h, api, toast, busy, modal, confirmBox, fmtDate, today, state } from '../ui.js';
import { inr } from '../calc.js';

const rs = v => (v == null ? '—' : `${v < 0 ? '−' : ''}₹ ${inr(Math.abs(v), 0)}`);
const signed = v => `${v < 0 ? '−' : ''}${inr(Math.abs(v), 0)}`;
const tone = v => (v < 0 ? { color: 'var(--bad)', fontWeight: 600 } : v > 0 ? { color: 'var(--good)', fontWeight: 600 } : {});

export async function projectCostView(root, id) {
  const reload = () => projectCostView(root, id);
  const c = await api(`/project-cost/${id}`);
  const rev = c.revenue;
  const mark = c.complete ? '' : ' ⚠';
  const kpi = (label, value, sub, style) => h('div.kpi', h('div.label', label), h('div.value', { style: style || {} }, value), sub ? h('div.sub', sub) : null);

  const banner = c.on ? null : h('div.card', { style: { borderLeft: '4px solid var(--warn)' } }, h('p', 'Only the admin sees this now. Switch it on when the figures are ready: the GM, MD and Finance Head then see budget and profit, and people on projects get the Site expense form.'),
    h('button.btn.primary', { onclick: busy(async () => {
      if (!(await confirmBox('Switch project costing on for the GM, MD, Finance Head and the site teams?', 'Switch on'))) return;
      await api('/project-cost/switch', { method: 'PUT', body: { on: true } }); state.settings.project_cost_on = '1'; toast('Project costing is on'); reload();
    }) }, 'Switch on'));

  const missing = c.complete ? null : h('details.card', { open: window.innerWidth > 700, style: { borderLeft: '4px solid var(--warn)' } },
    h('summary', { style: { fontWeight: 600, minHeight: '32px', cursor: 'pointer' } }, `⚠ Data incomplete: ${c.missing.length} missing`), h('p.muted', 'Cost and profit are only right when these are done.'),
    h('ul', { style: { paddingLeft: '20px' } }, c.missing.map(m => h('li', m.text, m.href ? [' ', h('a', { href: m.href }, 'Open ›')] : null))));

  const kpis = h('div.kpis.tight',
    kpi(`Profit so far${mark}`, c.profit == null ? 'No invoice yet' : rs(c.profit), 'before staff salary and office costs', c.profit == null ? { fontSize: '16px' } : tone(c.profit)),
    kpi(`Margin${mark}`, c.margin_pct == null ? '—' : `${c.margin_pct}%`, 'of net sales'),
    kpi('Budget', c.has_budget ? rs(c.budget) : 'Not entered', c.planned_profit != null ? `planned profit ${rs(c.planned_profit)}` : null),
    kpi('Actual cost', rs(c.actual), 'without claimable GST'),
    kpi(c.saving < 0 && c.has_budget ? 'Over budget' : 'Left in budget', c.has_budget ? rs(Math.abs(c.saving)) : '—', null, c.has_budget ? tone(c.saving) : null),
    kpi('Order value', c.order_value ? rs(c.order_value) : 'Not entered', 'without GST'),
    kpi('Sales billed', rs(rev.basic), 'tax invoices, without GST'),
    kpi('Credit notes', rs(rev.credit_notes)),
    kpi('Net sales', rs(rev.net), 'billed − credit notes'),
    kpi('Ordered on POs', rs(c.committed), 'not in the cost'),
    kpi('Received', rs(rev.received), 'incl. GST and TDS'),
    kpi('Still to receive', rs(rev.invoiced_incl - rev.received), 'on issued invoices'),
    kpi('GST claimable', rs(c.gst.itc), c.gst.blocked ? `not claimable ${rs(c.gst.blocked)}, in the cost` : 'on bills and expenses entered'),
    kpi('GST to pay', rs(c.gst.net), 'indicative, not the return'));

  const docs = list => (list.length ? h('div.table-wrap', h('table.data', { style: { fontSize: '13px' } }, h('tbody', list.map(d => h('tr',
    h('td', h('a', { href: d.href }, `${d.kind} ${d.no || ''}`), h('div.muted', { style: { fontSize: '12px' } }, [fmtDate(d.date), d.what].filter(Boolean).join(' · '))),
    h('td.num', rs(d.amount))))))) : h('p.muted', 'Nothing entered.'));
  const open = new Set();
  const body = h('tbody');
  const draw = () => body.replaceChildren(...c.heads.flatMap(x => [
    h('tr.clickable', { tabindex: 0, 'aria-expanded': String(open.has(x.head)), onclick: () => { open.has(x.head) ? open.delete(x.head) : open.add(x.head); draw(); }, onkeydown: e => { if (e.key === 'Enter') e.currentTarget.click(); } },
      h('td', `${open.has(x.head) ? '▾' : '▸'} ${x.head}`), h('td.num', c.has_budget ? inr(x.budget, 0) : '—'), h('td.num', inr(x.actual, 0)),
      h('td.num', { style: c.has_budget ? tone(x.saving) : {} }, !c.has_budget ? '—' : signed(x.saving))),
    open.has(x.head) ? h('tr', h('td', { colSpan: 4 }, docs(x.sources))) : null].filter(Boolean)));
  draw();
  const table = h('div.card', h('h2', 'Budget and actual cost (₹, without GST)'), h('p.muted', 'Tap a line to see its documents. Red = over budget.'),
    h('div.table-wrap', h('table.data.budget-table', h('thead', h('tr', h('th', ''), h('th.num', 'Budget'), h('th.num', 'Actual'), h('th.num', 'Saving'))), body,
      h('tfoot', h('tr', { style: { fontWeight: 600 } }, h('td', 'Total'), h('td.num', c.has_budget ? inr(c.budget, 0) : '—'), h('td.num', inr(c.actual, 0)),
        h('td.num', { style: c.has_budget ? tone(c.saving) : {} }, !c.has_budget ? '—' : signed(c.saving)))))));

  root.replaceChildren(...[
    h('div.page-head', h('h1', `💹 ${c.project.name}`), h('div.actions', h('button.btn.primary', { onclick: () => budgetDialog(c, reload) }, c.has_budget ? '✏️ Change budget' : '➕ Enter budget'),
      h('a.btn', { href: `#/project-analysis/${id}` }, '📈 Purchases'), h('a.btn', { href: `#/view/projects/${id}` }, 'Project'))),
    h('p.muted', [c.project.no, c.project.customer, c.project.stage].filter(Boolean).join(' · ')),
    banner, missing, kpis, table, h('div.card', h('h2', 'Sales documents'), docs(rev.sources)),
  ].filter(Boolean));
}

async function budgetDialog(c, reload) {
  const start = c.has_budget ? Object.fromEntries(c.heads.map(x => [x.head, x.budget])) : c.from_order || {};
  const total = h('strong');
  const inputs = c.heads.map(x => [x.head, h('input', { type: 'number', min: 0, step: '1', inputmode: 'numeric', value: start[x.head] || '', oninput: () => sum() })]);
  const sum = () => { const t = inputs.reduce((s, [, i]) => s + (Number(i.value) || 0), 0); total.textContent = `Total ${rs(t)}${c.order_value ? ` · planned profit ${rs(c.order_value - t)}` : ''}`; };
  sum();
  const ok = await modal('Budget (₹, without GST)', h('div.grid', !c.has_budget && c.from_order ? h('p.muted', 'Filled from the order acceptance. Change what is different.') : null,
    ...inputs.map(([k, i]) => h('label', k, i)), total), [{ label: 'Cancel', value: false }, { label: 'Save budget', cls: 'primary', value: true }]);
  if (!ok) return;
  try {
    await api(`/project-cost/${c.project.id}/budget`, { method: 'PUT', body: { heads: Object.fromEntries(inputs.map(([k, i]) => [k, Number(i.value) || 0])) } });
    toast('Budget saved'); reload();
  } catch (e) { toast(e.message, true); }
}

// ---------------------------------------------------------------- site expense (phone): six fields, the bill photo, send
const LAST = 'wiespl-site-expense-project';
const last = v => { try { if (v) localStorage.setItem(LAST, v); return localStorage.getItem(LAST); } catch { return null; } };
// longest side 1600 px: quick on mobile data, the bill still readable
async function smaller(file) {
  const bmp = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

export async function siteExpenseView(root) {
  const d = await api('/site-expenses');
  let photo = null;
  const project = h('select', { required: true }, h('option', { value: '' }, '— choose —'), d.projects.map(x => h('option', { value: x.id }, x.name)));
  if (d.projects.some(x => String(x.id) === last())) project.value = last();
  const category = h('select', d.categories.map(x => h('option', x)));
  const amount = h('input', { type: 'number', min: 1, step: '0.01', inputmode: 'decimal', required: true, style: { fontSize: '22px' } });
  const payee = h('input', { required: true, maxLength: 120, placeholder: 'shop, driver, labour name' });
  const what = h('input', { maxLength: 500, placeholder: 'optional' });
  const date = h('input', { type: 'date', value: today(), max: today() });
  const dateBox = h('details', h('summary', 'Paid today. Another day?'), date);
  const shot = h('img', { alt: 'Bill photo', style: { display: 'none', maxWidth: '100%', maxHeight: '220px', borderRadius: '8px' } });
  const cam = h('input', { type: 'file', accept: 'image/*', capture: 'environment', style: { display: 'none' }, onchange: async () => {
    const f = cam.files[0]; cam.value = '';
    if (!f) return;
    try { photo = await smaller(f); shot.src = photo; shot.style.display = ''; camBtn.textContent = '📷 Take it again'; } catch { toast('This picture cannot be read; take it with the camera', true); }
  } });
  const camBtn = h('button.btn', { type: 'button', style: { width: '100%', minHeight: '52px' }, onclick: () => cam.click() }, '📷 Photo of the bill');
  const form = h('form.card', { style: { maxWidth: '520px', display: 'grid', gap: '12px' }, onsubmit: busy(async e => {
    e.preventDefault();
    if (!photo && !(await confirmBox('Send without a bill photo? Accounts will see that it is missing.', 'Send without photo'))) return;
    const x = await api('/site-expenses', { method: 'POST', body: { project_id: Number(project.value), category: category.value, amount: Number(amount.value), payee: payee.value, description: what.value, date: date.value, photo } });
    last(project.value); toast(`${x.voucher_no} sent to Accounts`); await siteExpenseView(root);
  }) },
  h('label', 'Project', project), h('label', 'Amount paid (₹)', amount), h('label', 'For', category), h('label', 'Paid to', payee), h('label', 'Note', what),
  camBtn, cam, shot, dateBox, h('button.btn.primary', { type: 'submit', style: { width: '100%', minHeight: '52px' } }, 'Send for approval'));
  const mine = h('div.card', { style: { maxWidth: '520px' } }, h('h2', 'My last expenses'), d.mine.length ? h('div.table-wrap', h('table.data', { style: { fontSize: '14px' } }, h('tbody', d.mine.map(x => h('tr',
    h('td', h('div', `${x.category} – ${x.payee}`), h('div.muted', { style: { fontSize: '12px' } }, `${fmtDate(x.date)} · ${x.project || ''} · ${x.status === 'Pending Approval' ? `Waiting for ${x.approval_stage || 'approval'}` : x.status}`),
      x.photo ? h('a', { href: `/api/site-expenses/photo/${x.photo}`, target: '_blank' }, 'Bill photo') : h('span.muted', 'No photo')),
    h('td.num', rs(x.amount))))))) : h('p.muted', 'Nothing sent yet.'));
  root.replaceChildren(h('div.page-head', h('h1', '💵 Site expense')), form, mine);
}
