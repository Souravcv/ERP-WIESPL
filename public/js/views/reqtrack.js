// 🔎 What happened to every requisition (server/reqtrack.js): waiting, approved without a PO, ordered on which PO,
// received, closed – and the decision on the same screen for those who may approve.
import { h, api, state, toast, fmtDate, badge, busy, modal, refOptions, clearRefCache, hashParams, setHashParam } from '../ui.js';
import { canView, canWrite } from '../schema.js';

const CLS = { 'Not sent yet': '', 'Waiting for approval': 'warn', 'Approved, no PO yet': 'warn', Ordered: 'info', Received: 'good', Rejected: 'bad', Closed: '' };
const ICON = { 'Not sent yet': '✏️', 'Waiting for approval': '⏳', 'Approved, no PO yet': '🛒', Ordered: '🚚', Received: '✅', Rejected: '✖', Closed: '🔒' };
const n = v => Math.round((Number(v) || 0) * 1000) / 1000;
const stageBadge = s => h('span.badge' + (CLS[s] ? '.' + CLS[s] : ''), `${ICON[s] || ''} ${s}`);
const poLink = (p, open) => (open ? h('a', { href: `#/view/purchase_orders/${p.id}` }, p.po_no || `draft #${p.id}`) : p.po_no || `draft #${p.id}`);

function linesTable(r) {
  return h('div.table-wrap', h('table.data', h('thead', h('tr', h('th', 'Material'), h('th.num', 'Asked'), h('th', 'What happened'), h('th', 'PO'))),
    h('tbody', r.lines.map(l => {
      const done = l.qty > 0 && l.received >= l.qty - 1e-9;
      const what = done ? ['Received', 'var(--good)'] : l.received > 0 ? [`${n(l.received)} received, ${n(l.ordered - l.received)} to come`, 'var(--warn)'] : l.ordered > 0 ? [l.ordered >= l.qty - 1e-9 ? 'Ordered, not received yet' : `${n(l.ordered)} ordered, ${n(l.qty - l.ordered)} not`, 'var(--warn)']
        : [['Closed', 'Rejected'].includes(r.stage) ? '–' : 'Not ordered yet', ['Closed', 'Rejected'].includes(r.stage) ? '' : 'var(--bad)'];
      return h('tr', h('td', l.code ? h('span.muted', l.code + ' ') : null, l.text, l.site ? h('div.muted', { style: { fontSize: '12px' } }, l.site) : null), h('td.num', `${n(l.qty)} ${l.uom}`),
        h('td', { style: { color: what[1], fontWeight: 600 } }, what[0]), h('td', l.pos.map((p, i) => [i ? ', ' : '', poLink(p, r.open_po), p.sure ? '' : ' (probably)'])));
    }))));
}

// ---- the decisions
async function decide(r, decision) {
  const c = h('textarea', { rows: 3, placeholder: decision === 'Approved' ? 'Comments (optional)' : 'Why is it rejected?' });
  if (!(await modal(`${decision === 'Approved' ? 'Approve' : 'Reject'} ${r.req_no}`, h('label', 'Comments', c), [{ label: 'Cancel', value: false }, { label: decision === 'Approved' ? '✔ Approve' : '✖ Reject', cls: decision === 'Approved' ? 'good' : 'danger solid', value: true }]))) return false;
  if (decision === 'Rejected' && !c.value.trim()) throw new Error('Write why it is rejected');
  await api(`/approvals/${r.approval_id}/decide`, { method: 'POST', body: { decision, comments: c.value } });
  return true;
}
async function ordered(r) {
  const { itemPicker } = await import('./form.js');
  const opts = await refOptions('purchase_orders');
  const picked = new Map(r.pos.map(p => [p.id, p.po_no || `draft #${p.id}`]));
  const list = h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', minHeight: '28px' } }), slot = h('div'), note = h('input', { placeholder: 'optional' });
  const draw = () => {
    list.replaceChildren(...(picked.size ? [...picked].map(([id, no]) => h('span.badge.info', no, ' ', h('button', { type: 'button', title: 'Remove', style: { border: 0, background: 'none', cursor: 'pointer', color: 'inherit' }, onclick: () => { picked.delete(id); draw(); } }, '✕'))) : [h('span.muted', 'No PO chosen yet')]));
    slot.replaceChildren(itemPicker(opts, null, { onPick: id => { if (!id) return; picked.set(Number(id), opts.find(o => o.id === Number(id))?.label?.split(' · ')[0] || `#${id}`); draw(); } }));
  };
  draw();
  if (!(await modal(`${r.req_no} is already ordered`, h('div.grid', h('p.muted', 'Choose the PO (or several) the material was ordered on. POs with the same items are already chosen; remove what is wrong.'), list, h('label', 'Add a PO', slot), h('label', 'Remark', note)),
    [{ label: 'Cancel', value: false }, { label: '🛒 Already ordered', cls: 'good', value: true }]))) return false;
  await api(`/req-track/${r.id}/settle`, { method: 'POST', body: { action: 'ordered', po_ids: [...picked.keys()], note: note.value } });
  return true;
}
async function close(r) {
  const note = h('textarea', { rows: 3, placeholder: 'e.g. given from stock, not needed any more, asked twice' });
  if (!(await modal(`Close ${r.req_no}`, h('label', 'Why? *', note), [{ label: 'Cancel', value: false }, { label: '🔒 Close it', cls: 'danger solid', value: true }]))) return false;
  if (!note.value.trim()) throw new Error('Write why it is closed');
  await api(`/req-track/${r.id}/settle`, { method: 'POST', body: { action: 'close', note: note.value } });
  return true;
}
function buttons(r, reload) {
  if (!r.may_decide) return null;
  const run = fn => busy(async () => { if (!(await fn())) return; clearRefCache('requisitions'); window.dispatchEvent(new Event('approvals-changed')); toast('Saved'); await reload(); });
  return h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '10px' } },
    r.approval_id ? [h('button.btn.small.good', { onclick: run(() => decide(r, 'Approved')) }, '✔ Approve'), h('button.btn.small.danger', { onclick: run(() => decide(r, 'Rejected')) }, '✖ Reject')] : null,
    canView('purchase_orders', state.user.role) ? h('button.btn.small', { onclick: run(() => ordered(r)), title: 'The PO was made by hand: link it' }, '🛒 Already ordered on PO …') : null,
    h('button.btn.small', { onclick: run(() => close(r)) }, '🔒 Close'));
}

// The card on a requisition (and on its approval): the steps, every material, the decision. withButtons: not on the approval.
export function reqCard(id, reload, withButtons = true) {
  const box = h('div.card', h('p.muted', 'Loading what happened …'));
  api(`/req-track/${id}`).then(r => {
    box.replaceChildren(h('h2', { style: { marginTop: 0 } }, 'What happened to it ', stageBadge(r.stage)), h('p', { style: { margin: '0 0 8px' } }, r.text),
      h('div', { style: { display: 'flex', gap: '8px 18px', flexWrap: 'wrap', marginBottom: '10px' } }, r.steps.map(s => h('div', { style: { borderLeft: `3px solid ${s.bad ? 'var(--bad)' : s.done ? 'var(--good)' : 'var(--border)'}`, paddingLeft: '8px' } },
        h('b', { style: { color: s.done ? '' : 'var(--muted)' } }, `${s.bad ? '✖' : s.done ? '✔' : '○'} ${s.what}`), h('div.muted', { style: { fontSize: '12px', maxWidth: '260px' } }, [s.who, s.at, s.note].filter(Boolean).join(' · ') || 'not yet')))),
      linesTable(r), withButtons ? buttons(r, reload) : null);
  }).catch(e => box.replaceChildren(h('p.muted', e.message)));
  return box;
}

export async function reqTrackView(root) {
  const rows = await api('/req-track');
  let stage = hashParams().get('stage') || '', find = '';
  const open = new Set();
  const out = h('div'), tiles = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '8px', margin: '10px 0' } });
  const reload = () => reqTrackView(root);
  const STAGES = ['Waiting for approval', 'Approved, no PO yet', 'Ordered', 'Received', 'Rejected', 'Closed', 'Not sent yet'];
  const draw = () => {
    tiles.replaceChildren(...[['', 'All'], ...STAGES.map(s => [s, s])].map(([s, l]) => h('button.card', { type: 'button', 'aria-pressed': String(stage === s), style: { textAlign: 'left', padding: '10px 12px', margin: 0, cursor: 'pointer', color: 'var(--text)', border: stage === s ? '2px solid var(--primary)' : '' },
      onclick: () => { stage = s; setHashParam('stage', s); draw(); } }, h('div', { style: { fontSize: '20px', fontWeight: 700 } }, s ? rows.filter(r => r.stage === s).length : rows.length), h('div.muted', { style: { fontSize: '12px' } }, `${ICON[s] || '📝'} ${l}`))));
    const q = find.trim().toLowerCase();
    const list = rows.filter(r => (!stage || r.stage === stage) && (!q || `${r.req_no} ${r.project} ${r.requested_by} ${r.department} ${r.text} ${r.lines.map(l => `${l.code} ${l.text}`).join(' ')}`.toLowerCase().includes(q)));
    out.replaceChildren(...(list.length ? list.map(r => {
      const det = h('details.card', { open: open.has(r.id), style: { padding: '10px 14px', marginBottom: '8px' }, ontoggle: () => { if (det.open) { open.add(r.id); if (!det.dataset.on) fill(); } else open.delete(r.id); } });
      const fill = () => { det.dataset.on = '1'; det.append(h('div', { style: { marginTop: '10px' } }, linesTable(r), buttons(r, reload), h('p', { style: { margin: '8px 0 0' } }, h('a', { href: `#/view/requisitions/${r.id}` }, 'Open the requisition ›')))); };
      det.append(h('summary', { style: { cursor: 'pointer' } }, h('b', r.req_no || `draft #${r.id}`), ' ', stageBadge(r.stage), r.late ? h('span.badge.bad', { style: { marginLeft: '6px' } }, `needed by ${fmtDate(r.required_by)}`) : null,
        h('span.muted', { style: { marginLeft: '8px' } }, [fmtDate(r.date), r.project, r.requested_by && `by ${r.requested_by}`, `${r.items} item(s)`].filter(Boolean).join(' · ')),
        h('div', { style: { margin: '4px 0 0 16px' } }, r.text)));
      if (open.has(r.id)) fill();
      return det;
    }) : [h('div.card', h('div.empty', rows.length ? 'Nothing here' : 'No requisitions yet'))]));
  };
  root.replaceChildren(h('div.page-head', h('h1', '🔎 Requisitions: what happened'), h('div.actions', h('a.btn', { href: '#/list/requisitions' }, '📋 List'), canWrite('requisitions', state.user.role) ? h('a.btn.primary', { href: '#/edit/requisitions/new' }, '+ New requisition') : null)),
    h('p.muted', 'Every requisition with where it stands. Open one to see each material: ordered, on which PO, received. “Probably” = the same item is on a PO made after the requisition, but the PO was not linked to it.'),
    h('div.toolbar', h('input.grow', { type: 'search', placeholder: 'Find a requisition, project, person or material…', oninput: e => { find = e.target.value; draw(); } })), tiles, out);
  draw();
}
