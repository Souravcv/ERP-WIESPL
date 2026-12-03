// Performance: a person's own working days, output and quality, their department, and who is doing well. The in-charge
// sees the whole department and enters the Daily Team Work; the GM, HR, production and planning see every department.
import { h, api, state, toast, fail, fmtDate, today, busy, setHashParam, modal } from '../ui.js';
import { hasFunction } from '../schema.js';
import { workFormat } from '../workformats.js';

const qs = () => Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));
const kpi = (label, value, sub) => h('div.kpi', h('div.label', label), h('div.value', value ?? '—'), sub ? h('div.sub', sub) : null);
const p = v => (v == null ? '—' : `${v}%`);
const scoreCell = v => h('td.num', v == null ? h('span.muted', '—') : h('b', { style: { color: v >= 80 ? 'var(--good)' : v >= 60 ? 'var(--warn)' : 'var(--bad)' } }, v));
const medal = i => ['🥇', '🥈', '🥉'][i] || String(i + 1);
const WORKS = ['Cutting', 'Bending', 'Welding', 'Fabrication', 'Foaming', 'Assembly', 'Wiring', 'Panel making', 'Panel testing', 'Installation', 'Powder coating', 'Packing', 'Helper work'];

const otFrom = o => (o?.from === 'shift' ? 'the end of each person\'s shift' : o?.from || '');

// HR: from what time overtime starts, the least that counts, weekly off / holiday work, and to whom it applies.
async function otRulesDialog() {
  const d = await api('/performance/ot-rules');
  const R = d.rules, on = new Set([...R.employees, ...d.people.filter(p => (R.departments || []).includes(p.department)).map(p => p.id)]);
  const mode = h('select', h('option', { value: 'shift' }, 'At the end of each person\'s shift'), h('option', { value: 'time' }, 'At a fixed time'));
  const time = h('input', { type: 'time', value: R.from === 'shift' ? '18:30' : R.from, style: { width: 'auto' } });
  mode.value = R.from === 'shift' ? 'shift' : 'time';
  const timeLbl = h('label', 'Time', time);
  const sync = () => { timeLbl.style.visibility = mode.value === 'time' ? '' : 'hidden'; };
  mode.onchange = sync; sync();
  const min = h('input', { type: 'number', min: 0, max: 600, value: R.min_minutes, style: { width: '90px' } });
  const off = h('input', { type: 'checkbox', checked: R.off_days, style: { width: 'auto' } });
  const count = h('b');
  const recount = () => { count.textContent = `${on.size} of ${d.people.length} people get overtime`; };
  const depts = [...new Set(d.people.map(x => x.department))];
  const list = h('div', { style: { maxHeight: '45vh', overflow: 'auto', border: '1px solid var(--line)', borderRadius: '8px', padding: '6px 10px' } }, depts.map(dep => {
    const ppl = d.people.filter(x => x.department === dep);
    const boxes = ppl.map(x => h('input', { type: 'checkbox', checked: on.has(x.id), style: { width: 'auto' }, onchange: e => { e.target.checked ? on.add(x.id) : on.delete(x.id); all.checked = ppl.every(y => on.has(y.id)); recount(); } }));
    const all = h('input', { type: 'checkbox', checked: ppl.every(x => on.has(x.id)), style: { width: 'auto' }, onchange: e => { ppl.forEach((x, i) => { boxes[i].checked = e.target.checked; e.target.checked ? on.add(x.id) : on.delete(x.id); }); recount(); } });
    return h('div', { style: { margin: '6px 0' } }, h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', fontWeight: 600 } }, all, `${dep} (${ppl.length})`),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '2px 12px', paddingLeft: '22px' } },
        ppl.map((x, i) => h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', fontSize: '13px' } }, boxes[i], h('span', x.name, h('span.muted', { style: { fontSize: '11px' } }, ` · shift to ${x.shift_end}`))))));
  }));
  recount();
  return modal('⏱ Overtime rules', h('div.grid', { style: { gap: '10px' } },
    h('div.form-grid', h('label', 'Overtime starts', mode), timeLbl,
      h('label', 'Least that counts (minutes a day)', min), h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, off, 'All work on a weekly off / holiday is overtime')),
    h('p.muted', { style: { margin: 0 } }, 'Tick who gets overtime (a whole department with its name). Others show — in Performance. Overtime is counted from the clock-out time.'),
    count, list),
  [{ label: 'Cancel', value: false }, { label: 'Save the rules', cls: 'primary', action: async () => {
    await api('/performance/ot-rules', { method: 'PUT', body: { from: mode.value === 'shift' ? 'shift' : time.value, min_minutes: Number(min.value), off_days: off.checked, employees: [...on], departments: depts.filter(dep => d.people.filter(x => x.department === dep).every(x => on.has(x.id))) } });
    toast('Overtime rules saved');
    return true;
  } }], { wide: true });
}

export async function performanceView(root) {
  const params = qs();
  const canLog = hasFunction(state.user.role, 'work_log');
  let tab = params.tab === 'team' && canLog ? 'team' : 'report';
  const body = h('div');
  const tabs = h('div.tabs.wrap');
  const drawTabs = () => tabs.replaceChildren(
    h('button', { class: tab === 'report' ? 'active' : '', onclick: () => { tab = 'report'; setHashParam('tab', ''); drawTabs(); draw().catch(fail); } }, '📈 Performance'),
    canLog ? h('button', { class: tab === 'team' ? 'active' : '', onclick: () => { tab = 'team'; setHashParam('tab', 'team'); drawTabs(); draw().catch(fail); } }, '📝 Daily Team Work') : null);
  const from = h('input', { type: 'date', value: params.from || `${today().slice(0, 8)}01`, style: { width: 'auto' } }), to = h('input', { type: 'date', value: params.to || today(), style: { width: 'auto' } });
  const deptSel = h('select', { style: { width: 'auto' }, 'aria-label': 'Department' });
  let dept = params.department || '';

  async function report() {
    let d;
    try { d = await api(`/performance?${new URLSearchParams({ from: from.value, to: to.value, ...(dept ? { department: dept } : {}) })}`); }
    catch (e) { body.replaceChildren(h('div.card', h('p', e.message))); return; }
    const filter = h('div.toolbar', h('span.muted', 'From'), from, h('span.muted', 'to'), to, d.scope === 'all' ? deptSel : null,
      d.ot?.can_set ? h('button.btn', { onclick: () => otRulesDialog().then(ok => ok && report()).catch(fail), title: 'From what time overtime starts and to whom it applies' }, '⏱ Overtime rules') : null);
    from.onchange = to.onchange = () => report().catch(fail);
    if (d.scope === 'all') {
      deptSel.replaceChildren(h('option', { value: '' }, 'All departments'), d.departments.map(x => h('option', { value: x.name }, x.name)));
      deptSel.value = dept;
      deptSel.onchange = () => { dept = deptSel.value; report().catch(fail); };
    }
    const m = d.me;
    const mine = m ? h('div.card', h('h2', `👤 ${m.name}${m.designation ? ` · ${m.designation}` : ''}`),
      h('div.kpis', { style: { marginBottom: 0 } },
        kpi('My score', m.score, d.rank ? `No. ${d.rank} of ${d.of} in ${d.department}` : d.department),
        kpi('Days worked', `${m.present_days} / ${m.working_days}`, `attendance ${p(m.attendance)}`),
        kpi('Work recorded', `${m.work_days} day${m.work_days === 1 ? '' : 's'}`, `${m.work_hours} hours`),
        kpi('Done', m.done, m.target ? `target ${m.target} · ${p(m.achievement)}` : 'no target given'),
        kpi('Quality', p(m.quality), `${m.rejected} rejected / rework`),
        kpi('Late marks', m.late_marks),
        m.ot_hours != null ? kpi('Overtime', `${m.ot_hours} h`, `${m.ot_days} day${m.ot_days === 1 ? '' : 's'} · ${otFrom(d.ot)}`) : null)) : null;
    const deptTable = d.departments.length ? h('div.card', h('h2', d.scope === 'all' ? '🏢 Departments' : `🏢 ${d.department}`), h('div.table-wrap', h('table.data',
      h('thead', h('tr', ['Department', 'People', 'Attendance', 'Overtime', 'Done', 'Output vs target', 'Quality', 'Score', 'Doing best'].map((x, i) => h('th' + (i && i < 8 ? '.num' : ''), x)))),
      h('tbody', d.departments.map(x => h('tr', h('td', h('b', x.name)), h('td.num', x.people), h('td.num', p(x.attendance)), h('td.num', x.ot_hours != null ? `${x.ot_hours} h` : '—'), h('td.num', x.done), h('td.num', p(x.achievement)), h('td.num', p(x.quality)), scoreCell(x.score),
        h('td', x.top ? `🏆 ${x.top.name} (${x.top.score})` : h('span.muted', '—')))))))) : null;
    const leaders = d.top ? h('div.card', h('h2', `🏆 Doing well in ${d.department}`), d.top.length ? h('table.data', h('tbody', d.top.map((x, i) => h('tr', h('td', { style: { width: '40px', fontSize: '18px' } }, medal(i)),
      h('td', h('b', x.name), x.designation ? h('div.muted', { style: { fontSize: '12px' } }, x.designation) : null), scoreCell(x.score))))) : h('p.muted', 'No scores yet for this period.')) : null;
    const people = d.people ? h('div.card.flush', h('div', { style: { padding: '14px 16px 0' } }, h('h2', `🏆 ${dept || (d.scope === 'all' ? 'Everyone' : d.department)}: who is doing well`)), h('div.table-wrap', h('table.data',
      h('thead', h('tr', ['', 'Name', 'Department', 'Days worked', 'Attendance', 'Late', 'Overtime', 'Work days', 'Hours', 'Done', 'Target', 'Output', 'Rejected', 'Quality', 'Score'].map((x, i) => h('th' + (i > 2 ? '.num' : ''), x)))),
      h('tbody', d.people.length ? d.people.map((r, i) => h('tr', h('td', r.score != null ? medal(i) : ''), h('td', h('b', r.name), r.designation ? h('div.muted', { style: { fontSize: '12px' } }, r.designation) : null), h('td', r.department),
        h('td.num', `${r.present_days} / ${r.working_days}`), h('td.num', p(r.attendance)), h('td.num', r.late_marks), h('td.num', r.ot_hours == null ? h('span.muted', { title: 'Overtime does not apply' }, '—') : h('span', { title: `${r.ot_days} day(s)` }, `${r.ot_hours} h`)), h('td.num', r.work_days), h('td.num', r.work_hours), h('td.num', r.done), h('td.num', r.target || '—'), h('td.num', p(r.achievement)), h('td.num', r.rejected), h('td.num', p(r.quality)), scoreCell(r.score)))
        : h('tr', h('td', { colspan: 15 }, h('span.muted', 'Nobody in this department yet.'))))))) : null;
    const work = d.my_work?.length ? h('div.card', h('h2', '🧰 My work'), h('div.table-wrap', h('table.data', h('thead', h('tr', ['Date', 'Work', 'For', 'Target', 'Done', 'Rejected', 'Hours', 'Remark'].map((x, i) => h('th' + (i > 2 && i < 7 ? '.num' : ''), x)))),
      h('tbody', d.my_work.map(w => h('tr', h('td.nowrap', fmtDate(w.date)), h('td', w.work), h('td.nowrap', w.order_no || ''), h('td.num', w.target ?? ''), h('td.num', `${w.done ?? ''} ${w.uom || ''}`), h('td.num', w.rejected ?? ''), h('td.num', w.hours ?? ''), h('td', w.remark || ''))))))) : null;
    body.replaceChildren(filter, mine, leaders, deptTable, people, work,
      h('p.muted', { style: { fontSize: '12px' } }, d.ot?.people ? `Overtime: from ${otFrom(d.ot)}, at least ${d.ot.min_minutes} min a day${d.ot.off_days ? ', all work on a weekly off / holiday' : ''}; for ${d.ot.people} people (— = does not apply). ` : 'Overtime: not set yet (HR: ⏱ Overtime rules). ', `Score = output against target ${d.parts.output} % + attendance ${d.parts.attendance} % + quality ${d.parts.quality} %, over the parts that have data. Compare people doing similar work: quantities of different jobs are not the same.`));
  }

  async function teamScreen(date, department) {
    let t;
    try { t = await api(`/performance/team?${new URLSearchParams({ ...(date ? { date } : {}), ...(department ? { department } : {}) })}`); }
    catch (e) { body.replaceChildren(h('div.card', h('p', e.message))); return; }
    const dateI = h('input', { type: 'date', value: t.date, max: today(), style: { width: 'auto' }, onchange: e => teamScreen(e.target.value, t.department).catch(fail) });
    const dSel = h('select', { style: { width: 'auto' }, 'aria-label': 'Department', onchange: e => teamScreen(t.date, e.target.value).catch(fail) }, t.departments.map(x => h('option', { value: x }, x)));
    dSel.value = t.department;
    // what is entered for the day, and a blank row for everyone else in the team
    // each department has its own columns: what the row is for (order / project / nothing), the numbers, the usual works
    const F = t.format || workFormat(t.department);
    const rows = [...t.logs.map(l => ({ ...l })), ...t.employees.filter(e => !t.logs.some(l => l.employee_id === e.id)).map(e => ({ employee_id: e.id, work: '', uom: F.uom }))];
    const tbody = h('tbody');
    const draw2 = () => tbody.replaceChildren(...rows.map((r, i) => {
      const put = k => e => { r[k] = e.target.value; };
      const who = h('select', { onchange: put('employee_id'), style: { minWidth: '150px' } }, t.employees.map(e => h('option', { value: e.id }, e.name + (e.designation ? ` · ${e.designation}` : ''))));
      who.value = r.employee_id ?? '';
      const linkKey = F.link === 'order' ? 'order_id' : 'project_id';
      const order = F.link ? h('select', { onchange: put(linkKey), style: { minWidth: '150px' } }, h('option', { value: '' }, '—'), (F.link === 'order' ? t.orders : t.projects || []).map(o => h('option', { value: o.id }, o.label))) : null;
      if (order) order.value = r[linkKey] ?? '';
      const n = (k, w = '76px') => h('input', { type: 'number', min: 0, step: 'any', value: r[k] ?? '', oninput: put(k), style: { width: w } });
      return h('tr', h('td', who), h('td', h('input', { value: r.work || '', list: 'team-works', placeholder: 'Work done', oninput: put('work'), style: { minWidth: '150px' } })), order ? h('td', order) : null,
        F.target ? h('td', n('target')) : null, h('td', n('done')), F.rejected ? h('td', n('rejected')) : null, h('td', h('input', { value: r.uom || '', oninput: put('uom'), style: { width: '70px' } })), h('td', n('hours', '64px')),
        h('td', h('input', { value: r.remark || '', oninput: put('remark'), style: { minWidth: '120px' } })),
        h('td.nowrap', h('button.icon-btn', { type: 'button', title: 'Add another work for this person', onclick: () => { rows.splice(i + 1, 0, { employee_id: r.employee_id, work: '', uom: r.uom || F.uom }); draw2(); } }, '＋'),
          h('button.icon-btn.del', { type: 'button', title: 'Remove', onclick: () => { rows.splice(i, 1); draw2(); } }, '✕')));
    }));
    draw2();
    const save = h('button.btn.primary', { onclick: busy(async () => {
      const r = await api('/performance/team', { method: 'POST', body: { date: t.date, department: t.department, rows } });
      toast(`Saved: ${r.saved} row(s) for ${fmtDate(r.date)}`);
      await teamScreen(t.date, t.department);
    }) }, '💾 Save the day');
    body.replaceChildren(
      h('div.toolbar', h('span.muted', 'Date'), dateI, t.departments.length > 1 ? dSel : h('b', t.department), h('span', { style: { flex: 1 } }), t.employees.length ? save : null),
      t.employees.length ? h('div.card.flush.table-wrap', h('table.data.lines', h('thead', h('tr', ['Person', 'Work', F.link ? F.linkLabel : null, F.target, F.done, F.rejected, 'UOM', 'Hours', 'Remark', ''].filter(x => x !== null).map(x => h('th', x)))), tbody))
        : h('div.card', h('p', `No active employee is in ${t.department || 'this department'} yet. HR sets the department on the employee record.`)),
      t.own?.length ? h('div.card', h('h2', 'Entered by the people themselves'), h('div.table-wrap', h('table.data', h('thead', h('tr', ['Person', 'Work', 'For', 'Done', 'Hours'].map(x => h('th', x)))),
        h('tbody', t.own.map(w => h('tr', h('td', w.name), h('td', w.work), h('td', w.what || ''), h('td', w.done != null ? `${w.done} ${w.uom || ''}` : ''), h('td', w.hours ?? ''))))))) : null,
      h('datalist', { id: 'team-works' }, (F.works.length ? F.works : WORKS).map(w => h('option', { value: w }))),
      h('p.muted', { style: { fontSize: '12px' } }, `Format for ${t.department}: ${F.title}${F.link ? ` · each row for a ${F.linkLabel.toLowerCase()}` : ''}.`),
      h('p.muted', { style: { fontSize: '12px' } }, 'One row per person and work. Rows left without work or quantities are not saved. Saving again replaces this day for this department. The target is what was expected that day; without a target the score uses attendance and quality only.'));
  }

  async function draw() { await (tab === 'team' ? teamScreen() : report()); }
  drawTabs();
  root.replaceChildren(h('div.page-head', h('h1', '📈 Performance'), h('div.actions', h('a.btn.primary', { href: '#/my-work' }, '🗓️ My work'))), tabs, body);
  await draw();
}
