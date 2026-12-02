// Weekly summary for the MD: last week (Monday – Sunday) on one page, made every Monday after 9 and kept, so the weeks
// can be compared. It is told by pop-up to everyone who sees Business results, and emailed when an address is set and
// the mail server works. The figures follow the rules of business.js.
// A summary is a list of sections (text lines and tables, already worded), so the screen, the email and the copied text
// all say the same thing.
import { db, getSettings, setSettings, audit } from './db.js';
import { HttpError } from './crud.js';
import { notify } from './notify.js';
import * as business from './business.js';
import { followItems } from './pofollow.js';
import { openWork } from './journey.js';
import { ageing } from './receivables.js';
import { sendDocument, documentMailReady } from './mail.js';

const today = () => new Date().toLocaleString('sv-SE').slice(0, 10);
const stamp = () => new Date().toLocaleString('sv-SE').slice(0, 16);
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() + n); return x.toLocaleString('sv-SE').slice(0, 10); };
const days = (a, b) => Math.round((Date.parse(String(b).slice(0, 10)) - Date.parse(String(a).slice(0, 10))) / 864e5);
const monday = d => addDays(d, -((new Date(`${d}T00:00:00`).getDay() + 6) % 7));
const fmt = d => String(d || '').slice(0, 10).split('-').reverse().join('-');
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const rs = v => {
  const n = Math.abs(Number(v) || 0);
  return `${v < 0 ? '−' : ''}₹ ${n >= 1e7 ? `${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `${(n / 1e5).toFixed(2)} L` : Math.round(n).toLocaleString('en-IN')}`;
};
const row = (sql, ...a) => db.prepare(sql).get(...a);

db.exec('CREATE TABLE IF NOT EXISTS md_weekly (week_start TEXT PRIMARY KEY, data TEXT NOT NULL, made_at TEXT NOT NULL, emailed_at TEXT, emailed_to TEXT, email_error TEXT, email_tries INTEGER NOT NULL DEFAULT 0)');

// ---------------------------------------------------------------- the figures of some days
const PO_LIVE = "status NOT IN ('Draft', 'Cancelled', 'Rejected', 'Archived (old)')";
function flows(from, to) {
  const v = sql => Number(row(sql, from, to)?.v) || 0;
  const po = row(`SELECT COUNT(*) n, COALESCE(SUM(subtotal), 0) v FROM purchase_orders WHERE ${PO_LIVE} AND date BETWEEN ? AND ?`, from, to);
  const quo = row("SELECT COUNT(*) n, COALESCE(SUM(basic_total), 0) v FROM quotations WHERE status NOT IN ('Draft', 'Superseded') AND date BETWEEN ? AND ?", from, to);
  const so = row("SELECT COUNT(*) n, COALESCE(SUM(order_value), 0) v FROM sales_orders WHERE status IN ('Approved', 'In Execution', 'Completed', 'Closed') AND date BETWEEN ? AND ?", from, to);
  return {
    sales: v(`SELECT SUM(COALESCE(subtotal, 0)) v FROM invoices WHERE ${business.LIVE_TAX} AND date BETWEEN ? AND ?`)
      - v(`SELECT SUM(COALESCE(taxable, 0)) v FROM credit_notes WHERE ${business.CN_OK} AND date BETWEEN ? AND ?`),
    cash_in: v("SELECT SUM(amount) v FROM payments WHERE status = 'Received' AND date BETWEEN ? AND ?"),
    cash_out: v("SELECT SUM(COALESCE(net_amount, amount)) v FROM vendor_payments WHERE status = 'Paid' AND date BETWEEN ? AND ?")
      + v("SELECT SUM(amount) v FROM expenses WHERE status = 'Paid' AND date BETWEEN ? AND ?"),
    po_n: po.n, po_value: po.v,
    grn: v("SELECT SUM(m.qty * COALESCE(m.rate, i.rate, 0)) v FROM stock_moves m JOIN items i ON i.id = m.item_id WHERE m.type IN ('INWARD', 'JOB_IN') AND m.date BETWEEN ? AND ?"),
    material: v(`SELECT SUM(${business.MOVE_COST}) v FROM stock_moves m JOIN items i ON i.id = m.item_id WHERE m.date BETWEEN ? AND ?`),
    enquiries: v('SELECT COUNT(*) v FROM enquiries WHERE date BETWEEN ? AND ?'), quotes: quo.n, quote_value: quo.v, orders: so.n, order_value: so.v,
  };
}

// ---------------------------------------------------------------- the summary of one week
export function build(from) {
  const to = addDays(from, 6), t = today(), live = to >= t;
  const now = flows(from, to), before = flows(addDays(from, -7), addDays(from, -1));
  const prev = row('SELECT data FROM md_weekly WHERE week_start < ? ORDER BY week_start DESC LIMIT 1', from);
  const last = prev ? JSON.parse(prev.data) : null;
  // a part that fails is left out and named at the end; one broken module must not stop the summary
  const missed = [];
  const part = (name, fn, empty) => { try { return fn(); } catch (e) { console.error(`weekly summary: ${name}`, e); missed.push(name); return empty; } };

  const ov = part('company position', () => business.overview({}), null), pos = ov?.position || null;
  const entered = key => !!ov?.coverage.items.find(i => i.key === key)?.n;
  const list = part('projects', () => business.projects({}).projects, []);
  const chase = part('late purchase orders', followItems, []);
  const work = part('order journey', openWork, { steps: [], approvals: [], orders: [] });
  const owed = part('receivables', () => ageing(), { customers: [], totals: { overdue: 0 } });
  const point = (text, tone = '', href = '') => ({ text, tone, href });

  // 1. Main points
  const cash = entered('payments') || entered('vendor_payments') || entered('expenses'), paid = entered('vendor_payments') || entered('expenses');
  const main = [
    entered('invoices') ? point(`Sales invoiced: ${rs(now.sales)} (the week before ${rs(before.sales)}).`, '', '#/list/invoices')
      : point('No tax invoice is entered in the CRM this year, so sales and profit cannot be shown yet.', 'bad', '#/list/invoices'),
    cash ? point(`Cash: ${rs(now.cash_in)} came in, ${rs(now.cash_out)} went out.`, now.cash_out > now.cash_in ? 'warn' : '', '#/business')
      : point('No receipt or payment is entered this year, so cash cannot be shown yet.', 'bad', '#/list/payments'),
    now.orders ? point(`${count(now.orders, 'new sales order')} worth ${rs(now.order_value)}.`, 'good', '#/list/sales_orders') : null,
    point(`Material worth ${rs(now.material)} went out of the store (the week before ${rs(before.material)}); ${rs(now.grn)} came in from vendors.`, '', '#/stock-movements'),
  ].filter(Boolean);

  // 2. Needs attention
  const act = [];
  const over = list.filter(p => p.flags.some(f => f.includes('above')));
  if (over.length) act.push(point(`${count(over.length, 'project')} cost more than the order value: ${over.slice(0, 4).map(p => p.name).join(', ')}${over.length > 4 ? ' …' : '.'}`, 'bad', '#/business'));
  if (owed.totals.overdue > 0) act.push(point(`Customers are late with ${rs(owed.totals.overdue)}: ${owed.customers.filter(c => c.overdue > 0).slice(0, 3).map(c => `${c.customer} ${rs(c.overdue)}`).join(', ')}.`, 'bad', '#/receivables'));
  const latePo = chase.filter(p => p.late), noDate = chase.filter(p => !p.promised);
  if (latePo.length) act.push(point(`${count(latePo.length, 'purchase order')} overdue from vendors, the longest by ${count(days(latePo[0].promised, t), 'day')} (${latePo[0].po_no}${latePo[0].vendor ? `, ${latePo[0].vendor}` : ''}).`, 'bad', '#/po-tracker'));
  if (noDate.length) act.push(point(`${count(noDate.length, 'open purchase order has', 'open purchase orders have')} no delivery date from the vendor.`, 'warn', '#/po-tracker'));
  for (const w of db.prepare("SELECT doc_type, stage, COUNT(*) n, MIN(requested_at) d FROM approvals WHERE status = 'Pending' AND substr(requested_at, 1, 10) < ? GROUP BY 1, 2 ORDER BY n DESC").all(addDays(t, -2))) {
    act.push(point(`${count(w.n, `${w.doc_type} approval`)} waiting more than 2 days${w.stage ? ` with ${w.stage}` : ''}, the oldest for ${count(days(w.d, t), 'day')}.`, days(w.d, t) > 7 ? 'bad' : 'warn', '#/list/approvals'));
  }
  const lateSteps = work.steps.filter(x => x.late), lateOrders = work.orders.filter(o => !o.done && o.late);
  if (lateSteps.length) act.push(point(`${count(lateSteps.length, 'order step')} late in ${count(lateOrders.length, 'order')}: ${lateOrders.slice(0, 3).map(o => o.title).join(', ')}${lateOrders.length > 3 ? ' …' : '.'}`, 'bad', '#/journey/dashboard'));
  const tasks = row("SELECT COUNT(*) n FROM work_tasks WHERE status NOT IN ('Done', 'Cancelled') AND due_date <> '' AND due_date < ?", t).n;
  if (tasks) act.push(point(`${count(tasks, 'task')} past the due date.`, 'warn', '#/taskboard'));
  const tickets = row("SELECT COUNT(*) n, MIN(date) d FROM service_tickets WHERE status NOT IN ('Closed', 'Resolved', 'Cancelled')");
  if (tickets.n) act.push(point(`${count(tickets.n, 'service complaint')} open, the oldest since ${fmt(tickets.d)}.`, 'warn', '#/list/service_tickets'));
  const ncr = row("SELECT COUNT(*) n FROM ncrs WHERE status NOT IN ('Closed', 'Cancelled')").n;
  if (ncr) act.push(point(`${count(ncr, 'quality non-conformance')} open.`, 'warn', '#/list/ncrs'));
  const missedCalls = row("SELECT COUNT(*) n FROM enquiries WHERE next_followup <> '' AND next_followup < ? AND status NOT IN ('Won', 'Lost', 'Regret', 'Closed')", t).n;
  if (missedCalls) act.push(point(`${count(missedCalls, 'enquiry', 'enquiries')} with a missed follow-up date.`, 'warn', '#/list/enquiries'));

  act.sort((a, b) => (b.tone === 'bad') - (a.tone === 'bad'));

  // 3. The week in figures
  const worth = (v, n) => (n ? `${rs(v)} (${n})` : '–');
  const week = [
    ['Sales invoiced (without GST)', ...(entered('invoices') ? [rs(now.sales), rs(before.sales)] : ['Not entered', ''])],
    ['Received from customers', ...(entered('payments') ? [rs(now.cash_in), rs(before.cash_in)] : ['Not entered', ''])],
    ['Paid to vendors and expenses', ...(paid ? [rs(now.cash_out), rs(before.cash_out)] : ['Not entered', ''])],
    ['Purchase orders (without GST)', worth(now.po_value, now.po_n), worth(before.po_value, before.po_n)],
    ['Material received (GRN)', rs(now.grn), rs(before.grn)],
    ['Material out of the store', rs(now.material), rs(before.material)],
    ['New enquiries', String(now.enquiries), String(before.enquiries)],
    ['Quotations', worth(now.quote_value, now.quotes), worth(before.quote_value, before.quotes)],
    ['New sales orders', worth(now.order_value, now.orders), worth(before.order_value, before.orders)],
  ];

  // 4. Where we stand, against the last kept summary
  const stand = pos && [
    ['Customers owe us', entered('invoices') ? rs(pos.receivable) : 'Not entered', 'receivable'],
    ['We owe vendors', entered('vendor_bills') ? rs(pos.payable) : 'Not entered', 'payable'],
    ['Stock in the store', rs(pos.stock_value), 'stock_value'],
    ['Order book (approved sales orders)', rs(pos.order_book), 'order_book'],
  ].map(([label, v, k]) => (last?.position ? [label, v, v === 'Not entered' ? '' : rs(last.position[k])] : [label, v]));

  // 5. Projects that used material, or need a look
  const used = new Map(part('project material', () => db.prepare(`SELECT m.project_id id, SUM(${business.MOVE_COST}) v FROM stock_moves m JOIN items i ON i.id = m.item_id WHERE m.date BETWEEN ? AND ? GROUP BY 1`).all(from, to), []).map(m => [m.id, m.v]));
  const serious = p => p.flags.some(f => f !== 'No order value');
  const shown = list.filter(p => Math.abs(used.get(p.id) || 0) >= 1 || serious(p)).sort((a, b) => (used.get(b.id) || 0) - (used.get(a.id) || 0));
  const projects = { title: 'Projects', note: shown.length ? 'Projects that used material in the week, or need a look.' : 'No project used material from the store in the week.',
    ...(shown.length ? { table: { head: ['Project', 'Material this week', 'Cost so far', 'Order value', 'Look at'], rows: shown.slice(0, 15).map(p => [{ t: p.name, href: `#/project-analysis/${p.id}` }, rs(used.get(p.id) || 0), rs(p.cost),
      p.order_value ? rs(p.order_value) : 'Not set', { t: p.flags.filter(f => f !== 'No order value').join(', ') || '–', tone: over.includes(p) ? 'bad' : serious(p) ? 'warn' : '' }]) } } : {}),
    lines: [shown.length > 15 ? point(`${shown.length - 15} more in Business results.`, '', '#/business') : null,
      (used.get(null) || 0) >= 1 ? point(`${rs(used.get(null))} of material went out in the week without a project, so it is in no project's cost.`, 'warn', '#/business') : null].filter(Boolean) };

  // 6. The next 7 days
  const end = addDays(t, 6), next = [];
  const duePo = row("SELECT COUNT(*) n FROM purchase_orders WHERE status IN ('Approved', 'Sent', 'Partially Received') AND delivery_date BETWEEN ? AND ?", t, end).n;
  if (duePo) next.push(point(`${count(duePo, 'purchase order')} due from vendors.`, '', '#/po-tracker'));
  const dueSteps = work.steps.filter(x => x.due && !x.late && x.due <= end);
  if (dueSteps.length) next.push(point(`${count(dueSteps.length, 'order step')} due: ${dueSteps.slice(0, 3).map(x => `${x.order}: ${x.title}`).join('; ')}${dueSteps.length > 3 ? ' …' : '.'}`, '', '#/journey/dashboard'));
  const dueInv = owed.customers.flatMap(c => c.invoices).filter(i => i.due_now > 0.5 && i.due_date >= t && i.due_date <= end);
  if (dueInv.length) next.push(point(`${rs(dueInv.reduce((a, i) => a + i.due_now, 0))} due from customers on ${count(dueInv.length, 'invoice')}.`, '', '#/receivables'));
  const dueTasks = row("SELECT COUNT(*) n FROM work_tasks WHERE status NOT IN ('Done', 'Cancelled') AND due_date BETWEEN ? AND ?", t, end).n;
  if (dueTasks) next.push(point(`${count(dueTasks, 'task')} due.`, '', '#/taskboard'));

  // 7. What is not in the CRM yet
  const gaps = (ov?.coverage.items || []).filter(i => !i.n || (i.of != null && i.n < i.of)).map(i => point(i.of != null ? `${i.label}: ${i.n} of ${i.of}` : `${i.label}: none this year`, i.n ? 'warn' : 'bad', i.href));
  if (ov?.coverage.unlinked_issues.value) gaps.push(point(`Store issues without a project this year: ${rs(ov.coverage.unlinked_issues.value)}`, 'warn', '#/business'));
  for (const m of missed) gaps.push(point(`Could not be worked out this time: ${m}`, 'bad'));

  return { week_start: from, week_end: to, as_on: t, live, position: pos, alerts: act.map(a => a.text), sections: [
    { title: 'Main points', lines: main },
    { title: 'Needs attention', lines: act.length ? act : [point('Nothing is late or waiting.', 'good')] },
    { title: 'The week in figures', table: { head: ['', live ? 'This week so far' : 'This week', 'Week before'], rows: week } },
    stand ? { title: `Where we stand on ${fmt(t)}`, table: { head: ['', 'Now', ...(last?.position ? [`On ${fmt(last.as_on)}`] : [])], rows: stand } } : null,
    projects,
    { title: 'The next 7 days', lines: next.length ? next : [point('No dates are entered for the next 7 days.')] },
    gaps.length ? { title: 'Still missing in the CRM', note: 'Until these are entered, the figures above are not complete.', lines: gaps } : null,
  ].filter(Boolean) };
}

// ---------------------------------------------------------------- kept weeks
const saved = w => row('SELECT * FROM md_weekly WHERE week_start = ?', w);
const shape = r => r && { ...JSON.parse(r.data), made_at: r.made_at, emailed_at: r.emailed_at, emailed_to: r.emailed_to, email_error: r.email_error };
const lastWeek = () => addDays(monday(today()), -7);
function keep(w) {
  db.prepare('INSERT INTO md_weekly (week_start, data, made_at) VALUES (?, ?, ?) ON CONFLICT(week_start) DO UPDATE SET data = excluded.data, made_at = excluded.made_at').run(w, JSON.stringify(build(w)), stamp());
  return shape(saved(w));
}
export const mayMail = user => ['admin', 'md'].includes(user.role);

// week: the Monday of a kept week, 'now' for this week so far; nothing = the newest kept week
export function view(week, user) {
  const weeks = db.prepare('SELECT week_start FROM md_weekly ORDER BY week_start DESC LIMIT 60').all().map(r => ({ week_start: r.week_start, label: `${fmt(r.week_start)} to ${fmt(addDays(r.week_start, 6))}` }));
  const summary = week === 'now' || (!week && !weeks.length) ? build(monday(today())) : shape(saved(week || weeks[0].week_start));
  if (!summary) throw new HttpError(404, 'There is no summary for that week');
  const st = getSettings();
  return { weeks, summary, heading: heading(summary), text: asText(summary), can_update: !summary.live && summary.week_start === lastWeek(),
    mail: mayMail(user) ? { to: st.web_md_weekly_to || '', ready: documentMailReady(st) } : null };
}

// entries made late (last week's invoices typed on Tuesday): work last week out again
export function refresh(user) {
  const w = lastWeek();
  keep(w);
  audit(user.name, 'md_weekly', null, 'update', `weekly summary ${w}`);
  return { ok: true, week_start: w };
}

// ---------------------------------------------------------------- text and email
const heading = d => `Weekly summary ${fmt(d.week_start)} to ${fmt(d.week_end)}${d.live ? ' (so far)' : ''}`;
const cell = c => (c && typeof c === 'object' ? c.t : c ?? '');
export function asText(d) {
  const out = [`*WIESPL – ${heading(d)}*`];
  for (const x of d.sections) {
    out.push('', `*${x.title}*`);
    for (const r of x.table?.rows || []) {
      out.push(x.table.head[0] ? `• ${cell(r[0])}: ${r.slice(1).map((c, i) => [x.table.head[i + 1].toLowerCase(), cell(c)]).filter(([, v]) => v && v !== '–').map(p => p.join(' ')).join(', ')}`
        : `• ${cell(r[0])}: ${cell(r[1])}${cell(r[2]) ? ` (before: ${cell(r[2])})` : ''}`);
    }
    for (const l of x.lines || []) out.push(`• ${l.text}`);
  }
  return out.join('\n');
}
const esc = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const COLOUR = { bad: '#b42318', warn: '#9a6700', good: '#18794e' };
export function asHtml(d) {
  const td = (c, i, tag = 'td') => `<${tag} style="padding:5px 8px;border-bottom:1px solid #dde3ea;text-align:${i ? 'right' : 'left'};color:${tag === 'th' ? '#4a5a6e' : COLOUR[c?.tone] || '#15202f'}">${esc(cell(c))}</${tag}>`;
  const sections = d.sections.map(x => [`<h3 style="margin:20px 0 6px;color:#1f4e9a;font-size:16px">${esc(x.title)}</h3>`,
    x.note ? `<p style="margin:0 0 6px;color:#4a5a6e">${esc(x.note)}</p>` : '',
    x.table ? `<table style="border-collapse:collapse;width:100%;font-size:13px"><tr>${x.table.head.map((c, i) => td(c, i, 'th')).join('')}</tr>${x.table.rows.map(r => `<tr>${r.map((c, i) => td(c, i)).join('')}</tr>`).join('')}</table>` : '',
    x.lines?.length ? `<ul style="margin:6px 0;padding-left:20px">${x.lines.map(l => `<li style="margin:3px 0;color:${COLOUR[l.tone] || '#15202f'}">${esc(l.text)}</li>`).join('')}</ul>` : ''].join('')).join('');
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#15202f;max-width:720px"><h2 style="margin:0 0 4px;font-size:19px">WIESPL – ${esc(heading(d))}</h2>`
    + `<p style="margin:0;color:#4a5a6e">Figures as entered in the CRM on ${fmt(d.as_on)}. Details: CRM → Business results → Weekly summary.</p>${sections}</div>`;
}

// the key starts with web_ so that only an admin gets it with the settings
export function setMail(body, user) {
  const list = String(body?.to || '').split(/[,;\s]+/).filter(Boolean);
  if (list.some(x => !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(x))) throw new HttpError(400, 'Check the email address');
  setSettings({ web_md_weekly_to: list.join(', ') });
  audit(user.name, 'settings', null, 'update', `weekly summary email: ${list.join(', ') || 'off'}`);
  return { to: list.join(', ') };
}

async function email(w) {
  const to = getSettings().web_md_weekly_to, d = shape(saved(w));
  if (!d) throw new HttpError(404, 'There is no summary for that week');
  if (!to) throw new HttpError(400, 'Enter the email address first');
  try {
    // without the hidden copy that client emails have: these are the company's results
    await sendDocument({ to, subject: `WIESPL ${heading(d)}`, html: asHtml(d), text: asText(d).replace(/\*/g, ''), hiddenCopy: false });
  } catch (e) {
    db.prepare('UPDATE md_weekly SET email_error = ?, email_tries = email_tries + 1 WHERE week_start = ?').run(String(e.message).slice(0, 300), w);
    throw new HttpError(400, `Email not sent: ${e.message}`);
  }
  db.prepare('UPDATE md_weekly SET emailed_at = ?, emailed_to = ?, email_error = NULL WHERE week_start = ?').run(stamp(), to, w);
  return { ok: true, to };
}
export async function sendNow(body, user) {
  const r = await email(String(body?.week || ''));
  audit(user.name, 'md_weekly', null, 'email', `weekly summary ${body.week} to ${r.to}`);
  return r;
}

// ---------------------------------------------------------------- every Monday after 9, or at the first check after that
let running = false;
export async function weeklyTick() {
  if (running) return;
  running = true;
  try {
    const w = lastWeek();
    if (!saved(w)) {
      const d = keep(w);
      notify({ fn: 'see_business', kind: 'business', title: `${heading(d)} is ready`, body: d.alerts.slice(0, 4).join('\n') || 'Nothing is late or waiting.', link: `#/business/weekly/${w}` }, { name: 'system' });
    }
    // a failed email is tried again at the next hourly checks, five times in all
    const r = saved(w), st = getSettings();
    if (!r.emailed_at && r.email_tries < 5 && st.web_md_weekly_to && documentMailReady(st)) await email(w);
  } finally { running = false; }
}
