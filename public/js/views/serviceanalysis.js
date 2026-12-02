// Service dashboard: one month in numbers, month by month, site by site, parts, problems and engineers (owner, 2 Dec 2026).
// The figures: ../servicestats.js
import { h, api, fmtDate, hashParams, setHashParam } from '../ui.js';
import { monthReport, monthRows, siteRows, ageRows, group, sums, fyOfMonth, fyMonths, fyName, monthName, addMonth } from '../servicestats.js';

const tip = (el, t) => { el.title = t; el.setAttribute('aria-label', t); return el; };
const go = id => { location.hash = `#/view/service_tickets/${id}`; };
const dayGap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const TONE = { bad: ['var(--bad)', '●'], warn: ['var(--warn)', '●'], '': ['var(--muted)', '•'] };

export async function serviceAnalysis(box) {
  const d = await api('/service/analysis'), all = d.rows, T = d.today, nowM = T.slice(0, 7);
  if (!all.length) { box.replaceChildren(h('div.card', h('p.muted', 'No complaints yet. Enter one, or import the complaint register.'))); return; }
  const years = [...new Set([...all.map(r => fyOfMonth(r.date.slice(0, 7))), fyOfMonth(nowM)])].sort((a, b) => b - a), p = hashParams();
  const st = { m: /^\d{4}-\d{2}$/.test(p.get('m') || '') && p.get('m') <= nowM && years.includes(fyOfMonth(p.get('m'))) ? p.get('m') : nowM, site: all.some(r => r.site === p.get('site')) ? p.get('site') : '', more: false, list: null };
  const set = patch => { Object.assign(st, { list: null }, patch); setHashParam('m', st.m === nowM ? '' : st.m); setHashParam('site', st.site); draw(); };

  // a list of complaints under the card that was clicked
  const table = (rows, showSite = true) => h('div.table-wrap', { style: { maxHeight: '420px', overflow: 'auto' } }, h('table.data', { style: { fontSize: '13px' } },
    h('thead', h('tr', h('th', 'No'), h('th', 'Date'), showSite ? h('th', 'Site') : null, h('th', 'Part'), h('th', 'Issue'), h('th', 'How it was solved'), h('th', 'Attended by'), h('th', 'Status'), h('th.num', 'Days'))),
    h('tbody', [...rows].sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).map(r => h('tr.clickable', { onclick: () => go(r.id) }, h('td.nowrap', h('a', { href: `#/view/service_tickets/${r.id}` }, r.no)), h('td.nowrap', fmtDate(r.date)), showSite ? h('td', r.site) : null, h('td', r.equipment || r.part),
      h('td', { style: { minWidth: '190px', maxWidth: '320px' } }, r.text), h('td', { style: { minWidth: '190px', maxWidth: '320px' } }, r.solution || h('span.muted', r.open ? 'Not yet' : 'Not written')), h('td', r.who.join(', ')), h('td', r.open ? h('span.badge.warn', r.status) : h('span.badge.good', 'Closed')), h('td.num', r.open ? dayGap(r.date, T) : r.closed ? dayGap(r.date, r.closed) : '—'))))));
  const show = (where, title, rows) => { st.list = st.list?.title === title ? null : { where, title, rows }; draw(); document.getElementById(`svc-list-${where}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
  const listOf = where => (st.list?.where === where ? h(`div#svc-list-${where}`, { style: { marginTop: '12px', borderTop: '1px solid var(--border)', paddingTop: '10px' } },
    h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' } }, h('h3', { style: { margin: 0 } }, `${st.list.title} (${st.list.rows.length})`), h('button.btn.small', { onclick: () => { st.list = null; draw(); } }, 'Close')), st.list.rows.length ? table(st.list.rows) : h('p.muted', 'None')) : null);

  function draw() {
    const rows = st.site ? all.filter(r => r.site === st.site) : all, y = fyOfMonth(st.m), r = monthReport(rows, st.m, T, st.site), year = rows.filter(x => fyOfMonth(x.date.slice(0, 7)) === y), mName = monthName(st.m, true);
    const tile = (label, value, sub, list, color) => h(list ? 'button.kpi' : 'div.kpi', { style: { textAlign: 'left', font: 'inherit', cursor: list ? 'pointer' : 'default' }, ...(list ? { type: 'button', onclick: () => show('month', `${label}, ${mName}`, list) } : {}) },
      h('div.label', label), h('div.value', { style: color ? { color } : {} }, value), h('div.sub', sub));

    // ------------------------------------------------ filters
    const ySel = h('select', { style: { width: 'auto' }, 'aria-label': 'Year', onchange: e => { const v = Number(e.target.value); set({ m: v === fyOfMonth(nowM) ? nowM : [...fyMonths(v)].reverse().find(m => all.some(x => x.date.startsWith(m))) || `${v}-04` }); } }, years.map(v => h('option', { value: v, selected: v === y }, `Year ${fyName(v)}`)));
    const names = group(all, x => [x.site]).sort((a, b) => a.key.localeCompare(b.key));
    const sSel = h('select', { style: { width: 'auto', maxWidth: '320px' }, 'aria-label': 'Site', onchange: e => set({ site: e.target.value }) }, h('option', { value: '' }, `All sites (${names.length})`), names.map(g => h('option', { value: g.key, selected: g.key === st.site }, `${g.key} (${g.rows.length})`)));

    // ------------------------------------------------ the month
    const arrow = (n, label, t) => h('button.btn', { type: 'button', 'aria-label': t, title: t, disabled: n > 0 ? st.m >= nowM : !years.includes(fyOfMonth(addMonth(st.m, n))), onclick: () => set({ m: addMonth(st.m, n) }) }, label);
    const month = h('div.card', h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginBottom: '12px' } }, arrow(-1, '‹', 'Month before'), h('h2', { style: { margin: 0 } }, `📅 ${mName}`), arrow(1, '›', 'Next month'),
      st.m === nowM ? h('span.muted', 'this month, up to today') : h('button.btn.small', { type: 'button', onclick: () => set({ m: nowM }) }, 'This month'), st.site ? h('span.badge', st.site) : null),
    h('div.kpis.tight',
      tile('New complaints', r.n, `${monthName(addMonth(st.m, -1))}: ${r.prev}${r.lastYear ? ` · ${monthName(addMonth(st.m, -12))}: ${r.lastYear}` : ''}`, r.rows),
      tile('Closed in the month', r.solved.length, 'of any month, by completion date', r.solved),
      tile('New, still open', r.open, r.n ? `${Math.round(r.closed / r.n * 100)}% of the new ones closed` : 'nothing new', r.rows.filter(x => x.open), r.open ? 'var(--warn)' : null),
      tile(st.m === nowM ? 'All open today' : 'Open at month end', r.waiting.length, `${r.old.length} older than 30 days`, r.waiting, r.waiting.length ? 'var(--bad)' : null),
      tile('Days to close', r.avg == null ? '—' : r.avg, r.timed ? `average of ${r.timed} · ${r.in2} within 2 days` : 'nothing closed with a date'),
      tile('Repeats', r.back.length, 'same kind of part and site, 90 days', r.back, r.back.length ? 'var(--warn)' : null)),
    h('h3', { style: { marginTop: '4px' } }, 'What the numbers say'), h('ul', { style: { listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '6px' } }, r.say.map(s => h('li', { style: { display: 'flex', gap: '8px' } }, h('span', { 'aria-hidden': 'true', style: { color: TONE[s.tone][0] } }, TONE[s.tone][1]), h('span', s.text)))),
    listOf('month'));

    // ------------------------------------------------ month by month
    const M = monthRows(rows, y, T), max = Math.max(1, ...M.map(x => x.n));
    const chart = h('div.card', h('h2', `📊 Month by month, ${fyName(y)} `, h('span.muted', `(${year.length} complaints)`)),
      h('div.legend', h('span', h('i.sw.s-in'), 'Closed'), h('span', h('i.sw.s-out'), 'Not closed yet'), h('span.muted', 'Press a month to see it above')),
      h('div.gchart.svc-months', M.map(x => tip(h('button.ggroup' + (x.month === st.m ? '.on' : ''), { type: 'button', disabled: x.future, onclick: () => set({ m: x.month }) },
        h('div.svc-col', h('span.svc-n', x.n || ''), x.open ? h('div.gbar.s-out', { style: { height: `${x.open / max * 100}%` } }) : null, x.closed ? h('div.gbar.s-in' + (x.open ? '.flat' : ''), { style: { height: `${x.closed / max * 100}%` } }) : null), h('div.glabel', monthName(x.month))),
      `${monthName(x.month, true)}: ${x.n} new, ${x.closed} of them closed, ${x.open} not closed. ${x.waiting} open in all at the end of the month`))),
      h('details', { open: st.openTable, ontoggle: e => { st.openTable = e.target.open; } }, h('summary.muted', 'Show as table'), h('div.table-wrap', h('table.data', { style: { fontSize: '13px' } }, h('thead', h('tr', h('th', 'Month'), h('th.num', 'New'), h('th.num', 'of them closed'), h('th.num', 'not closed'), h('th.num', 'Closed in the month'), h('th.num', 'Open at month end'), h('th.num', 'Days to close'), h('th.num', 'Same month last year'))),
        h('tbody', M.filter(x => !x.future).map(x => h('tr.clickable', { onclick: () => set({ m: x.month }) }, h('td', monthName(x.month, true)), h('td.num', x.n), h('td.num', x.closed), h('td.num', x.open), h('td.num', x.solved), h('td.num', x.waiting), h('td.num', x.avg ?? '—'), h('td.num', x.before))))))));

    // ------------------------------------------------ site by site
    const S = siteRows(rows, y, T), top = Math.max(1, ...S.flatMap(x => x.cells.map(c => c.n))), vis = st.more || st.site ? S : S.slice(0, 15), months = fyMonths(y).filter(m => m <= nowM);
    const site = h('div.card', h('h2', `🏥 Site by site, ${fyName(y)} `, h('span.muted', `(${S.length} site${S.length === 1 ? '' : 's'})`)), h('p.muted', { style: { marginTop: 0 } }, 'Press a site to see only that site. Press a number to see its complaints. The darker the month, the more complaints.'),
      S.length ? h('div.table-wrap', h('table.data.svc-sites', h('thead', h('tr', h('th', 'Site'), months.map(m => h('th.num' + (m === st.m ? '.on' : ''), monthName(m).slice(0, 3))), h('th.num', 'Total'), h('th.num', 'Open'), h('th.num', 'Days to close'), h('th.num', { title: 'The whole year before' }, fyName(y - 1)), h('th', 'Mostly'))),
        h('tbody', vis.map(x => h('tr', h('td', h('button.linkish', { type: 'button', onclick: () => set({ site: st.site ? '' : x.site }) }, x.site)),
          x.cells.slice(0, months.length).map(c => h('td.num.cell', c.n ? tip(h('button', { type: 'button', style: { background: `color-mix(in srgb, var(--bar) ${Math.round(12 + c.n / top * 38)}%, var(--surface))` }, onclick: () => show('site', `${x.site}, ${monthName(c.month, true)}`, rows.filter(q => q.site === x.site && q.date.startsWith(c.month))) }, c.n), `${x.site}, ${monthName(c.month, true)}: ${c.n}, ${c.open} not closed`) : h('span.muted', '·'))),
          h('td.num', h('button.linkish', { type: 'button', onclick: () => show('site', `${x.site}, ${fyName(y)}`, rows.filter(q => q.site === x.site && fyOfMonth(q.date.slice(0, 7)) === y)) }, h('b', x.n))),
          h('td.num', { style: x.open ? { color: 'var(--bad)', fontWeight: 600 } : {} }, x.open || '—'), h('td.num', x.avg ?? '—'), h('td.num', x.before || '—'), h('td', x.part)))))) : h('p.muted', 'No complaints in this year.'),
      S.length > vis.length ? h('button.btn', { type: 'button', style: { marginTop: '10px' }, onclick: () => { st.more = true; draw(); } }, `Show all ${S.length} sites`) : st.more && !st.site && S.length > 15 ? h('button.btn', { type: 'button', style: { marginTop: '10px' }, onclick: () => { st.more = false; draw(); } }, 'Show fewer') : null,
      st.site ? h('button.btn', { type: 'button', style: { marginTop: '10px' }, onclick: () => set({ site: '' }) }, '← All sites') : null, listOf('site'),
      st.site && st.list?.where !== 'site' ? h('div', { style: { marginTop: '12px' } }, h('h3', `All complaints of this site (${rows.length})`), table(rows, false)) : null);

    // ------------------------------------------------ parts, problems, engineers: the year, and the month above
    const bars = (title, keys, note) => {
      const g = group(year, keys), big = Math.max(1, ...g.map(x => x.rows.length));
      return h('div.card', h('h2', title), note ? h('p.muted', { style: { marginTop: 0 } }, note) : null, g.length ? h('table.data.svc-bars', h('thead', h('tr', h('th', ''), h('th', ''), h('th.num', fyName(y)), h('th.num', monthName(st.m)), h('th.num', 'Open'))),
        h('tbody', g.slice(0, 12).map(x => { const o = x.rows.filter(q => q.open).length; return h('tr.clickable', { onclick: () => show('parts', `${x.key}, ${fyName(y)}`, x.rows) }, h('td', x.key), h('td.track', h('span.fill', { style: { width: `${x.rows.length / big * 100}%` } })), h('td.num', h('b', x.rows.length)), h('td.num', x.rows.filter(q => q.date.startsWith(st.m)).length || '—'), h('td.num', { style: o ? { color: 'var(--bad)' } : {} }, o || '—')); }))) : h('p.muted', 'None'));
    };
    const P = group(year.filter(x => x.who.length), x => x.who), none = year.filter(x => !x.who.length);
    const people = h('div.card', h('h2', '👷 Engineers'), h('p.muted', { style: { marginTop: 0 } }, 'A complaint with two engineers counts for both. Names are by first name, as in the register.'), h('div.table-wrap', h('table.data', { style: { fontSize: '13px' } }, h('thead', h('tr', h('th', 'Engineer'), h('th.num', fyName(y)), h('th.num', monthName(st.m)), h('th.num', 'Closed'), h('th.num', 'Open'), h('th.num', 'Days to close'))),
      h('tbody', [...P.slice(0, 12), ...(none.length ? [{ key: 'Nobody written', rows: none }] : [])].map(x => { const s = sums(x.rows, T); return h('tr.clickable', { onclick: () => show('parts', `${x.key}, ${fyName(y)}`, x.rows) }, h('td', x.key), h('td.num', h('b', s.n)), h('td.num', x.rows.filter(q => q.date.startsWith(st.m)).length || '—'), h('td.num', s.closed), h('td.num', { style: s.open ? { color: 'var(--bad)' } : {} }, s.open || '—'), h('td.num', s.avg ?? '—')); })))));

    // ------------------------------------------------ open now
    const ages = ageRows(rows, T), openNow = rows.filter(x => x.open);
    const open = h('div.card', h('h2', '⏳ Open today ', h('span.muted', `(${openNow.length})`)), openNow.length ? [h('div.kpis.tight', { style: { marginBottom: 0 } }, ages.map((a, i) => h('button.kpi', { type: 'button', style: { textAlign: 'left', font: 'inherit', cursor: 'pointer' }, onclick: () => show('open', `Open ${a.name.toLowerCase()}`, a.rows) }, h('div.label', a.name), h('div.value', { style: a.rows.length && i > 1 ? { color: 'var(--bad)' } : {} }, a.rows.length), h('div.sub', `${a.rows.filter(x => !x.who.length).length} with nobody assigned`))))] : h('p', '✓ Nothing is open.'), listOf('open'));

    const keep = box.querySelector('.svc-sites')?.parentElement.scrollLeft || 0;
    box.replaceChildren(h('div.toolbar', ySel, sSel, st.site ? h('button.btn', { type: 'button', onclick: () => set({ site: '' }) }, '✕ All sites') : null), month, open, chart, site,
      h('div.svc-two', bars('⚙️ Which part', x => [x.part]), bars('🔎 What was wrong', x => x.problems, 'One complaint can have more than one problem.')), people, st.list?.where === 'parts' ? h('div.card', listOf('parts')) : '');
    if (keep) { const w = box.querySelector('.svc-sites')?.parentElement; if (w) w.scrollLeft = keep; }
  }
  draw();
}
