// Project budget & profit (one project) and the site expense form (phone). Server: server/projectcost.js
import { h, api, toast, busy, modal, confirmBox, fmtDate, today, state, download } from '../ui.js';
import { inr } from '../calc.js';

const rs = v => (v == null ? '—' : `${v < 0 ? '−' : ''}₹ ${inr(Math.abs(v), 0)}`);
const signed = v => `${v < 0 ? '−' : ''}${inr(Math.abs(v), 0)}`;
const tone = v => (v < 0 ? { color: 'var(--bad)', fontWeight: 600 } : v > 0 ? { color: 'var(--good)', fontWeight: 600 } : {});

export async function projectCostView(root, id) {
  const reload = () => projectCostView(root, id);
  const c = await api(`/project-cost/${id}`);
  const rev = c.revenue, bs = c.budget_state;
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

  const g = c.gst, due = rev.invoiced_incl - rev.received;
  const kpis = h('div.kpis.tight',
    kpi('Order amount', c.order_value ? rs(c.order_value) : 'Not entered', 'without GST'),
    kpi('Estimated cost', c.has_budget ? rs(c.budget) : 'Not entered', bs ? (bs.status === 'Approved' ? `Rev ${bs.rev}, approved by ${bs.approved_by}` : `Rev ${bs.rev}, not approved`) : null),
    kpi(`Actual cost${mark}`, rs(c.actual), `ordered on POs ${rs(c.committed)}`),
    kpi('Estimated profit', rs(c.planned_profit)),
    kpi(`Actual profit${mark}`, c.profit == null ? 'No invoice yet' : rs(c.profit), 'before staff salary and office costs', c.profit == null ? { fontSize: '16px' } : tone(c.profit)),
    kpi('Estimated margin', c.planned_margin == null ? '—' : `${c.planned_margin}%`),
    kpi(`Actual margin${mark}`, c.margin_pct == null ? '—' : `${c.margin_pct}%`, 'of net sales', c.margin_pct == null ? null : tone(c.margin_pct)),
    kpi(c.has_budget && c.saving < 0 ? 'Budget excess' : 'Budget saving', c.has_budget ? rs(Math.abs(c.saving)) : '—', null, c.has_budget ? tone(c.saving) : null),
    kpi('Total sales', rs(rev.net), rev.credit_notes ? `after credit notes ${rs(rev.credit_notes)}` : 'without GST'),
    kpi('Total purchase', rs(c.purchase_total), 'bills entered, without GST'),
    kpi('Site expenses', rs(c.expense_total), 'vouchers, without GST'),
    kpi('Output GST', rs(g.output)),
    kpi('Eligible ITC', rs(g.itc), g.blocked ? `ineligible ${rs(g.blocked)}` : null),
    kpi(due < 0 ? 'Advance with us' : 'Outstanding receivable', rs(Math.abs(due)), `received ${rs(rev.received)}`));

  const docs = list => (list.length ? h('div.table-wrap', h('table.data', { style: { fontSize: '13px' } }, h('tbody', list.map(x => h('tr',
    h('td', h('a', { href: x.href }, `${x.kind} ${x.no || ''}`), h('div.muted', { style: { fontSize: '12px' } }, [fmtDate(x.date), x.what].filter(Boolean).join(' · '))),
    h('td.num', rs(x.amount))))))) : h('p.muted', 'Nothing entered.'));
  // estimated and actual: the groups; a group opens to its lines, a line to its documents
  const open = new Set(), body = h('tbody');
  const flip = k => () => { if (open.has(k)) open.delete(k); else open.add(k); draw(); };
  const cellsOf = x => [h('td.num', c.has_budget ? inr(x.budget, 0) : '—'), h('td.num', inr(x.actual, 0)), h('td.num', { style: c.has_budget ? tone(x.saving) : {} }, !c.has_budget ? '—' : signed(x.saving))];
  const line = (key, label, x, pad) => h('tr.clickable', { tabindex: 0, 'aria-expanded': String(open.has(key)), onclick: flip(key), onkeydown: e => { if (e.key === 'Enter') e.currentTarget.click(); } },
    h('td', { style: { paddingLeft: pad ? '18px' : null } }, `${open.has(key) ? '▾' : '▸'} ${label}`), cellsOf(x));
  const headOf = k => c.heads.find(x => x.head === k);
  const draw = () => body.replaceChildren(...c.groups.flatMap(gr => [line(gr.label, gr.label, gr),
    ...(!open.has(gr.label) ? [] : gr.heads.length === 1 ? [h('tr', h('td', { colSpan: 4 }, docs(headOf(gr.heads[0]).sources)))]
      : gr.heads.flatMap(k => [line(`${gr.label}/${k}`, k, headOf(k), true), open.has(`${gr.label}/${k}`) ? h('tr', h('td', { colSpan: 4 }, docs(headOf(k).sources))) : null]))].filter(Boolean)));
  draw();
  const bold = { style: { fontWeight: 600 } };
  const table = h('div.card', h('h2', 'Estimated and actual (₹, without GST)'), h('p.muted', 'Tap a line to see its documents. Red = more than estimated.'),
    h('div.table-wrap', h('table.data.budget-table', h('thead', h('tr', h('th', ''), h('th.num', 'Estimated'), h('th.num', 'Actual'), h('th.num', 'Saving'))), body,
      h('tfoot', h('tr', bold, h('td', 'Total cost'), cellsOf(c)),
        h('tr', h('td', 'Profit'), h('td.num', c.planned_profit == null ? '—' : signed(c.planned_profit)), h('td.num', c.profit == null ? '—' : signed(c.profit)), h('td.num', c.profit == null || c.planned_profit == null ? '—' : signed(c.profit - c.planned_profit))),
        h('tr', h('td', 'Margin'), h('td.num', c.planned_margin == null ? '—' : `${c.planned_margin}%`), h('td.num', c.margin_pct == null ? '—' : `${c.margin_pct}%`), h('td.num', ''))))));

  const row2 = (label, v, o = {}) => h('tr', o.bold ? bold : {}, h('td', label), h('td.num', { style: o.tone ? tone(v) : {} }, v == null ? '—' : signed(v)));
  const pl = h('div.card', h('h2', `Profit & loss${mark}`), h('div.table-wrap', h('table.data', h('tbody', row2('Total basic sales', rev.basic), row2('(−) Credit notes', rev.credit_notes), row2('Net sales', rev.net, { bold: true }),
    c.groups.map(x => row2(`(−) ${x.label}`, x.actual)), row2(c.profit != null && c.profit < 0 ? 'NET PROJECT LOSS' : 'NET PROJECT PROFIT', c.profit, { bold: true, tone: true }),
    h('tr', h('td', 'Margin = net profit ÷ net sales'), h('td.num', c.margin_pct == null ? '—' : `${c.margin_pct}%`))))), c.profit == null ? h('p.muted', 'Profit shows after the first tax invoice is issued.') : null);
  const gstCard = h('div.card', h('h2', 'GST and ITC'), h('div.table-wrap', h('table.data.budget-table', h('thead', h('tr', ['', 'IGST', 'CGST', 'SGST', 'Total'].map((x, i) => h(i ? 'th.num' : 'th', x)))),
    h('tbody', h('tr', h('td', 'Output GST'), [g.igst, g.cgst, g.sgst, g.output].map(x => h('td.num', inr(x, 0)))), h('tr', h('td', 'Input GST'), [g.in_igst, g.in_cgst, g.in_sgst, g.input].map(x => h('td.num', inr(x, 0)))),
      [['Eligible ITC', g.itc], ['Ineligible ITC (in the cost)', g.blocked], [g.credit ? 'GST credit balance' : 'Net GST payable', g.credit || g.payable]].map(([l, x], i) => h('tr', i === 2 ? bold : {}, h('td', { colSpan: 4 }, l), h('td.num', inr(x, 0))))))),
    h('p.muted', 'Only to follow the project; not the GST return.'));
  const list = (title, heads, rows, empty) => h('details.card.cost-print', h('summary', { style: { fontWeight: 600, cursor: 'pointer', minHeight: '32px' } }, `${title} (${rows.length})`),
    rows.length ? h('div.table-wrap', h('table.data', { style: { fontSize: '13px' } }, h('thead', h('tr', heads.map((x, i) => h(i > 1 ? 'th.num' : 'th', x)))), h('tbody', rows))) : h('p.muted', empty));
  const n = x => h('td.num', inr(x, 0));
  const sales = list('Sales invoices', ['Invoice', 'Client', 'Basic', 'CGST', 'SGST', 'IGST', 'Total', 'Credit', 'Net'], rev.rows.map(x => h('tr', h('td', h('a', { href: x.href }, x.no), h('div.muted', fmtDate(x.date))), h('td', x.customer), n(x.basic), n(x.cgst), n(x.sgst), n(x.igst), n(x.total), n(x.credit), n(x.net))), 'No tax invoice issued.');
  const buys = list('Purchase bills', ['Bill', 'Supplier, material', 'Basic', 'CGST', 'SGST', 'IGST', 'ITC', 'Ineligible', 'Return', 'Net'], c.purchases.map(x => h('tr', h('td', h('a', { href: x.href }, x.no), h('div.muted', fmtDate(x.date))), h('td', x.vendor, h('div.muted', { style: { fontSize: '12px' } }, `${x.what} · ${x.how}`)), n(x.basic), n(x.cgst), n(x.sgst), n(x.igst), n(x.itc), n(x.blocked), n(x.returned), n(x.net))), 'No vendor bill entered for this project.');
  const exps = list('Site expenses', ['Voucher', 'For, paid to', 'Basic', 'GST', 'Total'], c.expenses.map(x => h('tr', h('td', h('a', { href: x.href }, x.no), h('div.muted', fmtDate(x.date))), h('td', `${x.type} – ${x.vendor}`, h('div.muted', { style: { fontSize: '12px' } }, `by ${x.by}${x.approved ? `, approved ${x.approved}` : ''}${x.bill ? '' : ' · no bill photo'}`)), n(x.basic), n(x.gst), n(x.total))), 'No approved expense.');

  root.replaceChildren(...[
    h('div.page-head', h('h1', `💹 ${c.project.name}`), h('div.actions', h('button.btn.primary', { onclick: () => budgetDialog(c, reload) }, c.has_budget ? '✏️ Change budget' : '➕ Enter budget'),
      bs && bs.status !== 'Approved' && c.may_approve ? h('button.btn.good', { onclick: busy(async () => { if (!(await confirmBox(`Approve the budget of ${rs(c.budget)}? After this it changes only with a reason.`, 'Approve'))) return; await api(`/project-cost/${id}/approve`, { method: 'POST' }); toast('Budget approved'); reload(); }) }, '✔ Approve budget') : null,
      h('button.btn', { onclick: () => download(`/api/project-cost/${id}/excel`) }, '⬇ Excel'), h('button.btn', { onclick: () => { root.querySelectorAll('details').forEach(x => { x.open = true; }); window.print(); } }, '🖨 PDF'),
      h('a.btn', { href: '#/project-cost' }, 'All projects'), h('a.btn', { href: `#/view/projects/${id}` }, 'Project'))),
    h('p.muted', [c.project.no, c.project.customer, c.project.site, c.project.progress, c.project.start && `started ${fmtDate(c.project.start)}`, c.project.completed ? `completed ${fmtDate(c.project.completed)}` : c.project.target && `due ${fmtDate(c.project.target)}`].filter(Boolean).join(' · ')),
    banner, c.alerts?.length ? h('div.card', { style: { borderLeft: '4px solid var(--bad)' } }, c.alerts.map(x => h('p', { style: { color: 'var(--bad)', fontWeight: 600, margin: '4px 0' } }, `⚠ ${x}`))) : null,
    missing, kpis, table, pl, gstCard, sales, buys, exps,
  ].filter(Boolean));
}

async function budgetDialog(c, reload) {
  const start = c.has_budget ? Object.fromEntries(c.heads.map(x => [x.head, x.budget])) : c.from_order || {};
  const total = h('strong'), approved = c.budget_state?.status === 'Approved', why = h('input', { placeholder: 'e.g. steel price went up' });
  const field = v => h('input', { type: 'number', min: 0, step: '1', inputmode: 'numeric', value: v || '', oninput: () => sum() });
  const sales = field(c.est_sales), inputs = c.heads.filter(x => x.head !== 'GST not claimable').map(x => [x.head, field(start[x.head])]);
  const sum = () => { const t = inputs.reduce((s, [, i]) => s + (Number(i.value) || 0), 0), s = Number(sales.value) || 0; total.textContent = `Total cost ${rs(t)}${s ? ` · profit ${rs(s - t)} · margin ${(Math.round((s - t) / s * 1e4) / 100)}%` : ''}`; };
  sum();
  const ok = await modal('Budget (₹, without GST)', h('div.grid', !c.has_budget && c.from_order ? h('p.muted', 'Filled from the order acceptance. Change what is different.') : h('p.muted', 'Fill what applies; leave the rest empty.'),
    approved ? h('label', 'Reason for changing the approved budget *', why) : null, h('label', 'Sales value', sales), h('div.form-grid', inputs.map(([k, i]) => h('label', k, i))), total), [{ label: 'Cancel', value: false }, { label: 'Save budget', cls: 'primary', value: true }]);
  if (!ok) return;
  try {
    await api(`/project-cost/${c.project.id}/budget`, { method: 'PUT', body: { reason: why.value, heads: { Sales: Number(sales.value) || 0, ...Object.fromEntries(inputs.map(([k, i]) => [k, Number(i.value) || 0])) } } });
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

// The daily sheet of one person's advance (also on the Accounts desk): advance in, spent, waiting, balance in hand.
export function advanceSheet(sh, { title = 'My advance: daily sheet' } = {}) {
  const head = h('div', { style: { display: 'flex', gap: '16px', flexWrap: 'wrap', margin: '4px 0 10px' } },
    [['Advance given', sh.given], ['Spent (approved)', sh.spent], ['Waiting for approval', sh.waiting], ['Balance in hand', sh.balance]].map(([l, v], i) => h('div', h('div.muted', { style: { fontSize: '12px' } }, l), h('strong', { style: { fontSize: '18px', ...(i === 3 ? tone(v) : {}) } }, rs(v)))));
  return h('div.card', { style: { maxWidth: '720px' } }, h('h2', title), head,
    sh.rows.length ? h('div.table-wrap', h('table.data', { style: { fontSize: '14px' } }, h('thead', h('tr', h('th', 'Day'), h('th', 'What'), h('th.num', 'In / out'), h('th.num', 'Balance'))),
      h('tbody', sh.rows.map(d => h('tr', h('td', { style: { whiteSpace: 'nowrap', verticalAlign: 'top' } }, fmtDate(d.date)),
        h('td', d.items.map(it => h('div', { style: { padding: '2px 0' } }, h('span', { style: { fontWeight: 600 } }, it.kind), it.voucher ? ` ${it.voucher}` : '', ' · ', it.text,
          it.photo ? [' · ', h('a', { href: `/api/site-expenses/photo/${it.photo}`, target: '_blank' }, 'bill')] : null))),
        h('td.num', { style: { verticalAlign: 'top' } }, d.items.map(it => h('div', { style: { padding: '2px 0', ...tone(it.amount) } }, signed(it.amount)))),
        h('td.num', { style: { verticalAlign: 'top', fontWeight: 600 } }, rs(d.balance))))))) : h('p.muted', 'No advance yet.'));
}

// Read a bill photo (made smaller) or a PDF as a data URL, for the proof of an expense.
async function proofOf(file) {
  if (file.type === 'application/pdf') {
    if (file.size > 7e6) throw new Error('The PDF is too big (over 7 MB): take a photo of the bill instead');
    return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error('This PDF cannot be read')); r.readAsDataURL(file); });
  }
  return smaller(file);
}

export async function siteExpenseView(root) {
  const d = await api('/site-expenses');
  let photo = null;
  const OFFICE = '';
  const project = h('select', h('option', { value: OFFICE }, 'Office / no project'), d.projects.map(x => h('option', { value: x.id }, x.name)));
  if (d.projects.some(x => String(x.id) === last())) project.value = last();
  const category = h('select');
  const fillCats = () => { const cur = category.value, list = project.value ? d.categories : d.office_categories; category.replaceChildren(...list.map(x => h('option', x))); if (list.includes(cur)) category.value = cur; };
  project.onchange = fillCats; fillCats();
  const amount = h('input', { type: 'number', min: 1, step: '0.01', inputmode: 'decimal', required: true, style: { fontSize: '22px' } });
  const payee = h('input', { required: true, maxLength: 120, placeholder: 'shop, driver, labour name, hotel' });
  const what = h('input', { maxLength: 500, placeholder: 'optional' });
  const bal = d.advance.balance;
  const from = h('select', h('option', { value: 'own' }, 'My own money (Accounts pays me back)'), h('option', { value: 'advance', disabled: !(bal > 0) }, `My advance (left ${rs(bal)})`));
  if (bal > 0) from.value = 'advance';
  const date = h('input', { type: 'date', value: today(), max: today() }), gst = h('input', { type: 'number', min: 0, step: '0.01', inputmode: 'decimal', placeholder: 'if it is on the bill' });
  const dateBox = h('details', h('summary', { style: { minHeight: '36px' } }, 'Another day, or GST on the bill?'), h('label', 'Paid on', date), h('label', 'GST in the amount (₹)', gst));
  const shot = h('img', { alt: 'Bill photo', style: { display: 'none', maxWidth: '100%', maxHeight: '220px', borderRadius: '8px' } }), pdf = h('div.muted', { style: { display: 'none' } });
  const pick = (attrs) => h('input', { type: 'file', style: { display: 'none' }, ...attrs, onchange: async e => {
    const inp = e.target, f = inp.files[0]; inp.value = '';
    if (!f) return;
    try {
      photo = await proofOf(f);
      const isPdf = f.type === 'application/pdf';
      shot.style.display = isPdf ? 'none' : ''; if (!isPdf) shot.src = photo;
      pdf.style.display = isPdf ? '' : 'none'; pdf.textContent = isPdf ? `📄 ${f.name}` : '';
      camBtn.textContent = '📷 Take the photo again';
    } catch (err) { toast(err.message || 'This file cannot be read; take a photo of the bill', true); }
  } });
  const cam = pick({ accept: 'image/*', capture: 'environment' }), file = pick({ accept: 'image/*,application/pdf' });
  const camBtn = h('button.btn', { type: 'button', style: { flex: '1 1 200px', minHeight: '52px' }, onclick: () => cam.click() }, '📷 Photo of the bill *');
  const fileBtn = h('button.btn', { type: 'button', style: { flex: '1 1 160px', minHeight: '52px' }, onclick: () => file.click() }, '📎 PDF / file');
  const form = h('form.card', { style: { maxWidth: '520px', display: 'grid', gap: '12px' }, onsubmit: busy(async e => {
    e.preventDefault();
    if (!photo) throw new Error('Add the proof: a photo or PDF of the bill / receipt');
    const x = await api('/site-expenses', { method: 'POST', body: { project_id: Number(project.value) || null, category: category.value, amount: Number(amount.value), payee: payee.value, description: what.value, date: date.value, gst_amount: gst.value, photo, paid_from: from.value } });
    if (project.value) last(project.value);
    toast(`${x.voucher_no} sent to Accounts`); await siteExpenseView(root);
  }) },
  h('label', 'Project', project), h('label', 'Amount paid (₹)', amount), h('label', 'For', category), h('label', 'Paid to', payee), h('label', 'Paid from', from), h('label', 'Note', what),
  h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, camBtn, fileBtn), cam, file, shot, pdf, dateBox,
  h('button.btn.primary', { type: 'submit', style: { width: '100%', minHeight: '52px' } }, 'Send to Accounts for approval'));
  const mine = h('div.card', { style: { maxWidth: '520px' } }, h('h2', 'My last expenses'), d.mine.length ? h('div.table-wrap', h('table.data', { style: { fontSize: '14px' } }, h('tbody', d.mine.map(x => h('tr',
    h('td', h('div', `${x.voucher_no || ''} ${x.category} – ${x.payee}`), h('div.muted', { style: { fontSize: '12px' } }, `${fmtDate(x.date)} · ${x.project || 'Office'} · ${x.mode === 'From advance' ? 'from advance · ' : ''}${x.status === 'Pending Approval' ? `Waiting for ${x.approval_stage || 'approval'}` : x.status}`),
      x.photo ? h('a', { href: `/api/site-expenses/photo/${x.photo}`, target: '_blank' }, 'Bill') : h('span.muted', 'No bill')),
    h('td.num', rs(x.amount))))))) : h('p.muted', 'Nothing sent yet.'));
  root.replaceChildren(h('div.page-head', h('h1', '💵 My expenses & advance')), h('p.muted', { style: { maxWidth: '720px' } }, 'Send every expense with a photo or PDF of the bill. Accounts approves it: from your own money it is paid back to you; from your advance it is taken off the advance.'),
    form, advanceSheet(d.advance), mine);
}
