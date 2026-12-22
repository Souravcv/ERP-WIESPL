// My Attendance (phone): clock in / out at the work location with GPS + selfie, presence checks during the day
// (automatic while the app is open, and a photo check every few hours), leave requests, my month.
import { h, api, toast, fail, fmtDate, today, busy, modal } from '../ui.js';
import { LEAVE_TYPES, OUT_REASONS } from '../schema.js';
import { attendGuide, msg } from './attendguide.js';

let timer = null, wakeLock = null;
const stop = () => { clearInterval(timer); timer = null; try { wakeLock?.release(); } catch { /* none */ } wakeLock = null; };
window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#/attend')) stop(); });

// Inside the WIESPL Android app (android-app/): GPS with the fake-GPS flag, and a background service that sends the
// location checks while clocked in, also with the phone locked. null in a normal browser.
const app = window.Capacitor?.isNativePlatform?.() ? (method, options = {}) => window.Capacitor.nativePromise('AttendanceTracker', method, options) : null;

// The phone's position, high accuracy: a second fix when the first is rough (over ±50 m) or late, the better one kept.
const GOOD_FIX = 50;
async function locate() {
  let first;
  try { first = await fixOnce(); }
  catch (e) { if (/blocked|not allowed|secure|cannot give/i.test(e.message)) throw e; return fixOnce(); }
  if (!(first.accuracy > GOOD_FIX)) return first;
  const second = await fixOnce().catch(() => null);
  return second && second.accuracy < first.accuracy ? second : first;
}
// One GPS fix, as precise as the phone can give within 20 s.
function fixOnce() {
  if (app) return Promise.race([app('getPosition').catch(e => { throw new Error(e?.message || String(e)); }),
    new Promise((_, no) => setTimeout(() => no(new Error('No GPS fix: switch on GPS, step outside or near a window and try again')), 45e3))]);
  return new Promise((resolve, reject) => {
    if (!window.isSecureContext) return reject(new Error('GPS works only on the secure (https) address of the CRM: open it on the phone through the https link'));
    if (!navigator.geolocation) return reject(new Error('This browser cannot give a location'));
    navigator.geolocation.getCurrentPosition(p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy) }),
      e => reject(new Error(e.code === 1 ? 'Location is blocked: allow location for this site in the browser settings, then try again' : e.code === 3 ? 'No GPS fix in 20 seconds: step outside or near a window and try again' : 'Location not available: switch on GPS')),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  });
}

// Clock in / out must not be lost to a weak signal, a dead connection (the phone was asleep) or a CRM update (it restarts in
// about 30 s): each try ends after 20 s and is sent again, marked as a retry so that the server never records it twice.
const WAITS = [1500, 4000, 10000, 15000];
async function sendSure(path, body) {
  for (let n = 0; ; n++) {
    const stopper = new AbortController(), t = setTimeout(() => stopper.abort(), 20e3);
    try { return await api(path, { method: 'POST', body: n ? { ...body, retry: true } : body, signal: stopper.signal }); }
    catch (e) {
      if (e.status && ![502, 503, 504].includes(e.status)) throw e;   // the CRM answered: its reason counts
      if (n >= WAITS.length) throw new Error(`No connection to the CRM: this is NOT recorded yet. Check mobile data / Wi-Fi and press the button again.`);
      toast('Weak connection: sending again, please wait…');
      await new Promise(r => setTimeout(r, WAITS[n]));
    } finally { clearTimeout(t); }
  }
}
// What went wrong on the phone itself (GPS, connection) is told to the CRM, so HR can look it up. The CRM keeps its own refusals.
const tell = (action, e) => { if (!e.status) api('/hr/clock-problem', { method: 'POST', body: { action, message: e.message } }).catch(() => {}); fail(e); };

// Selfie from the front camera, made small (≤ 720 px JPEG) before it is sent.
function selfie() {
  return new Promise((resolve, reject) => {
    const input = h('input', { type: 'file', accept: 'image/*', capture: 'user', style: { display: 'none' } });
    document.body.append(input);
    input.onchange = () => {
      const file = input.files[0];
      input.remove();
      if (!file) return reject(new Error('No photo taken'));
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 720 / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        resolve(c.toDataURL('image/jpeg', 0.72));
      };
      img.onerror = () => reject(new Error('The photo could not be read'));
      img.src = URL.createObjectURL(file);
    };
    input.click();
  });
}

// Location checks while clocked in, on every CRM screen (not only this one) as long as the CRM is open in front: a
// web page cannot run with the phone locked or the browser closed (the Android app can; see the guide for iPhone).
const shared = { working: false, every: 15, last: 0 };
async function checkNow() {
  shared.last = Date.now();
  return api('/hr/check', { method: 'POST', body: await locate() });
}
let bgStarted = false;
export async function backgroundChecks() {
  if (app || bgStarted) return;
  bgStarted = true;
  const refresh = async () => {
    try { const me = await api('/hr/me'); shared.working = !!(me.attendance?.check_in && !me.attendance?.check_out); shared.every = me.rules.pingMinutes || 15; }
    catch { shared.working = false; }
  };
  const tick = async () => {
    if (!shared.working || document.visibilityState !== 'visible' || location.hash.startsWith('#/attend')) return;
    if (Date.now() - shared.last < shared.every * 60e3) return;
    try { await checkNow(); } catch (e) { if (/not clocked in/i.test(e.message)) shared.working = false; }
  };
  await refresh();
  if (shared.working) shared.last = Date.now() - shared.every * 60e3;   // check soon after opening the CRM
  setInterval(tick, 60e3);
  setInterval(refresh, 30 * 60e3);
  document.addEventListener('visibilitychange', tick);
}

const dist = m => (m == null ? '' : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${m} m`);
// The site to suggest at clock-in, the same order as the server (server/hr.js pickSite): of the work locations the
// person stands in (distance less the GPS uncertainty, up to 100 m, within the radius), their sites for today first,
// then their usual location, then the nearest; when they stand in none, the nearest of all (inside: false).
function metres(a, b) {
  const R = 6371000, rad = x => (Number(x) * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s)));
}
export function nearestSite(sites, p) {
  const all = sites.filter(s => s.lat != null && s.lng != null).map(s => {
    const d = metres(p, s);
    return { site: s, distance: d, inside: d - Math.min(Number(p.accuracy) || 0, 100) <= (Number(s.radius_m) || 200), rank: s.rank ?? 2 };
  });
  return { best: all.filter(x => x.inside).sort((a, b) => a.rank - b.rank || a.distance - b.distance)[0] || [...all].sort((a, b) => a.distance - b.distance)[0] || null, all };
}
const maps = (lat, lng) => `https://www.google.com/maps?q=${lat},${lng}`;
const hm = s => String(s || '').slice(11, 16) || String(s || '').slice(0, 5);

// Where a leave stands, in words and colour: waiting (for whom), approved / rejected (by whom, when), cancelled.
function leaveStatus(l) {
  const S = { 'Pending Approval': ['⏳ Pending approval', 'var(--warn)'], Approved: ['✅ Approved', 'var(--good)'], Rejected: ['❌ Rejected', 'var(--bad)'], Cancelled: ['✖ Cancelled', 'var(--muted)'], Draft: ['Draft', ''] }[l.status] || [l.status, ''];
  const by = l.decided_by ? `by ${l.decided_by}${l.decided_at ? ' · ' + fmtDate(l.decided_at) : ''}` : l.waiting_for ? `with ${l.waiting_for}` : '';
  return h('div', h('b', { style: { color: S[1] } }, S[0]), by ? h('div.muted', { style: { fontSize: '11px' } }, by) : null,
    l.comments && l.status === 'Rejected' ? h('div', { style: { fontSize: '12px' } }, `“${l.comments}”`) : null);
}

export async function attendView(root) {
  stop();
  let me;
  try { me = await api('/hr/me'); }
  catch (e) {
    root.replaceChildren(h('div.page-head', h('h1', '🕘 My Attendance')), h('div.card', h('p', e.message)));
    return;
  }
  const a = me.attendance, R = me.rules;
  const working = a?.check_in && !a?.check_out;
  Object.assign(shared, { working: !!working, every: R.pingMinutes || 15 });
  const card = h('div.card');
  const status = h('div', { style: { fontSize: '15px' } });
  const reload = () => attendView(root);
  // the button opens by itself when the hours are complete
  if (me.out_wait_ms > 0) setTimeout(() => { if (location.hash.startsWith('#/attend')) reload(); }, me.out_wait_ms + 1000);

  // Automatic location checks while this screen is open and the day is running.
  async function autoCheck(force = false) {
    if (!working || document.visibilityState !== 'visible') return;
    if (!force && Date.now() - shared.last < R.pingMinutes * 60e3) return;
    try {
      const r = await checkNow();
      if (r.site) { toast(`📍 You are now at ${r.site}: your day moved there`); reload(); return; }
      status.textContent = `Location recorded at ${r.at || new Date().toTimeString().slice(0, 5)}`;
      status.style.color = 'var(--good)';
    } catch (e) { status.textContent = `Location check failed: ${e.message}`; status.style.color = 'var(--warn)'; }
  }
  // In the app the background service does this (every R.pingMinutes and on leaving the site), screen on or off.
  const bg = h('div');
  if (app) {
    const loc = working && me.sites.find(s => s.id === a.location_id);
    (working ? app('start', { intervalMinutes: R.pingMinutes, site: loc ? { name: loc.name, lat: loc.lat, lng: loc.lng, radius: loc.radius_m || 200 } : undefined }) : app('stop'))
      .then(r => {
        if (!working) return;
        status.textContent = `Location checks run in the background every ${R.pingMinutes} min, also with the phone locked`;
        status.style.color = 'var(--good)';
        // Without these two the phone ends the checks when the app is closed.
        const warn = (text, label, method) => h('div', { style: { marginTop: '8px' } }, h('div', { style: { color: 'var(--bad)', fontSize: '13px', marginBottom: '4px' } }, text), h('button.btn', { onclick: () => app(method) }, label));
        bg.replaceChildren(
          r?.background === false ? warn('⚠️ Location stops when this app is closed', '⚙️ Set location to “Allow all the time”', 'allowAlways') : null,
          r?.battery === false ? warn('⚠️ The phone may stop location checks to save battery', '🔋 Allow running in the background', 'allowBattery') : null);
      })
      .catch(e => { if (working) { status.textContent = `Background location checks are off: ${e?.message || e}`; status.style.color = 'var(--bad)'; } });
  } else if (working) {
    timer = setInterval(() => autoCheck(), 60e3);
    // one listener at a time (this screen is redrawn after each action)
    document.removeEventListener('visibilitychange', window.__attVis || (() => {}));
    window.__attVis = () => autoCheck();
    document.addEventListener('visibilitychange', window.__attVis);
  }

  const mode = h('select', h('option', 'Site / office'), h('option', 'Travel / outstation'));
  const note = h('input', { placeholder: 'For travel / outstation: where and why' });
  // The site to clock in at: the nearest one where you stand, or the one you choose (yours first, then all other sites).
  // During the day the CRM follows you: a location check at another site moves the day there.
  const site = h('select', h('option', { value: '' }, 'Nearest site where I am (automatic)'),
    me.sites.length ? h('optgroup', { label: 'My sites and offices' }, me.sites.map(s => h('option', { value: s.id }, s.name))) : null,
    (me.other_sites || []).length ? h('optgroup', { label: 'Other sites' }, me.other_sites.map(s => h('option', { value: s.id }, s.name))) : null);
  // Where am I: the position is read as soon as the clock-in box shows, the nearest site is preselected with its
  // distance ("Lokmanya Hospital · 120 m"), and the person can still choose another one.
  const where = h('div', { class: 'no-i18n', style: { fontSize: '15px', marginTop: '-2px' } });
  let fix = null, touched = false;
  site.onchange = () => { touched = true; };
  const allSites = [...me.sites, ...(me.other_sites || [])];
  const showWhere = (text, color, again = true) => where.replaceChildren(h('span', { style: { color } }, text),
    again ? h('button.btn', { style: { marginLeft: '8px', padding: '2px 10px', fontSize: '13px' }, onclick: () => findMe() }, '🔄 Find me again') : null);
  async function findMe() {
    showWhere('📍 Finding where you are…', 'var(--muted, #666)', false);
    try {
      const pos = await locate();
      fix = { pos, at: Date.now() };
      const { best, all } = nearestSite(allSites, pos);
      for (const o of site.options) { const x = all.find(y => String(y.site.id) === o.value); if (x) o.textContent = `${x.site.name} · ${dist(x.distance)}`; }
      if (!best) return showWhere('No work location has a position in the CRM yet: choose Travel / outstation, or ask HR', 'var(--warn)');
      if (!touched) site.value = String(best.site.id);
      const rough = pos.accuracy > R.maxAccuracy ? ` GPS is rough (±${pos.accuracy} m): step outside or near a window and press Find me again.` : '';
      if (best.inside) showWhere(`📍 ${best.site.name} · ${dist(best.distance)}${rough}`, rough ? 'var(--warn)' : 'var(--good)');
      else showWhere(`⚠️ You are not at any work location: nearest is ${best.site.name}, ${dist(best.distance)}. You can still clock in; HR will check the day.${rough}`, 'var(--warn)');
    } catch (e) { fix = null; showWhere(`📍 ${e.message}`, 'var(--bad)'); }
  }
  const siteLbl = h('label', 'Site', site, where);
  const noteLbl = h('label', { style: { display: 'none' } }, 'Note', note);   // only asked for travel / outstation
  mode.onchange = () => { const travel = mode.value === 'Travel / outstation'; siteLbl.style.display = travel ? 'none' : ''; noteLbl.style.display = travel ? '' : 'none'; };
  const needPhoto = me.employee.photos === true; // field staff, and only while Settings → Field staff photos is On
  const send = async (path, extra = {}, withPhoto = needPhoto, recent = null) => {
    const photo = withPhoto ? await selfie() : undefined;
    // a fix from the last minute is used as it is (the one shown on the screen)
    const pos = recent && Date.now() - recent.at < 60e3 ? recent.pos : (toast('Getting your location…'), await locate());
    return sendSure(path, { ...pos, ...extra, photo });
  };

  const nowHm = new Date().toTimeString().slice(0, 5), LT = me.leave_today;
  const banner = (text, sub, color) => h('div', { class: 'no-i18n', style: { margin: '10px 0', padding: '12px 14px', borderRadius: '12px', border: `2px solid ${color}`, background: 'var(--bg)' } },
    h('div', { style: { fontSize: '18px', fontWeight: 700, color } }, text), sub ? h('div', { style: { fontSize: '15px', marginTop: '4px' } }, sub) : null);
  const offToday = me.holiday || me.weekly_off || (LT && !LT.part);
  const startAt = LT?.part ? LT.come_by : me.employee.shift_start;
  const askIn = !a?.check_in && a?.status !== 'On Leave' && !offToday && startAt && nowHm >= startAt;
  const banners = [
    LT?.part ? banner(msg(LT.half ? 'half' : 'short', LT.come_by, LT.go_from), null, 'var(--info, #1f6feb)') : null,
    askIn ? banner(msg('clockIn'), msg('clockInSub', startAt), 'var(--bad)') : null,
    working && !(me.out_wait_ms > 0) && nowHm >= (me.out_from || (LT?.part ? LT.go_from : me.employee.shift_end) || '99') ? banner(msg('clockOut'), msg('clockOutSub'), 'var(--bad)') : null,
  ];

  const nextPhoto = (() => {
    if (!working || !needPhoto) return null;
    const last = a.last_check && a.photo_checks ? a.last_check : hm(a.check_in);
    return `Next photo check by about ${(() => { const [hh, mm] = last.split(':').map(Number); const t = hh * 60 + mm + R.checkEvery * 60; return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; })()}`;
  })();

  card.replaceChildren(
    h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' } },
      h('div', h('b', me.employee.name), h('div.muted', [me.employee.code, `shift ${me.employee.shift_start || ''}–${me.employee.shift_end || ''}`].filter(Boolean).join(' · '))),
      h('div', { style: { textAlign: 'right' } }, h('b', fmtDate(me.today)), me.holiday ? h('div', { style: { color: 'var(--warn)' } }, `Holiday: ${me.holiday}`) : me.weekly_off ? h('div.muted', 'Weekly off') : null)),
    ...banners,
    // (no "Not clocked in yet" box under the red "Please clock in now": one message is enough on a phone)
    askIn ? null : h('div', { style: { margin: '14px 0', padding: '12px', borderRadius: '10px', background: 'var(--bg)' } },
      !a?.check_in ? h('div', { style: { fontSize: '18px', fontWeight: 600 } }, a?.status === 'On Leave' ? `On leave today${a.note ? ' – ' + a.note : ''}` : 'Not clocked in yet')
        : h('div', h('div', { style: { fontSize: '18px', fontWeight: 600 } }, working ? `Working since ${hm(a.check_in)}` : `Clocked out at ${hm(a.check_out)} · ${a.hours} h`),
          h('div.muted', [a.location_id_label || a.mode, `${a.checks || 0} location check${a.checks === 1 ? '' : 's'}`, needPhoto || a.photo_checks ? `${a.photo_checks || 0} photo check${a.photo_checks === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ')),
          a.review === 'To review' && !working ? h('div.muted', { style: { marginTop: '6px' } }, 'HR is checking this day') : null),
      nextPhoto ? h('div', { style: { marginTop: '6px', fontWeight: 600 } }, nextPhoto) : null, status),
    !a?.check_in && a?.status !== 'On Leave' ? h('div.grid', { style: { gap: '10px' } },
      h('label', 'Where', mode), siteLbl, noteLbl,
      h('button.btn.primary', { style: { fontSize: '18px', padding: '14px' }, onclick: busy(async () => {
        try {
          const r = await send('/hr/clock-in', { mode: mode.value, note: note.value, site_id: mode.value === 'Travel / outstation' ? undefined : site.value || undefined }, needPhoto, fix);
          toast(r.notice || (r.site ? `Clocked in at ${r.site}${r.distance != null ? ' · ' + dist(r.distance) : ''}` : 'Clocked in (travel)'), !!r.notice && r.inside === false);
          reload();
        } catch (e) { tell('clock in', e); }
      }) }, needPhoto ? '📸 Clock in (selfie + location)' : '📍 Clock in')) : null,
    working ? h('div.grid', { style: { gap: '10px' } },
      // Clock out first and in red (owner, 22 Dec 2026: “Where is clock out” — it was a pale button at the bottom)
      me.out_wait_ms > 0 ? h('button.btn', { disabled: true, style: { fontSize: '17px', padding: '13px' } }, '🔒 Clock out opens at', ` ${me.out_from}`) : h('button.btn.danger.solid', { style: { fontSize: '18px', padding: '14px' }, onclick: busy(async () => {
        if (!confirm('Clock out now?')) return;
        try { const r = await send('/hr/clock-out'); toast(`Clocked out: ${r.attendance.hours} h, ${r.attendance.status}`); stop(); await app?.('stop').catch(() => {}); reload(); } catch (e) { tell('clock out', e); if (e.status === 409) reload(); }
      }) }, needPhoto ? '📸 Clock out (selfie + location)' : '📍 Clock out'),
      needPhoto ? h('button.btn.good', { style: { fontSize: '17px', padding: '13px' }, onclick: busy(async () => {
        try { const r = await send('/hr/check', {}, true); toast('Presence check saved'); reload(); } catch (e) { fail(e); }
      }) }, '📸 Presence check (photo)') : null,
      // Stepping out is not clocking out: say why, and press Back on return (the day keeps running).
      a.out_since ? h('div', { style: { padding: '10px', borderRadius: '10px', background: 'var(--bg)' } }, h('b', `🚶 Out since ${hm(a.out_since)}`), h('div.muted', a.out_reason || ''),
        h('button.btn.good', { style: { marginTop: '8px', width: '100%' }, onclick: busy(async () => {
          try { await send('/hr/back', {}, false).catch(() => api('/hr/back', { method: 'POST', body: {} })); toast('Welcome back'); reload(); } catch (e) { fail(e); }
        }) }, '↩ Back at site'))
        : h('button.btn', { onclick: busy(async () => {
          const why = h('select', h('option', { value: '' }, 'Choose…'), OUT_REASONS.map(r => h('option', r))), note = h('input', { placeholder: 'Where / what (e.g. hardware shop, Aundh site)' });
          if (!(await modal('Going out', h('div.grid', h('p.muted', 'You stay clocked in. Press “Back at site” when you return.'), h('label', 'Reason', why), h('label', 'Note', note)), [{ label: 'Cancel', value: false }, { label: '🚶 Going out', cls: 'primary', value: true }]))) return;
          try { await send('/hr/going-out', { reason: why.value, note: note.value }, false).catch(e => (/GPS|location|Location/.test(e.message) ? api('/hr/going-out', { method: 'POST', body: { reason: why.value, note: note.value } }) : Promise.reject(e))); toast('Noted: you are out'); reload(); } catch (e) { fail(e); }
        }) }, '🚶 Going out (material / work / lunch)'),
      h('button.btn', { onclick: busy(async () => { await autoCheck(true); }) }, '📍 Check my location now'),
      bg,
      app ? null : h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, h('input', { type: 'checkbox', style: { width: 'auto' }, onchange: async e => {
        if (e.target.checked) { try { wakeLock = await navigator.wakeLock.request('screen'); toast('Screen stays on: location is checked every ' + R.pingMinutes + ' min'); } catch { toast('This phone cannot keep the screen on', true); e.target.checked = false; } }
        else { try { await wakeLock?.release(); } catch { /* none */ } wakeLock = null; }
      } }), 'Keep screen on at site (location checks keep running)')) : null,
    h('p.muted', { style: { fontSize: '12px', marginTop: '10px' } }, app
      ? `Your location is taken when you clock in / out, press a check, and from clock-in to clock-out every ${R.pingMinutes} min and when you leave the site, also with the phone locked (a notification shows while it is shared). ${needPhoto ? `Field staff: a photo presence check about every ${R.checkEvery} h.` : ''}`
      : `Your location is taken when you clock in and clock out, when you press a check, and every ${R.pingMinutes} min while you are clocked in and the CRM is open on the phone (any screen). With the phone locked or the browser closed nothing is sent: open the CRM now and then. ${needPhoto ? `Field staff: a photo presence check about every ${R.checkEvery} h. ` : ''}Add this page to the home screen to open it like an app.`));

  const sites = h('div.card', h('h2', '📍 Where you can clock in today'), me.sites.length ? h('table.data', h('tbody', me.sites.map(s => h('tr', h('td', s.name, h('div.muted', { style: { fontSize: '11px' } }, `${s.kind} · within ${s.radius_m || 200} m`)), h('td', h('a', { href: maps(s.lat, s.lng), target: '_blank' }, 'Map')))))) : h('p.muted', 'No site is set for you today: ask HR / the service coordinator to assign your site.'));

  // Duration first (owner, 1 Dec 2026: the half-day tick box was missed): full day(s), half day or a short leave
  const dur = h('select', ['Full day(s)', 'Half day', 'Short leave (up to 1½ h)'].map(x => h('option', x)));
  const lt = h('select', LEAVE_TYPES.filter(x => !x.startsWith('Short leave')).map(x => h('option', x)));
  const ltLbl = h('label', 'Leave to use', lt);
  const B = me.balance;
  const lf = h('input', { type: 'date', value: today() }), lto = h('input', { type: 'date', value: today() });
  const half = h('input', { type: 'checkbox', style: { width: 'auto' } }), why = h('input', { placeholder: 'Reason' });
  const toLbl = h('label', 'To', lto);
  // a short leave is 1½ h (no half-day tick); a half day is one date, taken from the leave type chosen (PL, comp-off …)
  const syncHalf = () => {
    const isShort = dur.value.startsWith('Short leave'), isHalf = dur.value === 'Half day';
    half.checked = isHalf;
    ltLbl.style.display = isShort ? 'none' : '';       // a short leave is its own kind of leave
    toLbl.style.display = isShort || isHalf ? 'none' : ''; // half day and short leave: one date
    if (isHalf || isShort) lto.value = lf.value;
  };
  dur.onchange = syncHalf; lf.addEventListener('change', syncHalf); syncHalf();
  const leave = h('div.card', h('h2', '🌴 Leave'),
    B ? h('div.kpis', { style: { marginBottom: '10px' } }, ...[['PL available', B.pl_available, B.employment_type === 'Confirmed' ? `${B.pl_credit} credited this year` : 'after confirmation'],
      ['Comp-off', B.comp_off_left, 'take this month'], ['Short leaves', `${B.short_leaves} / ${B.short_max}`, 'this month'], ['Late marks', `${B.late_marks} / ${B.late_free}`, 'free this month']]
      .map(([l, v, s]) => h('div.kpi', h('div.label', l), h('div.value', String(v)), h('div.sub', s)))) : null,
    h('div.form-grid', h('label', 'Duration', dur), ltLbl, h('label', 'Date / from', lf), toLbl, h('label.span-2', 'Reason', why)),
    h('button.btn.primary', { style: { marginTop: '8px' }, onclick: busy(async () => {
      try { const r = await api('/hr/leave', { method: 'POST', body: { type: dur.value.startsWith('Short leave') ? 'Short leave (up to 1½ h)' : lt.value, from_date: lf.value, to_date: half.checked || dur.value.startsWith('Short leave') ? lf.value : lto.value, half_day: half.checked ? 'Yes' : 'No', reason: why.value } }); toast(`${r.leave_no} sent for approval`); reload(); } catch (e) { fail(e); }
    }) }, '📤 Apply for leave'),
    me.leaves.length ? h('div', { style: { marginTop: '12px' } }, h('h3', { style: { margin: '0 0 6px' } }, 'My leave requests'), h('div.table-wrap', h('table.data',
      h('thead', h('tr', ['Leave', 'Dates', 'Days', 'Status', ''].map(x => h('th', x)))),
      h('tbody', me.leaves.map(l => h('tr',
        h('td', h('b', l.type), h('div.muted', { style: { fontSize: '11px' } }, l.leave_no)),
        h('td.nowrap', `${fmtDate(l.from_date)}${l.to_date !== l.from_date ? ' – ' + fmtDate(l.to_date) : ''}${l.half_day === 'Yes' ? ' (half day)' : ''}`),
        h('td.num', l.days),
        h('td', leaveStatus(l), l.balance_note ? h('div.muted', { style: { fontSize: '11px' } }, l.balance_note) : null),
        h('td.nowrap', l.can_change ? h('button.btn.small', { onclick: () => changeLeave(l).catch(fail) }, '✏️ Change') : null, ' ',
          l.can_cancel ? h('button.btn.small', { onclick: busy(async () => {
            if (!await modal(`Cancel ${l.leave_no}?`, h('p', `${l.type}, ${fmtDate(l.from_date)}${l.to_date !== l.from_date ? ' – ' + fmtDate(l.to_date) : ''}. ${l.status === 'Approved' ? 'Its days are freed again.' : 'The approval request is withdrawn.'}`), [{ label: 'Keep it', value: false }, { label: 'Cancel the leave', cls: 'danger', value: true }])) return;
            try { await api(`/hr/leave/${l.id}/cancel`, { method: 'POST' }); toast(`${l.leave_no} cancelled`); reload(); } catch (e) { fail(e); }
          }) }, '✖ Cancel') : null))))))) : null);

  // a leave waiting for approval: change the type, dates or reason (the approver sees the new ones)
  async function changeLeave(l) {
    const t = h('select', LEAVE_TYPES.map(x => h('option', x))), f = h('input', { type: 'date', value: l.from_date }), to = h('input', { type: 'date', value: l.to_date });
    const hd = h('input', { type: 'checkbox', checked: l.half_day === 'Yes', style: { width: 'auto' } }), r = h('input', { value: l.reason || '' });
    t.value = l.type;
    const ok = await modal(`Change ${l.leave_no}`, h('div.form-grid', h('label', 'Type', t), h('label', 'From', f), h('label', 'To', to),
      h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, hd, 'Half day'), h('label.span-2', 'Reason', r)),
    [{ label: 'Cancel', value: null }, { label: 'Save the change', cls: 'primary', action: () => api(`/hr/leave/${l.id}`, { method: 'PUT', body: { type: t.value, from_date: f.value, to_date: hd.checked || t.value.startsWith('Short leave') ? f.value : to.value, half_day: hd.checked ? 'Yes' : 'No', reason: r.value } }) }]);
    if (ok) { toast(`${l.leave_no} changed: still waiting for approval`); reload(); }
  }

  // leave requests this person approves (reporting manager / HR): approve or reject here
  const LA = me.leave_approvals || [];
  const decideLeave = (a, decision) => busy(async () => {
    let comments = '';
    if (decision === 'Rejected') {
      const why = h('input', { placeholder: 'Why (the person sees it)' });
      if (!await modal(`Reject ${a.leave_no} of ${a.employee}?`, h('label', 'Reason', why), [{ label: 'Back', value: false }, { label: 'Reject', cls: 'danger', value: true }])) return;
      comments = why.value;
    }
    try { await api(`/approvals/${a.id}/decide`, { method: 'POST', body: { decision, comments } }); toast(`${a.leave_no} ${decision.toLowerCase()}`); reload(); } catch (e) { fail(e); }
  });
  const approveCard = LA.length ? h('div.card', h('h2', `✅ Leave requests to approve (${LA.length})`), h('div.table-wrap', h('table.data',
    h('thead', h('tr', ['Who', 'Leave', 'Dates', 'Days', 'Reason', ''].map(x => h('th', x)))),
    h('tbody', LA.map(a => h('tr', h('td', h('b', a.employee), h('div.muted', { style: { fontSize: '11px' } }, `asked ${fmtDate(a.requested_at)}`)),
      h('td', a.type, h('div.muted', { style: { fontSize: '11px' } }, a.leave_no)),
      h('td.nowrap', `${fmtDate(a.from_date)}${a.to_date !== a.from_date ? ' – ' + fmtDate(a.to_date) : ''}${a.half_day === 'Yes' ? ' (half day)' : ''}`),
      h('td.num', a.days), h('td', a.reason || '', a.balance_note ? h('div.muted', { style: { fontSize: '11px' } }, a.balance_note) : null),
      h('td.nowrap', h('button.btn.small.primary', { onclick: decideLeave(a, 'Approved') }, '✔ Approve'), ' ', h('button.btn.small', { onclick: decideLeave(a, 'Rejected') }, '✖ Reject')))))))) : null;

  const month = h('div.card', h('h2', '📅 This month'), me.month.length ? h('table.data', h('thead', h('tr', ['Date', 'Status', 'In', 'Out', 'Hours'].map(x => h('th', x)))),
    h('tbody', me.month.map(d => h('tr', h('td.nowrap', fmtDate(d.date)), h('td', d.status, d.timing && !['On time', ''].includes(d.timing) ? h('div.muted', { style: { fontSize: '11px' } }, d.timing) : null, d.review === 'To review' ? h('span.muted', ' (HR checking)') : null), h('td', hm(d.check_in)), h('td', hm(d.check_out)), h('td.num', d.hours || ''))))) : h('p.muted', 'Nothing yet this month'));

  syncHalf();
  // the guide opens by itself until the person has clocked in a few times
  root.replaceChildren(h('div.page-head', h('h1', '🕘 My Attendance'), h('div.actions', h('a.btn.primary', { href: '#/my-work' }, '🗓️ Enter today’s work'))), card, approveCard, attendGuide({ open: me.month.filter(d => d.check_in).length < 3, app: !!app, every: R.pingMinutes }), sites, leave, month);
  if (working && !app) autoCheck();
  if (!a?.check_in && a?.status !== 'On Leave') findMe();
}
