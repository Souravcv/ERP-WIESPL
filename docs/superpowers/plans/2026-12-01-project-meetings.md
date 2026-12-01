# Project Meetings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Meetings per project with live room recording, speaker naming by phone loudness, a points-to-fix form, AI-drafted minutes the chair approves, tasks and a minutes PDF.

**Architecture:** One server module `server/meetings.js` (tables, pending meetings, live state, audio pieces, speaker matching, minutes, approval) behind `/api/meetings…` routes; one screen `public/js/views/meetings.js` (list + meeting room); a print kind `meeting` in `print.js`. Speech to text and the minutes draft reuse `server/ai.js` (`transcribeTimed`, `complete`).

**Tech Stack:** Node 24 `node:sqlite`, Express 5, vanilla JS SPA, Web Audio (ScriptProcessor → 16 kHz WAV, AnalyserNode RMS), Screen Wake Lock, local whisper.cpp `/inference` (verbose_json), built-in llama-server / Ollama.

**Spec:** `docs/superpowers/specs/2026-12-01-project-meetings-design.md`

## Global Constraints
- Audio goes only to the company's own speech server (Settings → AI Assistant); pieces are stored and transcribed later when it is not set.
- Nothing becomes a task before the chair approves the minutes.
- Pending kinds: Order transfer meeting, Heads' meeting (2 days after the work order), Customer kick-off, Weekly site review (stage Installation / Testing & Validation), Handover meeting (stage Handover).
- Right `meeting_run` (start / chair) for admin, manager, md, chief_engineer, project_head, design_head, qc_head, purchase_head, production_manager, finance_head, sales_head.
- Test on a copy of the live data; never on live.

## Review Focus
- Speech server missing or down: pieces stay "waiting", the meeting goes on, Transcribe again works later.
- A phone that stops sending levels (locked): its owner is never named for that time; lines go "Unclear", not to someone else.
- Two people the same loudness (within 3 dB): "Unclear".
- Ending twice / approving twice: refused, no duplicate tasks.
- Microphone blocked or http address: the page says so; join, form and end still work.

---

### Task 1: Tables, pending meetings, list / create / start / join / end, points, approve → tasks, journey s10
**Files:** Create `server/meetings.js`; modify `server/index.js` (routes, migrate call), `public/js/schema.js` (FUNCTIONS + DEFAULT_FUNCTIONS `meeting_run`), `server/roles.js` (one-time `roles_meetings_v1`), `public/js/journey.js` (s10 `auto: 'meeting'`), `server/journey.js` (AUTO.meeting), `tools/test-route-access.mjs` (INSIDE list).
**Produces:** `migrate()`, `ensurePending()`, `list(user, q)`, `get(id, user)`, `create(body, user)`, `start(id, body, user)`, `join(id, user)`, `savePoint(id, body, user)`, `removePoint(id, pointId, user)`, `end(id, user)`, `saveMinutes(id, body, user)`, `approve(id, user)`.
- [ ] Script test on a data copy: pending meetings appear for active projects; start → Live; join adds attendee; points saved; approve twice → second refused; tasks = points count; journey s10 fact present.

### Task 2: Audio pieces, levels, speaker matching, transcript, AI minutes, agenda
**Files:** modify `server/meetings.js`, `server/ai.js` (`transcribeTimed(buf)` → `{ segments: [{ start, end, text }] }`, `complete(messages, max)` → string).
**Produces:** `levels(id, body, user)`, `piece(id, startMs, durMs, buf, user)`, `retranscribe(id, user)`, `speakerFor(levels, fromMs, toMs)` → `{ name, department } | null`, `agenda(projectId)`, `draftMinutes(id, user)`.
- [ ] `speakerFor` unit test: loudest by ≥3 dB wins; within 3 dB → null; no levels → null.
- [ ] Piece with no speech server: stored, status waiting, no error to the recorder.

### Task 3: Screen and print
**Files:** create `public/js/views/meetings.js`; modify `public/js/app.js` (nav Projects + route), `public/js/views/print.js` (kind `meeting`).
- [ ] Browser on the copy: list, start, join from a second login, add point, end, edit minutes, approve, print.
