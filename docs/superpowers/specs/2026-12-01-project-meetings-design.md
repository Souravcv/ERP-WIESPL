# Project meetings with recorded minutes (design, 1 Dec 2026)

## Why
Project meetings (order transfer, heads' meeting, kick-off, site reviews, handover) end with points nobody tracks.
Every meeting should end with minutes and a list of fixes that become tasks with owners and dates, without
anyone writing minutes by hand.

## Agreed with the owner
- A Meetings screen per site / project with the pending meetings, started by the GM or a department head.
- Everyone joins on their own phone. No push-to-talk: recording is continuous and asks nothing of the speakers.
- One device (the chair's) records the room. The other phones send only their sound level; each transcript line is
  given to the person whose phone was loudest at that moment, else "Unclear" (the chair corrects it).
- A form for the points to fix (what, department, person, due date, priority) filled during the meeting.
- At the end the AI drafts the minutes from the transcript and the form; the chair edits and approves; the
  approved action items become tasks; the minutes print as a PDF; Journey step s10 (heads' meeting) ticks.
- The next meeting of that project opens with the previous meeting's open items and an agenda of what is stuck.

## Approaches considered
1. Push-to-talk on each phone: clean attribution, rejected by the owner (people forget, it disturbs the meeting).
2. One phone records the room, no names: simple, but the minutes cannot say who raised what.
3. **Chosen:** the chair's device records continuously; the other phones send loudness only; the loudest phone names
   the speaker. Names are right most of the time; the chair's review fixes the rest.

## Constraints
- Speech-to-text is the company's own whisper.cpp server (Settings → AI Assistant). It is not configured yet: audio
  pieces are stored with the meeting and transcribed when the server is reachable (a "Transcribe" retry, and
  automatically on the next piece). Audio never leaves the company network.
- Minutes are drafted by the built-in local model; the chair's approval is required before anything becomes a task.
- The microphone needs the https address (or the app); without it the page says so and the form still works.

## Build
- Tables: `meetings` (project, kind, title, due, status Pending / Live / Ended / Approved, chair, attendees,
  agenda, minutes, started/ended/approved), `meeting_lines` (transcript: t, speaker, department, text, audio piece),
  `meeting_points` (what, department, owner, due, priority, status, task_id), `meeting_levels` (phone loudness).
- Pending meetings made from each active project: order transfer, heads' meeting, kick-off, weekly site review
  (while executing), handover; plus one-off meetings.
- Rights: `meeting_run` (start / chair: GM, MD, heads, admin); anyone with a login who is invited joins.
- Not included: video calls, sending minutes to clients, recording without the chair's device.
