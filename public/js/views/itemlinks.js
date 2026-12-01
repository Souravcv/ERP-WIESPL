// Store Item Links (owner, 1 Dec 2026): every BOQ / work-order line without a store item, grouped by what it says.
// Pick the store item once per group and every line of it is linked, in all BOQs and work orders. A store item linked
// before for the same words, or a clear match by name and size, is already chosen and ticked: check it, untick or change
// what is wrong, and press Link. Stock, requisitions, POs, GRNs and challans then follow the item code.
import { h, api, state, toast, fail, busy, refOptions, clearRefCache, backLink } from '../ui.js';
import { canWrite } from '../schema.js';
import { quickItem } from './form.js';

export async function itemLinksView(root) {
  const doc = new URLSearchParams(location.hash.split('?')[1] || '').get('doc');
  const mayLink = ['boms', 'purchase_orders', 'requisitions', 'boqs'].some(e => canWrite(e, state.user.role));
  const [data, items0] = await Promise.all([api(`/item-links${doc ? `?doc=${encodeURIComponent(doc)}` : ''}`), refOptions('items')]);
  let items = items0.map(o => ({ ...o, label: String(o.label || '').replace(/\s+/g, ' ').trim() }));
  let byLabel = new Map(items.map(o => [o.label, o.id]));
  const labelOf = id => items.find(o => o.id === id)?.label || '';
  const dl = h('datalist', { id: 'il-items' }, items.map(o => h('option', { value: o.label })));
  const refreshItems = async () => {
    clearRefCache('items');
    items = (await refOptions('items')).map(o => ({ ...o, label: String(o.label || '').replace(/\s+/g, ' ').trim() }));
    byLabel = new Map(items.map(o => [o.label, o.id]));
    dl.replaceChildren(...items.map(o => h('option', { value: o.label })));
  };

  // state per group: the chosen store item and whether it is ticked for linking
  const st = new Map(data.rows.map(g => [g.key, { item: g.proposed || null, on: !!g.proposed }]));
  const f = {
    q: h('input.grow', { type: 'search', placeholder: 'Search material or BOQ / work order…' }),
    show: h('select',
      h('option', { value: 'all' }, 'All lines without a store item'),
      h('option', { value: 'proposed' }, 'With a suggested store item'),
      h('option', { value: 'none' }, 'No suggestion (pick or add new)')),
  };
  const count = h('b');
  const out = h('div');
  const LIMIT = 250;
  const recount = () => {
    const on = data.rows.filter(g => st.get(g.key).on && st.get(g.key).item);
    count.textContent = `${on.length} group(s) ticked · ${on.reduce((s, g) => s + g.lines.length, 0)} line(s) will be linked`;
  };

  function itemCell(g, tick) {
    const s = st.get(g.key);
    const box = h('div');
    const draw = () => {
      const inp = h('input', { list: 'il-items', placeholder: 'Item code or name…', style: { minWidth: '240px', width: '100%' }, disabled: !mayLink });
      inp.value = labelOf(s.item);
      inp.onchange = () => {
        const picked = byLabel.get(inp.value) ?? items.find(o => o.label.split(' · ')[0] === inp.value.trim())?.id ?? null;
        s.item = picked; s.on = !!picked; tick.checked = s.on; if (picked) inp.value = labelOf(picked);
        recount(); draw();
      };
      const tag = s.item && s.item === g.proposed && g.how ? h('span.bp-auto', g.how === 'linked before' ? '✓ linked before for the same words' : 'matched by name and size: check it') : null;
      const chips = g.candidates.filter(c => c.id !== s.item).slice(0, 3);
      const add = mayLink && !s.item ? h('button.btn.small', { type: 'button', title: 'Not in the store yet: add it to the item master (it gets an item code)', onclick: busy(async () => {
        const it = await quickItem({ name: [g.name, g.detail].filter(Boolean).join(' '), spec: g.spec || '', uom: g.uom });
        if (!it) return;
        await refreshItems();
        s.item = it.id; s.on = true; tick.checked = true; recount(); draw();
      }) }, '＋ New item') : null;
      box.replaceChildren(h('div.bp-pick', inp, add), tag,
        chips.length && mayLink ? h('div.bp-chips', h('span.muted', s.item ? 'Or: ' : 'Looks like: '), chips.map(c => h('button.bp-chip', { type: 'button', title: `match ${c.score}`, onclick: () => { s.item = c.id; s.on = true; tick.checked = true; recount(); draw(); } }, c.label))) : null);
    };
    draw();
    return box;
  }

  function draw() {
    const q = f.q.value.trim().toLowerCase();
    const rows = data.rows.filter(g => (f.show.value === 'all' || (f.show.value === 'proposed' ? !!g.proposed : !g.proposed))
      && (!q || `${g.name} ${g.detail} ${g.spec} ${g.docs.map(d => d.label).join(' ')}`.toLowerCase().includes(q)));
    const shown = rows.slice(0, LIMIT);
    const trs = shown.map(g => {
      const s = st.get(g.key);
      const tick = h('input', { type: 'checkbox', checked: s.on && !!s.item, disabled: !mayLink, onchange: e => { s.on = e.target.checked && !!s.item; e.target.checked = s.on; recount(); } });
      return h('tr',
        h('td', tick),
        h('td', h('b', g.name), g.detail ? ` ${g.detail}` : '', g.spec && g.spec !== g.detail ? h('div.muted.bp-spec', g.spec) : null,
          h('div.muted', { style: { fontSize: '11px' } }, g.docs.slice(0, 3).map((d, i) => [i ? ' · ' : '', h('a', { href: d.id.startsWith('b:') ? `#/bom/${d.id.slice(2)}` : `#/boq/${d.id.slice(2)}` }, d.label)]), g.docs.length > 3 ? ` +${g.docs.length - 3} more` : '')),
        h('td.nowrap.num', `${g.qty} ${g.uom || ''}`, h('div.muted', { style: { fontSize: '11px' } }, `${g.lines.length} line${g.lines.length > 1 ? 's' : ''}`)),
        h('td', { style: { minWidth: '300px' } }, itemCell(g, tick)));
    });
    const all = h('input', { type: 'checkbox', disabled: !mayLink, title: 'Tick / untick all shown that have a store item', onchange: e => { for (const g of shown) { const s = st.get(g.key); s.on = e.target.checked && !!s.item; } draw(); } });
    out.replaceChildren(
      rows.length > LIMIT ? h('p.muted', `Showing ${LIMIT} of ${rows.length}: search to narrow down.`) : null,
      rows.length ? h('div.table-wrap', h('table.data.bp-table', h('thead', h('tr', h('th', all), h('th', 'Material (where it is used)'), h('th', 'Qty'), h('th', 'Store item (item code)'))), h('tbody', trs)))
        : h('div.card', h('p', data.rows.length ? 'Nothing matches the search.' : '✓ Every line has its store item.')));
    recount();
  }

  async function save() {
    const links = data.rows.filter(g => st.get(g.key).on && st.get(g.key).item).map(g => ({ item_id: st.get(g.key).item, lines: g.lines }));
    if (!links.length) { toast('Tick at least one line with a store item', true); return; }
    const r = await api('/item-links', { method: 'POST', body: { links } });
    toast(`${r.linked} line(s) linked to store items`);
    await itemLinksView(root);
  }

  f.q.oninput = draw; f.show.onchange = draw;
  const pct = data.total_lines ? Math.round(100 * data.linked_lines / data.total_lines) : 100;
  const k = (label, v, sub) => h('div.kpi', h('div.label', label), h('div.value', v), sub ? h('div.sub', sub) : null);
  root.replaceChildren(dl,
    h('div.page-head', doc ? backLink(doc.startsWith('b:') ? `#/bom/${doc.slice(2)}` : `#/boq/${doc.slice(2)}`, '‹ Back') : null,
      h('h1', '🔗 Store Item Links'),
      h('div.actions', doc ? h('a.btn', { href: '#/item-links' }, 'All BOQs & work orders') : null,
        mayLink ? h('button.btn.primary', { onclick: busy(save) }, '🔗 Link the ticked lines') : null)),
    h('p.muted', 'Every BOQ and work-order line without a store item, grouped by what it says: pick the store item once and all its lines are linked. ',
      'A store item linked before for the same words, or a clear match by name and size, is already chosen and ticked. Check it: untick or change what is wrong. ',
      'Requisitions, POs, GRNs, stock and challans follow the item code once a line has it.'),
    doc ? null : h('div.kpis',
      k('Lines linked', `${data.linked_lines} / ${data.total_lines}`, `${pct}% of BOQ and work-order lines`),
      k('Still to link', data.unlinked_lines, `${data.rows.length} different materials`),
      k('Suggested', data.rows.filter(g => g.proposed).length, 'ticked for you: check them')),
    h('div.filters', f.q, f.show, h('span', { style: { alignSelf: 'center' } }, count)),
    out);
  draw();
}
