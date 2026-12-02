// The figures of the service dashboard, on made-up complaints.
//   node tools/test-service-stats.mjs
import { partOf, problemsOf, peopleReader, OUTSIDE, monthRows, monthReport, siteRows, ageRows, fyOfMonth, fyMonths, addMonth } from '../public/js/servicestats.js';
let bad = 0;
const ok = (n, c, x) => { if (!c) bad++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${c ? '' : ` → ${JSON.stringify(x)?.slice(0, 400)}`}`); };
const T = '2026-12-02';

ok('year and months', fyOfMonth('2027-03') === 2026 && fyOfMonth('2026-04') === 2026 && fyMonths(2026)[11] === '2027-03' && addMonth('2026-01', -1) === '2025-12');
for (const [e, p, want] of [['AHU CP', '', 'Control panel / display'], ['Touch Screen C.P', '', 'Control panel / display'], ['AHU control Panel', '', 'Control panel / display'], ['ODU', 'x', 'Outdoor unit / AC'], ['A.C', '', 'Outdoor unit / AC'], ['AHU, ODU', '', 'AHU'],
  ['', 'Cooling issue in OT', 'Outdoor unit / AC'], ['Wall Panel', '', 'Panels / floor / ceiling'], ['Ceiling light', '', 'Light / UV'], ['PLC', '', 'PLC / electronics'], ['Shrm Unit', '', 'PLC / electronics'], ['', 'Something', 'Not written / other']]) ok(`part: ${e || p}`, partOf(e, p) === want, partOf(e, p));
ok('several problems', JSON.stringify(problemsOf('Heater faulty 2nos, Pre filter blocked')) === '["Heater","Filter"]', problemsOf('Heater faulty 2nos, Pre filter blocked'));
const who = peopleReader(['Rithesh Kotain', 'Vishal Bhagwat', 'Vishal Bandekar', 'Vikas Kumar', 'Vilas Rathod', 'Atish Nil', 'Sumit V']);
for (const [t, want] of [['Ritesh', ['Rithesh']], ['Vihal & Rajkumar', ['Vishal', 'Rajkumar']], ['Vilas', ['Vilas']], ['Atish,, Atish', ['Atish']], ['Hospital Electrician', [OUTSIDE]], ['15.03.2026', []], ['Visal, 12.06.2026', ['Vishal']], ['Riesh, Atish', ['Rithesh', 'Atish']], ['', []]]) ok(`engineer: ${t || '(blank)'}`, JSON.stringify(who(t)) === JSON.stringify(want), who(t));

let id = 0;
const R = (date, site, part, closed, w = ['Atish']) => ({ id: ++id, date, site, part, who: w, problems: ['Other'], open: closed === null, closed: closed || null, status: closed === null ? 'Open' : 'Closed' });
const rows = [R('2025-11-10', 'A', 'AHU', '2025-11-12'), R('2026-09-20', 'A', 'PLC', '2026-10-05'), R('2026-10-01', 'A', 'AHU', '2026-10-03'), R('2026-10-31', 'B', 'AHU', null, []), R('2026-11-02', 'A', 'AHU', '2026-11-12'), R('2026-11-30', 'A', 'Door', null), R('2026-11-15', 'B', 'PLC', '')]; // the last: closed, no date
const m = monthRows(rows, 2026, T), by = x => m.find(r => r.month === x);
ok('months: new = closed + open', m.reduce((s, r) => s + r.n, 0) === 6 && m.every(r => r.n === r.closed + r.open));
ok('November', by('2026-11').n === 3 && by('2026-11').open === 1 && by('2026-11').avg === 10 && by('2026-11').before === 1 && by('2026-11').solved === 1, by('2026-11'));
ok('closed in the month counts older ones', by('2026-10').solved === 2 && by('2026-10').n === 2, by('2026-10'));
ok('open at month end', by('2026-09').waiting === 1 && by('2026-10').waiting === 1 && by('2026-11').waiting === 2 && by('2026-12').waiting === 2, m.map(r => r.waiting));
ok('the last day of a 31-day and a 30-day month', by('2026-10').open === 1 && by('2026-11').waiting === 2);
ok('future months', by('2027-01').future && !by('2026-12').future);
const s = siteRows(rows, 2026, T), A = s.find(x => x.site === 'A');
ok('sites', s.length === 2 && A.n === 4 && A.open === 1 && A.before === 1 && A.part === 'AHU' && A.cells.find(c => c.month === '2026-11').n === 2, A);
const n = monthReport(rows, '2026-11', T);
ok('November repeats: same part, same site', n.back.length === 1 && n.back[0].date === '2026-11-02', n.back);
ok('older than 30 days at month end', monthReport(rows, '2026-12', T).old.length === 1 && n.old.length === 0, [monthReport(rows, '2026-12', T).old, n.old]);
ok('what it says', n.say.some(x => /3 complaints: 1 more than October 2026 \(2\), and 1 in November 2025/.test(x.text)) && n.say.some(x => /1 closed without a date/.test(x.text)), n.say);
ok('an empty current month', /No complaint is written for December 2026 yet\. November 2026 had 3/.test(monthReport(rows, '2026-12', T).say[0].text), monthReport(rows, '2026-12', T).say);
ok('what is waiting', monthReport(rows, '2026-12', T).say.some(x => /^2 complaints are open today, counting earlier months: 1 older than 30 days, 1 with nobody assigned/.test(x.text)), monthReport(rows, '2026-12', T).say);
ok('ages add up', ageRows(rows, T).reduce((x, a) => x + a.rows.length, 0) === 2 && ageRows(rows, T)[0].rows.length === 1 && ageRows(rows, T)[2].rows.length === 1);
console.log(bad ? `${bad} FAILED` : 'ALL PASSED');
process.exit(bad ? 1 : 0);
