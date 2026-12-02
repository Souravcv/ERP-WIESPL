// MD view – business results: what is entered so far, the company's monthly P&L and cash, profit per project,
// and store issues still to be linked to a project (by the "issued to" text on the slip). Server: server/business.js.
import { h, api, toast, busy, confirmBox, tip, state } from '../ui.js';
import { inr } from '../calc.js';

const rs = v => {
  if (v == null) return '—';
  const n = Math.abs(v);
  return `${v < 0 ? '−' : ''}₹ ${n >= 1e7 ? (n / 1e7).toFixed(2) + ' Cr' : n >= 1e5 ? (n / 1e5).toFixed(2) + ' L' : inr(n, 0)}`;
};
const color = v => (v < 0 ? { color: 'var(--bad)' } : {});

export async function businessView(root, fyArg) {
  const fy = Number(fyArg) || null;
  const [o, p] = await Promise.all([api(`/business/overview${fy ? `?fy=${fy}` : ''}`), api('/business/projects')]);
  const noSales = !o.coverage.items.find(i => i.key === 'invoices').n;
  const t = o.totals, pos = o.position;

  const head = h('div.page-head', h('h1', '💹 Business results (MD)'),
    h('div.actions',
      h('a.btn.primary', { href: '#/business/weekly' }, '🗓️ Weekly summary'),
      h('a.btn', { href: `#/business/${o.fy - 1}` }, '‹ FY ' + `${o.fy - 1}-${String(o.fy).slice(2)}`),
      h('strong', { style: { padding: '0 8px' } }, `FY ${o.fy_label}`),
      h('a.btn', { href: `#/business/${o.fy + 1}` }, `FY ${o.fy + 1}-${String(o.fy + 2).slice(2)} ›`)));

  // 1. How complete the figures are
  const cov = h('div.card', { style: { borderLeft: '4px solid var(--warn)', borderRadius: 0 } },
    h('h2', 'How complete are these figures?'),
    h('p.muted', 'The results are only as good as what is entered in the CRM. Red = nothing entered yet this year.'),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } }, o.coverage.items.map(i => {
      const empty = !i.n, part = i.of != null && i.n < i.of;
      return h('a', { href: i.href, style: { padding: '6px 10px', borderRadius: '8px', textDecoration: 'none', color: 'inherit',
        background: empty ? 'var(--bad-bg)' : part ? 'var(--warn-bg)' : 'var(--good-bg)' } },
        h('strong', i.of != null ? `${i.n} / ${i.of}` : String(i.n)), ' ', i.label, h('span.muted', ` · for ${i.need}`));
    })),
    o.coverage.unlinked_issues.value ? h('p', { style: { marginTop: '10px' } }, '⚠ ', h('strong', rs(o.coverage.unlinked_issues.value)),
      ` of store issues this year (${o.coverage.unlinked_issues.n} lines) name a site but are not linked to a project, so the project costs below are too low. `,
      h('a', { href: '#business-link', onclick: e => { e.preventDefault(); document.getElementById('business-link')?.scrollIntoView({ behavior: 'smooth' }); } }, 'Link them ↓')) : null);

  // 2. Headline figures
  const kpi = (label, value, sub, style) => h('div.kpi', h('div.label', label), h('div.value', { style: style || {} }, value), sub ? h('div.sub', sub) : null);
  const kpis = h('div.kpis',
    kpi('Sales (invoiced, without GST)', noSales ? 'Not entered' : rs(t.sales), noSales ? 'No tax invoice issued in the CRM this year' : `FY ${o.fy_label}`, noSales ? { color: 'var(--bad)', fontSize: '18px' } : null),
    kpi('Material out of the store', rs(t.material), `Purchases (GRN) ${rs(t.purchases)}`),
    kpi('Gross profit', noSales ? '—' : rs(t.gross), 'Sales − material − porter', noSales ? null : color(t.gross)),
    kpi('Net profit', noSales ? '—' : rs(t.net), 'Gross − payroll − expenses', noSales ? null : color(t.net)),
    kpi('Customers owe us', rs(pos.receivable), 'Tax invoices not yet received'),
    kpi('We owe vendors', rs(pos.payable), 'Vendor bills not yet paid'),
    kpi('Stock in the store', rs(pos.stock_value), 'At store rates'),
    kpi('Order book', rs(pos.order_book), `${pos.order_book_n} approved sales order(s)`));

  // 3. Monthly P&L and cash
  const months = o.rows;
  const line = (label, key, opts = {}) => h('tr', { style: opts.bold ? { fontWeight: 600, borderTop: '1px solid var(--border)' } : {} },
    h('th', { style: { textAlign: 'left', whiteSpace: 'nowrap' } }, label),
    months.map(m => {
      const v = m[key], blank = m.future || ((key === 'gross' || key === 'net') && noSales);
      const td = h('td.num', { style: { ...(opts.bold ? color(v) : {}), ...(m.future ? { opacity: 0.4 } : {}) } }, blank ? '' : v ? inr(v, 0) : '–', key === 'payroll' && m.payroll_estimated ? '*' : '');
      return td;
    }),
    h('td.num', { style: { fontWeight: 600, ...(opts.bold ? color(t[key]) : {}) } }, (key === 'gross' || key === 'net') && noSales ? '' : inr(t[key], 0)));
  const pl = h('div.card', h('h2', `Profit & loss by month – FY ${o.fy_label} (₹, without GST)`),
    noSales ? h('p', { style: { color: 'var(--bad)' } }, 'Sales are not entered yet, so gross and net profit are left blank: material alone would show a false loss. Accounts: issue the tax invoices in Sales → Invoices.') : null,
    h('div.table-wrap', h('table.data', { style: { fontSize: '13px' } },
      h('thead', h('tr', h('th', ''), months.map(m => h('th.num', m.label)), h('th.num', 'Total'))),
      h('tbody',
        line('Sales', 'sales'),
        line('− Material out of store', 'material'),
        line('− Porter charges', 'porter'),
        line('Gross profit', 'gross', { bold: true }),
        line('− Payroll', 'payroll'),
        line('− Other expenses', 'expenses'),
        line('Net profit', 'net', { bold: true }),
        h('tr', h('td', { colSpan: months.length + 2, style: { paddingTop: '14px' } }, h('strong', 'Cash and purchases'))),
        line('Cash in (customer receipts)', 'cash_in'),
        line('Cash out (vendors + expenses)', 'cash_out'),
        line('Purchases received (GRN)', 'purchases')))),
    h('p.muted', { style: { fontSize: '12px' } }, '* Payroll estimated from the salary register (gross + employer PF / ESIC) where no "Salary / Wages" expense is booked for the month. ',
      'Material = value issued or transferred out of the main store, less returns; material still in the store is stock, not cost.'));

  // 4. Profit per project
  const flagCol = f => f.includes('above') ? 'var(--bad)' : f.includes('No order') ? 'var(--muted)' : 'var(--warn)';
  const pt = p.totals;
  const costing = state.user.role === 'admin' || String(state.settings.project_cost_on || '') === '1';
  const projects = h('div.card', h('h2', 'Profit per project (active and on hold)'),
    h('p.muted', 'Cost so far = material out of the store for the project + porter + paid site expenses. Margin left = order value − cost so far. Tap a project for its purchase detail.'),
    h('div.table-wrap', h('table.data', { style: { fontSize: '13px' } },
      h('thead', h('tr', ['Project', 'Order value', 'Billed', 'Received', 'Cost so far', 'Spent / progress', 'Margin left', 'POs placed', ''].map((x, i) => h(i && i < 8 ? 'th.num' : 'th', x)))),
      h('tbody', p.projects.map(x => {
        const costCell = h('td.num', rs(x.cost));
        tip(costCell, `Material ₹ ${inr(x.material, 0)} · porter ₹ ${inr(x.porter, 0)} · site expenses ₹ ${inr(x.expenses, 0)}`);
        return h('tr.clickable', { onclick: e => { if (e.target.closest('a')) return; location.hash = `#/project-analysis/${x.id}`; } },
          h('td', h('div', x.name), h('div.muted', { style: { fontSize: '12px' } }, [x.no, x.customer, x.stage].filter(Boolean).join(' · ')), costing ? h('a', { href: `#/project-cost/${x.id}` }, 'Budget & profit ›') : null),
          h('td.num', x.order_value ? rs(x.order_value) : h('a', { href: `#/edit/projects/${x.id}`, title: 'Enter the order value (basic) on the project' }, 'Set ›')),
          h('td.num', x.order_value ? `${rs(x.invoiced)} (${x.billed_pct}%)` : rs(x.invoiced)),
          h('td.num', rs(x.received)),
          costCell,
          h('td.num', x.spent_pct != null ? `${x.spent_pct}% / ${x.progress}%` : `— / ${x.progress}%`),
          h('td.num', { style: x.margin != null ? color(x.margin) : {} }, x.margin != null ? rs(x.margin) : '—'),
          h('td.num', rs(x.committed)),
          h('td', x.flags.map(f => h('div', { style: { color: flagCol(f), fontSize: '12px', whiteSpace: 'nowrap' } }, '● ' + f))));
      })),
      h('tfoot', h('tr', { style: { fontWeight: 600 } }, h('td', 'Total'), h('td.num', rs(pt.order_value)), h('td.num', rs(pt.invoiced)), h('td.num', rs(pt.received)), h('td.num', rs(pt.cost)), h('td', ''), h('td', ''), h('td.num', rs(pt.committed)), h('td', ''))))));

  const linkBox = h('div.card#business-link', h('h2', 'Store issues not linked to a project'), h('p.muted', 'Loading…'));
  root.replaceChildren(head, cov, kpis, pl, projects, linkBox);
  loadUnlinked(linkBox, () => businessView(root, fyArg));
}

// 5. Link "issued to" names to projects (a suggestion is pre-chosen when one project clearly matches).
async function loadUnlinked(box, reload) {
  const u = await api('/business/unlinked');
  const total = u.names.reduce((s, n) => s + n.value, 0);
  let showAll = false;
  const opts = sel => [h('option', { value: '' }, '— choose project —'), ...u.projects.map(p => h('option', { value: p.id, selected: p.id === sel }, p.name))];
  const draw = () => {
    const list = showAll ? u.names : u.names.slice(0, 30);
    const shown = list.reduce((s, n) => s + n.value, 0);
    box.replaceChildren(h('h2', `Store issues not linked to a project – ${rs(total)} in ${u.names.length} site name(s)`),
      h('p.muted', 'Each name is the "issued to" text on store slips. Link it to its project once and all its lines count in that project\'s cost (and in Project Store and Site Material). ',
        'A suggested project is chosen when one clearly matches – check it before linking. Names like "Production – …" are material made into panels for a site: link them to that site.'),
      u.names.length ? h('div.table-wrap', h('table.data', { style: { fontSize: '13px' } },
        h('thead', h('tr', h('th', 'Issued to (as typed on the slip)'), h('th.num', 'Value'), h('th.num', 'Lines'), h('th', 'Last'), h('th', 'Project'), h('th', ''))),
        h('tbody', list.map(n => {
          const sel = h('select', { style: { minWidth: '200px', maxWidth: '260px' } }, opts(n.suggest?.id));
          const linkBtn = h('button.btn.primary', { onclick: busy(async () => {
            if (!sel.value) return toast('Choose the project first', true);
            const pname = sel.selectedOptions[0].textContent;
            if (!(await confirmBox(`Link ${n.lines} store line(s) "${n.name}" (${rs(n.value)}) to ${pname}?`, 'Link'))) return;
            const r = await api('/business/link', { method: 'POST', body: { name: n.name, project_id: Number(sel.value) } });
            toast(`${r.lines} line(s) linked to ${pname}`);
            u.names = u.names.filter(x => x !== n); draw();
          }) }, 'Link');
          const newBtn = h('button.btn', { title: 'Make a new project with this name and link the lines to it', onclick: busy(async () => {
            if (!(await confirmBox(`Make a new project "${n.name}" and link its ${n.lines} store line(s) (${rs(n.value)}) to it? Fill its details (client, order value) afterwards.`, 'Make project'))) return;
            const r = await api('/business/link', { method: 'POST', body: { name: n.name, create: true } });
            toast(`Project made, ${r.lines} line(s) linked`);
            reload();
          }) }, '+ New project');
          return h('tr', h('td', n.name), h('td.num', rs(n.value)), h('td.num', n.lines), h('td.nowrap', n.last || ''),
            h('td', sel, n.suggest ? h('div.muted', { style: { fontSize: '11px' } }, 'suggested') : null), h('td.nowrap', linkBtn, ' ', newBtn));
        })))) : h('p', '✓ Every store issue with a site name is linked to a project.'),
      u.names.length > 30 ? h('p', h('a', { href: '#', onclick: e => { e.preventDefault(); showAll = !showAll; draw(); } },
        showAll ? 'Show the top 30 only' : `Show all ${u.names.length} names (the top 30 cover ${total ? Math.round(shown / total * 100) : 0}% of the value)`)) : null);
  };
  draw();
}
