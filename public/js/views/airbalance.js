// Air balancing on the service report: the readings of every HEPA filter and riser, worked out while they are typed
// (../airbalance.js), the checks, and the particle count. Also: sending the report as a PDF.
import { h, api, state, toast, modal, busy, fmtDate } from '../ui.js';
import { PLENUMS, ROOMS, RISER, POINTS, STATE_WORD, balance, newRoom, opening, n } from '../airbalance.js';

const num = (o, k, on, extra = {}) => { const i = h('input', { type: 'text', inputMode: 'decimal', autocomplete: 'off', value: o[k] ?? '', ...extra }); i.oninput = () => { o[k] = i.value; on(); }; return i; };
const choose = (opts, cur, on) => { const s = h('select', opts.map(([v, t]) => h('option', { value: v, selected: v === cur }, t))); s.onchange = () => on(s.value); return s; };
const CLS = { ok: 'good', look: 'warn', bad: 'bad', none: '' }, big = v => (v == null ? '—' : Math.round(v).toLocaleString('en-IN'));

// st keeps which room is open between redraws
export function balanceSection({ r, ots, last, writable, changed, redraw, st }) {
  const list = r.balance, add = name => { const o = ots.find(x => x.ot === name), before = last?.balance?.find(b => b.ot === name) || null;
    // the sizes of the last time, without the readings
    const q = before ? { ...JSON.parse(JSON.stringify(before)), temp: '', rh: '', pa: '', remark: '', ...Object.fromEntries(['supply', 'ret', 'fresh'].map(k => [k, (before[k] || []).map(y => opening(y.l, y.w))])), particle: { unit: before.particle?.unit || 'm³', spots: (before.particle?.spots || []).map(p => ({ at: p.at || '', a: '', b: '' })) } }
      : newRoom(name, String(o?.ahu_cfm || (list.length ? '' : r.ahu_capacity) || '').replace(/[^\d.]/g, ''));
    list.push(q); st.cur = list.length - 1; changed(); redraw(); };
  const names = [...new Set([r.ot_no, ...ots.map(o => o.ot), ...(last?.balance || []).map(b => b.ot)].filter(Boolean))].filter(x => !list.some(q => q.ot === x));
  st.cur = Math.max(0, Math.min(st.cur || 0, list.length - 1));
  const pick = h('div.srv-seg', list.map((q, i) => h('button', { type: 'button', class: i === st.cur ? 'on' : '', onclick: () => { st.cur = i; redraw(); } }, q.ot || `Room ${i + 1}`)), writable ? names.map(x => h('button', { type: 'button', onclick: () => add(x) }, `+ ${x}`)) : null, writable ? h('button', { type: 'button', onclick: () => add(list.some(q => q.ot === 'OT 1') ? `OT ${list.length + 1}` : 'OT 1') }, '+ Another room') : null);
  const q = list[st.cur];
  if (!q) return [h('p.muted', { style: { margin: '0 0 6px' } }, 'Add the OT, choose its plenum, and type the 5 velocity readings of each HEPA filter and riser. CFM, air changes and the checks are worked out by themselves, and come in the report of the client.'), last ? h('p.muted', `Last balancing here: ${last.report_no}, ${fmtDate(last.date)}. Its sizes are taken over.`) : null, pick];
  q.supply ||= []; q.ret ||= []; q.fresh ||= []; q.particle ||= { unit: 'm³', spots: [] };

  const out = h('div'), marks = [];
  const count = () => { const c = balance(q); for (const m of marks) m(c); out.replaceChildren(...result(c)); };
  const on = () => { changed(); count(); };
  const result = c => [h('div.srv-sub', 'Result: ', h(`span.badge${c.result === 'Within limits' ? '.good' : c.result === 'Needs correction' ? '.bad' : c.result === 'Not measured' ? '' : '.warn'}`, c.result)), c.missing ? h('p', { style: { color: 'var(--warn)', margin: '4px 0' } }, `⚠ ${c.missing} filter(s) or riser(s) have less than 5 readings.`) : null,
    h('div.table-wrap', h('table.data', { style: { fontSize: '13px' } }, h('thead', h('tr', h('th', 'Check'), h('th', 'Measured'), h('th', 'Needed'), h('th', ''))), h('tbody', c.checks.map(k => h('tr', h('td', h('b', k.name)), h('td', k.value || h('span.muted', 'not measured'), k.note ? h('div', { style: { fontSize: '12px', color: k.state === 'bad' ? 'var(--bad)' : 'var(--warn)' } }, k.note) : null), h('td', k.need), h('td', STATE_WORD[k.state] ? h(`span.badge.${CLS[k.state]}`, STATE_WORD[k.state]) : ''))))))].filter(Boolean);

  const F = (label, el, unit) => h('label', label, unit ? h('span.unit', ` (${unit})`) : null, el);
  const part = (key, title, one, size) => {
    const rows = q[key], sum = h('b');
    marks.push(c => { sum.textContent = `${big(c[key === 'supply' ? 'supply' : key === 'ret' ? 'ret' : 'fresh'].cfm)} CFM`; });
    return h('div', h('div.srv-sub', { style: { display: 'flex', justifyContent: 'space-between' } }, h('span', title), sum), ...rows.map((o, i) => {
      const res = h('span.muted'); marks.push(c => { const y = c[key].rows[i]; res.textContent = y && y.avg != null ? `average ${Math.round(y.avg)} FPM${y.area ? ` × ${y.area} ft² = ${big(y.cfm)} CFM` : ': give the size'}` : ''; });
      return h('div.srv-card.bal', h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } }, h('b', `${one} ${i + 1}`), num(o, 'l', on, { style: { width: '74px' }, 'aria-label': 'Length mm' }), '×', num(o, 'w', on, { style: { width: '74px' }, 'aria-label': 'Width mm' }), h('span.unit', 'mm'), writable ? h('button.btn.small', { type: 'button', title: 'Remove', style: { marginLeft: 'auto' }, onclick: () => { if (o.v.some(v => v !== '') && !confirm(`Remove ${one} ${i + 1} and its readings?`)) return; rows.splice(i, 1); changed(); redraw(); } }, '✕') : null),
        h('div.bal-read', POINTS.map((t, k) => h('label', t, num(o.v, k, on)))), res);
    }), writable ? h('button.btn.small', { type: 'button', onclick: () => { const z = rows[rows.length - 1]; rows.push(opening(z?.l ?? size[0], z?.w ?? size[1])); changed(); redraw(); } }, `+ ${one}`) : null);
  };
  const spots = q.particle.spots;
  const body = h('div.srv-card', h('div.srv-grid', F('Room / OT', num(q, 'ot', on, { inputMode: 'text' })), F('Kind of room', choose(Object.keys(ROOMS).map(k => [k, k]), q.room, v => { q.room = v; on(); })), F('Design supply air', num(q, 'design', on), 'CFM'), F('Readings in', choose([['FPM', 'FPM (feet per minute)'], ['m/s', 'm/s']], q.unit, v => { q.unit = v; on(); }))),
    h('div.srv-grid', F('Length', num(q, 'len', on), 'ft'), F('Width', num(q, 'wid', on), 'ft'), F('Height', num(q, 'hgt', on), 'ft'), F('Temperature', num(q, 'temp', on), '°C'), F('Humidity', num(q, 'rh', on), '%'), F('Room pressure', num(q, 'pa', on), 'Pa')),
    h('div.srv-sub', 'Plenum'), writable ? choose([['', 'Choose the plenum: its HEPA filters come by themselves'], ...Object.keys(PLENUMS).map(k => [k, `${k} (${PLENUMS[k].length} HEPA)`])], q.plenum, v => { if (!v) return; if (q.supply.some(o => o.v.some(x => x !== '')) && !confirm('Change the plenum? The supply readings of this room are cleared.')) { redraw(); return; } q.plenum = v; q.supply = PLENUMS[v].map(s => opening(...s)); changed(); redraw(); }) : h('span', q.plenum),
    part('supply', 'Supply air: velocity at each HEPA filter', 'HEPA', [610, 915]), part('ret', 'Return air: velocity at each riser', 'Riser', RISER), part('fresh', 'Fresh air inlet (if you can measure it)', 'Fresh air', [300, 300]),
    h('div.srv-sub', '🔬 Particle count readings, at rest'), h('p.muted', { style: { margin: '0 0 6px', fontSize: '12px' } }, 'One line for each place where the counter stood. Counts are for 0.5 µm and larger, and 5 µm and larger.'),
    F('Counts are per', choose([['m³', 'cubic metre (m³)'], ['ft³', 'cubic foot (ft³)']], q.particle.unit, v => { q.particle.unit = v; on(); })),
    ...spots.map((s, i) => h('div.srv-grid', { style: { marginTop: '6px', alignItems: 'end' } }, F(`Place ${i + 1}`, num(s, 'at', on, { inputMode: 'text', placeholder: 'e.g. over the table' })), F('0.5 µm', num(s, 'a', on)), F('5 µm', num(s, 'b', on)), writable ? h('button.btn.small', { type: 'button', onclick: () => { spots.splice(i, 1); changed(); redraw(); } }, '✕ Remove') : null)),
    writable ? h('button.btn.small', { type: 'button', style: { marginTop: '6px' }, onclick: () => { spots.push({ at: '', a: '', b: '' }); changed(); redraw(); } }, '+ Place') : null,
    h('div', { style: { marginTop: '8px' } }, F('Remark for the client', num(q, 'remark', on, { inputMode: 'text' }))), out,
    writable ? h('button.btn.small.danger', { type: 'button', style: { marginTop: '10px' }, onclick: () => { if (!confirm(`Remove ${q.ot || 'this room'} with all its readings?`)) return; list.splice(st.cur, 1); changed(); redraw(); } }, 'Remove this room') : null);
  count();
  return [pick, body];
}
export const anyParticles = list => (list || []).some(q => (q.particle?.spots || []).some(s => n(s.a) != null || n(s.b) != null));

// ---------------------------------------------------------------- the PDF to the client
export async function sendReportDialog(r) {
  const base = `/my-visits/report/${r.id}`, mail = !!state.settings?.mail_ready, res = await fetch(`/api${base}/pdf`);
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'The PDF could not be made');
  const blob = await res.blob(), name = (res.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/) || [])[1] || `${r.report_no}.pdf`, file = new File([blob], name, { type: 'application/pdf' }), url = URL.createObjectURL(blob);
  const canShare = !!navigator.canShare?.({ files: [file] }), text = `Dear Sir / Madam,\n\nPlease find our service report ${r.report_no} for ${r.hospital}, ${fmtDate(r.date)}.\n\nRegards,\n${state.user.name}\n${state.settings?.company_short || 'WIESPL'}`;
  const msg = h('textarea', { rows: 6 }), to = h('input', { value: r.email || '', placeholder: 'client@hospital.com' }), phone = h('input', { value: String(r.mobile || '').split(/[/,]/)[0].trim(), type: 'tel', placeholder: 'Mobile number' }), status = h('div.muted'); msg.value = text;
  const sent = async (how, t) => { const x = await api(`${base}/sent`, { method: 'POST', body: { how, to: t } }); status.textContent = '✔ ' + x.sent; };
  const save = () => h('a', { href: url, download: name }).click();
  const number = () => { const p = phone.value.replace(/\D/g, ''); if (p.length < 10) throw new Error('Enter the mobile number'); return p.length === 10 ? '91' + p : p; };
  await modal(`📤 Send ${r.report_no} to the client`, h('div.grid', r.status === 'Completed' ? null : h('p', { style: { color: 'var(--warn)' } }, '⚠ The client has not signed yet: the PDF says DRAFT.'), res.headers.get('X-Text-Left-Out') ? h('p', { style: { color: 'var(--warn)' } }, '⚠ Some Marathi or Hindi text cannot be written in the PDF and is left out. Write it in English for the client.') : null,
    h('div.toolbar', /WIESPL-Attendance-App/.test(navigator.userAgent) ? h('a.btn', { href: `#/print/servicereport/${r.id}` }, '👁 See the report') : h('a.btn', { href: url, target: '_blank' }, '👁 See the PDF'), h('button.btn', { type: 'button', onclick: save }, '⬇ Save the PDF'), canShare ? h('button.btn.primary', { type: 'button', onclick: busy(async () => { try { await navigator.share({ files: [file], title: name, text: msg.value }); } catch (e) { if (e.name === 'AbortError') return; throw e; } await sent('Shared', ''); }) }, '📤 Share the PDF') : null),
    h('label', 'Message', msg), h('label', 'WhatsApp to', phone), h('div.toolbar', h('button.btn.good', { type: 'button', onclick: busy(async () => { const p = number(); save(); window.open(`https://wa.me/${p}?text=${encodeURIComponent(msg.value)}`, '_blank', 'noopener'); await sent('WhatsApp', phone.value); }) }, '💬 Save PDF and open WhatsApp')), canShare ? null : h('p.muted', 'Attach the saved PDF in the chat. On a phone with the https address of the CRM, "Share the PDF" sends it directly.'),
    h('label', 'Email to', to), h('div.toolbar', h('button.btn', { type: 'button', onclick: busy(async () => {
      if (!/@/.test(to.value)) throw new Error('Enter the client\'s email address');
      if (mail) { const x = await api(`${base}/send-mail`, { method: 'POST', body: { to: to.value, message: msg.value } }); status.textContent = '✔ ' + x.sent; toast('Email sent with the PDF'); return; }
      save(); location.href = `mailto:${encodeURIComponent(to.value.trim())}?subject=${encodeURIComponent(`Service report ${r.report_no}, ${r.hospital}`)}&body=${encodeURIComponent(msg.value)}`; await sent('Email', to.value);
    }) }, mail ? '✉️ Send email with the PDF' : '✉️ Save PDF and open my mail')), status), [{ label: 'Done', value: true }], { wide: true });
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
