// Store item links for all BOQs and work orders at once (owner, 1 Dec 2026).
// Most BOQ / work-order lines had no store item, so requisitions, POs, GRNs and challans could not follow them in stock.
// Here every line without a store item is grouped by what it says (the same "AHU 4000 cfm" in five work orders is one
// row): pick the store item once and every line of the group is linked. What a person linked before is remembered and
// offered first ("linked before"); otherwise the best match by name and size. Nothing is linked without a person
// ticking it: the name match alone gets some lines wrong ("Conduit" is not a humidifier).
import { db, tx, audit } from './db.js';
import { HttpError } from './crud.js';
import { matchItem, storeItems } from './itemmatch.js';

const norm = s => String(s || '').toLowerCase().replace(/[‘’“”"'`]/g, '').replace(/×/g, 'x').replace(/\s+/g, ' ').trim();
const firstLine = s => String(s || '').split('\n')[0].trim();
export const keyOf = (name, detail) => `${norm(name)}|${norm(detail)}`;

// Every line with a quantity: BOQ components (b) and work-order items (w), with what they say and their store item.
function allLines({ onlyUnlinked = false } = {}) {
  const out = [];
  let comp = '', bomId = null;
  const boms = db.prepare(`SELECT bi.*, b.bom_no, b.client, b.status bom_status FROM bom_items bi JOIN boms b ON b.id = bi.bom_id ORDER BY bi.bom_id, COALESCE(bi.sort, bi.id), bi.id`).all();
  for (const r of boms) {
    if (r.bom_id !== bomId) { comp = ''; bomId = r.bom_id; }
    if (r.component) comp = r.component;
    if (!(Number(r.qty) > 0) || /cancel/i.test(r.bom_status || '')) continue;
    if (onlyUnlinked && (r.item_id || r.item_family)) continue; // only the family is given: production chooses the size on the BOQ
    const name = r.component || comp;
    out.push({ t: 'b', id: r.id, doc_id: r.bom_id, doc: `${r.bom_no}${r.client ? ' · ' + r.client : ''}`, name, detail: r.dimensions || '',
      spec: [r.dimensions, r.spec, r.make].filter(Boolean).join(' '), uom: r.uom, qty: Number(r.qty), item_id: r.item_id });
  }
  const wos = db.prepare(`SELECT bi.*, w.boq_no, w.title, w.status wo_status FROM boq_items bi JOIN boqs w ON w.id = bi.boq_id WHERE bi.kind = 'Item' ORDER BY bi.boq_id, COALESCE(bi.sort, bi.id), bi.id`).all();
  for (const r of wos) {
    if (!(Number(r.qty) > 0) || /cancel/i.test(r.wo_status || '')) continue;
    if (onlyUnlinked && r.item_id) continue;
    let name = firstLine(r.description);
    if (!name) continue;
    // "Door Size : 900mm*2100mm" / "Capacity- 7Tr" say what size, the heading above says what it is
    const head = String(r.heading || '').replace(/\s+/g, ' ').replace(/[\s:;-]+$/, '').trim();
    if (head && /^(door\s*)?(size|capacity|rating|model|type)\b/i.test(name)) name = `${head}: ${name}`;
    out.push({ t: 'w', id: r.id, doc_id: r.boq_id, doc: `${r.boq_no}${r.title ? ' · ' + r.title : ''}`, name, detail: '',
      spec: [r.spec, r.make].filter(Boolean).join(' '), uom: r.uom, qty: Number(r.qty), item_id: r.item_id });
  }
  return out;
}

// What people linked before: the same words → the store item they chose (the one chosen most often).
export function learnedLinks() {
  const votes = new Map();
  for (const l of allLines()) {
    if (!l.item_id) continue;
    const k = keyOf(l.name, l.detail);
    const m = votes.get(k) || new Map();
    m.set(l.item_id, (m.get(l.item_id) || 0) + 1);
    votes.set(k, m);
  }
  const ok = new Set(db.prepare('SELECT id FROM items').all().map(r => r.id));
  return new Map([...votes].map(([k, m]) => [k, [...m].sort((a, b) => b[1] - a[1])[0][0]]).filter(([, id]) => ok.has(id)));
}

// The groups of lines still without a store item. doc = 'b:12' / 'w:9' keeps one BOQ / work order.
export function groups({ doc = null } = {}) {
  const items = storeItems();
  const label = new Map(items.map(i => [i.id, `${i.code ? i.code + ' · ' : ''}${i.name}`]));
  const learned = learnedLinks();
  let lines = allLines({ onlyUnlinked: true });
  if (doc) { const [t, id] = String(doc).split(':'); lines = lines.filter(l => l.t === t && l.doc_id === Number(id)); }
  const by = new Map();
  for (const l of lines) {
    const k = keyOf(l.name, l.detail);
    if (!by.has(k)) by.set(k, { key: k, name: l.name, detail: l.detail, spec: l.spec, uom: l.uom, qty: 0, lines: [], docs: new Map() });
    const g = by.get(k);
    g.qty += l.qty; g.lines.push({ t: l.t, id: l.id });
    g.docs.set(`${l.t}:${l.doc_id}`, l.doc);
    if (!g.spec && l.spec) g.spec = l.spec;
  }
  const rows = [...by.values()].map(g => {
    const was = learned.get(g.key);
    const m = matchItem(g.name, g.spec, items);
    // a line that only gives a size ("Door Size : 900mm*2100mm" with no heading) is never matched by itself
    if (/^(door\s*)?(size|capacity|rating|model|type)\b/i.test(g.name)) m.confident = false;
    const candidates = m.candidates.slice(0, 4).map(c => ({ id: c.id, label: c.label, score: c.score }));
    return {
      key: g.key, name: g.name, detail: g.detail, spec: String(g.spec || '').slice(0, 160), uom: g.uom, qty: Math.round(g.qty * 100) / 100,
      lines: g.lines, docs: [...g.docs].map(([id, label]) => ({ id, label })),
      proposed: was || (m.confident ? m.best.id : null), proposed_label: was ? label.get(was) : m.confident ? m.best.label : null,
      how: was ? 'linked before' : m.confident ? 'name and size' : null, candidates,
    };
  });
  rows.sort((a, b) => (b.how === 'linked before') - (a.how === 'linked before') || !!b.proposed - !!a.proposed || b.lines.length - a.lines.length || a.name.localeCompare(b.name));
  const all = allLines();
  return { rows, total_lines: all.length, linked_lines: all.filter(l => l.item_id).length, unlinked_lines: lines.length };
}

// links: [{ item_id, lines: [{ t: 'b' | 'w', id }] }] – only lines still without a store item change.
export function link(links, user) {
  if (!Array.isArray(links) || !links.length) throw new HttpError(400, 'Nothing to link');
  const ok = db.prepare('SELECT 1 FROM items WHERE id = ?');
  const upB = db.prepare('UPDATE bom_items SET item_id = ? WHERE id = ? AND item_id IS NULL');
  const upW = db.prepare('UPDATE boq_items SET item_id = ? WHERE id = ? AND item_id IS NULL');
  let n = 0;
  tx(() => {
    for (const g of links) {
      const itemId = Number(g.item_id);
      if (!itemId || !ok.get(itemId)) throw new HttpError(400, 'Store item not found');
      for (const l of g.lines || []) n += (l.t === 'b' ? upB : l.t === 'w' ? upW : { run: () => ({ changes: 0 }) }).run(itemId, Number(l.id)).changes;
    }
  });
  audit(user.name, 'items', null, 'update', `${n} BOQ / work-order line(s) linked to store items (${links.length} group(s))`);
  return { linked: n };
}
