// ⏰ Personal reminders: "Remind me" in a few seconds (what, when, the screen it is about), and snooze / done.
// Server: server/reminders.js. Shown only when Settings → Reminders is on for this login.
import { h, api, state, toast, modal, fail } from '../ui.js';
import { ENTITIES } from '../schema.js';
import { phonePanel } from '../phonepush.js';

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

// "When": quick chips, then a date box and a time box of their own. Not inside one <label>: a tap beside the boxes
// would click the first chip and reset the time (owner, 7 Dec 2026: "time of reminder is not settable").
// Returns { el, value(), repeating(on) }.
function whenPicker(initial, title = 'When') {
  const times = quickTimes();
  let value = initial || times.find(t => t[0].startsWith('Tomorrow'))[1];
  const date = h('input', { type: 'date', value: value.slice(0, 10), style: { width: '160px' } });
  const time = h('input', { type: 'time', value: value.slice(11, 16), step: 300, style: { width: '120px' } });
  const timeLabel = h('span', 'Time');
  const chips = times.map(([label, v]) => h('button.btn.small', { type: 'button', 'aria-pressed': String(v === value), onclick: () => { value = v; date.value = v.slice(0, 10); time.value = v.slice(11, 16); mark(); } }, label));
  const mark = () => chips.forEach((c, i) => { c.classList.toggle('primary', times[i][1] === value); c.setAttribute('aria-pressed', String(times[i][1] === value)); });
  const read = () => { if (date.value && time.value) value = `${date.value} ${time.value.slice(0, 5)}`; mark(); };
  for (const box of [date, time]) { box.oninput = read; box.onchange = read; }
  mark();
  const el = h('div', { style: { display: 'grid', gap: '6px' } }, h('div', { style: { fontSize: '12px', fontWeight: 600, color: 'var(--text-2)' } }, title),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } }, chips),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'end' } }, h('label', h('span', 'Date'), date), h('label', timeLabel, time)));
  return { el, value: () => { read(); return value; }, repeating: on => { timeLabel.textContent = on ? 'Time (every day)' : 'Time'; } };
}

// A short name of the open record, for the reminder text: "PO 012/2026-27", "Enquiry ENQ-014" …
export function recordName(entity, row) {
  const ent = ENTITIES[entity];
  const no = Object.entries(row || {}).find(([k, v]) => /_no$/.test(k) && v && typeof v === 'string')?.[1];
  const name = no || row?.title || row?.name || row?.hospital_name || row?.client || (row?.id ? `#${row.id}` : '');
  return [ent?.singular || '', name].filter(Boolean).join(' ').slice(0, 120);
}

const day = s => `${s.slice(8, 10)}-${s.slice(5, 7)}`;
const REPEAT = [['', 'Once'], ['daily', '🔁 Every day'], ['workdays', '🔁 Monday to Saturday']];
const repeatLabel = x => x.repeat ? `🔁 ${x.repeat === 'daily' ? 'every day' : 'Mon–Sat'} at ${x.repeat_at}` : '';
function repeatPicker(value = '') {
  return h('select', { 'aria-label': 'Repeat', style: { maxWidth: '230px' } }, REPEAT.map(([v, l]) => h('option', { value: v, selected: v === (value || '') }, l)));
}
const repeatHint = 'Repeats at this time until you mark it Done. Add an update each day; a day with an update needs no reminder.';

// "Remind me": title (preset from the screen), when, repeat, and the screen it opens. Resolves true when saved.
export function remindDialog({ title = '', link = null } = {}) {
  const what = h('input', { value: title ? `Follow up ${title}` : '', placeholder: 'e.g. Call the AHU vendor about the delivery date', maxLength: 200 });
  const when = whenPicker();
  const repeat = repeatPicker(), hint = h('p.muted', { style: { fontSize: '12px', margin: 0, display: 'none' } }, repeatHint);
  repeat.onchange = () => { hint.style.display = repeat.value ? '' : 'none'; when.repeating(!!repeat.value); };
  const save = async () => {
    await api('/reminders', { method: 'POST', body: { title: what.value, due_at: when.value(), link, repeat: repeat.value || null } });
    toast(repeat.value ? `🔁 Daily reminder from ${show(when.value())}, until done` : `⏰ Reminder set for ${show(when.value())}`);
    return true;
  };
  setTimeout(() => { what.focus(); what.select(); }, 30);
  return modal('⏰ Remind me', h('div.grid', h('label', 'What', what), h('label', 'Repeat', repeat), hint, when.el,
    link ? h('p.muted', { style: { fontSize: '12px', margin: 0 } }, 'It opens this screen.') : null),
  [{ label: 'Cancel', value: false }, { label: '⏰ Set reminder', cls: 'primary', action: save }]);
}

// Snooze: the same quick choices. Resolves true when moved.
export function snoozeDialog(id) {
  const when = whenPicker(quickTimes()[0][1], 'Until');
  return modal('💤 Snooze until', when.el, [{ label: 'Cancel', value: false },
    { label: 'Snooze', cls: 'primary', action: async () => { await api(`/reminders/${id}`, { method: 'PUT', body: { action: 'snooze', due_at: when.value() } }); toast(`💤 Until ${show(when.value())}`); return true; } }]);
}
export const doneReminder = id => api(`/reminders/${id}`, { method: 'PUT', body: { action: 'done' } });

// 📝 Today's update ("waiting for the vendor drawing"). Resolves true when saved.
export function updateDialog(id, title = '') {
  const text = h('textarea', { rows: 3, maxLength: 500, placeholder: 'e.g. Sent the quote; waiting for the client’s reply' });
  setTimeout(() => text.focus(), 30);
  return modal('📝 Update', h('div.grid', title ? h('p', { style: { margin: 0 } }, h('b', title)) : null, h('label', 'What happened / what is it waiting for', text)), [{ label: 'Cancel', value: false },
    { label: 'Save update', cls: 'primary', action: async () => { await api(`/reminders/${id}/notes`, { method: 'POST', body: { note: text.value } }); toast('📝 Update saved'); return true; } }]);
}

// ✓ Done, with an optional last line (the result, or why it took long). Resolves true when closed.
function doneDialog(x) {
  const text = h('textarea', { rows: 2, maxLength: 500, placeholder: 'Optional: the result, or why it took this long' });
  return modal('✓ Done', h('div.grid', h('p', { style: { margin: 0 } }, h('b', x.title), h('span.muted', ` · ${x.days} day(s) since ${day(x.created_at)}`)), h('label', 'Last note', text)), [{ label: 'Cancel', value: false },
    { label: '✓ Mark done', cls: 'primary', action: async () => { await api(`/reminders/${x.id}`, { method: 'PUT', body: { action: 'done', note: text.value.trim() || undefined } }); toast(`✅ Done in ${x.days} day(s)`); return true; } }]);
}

// After sign-in: is it on for me? Then a ⏰ button beside the bell (quick add from any screen, it opens the current one).
export async function startReminders() {
  document.querySelector('.remind-btn')?.remove();
  try { state.remindersOn = (await api('/reminders')).on; } catch { state.remindersOn = false; }
  if (!state.remindersOn) return;
  document.querySelector('.user-box')?.prepend(h('button.icon-btn.remind-btn', { title: 'Remind me (about this screen)', 'aria-label': 'Remind me',
    onclick: () => remindDialog({ link: /^#\/(view|edit|bom|boq|quotation|journey|project)/.test(location.hash) ? location.hash : null }) }, '⏰'));
}

// Change the text, the time or the repeat. Resolves true when saved.
function editDialog(r) {
  const what = h('input', { value: r.title, maxLength: 200 });
  const when = whenPicker(r.due_at), repeat = repeatPicker(r.repeat);
  when.repeating(!!r.repeat); repeat.onchange = () => when.repeating(!!repeat.value);
  return modal('✏️ Change reminder', h('div.grid', h('label', 'What', what), h('label', 'Repeat', repeat), when.el), [{ label: 'Cancel', value: false },
    { label: 'Save', cls: 'primary', action: async () => { await api(`/reminders/${r.id}`, { method: 'PUT', body: { action: 'edit', title: what.value, due_at: when.value(), repeat: repeat.value || null } }); toast('⏰ Saved'); return true; } }]);
}

// The updates under a reminder: the last one shown, all of them on a tap.
function notesBlock(x) {
  if (!x.notes?.length) return null;
  const line = n => h('div', { style: { fontSize: '13px', padding: '2px 0' } }, h('span.muted', `${show(n.created_at)} · `), n.note);
  const last = x.notes[x.notes.length - 1];
  return x.notes.length === 1 ? h('div', { style: { marginTop: '4px' } }, line(last))
    : h('details', { style: { marginTop: '4px' } }, h('summary', { style: { cursor: 'pointer', fontSize: '13px' } }, `📝 ${x.notes.length} updates · last: `, last.note), x.notes.map(line));
}

// ⏰ My reminders: due now, coming up, the work log (finished, with the days taken and the updates).
export async function remindersView(root) {
  const r = await api('/reminders');
  const reload = () => remindersView(root);
  const head = h('div.page-head', h('h1', '⏰ My reminders'), h('div.actions',
    r.on ? h('button.btn.primary', { onclick: async () => { if (await remindDialog()) reload(); } }, '＋ New reminder') : null,
    h('button.btn', { onclick: reload }, '↻ Refresh')));
  if (!r.on) return root.replaceChildren(head, h('div.card', h('p', 'Reminders are not switched on for you yet (Admin → Settings → Personal reminders).')));
  const act = fn => async e => { e.preventDefault(); e.stopPropagation(); try { if (await fn()) reload(); } catch (err) { fail(err); } };
  const btn = (label, title, fn, cls = '') => h('button.btn.small' + cls, { type: 'button', title, onclick: act(fn) }, label);
  const del = x => btn('🗑', 'Delete', async () => {
    if (!await modal('Delete this reminder?', h('p', x.title, x.notes?.length ? ` (and its ${x.notes.length} update(s))` : ''), [{ label: 'Cancel', value: false }, { label: 'Delete', cls: 'danger', value: true }])) return false;
    await api(`/reminders/${x.id}`, { method: 'DELETE' }); return true;
  });
  const today = r.now.slice(0, 10);
  const updatedToday = x => x.notes?.some(n => n.created_at.slice(0, 10) === today);
  const row = (x, meta, buttons, tag) => h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px 12px', alignItems: 'center', padding: '10px 4px', borderTop: '1px solid var(--border)' } },
    h('div', { style: { flex: '1 1 240px', minWidth: 0 } },
      x.link ? h('a', { href: x.link, style: { fontWeight: 700, color: 'inherit' } }, x.title, ' ↗') : h('b', x.title),
      h('div.muted', { style: { fontSize: '12px' } }, meta), notesBlock(x)),
    tag, h('span', { style: { display: 'inline-flex', flexWrap: 'wrap', gap: '6px' } }, buttons));
  const open = r.rows.filter(x => !x.done_at), done = r.rows.filter(x => x.done_at);
  const isDue = x => x.due_at <= r.now && !(x.repeat && updatedToday(x));
  const due = open.filter(isDue), soon = open.filter(x => !isDue(x));
  const openMeta = x => [x.repeat ? `${repeatLabel(x)} · day ${x.days + 1}, since ${day(x.created_at)}` : show(x.due_at), x.snoozes ? ` · snoozed ${x.snoozes}×` : ''].join('');
  const openBtns = x => [btn('📝 Update', 'Write what happened today', () => updateDialog(x.id, x.title), '.primary'), btn('✓ Done', 'Done: it stops', () => doneDialog(x)),
    btn('💤', 'Snooze: remind me later', () => snoozeDialog(x.id)), btn('✏️', 'Change', () => editDialog(x)), del(x)];
  const section = (title, list, empty, make) => h('div.card', { style: { marginBottom: '14px' } }, h('h2', title, ' ', h('span.muted', `(${list.length})`)),
    list.length ? h('div', list.map(make)) : h('p.muted', empty));
  root.replaceChildren(head, phonePanel(),
    section('🔔 Due now', due, 'Nothing due.', x => row(x, openMeta(x), openBtns(x), !x.repeat && x.due_at.slice(0, 10) < today ? h('span.badge.bad', 'late') : null)),
    section('🗓️ Coming up', soon, 'Nothing set. Use ＋ New reminder, or ⏰ Remind me on any record.', x => row(x, openMeta(x), openBtns(x), updatedToday(x) ? h('span.badge.good', '✓ updated today') : null)),
    section('📒 Work log: finished (last 90 days)', done, 'Nothing finished yet. When you mark a reminder Done it is kept here with the days it took and its updates.',
      x => row(x, `${day(x.created_at)} → ${day(x.done_at)} · ${x.days} day(s)${x.notes?.length ? ` · ${x.notes.length} update(s)` : ''}`,
        [btn('↩ Undo', 'Open it again', async () => { await api(`/reminders/${x.id}`, { method: 'PUT', body: { action: 'open' } }); return true; }), del(x)])));
}
