// Project costing for all projects, and linking POs to projects. Server: server/costreports.js
import { h, api, toast, busy, modal, confirmBox, download, fmtDate } from '../ui.js';
import { inr } from '../calc.js';

const num = v => (v == null ? '—' : `${v < 0 ? '−' : ''}${inr(Math.abs(v), 0)}`);
const tone = v => (v < 0 ? { color: 'var(--bad)', fontWeight: 600 } : {});

export async function costReportsView(root, all = false) {
  const d = await api(`/project-cost${all ? '?all=1' : ''}`), t = d.totals;
  const pct = k => /margin/.test(k), signed = ['profit', 'saving', 'margin_pct', 'planned_profit'];
  const alerts = d.rows.filter(x => x.alerts.length);
  const limits = async () => {
    const a = h('input', { type: 'number', min: 0, max: 100, value: d.rules.over_pct }), b = h('input', { type: 'number', min: 1, max: 100, value: d.rules.margin_pts });
    if (!(await modal('When to alert', h('div.grid', h('label', 'Cost is over the budget by more than (%)', a), h('label', 'Expected margin falls by (points)', b), h('p.muted', 'A project going into loss is always told. Each alert comes once, and again only when it gets worse.')),
      [{ label: 'Cancel', value: false }, { label: 'Save', cls: 'primary', value: true }]))) return;
    try { await api('/project-cost/alerts', { method: 'PUT', body: { over_pct: Number(a.value), margin_pts: Number(b.value) } }); toast('Saved'); costReportsView(root, all); } catch (e) { toast(e.message, true); }
  };
  root.replaceChildren(...[
    h('div.page-head', h('h1', '💹 Project budget & profit'), h('div.actions', h('button.btn.primary', { onclick: () => download(`/api/project-cost/excel${all ? '?all=1' : ''}`) }, '⬇ Excel'), h('button.btn', { onclick: () => window.print() }, '🖨 PDF'),
      h('button.btn', { onclick: limits }, '🔔 Alert limits'), h('a.btn', { href: '#/po-links' }, '🔗 Link POs'))),
    d.incomplete ? h('div.card', { style: { borderLeft: '4px solid var(--warn)' } }, h('strong', `⚠ Data incomplete for ${d.incomplete} of ${d.rows.length} projects. `), 'The totals are not the company\'s real profit yet. Open a project to see what is missing.') : null,
    alerts.length ? h('div.card', { style: { borderLeft: '4px solid var(--bad)' } }, h('h2', 'Alerts'), alerts.map(x => h('p', h('a', { href: `#/project-cost/${x.id}` }, x.name), ': ', x.alerts.join('. ')))) : null,
    h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', margin: '8px 0' } }, h('input', { type: 'checkbox', checked: all, style: { width: 'auto' }, onchange: e => costReportsView(root, e.target.checked) }), 'Completed projects too'),
    h('div.card.cost-print', h('div.table-wrap', h('table.data', { style: { fontSize: '13px' } },
      h('thead', h('tr', h('th', 'Project'), d.cols.map(c => h('th.num', c[1])))),
      h('tbody', d.rows.map(x => h('tr.clickable', { onclick: e => { if (!e.target.closest('a')) location.hash = `#/project-cost/${x.id}`; } },
        h('td', { style: { minWidth: '150px' } }, h('a', { href: `#/project-cost/${x.id}` }, x.name), h('div.muted', { style: { fontSize: '12px' } }, x.progress, x.missing ? h('span', { style: { color: 'var(--warn)' } }, ` · ⚠ ${x.missing} missing`) : null)),
        d.cols.map(([k]) => h('td.num', { style: signed.includes(k) ? tone(x[k]) : {} }, x[k] == null ? '—' : pct(k) ? `${x[k]}%` : num(x[k])))))),
      h('tfoot', h('tr', { style: { fontWeight: 600 } }, h('td', 'Total'), d.cols.map(([k]) => h('td.num', t[k] == null ? '' : num(t[k])))))))),
  ].filter(Boolean));
}

export async function poLinksView(root) {
  const d = await api('/po-links');
  const draw = () => {
    const left = d.names.filter(n => n.name), blank = d.names.find(n => !n.name);
    root.replaceChildren(h('div.page-head', h('h1', '🔗 Link POs to projects')),
      h('p.muted', `${left.reduce((s, n) => s + n.pos, 0)} POs name a site only as text. Link each name once: all its POs count for the project. Numbers and statuses do not change.`,
        blank ? ` ${blank.pos} PO(s) name no site: open them from the PO list.` : ''),
      h('div.card', left.length ? h('div.table-wrap', h('table.data', { style: { fontSize: '13px' } }, h('thead', h('tr', h('th', 'Written on the PO'), h('th.num', 'POs'), h('th.num', 'Value ₹'), h('th', 'Project'), h('th', ''))),
        h('tbody', left.map(n => {
          const sel = h('select', { style: { minWidth: '170px', maxWidth: '260px' } }, h('option', { value: '' }, '— choose —'), d.projects.map(p => h('option', { value: p.id, selected: p.id === n.suggest?.id }, p.name)));
          return h('tr', h('td', n.name, h('div.muted', { style: { fontSize: '12px' } }, `last ${fmtDate(n.last)} · ${String(n.nos).split(', ').slice(0, 4).join(', ')}${n.pos > 4 ? ' …' : ''}`), n.several ? h('div', { style: { color: 'var(--warn)', fontSize: '12px' } }, 'Several sites: better split the lines on the PO') : null),
            h('td.num', n.pos), h('td.num', inr(n.value, 0)), h('td', sel, n.suggest ? h('div.muted', { style: { fontSize: '11px' } }, 'suggested') : null),
            h('td', h('button.btn.primary', { onclick: busy(async () => {
              if (!sel.value) return toast('Choose the project first', true);
              const name = sel.selectedOptions[0].textContent;
              if (!(await confirmBox(`Link ${n.pos} PO(s) "${n.name}" to ${name}?`, 'Link'))) return;
              const r = await api('/po-links', { method: 'POST', body: { name: n.name, project_id: Number(sel.value) } });
              toast(`${r.pos} PO(s) linked to ${name}`); d.names = d.names.filter(x => x !== n); draw();
            }) }, 'Link')));
        })))) : h('p', '✓ Every PO that names a site is linked to a project.')));
  };
  draw();
}
