# OT 3D and film from any drawing: proposal

18 Dec 2026 · research only, no code changed.

The owner asked for this: "make a 3D with the film of any operation theatre, any number of OTs, showing which items are on which wall. I want it to be dynamic. Right now, if the drawing changes, the 3D does not come out right."

**Short answer:** today the CRM *guesses* each OT from loose lines and text. The fix is to stop guessing and work from **data**: one simple record per OT (size, height, door wall, what goes on each wall). That record can come from three places, best first:

1. **A WIESPL-standard drawing**, which the CRM reads exactly.
2. **A short form per OT**, filled in by our design team when the client's drawing is poor.
3. **Today's guessing from the drawing**, used only to fill the form in as a starting point for a person to check.

The 3D and the film are then built from that record, so they come out right for any number of OTs.

---

## 0. What I found in the drawings already uploaded

I tested the 8 different drawings in the CRM on a **copy** of the data. The live data was not touched.

| Drawing | OTs found by label | Real walls found | Only a guessed box | Notes |
|---|---|---|---|---|
| Fourth floor, 26 OTs (mm) | 26 | 18 | 8 | Good labels with sizes. Walls are on 5 different layers (brick, Nicomac HPL, clean-room partition, 80 mm partition) |
| Third floor, 1 OT (inch) | 1 | 1 | 0 | **No units saved in the file**: inches guessed from feet-inch labels |
| Section F-F set (inch) | 12 | 3 | 9 | Only 3 of the 12 labels give a size |
| WIESPL's own drawing (mm) | **0** | – | – | **Our own drawing has no OT name text**. Its control-panel layer is read as a *wall* |
| Fourth floor, "Procedure room" | 2 | 2 | 0 | Furniture is on layers with Vietnamese names (THIET-BI, NOITHAT), so it is not recognised |
| OT-05 / OT-06 ducting | 12 | 2 | 10 | Notes ("…IN EVERY OT…") and "OT LIGHT" are taken for OT names |
| Major / Minor OT | 2 | 2 | 0 | Plenum, risers and pendants are drawn, but read only as lines on the floor |
| Labour room set | 4 | 2 | 2 | Same as above |

In total, **61 OT labels: about 38 % got only a box guessed around the label.**

### Where it breaks when a drawing changes

1. **Layer names are free text.** Every architect names layers differently (`A-BRWL`, `SGA-Wall`, `puff panel`, `WALL`, `Nicomac Panel - HPL-HPL-45`). The CRM guesses from the name (`guessRole` in `plan-extract.js`). One new name and a wall becomes "lines on the floor", or a panel becomes a wall.
2. **Rooms are not drawn as rooms.** The CRM looks for an OT's walls around its name (`findRoom` in `plan3d-rooms.js`: a flood fill, then a rectangle fit, then a box from rays). A gap in a wall, a door drawn on another layer, or a name placed off-centre gives the wrong room.
3. **Only straight rectangles.** A room is stored as x0/x1/z0/z1. A rotated plan, a slanted corner or an L-shaped OT cannot be shown truly. In these drawings 10–35 % of wall lines are slanted.
4. **The size comes from the label text.** "7722 x 6692 MM" works. A label without a size, or a size in a separate text, often fails. An old label that was not updated gives the wrong room.
5. **Blocks are broken into lines.** A pendant, OT light or pass box drawn as a block loses its name and its data (attributes) when the drawing is read (the `INSERT` step in `plan-extract.js` keeps only the lines). So the CRM cannot know "this is a pendant". It only finds a plenum or grille if the layer name happens to say PLENUM / GRILLE / RISER.
6. **Units.** A file saved without units is guessed (inch or mm) from the labels. If the guess is wrong, the size is wrong by 25 times.
7. **Which wall is which.** The film places items relative to the main door (front, left, right, door wall), which is good. But the main door is guessed from the passage name, and North is not read from the drawing at all.
8. **Several drawings on one sheet.** The sheet often holds the plan plus sections and details. The CRM splits them into 10 m "areas" and guesses titles. A different layout gives a different first area.

None of these can be fully fixed by cleverer guessing. Every new drawing brings a new case. The lasting fix is a **fixed input**.

---

## 1. How others solve it (short)

- **BIM / IFC (Revit, ArchiCAD).** Each room is an `IfcSpace` object with its own outline, name, number and height. Doors (`IfcDoor`) and equipment (`IfcFurnishingElement`, `IfcFlowTerminal`) are separate objects that know which room they are in. Software never has to guess a room. This is the "right" way, but most Indian hospital clients send AutoCAD DWG, not IFC.
- **Room polylines in AutoCAD.** Architects draw one **closed polyline per room** on a room layer (for example `A-AREA` in the AIA / US National CAD Standard), with the room name as text inside it. Area-calculation and facility-management software reads rooms this way. It is the AutoCAD stand-in for `IfcSpace`.
- **Blocks with attributes for equipment.** Each item is a named block (`PENDANT-SURGEON`) with attributes (`TAG`, `MAKE`, `MODEL`). AutoCAD's *Data Extraction* turns them into a schedule. Equipment planners for hospitals work this way.
- **Layer standards.** The AIA CAD Layer Guidelines and the US National CAD Standard (for example `A-WALL`, `A-DOOR`, `A-GLAZ`, `A-EQPM`, `A-AREA-IDEN`), and ISO 13567 (a fixed code per field). The lesson for us: a **short fixed list** of layer names is what makes a drawing machine-readable.
- **Room data sheets / room schedules.** Hospital projects keep a table per room (size, finishes, services, equipment by wall). Hospital-planning tools are built on this. When the drawing is weak, this table is the truth.

For WIESPL, the right mix is: **the closed-polyline room + fixed layers + named blocks** for our own drawings, and **a room data sheet (form)** for everything else.

---

## 2. The WIESPL drawing standard (for the draughtsman)

One page to print and pin up. It also goes into the drawing template (`WIESPL-OT.dwt`) so the layers are already there.

**Units and set-up**
- Units **mm** (`INSUNITS` = Millimetres; type `UNITS`, then set *Insertion scale* to Millimeters). Draw at 1:1 (a 6 m wall is 6000 units long).
- The **plan only** in model space. Sections, details and title block go on layouts (paper space), or at least 50 m away from the plan.
- A **North arrow block** `WI-NORTH` (its arrow shows North).
- Save as **AutoCAD 2018 DWG or DXF**.

**Fixed layers** (the name is exact: the CRM reads these first and does not guess)

| Layer | What goes on it | How |
|---|---|---|
| `WI-OT-ROOM` | One **closed polyline per OT** along the inside face of its finished walls | Must be closed (`PLINE` → `C`). Any shape: rectangle, L, slanted corner |
| `WI-ROOM` | The same for other rooms (scrub, prep, recovery, corridor, store) | Closed polyline |
| `WI-ROOM-NAME` | The room name as **one text inside its polyline**: `OT-01`, `OT-02 (CARDIAC)`, `SCRUB-1`, `CORRIDOR` | One text per room. No notes on this layer |
| `WI-WALL` | Walls (solid: PPGL, SS, brick) | Lines or polylines on both faces |
| `WI-GLASS` | Glass walls and vision panels | Lines |
| `WI-DOOR` | Door **blocks** only (see below) | Blocks |
| `WI-EQUIP` | Equipment **blocks** only (see below) | Blocks |
| `WI-CEIL` | Plenum (LAF) outline, LED panels, return-air risers on the ceiling plan | Closed polylines or blocks |
| `WI-NOTE` | Notes, dimensions, hatch | Not read for the 3D |

**Door blocks** on `WI-DOOR`: `WI-DOOR-SLIDE`, `WI-DOOR-SWING1`, `WI-DOOR-SWING2`. Attributes: `TYPE` (hermetic sliding / swing), `SIZE` (1500x2100), `MAIN` (Y for the OT's main door). The insertion point is at the middle of the opening on the wall line, rotated along the wall.

**Equipment blocks** on `WI-EQUIP`. The block name says what it is. The insertion point is on the wall face (or at the centre, for ceiling items). Attribute `TAG` (for example `P1`) and, optionally, `MODEL`:

| Block | Item | Where |
|---|---|---|
| `WI-PENDANT-SURG` | Surgeon's pendant | Ceiling (centre) |
| `WI-PENDANT-ANAES` | Anaesthesia pendant | Ceiling (centre) |
| `WI-OTLIGHT` | OT light | Ceiling (centre) |
| `WI-LAF` | Laminar air-flow plenum (size from the block's scale, or attribute `SIZE`) | Ceiling |
| `WI-PANEL` | Surgeon's control panel (attribute `VER` = V1…V5) | Wall |
| `WI-XRAY` | X-ray viewer | Wall |
| `WI-BOARD` | Writing board | Wall |
| `WI-PASSBOX` | Pass box | Wall (through it) |
| `WI-SCRUB` | Scrub sink (number of taps in attribute `TAPS`) | Wall, in the scrub room |
| `WI-STORE` | Built-in storage cabinet | Wall |
| `WI-PICTURE` | Picture glass | Wall |
| `WI-RISER` | Return-air riser | Wall corner |
| `WI-MONITOR` | Wall monitor / Digital OR screen | Wall |

**Which wall an item is on.** The draughtsman does **not** write this. The CRM works it out: the nearest edge of the OT's polyline to the block's insertion point is "its wall". The walls are named two ways, and both are kept:
- **By compass**: N / E / S / W, from the North arrow.
- **By the door**: *door wall*, *facing the door*, *left*, *right*, as seen from the main door looking in. This is what the film and the client use.

**Ten-second check before sending:** every OT has one closed polyline on `WI-OT-ROOM` and one name inside it. Every door and item is a `WI-` block. Units are mm. The North arrow is there.

**Client drawings.** We do not ask the client to redraw. Our draughtsman copies the client's plan into the WIESPL template (the "WIESPL scope drawing" that the Design Desk already keeps as a revision), traces the OT polylines and drops in the blocks. That takes about 15–30 minutes per OT, and the result is exact.

---

## 3. When the drawing is poor: the per-OT form

This is for a PDF, a photo, a sketch, a drawing with no walls, or a site visit with only a tape measure. One small card per OT, in the CRM (and the same fields go in the detailed form, which already has length, width, height, door, pendants, OT light and North):

| Field | Example | Note |
|---|---|---|
| OT name | OT-03 (Ortho) | |
| Length × width | 6.5 × 6.0 m (or feet) | Inside finished size |
| Height | 3.0 m finished ceiling | Slab height is already in the form |
| Shape | Rectangle / one corner cut (size) / L-shape (sizes) | Covers most OTs |
| Main door wall | Wall 1 (the door wall is always wall 1) | Walls are numbered 1–4 **clockwise**, looking in from the main door: 1 = door wall, 2 = left, 3 = facing, 4 = right |
| Door position and type | Middle of wall 1 · hermetic sliding 1500 × 2100 | Left / middle / right, or a distance from the corner |
| Other doors | Wall 4, right end, 1200 swing (to scrub) | Optional |
| North is | Wall 3 | One choice. Gives N/E/S/W for every wall |
| **Items per wall** | Wall 2: control panel, X-ray viewer · Wall 3: picture glass, storage · Wall 4: pass box, board · corners: 4 risers | Chips per wall. Position on the wall: left / middle / right |
| Ceiling | LAF 8 × 10 ft · double-dome light · surgeon's pendant double arm · anaesthesia single arm | Already in the detailed form |
| Finishes | Wall PPGL Ivory · floor conductive Sky blue · border Navy | Already in the OT studio |

**"Copy to all OTs"** and **"Copy from OT-01"** buttons make 10 OTs take about 5 minutes when they are alike.

The guessing done today is kept, but only to **pre-fill** this card ("from the drawing: 7.72 × 6.69 m, door on wall 1 – please check"). A person ticks **Checked**, and from then on the card is the truth. If the drawing changes, the card shows what changed ("drawing now says 7.80 × 6.69") and asks. It does not silently rebuild.

---

## 4. One record per OT, and how the 3D and the film are built from it

### The record (one per OT, kept with the enquiry or project)

```
{ name: "OT-03", outline: [[0,0],[6.5,0],[6.5,6.0],[0,6.0]] (metres, any shape),
  height: 3.0, north: 3,
  walls: [ {n:1, door:{at:"middle", type:"sliding", w:1.5}},
           {n:2, items:[{k:"panel", at:"middle", ver:"V3"}, {k:"xray", at:"right"}]},
           {n:3, items:[{k:"picture", at:"middle"}, {k:"store", at:"right"}]},
           {n:4, items:[{k:"passbox", at:"left"}, {k:"board", at:"middle"}]} ],
  ceiling: { laf:"8x10", light:"double", pendants:["surgeon-double","anaes-single"], risers:"corners" },
  finish: { wall:"ppgi", wall_colour:"Ivory", floor_main:"Sky blue", floor_border:"Navy blue", door:"sliding" },
  source: "drawing" | "form" | "guessed", checked: true }
```

From a WIESPL-standard drawing, the CRM writes this record itself (polyline = outline, blocks = items, nearest edge = wall). From the form, the person writes it. Either way, **the 3D only reads the record**.

### Building it, for any number of OTs

1. **The floor of OTs.** Each OT is placed at its true outline (from the drawing), or set side by side along a corridor (from the form only). This replaces today's per-label guessing.
2. **Each OT is fitted out from its record.** Walls along the outline edges (any shape, not only rectangles). Doors where the record says. Each item put on its wall at left / middle / right, at a fixed mounting height per item (panel 1.2 m, X-ray 1.4 m, and so on). Ceiling items over the table. Today's `fitOtRoom` already does the fit-out, but it *finds* walls, doors, plenum and risers by rays. It changes to *taking* them from the record.
3. **The film from the record.** The film's script follows the record: walk in by the main door → look at each wall in turn, and the voice names only what is on that wall ("On your left, the surgeon's control panel and the X-ray viewer") → ceiling → table. Lines come from a set of short clips per item (`plan3d-tour-lines.js` already does this per part). For several OTs: one film per OT, or a "floor film" that flies over all the OTs and enters 1–3 chosen ones.
4. **The operation film inside.** The real surgery videos (the OR Screen story on `#/panels`, `orsurgery3d.js`) play on the wall monitor or the control panel screen wherever the record puts `WI-MONITOR` / `WI-PANEL`. So the "operation" shows on the right wall of *this* OT.
5. **Output.** Live 3D on screen, the 4K / 1080p MP4 the film already makes, and a simple **wall elevation sheet** per OT (each wall flat, with its items). That sheet is also the check sheet for the client and the site team.

---

## 5. What is already in the code and can be used again

| Need | Already there | Change needed |
|---|---|---|
| Read DWG / DXF | `plan-worker.js`, `plan-dxf.js`, ODA conversion in `server/plans.js` | Keep **block names, insertion point, rotation and attributes** for `WI-` blocks (today they are broken into lines and the name is lost) |
| Lines per layer, units, areas | `plan-extract.js` | Read `WI-` layers by exact name first. Keep closed polylines as **outlines** (today they are cut into separate lines) |
| Room sizes from labels, OT names | `roomSize`, `isOt` in `plan3d-extras.js` | Use only to pre-fill the form |
| Finding an OT outline | `findRoom` in `plan3d-rooms.js` | Fallback only |
| OT fit-out (walls, doors, floor, ceiling, LAF, pendants, light, panel, X-ray, board, risers, storage, picture glass) | `fitOtRoom` in `plan3d-otfit.js`, art in `plan3d-art.js` | Take walls, doors and items from the record. Support any outline shape. Items by wall number |
| Items per wall | `FILM_PARTS` / `FILM_WALLS` (front / left / right / door) in `plan3d.js`, saved per OT in `<id>.finishes.json` | Becomes the "items per wall" part of the record (walls 1–4) |
| Finishes chooser | `openOtStudio` + the OT 3D `ot3d.js` (built at real size) | Feed it the record (outline, items) instead of only `{w, d}` |
| Client film, 4K MP4, voice, music | `plan3d-film.js`, `plan3d-tour.js`, `plan3d-tour-lines.js` | Script from the record. Add "floor film" for many OTs |
| Operation videos on screens | `orsurgery3d.js`, `panels3d.js` (live canvas screens), `/api/media/or` | Put the screen on the wall the record says |
| Control panel V1–V5 | `panels.js` | Use `ver` from the record |
| Detailed form, rooms | `brief-fields.js` (length, width, height, North, door, pendants, light…), `/enquiries/:id/brief-rooms` | Add door wall, shape and items per wall. North uses the same 1–4 walls |
| Heat load, quantities | `roomCalc`, `quantitiesDialog` | Read from the record (true area for odd shapes) |

---

## 6. Steps and effort

Effort is in working days for one developer (with Claude), each step testable on its own.

| Step | What | Days |
|---|---|---|
| **A** | **The OT record + per-OT form** (walls 1–4, door wall, items per wall, shape, North, "copy to all"), pre-filled from today's guesses, with a **Checked** tick. Saved with the enquiry or drawing. Sent to the detailed form | 3–4 |
| **B** | **3D from the record**: `fitOtRoom` takes walls, doors and items from the record (rectangles first), with an elevation sheet per OT | 4–5 |
| **C** | **Film from the record**: the voice and shots follow the items per wall. The surgery video plays on the record's monitor or panel | 2–3 |
| **D** | **WIESPL drawing standard**: template `.dwt` with layers and blocks (made in AutoCAD by our draughtsman, with my block list), and the reader keeps `WI-` blocks, attributes and closed polylines, so the record is written automatically from a standard drawing | 3–4 (+1–2 days of the draughtsman's time) |
| **E** | **Any shape** (L-shape, cut corner, slanted wall) in the 3D and the film | 3–4 |
| **F** | **Many OTs**: floor view and "floor film" flying over all the OTs, entering the chosen ones | 2–3 |
| **G** | "Drawing changed" check: a new drawing revision is compared with the checked records and the changes are shown | 1–2 |

**Total about 18–25 days.** A + B + C (about 10 days) already gives "any OT, any number, right items on the right wall", even from a bad drawing.

---

## Recommendation

**Build step A first: the per-OT record and form.** It works for every client drawing (good, poor or none), it stops the 3D from depending on guesses, and steps B and C need it anyway. Then do B and C, so the 3D and film read the record. In parallel, the draughtsman can start the WIESPL template (step D, the AutoCAD part), so our own drawings fill the record by themselves later.
