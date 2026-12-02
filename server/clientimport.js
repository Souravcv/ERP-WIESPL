// Excel import of the WIESPL client list and the complaint register (owner, 2 Dec 2026). Both run through the preview and
// commit of importer.js: this file reads the sheets into operations and saves one operation.
import { db } from './db.js';
import { insertRow, updateRow } from './crud.js';
import { STATES } from '../public/js/schema.js';

const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const cell = v => {
  if (v == null || v instanceof Date || typeof v !== 'object') return v ?? null;
  if (v.error) return null;
  if ('result' in v) return cell(v.result);
  return v.richText ? v.richText.map(t => t.text).join('') : v.text != null ? cell(v.text) : null;
};
const text = v => { const c = cell(v); return c == null ? '' : c instanceof Date ? '' : String(c).replace(/\s+/g, ' ').trim(); };
const lines = v => { const c = cell(v); return c == null || c instanceof Date ? '' : String(c).replace(/\r/g, '').split('\n').map(x => x.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n'); };
const iso = d => d.toISOString().slice(0, 10);
const addDays = (d, n) => iso(new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5));
const real = (y, m, d) => { const x = new Date(Date.UTC(y, m - 1, d)); return x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? iso(x) : null; };
const today = () => new Date().toLocaleString('sv-SE').slice(0, 10);

// ---------------------------------------------------------------- comparing names written by hand
function like(a, b) {
  if (a === b) return 1;
  if (!a || !b) return 0;
  let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const c = [i];
    for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    p = c;
  }
  return 1 - p[b.length] / Math.max(a.length, b.length);
}
const GENERIC = /\b(hospitals?|eye|dr|multi|super|speciality|specialty|multispeciality|superspeciality|centre|center|pvt|ltd|and|the|clinic|netralaya?|nursing|home|rese?a?search|reasearch|institute|medical|college|nab)\b/g;
// "H.V. Desai Eye Hospital" → "hvdesai"
const core = s => { const t = String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' '); return norm(t.replace(GENERIC, ' ')) || norm(t); };
const CITY = { banglore: 'bengaluru', benglore: 'bengaluru', bangalore: 'bengaluru', manglore: 'mangalore', lukhnow: 'lucknow', newjalpaiguri: 'jalpaiguri' };
const REGION = { pune: 'hadapsar swargate nigdi aundh baner chinchwad narayangaon alephata kharadi wakad shikrapur talegaon pimpri kothrud koregaonpark', mumbai: 'chembur thane dombivali vasai nalasopara sanpada mahim kalamboli panvel navimumbai' };
const city = s => { const n = norm(s); return CITY[n] || n; };
const sameCity = (a, b) => { a = city(a); b = city(b); return !!a && !!b && (a === b || like(a, b) >= 0.7); };
const region = s => { const c = city(s); return Object.keys(REGION).find(r => r === c || REGION[r].split(' ').some(x => like(x, c) >= 0.75)) || null; };
// How it sounds: "Sanjivi" = "Sanjeevi", "Agrawal" = "Agarwal"
const sound = s => s.replace(/ph/g, 'f').replace(/[aeiou]/g, '').replace(/(.)\1+/g, '$1');
const soundsLike = (a, b) => { a = sound(a); b = sound(b); return (a === b && a.length >= 3) || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a))); };
const sameName = (a, b) => a === b || like(a, b) >= 0.85 || (Math.min(a.length, b.length) >= 5 && (a.startsWith(b) || b.startsWith(a))) || (Math.min(a.length, b.length) >= 6 && (a.includes(b) || b.includes(a)))
  || (Math.min(a.length, b.length) >= 6 && like(a.slice(0, Math.min(a.length, b.length)), b.slice(0, Math.min(a.length, b.length))) >= 0.85);
// "Disha Eye Hospital, Durgapur" with place Durgapur → "Disha Eye Hospital"
const baseName = (name, place) => { const n = String(name || '').trim(), m = n.match(/^(.*),\s*([^,]+)$/); return m && place && norm(m[2]) === norm(place) ? m[1] : n; };

const without = (name, place) => (place ? String(name).replace(new RegExp(`\\b${String(place).replace(/[^\w ]/g, '.')}\\b`, 'i'), ' ') : name);
// The client a complaint belongs to. Only a clear match: the name and the city agree; without a city, the name must be unique.
export function clientMatcher(customers = db.prepare('SELECT id, name, place, contact_person FROM customers').all()) {
  const all = customers.map(c => ({ ...c, base: norm(baseName(c.name, c.place)), core: core(baseName(c.name, c.place)), short: core(without(baseName(c.name, c.place), c.place)), person: core(c.contact_person) }));
  const seen = new Map();
  return (hospital, place) => {
    const key = `${norm(hospital)}|${city(place)}`;
    if (seen.has(key)) return seen.get(key);
    const full = norm(hospital), whole = core(hospital), k = core(without(hospital, place)), doctor = /\bdr\b/i.test(hospital) && k.length >= 4;
    const where = [c => sameCity(c.place, place), c => region(place) && region(c.place) === region(place)];
    const who = [c => c.base === full, c => like(whole, c.core) >= 0.85, c => sameName(k, c.core) || (c.short.length >= 4 && sameName(k, c.short)), c => soundsLike(k, c.core), c => doctor && c.person.includes(k)];
    let hit = null;
    if (norm(place)) {
      for (const w of where) for (const n of who) { if (hit) break; const r = all.filter(c => w(c) && n(c)); if (r.length) hit = r.sort((a, b) => like(b.base, full) - like(a.base, full))[0]; }
    } else {
      // no city written: perhaps it is in the name ("H V Desai Solapur"), else the only client of that name
      const r = all.filter(c => sameName(k, c.core)), named = r.filter(c => city(c.place).length > 3 && full.includes(city(c.place)));
      hit = named.length === 1 ? named[0] : r.length === 1 ? r[0] : null;
    }
    seen.set(key, hit);
    return hit;
  };
}

// The same site for complaints without a customer: "Apulki Hospital, Pune" = "Apulaki Hospital, Baner".
export const siteKey = (hospital, place) => { const c = core(without(hospital, place)); return `${sound(c).length >= 3 ? sound(c) : c}|${region(place) || city(place)}`; };

// The row with the most of the wanted headings, as { heading key: column }.
function columns(ws, want, need) {
  for (let r = 1; r <= Math.min(12, ws.rowCount); r++) {
    const cols = {};
    ws.getRow(r).eachCell((c, i) => { const n = norm(text(c.value)); if (n) for (const [k, re] of Object.entries(want)) if (!cols[k] && re.test(n)) { cols[k] = i; break; } });
    if (need.every(k => cols[k])) return { row: r, cols };
  }
  return null;
}
const note = (plan, sheet, row, t) => (plan.notes ||= []).push(`${sheet} row ${row}: ${t}`);

// ---------------------------------------------------------------- client list
const CLIENT = { name: /^(hospital|customer|client)name$|^hospital$/, person: /^drname$|^contactperson|^doctor/, phone: /^phone|^mobile|^contactno/, email: /^email/, address: /^address$/, place: /^city$|^place/, district: /^district$/, state: /^state$/, pincode: /^pin/,
  gstin: /^gst/, system: /^systemdetail/, qty: /^systemqty/, status: /^systemstatus/, notes: /^notes?$|^remarks?$/ };
export const CLIENT_STATUS = ['AMC', 'CAMC', 'Warranty', 'Paid', 'Prospective', 'In process', 'NA'];
const STATE_OF = { hyderabad: 'Telangana', secunderabad: 'Telangana', karimnagar: 'Telangana', hubali: 'Karnataka', hubli: 'Karnataka', bagalkot: 'Karnataka', jodhpur: 'Rajasthan', jodhapur: 'Rajasthan', barshi: 'Maharashtra', jalna: 'Maharashtra' };
export const isClientList = wb => wb.worksheets.some(ws => columns(ws, CLIENT, ['name', 'place', 'state']));

export function parseClients(wb, plan, addOp) {
  const found = new Map();
  for (const ws of wb.worksheets) {
    const hd = columns(ws, CLIENT, ['name', 'place', 'state']);
    if (!hd) continue;
    // the client list has the phone numbers in a column without a heading, next to the doctor
    if (!hd.cols.phone && hd.cols.person && !text(ws.getRow(hd.row).getCell(hd.cols.person + 1).value)) hd.cols.phone = hd.cols.person + 1;
    for (let r = hd.row + 1; r <= ws.rowCount; r++) {
      const g = k => (hd.cols[k] ? ws.getRow(r).getCell(hd.cols[k]).value : null), name = text(g('name'));
      if (!name || /^total/i.test(name) || /^example hospital$/i.test(name)) continue;
      const place = text(g('place')), was = text(g('state'));
      const state = STATE_OF[norm(place)] || STATES.find(s => norm(s) === norm(was)) || (was && STATES.map(s => [s, like(norm(s), norm(was))]).filter(x => x[1] >= 0.8).sort((a, b) => b[1] - a[1])[0]?.[0]) || (was ? 'Other' : null);
      if (was && state !== was) note(plan, ws.name, r, `${name}, ${place}: state "${was}" → ${state}`);
      const st = norm(text(g('status'))), status = CLIENT_STATUS.find(s => norm(s) === st) || null, system = text(g('system')), qty = Number(text(g('qty'))) || null;
      const row = { n: r, sheet: ws.name, name, place, state, status, qty, systems: system || qty ? `${system || 'System'}${qty ? ` × ${qty}` : ''}${status && status !== 'NA' ? ` (${status})` : ''}` : null,
        contact_person: text(g('person')) || null, phone: lines(g('phone')).split('\n').join(' / ') || null, email: (text(g('email')).match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/) || [])[0] || null,
        address: lines(g('address')) || null, district: text(g('district')) || null, pincode: text(g('pincode')) || null, gstin: text(g('gstin')).toUpperCase() || null, notes: lines(g('notes')) || null };
      const key = `${norm(name)}|${city(place)}`, first = found.get(key);
      if (!first) { found.set(key, row); continue; }
      // the same hospital again: one client, its systems together
      note(plan, ws.name, r, `${name}, ${place}: same client as row ${first.n}, its systems are added to it`);
      first.systems = [first.systems, row.systems].filter(Boolean).join('; ') || null;
      if (first.qty || row.qty) first.qty = (first.qty || 0) + (row.qty || 0);
      if (row.status && row.status !== 'NA') first.status = row.status;
      for (const k of ['contact_person', 'phone', 'email', 'address', 'district', 'pincode', 'gstin', 'notes']) first[k] ||= row[k];
    }
  }
  const cities = new Map();
  for (const c of found.values()) { const k = core(c.name); (cities.get(k) || cities.set(k, new Set()).get(k)).add(city(c.place)); }
  const have = db.prepare('SELECT id, name, place FROM customers').all(), byName = new Map(have.map(c => [norm(c.name), c.id])), byPlace = new Map(have.map(c => [`${norm(baseName(c.name, c.place))}|${city(c.place)}`, c.id]));
  for (const c of found.values()) {
    const name = cities.get(core(c.name)).size > 1 && c.place ? `${c.name}, ${c.place}` : c.name;
    addOp(plan, { sheet: c.sheet, n: c.n, kind: 'customer', label: [name, name === c.name ? c.place : null, c.systems].filter(Boolean).join(' · '), errors: [],
      dupId: byName.get(norm(name)) || byPlace.get(`${norm(c.name)}|${city(c.place)}`) || null,
      data: { name, contact_person: c.contact_person, phone: c.phone, email: c.email, address: c.address, place: c.place || null, district: c.district, state: c.state, pincode: c.pincode, gstin: c.gstin, notes: c.notes,
        systems: c.systems, system_qty: c.qty, service_status: c.status } });
  }
}

// ---------------------------------------------------------------- complaint register
const TICKET = { sr: /^srno$/, date: /^dateofcomplaint|^date$/, mode: /^modeofcomplaint|^mode$/, hospital: /customername$|^hospitalname$/, place: /^address|^city/, contact: /^contactperson|^contactdetails/, phone: /^contactno|^mobile|^phone/, email: /^email/,
  equipment: /^instrument|^equipment/, installed: /^dateofinstallation/, warranty: /^warrantyexpiry/, status: /^complaintstatus|^status/, problem: /^problem/, person: /^assigned/, solution: /^solution/, charges: /^charges/,
  done: /^dateofcompl|^completiondate/, remark: /^remark/, why: /^reson|^reason/ };
const NEED = ['date', 'hospital', 'problem'];
export const isComplaintRegister = wb => wb.worksheets.some(ws => columns(ws, TICKET, NEED));
const NOT_WRITTEN = 'Not written in the register', NOT_CLOSED = 'Not marked closed in the old register';

// Every date in a cell ("8.06.2026 12.06.2026"); a year typed wrong ("26.05.206") comes back without a year.
function dates(v) {
  const c = cell(v);
  if (c instanceof Date) return Number.isNaN(c.getTime()) ? [] : [{ d: iso(new Date(c.getTime() + 12 * 3600e3)) }];
  if (typeof c === 'number') return c > 20000 && c < 80000 ? [{ d: iso(new Date(Math.round((c - 25569) * 864e5))) }] : [];
  return [...String(c ?? '').matchAll(/(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})(?!\d)/g)].map(m => {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return m[3].length === 3 ? { dm: [Number(m[2]), Number(m[1])] } : { d: real(y, Number(m[2]), Number(m[1])) };
  }).filter(x => x.d || x.dm);
}
const yearOf = ws => { for (const s of [ws.name, ...[1, 2, 6].map(r => text(ws.getRow(r).getCell(1).value))]) { const m = String(s).match(/(?:20)?(\d{2})\s*[-_]\s*(?:20)?(\d{2})(?!\d)/); if (m && Number(m[2]) === Number(m[1]) + 1) return 2000 + Number(m[1]); } return null; };

export function parseComplaints(wb, plan, addOp) {
  const clientOf = clientMatcher(), T = today(), rows = [];
  for (const ws of wb.worksheets) {
    const hd = columns(ws, TICKET, NEED);
    if (!hd) continue;
    const y = yearOf(ws), from = y && `${y}-04-01`, to = y && `${y + 1}-03-31`;
    let last = from;
    for (let r = hd.row + 1; r <= ws.rowCount; r++) {
      const g = k => (hd.cols[k] ? ws.getRow(r).getCell(hd.cols[k]).value : null);
      const hospital = text(g('hospital')), problem = lines(g('problem')), solution = lines(g('solution')), sr = text(g('sr')), extra = [];
      if (/^example hospital$/i.test(hospital)) continue;
      if ((!hospital && !problem) || /^prepared by/i.test(sr)) continue; // a number without a complaint, the signature line
      const place = text(g('place')) || null;
      if (!hospital) { rows.push({ sheet: ws.name, n: r, label: problem.slice(0, 80), errors: ['Customer name missing'] }); continue; }

      // The date. Outside the year of the sheet it is a typing mistake: that day in the right year, else the date of the row above.
      const raw = dates(g('date'))[0], shown = cell(g('date')) instanceof Date ? raw?.d?.split('-').reverse().join('/') : text(g('date'));
      const fits = d => d && d <= T && (!y || (d >= addDays(from, -45) && d <= addDays(to, 45)));
      let date = fits(raw?.d) ? raw.d : null;
      if (!date && raw && y) {
        const [m, d] = raw.dm || raw.d.split('-').slice(1).map(Number), x = real(m >= 4 ? y : y + 1, m, d);
        if (fits(x) && (!last || Math.abs(Date.parse(x) - Date.parse(last)) < 60 * 864e5)) date = x;
      }
      if (!date && last) date = last;
      if (!date) { rows.push({ sheet: ws.name, n: r, label: `${hospital} · ${problem.slice(0, 60)}`, errors: ['Date of complaint missing'] }); continue; }
      if (date !== raw?.d) { extra.push(shown ? `Date in the register: ${shown}` : 'No date in the register'); note(plan, ws.name, r, `${hospital}: date ${shown ? `"${shown}"` : 'missing'} → ${date.split('-').reverse().join('/')}`); }
      last = date;

      const st = text(g('status')), remark = text(g('remark')), doneAll = dates(g('done'));
      const ends = doneAll.map(x => x.d || real(Number(date.slice(0, 4)), ...x.dm)).map(d => (d && d < date && date.slice(5) <= d.slice(5) ? real(Number(date.slice(0, 4)), Number(d.slice(5, 7)), Number(d.slice(8))) : d)).filter(d => d && d >= date && d <= T);
      const closed_date = ends.sort().pop() || null;
      if (text(g('done')) && !closed_date) extra.push(`Completion in the register: ${text(g('done'))}`);
      const closed = /clos/i.test(st) || /^complet|^closed/i.test(remark) || !!closed_date;
      if (st && !/^(open|close|closed)$/i.test(st)) extra.push(`Status in the register: ${st}`);
      if (remark && !/^(completed?|closed|open)$/i.test(remark)) extra.push(remark);
      const why = text(g('why'));
      if (why && !/^(nil|na)$/i.test(why)) extra.push(why);

      const how = text(g('mode')), mode = !how || /^tele|^phone|^call/i.test(how) ? 'Telephonic' : /mail/i.test(how) ? 'Email' : /message|whats/i.test(how) ? 'WhatsApp' : 'Other';
      if (mode === 'Other') extra.push(`Told by ${how}`);
      const pay = text(g('charges')), charges = /^\d[\d,.]*$/.test(pay) ? Number(pay.replace(/,/g, '')) : null;
      if (pay && charges == null) extra.push(/^free$/i.test(pay) ? 'Free' : `Charges: ${pay}`);
      for (const [k, t] of [['email', 'Email'], ['installed', 'Installed'], ['warranty', 'Warranty till']]) { const v = text(g(k)).replace(/'/g, '') || dates(g(k))[0]?.d?.split('-').reverse().join('/'); if (v) extra.push(`${t} ${v}`); }

      const who = text(g('contact')), num = text(g('phone')) || (who.match(/\+?\d[\d -]{8,}\d/) || [])[0]?.trim() || null;
      const contact = who.replace(/\+?\d[\d -]{8,}\d/g, '').replace(/\bmob(ile)?\b\s*[-:.]*/gi, '').replace(/[\s,:(-]+$/, '').replace(/\(\s*\)/, '').trim() || null;
      const client = clientOf(hospital, place);
      rows.push({ sheet: ws.name, n: r, kind: 'ticket', errors: [], client, reg: sr ? `${/\//.test(sr) || !y ? sr : `${String(y).slice(2)}-${String(y + 1).slice(2)}/${sr}`}` : null, closed,
        data: { date, mode, hospital, customer_id: client?.id || null, city: place, contact_person: contact, contact_no: num, equipment: lines(g('equipment')).replace(/\n/g, ', ') || null, complaint: problem || NOT_WRITTEN,
          assigned_to: lines(g('person')).replace(/\s*\n\s*/g, ', ') || null, resolution: solution || null, closed_date, charges, remark: extra.join(' · ') || null } });
    }
  }

  // Already in the CRM: the same register number of that hospital, or the same date, hospital and problem.
  const regKey = (n, h) => `${norm(n)}|${norm(h)}`, rowKey = d => `${d.date}|${norm(d.hospital)}|${norm(d.complaint)}`;
  const byReg = new Map(), byRow = new Map(), times = new Map(), taken = new Map();
  for (const t of db.prepare('SELECT id, date, hospital, complaint, register_no FROM service_tickets').all()) { if (t.register_no) byReg.set(regKey(t.register_no, t.hospital), t.id); byRow.set(rowKey(t), t.id); }
  for (const x of rows) if (x.reg) times.set(regKey(x.reg, x.data.hospital), (times.get(regKey(x.reg, x.data.hospital)) || 0) + 1);
  plan.complaints = { notClosed: 0, notClosedOld: 0, linked: 0, unlinked: [] };
  const thisYear = Number(T.slice(5, 7)) >= 4 ? `${T.slice(0, 4)}-04-01` : `${Number(T.slice(0, 4)) - 1}-04-01`, unlinked = new Map();
  for (const x of rows) {
    if (x.kind) {
      const k = rowKey(x.data);
      if (taken.has(k)) x.errors.push(`Written twice: the same complaint is in ${taken.get(k)}`); else taken.set(k, `${x.sheet} row ${x.n}`);
      x.dupId = byRow.get(k) || (x.reg && times.get(regKey(x.reg, x.data.hospital)) === 1 && byReg.get(regKey(x.reg, x.data.hospital))) || null;
      x.old = x.data.date < thisYear;
      x.data.register_no = x.reg;
      x.label = `${x.data.date.split('-').reverse().join('/')} · ${x.data.hospital}${x.data.city ? ', ' + x.data.city : ''} · ${x.data.complaint.replace(/\n/g, ' ').slice(0, 70)} · ${x.closed ? 'Closed' : 'Not closed'}${x.client ? ` · client: ${x.client.name}` : ''}`;
      if (!x.errors.length) {
        if (!x.closed) plan.complaints[x.old ? 'notClosedOld' : 'notClosed']++;
        if (x.client) plan.complaints.linked++;
        else { const n = [x.data.hospital, x.data.city].filter(Boolean).join(', '); unlinked.set(n, (unlinked.get(n) || 0) + 1); }
      }
      delete x.client; delete x.reg;
    }
    addOp(plan, x);
  }
  plan.complaints.unlinked = [...unlinked].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} (${c})`);
}

// ---------------------------------------------------------------- save one row. Returns 'created', 'updated' or 'skipped'.
export function saveClientOp(op, mode, user, opts) {
  const filled = Object.fromEntries(Object.entries(op.data).filter(([, v]) => v != null && v !== ''));
  if (op.dupId && mode !== 'update') return 'skipped';
  if (op.kind === 'customer') {
    if (!op.dupId) { insertRow('customers', filled, user, { system: true }); return 'created'; }
    // a client already in the CRM: only what is blank is filled; the systems and their status come from the list
    const now = db.prepare('SELECT * FROM customers WHERE id = ?').get(op.dupId);
    const patch = Object.fromEntries(Object.entries(filled).filter(([k, v]) => (['systems', 'system_qty', 'service_status'].includes(k) ? now[k] !== v : now[k] == null || now[k] === '')));
    if (!Object.keys(patch).length) return 'skipped';
    updateRow('customers', op.dupId, patch, user, { system: true });
    return 'updated';
  }
  const closeOld = !op.closed && op.old && opts.oldOpen !== 'open', closed = op.closed || closeOld;
  if (closeOld) filled.remark = [filled.remark, NOT_CLOSED].filter(Boolean).join(' · ');
  const noDate = id => { if (closed && !filled.closed_date) db.prepare('UPDATE service_tickets SET closed_date = NULL WHERE id = ?').run(id); }; // closed, the day is not known
  if (!op.dupId) { noDate(insertRow('service_tickets', { ...filled, status: closed ? 'Closed' : 'Open' }, user, { system: true }).id); return 'created'; }
  // already in the CRM: what the register adds; a complaint closed in the CRM stays as it is
  const now = db.prepare('SELECT * FROM service_tickets WHERE id = ?').get(op.dupId);
  if (now.status === 'Closed') {
    if (now.customer_id || !filled.customer_id) return 'skipped';
    updateRow('service_tickets', op.dupId, { customer_id: filled.customer_id }, user, { system: true });
    if (!now.closed_date) db.prepare('UPDATE service_tickets SET closed_date = NULL WHERE id = ?').run(op.dupId);
    return 'updated';
  }
  const { customer_id, ...rest } = filled, patch = Object.fromEntries(Object.entries(rest).filter(([k, v]) => now[k] !== v));
  if (customer_id && !now.customer_id) patch.customer_id = customer_id;
  if (closed) patch.status = 'Closed';
  if (!Object.keys(patch).length) return 'skipped';
  updateRow('service_tickets', op.dupId, patch, user, { system: true });
  noDate(op.dupId);
  return 'updated';
}
