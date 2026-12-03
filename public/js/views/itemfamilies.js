// Item families: similar store items together (all MCBs, all lugs), whatever their make or size. Server: server/families.js.
import { h, api, state, toast, money, busy, modal, clearRefCache, setHashQuery } from '../ui.js';
import { canWrite, hasFunction } from '../schema.js';
import { inr, round2 } from '../calc.js';

export async function itemFamiliesView(root) {
  const p = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));
  const may = canWrite('items', state.user.role), valued = hasFunction(state.user.role, 'see_stock_value');
  let items = await api('/items?limit=20000');
  let openFam = p.family || '';
  const picked = new Set();
  const search = h('input.grow', { type: 'search', placeholder: 'Search a family, item or item code…', value: p.q || '' });
  const only = h('select', { style: { width: 'auto' }, 'aria-label': 'Which items' }, h('option', { value: '' }, 'All items'), h('option', { value: 'stock' }, 'In stock'), h('option', { value: 'low' }, 'Below minimum'));
  const out = h('div'), bar = h('div'), names = h('datalist', { id: 'dl-families' });
  const famOf = i => i.family || 'No family';
  const low = i => Number(i.reorder_level) > 0 && Number(i.stock) < Number(i.reorder_level);
  const stockText = list => {
    const by = new Map();
    for (const i of list) by.set(i.uom || '', round2((by.get(i.uom || '') || 0) + (Number(i.stock) || 0)));
    return [...by].filter(([, n]) => n).sort((a, b) => b[1] - a[1]).map(([u, n]) => `${n.toLocaleString('en-IN')} ${u}`).join(' + ') || '0';
  };

  async function save(ids, family) {
    const r = await api('/item-families', { method: 'POST', body: { ids, family } });
    for (const i of items) if (ids.includes(i.id)) i.family = r.family;
    picked.clear();
    openFam = r.family;
    clearRefCache('items');
    toast(`${r.changed} item(s) are now in “${r.family}”`);
    draw();
  }
  const nameBox = value => h('input', { type: 'text', list: 'dl-families', value, maxlength: 80, placeholder: 'Family name: choose one or type a new one', 'aria-label': 'Family name' });
  async function rename(family, list) {
    const box = nameBox(family);
    const ok = await modal(`Rename “${family}”`, h('div.grid', h('p', `All ${list.length} item(s) get this name. The name of another family joins the two.`), box), [{ label: 'Cancel', value: false }, { label: 'Save', cls: 'primary', value: true }]);
    if (ok && box.value.trim() && box.value.trim() !== family) await save(list.map(i => i.id), box.value);
  }

  function drawBar() {
    if (!may || !picked.size) { bar.replaceChildren(); return; }
    const box = nameBox('');
    box.style.maxWidth = '340px';
    bar.replaceChildren(h('div.card', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' } }, h('b', `${picked.size} item(s) ticked`), h('span', 'move to'), box,
      h('button.btn.primary', { onclick: busy(() => save([...picked], box.value)) }, 'Move'), h('button.btn', { onclick: () => { picked.clear(); draw(); } }, 'Clear')));
  }

  function itemRows(list) {
    const all = h('input', { type: 'checkbox', 'aria-label': 'Tick all items of this family', checked: list.every(i => picked.has(i.id)), onchange: () => { for (const i of list) all.checked ? picked.add(i.id) : picked.delete(i.id); draw(); } });
    return h('table.data', h('thead', h('tr', may ? h('th', all) : null, h('th', 'Code'), h('th', 'Item'), h('th.num', 'In stock'), h('th', 'UOM'), h('th.num', 'Minimum'), valued ? h('th.num', 'Price') : null, valued ? h('th.num', 'Value') : null)),
      h('tbody', list.map(i => h('tr', may ? h('td', h('input', { type: 'checkbox', 'aria-label': `Tick ${i.name}`, checked: picked.has(i.id), onchange: e => { e.target.checked ? picked.add(i.id) : picked.delete(i.id); drawBar(); } })) : null,
        h('td.nowrap', i.code || ''), h('td', h('a', { href: `#/view/items/${i.id}` }, i.name)), h('td.num', { style: { color: Number(i.stock) < 0 ? 'var(--bad)' : low(i) ? 'var(--warn)' : '', fontWeight: 600 } }, round2(i.stock)),
        h('td', i.uom || ''), h('td.num', i.reorder_level || ''), valued ? h('td.num', inr(i.rate)) : null, valued ? h('td.num', inr(i.stock_value)) : null))));
  }

  function draw() {
    const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    setHashQuery(new URLSearchParams(Object.entries({ q: search.value.trim(), family: openFam }).filter(([, v]) => v)).toString());
    const shown = items.filter(i => { const t = `${famOf(i)} ${i.code} ${i.name}`.toLowerCase(); return words.every(w => t.includes(w)) && (!only.value || (only.value === 'stock' ? Number(i.stock) > 0 : low(i))); });
    const fams = new Map();
    for (const i of shown) { const k = famOf(i); if (!fams.has(k)) fams.set(k, []); fams.get(k).push(i); }
    const rows = [...fams].sort((a, b) => a[0].localeCompare(b[0]));
    names.replaceChildren(...[...new Set(items.map(i => i.family).filter(Boolean))].sort().map(n => h('option', { value: n })));
    const span = 5 + (valued ? 1 : 0), body = [];
    for (const [name, list] of rows) {
      // a search that leaves a few families shows their items at once
      const isOpen = openFam === name || (words.length && rows.length <= 3);
      const lows = list.filter(low).length;
      body.push(h('tr.clickable', { onclick: () => { openFam = openFam === name ? '' : name; draw(); } }, h('td', isOpen ? '▾' : '▸'), h('td', h('b', name)), h('td.num', list.length), h('td', stockText(list)),
        h('td', lows ? h('span', { style: { color: 'var(--warn)' } }, `${lows} below minimum`) : ''), valued ? h('td.num', inr(list.reduce((a, i) => a + (Number(i.stock_value) || 0), 0))) : null));
      if (isOpen) body.push(h('tr', h('td'), h('td', { colspan: span - 1 }, h('div', { style: { padding: '4px 0 12px' } }, itemRows([...list].sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true }))),
        may && name !== 'No family' ? h('button.btn.small', { style: { marginTop: '8px' }, onclick: busy(() => rename(name, items.filter(i => i.family === name))) }, '✏ Rename / join with another family') : null))));
    }
    drawBar();
    out.replaceChildren(h('p.muted', `${shown.length} items in ${rows.length} families`), rows.length ? h('div.card.flush', h('div.table-wrap', h('table.data',
      h('thead', h('tr', h('th'), h('th', 'Family'), h('th.num', 'Items'), h('th', 'In stock'), h('th'), valued ? h('th.num', 'Stock value') : null)), h('tbody', body),
      valued ? h('tfoot', h('tr', h('td'), h('td', h('b', 'Total')), h('td.num', h('b', shown.length)), h('td'), h('td'), h('td.num', h('b', money(shown.reduce((a, i) => a + (Number(i.stock_value) || 0), 0)))))) : null))) : h('div.empty', 'No item matches'));
  }

  let timer;
  search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(draw, 250); });
  only.addEventListener('change', draw);
  root.replaceChildren(h('div.page-head', h('h1', '🧩 Item Families'), h('div.actions', h('a.btn', { href: '#/list/items' }, '🗃️ All items'), may ? h('a.btn.primary', { href: '#/edit/items/new' }, '+ New item') : null)),
    h('p.muted', `Similar items stand together, whatever their make or size. The family is taken from the item name${may ? '; tick items to move them to another family' : ''}.`),
    names, h('div.toolbar', search, only), bar, out);
  draw();
}
