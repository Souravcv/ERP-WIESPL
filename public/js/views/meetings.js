// Project meetings (owner, 1 Dec 2026): the meetings each site is due to hold, and the meeting room.
// The chair's device records the room in 30-second pieces (the speech model reads 30 s at a time); everyone else joins on their own phone, which sends only how
// loud it is there (several times a second), so each line of the transcript gets the name of the person nearest to it.
// Points to fix are written during the meeting; at the end the AI drafts the minutes, the chair approves them and the
// points become tasks. Spec: docs/superpowers/specs/2026-12-01-project-meetings-design.md
import { h, api, toast, fail, modal, badge, fmtDate, today, busy, backLink } from '../ui.js';
import { COMPANY_DEPARTMENTS } from '../schema.js';

const PIECE_MS = 30000, LEVEL_MS = 250, SEND_MS = 2000;
const PRIORITIES = ['Urgent', 'High', 'Normal', 'Low'];
const hm = ms => new Date(ms).toTimeString().slice(0, 8);
const STATUS = { Pending: 'Pending', Live: '🔴 Live', Ended: 'Minutes to approve', Approved: '✅ Minutes approved' };

// ---------------------------------------------------------------- the list
export async function meetingsList(root) {
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const d = await api(`/meetings${q.get('project') ? `?project_id=${q.get('project')}` : ''}`);
  const groups = [['Live', '🔴 Live now: join'], ['Ended', '📝 Ended: minutes to approve'], ['Pending', '📅 Pending meetings'], ['Approved', '✅ Done']];
  const row = m => h('tr', { style: { cursor: 'pointer' }, onclick: () => { location.hash = `#/meetings/${m.id}`; } },
    h('td', h('b', m.kind), h('div.muted', { style: { fontSize: '12px' } }, m.project_no ? `${m.project_no} · ${m.project_name || ''}` : m.project_name || m.title)),
    h('td', m.stage || ''),
    h('td.nowrap', { style: { color: m.overdue ? 'var(--bad)' : '' } }, fmtDate(m.due_date), m.overdue ? ' · overdue' : ''),
    h('td', m.chair || ''), h('td.num', m.points || ''), h('td', badge(STATUS[m.status] || m.status)));
  const add = d.may_run ? h('button.btn.primary', { onclick: () => newMeeting(d).catch(fail) }, '＋ Meeting') : null;
  root.replaceChildren(
    h('div.page-head', h('h1', '🗣️ Project Meetings'), h('div.actions', add)),
    h('p.muted', 'The meetings each project is due to hold (order transfer, heads\' meeting, kick-off, weekly site review, handover). The chair starts it; everyone joins on their own phone; the room is recorded and the minutes are drafted for the chair to approve. Each point to fix becomes a task.'),
    ...groups.map(([st, label]) => {
      const rows = d.rows.filter(m => m.status === st);
      if (!rows.length) return null;
      return h('div.card.flush', h('div', { style: { padding: '14px 16px 0' } }, h('h2', `${label} (${rows.length})`)),
        h('div.table-wrap', h('table.data', h('thead', h('tr', ['Meeting', 'Stage', 'Due', 'Chair', 'Points', 'Status'].map(x => h('th', x)))), h('tbody', rows.slice(0, st === 'Approved' ? 30 : 500).map(row)))));
    }),
    d.rows.length ? null : h('div.card', h('p', 'No meetings yet. New projects get their meetings by themselves; use ＋ Meeting for others.')));
}

async function newMeeting(d) {
  const proj = h('select', h('option', { value: '' }, '— no project —'), d.projects.map(p => h('option', { value: p.id }, p.label)));
  const kind = h('select', d.kinds.map(k => h('option', k)));
  const due = h('input', { type: 'date', value: today() }), title = h('input', { placeholder: 'optional' });
  const m = await modal('New meeting', h('div.form-grid', h('label.span-2', 'Project', proj), h('label', 'Meeting', kind), h('label', 'Date', due), h('label.span-2', 'Title', title)),
    [{ label: 'Cancel', value: null }, { label: 'Add', cls: 'primary', action: () => api('/meetings', { method: 'POST', body: { project_id: proj.value || null, kind: kind.value, due_date: due.value, title: title.value } }) }]);
  if (m) location.hash = `#/meetings/${m.id}`;
}

// ---------------------------------------------------------------- sound: the level at this phone, and the recording
let session = null; // { stop() } while this page listens to the microphone
function stopSession() { try { session?.stop(); } catch { /* already stopped */ } session = null; }
window.addEventListener('hashchange', () => { if (session && !location.hash.startsWith(`#/meetings/${session.id}`)) { stopSession(); toast('Left the meeting page: the microphone is off'); } });

async function listen(id, { record, offset, onStatus }) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('The microphone works only on the https address of the CRM (or in the app). Open the CRM with https and join again.');
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: false } });
  const ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(stream);
  const an = ctx.createAnalyser(); an.fftSize = 2048; src.connect(an);
  const now = () => Date.now() + offset;
  const levels = [];
  const tmp = new Float32Array(an.fftSize);
  const lt = setInterval(() => { an.getFloatTimeDomainData(tmp); let s = 0; for (const v of tmp) s += v * v; levels.push([now(), Math.round(20 * Math.log10(Math.sqrt(s / tmp.length) + 1e-9) * 10) / 10]); }, LEVEL_MS);
  const st = setInterval(() => { if (!levels.length) return; const samples = levels.splice(0); api(`/meetings/${id}/levels`, { method: 'POST', body: { samples } }).catch(() => {}); }, SEND_MS);
  let lock = null;
  const keepAwake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* not allowed */ } };
  const onVis = () => { if (document.visibilityState === 'visible') keepAwake(); };
  document.addEventListener('visibilitychange', onVis); keepAwake();
  // the recording: raw sound → 16 kHz mono WAV pieces of 30 s, sent in order (kept and sent again if the network drops)
  let proc = null, pt = null, chunks = [], pieceStart = null, sent = 0, queue = [];
  if (record) {
    proc = ctx.createScriptProcessor(4096, 1, 1);
    src.connect(proc); proc.connect(ctx.destination);
    proc.onaudioprocess = e => { const d = e.inputBuffer.getChannelData(0); if (pieceStart == null) pieceStart = now() - (d.length / ctx.sampleRate) * 1000; chunks.push(new Float32Array(d)); };
    const flush = () => {
      if (!chunks.length) return;
      const parts = chunks; chunks = []; const start = pieceStart; pieceStart = null;
      const n = parts.reduce((s, c) => s + c.length, 0), all = new Float32Array(n); let o = 0; for (const c of parts) { all.set(c, o); o += c.length; }
      queue.push({ start, dur: Math.round((n / ctx.sampleRate) * 1000), wav: wav16k(all, ctx.sampleRate) });
    };
    const send = async () => {
      while (queue.length) {
        const p = queue[0];
        try { await api(`/meetings/${id}/piece?start_ms=${Math.round(p.start)}&dur_ms=${p.dur}`, { method: 'POST', raw: p.wav }); queue.shift(); sent++; }
        catch { onStatus?.(`⚠ ${queue.length} piece(s) waiting to send: check the network`); return; }
      }
      onStatus?.(`🔴 Recording · ${sent} piece(s) sent`);
    };
    pt = setInterval(() => { flush(); send(); }, PIECE_MS);
    onStatus?.('🔴 Recording…');
    session = { id, stop: async () => { clearInterval(pt); flush(); await send(); cleanup(); }, pending: () => queue.length };
  } else session = { id, stop: () => cleanup(), pending: () => 0 };
  function cleanup() {
    clearInterval(lt); clearInterval(st);
    if (levels.length) api(`/meetings/${id}/levels`, { method: 'POST', body: { samples: levels.splice(0) } }).catch(() => {});
    try { proc?.disconnect(); src.disconnect(); } catch { /* gone */ }
    stream.getTracks().forEach(t => t.stop()); ctx.close().catch(() => {});
    document.removeEventListener('visibilitychange', onVis); lock?.release?.().catch(() => {});
  }
  return session;
}
function wav16k(pcm, rate) {
  const ratio = rate / 16000, n = Math.floor(pcm.length / ratio), out = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); out.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, 16000, true); out.setUint32(28, 32000, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true); w(36, 'data'); out.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(i * ratio), b = Math.min(pcm.length, Math.floor((i + 1) * ratio)); let s = 0; for (let k = a; k < b; k++) s += pcm[k];
    out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s / Math.max(1, b - a))) * 0x7fff, true);
  }
  return new Uint8Array(out.buffer);
}

// ---------------------------------------------------------------- the meeting room
export async function meetingView(root, id) {
  let m = await api(`/meetings/${id}`);
  let offset = m.server_now - Date.now();
  const me = m.me;
  const listening = () => session?.id === String(id);
  const status = h('div', { style: { fontWeight: 600 } });
  let poll = null;
  const reload = async () => { m = await api(`/meetings/${id}`); offset = m.server_now - Date.now(); draw(); };
  const stopPoll = () => { clearInterval(poll); poll = null; };
  const sig = x => [x.status, x.minutes_state, x.lines.length, x.points.length, x.attendees.length, x.pieces.waiting || 0].join('|');
  const ensurePoll = () => {
    if (poll) return;
    poll = setInterval(() => {
      if (!location.hash.startsWith(`#/meetings/${id}`) || !(m.status === 'Live' || m.minutes_state === 'drafting')) return stopPoll();
      api(`/meetings/${id}`).then(x => { const changed = sig(x) !== sig(m); m = x; if (changed && !document.activeElement?.matches?.('input, textarea, select')) draw(); }).catch(() => {});
    }, 6000);
  };
  window.addEventListener('hashchange', stopPoll, { once: true });

  const pointsCard = () => {
    const open = m.status === 'Live' || m.status === 'Ended';
    const f = { what: h('input', { placeholder: 'What has to be fixed / done' }), department: h('select', h('option', { value: '' }, 'Department'), COMPANY_DEPARTMENTS.map(x => h('option', x))),
      owner: h('select', h('option', { value: '' }, 'Who'), m.users.map(x => h('option', x))), due: h('input', { type: 'date' }), priority: h('select', PRIORITIES.map(x => h('option', x))) };
    f.priority.value = 'Normal';
    for (const el of [f.department, f.owner, f.due, f.priority]) Object.assign(el.style, { width: 'auto', flex: '1 1 150px' });
    const add = open ? h('div.grid', { style: { gap: '6px', marginBottom: '8px' } }, f.what,
      h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, f.department, f.owner, f.due, f.priority,
        h('button.btn.primary', { onclick: busy(async () => { m = await api(`/meetings/${id}/points`, { method: 'POST', body: { what: f.what.value, department: f.department.value, owner: f.owner.value, due_date: f.due.value || null, priority: f.priority.value } }); draw(); }) }, '＋ Add point'))) : null;
    const pts = m.points.filter(x => x.status !== 'Dropped');
    const editRow = x => {
      const sel = (opts, v, blank) => { const s = h('select', h('option', { value: '' }, blank), opts.map(o => h('option', o))); s.value = v || ''; return s; };
      const o = sel(m.users, x.owner, 'Who'), dp = sel(COMPANY_DEPARTMENTS, x.department, 'Department'), du = h('input', { type: 'date', value: x.due_date || '' });
      const save = st => busy(async () => { m = await api(`/meetings/${id}/points`, { method: 'POST', body: { id: x.id, what: x.what, department: dp.value, owner: o.value, due_date: du.value || null, priority: x.priority, status: st || x.status } }); draw(); });
      return [dp, o, du, h('button.btn.small', { onclick: save() }, 'Save'), x.status === 'Suggested' ? [h('button.btn.small.primary', { onclick: save('Open') }, '✔ Keep'), h('button.btn.small', { onclick: save('Dropped') }, '✖ Drop')] : null];
    };
    return h('div.card', h('h2', `🛠 Points to fix (${pts.filter(x => x.status === 'Open').length})`), add,
      pts.length ? h('div.table-wrap', h('table.data', h('thead', h('tr', ['Point', 'Department', 'Who', 'Due', 'Priority', ''].map(x => h('th', x)))),
        h('tbody', pts.map(x => h('tr', { style: { background: x.status === 'Suggested' ? 'var(--warn-bg, #fff7e0)' : '' } },
          h('td', x.status === 'Suggested' ? h('span.muted', '🤖 suggested: ') : null, x.what, h('div.muted', { style: { fontSize: '11px' } }, x.task_no ? `Task ${x.task_no} · ${x.task_status}` : `by ${x.created_by}`)),
          ...(open && me.chair ? [h('td', { colspan: 4 }, h('div', { style: { display: 'flex', gap: '4px', flexWrap: 'wrap' } }, editRow(x)))] : [h('td', x.department || ''), h('td', x.owner || h('span', { style: { color: 'var(--bad)' } }, 'nobody yet')), h('td.nowrap', fmtDate(x.due_date)), h('td', x.priority || '')]),
          h('td', open && (me.chair || x.created_by === me.name) ? h('button.btn.small', { title: 'Remove', onclick: busy(async () => { m = await api(`/meetings/${id}/points/${x.id}`, { method: 'DELETE' }); draw(); }) }, '🗑') : null)))))) : h('p.muted', 'No points yet.'));
  };
  const agendaCard = () => (m.agenda?.length || m.before?.length) ? h('div.card', h('h2', '📋 Agenda: what is stuck on this project'),
    m.before.length ? h('div', h('b', `Open from earlier meetings (${m.before.length})`), h('ul', m.before.map(x => h('li', { style: { color: x.late ? 'var(--bad)' : '' } }, `${x.what} – ${x.owner || ''}${x.due_date ? `, due ${fmtDate(x.due_date)}` : ''}${x.task_no ? ` (${x.task_no} ${x.task_status})` : ''}`)))) : null,
    (m.agenda || []).map(a => h('div', h('b', a.head), h('ul', a.items.map(i => h('li', i)), a.more ? h('li.muted', `+${a.more} more`) : null)))) : null;
  const transcriptCard = (editable) => {
    const sel = l => { const s = h('select', { style: { width: 'auto', fontSize: '12px' }, 'data-line': l.id }, h('option', { value: '' }, l.speaker), m.users.filter(u => u !== l.speaker).map(u => h('option', u))); return s; };
    const waiting = (m.pieces.waiting || 0) + (m.pieces.error || 0);
    return h('div.card', h('h2', `🎙 Transcript (${m.lines.length} lines)`),
      waiting ? h('p', { style: { color: 'var(--warn)' } }, `${waiting} recorded piece(s) not transcribed yet${m.speech ? '' : ': the speech server is not set up (Settings → AI Assistant). The recording is kept.'}`,
        m.speech && (me.chair || me.may_run) ? h('button.btn.small', { style: { marginLeft: '8px' }, onclick: busy(async () => { m = await api(`/meetings/${id}/transcribe`, { method: 'POST' }); toast(`${m.transcribed} piece(s) transcribed`); draw(); }) }, '↻ Transcribe now') : null) : null,
      m.lines.length ? h('div', { style: { maxHeight: '50vh', overflow: 'auto' } }, m.lines.map(l => h('div', { style: { padding: '4px 0', borderBottom: '1px solid var(--line)' } },
        h('span.muted', { style: { fontSize: '11px' } }, hm(l.t_ms), ' '),
        editable && !l.sure ? sel(l) : h('b', { style: { color: l.sure ? '' : 'var(--warn)' } }, l.speaker), l.department ? h('span.muted', { style: { fontSize: '11px' } }, ` ${l.department}`) : null, ': ', l.text)))
        : h('p.muted', m.status === 'Live' ? 'The transcript appears here while the meeting runs (about a minute behind).' : 'No transcript.'));
  };

  async function joinOrRecord(record, remote = false) {
    try {
      if (!record || remote) { const j = await api(`/meetings/${id}/join`, { method: 'POST', body: { remote } }); offset = j.server_now - Date.now(); }
      stopSession();
      await listen(String(id), { record, offset, onStatus: t => { status.textContent = t; } });
      if (!record) status.textContent = '🟢 Joined: keep this phone face-up in front of you, with this page open.';
      draw();
    } catch (e) {
      if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') toast('The microphone is not allowed: tap the 🔒 / site settings next to the address, allow the microphone for the CRM, and press the button again', true);
      else if (e?.name === 'NotFoundError') toast('No microphone found on this device', true);
      else fail(e);
    }
  }

  function draw() {
    const p = m.project;
    const head = h('div.page-head', backLink('#/meetings', '‹ Meetings'), h('h1', `🗣️ ${m.title}`), badge(STATUS[m.status] || m.status),
      h('div.actions',
        m.status === 'Approved' ? h('a.btn', { href: `#/print/meeting/${id}`, target: '_blank' }, '🖨 Minutes PDF') : null,
        me.may_run && !(m.status === 'Live' && !me.chair) ? h('button.btn', { style: { color: 'var(--bad)' }, onclick: busy(async () => {
          const made = m.points.filter(x => x.task_id && x.task_status !== 'Done').length;
          const what = [m.lines.length ? `the transcript (${m.lines.length} lines)` : null, m.points.length ? `${m.points.length} point(s)` : null, made ? `${made} task(s) made from them (finished tasks are kept)` : null, 'the recording'].filter(Boolean).join(', ');
          if (!await modal('Delete this meeting?', h('p', `“${m.title}” is deleted with ${what}. This cannot be undone.`), [{ label: 'Keep it', value: false }, { label: '🗑 Delete meeting', cls: 'danger', value: true }])) return;
          if (session?.id === String(id)) stopSession();
          const r = await api(`/meetings/${id}`, { method: 'DELETE' });
          toast(`Meeting deleted${r.tasks_removed ? `, ${r.tasks_removed} task(s) removed` : ''}`); location.hash = '#/meetings';
        }) }, '🗑 Delete') : null,
        m.status === 'Pending' && me.may_run ? h('button.btn', { onclick: busy(async () => { if (await modal('Cancel this meeting?', h('p', m.title), [{ label: 'Keep', value: false }, { label: 'Cancel meeting', cls: 'danger', value: true }])) { await api(`/meetings/${id}/cancel`, { method: 'POST' }); location.hash = '#/meetings'; } }) }, 'Cancel meeting') : null));
    const info = h('div.muted', { style: { marginBottom: '10px' } }, [p ? `Project: ${p.project_no || p.code || ''} ${p.name} · ${p.stage || ''}${p.site ? ' · ' + p.site : ''}` : null, `Due ${fmtDate(m.due_date)}`,
      m.chair ? `Chair: ${m.chair}` : null, m.started_at ? `Started ${m.started_at}` : null, m.ended_at ? `Ended ${m.ended_at}` : null].filter(Boolean).join('   ·   '));
    const parts = [head, info];

    if (m.status === 'Pending') {
      parts.push(me.may_run ? h('div.card', h('h2', '▶ Start the meeting'), h('p.muted', 'Choose who takes part: they get a notification to open the meeting on their phone and press Join. This device then records the room: keep it in the middle of the table, plugged in.'),
        h('button.btn.primary', { onclick: () => startDialog().catch(fail) }, '▶ Start meeting')) : h('div.card', h('p', 'This meeting has not started yet.')));
      parts.push(agendaCard());
    }
    if (m.status === 'Live') {
      const joined = m.attendees.some(a => a.name === me.name);
      const att = h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } }, m.attendees.map(a => h('span.badge', `${a.chair ? '🪑 ' : a.remote ? '📞 ' : ''}${a.name}${a.department ? ' · ' + a.department : ''}`)),
        m.invited.filter(n => !m.attendees.some(a => a.name === n)).map(n => h('span.badge', { style: { opacity: 0.5 }, title: 'invited, not joined yet' }, n)));
      const ctrl = me.chair && m.chair === me.name
        ? h('div.card', h('h2', '🎙 This device records the room'), status,
          listening() ? null : h('button.btn.primary', { onclick: () => joinOrRecord(true) }, '🔴 Start recording'),
          h('p.muted', { style: { fontSize: '12px' } }, 'Keep this page open and the device in the middle of the table. Everyone else: Join on your own phone.'),
          h('button.btn', { style: { marginTop: '6px' }, onclick: busy(async () => {
            if (!await modal('End the meeting?', h('p', 'The recording stops; the AI drafts the minutes from the transcript and the points. You check and approve them.'), [{ label: 'Not yet', value: false }, { label: '⏹ End meeting', cls: 'primary', value: true }])) return;
            if (session) { status.textContent = 'Sending the last piece…'; await session.stop(); session = null; }
            m = await api(`/meetings/${id}/end`, { method: 'POST' }); draw();
          }) }, '⏹ End meeting'))
        : h('div.card', h('h2', joined && listening() ? '🟢 You are in the meeting' : 'Join the meeting'), status,
          listening() ? null : h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
            h('button.btn.primary', { onclick: () => joinOrRecord(false) }, '🙋 Join (I am in the room)'),
            h('button.btn', { onclick: () => joinOrRecord(true, true), title: 'Your own voice is recorded on this phone' }, '📞 Join from outside the room')),
          h('p.muted', { style: { fontSize: '12px' } }, 'In the room: keep your phone face-up in front of you with this page open. It sends only how loud it is (no recording), so your points carry your name.'));
      parts.push(ctrl, h('div.card', h('h2', `👥 Present (${m.attendees.length})`), att), agendaCard(), pointsCard(), transcriptCard(false));
      ensurePoll();
    }
    if (m.status === 'Ended') {
      const drafting = m.minutes_state === 'drafting';
      const ta = h('textarea', { rows: 18, style: { width: '100%', fontFamily: 'inherit' }, readOnly: !me.chair }); ta.value = m.minutes || '';
      const saveAll = async () => {
        const speakers = [...root.querySelectorAll('select[data-line]')].filter(s => s.value).map(s => ({ id: Number(s.dataset.line), speaker: s.value }));
        m = await api(`/meetings/${id}/minutes`, { method: 'PUT', body: { minutes: ta.value, speakers } });
      };
      parts.push(h('div.card', h('h2', '📝 Minutes'),
        drafting ? h('p', { style: { color: 'var(--warn)' } }, '🤖 The AI is writing the draft (a few minutes)… this page refreshes by itself.') : m.minutes_state && !['drafted', 'edited'].includes(m.minutes_state) ? h('p.muted', `Note: ${m.minutes_state}`) : null,
        ta,
        me.chair ? h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' } },
          h('button.btn', { onclick: busy(async () => { await saveAll(); toast('Saved'); draw(); }) }, '💾 Save'),
          h('button.btn', { disabled: drafting, onclick: busy(async () => { await saveAll(); m = await api(`/meetings/${id}/redraft`, { method: 'POST' }); draw(); }) }, '🤖 Draft again'),
          h('button.btn.primary', { onclick: busy(async () => {
            await saveAll();
            const open = m.points.filter(x => x.status === 'Open');
            if (!await modal('Approve the minutes?', h('p', `${open.length} point(s) become tasks for their people; the attendees get the minutes.${m.points.some(x => x.status === 'Suggested') ? ' AI suggestions not kept are dropped.' : ''}`), [{ label: 'Back', value: false }, { label: '✅ Approve', cls: 'primary', value: true }])) return;
            m = await api(`/meetings/${id}/approve`, { method: 'POST' }); toast('Minutes approved: tasks given'); draw();
          }) }, '✅ Approve minutes')) : h('p.muted', 'The chair checks and approves the minutes.')),
      pointsCard(), transcriptCard(me.chair));
      if (drafting) ensurePoll();
    }
    if (m.status === 'Approved') {
      stopPoll();
      parts.push(h('div.card', h('h2', '📝 Minutes'), h('div', { style: { whiteSpace: 'pre-wrap' } }, m.minutes || ''), h('p.muted', `Approved by ${m.approved_by} · ${m.approved_at}`)), pointsCard(), transcriptCard(false));
    }
    root.replaceChildren(...parts.filter(Boolean));
  }

  async function startDialog() {
    const q = h('input', { type: 'search', placeholder: 'Search names…' });
    const picked = new Set(m.invited);
    const box = h('div', { style: { maxHeight: '45vh', overflow: 'auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '2px 12px' } });
    const fill = () => box.replaceChildren(...m.users.filter(u => u !== me.name && u.toLowerCase().includes(q.value.toLowerCase())).map(u => h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
      h('input', { type: 'checkbox', checked: picked.has(u), style: { width: 'auto' }, onchange: e => { e.target.checked ? picked.add(u) : picked.delete(u); } }), u)));
    q.oninput = fill; fill();
    const r = await modal(`Start: ${m.title}`, h('div.grid', { style: { gap: '8px' } }, h('p.muted', 'Who takes part (each gets a notification):'), q, box),
      [{ label: 'Cancel', value: null }, { label: '▶ Start', cls: 'primary', action: () => api(`/meetings/${id}/start`, { method: 'POST', body: { invited: [...picked] } }) }], { wide: true });
    if (!r) return;
    m = r; draw();
    joinOrRecord(true); // this device records: the browser asks for the microphone
  }

  draw();
}
