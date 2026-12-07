// "My tasks": what is waiting for the logged-in person, grouped, oldest / most urgent first.
import { h, api, fmtDate, fail, state } from '../ui.js';

export async function tasksView(root) {
  const r = await api('/my-tasks');
  root.replaceChildren(
    h('div.page-head', h('h1', '✅ My tasks'), h('div.actions', state.remindersOn ? h('button.btn.primary', { onclick: async () => { const { remindDialog } = await import('./reminders.js'); if (await remindDialog()) tasksView(root); } }, '⏰ Remind me') : null, h('button.btn', { onclick: () => tasksView(root) }, '↻ Refresh'))),
    r.count ? h('p.muted', `${r.count} thing(s) waiting for you. Click one to open it.`) : h('div.card', h('p', '🎉 Nothing is waiting for you right now.')),
    r.groups.map(g => h('div.card', { style: { marginBottom: '14px' } },
      h('h2', `${g.icon} ${g.title} `, h('span.muted', `(${g.items.length})`)),
      h('div', g.items.map(t => h('a', { href: t.link, style: { display: 'flex', gap: '12px', alignItems: 'baseline', padding: '8px 4px', borderTop: '1px solid var(--border)', textDecoration: 'none', color: 'inherit' } },
        h('span', { style: { flex: '1' } }, h('b', t.title), t.sub ? h('div.muted', { style: { fontSize: '12px' } }, t.sub) : null),
        t.reminder_id ? remindButtons(t.reminder_id, () => tasksView(root), t) : null,
        t.late ? h('span.badge.bad', 'late') : t.due ? h('span.muted.nowrap', fmtDate(t.due)) : null))))));
}

// ⏰ a reminder in the list: update (a repeating one), done or snooze, without opening it
function remindButtons(id, reload, t = {}) {
  const act = fn => async e => { e.preventDefault(); e.stopPropagation(); try { if (await fn()) reload(); } catch (err) { fail(err); } };
  return h('span', { style: { display: 'inline-flex', flexWrap: 'wrap', gap: '6px' } },
    t.repeat ? h('button.btn.small.primary', { type: 'button', title: 'Write what happened today', onclick: act(async () => { const { updateDialog } = await import('./reminders.js'); return updateDialog(id, t.title); }) }, '📝 Update') : null,
    h('button.btn.small', { type: 'button', title: 'Done: it stops', onclick: act(async () => { const { doneReminder } = await import('./reminders.js'); await doneReminder(id); return true; }) }, '✓ Done'),
    h('button.btn.small', { type: 'button', title: 'Remind me later', onclick: act(async () => { const { snoozeDialog } = await import('./reminders.js'); return snoozeDialog(id); }) }, '💤 Snooze'));
}

// Number for the menu.
export async function taskCount() {
  try { return (await api('/my-tasks')).count; } catch { return 0; }
}
