// The MD's weekly summary: one kept page per week (made every Monday), or this week so far. Server: server/mdweekly.js.
import { h, api, toast, busy, fmtDate } from '../ui.js';

const COLOUR = { bad: 'var(--bad)', warn: 'var(--warn)', good: 'var(--good)' };
const tone = t => (COLOUR[t] ? { color: COLOUR[t] } : {});

export async function weeklyView(root, week) {
  const d = await api(`/business/weekly${week ? `?week=${encodeURIComponent(week)}` : ''}`);
  const s = d.summary, reload = () => weeklyView(root, week);

  // only #print-root is printed (app.css), so the page is put there for the print
  const print = () => {
    const pr = document.getElementById('print-root');
    pr.replaceChildren(h('div.doc', h('div.page', h('h2', `WIESPL – ${d.heading}`), h('p', `Figures as entered in the CRM on ${fmtDate(s.as_on)}.`), ...cards())));
    pr.classList.remove('hidden');
    const done = () => { pr.classList.add('hidden'); pr.replaceChildren(); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    setTimeout(() => window.print(), 50);
  };
  const pick = h('select', { 'aria-label': 'Week', style: { width: 'auto' }, onchange: () => { location.hash = `#/business/weekly/${pick.value}`; } },
    h('option', { value: 'now', selected: s.live }, 'This week so far'),
    d.weeks.map(w => h('option', { value: w.week_start, selected: !s.live && w.week_start === s.week_start }, w.label)));
  const head = h('div.page-head', h('h1', '🗓️ ' + d.heading),
    h('div.actions', pick,
      d.can_update ? h('button.btn', { title: 'Work this week out again, with what was entered since', onclick: busy(async () => { await api('/business/weekly/refresh', { method: 'POST' }); toast('Figures updated'); reload(); }) }, '🔄 Update figures') : null,
      h('button.btn', { title: 'Copy the summary as text, for example for WhatsApp', onclick: async () => { try { await navigator.clipboard.writeText(d.text); toast('Copied: paste it in WhatsApp'); } catch { toast('The browser did not allow copying', true); } } }, '📋 Copy text'),
      h('button.btn', { onclick: print }, '🖨 Print'),
      h('a.btn', { href: '#/business' }, '💹 Business results')));

  const cell = (c, i) => {
    const o = c && typeof c === 'object' ? c : { t: c };
    return h(i ? 'td.num' : 'td', { style: tone(o.tone) }, o.href ? h('a', { href: o.href }, o.t) : o.t);
  };
  const line = l => h('li', { style: { margin: '5px 0', ...tone(l.tone) } }, l.href ? h('a', { href: l.href, style: { color: 'inherit' } }, l.text) : l.text);
  const cards = () => s.sections.map(x => h('div.card', h('h2', x.title), x.note ? h('p.muted', x.note) : null,
    x.table ? h('div.table-wrap', h('table.data', h('thead', h('tr', x.table.head.map((t, i) => h(i ? 'th.num' : 'th', t)))), h('tbody', x.table.rows.map(r => h('tr', r.map(cell)))))) : null,
    x.lines?.length ? h('ul', { style: { margin: '8px 0 0', paddingLeft: '20px' } }, x.lines.map(line)) : null));

  root.replaceChildren(head,
    h('p.muted', s.live ? 'Worked out now from what is in the CRM. The kept summary of a week is made on the Monday after it.' : `Made on ${fmtDate(s.made_at.slice(0, 10))} at ${s.made_at.slice(11)} from what was in the CRM then.`),
    ...cards(), d.mail ? mailCard(d, s, reload) : '');
}

// Who gets it by email (MD and admin only)
function mailCard(d, s, reload) {
  const to = h('input', { type: 'text', inputMode: 'email', value: d.mail.to, placeholder: 'md@…', 'aria-label': 'Email addresses', style: { flex: '1 1 240px', maxWidth: '420px' } });
  return h('div.card', h('h2', '✉ Send it by email every Monday'),
    h('p.muted', 'Several addresses: put a comma between them. Leave it empty for no email. The people who see Business results also get a pop-up in the CRM.'),
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } }, to,
      h('button.btn.primary', { onclick: busy(async () => { const r = await api('/business/weekly/mail', { method: 'PUT', body: { to: to.value } }); toast(r.to ? 'Saved' : 'Weekly email is off'); reload(); }) }, 'Save'),
      !s.live && d.mail.to && d.mail.ready ? h('button.btn', { onclick: busy(async () => { const r = await api('/business/weekly/send', { method: 'POST', body: { week: s.week_start } }).finally(reload); toast(`Sent to ${r.to}`); }) }, 'Send this week now') : null),
    d.mail.ready ? null : h('p', { style: { color: 'var(--bad)' } }, 'The CRM has no mail server yet, so no email goes out. An admin enters it in Settings → Company & Quotation Settings (mail server and From address).'),
    s.emailed_at ? h('p', `✓ Sent to ${s.emailed_to} on ${fmtDate(s.emailed_at.slice(0, 10))} at ${s.emailed_at.slice(11)}`) : null,
    s.email_error ? h('p', { style: { color: 'var(--bad)' } }, `The last email did not go out: ${s.email_error}`) : null);
}
