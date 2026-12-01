// Project meetings (owner, 1 Dec 2026): each project's meetings (order transfer, heads', kick-off, weekly site review,
// handover) wait on the Meetings screen; the GM or a head starts one, everyone joins on their own phone.
// The chair's device records the room in 30-second pieces, transcribed by the company's own speech server; the other phones
// send only how loud it is at them, and each line of the transcript is given to the person whose phone was loudest
// ("Unclear" when no one clearly was). The points to fix are written in a form during the meeting. At the end the AI
// drafts the minutes; the chair corrects and approves them; then each point becomes a task for its owner.
// Spec: docs/superpowers/specs/2026-12-01-project-meetings-design.md
import fs from 'node:fs';
import path from 'node:path';
import { db, tx, audit, DATA_DIR } from './db.js';
import { getRow, insertRow, updateRow, HttpError } from './crud.js';
import { hasFunction, canView, COMPANY_DEPARTMENTS } from '../public/js/schema.js';
import { notify } from './notify.js';
import * as ai from './ai.js';

const AUDIO = path.join(DATA_DIR, 'uploads', 'meetings');
const today = () => new Date().toLocaleString('sv-SE').slice(0, 10);
const stamp = () => new Date().toLocaleString('sv-SE').slice(0, 16);
const addDays = (d, n) => { const x = new Date(`${d}T00:00:00`); x.setDate(x.getDate() + n); return x.toLocaleString('sv-SE').slice(0, 10); };
const J = (v, d) => { try { return v ? JSON.parse(v) : d; } catch { return d; } };
const one = (sql, ...a) => db.prepare(sql).get(...a);
const all = (sql, ...a) => db.prepare(sql).all(...a);

export const KINDS = ['Order transfer meeting', "Heads' meeting", 'Customer kick-off', 'Weekly site review', 'Handover meeting', 'Other meeting'];
export const PRIORITIES = ['Urgent', 'High', 'Normal', 'Low'];
const LIVE_STAGES = ['Installation', 'Testing & Validation'];
const SILENT_DB = -50;   // a phone quieter than this (dBFS) is not counted as the speaker
const MARGIN_DB = 3;     // the loudest phone must be this much louder than the next one
const SINCE = '2026-12-01'; // projects entered from this day get their meetings by themselves

export function migrate() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meetings (id INTEGER PRIMARY KEY, project_id INTEGER, kind TEXT, title TEXT, due_date TEXT, status TEXT DEFAULT 'Pending',
      chair TEXT, invited TEXT, attendees TEXT, agenda TEXT, minutes TEXT, minutes_state TEXT, notes TEXT, started_at TEXT, ended_at TEXT,
      approved_at TEXT, approved_by TEXT, created_at TEXT DEFAULT (datetime('now','localtime')), created_by TEXT);
    CREATE INDEX IF NOT EXISTS ix_meetings_project ON meetings(project_id, kind);
    CREATE TABLE IF NOT EXISTS meeting_pieces (id INTEGER PRIMARY KEY, meeting_id INTEGER, by_name TEXT, remote INTEGER DEFAULT 0, start_ms INTEGER, dur_ms INTEGER,
      file TEXT, status TEXT, error TEXT, at TEXT DEFAULT (datetime('now','localtime')));
    CREATE TABLE IF NOT EXISTS meeting_lines (id INTEGER PRIMARY KEY, meeting_id INTEGER, piece_id INTEGER, t_ms INTEGER, end_ms INTEGER, speaker TEXT, department TEXT,
      text TEXT, sure INTEGER DEFAULT 1);
    CREATE INDEX IF NOT EXISTS ix_meeting_lines ON meeting_lines(meeting_id, t_ms);
    CREATE TABLE IF NOT EXISTS meeting_levels (meeting_id INTEGER, user_name TEXT, t_ms INTEGER, db REAL);
    CREATE INDEX IF NOT EXISTS ix_meeting_levels ON meeting_levels(meeting_id, t_ms);
    CREATE TABLE IF NOT EXISTS meeting_points (id INTEGER PRIMARY KEY, meeting_id INTEGER, what TEXT, department TEXT, owner TEXT, due_date TEXT, priority TEXT,
      status TEXT DEFAULT 'Open', source TEXT DEFAULT 'form', task_id INTEGER, created_by TEXT, at TEXT DEFAULT (datetime('now','localtime')));
  `);
}

// ---------------------------------------------------------------- who may do what
const mayRun = user => user.role === 'admin' || hasFunction(user.role, 'meeting_run');
const invitedOf = m => J(m.invited, []);
const mayJoin = (m, user) => mayRun(user) || canView('projects', user.role) || invitedOf(m).includes(user.name) || m.chair === user.name;
const isChair = (m, user) => m.chair === user.name || user.role === 'admin';
function load(id) {
  const m = one('SELECT * FROM meetings WHERE id = ?', Number(id));
  if (!m || m.status === 'Deleted') throw new HttpError(404, 'Meeting not found (deleted)');
  return m;
}
const deptOf = name => {
  const e = one("SELECT e.department FROM employees e JOIN users u ON lower(trim(e.login)) = lower(u.username) WHERE u.name = ? AND COALESCE(e.status, 'Active') = 'Active'", name);
  if (e?.department) return e.department;
  const r = one('SELECT COALESCE(r.label, u.role) label FROM users u LEFT JOIN roles r ON r.name = u.role WHERE u.name = ?', name);
  return r?.label || '';
};

// ---------------------------------------------------------------- the meetings each project is due to hold
// New projects (work order in the last 30 days) get the order transfer, heads' and kick-off meetings; a project at site
// gets a weekly site review; a project at handover its handover meeting. Older projects: meetings are added by hand.
export function ensurePending() {
  const t = today(), monday = addDays(t, -((new Date(`${t}T00:00:00`).getDay() + 6) % 7));
  const has = db.prepare('SELECT 1 FROM meetings WHERE project_id = ? AND kind = ? LIMIT 1');
  const hasSince = db.prepare("SELECT 1 FROM meetings WHERE project_id = ? AND kind = ? AND (due_date >= ? OR status IN ('Pending', 'Live')) LIMIT 1");
  const add = db.prepare("INSERT INTO meetings (project_id, kind, title, due_date, status, created_by) VALUES (?, ?, ?, ?, 'Pending', 'system')");
  let n = 0;
  for (const p of all("SELECT id, name, project_no, work_order_date, start_date, created_at, stage FROM projects WHERE COALESCE(status, 'Active') = 'Active'")) {
    const base = String(p.work_order_date || p.start_date || p.created_at || t).slice(0, 10);
    const label = p.project_no || p.name;
    // only projects entered from the day meetings started (1 Dec 2026); older ones get theirs with "＋ Meeting"
    if (String(p.created_at || '').slice(0, 10) >= SINCE && base >= addDays(t, -30)) {
      for (const [kind, due] of [['Order transfer meeting', base], ["Heads' meeting", addDays(base, 2)], ['Customer kick-off', addDays(base, 7)]]) {
        if (!has.get(p.id, kind)) { add.run(p.id, kind, `${kind} · ${label}`, due); n++; }
      }
    }
    if (LIVE_STAGES.includes(p.stage) && !hasSince.get(p.id, 'Weekly site review', monday)) { add.run(p.id, 'Weekly site review', `Weekly site review · ${label}`, monday); n++; }
    if (p.stage === 'Handover' && !has.get(p.id, 'Handover meeting')) { add.run(p.id, 'Handover meeting', `Handover meeting · ${label}`, t); n++; }
  }
  return n;
}

export function list(user, q = {}) {
  ensurePending();
  const rows = all(`SELECT m.id, m.project_id, m.kind, m.title, m.due_date, m.status, m.chair, m.invited, m.started_at, m.ended_at, m.approved_at,
      p.name project_name, p.project_no, p.stage, (SELECT COUNT(*) FROM meeting_points x WHERE x.meeting_id = m.id AND x.status <> 'Suggested') points
    FROM meetings m LEFT JOIN projects p ON p.id = m.project_id WHERE m.status NOT IN ('Cancelled', 'Deleted') ${q.project_id ? 'AND m.project_id = ?' : ''}
    ORDER BY CASE m.status WHEN 'Live' THEN 0 WHEN 'Ended' THEN 1 WHEN 'Pending' THEN 2 ELSE 3 END, COALESCE(m.due_date, '9999'), m.id`, ...(q.project_id ? [Number(q.project_id)] : []))
    .filter(m => mayJoin(m, user)).map(m => ({ ...m, invited: J(m.invited, []), overdue: m.status === 'Pending' && m.due_date && m.due_date < today() }));
  return { rows, may_run: mayRun(user), kinds: KINDS, projects: mayRun(user) ? all("SELECT id, COALESCE(NULLIF(project_no, ''), code) || ' · ' || name label FROM projects WHERE COALESCE(status, 'Active') = 'Active' ORDER BY id DESC").map(p => ({ id: p.id, label: p.label })) : [] };
}

export function create(body = {}, user) {
  if (!mayRun(user)) throw new HttpError(403, 'Only the GM, the MD or a department head sets up meetings');
  const p = body.project_id ? one('SELECT id, name, project_no FROM projects WHERE id = ?', Number(body.project_id)) : null;
  if (body.project_id && !p) throw new HttpError(400, 'Project not found');
  const kind = KINDS.includes(body.kind) ? body.kind : 'Other meeting';
  const title = String(body.title || '').trim() || `${kind}${p ? ' · ' + (p.project_no || p.name) : ''}`;
  const r = db.prepare("INSERT INTO meetings (project_id, kind, title, due_date, status, created_by) VALUES (?, ?, ?, ?, 'Pending', ?)").run(p?.id || null, kind, title.slice(0, 200), body.due_date || today(), user.name);
  audit(user.name, 'meetings', Number(r.lastInsertRowid), 'create', title);
  return get(r.lastInsertRowid, user);
}

// ---------------------------------------------------------------- what is stuck on the project (the agenda)
export function agenda(projectId) {
  if (!projectId) return [];
  const t = today(), out = [];
  const pick = (head, rows, fmt) => { if (rows.length) out.push({ head, items: rows.slice(0, 8).map(fmt), more: Math.max(0, rows.length - 8) }); };
  pick('Vendor POs late', all("SELECT po_no, delivery_date, (SELECT name FROM vendors v WHERE v.id = vendor_id) vendor FROM purchase_orders WHERE project_id = ? AND status IN ('Approved', 'Partially Received') AND delivery_date < ? ORDER BY delivery_date", projectId, t),
    r => `${r.po_no} · ${r.vendor || ''} · was due ${r.delivery_date}`);
  pick('Requisitions waiting for approval', all("SELECT req_no, date FROM requisitions WHERE project_id = ? AND status = 'Submitted' ORDER BY date", projectId), r => `${r.req_no} · since ${r.date}`);
  pick('Gantt activities behind', all("SELECT name, plan_finish, COALESCE(progress, 0) progress FROM schedule_activities WHERE project_id = ? AND plan_finish < ? AND actual_finish IS NULL AND COALESCE(progress, 0) < 100 ORDER BY plan_finish", projectId, t),
    r => `${r.name} · was due ${r.plan_finish} · ${r.progress}% done`);
  pick('Material sent, site has not confirmed', all("SELECT challan_no, date FROM challans WHERE project_id = ? AND status = 'Dispatched' ORDER BY date", projectId), r => `${r.challan_no} · sent ${r.date}`);
  pick('QC points open', all("SELECT stage, date, status FROM project_qc WHERE project_id = ? AND COALESCE(status, '') NOT IN ('', 'Pass', 'Passed', 'Closed', 'Accepted', 'Done') ORDER BY date", projectId), r => `${r.stage || 'QC'} · ${r.status} · ${r.date || ''}`);
  return out;
}
// Points of this project's earlier meetings whose task is not done yet.
function openFromBefore(m) {
  if (!m.project_id) return [];
  return all(`SELECT x.id, x.what, x.department, x.owner, x.due_date, x.priority, x.task_id, t.task_no, t.status task_status, mm.title meeting, mm.id meeting_id FROM meeting_points x
      JOIN meetings mm ON mm.id = x.meeting_id LEFT JOIN work_tasks t ON t.id = x.task_id
    WHERE mm.project_id = ? AND mm.id <> ? AND mm.status = 'Approved' AND x.status = 'Open' AND COALESCE(t.status, '') NOT IN ('Done', 'Cancelled') ORDER BY x.due_date`, m.project_id, m.id)
    .map(r => ({ ...r, late: r.due_date && r.due_date < today() }));
}

export function get(id, user) {
  const m = load(id);
  if (!mayJoin(m, user)) throw new HttpError(403, 'You are not invited to this meeting');
  const p = m.project_id ? one('SELECT id, name, project_no, code, stage, site FROM projects WHERE id = ?', m.project_id) : null;
  const pieces = all('SELECT status, COUNT(*) n FROM meeting_pieces WHERE meeting_id = ? GROUP BY status', m.id);
  return {
    ...m, invited: invitedOf(m), attendees: J(m.attendees, []), agenda: J(m.agenda, null) || agenda(m.project_id), project: p,
    lines: all('SELECT id, t_ms, speaker, department, text, sure FROM meeting_lines WHERE meeting_id = ? ORDER BY t_ms, id', m.id),
    points: all('SELECT x.*, t.task_no, t.status task_status FROM meeting_points x LEFT JOIN work_tasks t ON t.id = x.task_id WHERE x.meeting_id = ? ORDER BY x.id', m.id),
    before: openFromBefore(m), pieces: Object.fromEntries(pieces.map(r => [r.status, r.n])),
    me: { name: user.name, chair: isChair(m, user), may_run: mayRun(user), department: deptOf(user.name) },
    users: all('SELECT name FROM users WHERE active = 1 ORDER BY name').map(u => u.name), server_now: Date.now(), speech: !!ai.aiConfig().whisper,
  };
}

// ---------------------------------------------------------------- live meeting
export function start(id, body = {}, user) {
  const m = load(id);
  if (!mayRun(user)) throw new HttpError(403, 'Only the GM, the MD or a department head starts a meeting');
  if (m.status !== 'Pending') throw new HttpError(400, `This meeting is ${m.status}`);
  const live = one("SELECT id, title FROM meetings WHERE status = 'Live' AND chair = ? AND id <> ?", user.name, m.id);
  if (live) throw new HttpError(409, `You are chairing “${live.title}”: end it first`);
  const users = new Set(all('SELECT name FROM users WHERE active = 1').map(u => u.name));
  const invited = [...new Set((body.invited || []).filter(n => users.has(n)))];
  db.prepare("UPDATE meetings SET status = 'Live', chair = ?, invited = ?, attendees = ?, agenda = ?, started_at = ? WHERE id = ?")
    .run(user.name, JSON.stringify(invited), JSON.stringify([{ name: user.name, department: deptOf(user.name), at: stamp(), chair: true }]), JSON.stringify(agenda(m.project_id)), stamp(), m.id);
  notify({ userNames: invited, kind: 'meeting', title: `Meeting started: ${m.title}`, body: `${user.name} started it. Open it on your phone, press Join and keep the phone in front of you.`, link: `#/meetings/${m.id}` }, user);
  audit(user.name, 'meetings', m.id, 'start', `${invited.length} invited`);
  return get(m.id, user);
}
export function join(id, body = {}, user) {
  const m = load(id);
  if (!mayJoin(m, user)) throw new HttpError(403, 'You are not invited to this meeting');
  if (m.status !== 'Live') throw new HttpError(400, m.status === 'Pending' ? 'The meeting has not started yet' : 'The meeting has ended');
  const att = J(m.attendees, []);
  const remote = !!body.remote;
  const me = att.find(a => a.name === user.name);
  if (me) me.remote = remote; else att.push({ name: user.name, department: deptOf(user.name), at: stamp(), remote });
  db.prepare('UPDATE meetings SET attendees = ? WHERE id = ?').run(JSON.stringify(att), m.id);
  return { server_now: Date.now(), attendees: att };
}

// The sound level at a phone: [[t_ms (server clock), dBFS], …] a few times a second.
export function levels(id, body = {}, user) {
  const m = load(id);
  if (m.status !== 'Live') return { ok: false };
  if (!J(m.attendees, []).some(a => a.name === user.name)) throw new HttpError(403, 'Join the meeting first');
  const lo = Date.parse(m.started_at.replace(' ', 'T')) - 60_000, hi = Date.now() + 60_000;
  const ins = db.prepare('INSERT INTO meeting_levels (meeting_id, user_name, t_ms, db) VALUES (?, ?, ?, ?)');
  let n = 0;
  tx(() => { for (const [t, d] of (Array.isArray(body.samples) ? body.samples : []).slice(0, 400)) if (t >= lo && t <= hi && Number.isFinite(d)) { ins.run(m.id, user.name, Math.round(t), Math.max(-100, Math.min(0, d))); n++; } });
  return { ok: true, n };
}

// Who spoke between from and to: the person whose phone was clearly the loudest; null when no one clearly was.
export function speakerFor(rows, fromMs, toMs) {
  const by = new Map();
  for (const r of rows) if (r.t_ms >= fromMs && r.t_ms <= toMs) { const s = by.get(r.user_name) || { sum: 0, n: 0 }; s.sum += r.db; s.n++; by.set(r.user_name, s); }
  const avg = [...by].map(([name, s]) => ({ name, db: s.sum / s.n })).sort((a, b) => b.db - a.db);
  if (!avg.length || avg[0].db < SILENT_DB) return null;
  if (avg[1] && avg[0].db - avg[1].db < MARGIN_DB) return null;
  return avg[0].name;
}

// A piece of the recording (16 kHz WAV) from the chair's device, or from someone joining from elsewhere (remote).
export function piece(id, q = {}, buf, user) {
  const m = load(id);
  if (m.status !== 'Live') throw new HttpError(400, 'The meeting is not live');
  const att = J(m.attendees, []).find(a => a.name === user.name);
  const remote = !!att?.remote;
  if (!(m.chair === user.name || remote)) throw new HttpError(403, "Only the chair's device (or someone joining from outside the room) records");
  if (!buf?.length) throw new HttpError(400, 'Empty recording');
  const start = Number(q.start_ms) || Date.now(), dur = Number(q.dur_ms) || 0;
  const dir = path.join(AUDIO, String(m.id));
  fs.mkdirSync(dir, { recursive: true });
  const r = db.prepare("INSERT INTO meeting_pieces (meeting_id, by_name, remote, start_ms, dur_ms, status) VALUES (?, ?, ?, ?, ?, 'waiting')").run(m.id, user.name, remote ? 1 : 0, start, dur);
  const file = path.join(dir, `${r.lastInsertRowid}.wav`);
  fs.writeFileSync(file, buf);
  db.prepare('UPDATE meeting_pieces SET file = ? WHERE id = ?').run(file, r.lastInsertRowid);
  transcribeWaiting(m.id).catch(() => {}); // in the background: the recorder does not wait for the speech server
  return { ok: true, piece: Number(r.lastInsertRowid) };
}

const running = new Set();
// Every piece still waiting (the speech server was off, or busy) is transcribed in order; the file is removed once done.
export async function transcribeWaiting(meetingId) {
  if (running.has(meetingId) || !ai.aiConfig().whisper) return 0;
  running.add(meetingId);
  let n = 0;
  try {
    for (;;) {
      const p = one("SELECT * FROM meeting_pieces WHERE meeting_id = ? AND status IN ('waiting', 'error') AND COALESCE(error, '') NOT LIKE 'gave up%' ORDER BY start_ms LIMIT 1", meetingId);
      if (!p) break;
      let segs;
      try { segs = (await ai.transcribeTimed(fs.readFileSync(p.file))).segments; }
      catch (e) {
        const tries = (Number(String(p.error || '').match(/^(\d+)×/)?.[1]) || 0) + 1;
        db.prepare("UPDATE meeting_pieces SET status = 'error', error = ? WHERE id = ?").run(tries >= 3 ? `gave up: ${e.message}` : `${tries}× ${e.message}`, p.id);
        if (e.status === 503 || e.status === 400) break; // the server is not there: try again with the next piece
        continue;
      }
      const lv = p.remote ? [] : all('SELECT user_name, t_ms, db FROM meeting_levels WHERE meeting_id = ? AND t_ms BETWEEN ? AND ?', meetingId, p.start_ms - 1000, p.start_ms + (p.dur_ms || 60000) + 1000);
      const ins = db.prepare('INSERT INTO meeting_lines (meeting_id, piece_id, t_ms, end_ms, speaker, department, text, sure) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      tx(() => {
        for (const s of segs) {
          const text = String(s.text || '').trim();
          if (!text || /^\[(blank_audio|music|silence|noise)[^\]]*\]$|^\((.*)\)$/i.test(text)) continue;
          const from = p.start_ms + Math.round((s.start || 0) * 1000), to = p.start_ms + Math.round((s.end ?? (p.dur_ms / 1000)) * 1000);
          const who = p.remote ? p.by_name : speakerFor(lv, from, to);
          ins.run(meetingId, p.id, from, to, who || 'Unclear', who ? deptOf(who) : '', text, who ? 1 : 0);
        }
        db.prepare("UPDATE meeting_pieces SET status = 'done', error = NULL, file = NULL WHERE id = ?").run(p.id);
      });
      try { fs.unlinkSync(p.file); } catch { /* already gone */ }
      n++;
    }
  } finally { running.delete(meetingId); }
  return n;
}
export async function retranscribe(id, user) {
  const m = load(id);
  if (!isChair(m, user) && !mayRun(user)) throw new HttpError(403, 'Only the chair');
  if (!ai.aiConfig().whisper) throw new HttpError(400, 'The speech server is not set up: add its address in Settings → AI Assistant');
  db.prepare("UPDATE meeting_pieces SET status = 'waiting', error = NULL WHERE meeting_id = ? AND status = 'error'").run(m.id);
  const n = await transcribeWaiting(m.id);
  return { transcribed: n, ...get(m.id, user) };
}

// ---------------------------------------------------------------- points to fix
export function savePoint(id, body = {}, user) {
  const m = load(id);
  if (!mayJoin(m, user)) throw new HttpError(403, 'You are not invited to this meeting');
  if (!['Live', 'Ended'].includes(m.status)) throw new HttpError(400, m.status === 'Approved' ? 'The minutes are approved: points are now tasks' : 'Start the meeting first');
  const what = String(body.what ?? '').trim();
  const row = { what, department: String(body.department || '').trim() || null, owner: String(body.owner || '').trim() || null, due_date: body.due_date || null,
    priority: PRIORITIES.includes(body.priority) ? body.priority : 'Normal' };
  if (body.id) {
    const x = one('SELECT * FROM meeting_points WHERE id = ? AND meeting_id = ?', Number(body.id), m.id);
    if (!x) throw new HttpError(404, 'Point not found');
    if (x.created_by !== user.name && !isChair(m, user)) throw new HttpError(403, 'Only the person who wrote it or the chair changes a point');
    const status = ['Open', 'Suggested', 'Dropped'].includes(body.status) && isChair(m, user) ? body.status : x.status;
    if (!what) throw new HttpError(400, 'Write what has to be fixed');
    db.prepare('UPDATE meeting_points SET what = ?, department = ?, owner = ?, due_date = ?, priority = ?, status = ? WHERE id = ?').run(row.what, row.department, row.owner, row.due_date, row.priority, status, x.id);
  } else {
    if (!what) throw new HttpError(400, 'Write what has to be fixed');
    db.prepare("INSERT INTO meeting_points (meeting_id, what, department, owner, due_date, priority, status, source, created_by) VALUES (?, ?, ?, ?, ?, ?, 'Open', 'form', ?)").run(m.id, row.what, row.department, row.owner, row.due_date, row.priority, user.name);
  }
  return get(m.id, user);
}
export function removePoint(id, pointId, user) {
  const m = load(id);
  const x = one('SELECT * FROM meeting_points WHERE id = ? AND meeting_id = ?', Number(pointId), m.id);
  if (!x) throw new HttpError(404, 'Point not found');
  if (m.status === 'Approved') throw new HttpError(400, 'The minutes are approved');
  if (x.created_by !== user.name && !isChair(m, user)) throw new HttpError(403, 'Only the person who wrote it or the chair removes a point');
  db.prepare('DELETE FROM meeting_points WHERE id = ?').run(x.id);
  return get(m.id, user);
}

// ---------------------------------------------------------------- end, minutes, approval
export function end(id, user) {
  const m = load(id);
  if (!isChair(m, user)) throw new HttpError(403, 'Only the chair ends the meeting');
  if (m.status !== 'Live') throw new HttpError(400, `This meeting is ${m.status}`);
  db.prepare("UPDATE meetings SET status = 'Ended', ended_at = ?, minutes_state = 'drafting' WHERE id = ?").run(stamp(), m.id);
  audit(user.name, 'meetings', m.id, 'end', '');
  (async () => { await transcribeWaiting(m.id).catch(() => {}); await draftMinutes(m.id); })().catch(e => db.prepare("UPDATE meetings SET minutes_state = ? WHERE id = ?").run(`failed: ${e.message}`.slice(0, 300), m.id));
  return get(m.id, user);
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, Math.floor(n * 0.4))}\n[… middle of the meeting left out …]\n${s.slice(-Math.floor(n * 0.6))}` : s);
// The AI's draft: summary, decisions, issues by department, risks, and action items the form did not have (as suggestions).
export async function draftMinutes(id) {
  const m = load(id);
  const p = m.project_id ? one('SELECT name, project_no, stage FROM projects WHERE id = ?', m.project_id) : null;
  const lines = all('SELECT speaker, department, text FROM meeting_lines WHERE meeting_id = ? ORDER BY t_ms, id', m.id);
  const points = all("SELECT what, department, owner, due_date FROM meeting_points WHERE meeting_id = ? AND status = 'Open'", m.id);
  const att = J(m.attendees, []);
  const ag = J(m.agenda, []);
  const transcript = clip(lines.map(l => `${l.speaker}${l.department ? ` (${l.department})` : ''}: ${l.text}`).join('\n'), 14000);
  const fallback = () => [
    `Meeting: ${m.title}`, `Date: ${String(m.started_at || '').slice(0, 10)} · Chair: ${m.chair || ''}`, `Present: ${att.map(a => a.name).join(', ')}`, '',
    'Points to fix:', ...points.map((x, i) => `${i + 1}. ${x.what}${x.department ? ` [${x.department}]` : ''}${x.owner ? ` – ${x.owner}` : ''}${x.due_date ? ` by ${x.due_date}` : ''}`), '',
    lines.length ? '' : 'No recording was transcribed: write the discussion here.'].join('\n');
  if (!lines.length) { db.prepare("UPDATE meetings SET minutes = COALESCE(minutes, ?), minutes_state = 'no transcript' WHERE id = ?").run(fallback(), m.id); return; }
  const sys = 'You write the minutes of a project meeting of WIESPL, a company that builds modular operation theatres and HVAC for hospitals. Use only what is in the transcript and the points. The transcript may mix English, Hindi and Marathi: write the minutes in simple English. Be short and specific: names, dates, quantities.';
  const ask = `Meeting: ${m.title}\nProject: ${p ? `${p.project_no || ''} ${p.name} (stage ${p.stage || '-'})` : '-'}\nPresent: ${att.map(a => `${a.name}${a.department ? ` (${a.department})` : ''}`).join(', ')}\n`
    + `Agenda (what is stuck): ${ag.map(a => `${a.head}: ${a.items.join('; ')}`).join(' | ') || '-'}\n`
    + `Points to fix already written down:\n${points.map(x => `- ${x.what} [${x.department || '-'}] ${x.owner || ''} ${x.due_date || ''}`).join('\n') || '-'}\n\nTranscript:\n${transcript}\n\n`
    + 'Write the minutes with exactly these headings:\nSUMMARY\nDECISIONS\nISSUES BY DEPARTMENT\nRISKS TO THE DEADLINE\nACTION ITEMS NOT IN THE LIST\n'
    + 'Under ACTION ITEMS NOT IN THE LIST, one per line: "- what | department | person | due date (YYYY-MM-DD or blank)". Only items that were said and are not in the points above; write "- none" if there are none.';
  let text;
  try { text = await ai.complete([{ role: 'system', content: sys }, { role: 'user', content: ask }], 1200); }
  catch (e) { db.prepare("UPDATE meetings SET minutes = COALESCE(minutes, ?), minutes_state = ? WHERE id = ?").run(fallback(), `AI not available: ${e.message}`.slice(0, 300), m.id); return; }
  const [body, act = ''] = text.split(/ACTION ITEMS NOT IN THE LIST\s*:?/i);
  const users = new Set(all('SELECT name FROM users WHERE active = 1').map(u => u.name));
  const ins = db.prepare("INSERT INTO meeting_points (meeting_id, what, department, owner, due_date, priority, status, source, created_by) VALUES (?, ?, ?, ?, ?, 'Normal', 'Suggested', 'ai', 'AI')");
  // a suggestion that is the same as a point already written (most of its words) is left out
  const words = s => new Set(String(s).toLowerCase().replace(/\[[^\]]*\]/g, ' ').split(/[^a-z0-9]+/).filter(w => w.length > 2));
  const have = all("SELECT what FROM meeting_points WHERE meeting_id = ? AND status <> 'Dropped'", m.id).map(x => words(x.what));
  const dup = w => have.some(h => { const both = [...w].filter(x => h.has(x)).length; return both / Math.max(1, Math.min(w.size, h.size)) >= 0.6; });
  const plain = s => s.replace(/\*\*|__/g, '').replace(/^#+\s*/gm, '');
  tx(() => {
    for (const l of plain(act).split('\n').map(x => x.replace(/^\s*[-*•\d.)]+\s*/, '').trim()).filter(x => x && !/^none\b/i.test(x)).slice(0, 15)) {
      const [what0, dept, who, due] = l.split('|').map(x => (x || '').trim());
      const what = what0.replace(/\s*\[[^\]]*\]\s*$/, '').trim();
      if (!what || dup(words(what))) continue;
      have.push(words(what));
      ins.run(m.id, what.slice(0, 400), COMPANY_DEPARTMENTS.includes(dept) ? dept : null, users.has(who) ? who : null, /^\d{4}-\d{2}-\d{2}$/.test(due || '') ? due : null);
    }
    db.prepare("UPDATE meetings SET minutes = ?, minutes_state = 'drafted' WHERE id = ?").run(plain(body).replace(/[\s*#]+$/, '').trim().slice(0, 20000), m.id);
  });
}

// The chair corrects the minutes and the speakers ("Unclear" → the right person) before approving.
export function saveMinutes(id, body = {}, user) {
  const m = load(id);
  if (!isChair(m, user)) throw new HttpError(403, 'Only the chair edits the minutes');
  if (m.status !== 'Ended') throw new HttpError(400, m.status === 'Approved' ? 'The minutes are approved' : 'End the meeting first');
  tx(() => {
    if (typeof body.minutes === 'string') db.prepare("UPDATE meetings SET minutes = ?, minutes_state = CASE WHEN minutes_state = 'drafting' THEN minutes_state ELSE 'edited' END WHERE id = ?").run(body.minutes.slice(0, 20000), m.id);
    for (const l of Array.isArray(body.speakers) ? body.speakers : []) {
      const who = String(l.speaker || '').trim();
      if (who) db.prepare('UPDATE meeting_lines SET speaker = ?, department = ?, sure = 1 WHERE id = ? AND meeting_id = ?').run(who, deptOf(who), Number(l.id), m.id);
    }
  });
  return get(m.id, user);
}
export async function redraft(id, user) {
  const m = load(id);
  if (!isChair(m, user)) throw new HttpError(403, 'Only the chair');
  if (m.status !== 'Ended') throw new HttpError(400, 'Only an ended meeting');
  db.prepare("DELETE FROM meeting_points WHERE meeting_id = ? AND status = 'Suggested'").run(m.id);
  db.prepare("UPDATE meetings SET minutes = NULL, minutes_state = 'drafting' WHERE id = ?").run(m.id);
  await draftMinutes(m.id);
  return get(m.id, user);
}

// Approved: every open point becomes a task for its owner; the attendees get the minutes; the journey's heads' meeting ticks.
export function approve(id, user) {
  const m = load(id);
  if (!isChair(m, user) && !mayRun(user)) throw new HttpError(403, 'Only the chair approves the minutes');
  if (m.status !== 'Ended') throw new HttpError(400, m.status === 'Approved' ? 'Already approved' : 'End the meeting first');
  if (!String(m.minutes || '').trim()) throw new HttpError(400, 'Write the minutes first');
  const pts = all("SELECT * FROM meeting_points WHERE meeting_id = ? AND status = 'Open'", m.id);
  const noOwner = pts.filter(x => !x.owner);
  if (noOwner.length) throw new HttpError(400, `Give each point a person: ${noOwner.map(x => `“${x.what.slice(0, 40)}”`).join(', ')}`);
  const users = new Set(all('SELECT name FROM users WHERE active = 1').map(u => u.name));
  const bad = pts.filter(x => !users.has(x.owner));
  if (bad.length) throw new HttpError(400, `${bad.map(x => x.owner).join(', ')} has no active login: choose someone from the list`);
  const actor = { ...user, role: 'admin' }; // the chair's approval is the authority to give these tasks
  const made = tx(() => {
    const out = [];
    for (const x of pts) {
      const t = insertRow('work_tasks', { title: `${m.title}: ${x.what}`.slice(0, 200), assigned_to: x.owner, assigned_by: user.name, priority: x.priority || 'Normal', category: COMPANY_DEPARTMENTS.includes(x.department) ? x.department : 'General',
        start_date: today(), due_date: x.due_date || addDays(today(), 7), status: 'To do', project_id: m.project_id || null,
        description: [`From the meeting “${m.title}” of ${String(m.started_at || '').slice(0, 10)} (chair ${m.chair}).`, x.department ? `Department: ${x.department}` : null, `Minutes: #/meetings/${m.id}`].filter(Boolean).join('\n') }, actor, { system: true });
      db.prepare('UPDATE meeting_points SET task_id = ? WHERE id = ?').run(t.id, x.id);
      out.push(t);
    }
    db.prepare("UPDATE meeting_points SET status = 'Dropped' WHERE meeting_id = ? AND status = 'Suggested'").run(m.id);
    db.prepare("UPDATE meetings SET status = 'Approved', approved_at = ?, approved_by = ? WHERE id = ?").run(stamp(), user.name, m.id);
    return out;
  });
  const names = [...new Set([...J(m.attendees, []).map(a => a.name), ...invitedOf(m)])];
  notify({ userNames: names, kind: 'meeting', title: `Minutes approved: ${m.title}`, body: `${made.length} point(s) given as tasks`, link: `#/meetings/${m.id}` }, user);
  db.prepare('DELETE FROM meeting_levels WHERE meeting_id = ?').run(m.id); // only needed to name the speakers
  audit(user.name, 'meetings', m.id, 'approve', `${made.length} task(s)`);
  return get(m.id, user);
}
// Delete a meeting (testing, a wrong meeting): its transcript, recording, phone levels and points go; tasks made from its
// points go too unless someone has already finished them. The row stays as "Deleted" so the CRM does not make the same
// automatic meeting again.
export function remove(id, user) {
  const m = load(id);
  if (!mayRun(user)) throw new HttpError(403, 'Only the GM, the MD or a department head deletes a meeting');
  if (m.status === 'Live' && !isChair(m, user)) throw new HttpError(409, `${m.chair} is running this meeting now: they end it first`);
  const tasks = all('SELECT t.id, t.status FROM meeting_points x JOIN work_tasks t ON t.id = x.task_id WHERE x.meeting_id = ?', m.id);
  const keep = tasks.filter(t => t.status === 'Done').length;
  tx(() => {
    for (const t of tasks) if (t.status !== 'Done') db.prepare('DELETE FROM work_tasks WHERE id = ?').run(t.id);
    for (const t of ['meeting_points', 'meeting_lines', 'meeting_levels', 'meeting_pieces']) db.prepare(`DELETE FROM ${t} WHERE meeting_id = ?`).run(m.id);
    db.prepare("UPDATE meetings SET status = 'Deleted', minutes = NULL, agenda = NULL, attendees = NULL, invited = NULL WHERE id = ?").run(m.id);
  });
  try { fs.rmSync(path.join(AUDIO, String(m.id)), { recursive: true, force: true }); } catch { /* no recording */ }
  audit(user.name, 'meetings', m.id, 'delete', `${m.title} (${m.status}); ${tasks.length - keep} task(s) removed${keep ? `, ${keep} done task(s) kept` : ''}`);
  return { ok: true, tasks_removed: tasks.length - keep, tasks_kept: keep };
}
export function cancel(id, user) {
  const m = load(id);
  if (!mayRun(user)) throw new HttpError(403, 'Only the GM, the MD or a department head');
  if (!['Pending'].includes(m.status)) throw new HttpError(400, 'Only a meeting not started yet can be cancelled');
  db.prepare("UPDATE meetings SET status = 'Cancelled' WHERE id = ?").run(m.id);
  audit(user.name, 'meetings', m.id, 'cancel', '');
  return { ok: true };
}
