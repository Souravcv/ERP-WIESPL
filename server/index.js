import express from 'express';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { db, migrate, getSettings, setSettings, audit, RESTORE_FILE, DATA_DIR } from './db.js';
import * as mail from './mail.js';
import * as stock from './stock.js';
import * as importer from './importer.js';
import * as dispatch from './dispatch.js';
import { seed } from './seed.js';
import {
  authenticate, requireRole, createSession, destroySession, verifyPassword, hashPassword, publicUser,
  loginAllowed, loginFailed, loginSucceeded, purgeExpiredSessions, userForLogin, plainName,
} from './auth.js';
import { listRows, getRow, insertRow, updateRow, deleteRow, canRemove, options, entityOr404, HttpError } from './crud.js';
import * as notify from './notify.js';
import { publicRouter, unfinishedLeads, briefFor } from './public.js';
import { newRoom, cleanBrief } from '../public/js/brief-fields.js';
import { cleanRecord } from '../public/js/otrecord.js';
import * as designDesk from './designdesk.js';
import * as itemLinks from './itemlinks.js';
import { migratePhotos, listPhotos, addPhoto, removePhoto } from './photos.js';
import * as sig from './signatures.js';
import { tx } from './db.js';
import { nextItemCode } from './hooks.js';
import * as wf from './workflows.js';
import * as bill from './servicebill.js';
import * as plan from './serviceplan.js';
import * as spdf from './servicepdf.js';
import { documentMailReady } from './mail.js';
import * as flow from './boqflow.js';
import { myTasks } from './tasks.js';
import * as pay from './payments.js';
import * as bankreco from './bankreco.js';
import * as recv from './receivables.js';
import * as sf from './storeflow.js';
import * as svc from './service.js';
import * as hr from './hr.js';
import * as wt from './worktasks.js';
import * as planner from './schedule.js';
import * as planning from './planning.js';
import * as lots from './lots.js';
import * as vend from './vendors.js';
import * as hrp from './hrpolicy.js';
import * as hrf from './hrfile.js';
import * as prod from './production.js';
import * as qa from './quality.js';
import * as qcp from './qcplans.js';
import * as ai from './ai.js';
import * as enq from './enquiries.js';
import * as perf from './performance.js';
import * as myWork from './mywork.js';
import * as overtime from './overtime.js';
import * as meetings from './meetings.js';
import * as journey from './journey.js';
import * as materials from './materials.js';
import * as projectStore from './projectstore.js';
import * as policies from './policies.js';
import * as iqc from './iqc.js';
import * as deptStore from './deptstore.js';
import * as siteMat from './sitematerial.js';
import * as challanCheck from './challancheck.js';
import * as scheduleXlsx from './scheduleexcel.js';
import * as tds from './tds.js';
import * as pofollow from './pofollow.js';
import * as news from './news.js';
import * as loginlog from './loginlog.js';
import { fastFiles, packJson } from './fast.js';
import * as business from './business.js';
import * as pcost from './projectcost.js';
import * as creports from './costreports.js';
import * as gate from './accountsgate.js';
import * as adv from './advances.js';
import * as mdweekly from './mdweekly.js';
const { draftRow } = sf;
import { exportEntity, importEnquiries } from './excel.js';
import { ENTITIES, canWrite, canView, canDelete, hasFunction, STOCK_SQL, WORKER_ROLES, MOVE_TYPES, isStockValueField, isStoreStockField, COST_ENTITIES, isCostKey } from '../public/js/schema.js';
import * as roles from './roles.js';
import { planFile, planReady, isCad, preparePlan, prepareMissingPlans } from './plans.js';
import { fyOf } from '../public/js/calc.js';
import { fillFamilies, setFamily, hingeFamily, familyList } from './families.js';
import * as reqTrack from './reqtrack.js';
import * as reminders from './reminders.js';
import * as webpush from './webpush.js';
import * as ductBoq from './ductboq.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

migrate();
pcost.migrateProjectCost();
gate.migrateAccountsGate();
wf.DECIDE.Dispatch = gate.decideDispatchApproval; // a held dispatch decided in Approvals
adv.migrateAdvances();
bill.migrateServiceBills();
ai.migrateAi();
ai.startEngine(); // the built-in AI engine (data/ai-engine), when it is there
seed();
roles.seedRoles();
journey.migrateJourneys();
dispatch.migrateProjectBoqs();
importer.fixPoNumbers();
lots.setupLots();
vend.setupVendors();
hrp.setupHrPolicy();
qcp.seedPlans();
hrf.setupHrFile();
enq.setupEnquiries();
importer.linkInwardPOs();
if (!db.prepare("SELECT 1 FROM settings WHERE key = 'reg_address_v2'").get()) {
  setSettings({ reg_address: 'Plot No.31, City S. No. 4415, Sr. No. 270, Dnyanaai, PCMC Link Road, Deoghar Society, Chinchwad, Pimpri Chinchwad, Pune, Maharashtra - 411033' });
  db.prepare("INSERT INTO settings (key, value) VALUES ('reg_address_v2', '\"1\"')").run();
}
// Once (owner, 3 Dec 2026): the website and phone on every print; a value changed by hand in Settings stays.
if (!db.prepare("SELECT 1 FROM settings WHERE key = 'company_contact_v1'").get()) {
  const s = getSettings();
  setSettings({ ...(s.phone === '+91-20-65100580' ? { phone: '+91-7276006580' } : {}), ...(s.website === 'www.modularot.co.in' ? { website: 'www.wiespl.com' } : {}) });
  db.prepare("INSERT INTO settings (key, value) VALUES ('company_contact_v1', '\"1\"')").run();
}
if (!db.prepare("SELECT 1 FROM settings WHERE key = 'company_email_v1'").get()) { // the same for the email
  if (getSettings().email === 'bgm.sdp@gmail.com') setSettings({ email: 'clientsupport@wiespl.com' });
  db.prepare("INSERT INTO settings (key, value) VALUES ('company_email_v1', '\"1\"')").run();
}
stock.repairPoReceipts();
fillFamilies();
hingeFamily();
sf.backfillLeadTimes();
purgeExpiredSessions();
notify.purgeOld();

const app = express();
app.disable('x-powered-by');
// Behind Render's proxy: real client IPs (login lock-out) and HTTPS detection (secure cookie).
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || 1);
app.use(express.json({ limit: '10mb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
app.use(fastFiles(path.join(__dirname, '..', 'public')));
// pictures may be kept for a day
app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html', setHeaders: (res, f) => { if (/\.(jpe?g|png|webp)$/.test(f)) res.setHeader('Cache-Control', 'public, max-age=86400'); } }));
// DWG reader (libredwg-web, WebAssembly) for the 3D plan viewer; runs in the browser
app.use('/vendor/libredwg', express.static(path.join(__dirname, '..', 'node_modules', '@mlightcad', 'libredwg-web'), { maxAge: '7d' }));

const api = express.Router();
api.use(packJson);
const wrap = fn => async (req, res, next) => {
  try { const out = await fn(req, res); if (out !== undefined && !res.headersSent) res.json(out); } catch (e) { next(e); }
};

// ---------------------------------------------------------------- auth
api.post('/login', wrap((req, res) => {
  const { username = '', password = '' } = req.body || {};
  const key = `${plainName(username)}|${req.ip}`;
  if (!loginAllowed(key)) throw new HttpError(429, 'Too many failed attempts. Try again in 15 minutes.');
  const u = userForLogin(username);
  if (!u || !verifyPassword(password, u.pass_hash)) { loginFailed(key); loginlog.recordLogin(req, res, 'failed', { username: String(username).trim(), id: u?.id, name: u?.name }); throw new HttpError(401, 'Wrong username or password'); }
  loginSucceeded(key);
  createSession(res, u.id);
  loginlog.recordLogin(req, res, 'login', u);
  audit(u.name, 'users', u.id, 'login');
  return { user: publicUser(u) };
}));
api.post('/logout', (req, res) => { const u = loginlog.sessionUser(req); if (u) loginlog.recordLogin(req, res, 'logout', u); destroySession(req, res); res.json({ ok: true }); });
// Client enquiry form (enquire.html): no login.
api.use('/public', publicRouter());

api.use(authenticate);

// Least-access roles (shop floor, site): only what is listed here and the modules their role is given; every other route
// is refused, also routes added later. /:entity/options: only for fields of the modules they see (their forms need the lists).
// 'site-expenses' (own vouchers & advance) and 'policies' (filtered by role) are in their menu too (22 Dec 2026: refused)
const WORKER_ROUTES = new Set(['me', 'people', 'notifications', 'my-tasks', 'reminders', 'push', 'performance', 'hr', 'logout', 'ai', 'version', 'my-visits', 'my-work', 'site-expenses', 'policies']);
// The pick lists a role's forms need: the modules it sees and every module their fields point to (labels only).
const pickable = (entity, role) => canView(entity, role) || Object.entries(ENTITIES).some(([k, e]) => canView(k, role)
  && e.fields.some(f => f.ref === entity || (f.itemRef && entity === 'items') || (f.columns || []).some(c => c.ref === entity)));
// Settings: printed documents and forms need the company, bank, PO and quotation text; limits, margins, HR rules and the
// client web form are for the Settings page (the admin); the bond text is printed from the employee.
const settingsFor = role => {
  const { web_mail_pass, ...all } = getSettings(); // the mail password goes in and never comes back out
  all.mail_ready = documentMailReady(); // can the CRM send documents by email itself
  if (role === 'admin') return { ...all, web_mail_pass_set: !!web_mail_pass };
  const out = Object.fromEntries(Object.entries(all).filter(([k]) => !/^(hr_|web_)|^(payment_approval_limit|expense_po_limit|bill_tolerance_pct|overdue_interest_pct|sales_margin_pct|service_margin_pct)$/.test(k)));
  if (canView('employees', role)) out.hr_bond_template = all.hr_bond_template;
  return out;
};
api.use((req, res, next) => {
  const role = req.user?.role;
  if (!WORKER_ROLES.includes(role)) return next();
  const [, seg, sub] = req.path.split('/');
  if (WORKER_ROUTES.has(seg)) return next();
  // a file of a policy sent to them (each file is checked against the record it belongs to)
  if (seg === 'files' && req.method === 'GET' && /^\d+$/.test(sub || '')) return next();
  // the item list is for picking materials: no prices or values
  if (seg === 'items' && canView('items', role)) {
    const send = res.json.bind(res);
    const clean = o => (Array.isArray(o) ? o.map(clean) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).filter(([k]) => !/rate|price|value|cost/i.test(k))) : o);
    res.json = body => send(clean(body));
    if (req.method !== 'GET') return res.status(403).json({ error: 'Your role does not have access to this' });
    return next();
  }
  if (ENTITIES[seg] && canView(seg, role)) return next();
  if (seg === 'attachments' && ENTITIES[sub] && canView(sub, role)) return next();
  if (seg === 'files') return next(); // /files/:id checks the module of the file
  if (req.method === 'GET' && sub === 'options' && ENTITIES[seg] && pickable(seg, role)) return next();
  res.status(403).json({ error: 'Your role does not have access to this' });
});

// Stock value: prices, rates and values of the store are for roles with the function "see_stock_value" (Roles & Permissions).
// Everyone else gets the same screens and the same quantities, with those figures left out of the answer.
// Store stock: without "see_store_stock" the store's screens and reports are closed and an item's stock is left out.
const STORE_SCREENS = new Set(['stock', 'dept-stores', 'project-store', 'lots', 'store']);
api.use((req, res, next) => {
  const role = req.user?.role;
  if (!role || hasFunction(role, 'see_store_stock')) return next();
  const [, seg, sub] = req.path.split('/');
  if (STORE_SCREENS.has(seg) || (seg === 'dashboard' && sub === 'store') || (seg === 'export' && /^stock/.test(sub || '')) || (seg === 'stock_moves' || seg === 'stock_drafts'))
    return res.status(403).json({ error: 'The store stock is not shown to your role' });
  const bomCheck = seg === 'boms' && req.path.endsWith('/stock-check'); // a BOQ's components: what the store holds for them
  if (req.method === 'GET' && (seg === 'items' || (seg === 'dashboard' && !sub) || bomCheck)) {
    const drop = seg === 'items' ? k => isStoreStockField('items', k) : bomCheck ? k => k === 'in_store' || k === 'free_stock' : k => k === 'low_stock' || k === 'stock_value';
    const send = res.json.bind(res);
    const strip = o => (Array.isArray(o) ? o.map(strip) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).filter(([k]) => !drop(k)).map(([k, x]) => [k, strip(x)])) : o);
    res.json = body => send(strip(body));
  }
  next();
});
const STOCK_VALUE_SEGS = new Set(['stock', 'items', 'stock_moves', 'lots', 'iqc', 'dashboard', 'stock_drafts', 'production', 'production_entries', 'projects']);
// the cost side (owner, 1 Dec 2026): purchase documents, costing, payables, PO tracker, business results; order margins
const COST_SEGS = new Set([...COST_ENTITIES, 'po-tracker', 'materials', 'payables', 'business', 'project-analysis', 'vendor-performance']);
const COST_DOCS = new Set(['Purchase Order', 'Payment', 'Expense', 'Vendor Bill', 'Debit Note']);
api.use((req, res, next) => {
  const role = req.user?.role;
  const [, seg, sub] = req.path.split('/');
  if (!role || hasFunction(role, 'see_stock_value')) return next();
  const strip = keep => { const send = res.json.bind(res); const walk = o => (Array.isArray(o) ? o.map(walk) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).filter(([k]) => keep(k, o)).map(([k, x]) => [k, walk(x)])) : o); res.json = body => send(walk(body)); };
  if (COST_SEGS.has(seg)) {
    if (req.method === 'GET') { strip(k => !isCostKey(k)); return next(); }
    // an edit made without seeing the amounts must not blank them: they are kept as saved
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      for (const k of Object.keys(req.body)) if (isCostKey(k)) delete req.body[k];
      if (Array.isArray(req.body.lines) && sub && /^\d+$/.test(sub) && COST_ENTITIES.has(seg)) {
        const old = (() => { try { return JSON.parse(db.prepare(`SELECT lines FROM ${seg} WHERE id = ?`).get(Number(sub))?.lines || '[]'); } catch { return []; } })();
        req.body.lines = req.body.lines.map((l, i) => ({ ...l, ...Object.fromEntries(Object.entries(old[i] || {}).filter(([k]) => isCostKey(k))) }));
      }
    }
    return next();
  }
  if (seg === 'sales_orders') {
    if (req.method === 'GET') strip(k => !isStockValueField('sales_orders', k));
    else if (req.body && typeof req.body === 'object') for (const k of Object.keys(req.body)) if (isStockValueField('sales_orders', k)) delete req.body[k];
    return next();
  }
  if (seg === 'approvals' && req.method === 'GET') { strip((k, o) => !(k === 'amount' && COST_DOCS.has(o.doc_type))); return next(); }
  if (seg === 'export' && COST_ENTITIES.has(sub)) return next(); // the Excel export leaves the hidden columns out itself
  if (!STOCK_VALUE_SEGS.has(seg)) return next();
  if (seg === 'items' && ['hsn-codes', 'next-code'].includes(sub)) return next();
  if (seg === 'production' && sub === 'pareto') return next(); // quality counts, not money
  // the home dashboard: only its store total; projects: only the material issued at store rates and the PO value
  const only = seg === 'dashboard' && sub !== 'store' ? k => k === 'stock_value' : seg === 'projects' ? k => isStockValueField('projects', k) : null;
  if (only && req.method === 'GET') {
    const send = res.json.bind(res);
    const strip = o => (Array.isArray(o) ? o.map(strip) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).filter(([k]) => !only(k)).map(([k, x]) => [k, strip(x)])) : o);
    res.json = body => send(strip(body));
    return next();
  }
  if (only) return next();
  if (req.method !== 'GET') {
    // an edit made without seeing the price must not blank it
    if (['items', 'stock_moves'].includes(seg) && req.body && typeof req.body === 'object') delete req.body.rate;
    return next();
  }
  const send = res.json.bind(res);
  const clean = o => (Array.isArray(o) ? o.map(clean) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).filter(([k]) => !/rate|price|value|cost/i.test(k)).map(([k, x]) => [k, clean(x)])) : o);
  res.json = body => send(clean(body));
  next();
});

// the running version (changes on every update): the screens reload themselves when it changes
const RUNNING = new Date().toISOString();
api.get('/version', (req, res) => res.json({ v: RUNNING }));
api.get('/me', wrap(req => {
  const r = roles.listRoles().find(x => x.name === req.user.role);
  // the company's settings (terms, bank details ...) are not for the least-access roles
  const settings = WORKER_ROLES.includes(req.user.role) ? { company_name: getSettings().company_name } : settingsFor(req.user.role);
  return { user: { ...publicUser(req.user), role_label: r?.label || req.user.role }, settings, perms: r?.perms || null };
}));
api.post('/me/password', wrap(req => {
  const { current, password } = req.body || {};
  // the same change sent again (a second box, a double tap): the new password is already the one saved
  if (!verifyPassword(current, req.user.pass_hash) && password && verifyPassword(password, req.user.pass_hash)) return { ok: true, already: true };
  if (!verifyPassword(current, req.user.pass_hash)) throw new HttpError(400, 'Current password is wrong');
  if (String(password) === String(current)) throw new HttpError(400, 'The new password must be different from the current one');
  if (!password || String(password).length < 8) throw new HttpError(400, 'New password must be at least 8 characters');
  db.prepare('UPDATE users SET pass_hash = ?, must_change = 0 WHERE id = ?').run(hashPassword(password), req.user.id);
  audit(req.user.name, 'users', req.user.id, 'password change');
  return { ok: true };
}));

// ---------------------------------------------------------------- pop-up notifications
api.get('/notifications', wrap(req => notify.listFor(req.user, req.query)));
api.post('/notifications/read', wrap(req => notify.markRead(req.user, req.body?.ids)));
// 📱 phone notifications (server/webpush.js): each person turns them on for their own phone
api.get('/push/key', wrap(() => webpush.publicKey()));
api.get('/push/status', wrap(req => webpush.status(req.user)));
api.post('/push/subscribe', wrap(req => webpush.subscribe(req.user, req.body)));
api.post('/push/unsubscribe', wrap(req => webpush.unsubscribe(req.user, req.body)));
api.post('/push/test', wrap(req => webpush.test(req.user)));
api.get('/web-leads', wrap(req => { if (!canView('enquiries', req.user.role)) throw new HttpError(403, 'No access'); return unfinishedLeads(); }));

// ---------------------------------------------------------------- users & settings (admin)
api.get('/users', requireRole(), wrap(() => db.prepare('SELECT * FROM users ORDER BY active DESC, name').all().map(publicUser)));
// Everyone who can be named on a record: CRM users, then employees (HR) who have no CRM login.
api.get('/people', wrap(() => {
  const users = db.prepare('SELECT name, role FROM users WHERE active = 1 ORDER BY name').all();
  const known = new Set(users.map(u => u.name.trim().toLowerCase()));
  const emps = db.prepare("SELECT name FROM employees WHERE COALESCE(status, 'Active') = 'Active' ORDER BY name").all().filter(e => !known.has(String(e.name).trim().toLowerCase())).map(e => ({ name: e.name, role: null, no_login: true }));
  return [...users, ...emps];
}));
api.post('/users', requireRole(), wrap(req => {
  const { username, name, role, email, phone, password } = req.body || {};
  if (!username || !name || !roles.roleExists(role)) throw new HttpError(400, 'Username, name and a valid role are required');
  if (!password || password.length < 8) throw new HttpError(400, 'Initial password must be at least 8 characters');
  if (db.prepare('SELECT 1 FROM users WHERE lower(username) = lower(?)').get(username)) throw new HttpError(409, 'Username already exists');
  const info = db.prepare('INSERT INTO users (username, name, role, email, phone, pass_hash, must_change) VALUES (?, ?, ?, ?, ?, ?, 1)')
    .run(username.trim(), name.trim(), role, email || null, phone || null, hashPassword(password));
  audit(req.user.name, 'users', Number(info.lastInsertRowid), 'create', username);
  return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid));
}));
api.put('/users/:id', requireRole(), wrap(req => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id));
  if (!u) throw new HttpError(404, 'User not found');
  const { name = u.name, role = u.role, email = u.email, phone = u.phone, active = !!u.active, password } = req.body || {};
  if (!roles.roleExists(role)) throw new HttpError(400, 'Invalid role');
  if (u.id === req.user.id && (role !== 'admin' || !active)) throw new HttpError(400, 'You cannot remove your own admin access');
  db.prepare('UPDATE users SET name = ?, role = ?, email = ?, phone = ?, active = ? WHERE id = ?').run(name, role, email, phone, active ? 1 : 0, u.id);
  if (password) {
    if (password.length < 8) throw new HttpError(400, 'Password must be at least 8 characters');
    db.prepare('UPDATE users SET pass_hash = ?, must_change = 1 WHERE id = ?').run(hashPassword(password), u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  }
  if (!active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  audit(req.user.name, 'users', u.id, 'update', `${role}${active ? '' : ' (disabled)'}${password ? ' + password reset' : ''}`);
  return publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(u.id));
}));
api.delete('/users/:id', requireRole(), wrap(req => {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id));
  if (!u) throw new HttpError(404, 'User not found');
  if (u.id === req.user.id) throw new HttpError(400, 'You cannot delete your own login');
  if (u.role === 'admin' && db.prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND active = 1 AND id <> ?").get(u.id).n === 0) throw new HttpError(400, 'This is the last administrator; make someone else admin first');
  // Records they made keep their name (created by / prepared by); only the login goes.
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  db.prepare('DELETE FROM notifications WHERE user_id = ?').run(u.id);
  db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
  audit(req.user.name, 'users', u.id, 'delete', `${u.username} (${u.name})`);
  return { ok: true };
}));
api.get('/settings', wrap(req => settingsFor(req.user.role)));
// company stamp and personal signatures (printed only where an approval was given)
sig.migrateSignatures();
const sendImage = (res, file) => { res.set('Cache-Control', 'private, max-age=300'); res.sendFile(file); };
// demo videos for the OR Screen on the Control Panels page: data/media/or/*.mp4 (not in git: copy the folder to each server)
const OR_MEDIA = path.join(DATA_DIR, 'media', 'or');
const MEDIA_NAME = /^[\w.-]+\.(mp4|webm)$/i;
api.get('/media/or', wrap(req => { if (!canView('enquiries', req.user.role)) throw new HttpError(403, 'No access'); try { return fs.readdirSync(OR_MEDIA).filter(f => MEDIA_NAME.test(f)).sort(); } catch { return []; } }));
api.get('/media/or/:name', (req, res) => {
  if (!canView('enquiries', req.user.role)) return res.status(403).json({ error: 'No access' });
  const name = String(req.params.name);
  if (!MEDIA_NAME.test(name) || !fs.existsSync(path.join(OR_MEDIA, name))) return res.status(404).json({ error: 'Not found' });
  res.set('Cache-Control', 'private, max-age=86400'); res.sendFile(path.join(OR_MEDIA, name));
});
api.get('/brand/stamp', (req, res, next) => { try { sendImage(res, sig.stampFile()); } catch (e) { next(e); } });
api.put('/brand/stamp', requireRole(), express.raw({ type: () => true, limit: '3mb' }), wrap(req => sig.saveStamp(req.body, req.user)));
api.delete('/brand/stamp', requireRole(), wrap(req => sig.removeStamp(req.user)));
api.get('/signatures', wrap(() => ({ stamp: sig.stampVersion(), people: sig.listSignatures() })));
api.get('/signatures/:id', (req, res, next) => { try { sendImage(res, sig.signatureFile(req.params.id)); } catch (e) { next(e); } });
api.put('/signatures/:id', express.raw({ type: () => true, limit: '3mb' }), wrap(req => sig.saveSignature(req.params.id === 'me' ? req.user.id : req.params.id, req.body, req.user)));
api.delete('/signatures/:id', wrap(req => sig.removeSignature(req.params.id === 'me' ? req.user.id : req.params.id, req.user)));
// real photos of each OT part, shown to clients on the enquiry form
migratePhotos();
api.get('/part-photos', requireRole(), wrap(() => listPhotos()));
api.post('/part-photos', requireRole(), express.raw({ type: () => true, limit: '9mb' }), wrap(req => addPhoto(String(req.query.part || ''), String(req.query.name || ''), String(req.query.caption || ''), req.body, req.user)));
api.delete('/part-photos/:id', requireRole(), wrap(req => removePhoto(req.params.id)));
api.put('/settings', requireRole(), wrap(req => { const { web_mail_pass_set, ...b } = req.body || {}; if (!b.web_mail_pass) delete b.web_mail_pass; setSettings(b); audit(req.user.name, 'settings', null, 'update', Object.keys(b).join(', ')); return settingsFor(req.user.role); }));
// Files sent with the automatic email to the client (data/email-attachments, not in git)
const MAIL_FILE_NAME = /^[^\\/:*?"<>|]+\.(pdf|docx?|pptx?|xlsx?|jpe?g|png)$/i;
const mailFileName = n => { const name = String(n || '').trim().slice(0, 120); if (!MAIL_FILE_NAME.test(name) || name.startsWith('.')) throw new HttpError(400, 'Allowed: PDF, Word, PowerPoint, Excel or images'); return name; };
api.get('/settings/mail-files', requireRole(), wrap(() => ({ files: mail.mailFiles(), missing: mail.mailProblems() })));
api.post('/settings/mail-files', requireRole(), express.raw({ type: () => true, limit: '15mb' }), wrap(req => { const name = mailFileName(req.query.name); fs.mkdirSync(mail.MAIL_FILES, { recursive: true }); fs.writeFileSync(path.join(mail.MAIL_FILES, name), req.body); audit(req.user.name, 'settings', null, 'update', `email attachment added: ${name}`); return { files: mail.mailFiles() }; }));
api.delete('/settings/mail-files/:name', requireRole(), wrap(req => { const name = mailFileName(req.params.name); fs.rmSync(path.join(mail.MAIL_FILES, name), { force: true }); audit(req.user.name, 'settings', null, 'update', `email attachment removed: ${name}`); return { files: mail.mailFiles() }; }));
// ---------------------------------------------------------------- WIESPL Assistant (AI on a WIESPL machine, server/ai.js)
// everyone may ask; it sees only the modules their role may see. Settings and the document library: admin only.
api.post('/ai/chat', (req, res, next) => ai.chat(req, res).catch(next));
// each person's own conversations (nobody else's, not even an admin's view)
api.get('/ai/conversations', wrap(req => ai.listConversations(req.user)));
api.get('/ai/conversations/:id', wrap(req => ai.getConversation(req.user, req.params.id)));
api.patch('/ai/conversations/:id', wrap(req => ai.renameConversation(req.user, req.params.id, req.body?.title)));
api.delete('/ai/conversations/:id', wrap(req => ai.deleteConversation(req.user, req.params.id)));
api.post('/ai/voice', express.raw({ type: () => true, limit: '25mb' }), wrap(req => ai.transcribe(req.body)));
// a PDF / Excel / CSV attached to one's own chat: any logged-in person, kept with their own user id only
api.post('/ai/attach', express.raw({ type: () => true, limit: '25mb' }), wrap(req => ai.attachFile(req.user, req.query.name, req.body)));
api.get('/ai/status', wrap(async req => { const s = await ai.status(); return req.user.role === 'admin' ? { ...s, indexing: ai.indexingNow() } : { ok: s.ok, chatModel: s.chatModel, voice: s.voice, error: s.error }; }));
api.put('/ai/settings', requireRole(), wrap(req => ai.saveAiConfig(req.body, req.user)));
api.post('/ai/reindex', requireRole(), wrap(req => ai.reindex(req.user)));
api.post('/ai/docs', requireRole(), express.raw({ type: () => true, limit: '60mb' }), wrap(req => ai.saveDoc(req.query.name, req.body, req.user)));
api.delete('/ai/docs/:name', requireRole(), wrap(req => ai.deleteDoc(req.params.name, req.user)));
api.post('/settings/mail-test', requireRole(), wrap(async req => { try { await mail.sendTestMail(req.body?.to); } catch (e) { throw new HttpError(400, `Email not sent: ${String(e.message).slice(0, 200)}`); } audit(req.user.name, 'settings', null, 'email', `test email to ${req.body.to}`); return { ok: true }; }));
// Document numbering: continue any series from your own number (challan book, Smart Store GRN / issue numbers …).
// fmt(n, fy) is the same format the numbering in hooks.js / stock.js uses; "used" is the highest number of this FY in the CRM.
const pfx = () => getSettings().quote_prefix || 'WIESPL';
const DOC_SERIES = [
  { key: 'stock_INWARD', label: 'GRN (Inward)', table: 'stock_moves', col: 'doc_no', where: "type = 'INWARD'", fmt: (n, fy) => `${n}/20${fy}` },
  { key: 'stock_OUTWARD', label: 'Issue Slip (Outward)', table: 'stock_moves', col: 'doc_no', where: "type = 'OUTWARD'", fmt: (n, fy) => `${n}/20${fy}` },
  { key: 'stock_TRANSFER', label: 'Material Transfer Note (MTN)', table: 'stock_moves', col: 'doc_no', where: "type = 'TRANSFER'", fmt: (n, fy) => `${n}/20${fy}` },
  { key: 'stock_RETURN', label: 'Return to Store', table: 'stock_moves', col: 'doc_no', where: "type = 'RETURN'", fmt: (n, fy) => `${n}/20${fy}` },
  { key: 'stock_SCRAP', label: 'Scrap', table: 'stock_moves', col: 'doc_no', where: "type = 'SCRAP'", fmt: (n, fy) => `${n}/20${fy}` },
  { key: 'challan', label: 'Delivery Challan', table: 'challans', col: 'challan_no', fmt: (n, fy) => `DC-${n}/20${fy}` },
  { key: 'tds', label: 'Technical Data Sheet (TDS)', table: 'tds_sheets', col: 'tds_no', fmt: (n, fy) => `TDS-${n}/20${fy}` },
  { key: 'challan_ret', label: 'Returnable Challan', table: 'challans', col: 'challan_no', fmt: (n, fy) => `RE-${n}/20${fy}` },
  { key: 'material_request', label: 'Material Request (to store)', table: 'material_requests', col: 'mr_no', fmt: (n, fy) => `MR-${n}/20${fy}` },
  { key: 'production', label: 'Production Entry', table: 'production_entries', col: 'entry_no', fmt: (n, fy) => `PRD-${n}/20${fy}` },
  { key: 'production_order', label: 'Production Order', table: 'production_orders', col: 'order_no', fmt: (n, fy) => `PRO-${n}/20${fy}` },
  { key: 'production_report', label: 'Daily Production Report', table: 'production_reports', col: 'report_no', fmt: (n, fy) => `DPR-${n}/20${fy}` },
  { key: 'qc_inspection', label: 'QC Inspection', table: 'qc_inspections', col: 'qc_no', fmt: (n, fy) => `QC-${n}/20${fy}` },
  { key: 'ncr', label: 'NCR / CAPA', table: 'ncrs', col: 'ncr_no', fmt: (n, fy) => `NCR-${n}/20${fy}` },
  { key: 'swo', label: 'Service Work Order', table: 'service_work_orders', col: 'swo_no', fmt: (n, fy) => `SW/${n}/20${fy}` },
  { key: 'service_report', label: 'Service Report', table: 'service_reports', col: 'report_no', fmt: (n, fy) => `SR-${n}/20${fy}` },
  { key: 'rca', label: 'Root Cause Analysis', table: 'rca_reports', col: 'rca_no', fmt: (n, fy) => `RCA-${n}/20${fy}` },
  { key: 'costing', label: 'Costing Sheet', table: 'costing_sheets', col: 'cs_no', fmt: (n, fy) => `CS-${n}/20${fy}` },
  { key: 'task', label: 'Task', table: 'work_tasks', col: 'task_no', fmt: (n, fy) => `TSK-${n}/20${fy}` },
  { key: 'leave', label: 'Leave Request', table: 'leave_requests', col: 'leave_no', fmt: (n, fy) => `LV-${n}/20${fy}` },
  { key: 'onboarding', label: 'Onboarding File', table: 'onboardings', col: 'onb_no', fmt: (n, fy) => `ONB-${n}/20${fy}` },
  { key: 'probation', label: 'Probation Review', table: 'probation_reviews', col: 'review_no', fmt: (n, fy) => `PRV-${n}/20${fy}` },
  { key: 'separation', label: 'Exit / Full & Final', table: 'separations', col: 'sep_no', fmt: (n, fy) => `EXIT-${n}/20${fy}` },
  { key: 'salary', label: 'Salary Revision', table: 'salaries', col: 'sal_no', fmt: (n, fy) => `SAL-${n}/20${fy}` },
  { key: 'requisition', label: 'Material Requisition', table: 'requisitions', col: 'req_no', fmt: (n, fy) => `REQ-${n}/20${fy}` },
  { key: 'po', label: 'Purchase Order', table: 'purchase_orders', col: 'po_no', fmt: (n, fy) => `${n}/20${fy}` },
  { key: 'so', label: 'Sales Order', table: 'sales_orders', col: 'so_no', fmt: (n, fy) => `${pfx()}/SO/${fy}/${n}` },
  { key: 'project', label: 'Project (internal code)', table: 'projects', col: 'code', fmt: (n, fy) => `PRJ/${fy}/${n}` },
  { key: 'boq', label: 'Work Order', table: 'boqs', col: 'boq_no', fmt: (n, fy) => `WO-${n}/20${fy}` },
  { key: 'bom', label: 'BOQ', table: 'boms', col: 'bom_no', fmt: (n, fy) => `BOQ-${n}/20${fy}` },
  { key: 'submittal', label: 'Material / Drawing Approval', table: 'material_approvals', col: 'submittal_no', fmt: (n, fy) => `MAS/${fy}/${n}` },
  { key: 'proforma', label: 'Proforma Invoice', table: 'invoices', col: 'invoice_no', fmt: (n, fy) => `PI/${fy}/${n}` },
  { key: 'invoice', label: 'Tax Invoice (running no. of normal and RA bills)', table: 'invoices', col: 'invoice_no', where: "type = 'Tax Invoice'", fmt: (n, fy) => `${/^\d+$/.test(n) ? Number(n) : n}/20${fy}` },
  { key: 'receipt', label: 'Customer Receipt', table: 'payments', col: 'receipt_no', fmt: (n, fy) => `RCT-${n}/20${fy}` },
  { key: 'credit_note', label: 'Credit Note', table: 'credit_notes', col: 'cn_no', fmt: (n, fy) => `CN-${n}/20${fy}` },
  { key: 'debit_note', label: 'Debit Note', table: 'debit_notes', col: 'dn_no', fmt: (n, fy) => `DN-${n}/20${fy}` },
  { key: 'payment', label: 'Vendor Payment', table: 'vendor_payments', col: 'payment_no', fmt: (n, fy) => `PAY-${n}/20${fy}` },
  { key: 'expense', label: 'Expense Voucher', table: 'expenses', col: 'voucher_no', fmt: (n, fy) => `EXP-${n}/20${fy}` },
  { key: 'service', label: 'Complaint (service ticket)', table: 'service_tickets', col: 'ticket_no', fmt: (n, fy) => `SRV/${fy}/${n}` },
];
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
function docSeries(fy) {
  return DOC_SERIES.map(s => {
    const last = db.prepare('SELECT seq FROM counters WHERE name = ? AND fy = ?').get(s.key, fy)?.seq || 0;
    const re = new RegExp('^' + reEsc(s.fmt('#N#', fy)).replace('#N#', '(\\d+)') + '$');
    const used = db.prepare(`SELECT ${s.col} n FROM ${s.table} WHERE ${s.col} IS NOT NULL${s.where ? ' AND ' + s.where : ''}`).all()
      .reduce((m, r) => Math.max(m, Number(String(r.n).trim().match(re)?.[1]) || 0), 0);
    const next = Math.max(last, used) + 1;
    return { key: s.key, label: s.label, fy, last, used, next, format: s.fmt('#', fy), used_no: used ? s.fmt(String(used).padStart(3, '0'), fy) : null, example: s.fmt(String(next).padStart(3, '0'), fy) };
  });
}
api.get('/admin/doc-numbers', requireRole(), wrap(req => docSeries(req.query.fy || fyOf())));
api.put('/admin/doc-numbers', requireRole(), wrap(req => {
  const fy = req.body?.fy || fyOf();
  const s = docSeries(fy).find(x => x.key === req.body?.key);
  if (!s) throw new HttpError(400, 'Unknown document series');
  const next = Number(req.body?.next);
  if (!Number.isInteger(next) || next < 1 || next > 999999) throw new HttpError(400, 'Enter a whole number, e.g. 1251');
  if (next <= s.used) throw new HttpError(400, `${s.used_no} is already used in the CRM, so the next number must be ${s.used + 1} or higher`);
  db.prepare('INSERT INTO counters (name, fy, seq) VALUES (?, ?, ?) ON CONFLICT(name, fy) DO UPDATE SET seq = excluded.seq').run(s.key, fy, next - 1);
  audit(req.user.name, 'settings', null, 'document number', `${s.label}: next ${s.format.replace('#', String(next).padStart(3, '0'))} (was ${s.example})`);
  return docSeries(fy).find(x => x.key === s.key);
}));
api.get('/audit', wrap(req => {
  if (!hasFunction(req.user.role, 'view_audit')) throw new HttpError(403, 'You do not have permission to see the activity log');
  const { entity, record_id } = req.query;
  if (entity && record_id) return db.prepare('SELECT * FROM audit WHERE entity = ? AND record_id = ? ORDER BY id DESC LIMIT 200').all(entity, Number(record_id));
  return db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 1000').all();
}));

// ---------------------------------------------------------------- dashboard
api.get('/dashboard', wrap(req => {
  if (!canView('enquiries', req.user.role)) throw new HttpError(403, 'No access to the sales dashboard');
  const sees = m => canView(m, req.user.role);
  const fy = req.query.fy || fyOf();
  const [a, b] = fy.split('-');
  const from = `20${a}-04-01`, to = `20${b}-03-31`;
  const today = new Date().toLocaleString('sv-SE').slice(0, 10);
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const all = (sql, ...p) => db.prepare(sql).all(...p);
  const enqCounts = all('SELECT status, COUNT(*) n FROM enquiries WHERE date BETWEEN ? AND ? GROUP BY status', from, to);
  const total = enqCounts.reduce((s, r) => s + r.n, 0);
  const won = enqCounts.find(r => r.status === 'Won')?.n || 0;
  const lost = enqCounts.filter(r => ['Lost', 'Regret'].includes(r.status)).reduce((s, r) => s + r.n, 0);
  // each tile and list only for those who may open that module (no value = the screen leaves the tile out)
  return {
    fy, from, to,
    kpi: {
      enquiries: total, won, lost, conversion: won + lost ? Math.round((won / (won + lost)) * 100) : null,
      open_quote_value: sees('quotations') ? one("SELECT COALESCE(SUM(grand_total),0) v FROM quotations WHERE status IN ('Approved','Sent','Pending Approval')").v : undefined,
      order_value: sees('sales_orders') ? one("SELECT COALESCE(SUM(order_value),0) v FROM sales_orders WHERE status <> 'Cancelled' AND date BETWEEN ? AND ?", from, to).v : undefined,
      receivable: sees('invoices') ? recv.ageing().totals.total : undefined,
      collected: sees('payments') ? one("SELECT COALESCE(SUM(amount),0) v FROM payments WHERE status = 'Received' AND date BETWEEN ? AND ?", from, to).v : undefined,
      active_projects: sees('projects') ? one("SELECT COUNT(*) n FROM projects WHERE status = 'Active'").n : undefined,
      open_tickets: sees('service_tickets') ? one("SELECT COUNT(*) n FROM service_tickets WHERE status NOT IN ('Resolved','Closed')").n : undefined,
      pending_approvals: sees('approvals') ? all("SELECT * FROM approvals WHERE status = 'Pending'").filter(a => wf.approvalVisible(a, req.user)).length : undefined,
      pending_material: sees('material_approvals') ? one("SELECT COUNT(*) n FROM material_approvals WHERE status IN ('Submitted','Resubmit')").n : undefined,
    },
    enquiry_status: enqCounts,
    monthly: all(`SELECT substr(e.date,1,7) month, COUNT(*) enquiries,
        SUM(CASE WHEN e.status = 'Won' THEN 1 ELSE 0 END) won
      FROM enquiries e WHERE e.date BETWEEN ? AND ? GROUP BY 1 ORDER BY 1`, from, to),
    by_person: all(`SELECT COALESCE(NULLIF(trim(enquiry_by),''),'(blank)') person, COUNT(*) n,
        SUM(CASE WHEN status = 'Won' THEN 1 ELSE 0 END) won FROM enquiries WHERE date BETWEEN ? AND ? GROUP BY 1 ORDER BY n DESC LIMIT 10`, from, to),
    // Type of Work is a list (JSON array; older rows plain text): each type counts once per enquiry.
    by_work: all(`SELECT COALESCE(NULLIF(trim(j.value),''),'(blank)') work, COUNT(*) n FROM enquiries e,
        json_each(CASE WHEN json_valid(e.type_of_work) AND json_type(e.type_of_work) = 'array' THEN e.type_of_work ELSE json_array(COALESCE(e.type_of_work, '')) END) j
        WHERE e.date BETWEEN ? AND ? GROUP BY 1 ORDER BY n DESC LIMIT 8`, from, to),
    followups_due: !sees('followups') ? [] : all(`SELECT 'enquiry' kind, id, enquiry_no ref, COALESCE(hospital_name, client_name, place) title, next_followup due, enquiry_by who, status
        FROM enquiries WHERE next_followup IS NOT NULL AND next_followup <= date(?, '+7 day') AND status NOT IN ('Won','Lost','Regret')
      UNION ALL
      SELECT 'followup', f.id, e.enquiry_no, f.notes, f.next_date, f.assigned_to, f.status
        FROM followups f LEFT JOIN enquiries e ON e.id = f.enquiry_id WHERE f.status = 'Open' AND f.next_date IS NOT NULL AND f.next_date <= date(?, '+7 day')
      ORDER BY due LIMIT 30`, today, today),
    approvals: !sees('approvals') ? [] : all("SELECT id, doc_type, doc_ref, stage, title, amount, requested_by, requested_at, also_by, decided_by, approver_role FROM approvals WHERE status = 'Pending' ORDER BY id DESC").filter(a => wf.approvalVisible(a, req.user)).slice(0, 20),
    low_stock: !sees('items') ? [] : all(`SELECT * FROM (SELECT t.id, t.code, t.name, t.uom, t.reorder_level, ${STOCK_SQL.replaceAll('{t}', 't')} AS stock
        FROM items t) WHERE reorder_level > 0 AND stock <= reorder_level ORDER BY name LIMIT 20`),
    stock_value: !sees('items') ? undefined : one(`SELECT COALESCE(SUM(v), 0) v FROM (SELECT ${STOCK_SQL.replaceAll('{t}', 't')} * COALESCE(t.rate, 0) AS v FROM items t)`).v,
    pending_po: sees('purchase_orders') ? one("SELECT COUNT(*) n FROM purchase_orders WHERE status IN ('Pending Approval')").n : undefined,
    pending_req: sees('requisitions') ? one("SELECT COUNT(*) n FROM requisitions WHERE status = 'Submitted'").n : undefined,
    projects: !sees('projects') ? [] : all("SELECT stage, COUNT(*) n FROM projects WHERE status = 'Active' GROUP BY stage"),
    recent: all('SELECT id, enquiry_no, date, hospital_name, client_name, place, type_of_work, status FROM enquiries ORDER BY id DESC LIMIT 8'),
    today,
  };
}));

// ---------------------------------------------------------------- workflow actions
const need = (entity) => (req, res, next) => canWrite(entity, req.user.role) ? next() : res.status(403).json({ error: 'You do not have permission for this action' });

api.post('/enquiries/:id/quotation', need('quotations'), wrap(req => wf.quotationFromEnquiry(req.params.id, req.user)));
// structured detailed-form data for the techno-commercial sheet
api.get('/enquiries/:id/brief-data', wrap(req => {
  if (!canView('enquiries', req.user.role)) throw new HttpError(403, 'No access');
  const b = db.prepare('SELECT data, submitted_at, submitted_by FROM design_briefs WHERE enquiry_id = ?').get(Number(req.params.id));
  let data = null; try { data = JSON.parse(b?.data || 'null'); } catch { /* none */ }
  return { data, submitted_at: b?.submitted_at || null, submitted_by: b?.submitted_by || null };
}));
api.post('/enquiries/:id/brief', need('enquiries'), wrap(req => { const e = db.prepare('SELECT id FROM enquiries WHERE id = ?').get(req.params.id); if (!e) throw new HttpError(404, 'Enquiry not found'); let d = {}; const l = db.prepare('SELECT data FROM web_leads WHERE enquiry_id = ?').get(e.id); try { d = JSON.parse(l?.data || '{}'); } catch { /* none */ } return { token: briefFor(e.id, d) }; }));
api.post('/quotations/:id/submit', need('quotations'), wrap(req => wf.submitForApproval('Quotation', req.params.id, req.user)));
api.post('/quotations/:id/revise', need('quotations'), wrap(req => wf.reviseQuotation(req.params.id, req.user)));
api.post('/quotations/:id/convert', need('sales_orders'), wrap(req => wf.convertToSalesOrder(req.params.id, req.body, req.user)));
api.post('/purchase_orders/:id/submit', need('purchase_orders'), wrap(req => wf.submitForApproval('Purchase Order', req.params.id, req.user)));
// TDS of a product: sent for approval (Design Head → GM → MD); the PO page asks which of its items still need one
api.post('/tds_sheets/:id/submit', need('tds_sheets'), wrap(req => wf.submitForApproval('TDS', req.params.id, req.user)));
api.get('/purchase_orders/:id/tds', wrap(req => { if (!canView('purchase_orders', req.user.role)) throw new HttpError(403, 'No access to purchase orders'); return tds.poTds(getRow('purchase_orders', req.params.id)); }));
api.post('/purchase_orders/:id/commercial', wrap(req => wf.poCommercial(req.params.id, req.body, req.user)));
// Accounts marks scheduled vendor payments as paid (also after the PO is approved and locked).
api.post('/purchase_orders/:id/payments', wrap(req => {
  if (!hasFunction(req.user.role, 'po_commercial')) throw new HttpError(403, 'Only commercial / accounts can update the payment schedule');
  if (!Array.isArray(req.body?.payment_schedule)) throw new HttpError(400, 'Send the payment schedule');
  return updateRow('purchase_orders', req.params.id, { payment_schedule: req.body.payment_schedule }, req.user, { system: true });
}));
// What the printed PO shows of its vendor (and the GST split needs): for everyone who sees the PO, also without the vendor master (no bank details).
api.get('/purchase_orders/:id/vendor', wrap(req => {
  if (!canView('purchase_orders', req.user.role)) throw new HttpError(403, 'No access');
  const po = getRow('purchase_orders', req.params.id);
  return db.prepare('SELECT name, address, city, state, pincode, gstin, emails, contact_person, phone FROM vendors WHERE id = ?').get(po.vendor_id) || {};
}));
// Terms of the vendor's last PO (and the vendor's contact), to start a new PO to the same vendor.
api.get('/purchase_orders/last-terms', wrap(req => {
  if (!canView('purchase_orders', req.user.role)) throw new HttpError(403, 'No access');
  const vid = Number(req.query.vendor_id);
  const v = db.prepare('SELECT contact_person, phone FROM vendors WHERE id = ?').get(vid);
  const po = db.prepare('SELECT * FROM purchase_orders WHERE vendor_id = ? AND id <> ? ORDER BY date DESC, id DESC LIMIT 1').get(vid, Number(req.query.exclude) || 0);
  const out = { vendor_contact: v?.contact_person || null, vendor_phone: v?.phone || null, from_po: po?.po_no || null };
  if (po) {
    for (const k of ['term_advance', 'term_balance', 'term_delivery', 'term_warranty', 'term_freight', 'term_validity', 'term_invoice', 'term_jurisdiction', 'terms', 'charges_gst']) out[k] = po[k];
    // the contact in the vendor master comes first; the last PO's is used while the master names nobody
    if (!v?.contact_person && po.vendor_contact) { out.vendor_contact = po.vendor_contact; out.vendor_phone = po.vendor_phone || out.vendor_phone; }
    out.vendor_phone ||= po.vendor_phone || null;
    // The pattern of the payment schedule (when / %), without this PO's dates and amounts.
    let sched = []; try { sched = JSON.parse(po.payment_schedule || '[]'); } catch { /* none */ }
    out.payment_schedule = sched.map(p => ({ trigger: p.trigger || 'Fixed date', days: p.days ?? null, description: p.description || '', percent: p.percent ?? null, amount: null, due_date: '', status: 'Due' }));
  }
  return out;
}));
// what happened to every requisition (server/reqtrack.js)
api.get('/req-track', wrap(req => reqTrack.track(req.user)));
api.get('/req-track/:id', wrap(req => reqTrack.trackOne(req.params.id, req.user)));
api.post('/req-track/:id/settle', wrap(req => reqTrack.settle(req.params.id, req.body, req.user)));
api.post('/requisitions/:id/submit', need('requisitions'), wrap(req => wf.submitForApproval(getRow('requisitions', req.params.id).small_purchase === 'Yes' ? 'Small Purchase' : 'Requisition', req.params.id, req.user)));
api.post('/requisitions/:id/convert', need('purchase_orders'), wrap(req => wf.requisitionToPO(req.params.id, req.body, req.user)));

// ---------------------------------------------------------------- work order BOQ & delivery challans
api.post('/boqs/upload', need('boqs'), express.raw({ type: () => true, limit: '60mb' }), wrap(async req => {
  const r = await dispatch.createBoqFromFile({ title: req.query.title, project_id: req.query.project_id, filename: req.query.name, mime: req.headers['x-file-type'] }, req.body, req.user);
  notify.notifyNew('boqs', r.boq, req.user);
  return r;
}));
api.post('/boqs/:id/import', need('boqs'), express.raw({ type: () => true, limit: '60mb' }), wrap(async req => {
  if (!req.body?.length) throw new HttpError(400, 'Upload the work order .xlsx');
  const r = await dispatch.importBoq(req.params.id, req.body, req.query.mode, req.user);
  roles.saveAttachment('boqs', req.params.id, { filename: req.query.name || 'Work order.xlsx', mime: req.headers['x-file-type'], note: 'Work order (imported)' }, req.body, req.user);
  return r;
}));
// Issuing stock reserved for another project's Final BOQ needs a confirmation (allowReserved).
function reservedCheck(body, lines, ctx) {
  if (body?.allowReserved || body?.site_reason) return;
  const msg = flow.reservedConflicts(lines, ctx);
  if (msg) throw Object.assign(new HttpError(409, msg), { code: 'RESERVED' });
}
// Material bought for one site, about to be used for another (or for no site): refused without a reason; returns what to record.
function siteCheck(body, lines, projectId) {
  const list = gate.siteConflicts(lines, projectId);
  if (list.length && !String(body?.site_reason || '').trim()) throw Object.assign(new HttpError(409, `Material bought for another site:\n${gate.conflictText(list)}\n\nGive the reason. The engineers of both sites, Purchase, Accounts and the GM are told.`), { code: 'SITE' });
  return list;
}
const projectOf = (table, id) => (id ? db.prepare(`SELECT project_id FROM ${table} WHERE id = ?`).get(Number(id))?.project_id : null) || null;
api.post('/boqs/:id/dispatch', need('challans'), wrap(req => {
  reservedCheck(req.body, req.body?.picks, { projectId: projectOf('boqs', req.params.id) });
  return dispatch.dispatchFromBoq(req.params.id, req.body, req.user);
}));
api.post('/boms/upload', need('boms'), express.raw({ type: () => true, limit: '60mb' }), wrap(async req => {
  const r = await dispatch.createBomFromFile({ client: req.query.client, project_id: req.query.project_id, work_order_id: req.query.work_order_id, filename: req.query.name, mime: req.headers['x-file-type'] }, req.body, req.user);
  notify.notifyNew('boms', r.bom, req.user);
  return r;
}));
api.post('/boms/:id/import', need('boms'), express.raw({ type: () => true, limit: '60mb' }), wrap(async req => {
  if (!req.body?.length) throw new HttpError(400, 'Upload the bill of material .xlsx');
  bomEditable(req.params.id, req.user);
  const r = await dispatch.importBom(req.params.id, req.body, req.query.mode, req.user);
  roles.saveAttachment('boms', req.params.id, { filename: req.query.name || 'Bill of material.xlsx', mime: req.headers['x-file-type'], note: 'Bill of material (imported)' }, req.body, req.user);
  return r;
}));
api.post('/boms/:id/dispatch', need('challans'), wrap(req => {
  reservedCheck(req.body, req.body?.picks, { projectId: projectOf('boms', req.params.id), bomId: req.params.id });
  return dispatch.dispatchFromBom(req.params.id, req.body, req.user);
}));
api.post('/challans/:id/dispatch', need('challans'), wrap(req => {
  const c = db.prepare('SELECT project_id, bom_id, lines, challan_no, ship_to FROM challans WHERE id = ?').get(Number(req.params.id));
  let moved = [];
  if (c) { let lines = []; try { lines = JSON.parse(c.lines || '[]'); } catch { /* none */ } moved = siteCheck(req.body, lines, c.project_id); reservedCheck(req.body, lines, { projectId: c.project_id, bomId: c.bom_id }); }
  return tx(() => { const r = dispatch.dispatchChallan(req.params.id, req.body, req.user); gate.recordDiversions(moved, { reason: String(req.body?.site_reason || '').trim(), toProject: c?.project_id, toText: String(c?.ship_to || '').split('\n')[0], doc: r.challan_no }, req.user); return r; });
}));

// ---------------------------------------------------------------- work order → BOQ → design review → Final → store check
// Components of a Final BOQ are locked; during design review only reviewers may change them.
function bomEditable(bomId, user) {
  const bom = db.prepare('SELECT bom_no, status, finalized_at FROM boms WHERE id = ?').get(Number(bomId));
  if (!bom) return;
  if (flow.isLocked(bom)) throw new HttpError(409, `${bom.bom_no} is Final and locked. Use “Reopen” (BOQ – make Final permission) to change it.`);
  if (bom.status === 'Design Review' && !hasFunction(user.role, 'boq_review')) throw new HttpError(403, `${bom.bom_no} is in design review; only reviewers can change its components`);
}
api.get('/my-tasks', wrap(req => myTasks(req.user, { everyone: req.query.everyone === '1' }))); // everyone: admins only
// ⏰ personal reminders: each person only their own (server/reminders.js checks the owner and the setting reminders_on)
api.get('/reminders', wrap(req => reminders.list(req.user)));
api.post('/reminders', wrap(req => reminders.add(req.body, req.user)));
api.put('/reminders/:id', wrap(req => reminders.change(req.params.id, req.body, req.user)));
api.delete('/reminders/:id', wrap(req => reminders.remove(req.params.id, req.user)));
api.post('/reminders/:id/notes', wrap(req => reminders.note(req.params.id, req.body, req.user)));
// ---------------------------------------------------------------- payables: payments, expenses, bills, reports
const PAY_DOC = { vendor_payments: 'Payment', expenses: 'Expense' };
for (const entity of Object.keys(PAY_DOC)) {
  api.post(`/${entity}/:id/submit`, need(entity), wrap(req => tx(() => { pay.prepareSubmit(entity, req.params.id, req.user); return wf.submitForApproval(PAY_DOC[entity], req.params.id, req.user); })));
  api.post(`/${entity}/:id/paid`, wrap(req => pay.markPaid(entity, req.params.id, req.body, req.user)));
  api.post(`/${entity}/:id/reverse`, wrap(req => pay.reverse(entity, req.params.id, req.body, req.user)));
}
api.get('/vendor_payments/:id/check', wrap(req => { payView(req); const r = getRow('vendor_payments', req.params.id); const c = pay.checkPayment(r); return { blockers: c.blockers, notes: c.notes, off_terms: c.offTerms, gm: pay.needsGm({ ...r, off_terms: c.offTerms ? 'Yes' : 'No' }), money: c.m }; }));
api.post('/vendor_bills/:id/override', wrap(req => pay.overrideBill(req.params.id, req.body, req.user)));
const payView = req => { if (!canView('vendor_payments', req.user.role)) throw new HttpError(403, 'No access to payments'); };
api.get('/payables', wrap(req => { payView(req); return pay.payables(req.query); }));
api.get('/vendor-ledger/:id', wrap(req => { payView(req); return pay.vendorLedger(req.params.id); }));
api.get('/payments-register', wrap(req => { payView(req); return pay.register(req.query); }));
const recoRight = req => { if (!hasFunction(req.user.role, 'pay_record')) throw new HttpError(403, 'Bank reconciliation is done by accounts (“mark as paid” permission)'); };
api.post('/bank-reco/preview', express.raw({ type: () => true, limit: '20mb' }), wrap(req => { recoRight(req); return bankreco.preview(req.body); }));
api.post('/bank-reco/confirm', wrap(req => { recoRight(req); return bankreco.confirm(req.body, req.user); }));
// ---------------------------------------------------------------- receivables: invoices, receipts, credit notes, reports
api.post('/invoices/:id/issue', need('invoices'), wrap(req => recv.issueInvoice(req.params.id, req.user, req.body)));
api.post('/invoices/:id/cancel', wrap(req => recv.cancelInvoice(req.params.id, req.body, req.user)));
api.post('/payments/:id/reverse', wrap(req => recv.reverseReceipt(req.params.id, req.body, req.user)));
api.post('/payments/:id/form16a', wrap(req => recv.form16aReceived(req.params.id, req.user)));
api.post('/credit_notes/:id/submit', need('credit_notes'), wrap(req => tx(() => { recv.prepareCreditNote(req.params.id, req.user); return wf.submitForApproval('Credit Note', req.params.id, req.user); })));
const arView = req => { if (!canView('invoices', req.user.role)) throw new HttpError(403, 'No access to invoices'); };
api.get('/receivables/ageing', wrap(req => { arView(req); return recv.ageing(req.query); }));
api.get('/receivables/credit/:id', wrap(req => { arView(req); return recv.creditStatus(req.params.id); }));
api.get('/customer-statement/:id', wrap(req => { arView(req); return recv.customerStatement(req.params.id, req.query); }));
api.get('/receipts-register', wrap(req => { arView(req); return recv.receiptsRegister(req.query); }));
// Project Planner (Gantt): the schedule worked out, saved from the grid, started from a template, baselined.
api.post('/dispatch_plans/:id/fill', need('dispatch_plans'), wrap(req => planning.fillPlan(req.params.id, req.body, req.user)));
api.post('/boqs/:id/departments', wrap(req => planning.setDepartments(req.params.id, req.body, req.user)));
// My Drafts: records this login created that are still Draft (or sent back as Rejected), in every module it can see.
api.get('/my-drafts', wrap(req => {
  const out = [];
  for (const [name, e] of Object.entries(ENTITIES)) {
    const sf = e.fields.find(f => f.key === e.statusField);
    if (!sf || !(sf.options || []).includes('Draft') || !canView(name, req.user.role) || name === 'schedule_baselines') continue;
    const who = name === 'stock_drafts' ? "COALESCE(t.prepared_by, t.created_by)" : 't.created_by';
    const label = e.display ? e.display.replaceAll('{t}', 't') : "'#' || t.id";
    const st = (sf.options || []).includes('Rejected') ? "('Draft', 'Rejected')" : "('Draft')";
    try {
      for (const r of db.prepare(`SELECT t.id, t.${e.statusField} status, t.created_at, t.updated_at, ${label} label FROM ${name} t WHERE t.${e.statusField} IN ${st} AND ${who} = ? ORDER BY COALESCE(t.updated_at, t.created_at) DESC LIMIT 100`).all(req.user.name))
        out.push({ entity: name, ...r });
    } catch { /* a module whose display needs other tables */ }
  }
  return out.sort((a, b) => String(b.updated_at || b.created_at).localeCompare(String(a.updated_at || a.created_at)));
}));
// Lot-wise stores, incoming inspection and the system health page.
const lotView = req => { if (!canView('stock_moves', req.user.role)) throw new HttpError(403, 'No access to stock'); };
api.get('/lots', wrap(req => { lotView(req); return lots.lotRegister(req.query); }));
api.get('/lots/consumption', wrap(req => { lotView(req); return lots.projectConsumption(req.query); }));
api.get('/lots/for-doc', wrap(req => { lotView(req); return lots.lotsForDoc(req.query.type, req.query.doc); }));
api.get('/lots/:item/:lot', wrap(req => { lotView(req); return lots.lotTrail(req.params.lot, req.params.item); }));
// IQC: the pending lines with their inspector (mine=1: only mine), the IQC report of a GRN, GRNs inspected lately
api.get('/iqc', wrap(req => iqc.pending(req.user, { mine: req.query.mine === '1' })));
api.get('/iqc/report', wrap(req => iqc.report(String(req.query.doc || ''), req.query.date || null, req.user)));
api.get('/iqc/recent', wrap(req => iqc.recent(req.user, req.query.days)));
api.post('/iqc', wrap(req => lots.inspect(req.body, req.user)));
api.get('/health', wrap(req => lots.health(req.user)));
// Vendor management
api.post('/vendors/:id/status', wrap(req => vend.setStatus(req.params.id, req.body, req.user)));
api.get('/vendors/:id/scores', wrap(req => { if (!canView('vendors', req.user.role)) throw new HttpError(403, 'No access'); return vend.suggestScores(req.params.id, req.query.from, req.query.to); }));
api.get('/vendor-performance', wrap(req => { if (!canView('vendors', req.user.role)) throw new HttpError(403, 'No access'); return vend.performance(req.query); }));
api.post('/vendor_evaluations/:id/fill', need('vendor_evaluations'), wrap(req => vend.fillEvaluation(req.params.id, req.user)));
api.post('/vendor_evaluations/:id/final', wrap(req => {
  if (!hasFunction(req.user.role, 'vendor_approve')) throw new HttpError(403, 'Only the Purchase Head / GM make an evaluation final');
  const e = getRow('vendor_evaluations', req.params.id);
  if (e.total == null) throw new HttpError(400, 'Fill in all eight scores first');
  return updateRow('vendor_evaluations', e.id, { status: 'Final', _finalising: true }, req.user, { system: true });
}));
api.get('/planner/portfolio', wrap(req => planner.portfolio(req.user)));
api.get('/projects/:id/schedule', wrap(req => planner.plannerData(req.params.id, req.user)));
// the schedule as a client-ready Excel (Master Gantt, milestones, zone-wise release, baseline vs current, checks)
api.get('/projects/:id/schedule/export', wrap(async (req, res) => {
  const { buffer, filename } = await scheduleXlsx.scheduleWorkbook(Number(req.params.id), req.user);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
  res.end(Buffer.from(buffer));
}));
api.put('/projects/:id/schedule', wrap(req => planner.saveSchedule(req.params.id, req.body, req.user)));
api.post('/projects/:id/schedule/template', wrap(req => planner.applyTemplate(req.params.id, req.body, req.user)));
api.post('/projects/:id/schedule/baseline', wrap(req => planner.requestBaseline(req.params.id, req.body, req.user)));
// Everything about one project's purchasing: POs (approval, received, billed, paid), vendors, requisitions, BOQs, store, sales.
api.get('/projects/:id/analysis', wrap(req => {
  if (!canView('projects', req.user.role) || !canView('purchase_orders', req.user.role)) throw new HttpError(403, 'No access');
  const project = getRow('projects', req.params.id);
  const LIVE = ['Cancelled', 'Rejected', 'Archived (old)'];
  // POs for several sites count with this project's share of their lines (by value).
  const shared = db.prepare(`SELECT DISTINCT p.id FROM purchase_orders p, json_each(p.lines) j
    WHERE COALESCE(p.project_id, 0) <> ? AND p.status <> 'Archived (old)' AND (json_extract(j.value, '$.project_id') = ?
      OR EXISTS (SELECT 1 FROM json_each(j.value, '$.split') s WHERE json_extract(s.value, '$.project_id') = ?))`).all(project.id, project.id, project.id).map(r => getRow('purchase_orders', r.id));
  const pos = [...listRows('purchase_orders', { project_id: project.id, limit: 5000 }).filter(p => p.status !== 'Archived (old)'), ...shared].map(p => {
    // Received = material in (GRN) at the PO rate incl. GST; advance at risk = paid beyond that.
    const m = pay.poMoney(p.id);
    const val = l => (Number(l.qty) || 0) * (Number(l.rate) || 0);
    const all = (p.lines || []).reduce((s, l) => s + val(l), 0);
    const mine = l => l.split?.length ? (Number(l.rate) || 0) * l.split.filter(x => Number(x.project_id) === project.id).reduce((a, x) => a + (Number(x.qty) || 0), 0) : Number(l.project_id) === project.id ? val(l) : 0;
    const share = p.project_id === project.id || !all ? 1 : (p.lines || []).reduce((s, l) => s + mine(l), 0) / all;
    const k = n => Math.round((Number(n) || 0) * share * 100) / 100;
    const next = (p.payment_schedule || []).filter(x => x.status !== 'Paid' && x.due_date).sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
    return { id: p.id, po_no: p.po_no + (share < 1 ? ` (${Math.round(share * 100)}% for this site)` : ''), date: p.date, vendor: p.vendor_id_label, status: p.status, stage: p.approval_stage, total: k(p.total),
      received_pct: p.total ? Math.min(100, Math.round(m.received_incl / p.total * 100)) : 0, received_value: k(m.received_incl), billed: k(m.billed), paid: k(m.paid),
      advance_at_risk: k(m.advance_at_risk), balance: LIVE.includes(p.status) ? 0 : k(p.balance), next_due: next ? { date: next.due_date, amount: k(next.amount), what: next.description } : null };
  });
  const live = pos.filter(p => !LIVE.includes(p.status));
  const approved = live.filter(p => !['Draft', 'Pending Approval'].includes(p.status));
  const sum = (rows, k) => Math.round(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0) * 100) / 100;
  const byVendor = {};
  for (const p of live) { const v = byVendor[p.vendor] ||= { vendor: p.vendor, pos: 0, value: 0, paid: 0 }; v.pos++; v.value += p.total; v.paid += p.paid; }
  const sales = recv.projectSales(project);
  return {
    project: { id: project.id, name: project.name, no: project.project_no || project.code, customer: project.customer_id_label, stage: project.stage, status: project.status, material_cost: project.material_cost || 0 },
    totals: { pos: live.length, value: sum(live, 'total'), approved_value: sum(approved, 'total'), pending: live.filter(p => p.status === 'Pending Approval').length,
      pending_value: sum(live.filter(p => p.status === 'Pending Approval'), 'total'), drafts: live.filter(p => p.status === 'Draft').length,
      received_value: sum(live, 'received_value'), billed: sum(live, 'billed'), paid: sum(live, 'paid'), to_pay: sum(approved, 'balance'), advance_at_risk: sum(live, 'advance_at_risk'),
      expenses: db.prepare("SELECT COALESCE(SUM(amount), 0) v FROM expenses WHERE project_id = ? AND status = 'Paid'").get(project.id).v,
      porter: db.prepare("SELECT COALESCE(SUM(porter_amount), 0) v FROM challans WHERE project_id = ? AND status IN ('Dispatched', 'Delivered')").get(project.id).v,
      due_now: sum(live.filter(p => p.next_due && p.next_due.date <= new Date().toLocaleString('sv-SE').slice(0, 10)), 'balance') },
    pos, vendors: Object.values(byVendor).sort((a, b) => b.value - a.value),
    requisitions: db.prepare("SELECT id, req_no, date, status, required_by FROM requisitions WHERE project_id = ? AND status NOT IN ('Closed', 'Rejected') ORDER BY id DESC").all(project.id),
    boms: listRows('boms', { project_id: project.id }).map(b => ({ id: b.id, bom_no: b.bom_no, client: b.client, status: b.status, lines: b.lines, procured: b.procured_lines, sent: b.sent_lines, progress: b.progress })),
    sales,
  };
}));
api.post('/sales_orders/:id/work-order', need('boqs'), wrap(req => flow.workOrderFromSalesOrder(req.params.id, req.user)));
api.get('/boqs/:id/bom-preview', wrap(req => { if (!canView('boms', req.user.role)) throw new HttpError(403, 'No access'); return flow.matchPreview(req.params.id); }));
api.post('/boqs/:id/generate-bom', need('boms'), wrap(req => flow.generateBom(req.params.id, req.body, req.user)));
api.get('/boqs/:id/order', wrap(req => { const wo = getRow('boqs', req.params.id); return { ...flow.orderOf(wo), needed: flow.needsAcceptance(wo) }; }));
api.post('/boqs/:id/sales-order', need('sales_orders'), wrap(req => flow.salesOrderFromWorkOrder(req.params.id, req.body, req.user)));
api.post('/boqs/:id/reimport', need('boqs'), wrap(req => dispatch.reimportBoq(req.params.id, req.user)));
// BOQ components ↔ store items: what each looks like in the store, and linking them (design, purchase, store)
const mayLinkItems = user => ['boms', 'purchase_orders', 'requisitions'].some(e => canWrite(e, user.role));
api.get('/boms/:id/item-matches', wrap(req => { if (!canView('boms', req.user.role)) throw new HttpError(403, 'No access to BOQs'); return flow.itemMatches(req.params.id, req.query.ids ? String(req.query.ids).split(',').map(Number) : null); }));
api.post('/boms/:id/link-items', wrap(req => { if (!mayLinkItems(req.user)) throw new HttpError(403, 'You cannot link BOQ components to store items'); if (req.body?.families && Object.keys(req.body.families).length) { if (!canWrite('boms', req.user.role)) throw new HttpError(403, 'You cannot change the components of this BOQ'); bomEditable(req.params.id, req.user); } return flow.linkItems(req.params.id, req.body?.links, req.user, req.body?.families); }));
// components with only an item family: production chooses the size
api.get('/boms/:id/sizes/:line', wrap(req => { if (!canView('boms', req.user.role)) throw new HttpError(403, 'No access to BOQs'); return flow.sizesOf(req.params.id, req.params.line, req.user); }));
api.post('/boms/:id/sizes/:line', wrap(req => { if (!canView('boms', req.user.role)) throw new HttpError(403, 'No access to BOQs'); return flow.chooseSizes(req.params.id, req.params.line, req.body, req.user); }));
// all BOQs and work orders at once: lines grouped by what they say, one store item per group
api.get('/item-links', wrap(req => { if (!canView('boms', req.user.role) && !canView('boqs', req.user.role)) throw new HttpError(403, 'No access to BOQs or work orders'); return itemLinks.groups({ doc: req.query.doc || null }); }));
api.get('/item-family-names', wrap(req => { if (!canView('boms', req.user.role) && !canView('items', req.user.role)) throw new HttpError(403, 'No access'); return familyList(); }));
api.post('/item-families', need('items'), wrap(req => setFamily(req.body, req.user)));
api.post('/item-links', wrap(req => { if (!mayLinkItems(req.user) && !canWrite('boqs', req.user.role)) throw new HttpError(403, 'You cannot link BOQ lines to store items'); return itemLinks.link(req.body?.links, req.user); }));
api.post('/boms/:id/copy-from', need('boms'), wrap(req => { bomEditable(req.params.id, req.user); return flow.copyFromBom(req.params.id, req.body, req.user); }));
api.post('/boms/:id/submit-review', need('boms'), wrap(req => flow.submitReview(req.params.id, req.user)));
api.post('/boms/:id/review', wrap(req => flow.reviewSection(req.params.id, req.body, req.user)));
api.post('/boms/:id/final', wrap(req => flow.makeFinal(req.params.id, req.body, req.user)));
api.post('/boms/:id/reopen', wrap(req => flow.reopen(req.params.id, req.body, req.user)));
api.get('/boms/:id/stock-check', wrap(req => { if (!canView('boms', req.user.role)) throw new HttpError(403, 'No access'); return { ...flow.stockCheck(req.params.id), reviews: flow.reviewsOf(getRow('boms', req.params.id)) }; }));
api.post('/boms/:id/requisition-shortage', need('requisitions'), wrap(req => {
  const r = flow.requisitionShortage(req.params.id, req.user);
  if (!r.requisition) throw new HttpError(400, 'Nothing to requisition: everything is reserved from stock or already on a requisition / PO');
  return r;
}));
api.post('/material_lists/import-preview', need('material_lists'), express.raw({ type: () => true, limit: '60mb' }), wrap(req => {
  if (!req.body?.length) throw new HttpError(400, 'Upload the bill of material .xlsx');
  return flow.importPreview(req.body);
}));
api.post('/material_lists/import', need('material_lists'), wrap(req => flow.importLists(req.body, req.user)));
api.get('/store/boq-check', wrap(req => { if (!canView('boms', req.user.role)) throw new HttpError(403, 'No access'); return flow.storeOverview(); }));
api.post('/challans/:id/porter', need('challans'), wrap(req => dispatch.setPorter(req.params.id, req.body, req.user)));
api.post('/challans/:id/deliver', need('challans'), wrap(req => dispatch.deliverChallan(req.params.id, req.body, req.user)));
// the material check after posting (server/challancheck.js); the project of stock lines set on its own
api.post('/challans/:id/checker', wrap(req => challanCheck.assignChecker(req.params.id, req.body, req.user)));
api.post('/challans/:id/check', wrap(req => challanCheck.checkChallan(req.params.id, req.body, req.user)));
api.post('/stock/set-project', need('stock_moves'), wrap(req => stock.setProject(req.body, req.user)));

// ---------------------------------------------------------------- store
// Outward and transfer slips go through a draft (below); the rest (GRN, return, scrap, adjustment) is saved at once.
api.post('/stock/entry', need('stock_moves'), wrap(req => {
  if (['OUTWARD', 'TRANSFER'].includes(req.body?.type)) throw new HttpError(400, 'Issue slips, dispatch challans and transfers are saved as a draft first; the store posts the draft');
  return postStockEntry(req.body, req.user);
}));
function postStockEntry(reqBody, user) {
  const moved = [];
  if (['OUTWARD', 'TRANSFER', 'SCRAP', 'JOB_OUT'].includes(reqBody?.type)) {
    gate.checkSlip(reqBody, user);
    const head = reqBody.project_id || projectOf('boms', reqBody.bom_id) || projectOf('boqs', reqBody.boq_id), by = new Map();
    for (const l of reqBody.lines || []) { const k = (reqBody.bom_id || reqBody.boq_id ? null : l.project_id) || head || null; by.set(k, [...(by.get(k) || []), l]); }
    for (const [projectId, ls] of by) moved.push([projectId, siteCheck(reqBody, ls, projectId)]);
  }
  return tx(() => {
    const r = postStockEntryNow(reqBody, user);
    for (const [toProject, list] of moved) gate.recordDiversions(list, { reason: String(reqBody.site_reason || '').trim(), toProject, toText: reqBody.issued_to || reqBody.to_location || '', doc: r.doc_no }, user);
    return r;
  });
}
function postStockEntryNow(reqBody, user) {
  const req = { body: reqBody, user };
  const body = { ...req.body, allowNegative: !!req.body?.allowNegative && hasFunction(req.user.role, 'allow_negative') };
  if (body.type === 'OUTWARD') stock.checkOutwardNo(body.doc_no); // another slip may have taken a typed number since the draft was saved
  if (['OUTWARD', 'TRANSFER', 'SCRAP', 'JOB_OUT'].includes(body.type)) {
    // a slip for several projects: each project's lines are checked against what is reserved for the others
    const head = body.project_id || projectOf('boms', body.bom_id) || projectOf('boqs', body.boq_id);
    const byProject = new Map();
    for (const l of body.lines || []) { const k = (body.bom_id || body.boq_id ? null : l.project_id) || head || null; byProject.set(k, [...(byProject.get(k) || []), l]); }
    for (const [projectId, ls] of byProject) reservedCheck(body, ls, { projectId, bomId: body.bom_id });
  }
  // Outward against a BOQ: the delivery challan is created automatically with the issue.
  const challanOk = () => { if (!canWrite('challans', req.user.role)) throw new HttpError(403, 'You do not have permission to create delivery challans'); };
  if (body.type === 'OUTWARD' && (body.boq_id || body.bom_id)) {
    challanOk();
    const r = body.bom_id ? dispatch.issueAgainstBom(body, req.user) : dispatch.issueAgainstBoq(body, req.user);
    return { doc_no: r.challan.challan_no, challan: r.challan, count: r.challan.lines.length, type: 'OUTWARD' };
  }
  // Outward / transfer with "also make a delivery challan": issue slip and challan are saved together.
  if (body.make_challan && ['OUTWARD', 'TRANSFER'].includes(body.type)) {
    challanOk();
    return tx(() => {
      const r = stock.stockEntry(body, req.user);
      return { ...r, challan: dispatch.challanForIssue(body, r, req.user) };
    });
  }
  const r = stock.stockEntry(body, req.user);
  // Lead time of each item received against a PO: PO date → GRN date.
  if (body.type === 'INWARD') for (const id of new Set((body.lines || []).map(l => Number(l.item_id)).filter(Boolean))) sf.refreshLeadTime(id);
  if (body.type === 'INWARD') for (const d of r.docs || [r]) iqc.notifyGrn(d.doc_no, body.date || new Date().toLocaleString('sv-SE').slice(0, 10), req.user); // the inspector of each material group
  return r;
}

// ---------------------------------------------------------------- material requests (anyone → store) and production
api.post('/material_requests/:id/submit', need('material_requests'), wrap(req => { const r = sf.submitMR(req.params.id, req.user); notify.notifyNew('material_requests', r, req.user); return r; }));
api.get('/material_requests/:id/stock', wrap(req => { if (!canView('material_requests', req.user.role)) throw new HttpError(403, 'No access'); return sf.mrStock(req.params.id); }));
// The store is the one who posts, so processing a request issues the material at once, with no draft to post afterwards.
api.post('/material_requests/:id/process', wrap(req => sf.processMR(req.params.id, req.body, req.user, d => postDraftNow(d, req.body, req.user))));
api.post('/material_requests/:id/reject', wrap(req => sf.rejectMR(req.params.id, req.body, req.user)));
api.post('/production_entries/:id/post', wrap(req => sf.postProduction(req.params.id, req.body, req.user)));
const prodView = req => { if (!canView('production_entries', req.user.role)) throw new HttpError(403, 'No access to production'); };
api.get('/production/stock', wrap(req => { prodView(req); return sf.productionStock(); }));
api.get('/production/daily', wrap(req => { prodView(req); return sf.dailyOutput(req.query); }));
// Production planning & daily review.
const planView = req => { if (!canView('production_orders', req.user.role)) throw new HttpError(403, 'No access to production orders'); };
// My work: everybody enters their own; who sees whose is decided in mywork.js
api.get('/my-work', wrap(req => myWork.myDay(req.user, req.query)));
api.get('/my-work/all', wrap(req => myWork.everyone(req.user, req.query)));
api.get('/my-work/photo/:file', wrap((req, res) => {
  const a = myWork.photoFile(req.user, req.params.file);
  res.setHeader('Content-Type', /^image\//.test(a.mime || '') ? a.mime : 'application/octet-stream');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.sendFile(a.full);
}));
api.post('/my-work', wrap(req => myWork.save(req.user, req.body)));
api.post('/my-work/:id/photo', express.raw({ type: () => true, limit: '25mb' }), wrap(req => myWork.addPhoto(req.user, req.params.id, { name: req.query.name, type: req.headers['x-file-type'] }, req.body)));
api.delete('/my-work/:id', wrap(req => myWork.remove(req.user, req.params.id)));
// Worker performance and Daily Team Work (what each person sees is decided in performance.js).
// project meetings: pending per project, live recording, points to fix, minutes → tasks
api.get('/meetings', wrap(req => meetings.list(req.user, req.query)));
api.post('/meetings', wrap(req => meetings.create(req.body, req.user)));
api.get('/meetings/:id', wrap(req => meetings.get(req.params.id, req.user)));
api.post('/meetings/:id/start', wrap(req => meetings.start(req.params.id, req.body, req.user)));
api.post('/meetings/:id/join', wrap(req => meetings.join(req.params.id, req.body, req.user)));
api.post('/meetings/:id/levels', wrap(req => meetings.levels(req.params.id, req.body, req.user)));
api.post('/meetings/:id/piece', express.raw({ type: () => true, limit: '20mb' }), wrap(req => meetings.piece(req.params.id, req.query, req.body, req.user)));
api.post('/meetings/:id/transcribe', wrap(req => meetings.retranscribe(req.params.id, req.user)));
api.post('/meetings/:id/points', wrap(req => meetings.savePoint(req.params.id, req.body, req.user)));
api.delete('/meetings/:id/points/:pid', wrap(req => meetings.removePoint(req.params.id, req.params.pid, req.user)));
api.post('/meetings/:id/end', wrap(req => meetings.end(req.params.id, req.user)));
api.put('/meetings/:id/minutes', wrap(req => meetings.saveMinutes(req.params.id, req.body, req.user)));
api.post('/meetings/:id/redraft', wrap(req => meetings.redraft(req.params.id, req.user)));
api.post('/meetings/:id/approve', wrap(req => meetings.approve(req.params.id, req.user)));
api.post('/meetings/:id/cancel', wrap(req => meetings.cancel(req.params.id, req.user)));
api.delete('/meetings/:id', wrap(req => meetings.remove(req.params.id, req.user)));
api.get('/performance', wrap(req => perf.report(req.user, req.query)));
api.get('/performance/ot-rules', wrap(req => overtime.getRules(req.user)));
api.put('/performance/ot-rules', wrap(req => overtime.saveRules(req.user, req.body)));
api.get('/performance/team', wrap(req => perf.team(req.user, req.query)));
api.post('/performance/team', wrap(req => perf.saveTeam(req.user, req.body)));
api.get('/production/board', wrap(req => { planView(req); return prod.board(); }));
api.get('/production/month', wrap(req => { planView(req); return prod.monthReview(req.query.month || undefined); }));
api.get('/production/day', wrap(req => { planView(req); return prod.dayReview(req.query.date || undefined); }));
api.get('/production/delays', wrap(req => { planView(req); return prod.delayAnalysis(req.query); }));
api.get('/production/fill-plan', wrap(req => { planView(req); return prod.fillPlan(req.query.month); }));
api.get('/production/suggest-day', wrap(req => { planView(req); return prod.suggestDay(req.query.date || undefined); }));
api.post('/production_orders/:id/act/:action', need('production_orders'), wrap(req => prod.orderAction(req.params.id, req.params.action, req.body, req.user)));
api.post('/production_plans/:id/submit', need('production_plans'), wrap(req => wf.submitForApproval('Production Plan', req.params.id, req.user)));
api.post('/production_plans/:id/act/:action', need('production_plans'), wrap(req => prod.planAction(req.params.id, req.params.action, req.user)));
api.post('/production_reports/:id/submit', need('production_reports'), wrap(req => prod.submitReport(req.params.id, req.user)));
api.get('/production/quality', wrap(req => { if (!canView('qc_inspections', req.user.role)) throw new HttpError(403, 'No access to quality'); return qa.qualityReview(req.query); }));
api.post('/qc_inspections/:id/done', need('qc_inspections'), wrap(req => qa.completeInspection(req.params.id, req.user)));
// the order journey: one per order, from the enquiry to the OT handover (server/journey.js)
// Material tracker per project: BOQ shortage → requisition → PO → received, with needed-by and promised dates
api.get('/materials/projects', wrap(req => materials.trackedProjects(req.user)));
// Store per project: needed / ordered / received / sent / in store / pending, with its slips, POs, challans (server/projectstore.js)
api.get('/project-store', wrap(req => projectStore.projectList(req.user)));
// Department stores: what each department / place got from the store, returned, used and holds (server/deptstore.js)
api.get('/dept-stores', wrap(req => deptStore.places(req.user)));
api.get('/dept-stores/:place', wrap(req => deptStore.placeDetail(String(req.params.place), req.user)));
api.post('/stock/dept-move', wrap(req => deptStore.deptMove(req.body, req.user)));
// Site material: sent → installed / returned / at site / wastage → unaccounted (server/sitematerial.js)
api.get('/site-material', wrap(req => siteMat.overview(req.user)));
api.get('/site-material/supervisors', wrap(req => siteMat.supervisors(req.user)));
api.get('/site-material/scrap-yard', wrap(req => siteMat.scrapYard(req.user)));
api.put('/site-material/allowances', wrap(req => siteMat.setAllowances(req.body, req.user)));
api.post('/site-material/challans/:id/receive', wrap(req => siteMat.receive(req.params.id, req.body, req.user)));
api.post('/site-material/photo/:entity/:id', express.raw({ type: () => true, limit: '25mb' }), wrap(req => siteMat.photo(req.params.entity, req.params.id, { ...req.query, type: req.headers['x-file-type'] }, req.body, req.user)));
api.get('/site-material/:id', wrap(req => siteMat.reconcile(req.params.id, req.user)));
api.post('/site-material/:id/installed', wrap(req => siteMat.setInstalled(req.params.id, req.body, req.user)));
api.post('/site-material/:id/use', wrap(req => siteMat.addUse(req.params.id, req.body, req.user)));
api.post('/site-material/:id/checks', wrap(req => siteMat.addCheck(req.params.id, req.body, req.user)));
api.post('/site-material/:id/sign', wrap(req => siteMat.sign(req.params.id, req.body, req.user)));
// Company policies: sent by the admin, read and confirmed by each person (server/policies.js)
api.get('/policies', wrap(req => policies.mine(req.user)));
api.post('/policies/:id/read', wrap(req => policies.markRead(Number(req.params.id), req.user)));
api.post('/company_policies/:id/send', wrap(req => policies.send(Number(req.params.id), req.body, req.user)));
api.get('/company_policies/:id/readers', wrap(req => policies.readers(Number(req.params.id), req.user)));
api.get('/project-store/:id', wrap(req => projectStore.projectStore(Number(req.params.id), req.user)));
api.get('/materials/:projectId', wrap(req => materials.projectMaterials(Number(req.params.projectId), req.user)));
api.put('/materials/po/:id/project', wrap(req => materials.linkPo(Number(req.params.id), req.body, req.user)));
api.put('/materials/po/:id/line/:line', wrap(req => materials.setLineDates(Number(req.params.id), req.params.line, req.body, req.user)));
// News: new hospitals all over India (leads), OT / hospital technology, rules — public feeds read by the server
api.get('/news', wrap(req => news.list(req.user, req.query)));
api.post('/news/refresh', wrap(async req => { if (req.user.role !== 'admin' && !canWrite('enquiries', req.user.role)) throw new HttpError(403, 'No access'); return news.refresh(req.user); }));
api.post('/news/:id/status', wrap(req => news.setStatus(req.params.id, req.body?.status, req.user)));
api.post('/news/:id/enquiry', wrap(req => news.makeEnquiry(req.params.id, req.user)));
api.get('/journeys', wrap(req => journey.list(req.user)));
api.get('/journeys/team', wrap(req => journey.team(req.user)));
api.get('/journeys/dashboard', wrap(req => journey.dashboard(req.user)));
api.get('/journeys/guide', wrap(req => journey.guide(req.user)));
api.put('/journeys/pilot', wrap(req => journey.setPilot(req.body, req.user)));
api.get('/journeys/:id', wrap(req => journey.view(Number(req.params.id), req.user)));
api.post('/journeys/:id/site-plan', wrap(req => journey.makeSitePlan(Number(req.params.id), req.body, req.user)));
api.post('/journeys/:id/steps/:step/files', express.raw({ type: () => true, limit: '200mb' }), wrap(req => journey.addFile(Number(req.params.id), req.params.step, { filename: req.query.name, mime: req.headers['x-file-type'], note: req.query.note }, req.body, req.user)));
api.post('/journeys/:id/steps/:step/approval', wrap(req => journey.submitStep(Number(req.params.id), req.params.step, req.body, req.user)));
api.post('/journeys/:id/steps/:step/give', wrap(req => journey.giveStep(Number(req.params.id), req.params.step, req.body, req.user)));
api.post('/journeys/:id/steps/:step', wrap(req => journey.setStep(Number(req.params.id), req.params.step, req.body, req.user)));
api.put('/journeys/:id/links', wrap(req => journey.setLinks(Number(req.params.id), req.body, req.user)));
api.get('/project-qc/:id', wrap(req => qcp.board(req.params.id, req.user)));
api.get('/project-qc/:id/file', wrap(req => qcp.file(req.params.id, req.user)));
api.post('/project-qc/:id/generate', need('project_qc'), wrap(req => qcp.generate(req.params.id, req.user)));
api.post('/project_qc/:id/complete', need('project_qc'), wrap(req => qcp.complete(req.params.id, req.user)));
api.post('/project_qc/:id/retest', need('project_qc'), wrap(req => qcp.retest(req.params.id, req.user)));
const qaView = req => { if (!canView('ncrs', req.user.role)) throw new HttpError(403, 'No access to NCRs'); };
api.get('/production/pareto', wrap(req => { qaView(req); return qa.paretoAnalysis(req.query); }));
api.get('/production/fmea', wrap(req => { qaView(req); return qa.fmeaRegister(); }));
api.get('/ncrs/:id/pareto', wrap(req => { qaView(req); return qa.ncrPareto(req.params.id); }));
api.get('/ncrs/:id/tasks', wrap(req => { qaView(req); return qa.capaTaskList(req.params.id); }));
api.post('/ncrs/:id/act/:action', need('ncrs'), wrap(req => qa.ncrAction(req.params.id, req.params.action, req.body, req.user)));
api.post('/production_reports/:id/reopen', need('production_reports'), wrap(req => prod.reopenReport(req.params.id, req.body, req.user)));

// ---------------------------------------------------------------- attendance (phone) and HR
// the proxy's own entry (the last one): the first entry of X-Forwarded-For is whatever the phone sent
const clientIp = loginlog.clientIp;
api.get('/hr/me', wrap(req => hr.myDay(req.user)));
// A clock-in / out that is refused, or fails on the phone, is kept with its reason (Admin → audit): "it did not work" can be looked up.
const clockTry = (action, user, fn) => { try { return fn(); } catch (e) { hr.clockProblem(user, action, e.message); throw e; } };
api.post('/hr/clock-problem', wrap(req => hr.clockProblem(req.user, req.body?.action, `on the phone: ${req.body?.message || ''}`)));
api.post('/hr/clock-in', wrap((req, res) => clockTry('clock in', req.user, () => hr.clockIn(req.user, req.body, clientIp(req), loginlog.deviceOf(req, res)))));
api.post('/hr/check', wrap(req => hr.check(req.user, req.body, clientIp(req))));
api.post('/hr/going-out', wrap(req => hr.goingOut(req.user, req.body, clientIp(req))));
api.post('/hr/back', wrap(req => hr.backAtSite(req.user, req.body, clientIp(req))));
api.post('/hr/clock-out', wrap(req => clockTry('clock out', req.user, () => hr.clockOut(req.user, req.body, clientIp(req)))));
api.post('/hr/leave', wrap(req => hr.applyLeave(req.user, req.body)));
api.put('/hr/leave/:id', wrap(req => hr.changeLeave(req.user, req.params.id, req.body)));
api.post('/hr/leave/:id/cancel', wrap(req => hr.cancelLeave(req.user, req.params.id)));
const hrView = req => { if (!canView('attendance', req.user.role)) throw new HttpError(403, 'No access to attendance'); };
api.get('/hr/locations', wrap(req => { if (!hasFunction(req.user.role, 'hr_manage')) throw new HttpError(403, 'Only HR, the GM and the administrator can see where people are'); return hr.liveLocations(); }));
api.get('/hr/today', wrap(req => { hrView(req); return hr.todayBoard(req.query.date || undefined); }));
api.get('/hr/month', wrap(req => { hrView(req); return hr.monthRegister(req.query.month); }));
api.get('/hr/people', wrap(req => { hrView(req); return hrf.peopleBoard(); }));
api.get('/hr/logins', need('employees'), wrap(() => hrf.loginChoices()));
const hrManage = req => { if (!hasFunction(req.user.role, 'hr_manage')) throw new HttpError(403, 'Only HR, the GM and the administrator can create logins'); };
// Sign-in / sign-out log and shared-phone warnings (buddy punching)
// one first password (typed by the administrator) for people who never signed in; must change it at the first sign-in
api.get('/hr/never-signed-in', requireRole(), wrap(req => ({ people: hrf.neverSignedIn(req.user) })));
api.post('/hr/first-password', requireRole(), wrap(req => hrf.firstPassword(req.body?.user_ids, req.body?.password, req.user)));
api.get('/hr/login-log', wrap(req => { if (!hasFunction(req.user.role, 'hr_manage')) throw new HttpError(403, 'Only HR, the GM and the administrator see the login log'); return loginlog.loginReport(req.query.days); }));
api.get('/hr/login-gaps', wrap(req => { hrManage(req); return hrf.loginGaps(req.user); }));
api.post('/hr/login-gaps', wrap(req => { hrManage(req); return hrf.createLogins(req.body?.people, req.user); }));
api.get('/hr/login-holders', wrap(req => { hrManage(req); return { people: hrf.loginHolders(req.user), allowed: req.user.role === 'admin' }; }));
api.post('/hr/login-reset', wrap(req => { hrManage(req); return hrf.resetLogins(req.body?.user_ids, req.user); }));
api.post('/leave_requests/:id/submit', need('leave_requests'), wrap(req => wf.submitForApproval('Leave', req.params.id, req.user)));
api.post('/probation_reviews/:id/submit', need('probation_reviews'), wrap(req => wf.submitForApproval('Confirmation', req.params.id, req.user)));
api.post('/separations/:id/act/:action', wrap(req => hrf.separationAction(req.params.id, req.params.action, req.body, req.user)));
// HR cancels a leave (also an approved one): its days are taken back from the register.
api.post('/leave_requests/:id/cancel', wrap(req => { if (!hasFunction(req.user.role, 'hr_manage') && !hasFunction(req.user.role, 'leave_approve')) throw new HttpError(403, 'Only HR cancels leave'); return updateRow('leave_requests', req.params.id, { status: 'Cancelled' }, req.user, { system: true }); }));
api.get('/hr/balances', wrap(req => { hrView(req); return hrp.balances(req.query.date || undefined); }));
api.get('/hr/attendance/:id/pings', wrap(req => { hrView(req); return hr.pingsOf(req.params.id); }));
api.post('/attendance/:id/review', wrap(req => hr.review(req.params.id, req.body, req.user)));

// ---------------------------------------------------------------- service and costing sheets
api.post('/service_work_orders/:id/to-store', wrap(req => svc.swoToStore(req.params.id, req.user)));
api.post('/amc_contracts/:id/proforma', wrap(req => svc.amcPI(req.params.id, req.user)));
// Service (owner, 25 Nov 2026): complete a report with the client's signature; the Service stock; a PI to the client.
api.post('/service_reports/:id/complete', wrap(req => svc.completeReport(req.params.id, req.body, req.user)));
api.get('/service/stock', wrap(req => svc.serviceStock(req.user)));
api.post('/invoices/:id/send-mail', wrap(req => svc.mailInvoice(req.params.id, req.body, req.user)));
api.post('/invoices/:id/sent', wrap(req => svc.markInvoiceSent(req.params.id, req.body, req.user)));
api.post('/costing_sheets/:id/to-quotation', wrap(req => svc.costingToQuotation(req.params.id, req.body?.quotation_id, req.user)));
api.post('/costing_sheets/:id/proforma', wrap(req => svc.costingPI(req.params.id, req.user)));
api.get('/costing_sheets/:id/selling', wrap(req => { if (!canView('costing_sheets', req.user.role)) throw new HttpError(403, 'No access'); return svc.sellingLines(getRow('costing_sheets', req.params.id)); }));
// Service planner, and the own visits of a person (who may have no other access to the Service module): server/serviceplan.js
api.get('/service-plan', wrap(req => plan.planBoard(req.user)));
api.post('/service-plan/assign', wrap(req => plan.assign(req.body, req.user)));
api.post('/service-plan/settle', wrap(req => plan.settle(req.body, req.user)));
api.post('/service-plan/make', wrap(req => plan.makePlan(req.body, req.user)));
api.get('/my-visits', wrap(req => plan.myVisits(req.user)));
api.get('/my-visits/stock', wrap(req => { const m = plan.myVisits(req.user); return m.rows.length || m.reports.length ? svc.serviceStock(req.user, true) : []; }));
api.post('/my-visits/start', wrap(req => plan.startReport(req.body, req.user)));
const REPORT_EDIT = ['date', 'time_in', 'hospital', 'call_type', 'complaint_from', 'contact_name', 'mobile', 'email', 'ot_no', 'ahu_capacity', 'ac_tr', 'odu_count', 'plc_sr', 'gsm_sr', 'problem', 'work_done', 'end_date', 'end_time', 'checklist', 'vfd_hz', 'hepa_pa', 'positive_pa',
  'ambient_c', 'readings', 'reading_start', 'reading_every', 'dampers', 'tests_done', 'particle_count', 'particle_result', 'result', 'next_action', 'revisit_date', 'material_used', 'balance', 'instrument'];
const ownOpen = req => { const r = plan.ownReport(req.params.id, req.user, true); if (r.status === 'Completed') throw new HttpError(409, 'This service report is signed: it cannot change'); return r; };
// what is printed at the top of a service report: a technician has no access to the settings
api.get('/my-visits/letterhead', wrap(() => { const s = getSettings(); return Object.fromEntries(['company_name', 'company_short', 'reg_address', 'works_address', 'phone', 'email', 'website', 'cin'].map(k => [k, s[k] || ''])); }));
api.get('/my-visits/report/:id', wrap(req => { const r = plan.ownReport(req.params.id, req.user); return { ...r, ots: r.amc_id ? getRow('amc_contracts', r.amc_id).ot_systems || [] : [], last: plan.lastBalance(r) }; }));
api.put('/my-visits/report/:id', wrap(req => { ownOpen(req); return updateRow('service_reports', req.params.id, Object.fromEntries(Object.entries(req.body || {}).filter(([k]) => REPORT_EDIT.includes(k))), req.user); }));
api.post('/my-visits/report/:id/complete', wrap(req => svc.completeReport(req.params.id, req.body, req.user)));
api.get('/my-visits/report/:id/photos', wrap(req => { plan.ownReport(req.params.id, req.user); return roles.listAttachments('service_reports', req.params.id); }));
api.post('/my-visits/report/:id/photos', express.raw({ type: () => true, limit: '40mb' }), wrap(req => {
  ownOpen(req);
  if (!/^image\//.test(String(req.headers['x-file-type'] || ''))) throw new HttpError(400, 'Choose a photo');
  return roles.saveAttachment('service_reports', req.params.id, { filename: req.query.name, mime: req.headers['x-file-type'], note: req.query.note }, req.body, req.user);
}));
const ownPhoto = req => { const a = roles.attachmentFile(req.params.photo); if (a.entity !== 'service_reports' || a.record_id !== Number(req.params.id)) throw new HttpError(404, 'File not found'); return a; };
api.get('/my-visits/report/:id/photos/:photo', wrap((req, res) => { plan.ownReport(req.params.id, req.user); const a = ownPhoto(req); if (!/^image\/(jpe?g|png|webp|gif)$/.test(a.mime || '')) throw new HttpError(404, 'Not a photo'); res.setHeader('Content-Type', a.mime); res.sendFile(a.full); }));
api.delete('/my-visits/report/:id/photos/:photo', wrap(req => { ownOpen(req); ownPhoto(req); roles.deleteAttachment(req.params.photo, req.user, false); return { ok: true }; }));
api.get('/my-visits/report/:id/pdf', wrap((req, res) => {
  const { pdf, lost, name } = spdf.reportPdf(plan.ownReport(req.params.id, req.user));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${req.query.save ? 'attachment' : 'inline'}; filename="${name}"`);
  if (lost) res.setHeader('X-Text-Left-Out', '1');
  res.end(pdf);
}));
api.post('/my-visits/report/:id/send-mail', wrap(req => spdf.mailReport(plan.ownReport(req.params.id, req.user, true), req.body, req.user)));
api.post('/my-visits/report/:id/sent', wrap(req => spdf.markReportSent(plan.ownReport(req.params.id, req.user, true), req.body, req.user)));
api.get('/service/price/:id', wrap(req => bill.itemPrice(req.params.id, req.user)));
api.get('/service_tickets/:id/bills', wrap(req => bill.ticketBills(req.params.id, req.user)));
api.post('/service_tickets/:id/bill', wrap(req => bill.saveBill(req.params.id, req.body, req.user)));
api.post('/invoices/:id/service-submit', wrap(req => bill.submitBill(req.params.id, req.user)));
api.get('/service/analysis', wrap(req => svc.serviceAnalysis(req.user)));
api.get('/dashboard/service', wrap(req => { if (!canView('service_tickets', req.user.role)) throw new HttpError(403, 'No access to service'); return svc.serviceDashboard(); }));

// ---------------------------------------------------------------- draft issue slips / dispatch challans / transfers
const storeView = req => { if (!canView('stock_moves', req.user.role)) throw new HttpError(403, 'No access to stock movements'); };
api.post('/items/:id/merge', need('items'), wrap(req => {
  if (!hasFunction(req.user.role, 'stock_post')) throw new HttpError(403, 'Only the store (people allowed to post stock) can merge items');
  return stock.mergeItems(req.params.id, req.body?.into, req.user);
}));
api.get('/stock/docs', wrap(req => { storeView(req); return stock.stockDocs(req.query); }));
api.get('/stock/doc', wrap(req => { storeView(req); return stock.stockDoc(req.query); }));
// item by item (Stock Movements "Item by item", Project Store movements): the same filters as the slips
api.get('/stock/lines', wrap(req => { storeView(req); return stock.stockDocLines(req.query, Math.min(Number(req.query.limit) || 1000, 5000)); }));
api.post('/stock/delete', wrap(req => {
  if (!canDelete('stock_moves', req.user.role)) throw new HttpError(403, 'Only people with full access to Stock Movements can delete them');
  return stock.deleteMoves(req.body?.ids, req.user);
}));
api.put('/stock/grn', need('stock_moves'), wrap(req => {
  if (!hasFunction(req.user.role, 'stock_post')) throw new HttpError(403, 'Only the store (people allowed to post stock) can change a GRN');
  return stock.editGrn({ ...req.body, allowNegative: !!req.body?.allowNegative && hasFunction(req.user.role, 'allow_negative') }, req.user);
}));
api.put('/stock/slip', need('stock_moves'), wrap(req => {
  if (req.body?.remove?.length && !canDelete('stock_moves', req.user.role)) throw new HttpError(403, 'Only people with full access to Stock Movements can remove lines');
  return stock.editSlip({ ...req.body, allowNegative: !!req.body?.allowNegative && hasFunction(req.user.role, 'allow_negative') }, req.user);
}));
api.post('/purchase_orders/:id/revise', need('purchase_orders'), wrap(req => wf.revisePO(req.params.id, req.user)));
api.post('/stock/drafts', need('stock_moves'), wrap(req => insertRow('stock_drafts', { ...draftRow(req.body), status: 'Draft', prepared_by: req.user.name }, req.user, { system: true })));
api.put('/stock/drafts/:id', need('stock_moves'), wrap(req => {
  const d = getRow('stock_drafts', req.params.id);
  if (d.status !== 'Draft') throw new HttpError(409, `This slip is already ${d.status}`);
  return updateRow('stock_drafts', d.id, draftRow(req.body), req.user, { system: true });
}));
api.post('/stock/drafts/:id/post', wrap(req => {
  if (!hasFunction(req.user.role, 'stock_post')) throw new HttpError(403, 'Posting issue slips / transfers is done by the store (Roles & Permissions → “Post draft issue slips …”)');
  const d = getRow('stock_drafts', req.params.id);
  if (d.status !== 'Draft') throw new HttpError(409, `This slip is already ${d.status}`);
  return tx(() => postDraftNow(d, req.body, req.user));
}));
function postDraftNow(d, opts, user) {
  const p = d.payload || {};
  const r = postStockEntry({ ...p, date: opts?.date || p.date, allowNegative: !!opts?.allowNegative, allowReserved: !!opts?.allowReserved, site_reason: opts?.site_reason || null, force: !!opts?.force || p.force, overrun_reason: opts?.overrun_reason || p.overrun_reason }, user);
  updateRow('stock_drafts', d.id, { status: 'Posted', doc_no: r.doc_no, challan_id: r.challan?.id || null, posted_by: `${user.name} (${new Date().toLocaleString('sv-SE').slice(0, 16)})` }, user, { system: true });
  return { ...r, draft_id: d.id };
}
api.post('/stock/drafts/:id/cancel', need('stock_moves'), wrap(req => {
  const d = getRow('stock_drafts', req.params.id);
  if (d.status !== 'Draft') throw new HttpError(409, `This slip is already ${d.status}`);
  return updateRow('stock_drafts', d.id, { status: 'Cancelled' }, req.user, { system: true });
}));
const itemView = req => { if (!canView('items', req.user.role)) throw new HttpError(403, 'No access to the store'); };
api.get('/stock/available/:itemId', wrap(req => { itemView(req); return { stock: stock.stockOf(Number(req.params.itemId)) }; }));
api.get('/stock/summary', wrap(req => { itemView(req); return stock.stockSummary(req.query); }));
api.get('/stock/min-levels', wrap(req => { itemView(req); return stock.minLevels(); }));
api.post('/stock/min-levels', need('items'), wrap(req => stock.setMinLevels(req.body, req.user)));
// MD view: business results (profit per project, monthly P&L, cash). Only with "see business results".
const needBusiness = req => { if (!hasFunction(req.user.role, 'see_business')) throw new HttpError(403, 'Business results are for the MD (Roles: see business results)'); };
api.get('/business/overview', wrap(req => { needBusiness(req); return business.overview({ fy: req.query.fy }); }));
api.get('/business/projects', wrap(req => { needBusiness(req); return business.projects({ all: req.query.all === '1' }); }));
// Project costing: budget, actual cost and profit per project (rights and the on / off switch are checked in projectcost.js)
api.get('/project-cost', wrap(req => creports.allProjects(req.query, req.user)));
const sendXlsx = (res, x) => { res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(x.name)}`); res.end(Buffer.from(x.buffer)); };
api.get('/project-cost/excel', wrap(async (req, res) => sendXlsx(res, await creports.workbook(null, req.query, req.user))));
api.put('/project-cost/alerts', wrap(req => creports.saveAlertRules(req.body, req.user)));
api.get('/project-cost/:id/excel', wrap(async (req, res) => sendXlsx(res, await creports.workbook(req.params.id, req.query, req.user))));
api.post('/project-cost/:id/approve', wrap(req => pcost.approveBudget(req.params.id, req.user)));
api.get('/po-links', wrap(req => creports.poNames(req.user)));
api.post('/po-links', wrap(req => creports.linkPos(req.body, req.user)));
api.get('/accounts-desk', wrap(req => gate.desk(req.user)));
api.put('/accounts-desk/:id/advance', wrap(req => gate.setAdvance(req.params.id, req.body, req.user)));
api.post('/accounts-desk/:id/release', wrap(req => gate.release(req.params.id, req.body, req.user)));
api.post('/accounts-desk/dispatch/:id', wrap(req => gate.decideDispatch(req.params.id, req.body, req.user)));
api.get('/invoices/:id/ready', wrap(req => { if (!canView('invoices', req.user.role)) throw new HttpError(403, 'No access to invoices'); return gate.invoiceReady(req.params.id); }));
api.put('/project-cost/switch', wrap(req => pcost.setSwitch(!!req.body?.on, req.user)));
api.get('/project-cost/:id', wrap(req => { const c = pcost.view(req.params.id, req.user); return { ...c, alerts: creports.alertsOf(c).map(a => a.text) }; }));
api.put('/project-cost/:id/budget', wrap(req => pcost.saveBudget(req.params.id, req.body, req.user)));
api.put('/expenses/:id/gst', wrap(req => pcost.setExpenseGst(req.params.id, req.body, req.user)));
api.get('/site-expenses', wrap(req => pcost.siteExpenses(req.user)));
api.get('/advances', wrap(req => adv.people(req.user)));
api.get('/advances/sheet', wrap(req => adv.personSheet(String(req.query.person || req.user.name), req.user)));
api.post('/advances', wrap(req => adv.give(req.body, req.user)));
api.post('/site-expenses', wrap(req => pcost.addSiteExpense(req.body, req.user)));
api.get('/site-expenses/photo/:id', wrap((req, res) => { const a = roles.attachmentFile(pcost.siteExpensePhoto(req.params.id, req.user)); res.setHeader('Content-Type', a.mime); res.sendFile(a.full); }));
api.get('/business/unlinked', wrap(req => { needBusiness(req); return business.unlinked(); }));
// the MD's weekly summary; who it is emailed to is for the MD and admin only
const needWeeklyMail = req => { needBusiness(req); if (!mdweekly.mayMail(req.user)) throw new HttpError(403, 'Only the MD or an admin sets the weekly email'); };
api.get('/business/weekly', wrap(req => { needBusiness(req); return mdweekly.view(String(req.query.week || ''), req.user); }));
api.post('/business/weekly/refresh', wrap(req => { needBusiness(req); return mdweekly.refresh(req.user); }));
api.put('/business/weekly/mail', wrap(req => { needWeeklyMail(req); return mdweekly.setMail(req.body, req.user); }));
api.post('/business/weekly/send', wrap(req => { needWeeklyMail(req); return mdweekly.sendNow(req.body, req.user); }));
api.post('/business/link', wrap(req => { needBusiness(req); if (!canWrite('stock_moves', req.user.role) && !canWrite('projects', req.user.role)) throw new HttpError(403, 'You cannot change store issues or projects'); return business.link(req.body, req.user); }));
api.get('/dashboard/accounts', wrap(req => { if (!canView('invoices', req.user.role) && !hasFunction(req.user.role, 'po_commercial')) throw new HttpError(403, 'No access to accounts'); return stock.accountsDashboard(); }));
api.post('/products/import-boq', need('products'), express.raw({ type: () => true, limit: '30mb' }), wrap(req => importer.importProductBoq(req.body, req.query.set, req.user)));
api.get('/dashboard/store', wrap(req => { if (!canView('items', req.user.role)) throw new HttpError(403, 'No access to the store'); return stock.storeDashboard(req.query); }));
// HSN codes in the item master, to choose on challan lines (with the items that use each)
api.get('/items/hsn-codes', wrap(req => {
  if (!canView('items', req.user.role) && !canWrite('challans', req.user.role)) throw new HttpError(403, 'No access to the store');
  // the item master first; then codes already typed on PO and challan lines
  const out = new Map();
  for (const r of db.prepare("SELECT TRIM(hsn) value, COUNT(*) n, GROUP_CONCAT(name, ', ') names FROM (SELECT hsn, name FROM items WHERE TRIM(COALESCE(hsn, '')) <> '' ORDER BY name) GROUP BY TRIM(hsn) ORDER BY n DESC, value").all())
    out.set(r.value, { value: r.value, label: `${r.value} · ${String(r.names).slice(0, 80)}` });
  for (const t of ['purchase_orders', 'challans']) {
    for (const r of db.prepare(`SELECT TRIM(json_extract(j.value, '$.hsn')) value, MIN(json_extract(j.value, '$.description')) d FROM ${t} x, json_each(CASE WHEN json_valid(x.lines) THEN x.lines ELSE '[]' END) j
      WHERE TRIM(COALESCE(json_extract(j.value, '$.hsn'), '')) <> '' GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 300`).all()) if (!out.has(r.value)) out.set(r.value, { value: r.value, label: `${r.value} · ${String(r.d || '').split('\n')[0].slice(0, 60)}` });
  }
  return [...out.values()];
}));
api.get('/items/next-code', need('items'), wrap(req => ({ code: nextItemCode(req.query.category) })));
api.post('/stock/opening', wrap(req => {
  if (!hasFunction(req.user.role, 'stock_opening')) throw new HttpError(403, 'You do not have permission to create opening stock');
  return stock.carryForwardOpening(req.body?.fy, req.user);
}));
api.get('/reports/po-lines', wrap(req => { if (!canView('purchase_orders', req.user.role)) throw new HttpError(403, 'No access to purchase orders'); return stock.poLines(req.query); }));
// Stock movements as on screen: one sheet by GRN / slip, one sheet item by item. Prices only on the priced types, as on screen.
api.get('/export/stock-movements', wrap(async (req, res) => {
  storeView(req);
  const seeValue = hasFunction(req.user.role, 'see_stock_value'); // without it the price and value columns are left out
  const PRICED = ['INWARD', 'OPENING', 'JOB_IN'];
  const label = t => MOVE_TYPES[t]?.label || t;
  const { rows } = stock.stockDocs({ ...req.query, limit: 1000000 }, 1000000);
  const lines = stock.stockDocLines(req.query);
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const sheet = (name, title, allCols, data, totals) => {
    const cols = seeValue ? allCols : allCols.filter(c => !/rate|value|price/i.test(c[0]));
    const ws = wb.addWorksheet(name);
    ws.addRow([title]).font = { bold: true, size: 13 };
    ws.addRow(cols.map(c => c[0])).font = { bold: true };
    cols.forEach((c, i) => { ws.getColumn(i + 1).width = c[1]; });
    for (const r of data) ws.addRow(cols.map(c => c[2](r) ?? ''));
    ws.addRow(cols.map((c, i) => (i === 0 ? 'TOTAL' : totals.includes(c[0]) ? Math.round(data.reduce((s, r) => s + (Number(c[2](r)) || 0), 0) * 100) / 100 : ''))).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 2 }];
    ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: cols.length } };
  };
  const scope = [req.query.type ? label(req.query.type) : 'All types', req.query.from && `from ${req.query.from}`, req.query.to && `to ${req.query.to}`, req.query.q && `search "${req.query.q}"`].filter(Boolean).join(', ');
  sheet('By GRN or slip', `Stock movements by GRN / slip: ${scope}`, [
    ['Date', 12, r => r.date], ['No', 14, r => r.doc_no], ['Type', 18, r => label(r.type)], ['Supplier', 30, r => r.vendor || r.supplier], ['Invoice No', 16, r => r.invoice_no], ['PO No', 16, r => r.po_no],
    ['Project', 34, r => r.project_list], ['Issued / sent to', 24, r => r.issued_to || r.to_location], ['Items', 7, r => r.items], ['Total Qty', 10, r => r.qty], ['Value', 13, r => (PRICED.includes(r.type) ? r.value : '')], ['By', 16, r => r.created_by],
  ], rows, ['Items', 'Total Qty', 'Value']);
  sheet('Item by item', `Stock movements item by item: ${scope}`, [
    ['Date', 12, r => r.date], ['No', 14, r => r.doc_no], ['Type', 18, r => label(r.type)], ['Supplier', 30, r => r.party], ['Invoice No', 16, r => r.invoice_no], ['Invoice Date', 12, r => r.invoice_date], ['PO No', 16, r => r.po_no],
    ['Projects written on the PO', 34, r => r.project_note], ['Project', 28, r => r.project], ['Issued / sent to', 24, r => r.issued_to || r.to_location], ['Item Code', 11, r => r.code], ['Item', 40, r => r.item], ['Qty', 9, r => r.qty], ['UOM', 7, r => r.uom],
    ['Rate', 10, r => (PRICED.includes(r.type) ? r.rate : '')], ['Value', 13, r => (PRICED.includes(r.type) ? r.value : '')], ['Batch / lot', 12, r => r.batch_no], ['Rack / bin', 10, r => r.rack], ['Remark', 24, r => r.remarks], ['By', 16, r => r.created_by],
  ], lines, ['Qty', 'Value']);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="stock-movements-${new Date().toLocaleDateString('sv-SE')}.xlsx"`);
  res.end(Buffer.from(await wb.xlsx.writeBuffer()));
}));
api.get('/export/stock-summary', wrap(async (req, res) => {
  itemView(req);
  const seeValue = hasFunction(req.user.role, 'see_stock_value'); // without it the price and value columns are left out
  const { from, to, rows } = stock.stockSummary(req.query);
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Stock Summary');
  const allCols = [['code', 'Item Code', 10], ['name', 'Item Name', 40], ['category', 'Category', 16], ['abc', 'ABC', 5], ['fsn', 'FSN', 7], ['rate', 'Price', 10], ['uom', 'UOM', 7],
    ['opening', 'Opening', 9], ['inward', 'Inward', 9], ['outward', 'Outward', 9], ['transfer', 'Transfer', 9], ['return', 'Return', 9], ['scrap', 'Scrap', 8], ['adjust', 'Adjust', 8],
    ['closing', 'Closing', 9], ['closing_value', 'Closing Value', 14], ['inward_value', 'Inward Value', 14], ['consumption_value', 'Consumption Value', 16], ['last_out', 'Last Outward', 12], ['days_since_out', 'Days Since', 9]];
  const cols = seeValue ? allCols : allCols.filter(c => !/rate|value|price/i.test(c[0]));
  ws.addRow([`Stock Summary ${from} to ${to}`]).font = { bold: true, size: 13 };
  const hdr = ws.addRow(cols.map(c => c[1]));
  hdr.font = { bold: true };
  cols.forEach((c, i) => { ws.getColumn(i + 1).width = c[2]; });
  for (const r of rows) ws.addRow(cols.map(c => r[c[0]] ?? ''));
  ws.addRow(cols.map(c => c[0] === 'name' ? 'TOTAL' : ['closing_value', 'inward_value', 'consumption_value'].includes(c[0]) ? rows.reduce((s, r) => s + (r[c[0]] || 0), 0) : ''));
  ws.views = [{ state: 'frozen', ySplit: 2 }];
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="stock-summary-${to}.xlsx"`);
  res.end(Buffer.from(await wb.xlsx.writeBuffer()));
}));

// ---------------------------------------------------------------- Excel import (preview → commit) and backup
api.get('/import/template/:kind', wrap(async (req, res) => {
  // a blank sheet: for whoever may import it, or may use the import page
  const right = IMPORT_RIGHTS[req.params.kind];
  if (right && !canWrite(right, req.user.role) && !hasFunction(req.user.role, 'import')) throw new HttpError(403, 'You do not have permission to import this');
  const buf = await importer.templateFile(req.params.kind);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="WIESPL-import-${req.params.kind}.xlsx"`);
  res.end(Buffer.from(buf));
}));
const IMPORT_RIGHTS = { customers: 'customers', complaints: 'service_tickets', amc: 'amc_contracts', items: 'items', opening: 'stock_moves', stock: 'stock_moves', vendors: 'vendors', projects: 'projects', purchase_orders: 'purchase_orders', requisitions: 'requisitions' };
api.post('/import/preview/:kind', express.raw({ type: () => true, limit: '60mb' }), wrap(async req => {
  const ent = IMPORT_RIGHTS[req.params.kind];
  if (!ent) throw new HttpError(404, 'Unknown import type');
  if (!canWrite(ent, req.user.role)) throw new HttpError(403, 'You do not have permission to import this');
  if (!req.body?.length) throw new HttpError(400, 'Upload an .xlsx file');
  return importer.preview(req.params.kind, req.body, req.user);
}));
// Old WIESPL PO Excel files, one per call (the import page sends a whole folder file by file).
api.post('/import/po-file', express.raw({ type: () => true, limit: '30mb' }), wrap(async req => {
  if (!canWrite('purchase_orders', req.user.role) || !hasFunction(req.user.role, 'import')) throw new HttpError(403, 'Importing POs needs write access to Purchase Orders and the "Import from Excel" permission');
  if (!req.body?.length) throw new HttpError(400, 'Upload a PO .xlsx');
  const name = String(req.query.name || 'PO.xlsx');
  const r = await importer.importPoFile(req.body, name, req.user);
  audit(req.user.name, 'import', null, 'PO file', `${name}: ${r.map(x => `${x.po_no || ''} ${x.action}`).join(', ')}`);
  return r;
}));
api.post('/import/commit', wrap(req => {
  const ent = IMPORT_RIGHTS[importer.planKind(req.body?.token)];
  if (ent && !canWrite(ent, req.user.role)) throw new HttpError(403, 'You do not have permission to import this');
  return importer.commit(req.body?.token, req.body?.mode || 'skip', req.user, {
    oldOpen: req.body?.oldOpen, createMissing: !!req.body?.createMissing, sync: req.body?.sync, removeItems: req.body?.removeItems, canSync: hasFunction(req.user.role, 'import'),
  });
}));

api.get('/admin/backup', requireRole(), wrap(async (req, res) => {
  const file = path.join(os.tmpdir(), `wiespl-backup-${Date.now()}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  audit(req.user.name, 'backup', null, 'download');
  res.download(file, `wiespl-crm-backup-${new Date().toISOString().slice(0, 10)}.db`, () => fs.rm(file, { force: true }, () => {}));
}));
api.post('/admin/restore', requireRole(), express.raw({ type: () => true, limit: '500mb' }), wrap(req => {
  const buf = req.body;
  if (!buf?.length || buf.subarray(0, 16).toString('latin1') !== 'SQLite format 3\u0000') throw new HttpError(400, 'This is not a WIESPL CRM backup (.db) file');
  const tmp = RESTORE_FILE + '.check';
  fs.writeFileSync(tmp, buf);
  try {
    const check = new DatabaseSync(tmp, { readOnly: true });
    const ok = check.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type = 'table' AND name IN ('users', 'enquiries', 'items')").get().c === 3;
    const admins = ok ? check.prepare("SELECT COUNT(*) c FROM users WHERE role = 'admin' AND active = 1").get().c : 0;
    check.close();
    if (!ok) throw new HttpError(400, 'This file is not a WIESPL CRM database');
    if (!admins) throw new HttpError(400, 'The backup has no active admin user, so nobody could log in after restoring it');
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e.status ? e : new HttpError(400, 'Could not read the backup: ' + e.message); }
  fs.renameSync(tmp, RESTORE_FILE);
  audit(req.user.name, 'backup', null, 'restore scheduled');
  return { ok: true, message: 'Backup accepted. Restart the CRM to finish restoring: close the CRM window and run start-crm.bat again (on Render: Manual Deploy → Restart service). The current data is kept in the backups folder.' };
}));
// The person the GM asked for one more approval sees that PO, also when the role does not open POs; prices only by "see prices".
api.get('/approvals/:id/po', wrap(req => {
  const po = wf.poForExtra(req.params.id, req.user);
  if (hasFunction(req.user.role, 'see_stock_value')) return po;
  const clean = o => (Array.isArray(o) ? o.map(clean) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).filter(([k]) => !isCostKey(k)).map(([k, x]) => [k, clean(x)])) : o);
  return clean(po);
}));
api.post('/approvals/:id/decide', wrap(req => wf.decide(req.params.id, req.body?.decision, req.body?.comments, req.user, req.body?.extra || null)));
api.get('/approvals/:id/forward', wrap(req => wf.forwardPeople(req.params.id, req.user)));
api.post('/approvals/:id/forward', wrap(req => wf.forwardExpense(req.params.id, req.body, req.user))); // an expense voucher, by Accounts
api.post('/sales_orders/:id/project', need('projects'), wrap(req => wf.projectFromSalesOrder(req.params.id, req.user)));
api.post('/sales_orders/:id/submit', need('sales_orders'), wrap(req => wf.submitForApproval('Sales Order', req.params.id, req.user)));
// An approved order changes only through Revise: back to Draft, and to the GM again.
api.post('/sales_orders/:id/revise', need('sales_orders'), wrap(req => {
  const so = getRow('sales_orders', req.params.id);
  if (!recv.SO_APPROVED.includes(so.status)) throw new HttpError(400, `Only an approved sales order is revised (this one is ${so.status})`);
  const out = updateRow('sales_orders', so.id, { status: 'Draft', approved_by: null, approval_stage: null }, req.user, { system: true });
  audit(req.user.name, 'sales_orders', so.id, 'revised', 'back to Draft for changes and GM approval');
  return out;
}));
api.post('/sales_orders/:id/invoice', need('invoices'), wrap(req => recv.invoiceFromSalesOrder(req.params.id, req.body, req.user)));
api.get('/sales_orders/:id/billing', wrap(req => { if (!canView('invoices', req.user.role)) throw new HttpError(403, 'No access to invoices'); return recv.soBilling(req.params.id); }));

// Status moves that are allowed outside the edit form, per document state.
const TRANSITIONS = {
  quotations: { Approved: ['Sent', 'Lost'], Sent: ['Won', 'Lost'], Rejected: ['Draft'], Lost: ['Draft'] },
  dispatch_plans: { Planned: ['Material ready', 'Cancelled'], 'Material ready': ['Planned', 'Cancelled'] },
  purchase_orders: { Draft: ['Cancelled'], Approved: ['Sent', 'Cancelled'], Sent: ['Cancelled'], Rejected: ['Draft', 'Cancelled'], 'Partially Received': ['Closed'] },
  requisitions: { Draft: ['Closed'], Rejected: ['Draft', 'Closed'], Approved: ['Closed'], 'Converted to PO': ['Closed'] },
  challans: { Draft: ['Cancelled'] },
  sales_orders: { Draft: ['Cancelled'], Rejected: ['Draft', 'Cancelled'], Approved: ['In Execution', 'Cancelled'], 'In Execution': ['Completed'] },
};
api.post('/:entity/:id/status', wrap(req => {
  const { entity, id } = req.params;
  const map = TRANSITIONS[entity];
  if (!map) throw new HttpError(404, 'Not supported');
  if (!canWrite(entity, req.user.role)) throw new HttpError(403, 'You do not have permission for this action');
  const row = getRow(entity, id);
  const to = req.body?.status;
  if (!(map[row.status] || []).includes(to)) throw new HttpError(400, `Cannot change status from ${row.status} to ${to}`);
  return updateRow(entity, id, { status: to }, req.user, { system: true });
}));

// ---------------------------------------------------------------- excel
api.get('/export/:entity', wrap(async (req, res) => {
  viewable(req);
  // without the stock value right, the price / rate / value columns are left out of the file
  const noValue = !hasFunction(req.user.role, 'see_stock_value'), noStock = !hasFunction(req.user.role, 'see_store_stock');
  const hide = !noValue && !noStock ? undefined : f => (noValue && isStockValueField(req.params.entity, f.key)) || (noStock && isStoreStockField(req.params.entity, f.key));
  const buf = await exportEntity(req.params.entity, req.query, req.params.entity === 'work_tasks' ? rows => wt.visibleTasks(rows, req.user) : undefined, hide);
  const fname = `${req.params.entity}-${new Date().toISOString().slice(0, 10)}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
  res.end(Buffer.from(buf));
}));
api.post('/import/enquiries', need('enquiries'), express.raw({ type: () => true, limit: '25mb' }), wrap(async req => {
  if (!req.body?.length) throw new HttpError(400, 'Upload an .xlsx file');
  return importEnquiries(req.body, req.user);
}));

// ---------------------------------------------------------------- roles & permissions (admin)
const viewable = req => { entityOr404(req.params.entity); if (!canView(req.params.entity, req.user.role)) throw new HttpError(403, 'You do not have access to this module'); };
api.get('/roles', requireRole(), wrap(() => roles.listRoles()));
api.post('/roles', requireRole(), wrap(req => roles.saveRole(null, req.body, req.user)));
api.put('/roles/:name', requireRole(), wrap(req => roles.saveRole(req.params.name, req.body, req.user)));
api.delete('/roles/:name', requireRole(), wrap(req => { roles.deleteRole(req.params.name, req.user); return { ok: true }; }));

// ---------------------------------------------------------------- file attachments (work orders, drawings, CAD …)
api.get('/attachments/:entity/:id', wrap(req => { viewable(req); return roles.listAttachments(req.params.entity, req.params.id); }));
api.post('/attachments/:entity/:id', express.raw({ type: () => true, limit: '200mb' }), wrap(req => {
  if (!canWrite(req.params.entity, req.user.role)) throw new HttpError(403, 'You do not have permission to add files here');
  if (req.params.entity === 'service_reports' && db.prepare('SELECT status FROM service_reports WHERE id = ?').get(Number(req.params.id))?.status === 'Completed') throw new HttpError(409, 'This service report is signed: its photos cannot change');
  const saved = roles.saveAttachment(req.params.entity, req.params.id, { filename: req.query.name, mime: req.headers['x-file-type'], note: req.query.note }, req.body, req.user);
  if (isCad(saved.filename)) preparePlan(roles.attachmentFile(saved.id)); // ready before anyone opens it in 3D
  if (isCad(saved.filename) && req.params.entity === 'enquiries') { try { designDesk.drawingArrived(req.params.id, saved.filename, req.user, req.query.note); } catch (e) { console.error('design desk', e.message); } }
  return saved;
}));
const fileVisible = (a, role) => (a.entity.startsWith('journey:') ? journey.canSeeRole(role)
  : a.entity === 'company_policies' ? policies.forRole(getRow('company_policies', a.record_id), role) : canView(a.entity, role) || designFile(a, role));
const designFile = (a, role) => a.entity === 'enquiries' && isCad(a.filename) && hasFunction(role, 'design_desk');
api.get('/files/:id', wrap((req, res) => {
  const a = roles.attachmentFile(req.params.id);
  if (!fileVisible(a, req.user.role)) throw new HttpError(403, 'You do not have access to this file');
  const inline = req.query.inline && /^(image\/|application\/pdf|text\/plain)/.test(a.mime || '');
  res.setHeader('Content-Type', inline ? a.mime : 'application/octet-stream');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.filename)}`);
  res.sendFile(a.full);
}));
// Design Desk (owner, 30 Nov 2026)
api.get('/design-desk', wrap(req => designDesk.list(req.user)));
api.get('/design-desk/rules', wrap(req => designDesk.rules()));
api.put('/design-desk/rules', wrap(req => designDesk.saveRules(req.body, req.user)));
api.get('/design-desk/:id', wrap(req => designDesk.get(req.params.id, req.user)));
api.put('/design-desk/:id', wrap(req => designDesk.save(req.params.id, req.body, req.user)));
api.post('/design-desk/:id/from-brief', wrap(req => designDesk.fromBrief(req.params.id, req.user)));
api.post('/design-desk/:id/drawing', express.raw({ type: () => true, limit: '200mb' }), wrap(req => {
  const saved = designDesk.uploadScope(req.params.id, { filename: req.query.name, mime: req.headers['x-file-type'] }, req.body, req.user);
  preparePlan(roles.attachmentFile(saved.id)); // the 3D is ready before anyone opens it
  return saved;
}));
api.post('/design-desk/:id/to-quotation', wrap(req => designDesk.toQuotation(req.params.id, req.user)));
api.get('/design-desk-projects', wrap(req => designDesk.projectDrawings(req.user)));
api.post('/design-desk-projects/:id/drawing', express.raw({ type: () => true, limit: '200mb' }), wrap(req => {
  const saved = designDesk.uploadProjectDrawing(req.params.id, { filename: req.query.name, mime: req.headers['x-file-type'], note: req.query.note, kind: req.query.kind }, req.body, req.user);
  preparePlan(roles.attachmentFile(saved.id)); // the 3D is ready before anyone opens it
  return saved;
}));
// 3D plan of a CAD drawing: read on the server at upload (plans.js); a drawing not read yet is waited for here
const planCache = planFile;
const cadFile = id => { const a = roles.attachmentFile(id); if (!/\.(dwg|dxf)$/i.test(a.filename)) throw new HttpError(400, 'Only DWG / DXF drawings can be shown in 3D'); return a; };
api.get('/files/:id/plan', wrap(async (req, res) => {
  const a = cadFile(req.params.id);
  if (!canView(a.entity, req.user.role) && !designFile(a, req.user.role)) throw new HttpError(403, 'You do not have access to this file');
  const f = planCache(a.id);
  if (!planReady(a)) await Promise.race([preparePlan(a), new Promise(ok => setTimeout(ok, 120000))]);
  if (!planReady(a)) throw new HttpError(404, 'Not converted yet');
  res.type('application/json').sendFile(f);
}));
api.put('/files/:id/plan', express.json({ limit: '60mb' }), wrap(req => {
  const a = cadFile(req.params.id);
  if (!canView(a.entity, req.user.role) && !designFile(a, req.user.role)) throw new HttpError(403, 'You do not have access to this file');
  const p = req.body;
  if (!p || p.version !== 1 || typeof p.layers !== 'object' || !Array.isArray(p.texts)) throw new HttpError(400, 'Not a plan');
  fs.mkdirSync(path.dirname(planCache(a.id)), { recursive: true });
  fs.writeFileSync(planCache(a.id), JSON.stringify(p));
  return { ok: true };
}));
// finishes chosen per OT in the 3D drawing: { "<label key>": { wall, wall_colour, floor_type, floor_main, floor_border, door, adj } }
const finishFile = id => path.join(DATA_DIR, 'uploads', 'plans', `${Number(id)}.finishes.json`);
const FINISH_WORD = /^[\w +\-]{1,40}$/;
const cleanFinishes = body => {
  const out = {};
  for (const [k, f] of Object.entries(body && typeof body === 'object' ? body : {}).slice(0, 500)) {
    if (!/^-?\d+_-?\d+$/.test(k) || !f || typeof f !== 'object') continue;
    const r = {};
    for (const key of ['wall', 'wall_colour', 'floor_type', 'floor_main', 'floor_border', 'door']) if (typeof f[key] === 'string' && FINISH_WORD.test(f[key])) r[key] = f[key];
    if (f.adj && typeof f.adj === 'object') r.adj = { dx: Number(f.adj.dx) || 0, dz: Number(f.adj.dz) || 0, turn: !!f.adj.turn };
    // the client film of this OT: what it has (false: left out) and on which wall the picture, storage and surgeon's wall go
    if (f.film && typeof f.film === 'object') {
      const film = {};
      for (const key of ['picture', 'store', 'panel', 'xray', 'board', 'risers', 'pendants', 'winFilm', 'display']) if (typeof f.film[key] === 'boolean') film[key] = f.film[key];
      for (const key of ['wall', 'wallColour', 'floorMain', 'floorBorder']) if (typeof f.film[key] === 'string' && FINISH_WORD.test(f.film[key])) film[key] = f.film[key]; // the film's finishes
      const w = f.film.walls && typeof f.film.walls === 'object' ? f.film.walls : {}, walls = {};
      for (const key of ['picture', 'store', 'surgeon']) if (['front', 'left', 'right', 'door'].includes(w[key])) walls[key] = w[key];
      if (Object.keys(walls).length) film.walls = walls;
      r.film = film;
    }
    // the OT's details (size, door, items on each wall), checked by a person: what the 3D and the film are built from
    const rec = cleanRecord(f.rec); if (rec) r.rec = rec;
    out[k] = r;
  }
  return out;
};
api.get('/files/:id/finishes', wrap(req => {
  const a = cadFile(req.params.id);
  if (!canView(a.entity, req.user.role) && !designFile(a, req.user.role)) throw new HttpError(403, 'You do not have access to this file');
  try { return { finishes: JSON.parse(fs.readFileSync(finishFile(a.id), 'utf8')) }; } catch { return { finishes: {} }; }
}));
// step G: earlier drawings of the same enquiry / project with checked OT details, newest first (up to 5), so a new
// revision can be compared with them and the details carried over
api.get('/files/:id/revisions', wrap(req => {
  const a = cadFile(req.params.id);
  if (!canView(a.entity, req.user.role) && !designFile(a, req.user.role)) throw new HttpError(403, 'You do not have access to this file');
  const out = [];
  for (const r of db.prepare('SELECT id, filename, at FROM attachments WHERE entity = ? AND record_id = ? AND id < ? ORDER BY id DESC').all(a.entity, a.record_id, a.id)) {
    if (out.length >= 5) break;
    if (!isCad(r.filename)) continue;
    let f; try { f = JSON.parse(fs.readFileSync(finishFile(r.id), 'utf8')); } catch { continue; }
    const ots = Object.entries(f || {}).filter(([, v]) => v?.rec?.checked).map(([key, v]) => { const { rec, ...finish } = v; return { key, rec, finish }; });
    if (ots.length) out.push({ id: r.id, filename: r.filename, at: r.at, ots });
  }
  return { revisions: out };
}));
api.put('/files/:id/finishes', express.json({ limit: '500kb' }), wrap(req => {
  const a = cadFile(req.params.id);
  if (!canWrite(a.entity, req.user.role) && !designFile(a, req.user.role)) throw new HttpError(403, 'You cannot change this record');
  fs.mkdirSync(path.dirname(finishFile(a.id)), { recursive: true });
  fs.writeFileSync(finishFile(a.id), JSON.stringify(cleanFinishes(req.body?.finishes)));
  return { ok: true };
}));
// the tentative ducting BOQ taken off a drawing (server/ductboq.js): whoever sees the drawing sees it, whoever may change
// the record (or the design desk) saves it
api.get('/files/:id/boq', wrap(req => {
  const a = cadFile(req.params.id);
  if (!canView(a.entity, req.user.role) && !designFile(a, req.user.role)) throw new HttpError(403, 'You do not have access to this file');
  return { boq: ductBoq.read(a.id) };
}));
api.put('/files/:id/boq', express.json({ limit: '1mb' }), wrap(req => {
  const a = cadFile(req.params.id);
  if (!canWrite(a.entity, req.user.role) && !designFile(a, req.user.role)) throw new HttpError(403, 'You cannot change this record');
  return { boq: ductBoq.save(a.id, req.body?.boq) };
}));
// the Excel of the table as it is on the screen (nothing is saved, so anyone who sees the drawing may download it)
api.post('/files/:id/boq.xlsx', express.json({ limit: '1mb' }), wrap(async (req, res) => {
  const a = cadFile(req.params.id);
  if (!canView(a.entity, req.user.role) && !designFile(a, req.user.role)) throw new HttpError(403, 'You do not have access to this file');
  const b = ductBoq.clean(req.body?.boq);
  const name = `Tentative BOQ - ${a.filename.replace(/\.(dwg|dxf)$/i, '')}.xlsx`.replace(/[^\w .()-]+/g, '_');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.end(await ductBoq.workbook(b, a.filename));
}));
// which record a drawing belongs to (the 3D viewer offers to send OT sizes to that enquiry)
api.get('/files/:id/meta', wrap(req => {
  const a = roles.attachmentFile(req.params.id);
  if (!canView(a.entity, req.user.role) && !designFile(a, req.user.role)) throw new HttpError(403, 'You do not have access to this file');
  // the name the 3D, the tour and the film show: the hospital on the enquiry form, else its client; a project's name
  let place = null;
  try {
    if (a.entity === 'enquiries') { const e = db.prepare('SELECT hospital_name, client_name FROM enquiries WHERE id = ?').get(a.record_id); place = e?.hospital_name || e?.client_name || null; }
    else if (a.entity === 'projects') place = db.prepare('SELECT name FROM projects WHERE id = ?').get(a.record_id)?.name || null;
    else if (a.entity === 'material_approvals') place = db.prepare('SELECT p.name FROM material_approvals m JOIN projects p ON p.id = m.project_id WHERE m.id = ?').get(a.record_id)?.name || null;
  } catch { place = null; }
  return { id: a.id, entity: a.entity, record_id: a.record_id, filename: a.filename, place: place ? String(place).trim() : null, canWrite: canWrite(a.entity, req.user.role) || designFile(a, req.user.role), design: designFile(a, req.user.role) };
}));
// the detailed form's fields filled from an OT's checked details in the CAD 3D (otrecord.js briefFields)
const BRIEF_FROM_RECORD = ['shape', 'north', 'slab_height', 'beams', 'beam_depth', 'periphery_beams', 'periphery_depth', 'door_size', 'door_at', 'laf', 'ot_light', 'pendant_surgeon', 'pendant_anaes', 'passbox', 'storage', 'writing_board', 'picture_glass', 'control', 'xray', 'wall_items'];
// OT names and sizes read from a CAD drawing → the enquiry's detailed requirement form (same name = updated, new = added)
api.post('/enquiries/:id/brief-rooms', (req, res, next) => (canWrite('enquiries', req.user.role) || hasFunction(req.user.role, 'design_desk') ? next() : res.status(403).json({ error: 'You do not have permission for this action' })), express.json({ limit: '200kb' }), wrap(req => {
  const e = db.prepare('SELECT id FROM enquiries WHERE id = ?').get(Number(req.params.id));
  if (!e) throw new HttpError(404, 'Enquiry not found');
  const incoming = (Array.isArray(req.body?.rooms) ? req.body.rooms : []).slice(0, 30)
    .map(r => ({ name: String(r.name || '').trim().slice(0, 60), length: Number(r.length), width: Number(r.width), height: Number(r.height), finish: Object.fromEntries(['wall', 'wall_colour', 'floor_type', 'floor_main', 'floor_border', 'door', ...BRIEF_FROM_RECORD].filter(k => (typeof r[k] === 'string' && r[k]) || (typeof r[k] === 'number' && Number.isFinite(r[k]))).map(k => [k, r[k]])) }))
    .filter(r => r.name && r.length > 0 && r.width > 0);
  if (!incoming.length) throw new HttpError(400, 'No rooms with sizes to add');
  let lead = {}; try { lead = JSON.parse(db.prepare('SELECT data FROM web_leads WHERE enquiry_id = ?').get(e.id)?.data || '{}'); } catch { /* none */ }
  const token = briefFor(e.id, lead);
  const b = db.prepare('SELECT id, data FROM design_briefs WHERE token = ?').get(token);
  let data = {}; try { data = JSON.parse(b.data || '{}'); } catch { /* start again */ }
  data.rooms ||= [];
  // a brief made automatically has placeholder rooms "OT 1", "OT 2" … without real names: those are replaced first
  const placeholder = r => /^OT \d+$/.test(r.name || '');
  let added = 0, updated = 0;
  for (const r of incoming) {
    const size = { length: Math.round(r.length * 10) / 10, width: Math.round(r.width * 10) / 10, ...(r.height > 0 ? { height: Math.round(r.height * 10) / 10 } : {}), ...r.finish };
    const same = data.rooms.find(x => String(x.name || '').toUpperCase() === r.name.toUpperCase());
    if (same) { Object.assign(same, size); updated++; continue; }
    const spare = data.rooms.find(placeholder);
    if (spare) { Object.assign(spare, { name: r.name }, size); updated++; continue; }
    data.rooms.push({ ...newRoom(data.rooms.length, null), name: r.name, ...size }); added++;
  }
  db.prepare("UPDATE design_briefs SET data = ?, updated_at = datetime('now','localtime') WHERE id = ?").run(JSON.stringify(cleanBrief(data)), b.id);
  audit(req.user.name, 'enquiries', e.id, 'drawing sizes', `${added} OT(s) added, ${updated} updated from a CAD drawing`);
  const src = Number(req.body?.file_id) ? db.prepare("SELECT id, filename, at, note FROM attachments WHERE id = ? AND entity = 'enquiries' AND record_id = ?").get(Number(req.body.file_id), e.id) : null;
  const desk = designDesk.mergeRooms(e.id, incoming, req.user, src ? designDesk.drawingLabel(src) : 'a drawing');
  return { added, updated, token, desk };
}));
api.delete('/files/:id', wrap(req => {
  const a = roles.attachmentFile(req.params.id);
  if (a.entity.startsWith('journey:')) { journey.removeFile(a, req.user); return { ok: true }; }
  if (a.entity === 'service_reports' && db.prepare('SELECT status FROM service_reports WHERE id = ?').get(a.record_id)?.status === 'Completed') throw new HttpError(409, 'This service report is signed: its photos cannot change');
  if (a.entity === 'expenses' && !['Draft', 'Rejected'].includes(db.prepare('SELECT status FROM expenses WHERE id = ?').get(a.record_id)?.status || 'Draft')) throw new HttpError(409, 'The bill of a submitted expense cannot be removed');
  roles.deleteAttachment(req.params.id, req.user, canDelete(a.entity, req.user.role));
  return { ok: true };
}));

// ---------------------------------------------------------------- generic CRUD for every module
// Documents locked once they enter approval; changes go through Revise / status actions.
const LOCKED = {
  quotations: ['Pending Approval', 'Approved', 'Sent', 'Won', 'Lost', 'Superseded'],
  purchase_orders: ['Pending Approval', 'Approved', 'Sent', 'Partially Received', 'Received', 'Closed', 'Cancelled', 'Archived (old)'],
  requisitions: ['Submitted', 'Approved', 'Converted to PO', 'Closed'],
  challans: ['Dispatched', 'Delivered', 'Cancelled'],
  // Once submitted, a payment / expense changes only through approve / reject / paid / reverse.
  vendor_payments: ['Pending Approval', 'Approved', 'Paid', 'Reversed'],
  expenses: ['Pending Approval', 'Approved', 'Paid', 'Reversed'],
  // An issued invoice is corrected only by a credit note; a receipt only by the GM's reversal.
  invoices: ['Issued', 'Partially Paid', 'Retention Held', 'Paid', 'Cancelled'],
  payments: ['Received', 'Reversed'],
  credit_notes: ['Pending Approval', 'Approved'],
  // Approved: changed only after “Revise” (back to the GM).
  sales_orders: ['Pending Approval', 'Approved', 'In Execution', 'Completed', 'Cancelled'],
  stock_drafts: ['Posted', 'Cancelled'],
  material_requests: ['Submitted', 'Issued', 'Partly Issued', 'Sent to Purchase', 'Closed'],
  production_entries: ['Posted'],
  production_plans: ['Pending Approval', 'Approved'],
  production_reports: ['Submitted'],
  production_orders: ['Completed', 'Cancelled'],
  qc_inspections: ['Done'],
  project_qc: ['Passed', 'Failed'],
  ncrs: ['Closed', 'Cancelled'],
  leave_requests: ['Pending Approval', 'Approved', 'Rejected', 'Cancelled'],
  probation_reviews: ['Pending Approval', 'Approved'],
  schedule_baselines: ['Draft', 'Pending Approval', 'Approved', 'Rejected', 'Superseded'],
  tds_sheets: ['Pending Approval', 'Approved'],
  service_reports: ['Completed'],
};

api.get('/:entity/options', wrap(req => { entityOr404(req.params.entity); if (!pickable(req.params.entity, req.user.role)) throw new HttpError(403, 'You do not have access to this list'); return options(req.params.entity, req.query.q); }));
api.get('/:entity', wrap(req => {
  viewable(req);
  const rows = listRows(req.params.entity, req.query);
  if (req.params.entity === 'approvals') return rows.filter(a => wf.approvalVisible(a, req.user)); // only the approvals that concern this person
  return req.params.entity === 'work_tasks' ? wt.visibleTasks(rows, req.user) : rows; // each person: tasks given to or by them
}));
api.get('/:entity/:id', wrap(req => {
  viewable(req);
  const row = getRow(req.params.entity, req.params.id);
  if (req.params.entity === 'work_tasks' && !wt.mayView(row, req.user)) throw new HttpError(403, 'This task is not yours');
  if (req.params.entity === 'approvals' && !wf.approvalVisible(row, req.user)) throw new HttpError(403, 'This approval is not for you');
  return row;
}));
api.post('/:entity', wrap(req => {
  const ent = entityOr404(req.params.entity);
  if (!canWrite(req.params.entity, req.user.role) || ent.noCreate) throw new HttpError(403, 'You do not have permission to create this');
  if (req.params.entity === 'bom_items') bomEditable(req.body?.bom_id, req.user);
  if (req.params.entity === 'boms' && ['Design Review', 'Final'].includes(req.body?.status)) throw new HttpError(400, 'Save the BOQ as Draft; Design Review and Final are set with the buttons on the BOQ');
  if (req.params.entity === 'enquiries') enq.checkMandatory(req.body || {});
  if (req.params.entity === 'employees') hrf.checkLogin(req.body?.login);
  if (req.params.entity === 'work_tasks') wt.smartCheck(req.body || {}); // tasks given / added on the screen follow SMART
  const row = insertRow(req.params.entity, req.body || {}, req.user);
  if (req.params.entity === 'employees') return hrf.ensureLogin(row, req.user);
  notify.notifyNew(req.params.entity, row, req.user);
  if (req.params.entity === 'bom_items') flow.touchReview(row.bom_id, [row.department], req.user);
  return row;
}));
api.put('/:entity/:id', wrap(req => {
  const { entity, id } = req.params;
  entityOr404(entity);
  if (!canWrite(entity, req.user.role)) throw new HttpError(403, 'You do not have permission to edit this');
  if (entity === 'invoices') bill.guardInvoice(id);
  if (entity === 'work_tasks') {
    const cur = getRow('work_tasks', id);
    wt.guardUpdate(cur, req.body, req.user);
    // a SMART task stays SMART when its terms are edited (older tasks and status-only updates are not checked)
    if (cur.outcome && ['title', 'outcome', 'due_date', 'start_date', 'estimate_hours', 'category'].some(k => k in (req.body || {}))) wt.smartCheck(req.body, cur);
  }
  // the whole form is checked; small updates (customer link, profile questionnaire) are not
  if (entity === 'enquiries' && req.body && 'client_name' in req.body) enq.checkMandatory(req.body, getRow('enquiries', id));
  if (LOCKED[entity]) {
    const st = db.prepare(`SELECT status FROM ${entity} WHERE id = ?`).get(Number(id))?.status;
    // a document waiting for approval: its maker (the Purchase Head for a PO) may still change it; the approval stays at its step
    if (wf.WAITING.includes(st) && wf.mayEditWaiting(entity, getRow(entity, id), req.user)) return wf.editWaiting(entity, id, req.body, req.user);
    if (LOCKED[entity].includes(st)) throw new HttpError(409, `This document is ${st} and locked.${entity === 'quotations' ? ' Use Revise to make changes.' : ''}`);
  }
  const body = { ...(req.body || {}) };
  if (entity === 'bom_items') {
    const cur = db.prepare('SELECT bom_id, department FROM bom_items WHERE id = ?').get(Number(id));
    bomEditable(cur?.bom_id, req.user);
    if (body.bom_id && Number(body.bom_id) !== cur?.bom_id) bomEditable(body.bom_id, req.user);
    const row = updateRow(entity, id, body, req.user);
    flow.touchReview(row.bom_id, [cur?.department, row.department], req.user);
    return row;
  }
  if (entity === 'boms') {
    // Reviews and the Final stamp only change through the review / Final / Reopen actions.
    delete body.reviews;
    const cur = db.prepare('SELECT status, finalized_at FROM boms WHERE id = ?').get(Number(id));
    const to = body.status;
    const FLOW = ['Design Review', 'Final'];
    if (to !== undefined && to !== cur?.status && (FLOW.includes(to) || (FLOW.includes(cur?.status) && !cur?.finalized_at))) {
      throw new HttpError(400, 'Use the BOQ buttons for design review and Final');
    }
    if (cur?.finalized_at) {
      // A Final BOQ: only its progress (In Progress / Completed / On Hold), remarks and required-by date may change.
      const stored = db.prepare('SELECT * FROM boms WHERE id = ?').get(Number(id));
      const keys = new Set(ENTITIES.boms.fields.filter(f => !f.computed && !f.readonly).map(f => f.key));
      const extra = Object.keys(body).filter(k => keys.has(k) && !['status', 'remarks', 'required_by'].includes(k) && String(body[k] ?? '') !== String(stored[k] ?? ''));
      if (extra.length) throw new HttpError(409, `This BOQ is Final and locked (${extra.join(', ')}). Use “Reopen” to change it.`);
      if (to !== undefined && to !== cur.status && !['Final', 'In Progress', 'Completed', 'On Hold'].includes(to)) throw new HttpError(400, `A Final BOQ cannot go back to ${to}; use “Reopen”`);
    }
  }
  if (entity === 'employees') { hrf.checkLogin(body.login, id); return hrf.ensureLogin(updateRow(entity, id, body, req.user), req.user); }
  return updateRow(entity, id, body, req.user);
}));
api.delete('/:entity/:id', wrap(req => {
  const { entity, id } = req.params;
  const ent = entityOr404(entity);
  const row = db.prepare(`SELECT * FROM ${entity} WHERE id = ?`).get(Number(id));
  if (!row) throw new HttpError(404, 'Record not found');
  // a GRN line also comes off its PO line's received quantity
  if (entity === 'stock_moves') { if (!canDelete(entity, req.user.role)) throw new HttpError(403, 'Only people with full access to Stock Movements can delete them'); return stock.deleteMoves([row.id], req.user); }
  if (entity === 'bom_items') bomEditable(row.bom_id, req.user);
  if (PAY_DOC[entity] && !['Draft', 'Rejected'].includes(row.status)) throw new HttpError(409, `A ${row.status.toLowerCase()} ${ENTITIES[entity].singular.toLowerCase()} cannot be deleted${row.status === 'Paid' ? '; the GM can reverse it with a reason' : ''}`);
  if ((entity === 'attendance' && row.check_in) || entity === 'attendance_pings') throw new HttpError(409, 'Attendance with a clock-in is evidence: it cannot be deleted; HR reviews and corrects the day instead');
  if (entity === 'production_entries' && row.status === 'Posted') throw new HttpError(409, 'A posted production entry cannot be deleted');
  if (entity === 'qc_inspections' && row.status === 'Done') throw new HttpError(409, 'A recorded QC inspection is evidence: it cannot be deleted');
  if (entity === 'project_qc' && row.status !== 'Pending') throw new HttpError(409, 'A recorded QC result is evidence: it cannot be deleted');
  if (entity === 'ncrs' && row.status !== 'Open') throw new HttpError(409, 'An NCR under investigation is cancelled (with a reason), not deleted');
  if (entity === 'production_reports' && row.status === 'Submitted') throw new HttpError(409, 'A submitted daily report cannot be deleted; reopen it first');
  if (entity === 'production_orders' && db.prepare("SELECT 1 FROM production_reports r, json_each(COALESCE(NULLIF(r.lines, ''), '[]')) j WHERE CAST(json_extract(j.value, '$.order_id') AS INTEGER) = ? LIMIT 1").get(row.id)) throw new HttpError(409, 'This order is on daily production reports; cancel it instead');
  const emptySlips = entity === 'material_requests' ? sf.emptySlipsOfMR(row) : [];
  if (entity === 'projects' && db.prepare('SELECT 1 FROM project_budgets WHERE project_id = ?').get(row.id)) throw new HttpError(409, 'This project has a budget: set its status to Cancelled instead of deleting it');
  if (entity === 'payments') throw new HttpError(409, 'A receipt cannot be deleted; the GM can reverse it with a reason (e.g. cheque bounced)');
  if (entity === 'invoices' && row.status !== 'Draft') throw new HttpError(409, `An issued invoice cannot be deleted${hasFunction(req.user.role, 'pay_final') ? '; cancel it (with a reason) or make a credit note' : '; the GM can cancel it, or make a credit note'}`);
  if (entity === 'invoices') bill.guardInvoice(id, true);
  if (entity === 'credit_notes' && !['Draft', 'Rejected'].includes(row.status)) throw new HttpError(409, `A ${row.status.toLowerCase()} credit note cannot be deleted`);
  if (entity === 'vendor_bills' && db.prepare("SELECT 1 FROM vendor_payments WHERE bill_id = ? AND status <> 'Draft'").get(row.id)) throw new HttpError(409, 'Payments are recorded against this bill; it cannot be deleted (record a debit note instead)');
  if (entity === 'boms' && flow.isLocked(row)) throw new HttpError(409, `${row.bom_no} is Final; Reopen it before deleting`);
  const full = canDelete(entity, req.user.role) || (['bom_items', 'boq_items'].includes(entity) && canWrite(entity, req.user.role));
  if (!canRemove(entity, row, req.user, full && canWrite(entity, req.user.role))) {
    throw new HttpError(403, `Only the person who created this ${ent.singular.toLowerCase()} (while it is a Draft) or someone with full access to ${ent.label} can delete it`);
  }
  tx(() => {
    for (const s of emptySlips) deleteRow('stock_drafts', s.id, req.user);
    if (entity === 'invoices') bill.invoiceDeleted(id);
    deleteRow(entity, id, req.user);
    if (entity === 'challans') dispatch.closeChallanGap(row, req.user); // later challans take the number down one
  });
  roles.removeAttachmentsOf(entity, id);
  if (entity === 'bom_items') flow.touchReview(row.bom_id, [row.department], req.user);
  return { ok: true };
}));

app.use('/api', api);
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Server error: ' + err.message : err.message });
});

// Daily store check of Final BOQs (new shortages → Draft requisition, order-by reminders); checked every 30 minutes.
setTimeout(() => flow.dailyTick(), 60 * 1000);
setInterval(() => flow.dailyTick(), 30 * 60 * 1000);
// Attendance days left without a clock-out are closed and flagged for HR.
setInterval(() => {
  try { hr.closeOpenDays(); } catch (e) { console.error('attendance close', e.message); }
  try { if (new Date().getHours() >= 11) hrp.absenceAlerts(); } catch (e) { console.error('absence alerts', e.message); }
  try { if (new Date().getHours() >= 9) hrf.dailyHr(); } catch (e) { console.error('hr reminders', e.message); }
  try { if (new Date().getHours() >= 10) prod.dailyProduction(); } catch (e) { console.error('production reminders', e.message); }
  try { if (new Date().getHours() >= 9) journey.dailyJourney(); } catch (e) { console.error('order journey reminders', e.message); }
  try { if (new Date().getHours() >= 9) pofollow.dailyPoFollowups(); } catch (e) { console.error('PO follow-up reminders', e.message); }
  try { if (new Date().getHours() >= 9) svc.dailyService(); } catch (e) { console.error('service reminders', e.message); }
  try { creports.alertTick(); } catch (e) { console.error('project cost alerts', e.message); }
  try { if (new Date().getHours() >= 10) news.dailyNews(); } catch (e) { console.error('news pop-up', e.message); }
}, 60 * 60 * 1000);

// The MD's weekly summary: every Monday after 9, or at the first check after that.
const weekly = () => { if (new Date().getHours() >= 9) mdweekly.weeklyTick().catch(e => console.error('weekly summary', e.message)); };
setTimeout(weekly, 2 * 60 * 1000);
setInterval(weekly, 60 * 60 * 1000);

news.migrateNews();
wf.migratePoSteps();
iqc.seedRouting();
iqc.seedChecks();
perf.migrateDepartments();
meetings.migrate();
reminders.migrate();
webpush.migratePush();
// ⏰ reminders whose time has come: one pop-up each (marked as sent first, so a restart never repeats one)
setInterval(() => { try { reminders.tick(); } catch (e) { console.error('reminders', e.message); } }, 60 * 1000);
hr.repairLeaveApprovals();
sf.migrateProductionLines();
loginlog.migrateLoginLog();
// "Please clock in / clock out" pop-ups at each person's shift times
setInterval(() => { try { hr.shiftReminders(); } catch (e) { console.error('shift reminders', e.message); } }, 60 * 1000);
setTimeout(() => news.refresh().catch(e => console.error('news', e.message)), 3 * 60 * 1000);
setInterval(() => news.refresh().catch(e => console.error('news', e.message)), 6 * 60 * 60 * 1000);

app.listen(PORT, '0.0.0.0', () => {
  setTimeout(prepareMissingPlans, 5000);
  const ips = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
  console.log(`\n  WIESPL CRM running`);
  console.log(`    This PC:        http://localhost:${PORT}`);
  for (const ip of ips) console.log(`    Office network: http://${ip}:${PORT}`);
  console.log('');
});

export { ENTITIES };
