// ⏰ Personal reminders: "Remind me" in a few seconds (what, when, the screen it is about), and snooze / done.
// Server: server/reminders.js. Shown only when Settings → Reminders is on for this login.
import { h, api, state, toast, modal, fail } from '../ui.js';
import { ENTITIES } from '../schema.js';

const pad = n => String(n).padStart(2, '0');
const at = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const show = s => `${s.slice(8, 10)}-${s.slice(5, 7)} ${s.slice(11, 16)}`;

// The quick choices: in 1 hour, this evening 18:00 (while it is before 17:30), tomorrow 9:00, Monday 9:00.
export function quickTimes(now = new Date()) {
  const plus = new Date(now.getTime() + 60 * 60e3);
  const evening = new Date(now); evening.setHours(18, 0, 0, 0);
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1); tomorrow.setHours(9, 0, 0, 0);
  const monday = new Date(now); monday.setDate(now.getDate() + ((8 - now.getDay()) % 7 || 7)); monday.setHours(9, 0, 0, 0);
  return [['In 1 hour', at(plus)], now.getHours() * 60 + now.getMinutes() < 17 * 60 + 30 ? ['This evening 6 pm', at(evening)] : null,
    ['Tomorrow 9 am', at(tomorrow)], now.getDay() !== 0 ? ['Monday 9 am', at(monday)] : null].filter(Boolean);
}

// Chips + a date-time box; returns { el, value() }.
function whenPicker(initial) {
  const times = quickTimes();
  let value = initial || times.find(t => t[0].startsWith('Tomorrow'))[1];
  const box = h('input', { type: 'datetime-local', value: value.replace(' ', 'T'), 'aria-label': 'Date and time', style: { maxWidth: '230px' } });
  const chips = times.map(([label, v]) => h('button.btn.small', { type: 'button', 'aria-pressed': String(v === value), onclick: () => { value = v; box.value = v.replace(' ', 'T'); mark(); } }, label));
  const mark = () => chips.forEach((c, i) => { c.classList.toggle('primary', times[i][1] === value); c.setAttribute('aria-pressed', String(times[i][1] === value)); });
  box.oninput = () => { value = box.value.replace('T', ' ').slice(0, 16); mark(); };
  mark();
  return { el: h('div', h('div.toolbar', { style: { flexWrap: 'wrap', gap: '6px', margin: '0 0 6px' } }, chips), box), value: () => value };
}

// A short name of the open record, for the reminder text: "PO 012/2026-27", "Enquiry ENQ-014" …
export function recordName(entity, row) {
  const ent = ENTITIES[entity];
  const no = Object.entries(row || {}).find(([k, v]) => /_no$/.test(k) && v && typeof v === 'string')?.[1];
  const name = no || row?.title || row?.name || row?.hospital_name || row?.client || (row?.id ? `#${row.id}` : '');
  return [ent?.singular || '', name].filter(Boolean).join(' ').slice(0, 120);
}

// "Remind me": title (preset from the screen), when, and the screen it opens. Resolves true when saved.
export function remindDialog({ title = '', link = null } = {}) {
  const what = h('input', { value: title ? `Follow up ${title}` : '', placeholder: 'e.g. Call the AHU vendor about the delivery date', maxLength: 200 });
  const when = whenPicker();
  const save = async () => {
    await api('/reminders', { method: 'POST', body: { title: what.value, due_at: when.value(), link } });
    toast(`⏰ Reminder set for ${show(when.value())}`);
    return true;
  };
  setTimeout(() => { what.focus(); what.select(); }, 30);
  return modal('⏰ Remind me', h('div.grid', h('label', 'What', what), h('label', 'When', when.el),
    link ? h('p.muted', { style: { fontSize: '12px', margin: 0 } }, 'It opens this screen.') : null),
  [{ label: 'Cancel', value: false }, { label: '⏰ Set reminder', cls: 'primary', action: save }]);
}

// Snooze: the same quick choices. Resolves true when moved.
export function snoozeDialog(id) {
  const when = whenPicker(quickTimes()[0][1]);
  return modal('💤 Snooze until', when.el, [{ label: 'Cancel', value: false },
    { label: 'Snooze', cls: 'primary', action: async () => { await api(`/reminders/${id}`, { method: 'PUT', body: { action: 'snooze', due_at: when.value() } }); toast(`💤 Until ${show(when.value())}`); return true; } }]);
}
export const doneReminder = id => api(`/reminders/${id}`, { method: 'PUT', body: { action: 'done' } });

// After sign-in: is it on for me? Then a ⏰ button beside the bell (quick add from any screen, it opens the current one).
export async function startReminders() {
  document.querySelector('.remind-btn')?.remove();
  try { state.remindersOn = (await api('/reminders')).on; } catch { state.remindersOn = false; }
  if (!state.remindersOn) return;
  document.querySelector('.user-box')?.prepend(h('button.icon-btn.remind-btn', { title: 'Remind me (about this screen)', 'aria-label': 'Remind me',
    onclick: () => remindDialog({ link: /^#\/(view|edit|bom|boq|quotation|journey|project)/.test(location.hash) ? location.hash : null }) }, '⏰'));
}

// Change the text or the time. Resolves true when saved.
function editDialog(r) {
  const what = h('input', { value: r.title, maxLength: 200 });
  const when = whenPicker(r.due_at);
  return modal('✏️ Change reminder', h('div.grid', h('label', 'What', what), h('label', 'When', when.el)), [{ label: 'Cancel', value: false },
    { label: 'Save', cls: 'primary', action: async () => { await api(`/reminders/${r.id}`, { method: 'PUT', body: { action: 'edit', title: what.value, due_at: when.value() } }); toast('⏰ Saved'); return true; } }]);
}

// ⏰ My reminders: due now, coming up, done (last 7 days). Add, change, snooze, done, undo, delete.
export async function remindersView(root) {
  const r = await api('/reminders');
  const reload = () => remindersView(root);
  const head = h('div.page-head', h('h1', '⏰ My reminders'), h('div.actions',
    r.on ? h('button.btn.primary', { onclick: async () => { if (await remindDialog()) reload(); } }, '＋ New reminder') : null,
    h('button.btn', { onclick: reload }, '↻ Refresh')));
  if (!r.on) return root.replaceChildren(head, h('div.card', h('p', 'Reminders are not switched on for you yet (Admin → Settings → Personal reminders).')));
  const act = fn => async e => { e.preventDefault(); e.stopPropagation(); try { if (await fn()) reload(); } catch (err) { fail(err); } };
  const btn = (label, title, fn) => h('button.btn.small', { type: 'button', title, onclick: act(fn) }, label);
  const del = x => btn('🗑', 'Delete', async () => {
    if (!await modal('Delete this reminder?', h('p', x.title), [{ label: 'Cancel', value: false }, { label: 'Delete', cls: 'danger', value: true }])) return false;
    await api(`/reminders/${x.id}`, { method: 'DELETE' }); return true;
  });
  const row = (x, buttons, tag) => h(x.link ? 'a' : 'div', { href: x.link || undefined, style: { display: 'flex', flexWrap: 'wrap', gap: '8px 12px', alignItems: 'center', padding: '10px 4px', borderTop: '1px solid var(--border)', textDecoration: 'none', color: 'inherit' } },
    h('span', { style: { flex: '1 1 220px' } }, h('b', x.done_at ? { style: { textDecoration: 'line-through', fontWeight: 500 } } : {}, x.title),
      h('div.muted', { style: { fontSize: '12px' } }, x.done_at ? `done ${show(x.done_at)}` : show(x.due_at), x.snoozes ? ` · snoozed ${x.snoozes}×` : '', x.link ? ' · opens the record' : '')),
    tag, h('span', { style: { display: 'inline-flex', flexWrap: 'wrap', gap: '6px' } }, buttons));
  const open = r.rows.filter(x => !x.done_at), done = r.rows.filter(x => x.done_at);
  const due = open.filter(x => x.due_at <= r.now), soon = open.filter(x => x.due_at > r.now);
  const openBtns = x => [btn('✓ Done', 'Done: it stops', async () => { await doneReminder(x.id); return true; }), btn('💤 Snooze', 'Remind me later', () => snoozeDialog(x.id)), btn('✏️', 'Change', () => editDialog(x)), del(x)];
  const section = (title, list, empty, make) => h('div.card', { style: { marginBottom: '14px' } }, h('h2', title, ' ', h('span.muted', `(${list.length})`)),
    list.length ? h('div', list.map(make)) : h('p.muted', empty));
  root.replaceChildren(head,
    section('🔔 Due now', due, 'Nothing due.', x => row(x, openBtns(x), x.due_at.slice(0, 10) < r.now.slice(0, 10) ? h('span.badge.bad', 'late') : null)),
    section('🗓️ Coming up', soon, 'Nothing set. Use ＋ New reminder, or ⏰ Remind me on any record.', x => row(x, openBtns(x))),
    done.length ? section('✅ Done (last 7 days)', done, '', x => row(x, [btn('↩ Undo', 'Open it again', async () => { await api(`/reminders/${x.id}`, { method: 'PUT', body: { action: 'open' } }); return true; }), del(x)])) : null);
}
