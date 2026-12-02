// Figures of the service dashboard, from the complaint rows of GET /service/analysis (owner, 2 Dec 2026).
// No screen and no database here, so tools/test-service-stats.mjs can check every number.

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (m, long) => `${(long ? LONG : MON)[Number(m.slice(5)) - 1]} ${long ? m.slice(0, 4) : m.slice(2, 4)}`;
export const addMonth = (m, n) => { const x = Number(m.slice(0, 4)) * 12 + Number(m.slice(5)) - 1 + n; return `${Math.floor(x / 12)}-${String((x % 12) + 1).padStart(2, '0')}`; };
export const fyOfMonth = m => Number(m.slice(0, 4)) - (Number(m.slice(5)) < 4 ? 1 : 0); // 2026 = 2026-27
export const fyMonths = y => Array.from({ length: 12 }, (_, i) => addMonth(`${y}-04`, i));
export const fyName = y => `${y}-${String(y + 1).slice(2)}`;
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const monthOf = r => r.date.slice(0, 7);
const lastDay = m => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0)).toISOString().slice(0, 10);

// ---------------------------------------------------------------- what the complaint is about
// The part that failed. The register writes it in many ways ("AHU CP", "Touch Screen C.P", "A.C"): the first one named counts.
const PARTS = [
  ['Control panel / display', /control panel|touch ?screen|display|\bc\.?p\b|surgeon|changeover switch/i],
  ['PLC / electronics', /\bplc\b|shrm|\bgsm\b|router|rh controller|slave|wi-?fi|\besp ?32\b/i],
  ['Outdoor unit / AC', /\bodu\b|out ?door|\ba\.?\s?c\b|compressor|condens|expansion valve|cooling|frost/i],
  ['Light / UV', /light|\buv\b|u\.v|riser|choke|x-?ray/i],
  ['AHU', /\bahu\b|blower|heater|\bvfd\b|\bvmr\b|\bmotor\b|duct|filter|damper|\bmcb|exhaust|humidity|temp/i],
  ['Door', /\bdoors?\b|interlock/i], ['Scrub station', /scrub/i], ['Pendant / gases', /pendant|pendent|mgps|\bgas outlet|isolation panel/i],
  ['Panels / floor / ceiling', /panel|floor|ceiling(?! light)|plenum|powder co|silicon|\brust/i],
];
export function partOf(equipment, problem) {
  for (const t of [equipment, problem]) {
    const s = String(t || '');
    let best = null;
    for (const [name, re] of PARTS) { const i = s.search(re); if (i >= 0 && (!best || i < best.i)) best = { name, i }; }
    // "AHU CP", "AHU control panel": the panel, not the air handling unit
    if (best?.name === 'AHU' && t === equipment && /^\W*ahu\W*(c\.?p\b|control panel)/i.test(s)) return 'Control panel / display';
    if (best) return best.name;
  }
  return 'Not written / other';
}
const PROBLEMS = [
  ['Cooling / temperature', /cool|temp|\b(a\.?c\.?|ac) (is )?not|heat ?ing issue/i], ['Frost on coil', /frost|\bice\b/i], ['Humidity', /humid|\brh\b|condensation/i],
  ['Gas low / leakage', /gas (pressure )?(is )?low|low pressure|gas charg|top ?up|leak ?proof|(odu|coil|gas|condens\w*|compressor)[^.\n]{0,25}leak/i], ['Compressor', /comp(re|er)ss?or/i], ['Heater', /heater/i],
  ['Filter', /filter/i], ['Motor / belt / blower', /motor|belt|blower|bearing|\bfan\b/i], ['Electrical (MCB, VFD, wiring)', /\bmcb|\belcb|tripp?|vfd|vmr|contactor|wir(e|ing)|burn|fus|supply|connector/i],
  ['PLC / display / software', /plc|display|slave|screen|software|application|\bapp\b|communicat|wi-?fi|\bgsm\b|shrm|\bc\.p\b|sensor|senser/i], ['Light / UV', /light|\buv\b|u\.v|choke/i],
  ['Door', /\bdoors?\b/i], ['Scrub / water', /scrub|foot ?p[ae]d|water/i], ['Noise / vibration', /noise|vibrat|vaibrat/i], ['Panels / floor / rust', /rust|panel (leak|infl)|wall panel|floor|powder|silicon/i],
];
export function problemsOf(text) { const r = PROBLEMS.filter(p => p[1].test(String(text || ''))).map(p => p[0]); return r.length ? r : [/not work|working issue|working properly|(gets?|getting|going) off|overload|faulty/i.test(String(text || '')) ? 'Not working (no detail)' : 'Other']; }

// ---------------------------------------------------------------- who attended
function near(a, b) { // share of letters that agree, for "Vihal" = "Vishal"
  const m = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) m[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return 1 - m[a.length][b.length] / Math.max(a.length, b.length, 1);
}
export const OUTSIDE = 'Local / hospital technician';
// "Vihal & Rajkumar" → [Vishal, Rajkumar], by first name; the spelling of the employee list wins.
export function peopleReader(employees) {
  const first = [...new Set(employees.map(n => String(n).trim().split(/\s+/)[0]).filter(n => n.length > 2))], known = new Map(first.map(n => [n.toLowerCase(), n])), seen = new Map();
  const one = w => {
    const k = w.toLowerCase();
    if (known.has(k)) return known.get(k);
    if (seen.has(k)) return seen.get(k);
    const hit = [...first.map(n => [n, near(k, n.toLowerCase())]), ...[...seen].map(([w2, n]) => [n, near(k, w2)])].filter(x => x[1] >= 0.8).sort((a, b) => b[1] - a[1])[0];
    const name = hit ? hit[0] : w[0].toUpperCase() + w.slice(1).toLowerCase();
    seen.set(k, name);
    return name;
  };
  return text => {
    const out = new Set();
    for (const p of String(text || '').split(/[,&/\n]|\band\b/i)) {
      const t = p.trim().replace(/^(mr|dr)\.?\s+/i, '');
      if (!/[a-z]{3}/i.test(t)) continue; // a date typed in the wrong column
      out.add(/local|hosp|elec?tri|tech|vendor|there |production/i.test(t) ? OUTSIDE : one(t.match(/[a-z]{3,}/i)[0]));
    }
    return [...out];
  };
}

// ---------------------------------------------------------------- the figures
// The complaint is written open, closed on a day, or closed on a day nobody wrote (old register).
export const openOn = (r, d) => r.date <= d && (r.open || (!!r.closed && r.closed > d));
export function sums(rows, today) {
  const closed = rows.filter(r => !r.open), timed = closed.filter(r => r.closed);
  return { n: rows.length, open: rows.length - closed.length, closed: closed.length, timed: timed.length,
    avg: timed.length ? Math.round(timed.reduce((s, r) => s + days(r.date, r.closed), 0) / timed.length * 10) / 10 : null,
    in2: timed.filter(r => days(r.date, r.closed) <= 2).length, oldest: rows.filter(r => r.open).reduce((m, r) => Math.max(m, days(r.date, today)), 0) };
}
export function group(rows, keys) {
  const m = new Map();
  for (const r of rows) for (const k of keys(r)) (m.get(k) || m.set(k, []).get(k)).push(r);
  return [...m].map(([key, list]) => ({ key, rows: list })).sort((a, b) => b.rows.length - a.rows.length || String(a.key).localeCompare(String(b.key)));
}

export function monthRows(rows, y, today) {
  return fyMonths(y).map(m => {
    const list = rows.filter(r => monthOf(r) === m), s = sums(list, today), end = lastDay(m);
    return { month: m, future: m > today.slice(0, 7), ...s, solved: rows.filter(r => r.closed?.slice(0, 7) === m).length, waiting: rows.filter(r => openOn(r, end < today ? end : today)).length, before: rows.filter(r => monthOf(r) === addMonth(m, -12)).length };
  });
}

export function siteRows(rows, y, today) {
  const months = fyMonths(y), inYear = rows.filter(r => fyOfMonth(monthOf(r)) === y);
  return group(inYear, r => [r.site]).map(g => ({ site: g.key, ...sums(g.rows, today), last: g.rows.reduce((m, r) => (r.date > m ? r.date : m), ''), part: group(g.rows, r => [r.part])[0].key,
    before: rows.filter(r => r.site === g.key && fyOfMonth(monthOf(r)) === y - 1).length, cells: months.map(m => { const l = g.rows.filter(r => monthOf(r) === m); return { month: m, n: l.length, open: l.filter(r => r.open).length }; }) }));
}

export const AGES = [['Up to 7 days', 0, 7], ['8 to 30 days', 8, 30], ['31 to 90 days', 31, 90], ['More than 90 days', 91, 1e6]];
export const ageRows = (rows, today) => AGES.map(([name, a, b]) => ({ name, rows: rows.filter(r => r.open && days(r.date, today) >= a && days(r.date, today) <= b) }));

// One month in numbers, and what they say.
export function monthReport(rows, m, today, siteName) {
  const list = rows.filter(r => monthOf(r) === m), prevM = addMonth(m, -1), prev = rows.filter(r => monthOf(r) === prevM), now = m === today.slice(0, 7), end = lastDay(m) < today ? lastDay(m) : today;
  const s = sums(list, today), solved = rows.filter(r => r.closed?.slice(0, 7) === m), waiting = rows.filter(r => openOn(r, end)), old = waiting.filter(r => days(r.date, end) > 30);
  const lastYear = rows.filter(r => monthOf(r) === addMonth(m, -12)).length, say = [], name = x => monthName(x, true), pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (!list.length) say.push({ tone: '', text: `No complaint is written for ${name(m)}${now ? ' yet' : ''}. ${name(prevM)} had ${prev.length}.` });
  else {
    const d = list.length - prev.length;
    say.push({ tone: now || d <= 0 ? '' : 'warn', text: now ? `${pl(list.length, 'complaint')} so far this month. ${name(prevM)} had ${prev.length} in the whole month.` : `${pl(list.length, 'complaint')}: ${d === 0 ? 'the same as' : `${Math.abs(d)} ${d > 0 ? 'more' : 'fewer'} than`} ${name(prevM)} (${prev.length})${lastYear ? `, and ${lastYear} in ${name(addMonth(m, -12))}` : ''}.` });
    const sites = group(list, r => [r.site]), top = sites[0];
    if (!siteName && sites.length > 1 && top.rows.length > 1) say.push({ tone: '', text: `${top.key} had the most: ${top.rows.length} of ${list.length}. ${pl(sites.length, 'site')} complained in all.` });
    const part = group(list, r => [r.part]).filter(g => g.key !== 'Not written / other')[0];
    if (part?.rows.length > 1) say.push({ tone: '', text: `Most came for: ${part.key} (${part.rows.length} of ${list.length}).` });
    if (s.open) say.push({ tone: 'bad', text: s.open === list.length ? (s.open === 1 ? 'It is not closed yet.' : `None of these ${s.open} is closed yet.`) : `${s.open} of these ${list.length} ${s.open === 1 ? 'is' : 'are'} still not closed.` });
    const none = list.filter(r => r.open && !r.who.length).length;
    if (none) say.push({ tone: 'bad', text: `${none} open ${none === 1 ? 'complaint has' : 'complaints have'} nobody assigned.` });
    const noDate = list.filter(r => !r.open && !r.closed).length;
    if (noDate) say.push({ tone: 'warn', text: `${noDate} closed without a date of completion, so the closing time does not count them.` });
  }
  // the same kind of part at the same site again within 90 days (it can be another OT)
  const back = new Set();
  for (const r of list) if (r.part !== 'Not written / other' && rows.some(o => o !== r && o.site === r.site && o.part === r.part && o.date < r.date && days(o.date, r.date) <= 90)) back.add(r);
  if (back.size) say.push({ tone: 'warn', text: `${back.size} ${back.size === 1 ? 'is a repeat' : 'are repeats'}: the same kind of part at the same site in the 90 days before, perhaps in another OT${siteName ? '' : ` (${group([...back], r => [r.site]).slice(0, 3).map(g => g.key).join('; ')})`}.` });
  if (waiting.length) {
    const free = waiting.filter(r => !r.who.length).length, by = group(waiting, r => [r.site]).slice(0, 3);
    say.push({ tone: 'bad', text: `${pl(waiting.length, 'complaint')} ${now ? (waiting.length === 1 ? 'is open today' : 'are open today') : `${waiting.length === 1 ? 'was' : 'were'} open at the end of ${name(m)}`}, counting earlier months: ${old.length} older than 30 days${free ? `, ${free} with nobody assigned` : ''}.` });
    if (!siteName && by[0].rows.length > 1) say.push({ tone: '', text: `Sites with the most open: ${by.map(g => `${g.key} (${g.rows.length})`).join('; ')}.` });
  }
  return { month: m, rows: list, ...s, prev: prev.length, lastYear, solved, waiting, old, back: [...back], say };
}
