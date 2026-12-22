# WIESPL CRM + ERP — notes for Claude

Read this first. It carries the context from the development sessions on the other PC (Claude's chat history and
memory do not move between computers).

## What this is
- CRM + ERP for WIESPL (Western India Electromedical Systems Pvt. Ltd., Pune) — modular OTs, ICUs, NICUs.
- Node 24 (needs `node:sqlite`, Node ≥ 22.13), Express 5, exceljs, vanilla-JS single-page app. No build step.
- Run for development: `start-crm.bat` (port 3000). Data lives in `data/` (`wiespl.db`, `uploads/`, `backups/`), or in `WIESPL_DATA_DIR`.
- GitHub: `origin` = `https://github.com/Souravcv/ERP-WIESPL` (the owner's repo — push here). Commits end with a `Co-Authored-By` line.

## Where things are
- `server/` — `index.js` (routes), `crud.js` (generic tables from `public/js/schema.js`; columns are added automatically from the schema),
  `public.js` (no-login routes for the client forms), `photos.js` (part photos), `stock.js`, `workflows.js`, `notify.js`, `seed.js` (product master text).
- `public/js/views/` — CRM screens (`form.js` actions per module, `print.js` printable documents incl. the techno-commercial sheet, `admin.js` settings).
- Client enquiry form: `public/enquire.html` + `js/enquire.js` (wizard), 3D OT in `js/ot3d.js` (three.js r128 from jsDelivr),
  tap-a-part side panel `js/partpanel.js` + `js/parts.js`, explainer videos on the 3D `js/explainers.js` (English + Hindi), NABH norms `js/nabh.js`.
- Detailed requirement form (second form, per enquiry link): `public/brief.html` + `js/brief.js` + `js/brief-fields.js` (fields shared with the server).
- CAD drawing in 3D: any DWG / DXF attachment has a 🧊 3D button → `#/plan3d/<file id>` (`js/views/plan3d.js`). The DWG is read in the browser by
  `js/plan-worker.js` (only if the server has not done it) with `@mlightcad/libredwg-web` (GPL-3.0, WebAssembly, served from `/vendor/libredwg`), turned into lines per layer by
  `js/plan-extract.js`, and the result is cached at `data/uploads/plans/<id>.json` (`/api/files/:id/plan`). Layer roles (wall / glass / door …)
  are guessed from the layer name and can be changed in the viewer (remembered in the browser).
- Control panel range and OR app: `js/panels.js` is the one source (V1 Surgeon Panel with AHU … V5 OR Panel without AHU, features and
  hardware by version, app modules, fumigation sequence, demo flow) for the CRM page `#/panels` (`js/views/panels.js`), the product master
  (`PANEL-V1…V5`, added once by code in `server/seed.js`), the enquiry form sub-choice (`opts.panel`) and the detailed form (`control_panel`).
- 3D on that page: `js/views/panels3d.js` (the panels on an OT wall, live canvas screens) and `js/views/orsurgery3d.js` (an operation
  with the OR Screen, 7-step tour `OR_STORY`). Real surgery videos come from `data/media/or/*.mp4` (`/api/media/or`, login only). They are
  NOT in git (too big for GitHub): copy that folder to each server by hand; without it the screens show drawn video.
- Marathi: `js/i18n.js` translates screen text through the dictionary `js/i18n/mr*.js` (English text → Marathi, plus
  `PATTERNS` for texts with numbers). New screen text stays English until it is added there. Typed data, inputs and printed
  documents (`.doc`, `#print-root`) are never translated. 🌐 button in the top bar / login; the choice is kept per browser.
- Drawings are read on the server at upload and at start-up (`server/plans.js` + `server/planworker.js`, worker thread, one at a time; about 7 s for a 13 MB DWG), so the 3D opens at once.
- OT finishes in the CAD 3D: tap an OT → `js/views/plan3d-rooms.js` finds its outline for the tap and the highlight (wall lines at the label's exact size, else rays, else the label's size) →
  `openOtStudio` (`plan3d-extras.js`) opens that OT alone in the WIESPL OT 3D at its real size, finishes chosen beside it; nothing is painted into the drawing (the owner's choice). Saved per drawing in
  `data/uploads/plans/<id>.finishes.json` (`/api/files/:id/finishes`), sent to the detailed form by `/enquiries/:id/brief-rooms`.
- Tentative ducting BOQ from a drawing (Dec 2026, reference: DR. RAHUL HOSPITAL TENTATIVE BOQ.xlsx): 🌀 button in the CAD 3D side panel →
  `js/views/plan3d-boq.js`. Takeoff in `js/duct-boq.js` (size labels "600X350 SAD" → nearest line on a DUCT layer of that type; trunk before the
  first label takes its size; lengths to 100 mm). Sq.m = 2(W+H) × (L + 180 mm) × qty; gauge by the larger side ≤750 24 G, ≤1500 22 G, ≤2250 20 G, else 18 G.
  Saved per drawing `data/uploads/plans/<id>.boq.json` (`/api/files/:id/boq`), Excel with formulas by `server/ductboq.js`.
- OT details (Dec 2026, step A of `docs/ot-3d-from-drawing-proposal.md`): 📋 per OT in the CAD 3D (`views/plan3d-otform.js`, data rules in `js/otrecord.js`):
  size, shape, door, North, items per wall (walls 1–4 from the main door: 1 door, 2 left, 3 facing, 4 right). Saved as `rec` in `<id>.finishes.json`;
  once "Checked", the OT is built from it, not from the drawing's lines (`fitOtRoom` opt.rec → `fromRecord`: its own four walls at the checked size, doors where set; items placed by
  `layoutWall`, which the 🖨 wall sheet `wallSheet` also uses), the film follows it (`filmFromRecord`), "Send to the detailed form" fills the form (`briefFields`).
  `side` = where wall 1 is on the plan; walls 2–4 go clockwise. The film of a checked OT (step C, `plan3d-film.js`): after the look round, one shot per wall with items (facing, left, right, door wall),
  the voice joined from `film_w_*` (the wall) + `film_i_*` (each item) clips, the caption naming each item as it is said; the surgery plays on the record's wall monitor (`film_monitor` shot),
  else on the control panel during `film_digital`: a video from data/media/or, else drawn. New voice lines: add to `plan3d-tour-lines.js`, then `tools/tour-voice.mjs <keys>`.
  Wall items keep 0.6 m clear of the corners when the OT has corner risers.
- WIESPL drawing standard (step D): `public/downloads/` (WIESPL-OT.dwt template, sample DWG/DXF, one-page WIESPL-drawing-standard.html), all made by `tools/wiespl-drawing-template.mjs`
  (layers and blocks defined there; DXF written by it, DWG by ODA). `plan-extract.js` keeps `plan.wi`: closed outlines on WI-OT-ROOM / WI-ROOM and every WI- block (place, turn, attributes;
  DXF attributes kept by `plan-dxf.js`). `js/otdrawing.js` `recordsFromDrawing` writes each OT's record from them (nearest outline edge = its wall), counted as checked;
  in the 3D `recOf` = saved record, else the drawing's. Plan reader version 4 (`planworker.js`): older ODA plans are read again once.
- Columns and beams (step E): layers taken as Column / Beam (role `beam` new; WI-COLUMN / WI-BEAM in the standard) → `js/otstructure.js` (column boxes, beam strips with depth from "230x600" texts,
  slab from "SLAB 3600" texts) → `rec.structure` per OT, filled from the drawing until saved in 📋 (`withStructure` in plan3d.js). Checked OT: columns boxed in with the wall panels,
  wall items kept clear (`columnsOnWall` in `layoutWall`), a beam below the ceiling (slab − depth < height) a bulkhead; warnings `structureNotes`; slab / beams to the detailed form.
  The proposal's "any shape" step is still to do.
- Floor film (step F): with 2+ OTs the CAD 3D side panel has "Floor film" (tick up to 3 OTs, in the order to visit; play / save 1080p / 4K). `plan3d-film.js` plays it in chapters:
  the whole floor (every OT rises and is named, `film_floor_all`), a flight over the OTs (`film_floor_pass`, at most 9 stops), then into each ticked OT; later OTs open on `film_next` and skip scrub /
  entrance / Digital OR. Times are fixed for the whole film first; each OT is fitted again when its chapter starts (the picture fades through white). An OT with no door onto a passage is left out (toast).
- New drawing revision (step G): `GET /files/:id/revisions` lists the earlier DWG / DXF of the same record with checked OT details. The CAD 3D shows "📐 New revision of the drawing"
  (`revisionBox` in plan3d.js): each OT matched by name (`otMatchKey`: "OPERATION THEATER 10 …MM" = "OT-10"), changes from `revisionChanges` (size; columns / beams / slab unless typed in 📋;
  doors, North, items, ceiling for a standard drawing), new and gone OTs. "Carry over" (`carryRecord`): unchanged stay checked, changed ones come unchecked with `rec.revision.changes`, cleared when checked again.
- Company stamp and signatures: `server/signatures.js`, `js/signs.js`; printed only where an approval exists (`js/views/print.js`).

## Decisions already made (do not undo without asking)
- MD's direction (13 Oct 2026): the enquiry is a **techno-commercial document** — site structure (slab height, beams, periphery beams, North,
  what is above the OT), drawings, wall materials PPGL / SS / glass / **SS + glass**, specialty infection protocols (High: transplant, cardiac,
  neuro, ortho, multi-specialty; Special: plastic; Lower: gynae), internal client profile questionnaire and MIS fields (never on client links),
  📄 Techno-commercial sheet print.
- Wall finishes for the OT: SS 304, PPGL (internal key `ppgi`), toughened glass, SS 304 + glass. Wood (HPL) only for the passage.
- MGPS piping is the hospital's scope; incubators and nurse station are not offered as features.
- Inward (GRN) only against an approved PO. PO approval: Purchase Head → GM → Commercial.
- NABH figures come from the NABH 2018 OT air-conditioning guideline; design figures follow the WIESPL basis of design (Type A 50 ACPH, Type B ≈ 42).

## Hosting
- Production target: the **office mini PC** at `crm.wiespl.com` through a free **Cloudflare Tunnel** (see README → "Office mini PC as the server").
  `install-server.bat` (run as administrator) makes it start at boot, restart on failure, and back up nightly (`tools/daily-backup.mjs`).
- The domain wiespl.com and the company website hosting are at BigRock. Moving DNS to Cloudflare affects the website and email:
  check every DNS record is copied before changing nameservers, and let the owner do account sign-ups, passwords and the nameserver change.
- Render (`render.yaml`, service ERP-WIESPL) is only a demo: the free plan loses data on restart.

## This PC: dev copy, live copy, auto-update (Nov 2026)
- Work in **`C:\Users\WIESPL\ERP-WIESPL-dev`** (this folder). The live CRM runs from `C:\Users\WIESPL\ERP-WIESPL` on port 3000 and pulls
  GitHub `main` every 5 minutes by itself (log `C:\ProgramData\WIESPL-CRM\auto-update.log`: "Updating a -> b", backup, "Update done").
  Never edit the live folder; live data (`C:\Users\WIESPL\ERP-WIESPL\data\wiespl.db`) is read-only for Claude.
- Copy of live data for tests: `node --no-warnings C:/ProgramData/WIESPL-CRM/backup-db.mjs <live db> <tempdir>/wiespl.db`; delete the copy after.
- Commit: `git -c user.name="Sourav Cv" -c user.email="souravcv321@gmail.com" commit -F <msgfile>`; add named files only (never the untracked
  `PO import report.txt`, `Store vs Excel differences.xlsx`).
- **Push only when the owner says so.** Before: `git fetch` and look for incoming commits (another session may have pushed: rebase on it,
  re-test). After: wait for "Update done" for the new hash in the log, then tell the owner to press Ctrl+F5.
- Keep it cheap: batch several changes per push; test with small node scripts that import the server modules against a data copy
  rather than clicking through the browser; one browser look at the end for screens.
- Python 3.13 (not on PATH): `C:\Users\WIESPL\AppData\Local\Programs\Python\Python313\python.exe -I` (openpyxl, pandas, pypdf …) for reading Excel / PDF.

## Modules added in Nov 2026 (server file · screen)
- Order journey enquiry → handover, 6 phases / 41 steps, RACI, tasks, gate approvals, documents, site plan with crew, alerts,
  dashboard, pilot page: `public/js/journey.js` (steps, RACI) · `server/journey.js` · `views/journey.js` (#/journey, /team, /raci, /dashboard, /guide).
- Material tracker per project (needed-by / promised per PO line, PO ↔ project links): `server/materials.js` · `views/materials.js`.
- PO follow-ups (expediting) + daily reminders: `server/pofollow.js`. TDS register + optional PO check (Off / Warn / Block): `server/tds.js`.
- BOQ components ↔ store items (matching by name + size): `server/itemmatch.js` · `views/bompick.js`; work-order Excel reading in `server/dispatch.js` (parseSheet).
- News (new hospitals all over India as leads, OT tech, rules; public feeds only): `server/news.js` · `views/news.js`.
- Invoices: Normal / RA bill, RA numbered per project `RA3/2026-27/40`, normal `2026-27/41`; WIESPL print `invoiceDoc` in `views/print.js`.
- WIESPL AI (Qwen 2.5 3B on CPU, ~8 words/s written): `server/ai.js` (model, tools, documents, summaries / drafts of one record, reply language) +
  `server/aiwork.js` (instant answers written by the CRM: my day = My tasks, approvals, POs to chase, project material, late journey steps).
  Store prices only with `see_stock_value`. The panel sends the screen (`#/view/enquiries/2` → "summarise this enquiry"); ideas per screen in `ai-core.js`.
  Test: a node script calling `ai.chat()` with a fake res, `WIESPL_AI_SHARED=1` (uses the live engine), `MSYS_NO_PATHCONV=1` in Git Bash for `#/…` values.
- Store (20 Nov 2026): one Stock Movements screen (by slip; open / edit / delete per line, Delete slip; a GRN line deleted comes off its PO, `stock.deleteMoves`);
  a project on every stock-entry line; Project Store per project `server/projectstore.js` · `views/projectstore.js` (#/project-store/<id>);
  production entries with several finished goods (`fg_lines`, item no. + project each); PO approval Purchase → Commercial → GM, the GM may add one
  "Extra approval" (named person + remarks, `EXTRA_STAGE`). Menus: Sales and Projects apart; Delivery Challans in Store; Dispatch Plans in Purchase.
- MD view (Dec 2026): Business results `server/business.js` · `views/business.js` (#/business). Weekly summary `server/mdweekly.js` · `views/mdweekly.js` (#/business/weekly):
  made on Mondays after 9 for the week before, kept in table `md_weekly`, pop-up to `see_business`, email to setting `web_md_weekly_to` when the mail server is set.
- Item families (Dec 2026): `server/families.js` (name rules → `items.family`, filled when blank, never overwritten) · `views/itemfamilies.js` (#/item-families).
- One GRN entry against several POs: lines carry `po_id` + `po_line`; `stock.stockEntry` → `grnForPos`: POs of one supplier share a GRN number, each other supplier gets its own (`docs` in the answer). `editGrn` takes a PO per line. One day of store work: `#/stock-movements?day=YYYY-MM-DD`.
- My work (Dec 2026): everybody enters what they did, for a project / production order / anything else: `server/mywork.js` · `views/mywork.js` (#/my-work), kept in `work_logs` with `source = 'own'`
  (the in-charge's Daily Team Work never touches those; they give no attendance or quality marks). Site store: `sitematerial.reconcile` gives `now` per item = last count + moves after it − "Daily use" (`addUse`, kind in `site_checks`).
- PO, GM step: the Approve dialog always asks "one more approval?" and who; the person asked sees that PO through `/approvals/:id/po` even without the PO module.
- Prints (Dec 2026): everything is A4. `public/js/printfit.js` measures each `.doc .page` on `beforeprint` and shrinks it a little when it is too wide or just over a sheet; a screen without its own print is copied to `#print-root` (wide tables turn to landscape). Paper margins: `@page` in `app.css`, same sizes in `printfit.js`.
- Roles: heads (md, chief_engineer, finance_head, design_head, qc_head, project_head, sales_head, marketing) in `public/js/schema.js`.

## Working rules
- Test on a copy of the data (`WIESPL_DATA_DIR=<temp copy> PORT=3002 node server/index.js`), never on the live `data/wiespl.db`.
- Never type passwords or tokens for the owner; never delete data without a backup and consent.
- Every API route needs a deliberate role rule (module view / write, function, or admin). Check with `WIESPL_DATA_DIR=<temp copy> node tools/test-route-access.mjs`: a new route without a visible check fails until it is decided.
- On Windows, write patch scripts with a file editor rather than bash heredocs (backslashes get mangled); keep `.bat` files CRLF.
