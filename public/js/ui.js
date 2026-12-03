import { inr } from './calc.js';
import { hasFunction } from './schema.js';

export const state = { user: null, settings: {}, people: [] };

// Views pass optional children as `cond ? el : null`; make replaceChildren skip those like h() does
// instead of rendering the text "null".
const nativeReplace = Element.prototype.replaceChildren;
Element.prototype.replaceChildren = function (...kids) {
  return nativeReplace.apply(this, kids.flat(Infinity).filter(k => k != null && k !== false));
};

// ---------------------------------------------------------------- history: Back returns to the page (and tab) you came from
// Each history entry of the app carries its depth in history.state (kept across reloads and back / forward),
// so "‹ Back" knows whether there is an earlier screen of the CRM to go back to.
let lastDepth = null;
export const navDepth = () => history.state?.wiesplDepth ?? 0;
export function markNav() { // called by the router on every screen change
  if (history.state?.wiesplDepth == null) history.replaceState({ ...(history.state || {}), wiesplDepth: lastDepth == null ? 0 : lastDepth + 1 }, '');
  lastDepth = history.state.wiesplDepth;
}
// Back to the previous screen; the fallback (usually the list) only when this tab has no earlier CRM screen.
export function goBack(fallback) { if (navDepth() > 0) history.back(); else location.hash = fallback; }
// "‹ Back" button; without history it opens the fallback and says where (e.g. "‹ BOQs").
export function backLink(fallback, label = '‹ Back') {
  return h('a.btn.small', { href: fallback, onclick: e => {
    if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || navDepth() < 1) return; // new tab / no history: follow the link
    e.preventDefault(); history.back();
  } }, navDepth() > 0 ? '‹ Back' : label);
}
// Go to another screen in place of this one (a redirect), so Back does not land on the redirecting address again.
export function redirect(hash) { history.replaceState(history.state, '', hash); window.dispatchEvent(new HashChangeEvent('hashchange')); }
// Read / write the ?query of the current address without a new history entry and without redrawing the screen
// (tabs and filters, so that coming back to this entry shows the same tab).
export const hashParams = () => new URLSearchParams(location.hash.split('?')[1] || '');
export function setHashQuery(qs) {
  const base = location.hash.split('?')[0], next = qs ? `${base}?${qs}` : base;
  if (next !== location.hash) history.replaceState(history.state, '', next);
}
export function setHashParam(key, value) { const p = hashParams(); if (value) p.set(key, value); else p.delete(key); setHashQuery(p.toString()); }

// h('div.card#x', {onclick}, children...) - tiny element builder; strings are always text, never HTML.
export function h(tag, attrs, ...children) {
  const [, name = 'div', rest = ''] = tag.match(/^([a-z0-9]+)?(.*)$/i);
  const el = document.createElement(name);
  for (const part of rest.match(/[.#][^.#]+/g) || []) {
    if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
  }
  if (attrs != null && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { children.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = [el.className, v].filter(Boolean).join(' ');
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

// Logged out on My Attendance: the next sign-in opens it again (app.js).
export const state401 = { back: null };
export async function api(path, { method = 'GET', body, raw, signal } = {}) {
  const opts = { method, headers: {}, signal };
  if (raw) { opts.body = raw; opts.headers['Content-Type'] = 'application/octet-stream'; }
  else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  const res = await fetch('/api' + path, opts);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/login') { if (location.hash.startsWith('#/attend')) state401.back = location.hash; location.hash = '#/login'; window.dispatchEvent(new Event('logged-out')); }
  if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  return data;
}

let toastTimer;
export function toast(msg, isErr = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = 'toast'), isErr ? 5000 : 2500);
}
export const fail = e => toast(e.message || String(e), true);

// Run an async action from a button once at a time (double clicks, or holding Ctrl+S, must not save twice).
// How many such actions run now: the page must not reload itself (new version) in the middle of one, e.g. a clock-out.
export const running = { actions: 0 };
export function busy(fn) {
  let on = false;
  return async function (e) {
    if (on) return;
    on = true; running.actions++;
    const btn = e?.currentTarget instanceof HTMLButtonElement ? e.currentTarget : null;
    if (btn) btn.disabled = true;
    try { return await fn.apply(this, arguments); } catch (err) { fail(err); } finally { on = false; running.actions--; if (btn) btn.disabled = false; }
  };
}

export function modal(title, body, buttons = [], { wide = false } = {}) {
  return new Promise(resolve => {
    const close = v => { back.remove(); resolve(v); };
    const back = h('div.modal-back', { onclick: e => e.target === back && close(null) },
      h('div.modal' + (wide ? '.wide' : ''), h('h2', title), body,
        h('div.foot', buttons.map(b => h('button.btn' + (b.cls ? '.' + b.cls.trim().split(/\s+/).join('.') : ''), { type: 'button', onclick: async e => {
          if (!b.action) return close(b.value ?? null);
          const btn = e.currentTarget;
          if (btn.disabled) return;
          btn.disabled = true;
          try { const v = await b.action(); if (v !== false) close(v); } catch (err) { fail(err); } finally { btn.disabled = false; }
        } }, b.label)))));
    document.body.append(back);
    back.querySelector('input, select, textarea')?.focus();
  });
}
// Run a stock issue / dispatch; if it would take stock reserved for another project's Final BOQ, show which and
// let the user issue anyway (sent again with allowReserved). Returns null when cancelled.
// More than the project's BOQ: whoever may approve gives the reason and sends it anyway (null = cancelled; the error
// is thrown again when the user may not approve).
export async function overBoqReason(e) {
  if (!/^More than the project's BOQ/.test(e.message)) return undefined;
  const may = /Give the reason/.test(e.message);
  const why = h('textarea', { rows: 3, placeholder: 'Why the site needs more than the BOQ (e.g. route changed after site visit, client added a room …)' });
  const r = await modal('More than the project\'s BOQ', h('div', h('pre', { style: { whiteSpace: 'pre-wrap' } }, e.message.replace(/\n(Give the reason.*|The Projects head approves.*)$/, '')),
    may ? h('label', 'Reason (kept on the challan)', why) : h('p', 'The Projects head approves material above the BOQ. Ask them to dispatch it, or reduce the quantity.')),
  may ? [{ label: 'Cancel', value: null }, { label: 'Approve and send', cls: 'danger solid', action: () => { if (!why.value.trim()) throw new Error('Write the reason'); return why.value.trim(); } }] : [{ label: 'OK', value: null }]);
  return r || null;
}
// Material bought for another site: undefined = another error, null = cancelled, else the reason
export async function siteReason(e) {
  if (!/^Material bought for another site/.test(e.message)) return undefined;
  const why = h('textarea', { rows: 2, placeholder: 'e.g. urgent at this site; the other site gets new material on 10 Dec' });
  const r = await modal('Bought for another site', h('div.grid', h('pre', { style: { whiteSpace: 'pre-wrap' } }, e.message), h('label', 'Reason *', why)),
    [{ label: 'Cancel', value: null }, { label: 'Use it and tell them', cls: 'danger solid', action: () => { if (!why.value.trim()) throw new Error('Write the reason'); return why.value.trim(); } }]);
  return r || null;
}
export async function reservedRetry(call, body = {}) {
  try { return await call(body); } catch (e) {
    const site = await siteReason(e);
    if (site === null) return null;
    if (site) return reservedRetry(call, { ...body, site_reason: site });
    const why = await overBoqReason(e);
    if (why === null) return null;
    if (why) return reservedRetry(call, { ...body, force: true, overrun_reason: why });
    if (!/^Reserved for other projects/.test(e.message) || body.allowReserved) throw e;
    const ok = await modal('Stock reserved for other projects', h('pre', { style: { whiteSpace: 'pre-wrap' } }, e.message),
      [{ label: 'Cancel', value: false }, { label: 'Issue anyway', cls: 'danger solid', value: true }]);
    return ok ? reservedRetry(call, { ...body, allowReserved: true }) : null;
  }
}
export const confirmBox = (msg, label = 'Yes') =>
  modal('Please confirm', h('p', msg), [{ label: 'Cancel', value: false }, { label, cls: 'primary', value: true }]);

export const money = v => (v == null || v === '' ? '' : '₹ ' + inr(v));
export const fmtDate = s => {
  if (!s) return '';
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
};
export const today = () => new Date().toLocaleString('sv-SE').slice(0, 10);

const STATUS_TONE = {
  good: ['Won', 'Delivered', 'Approved', 'Paid', 'Completed', 'Received', 'Done', 'Closed', 'Resolved', 'Approved with Comments', 'Active', 'Yes', 'Final', 'Reviewed', 'Reserved', 'In stock', 'Accepted'],
  warn: ['Pending', 'Partly Dispatched', 'Pending Approval', 'In Process', 'Negotiation', 'Partially Paid', 'Partially Received', 'Submitted', 'In Progress', 'Waiting for Parts', 'Resubmit', 'On Hold', 'Open', 'High', 'Design Review', 'Changes needed', 'On order', 'In production', 'On hold', 'Partly accepted', 'Hold', 'Under investigation', 'Action in progress'],
  bad: ['Lost', 'Rejected', 'Cancelled', 'Regret', 'Critical', 'Overdue', 'Short', 'Short (no store item)', 'Late'],
  info: ['New', 'Quoted', 'Sent', 'Issued', 'In Execution', 'Draft', 'Dispatched', 'Make in-house', 'Released'],
};
export function badge(s) {
  if (!s) return '';
  const tone = Object.keys(STATUS_TONE).find(k => STATUS_TONE[k].includes(s)) || '';
  return h('span.badge' + (tone ? '.' + tone : ''), s);
}

// Display value of a field in lists / read-only views
export function display(f, row) {
  const v = row[f.key];
  switch (f.type) {
    case 'ref': return row[`${f.key}_label`] || '';
    case 'money': return v == null ? '' : inr(v);
    case 'date': return fmtDate(v);
    case 'select': return ['status', 'stage', 'priority', 'delivery_status'].includes(f.key) ? badge(v) : (v ?? '');
    case 'checks': return Array.isArray(v) ? v.join(', ') : (v ?? '');
    case 'number': return v == null ? '' : (Number.isInteger(v) ? v : Math.round(v * 100) / 100);
    default: return v ?? '';
  }
}

const refCache = new Map();
export async function refOptions(entity, force = false) {
  if (!force && refCache.has(entity)) return refCache.get(entity);
  const p = api(`/${entity}/options`);
  refCache.set(entity, p);
  p.catch(() => refCache.delete(entity));
  return p;
}
export const clearRefCache = entity => (entity ? refCache.delete(entity) : refCache.clear());

let dlCount = 0;
// Input widget for a schema field. Returns { el, get() }.
export function fieldInput(f, value, { readonly = false, onChange } = {}) {
  const ro = readonly || f.readonly || !!f.computed;
  const common = { name: f.key, readOnly: ro, required: !!f.required && !ro, onchange: onChange, oninput: onChange };
  let el, get;
  switch (f.type) {
    case 'textarea':
      el = h('textarea', { ...common, rows: f.rows || 3 }); el.value = value ?? ''; get = () => el.value; break;
    case 'checks': {
      // Several choices as tick boxes; saved as a list. An old single value not in the options is kept as a box too.
      const cur = Array.isArray(value) ? value : String(value ?? '').split(',').map(s => s.trim()).filter(Boolean);
      const opts = [...f.options, ...cur.filter(v => !f.options.includes(v))];
      const boxes = opts.map(o => h('input', { type: 'checkbox', value: o, checked: cur.includes(o), disabled: ro, onchange: onChange }));
      el = h('div.checks', { role: 'group', 'aria-label': f.label }, opts.map((o, i) => h('label.check', boxes[i], h('span', o))));
      get = () => boxes.filter(b => b.checked).map(b => b.value);
      el.setValue = v => { const want = Array.isArray(v) ? v : []; for (const b of boxes) b.checked = want.includes(b.value); };
      break;
    }
    case 'select': case 'yn': {
      const opts = f.type === 'yn' ? ['', 'Yes', 'No'] : f.options;
      el = h('select', { ...common, disabled: ro }, opts.map(o => h('option', { value: o }, f.optionLabels?.[o] || o || '—')));
      if (value != null && value !== '' && !opts.includes(value)) el.append(h('option', { value }, value));
      el.value = value ?? ''; get = () => el.value; break;
    }
    case 'ref': {
      // Searchable: type part of the name / number and pick from the list (vendors, projects, POs …).
      const id = 'dl-' + ++dlCount;
      let list = [], cur = value ?? null;
      const inp = h('input', { name: f.key, readOnly: ro, required: !!f.required && !ro, list: ro ? null : id, autocomplete: 'off', placeholder: ro ? '' : 'Type to search…' });
      const dl = h('datalist', { id });
      el = h('span.ref-input', inp, dl);
      const show = () => { inp.value = cur == null ? '' : (list.find(o => o.id === cur)?.label ?? ''); inp.classList.remove('invalid'); };
      refOptions(f.ref).then(l => { list = l; dl.replaceChildren(...l.map(o => h('option', { value: o.label }))); if (document.activeElement !== inp) show(); }).catch(fail);
      const resolve = () => {
        const t = inp.value.trim();
        if (!t) { cur = null; inp.classList.remove('invalid'); return; }
        const hit = list.find(o => o.label === t) || (() => { const m = list.filter(o => o.label.toLowerCase().includes(t.toLowerCase())); return m.length === 1 ? m[0] : null; })();
        if (hit) { cur = hit.id; inp.value = hit.label; inp.classList.remove('invalid'); } else { cur = null; inp.classList.add('invalid'); }
      };
      inp.addEventListener('change', () => { resolve(); onChange?.(); });
      inp.addEventListener('blur', resolve);
      get = () => cur;
      el.invalid = () => inp.value.trim() !== '' && cur == null;
      el.setValue = v => { cur = v == null || v === '' ? null : Number(v); show(); };
      el.style.display = 'contents';
      break;
    }
    case 'person': {
      // A drop-down of everyone (e.g. a task's Assigned To); without the right in f.pickRight only yourself.
      if (f.pick) {
        const me = state.user?.name;
        const all = f.pickRight && !hasFunction(state.user?.role, f.pickRight) ? state.people.filter(p => p.name === me) : state.people;
        const list = [...all];
        if (me && !list.some(p => p.name === me)) list.unshift({ name: me });
        if (value && !list.some(p => p.name === value)) list.push({ name: value });
        el = h('select', { ...common, disabled: !!ro }, list.map(p => h('option', { value: p.name }, p.name + (p.name === me ? ' (me)' : p.no_login ? ' (no CRM login)' : ''))));
        el.value = value || me || '';
        get = () => el.value;
        break;
      }
      const id = 'dl-' + ++dlCount;
      // CRM users plus the names used in the registers (e.g. Saurabh, Pratiksha, Ashwin/Jai)
      const names = [...new Set([...state.people.map(p => p.name), ...(f.suggest || [])])];
      el = h('span', h('input', { ...common, list: id, autocomplete: 'off' }), h('datalist', { id }, names.map(n => h('option', { value: n }))));
      const inp = el.firstChild; inp.value = value ?? ''; get = () => inp.value; el.style.display = 'contents'; break;
    }
    case 'number': case 'money':
      el = h('input', { ...common, type: 'number', step: 'any', inputmode: 'decimal', min: f.min, max: f.max }); el.value = value ?? ''; get = () => (el.value === '' ? null : Number(el.value)); break;
    case 'date':
      el = h('input', { ...common, type: 'date' }); el.value = value ?? ''; get = () => el.value || null; break;
    default: {
      if (f.suggest) {
        const id = 'dl-' + ++dlCount;
        el = h('span', h('input', { ...common, list: id }), h('datalist', { id }, f.suggest.map(s => h('option', { value: s }))));
        el.style.display = 'contents';
        el.firstChild.value = value ?? ''; get = () => el.firstChild.value;
      } else {
        el = h('input', { ...common, type: f.type === 'email' ? 'email' : f.type === 'tel' ? 'tel' : 'text', pattern: f.pattern, inputmode: f.pattern === '\\d{6}' ? 'numeric' : undefined, maxLength: f.pattern === '\\d{6}' ? 6 : undefined });
        el.value = value ?? ''; get = () => el.value;
      }
    }
  }
  return { el, get, set: v => (el.setValue ? el.setValue(v) : (el.value = v ?? '')), invalid: () => !!el.invalid?.() };
}

// Hover tooltip shared by charts
let tipEl;
export function tip(el, text) {
  el.addEventListener('mousemove', e => {
    tipEl ??= document.body.appendChild(h('div.tip'));
    tipEl.textContent = text; tipEl.style.display = 'block';
    tipEl.style.left = Math.min(e.clientX + 12, innerWidth - tipEl.offsetWidth - 8) + 'px';
    tipEl.style.top = e.clientY + 14 + 'px';
  });
  el.addEventListener('mouseleave', () => tipEl && (tipEl.style.display = 'none'));
}

export function download(url) {
  const a = h('a', { href: url, download: '' });
  document.body.append(a); a.click(); a.remove();
}

// ---------------------------------------------------------------- first-use hints (UI slice 4, 1 Dec 2026)
// Three short lines the first time a person opens a main screen: what you do here, the main button, where to look.
// "Got it" hides it for good on this device for this person.
const HINTS = {
  'stock-entry': ['Record material coming in (Inward / GRN) or going out (Outward, Transfer, Return) — one tab each.', 'Add the items, then 💾 Save draft; the slip changes the stock when the store posts it.', '🗂️ All movements shows every slip already posted.'],
  approvals: ['Everything waiting for your decision is under “Waiting for me”.', 'Open one, then ✔ Approve or ✖ Reject (say why when you reject).', 'You see only the approvals that concern you: yours, your step, or ones you decided.'],
  requisitions: ['Ask Purchase to buy material for a project or the store.', '+ New Requisition: choose the project, add the items, save, then send it for approval.', '⏳ Waiting for approval and ⚠ Needed-by passed show what is stuck.'],
  purchase_orders: ['Orders to vendors. Make them from an approved requisition (open it → make PO) so the items and project fill in.', 'Only date, vendor, project, delivery date and items are needed; charges and terms are under “More details”.', '⏳ Waiting for approval and ⚠ Delivery late show what to chase.'],
  challans: ['Material sent to a site or a vendor. Make it from the work order or BOQ (Dispatch selected) so the lines fill in.', 'The site engineer confirms what arrived; until then it stays “Dispatched”.', '🚚 Not confirmed by site shows what to chase.'],
  material_requests: ['Ask the store for material for a project or your department.', '+ New Material Request: add the items and quantities, then submit; the store issues it or sends it to Purchase.', '📦 Still open shows requests not fully issued.'],
  enquiries: ['Every client enquiry: who, which hospital, what they need.', '+ New Enquiry: fill the fields marked * — the rest can wait.', '📞 Follow-up due shows whom to call today.'],
  projects: ['Each order being executed: its work order, BOQ, Gantt, challans and meetings.', 'Open a project to see everything about it in one place.', 'Can’t find a screen? Type its name in “Find a screen” at the top of the menu.'],
};
export function firstUseHint(key) {
  const lines = HINTS[key];
  if (!lines) return null;
  const id = `hint:${key}:${state.user?.username || ''}`;
  try { if (localStorage.getItem(id)) return null; } catch { /* no storage: show it */ }
  const box = h('div.first-hint', { role: 'note' }, h('div.first-hint-body', h('b', '👋 First time here?'), h('ol', lines.map(l => h('li', l)))),
    h('button.btn.small', { type: 'button', onclick: () => { try { localStorage.setItem(id, '1'); } catch { /* fine */ } box.remove(); } }, 'Got it'));
  return box;
}
