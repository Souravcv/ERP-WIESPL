// "My tasks": what is waiting for the logged-in person, grouped, oldest / most urgent first.
import { h, api, fmtDate, fail, state } from '../ui.js';

// Admins: "Mine" (what is theirs) and "Everyone’s pending" (every department's queue, with whose work it is).
let everyone = false;
export async function tasksView(root) {
  const admin = state.user?.role === 'admin';
  if (!admin) everyone = false;
  const r = await api(everyone ? '/my-tasks?everyone=1' : '/my-tasks');
  const tab = (on, label, title) => h('button.btn' + (everyone === on ? '.primary' : ''), { type: 'button', title, 'aria-pressed': String(everyone === on), onclick: () => { everyone = on; tasksView(root); } }, label);
  root.replaceChildren(
    h('div.page-head', h('h1', everyone ? '👥 Everyone’s pending' : '✅ My tasks'), h('div.actions',
      admin ? h('div.toolbar', { style: { gap: '4px' } }, tab(false, '✅ Mine', 'Given to you, asked of you, your reminders, approvals only an admin gives'), tab(true, '👥 Everyone’s pending', 'Every department’s queue: what is waiting, and whose work it is')) : null,
      !everyone && state.remindersOn ? h('button.btn.primary', { onclick: async () => { const { remindDialog } = await import('./reminders.js'); if (await remindDialog()) tasksView(root); } }, '⏰ Remind me') : null, h('button.btn', { onclick: () => tasksView(root) }, '↻ Refresh'))),
    everyone ? h('p.muted', `${r.count} thing(s) waiting across the company, by whose work it is. Your own are under ✅ Mine.`)
      : r.count ? h('p.muted', `${r.count} thing(s) waiting for you. Click one to open it.`) : h('div.card', h('p', '🎉 Nothing is waiting for you right now.')),
    r.groups.map(g => h('div.card', { style: { marginBottom: '14px' } },
      h('h2', `${g.icon} ${g.title} `, h('span.muted', `(${g.items.length})`), g.who ? h('span.badge', { style: { marginLeft: '8px', fontSize: '12px' } }, `👤 ${g.who}`) : null),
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
