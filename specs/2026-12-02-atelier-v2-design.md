# Atelier v2 — map creator and player map engine

2026-12-02. Decisions of the design interview. Status: to be read by the user; no code before
their go. Extends `2026-10-05-carte-tactique-design.md`.

## 1. Goal

Detailed, sophisticated tactical maps that a GM can prepare in about 20 minutes, and that run
without lag **for the players first** (cameras, lighting and animations on). The GM's editing
comfort comes second.

Priorities: richer look > objects and materials > free shapes > better generators > editor comfort.

Out of scope: world/region editor, hex grid, touch layout, AI text-to-map, walls or terrain that
affect movement (the model stores them only). City generation stays, restyled.

## 2. Measured before phase 0

`visionPolygon()` tests every ray against every wall. One viewer, Node, random walls, indicative:
300 segments 30 ms · 1,000: 329 ms · 3,000: 3,181 ms. `renderMapTab()` recomputes lighting on every
redraw; by night each lamp adds a polygon; `_mapLightLayer` rebuilds a blurred full-map SVG mask.
Pictures: WebP, 4096 px on the long side, 20 MB per file in the bucket.

## 3. Player performance budget

Reference: integrated-graphics laptop, 1080p, four cameras, dynamic lighting, animations.

| Case | Target |
|---|---|
| Pan, zoom, token movement | steady 60 fps |
| Line of sight, 3,000 segments | < 4 ms, off the main thread |
| Full lighting update, 6 viewers + 30 lamps | < 16 ms |
| Map opening, 20 Mb/s | preview < 1 s, sharp < 3 s |
| OBS overlay | 60 fps, cameras not starved |
| GM editor, 100 × 100 cells, 2,000 objects | 60 fps pan/drag; stroke preview < 16 ms, final ink < 150 ms |
| Reroll a room / export 6144 px | < 300 ms / < 5 s, editor not frozen |

## 4. Player map engine (panels and overlay)

As designed; §11 says what phase 0 measured and built instead where the two differ.

- **Vision**: angular sweep + spatial index; walls simplified on save; worker; lamp polygons cached
  until a door changes. Rules stay in `aria-supabase.js` (`lightView` / `lightSees`), one definition.
- **Renderer**: hand-written WebGL2, no library: picture tiles, lighting mask at reduced
  resolution, animated effects. Fallback: the current SVG renderer. Tokens, labels, rulers, pings
  stay DOM. A moved token updates itself only.
- **Picture**: up to 6144 px (Atelier maps only, about 6 MB in total), tiles at several zoom
  levels plus a small preview. Imported pictures keep their cap.
- **Animations**: ambient (fire, water, mist, embers, dust, rain/snow, foliage) and events (doors,
  opening roofs, level changes), over a static picture, only in marked zones.
- **Quality**: automatic high / medium / low / none. Dropped in order: weather, mist, water,
  flicker; lighting and tokens never degrade. Manual switch; `prefers-reduced-motion` respected;
  a hidden map stops animating.

## 5. Scene model

One scene for interior and exterior (these become templates). Free-form vectors, optional snap,
square grid. Max 150 × 150 cells for new maps (older larger boards still open), 5,000 objects,
64 lights. A `level` field everywhere from day one.

| Part | Content |
|---|---|
| Terrain | painted masks, sub-cell resolution, material + difficulty |
| Structures | rooms and walls as vector shapes: carved, built, ruined |
| Paths | roads, rivers, fences, cliffs: curves with a width |
| Objects | free position, rotation, scale, layer |
| Lights, notes, effects | as points or zones |

Walls: automatic around rooms, editable per edge, plus free walls. Types: stone, wood, palisade,
rubble, window, open, curtain, low wall. Each stores `blocksSight` and `blocksMove` (the latter
unused for now). Doors get stable ids (today the state is keyed by list position).

## 6. Look

Dark « Cartographe » ink, much richer (look chosen by vote, §13): ink plus strong wash, soft cast shadows, paper grain, worn edges, clearly
more floor contrast. Materials: flagstone, plank, earth, moss, mud, sand, marble, ice, lava…
Drawn by Canvas 2D: 512 px tiles at several zoom levels, worker pool (`OffscreenCanvas`), cached
symbols. WebGL2 tile compositing only if a target is missed. Fires bake only a faint warm wash;
real light stays dynamic.

Objects: about 150 vector symbols authored here, plus CC0 packs vector-traced or tinted to the
palette. Each pack's licence is checked on its own page before import. Candidates: Classic Dungeon
Map Symbols (CC0, PNG), OSRaon (licence to confirm). No commercial packs: the repo is public.
Medieval first; everything tagged by `ariaType` so contemporary is content to add.

## 7. Editor

Three ways to work, all first-class: by hand, generate then retouch, assisted fill.

- Select, move, rotate, scale, multi-select, copy/paste, groups, layers (hide, lock), snap toggle,
  asset browser with search, scatter brush, prefabs, autosave (IndexedDB), undo by diffs, export
  PNG and UVTT. Mouse, keyboard, pen pressure.
- **Assisted fill**: about 25 room themes as local rules (anchors, wall pieces, centre, clutter,
  floor, lights, constraints). Reroll, density and wear sliders; locked objects survive. No AI.
- **Generators**: graph of purposes → shapes → themes. Dungeon, cave, crypt, inn, house,
  castle/keep, village, clearing/camp, ruins, city. The GM panel's generate button uses them.
- **Prefabs**: files in the campaign's storage, written by the GM panel; export/import as files.

## 8. Compatibility

- The GM panel stays the only writer (`BroadcastChannel`); no SQL table.
- Old boards convert one way when opened; the published picture is untouched until saved.
- A save keeps tokens, places, fog, door states and exploration; on resize they all shift.
  Players see changes only on « Enregistrer ».
- Watabou import → editable scene. UVTT and traced maps keep their picture: walls editable, ink
  objects can be placed on top.
- Flat picture + geometry stay the base of what players receive.
- New editor at `?v=2` beside the old one until it passes it.

## 9. Phases

0. Player map engine, with a benchmark page in real Chrome: numbers before and after.
1. Ink look prototype, unlinked page: tavern and street, cave with underground river, ruined crypt;
   two wash intensities, day/night, animated layer, timings. **User approval gate.**
2. Scene model, editor tools, converter.
3. Object library and prefabs.
4. Themes and assisted fill.
5. Generators.
6. Floors, roofs, GM-uploaded assets, contemporary set.

## 10. To verify in phase 0 (answered in §11)

- Workers and WebGL textures in OBS loaded from `file://` (cross-origin pictures need CORS); else
  main-thread / SVG fallback there.
- Many files per map: upload time, versioned tile paths (no mix of two saves), removal in the map
  and campaign delete cascades and the account purge.
- `state.light.flip` migration from door positions to stable ids, old clients included.

## 11. Phase 0 results

`views/aria-bench.html` (`?murs=`, `?image=6144`), Iris Xe, headless Chrome 1904 × 985, 6 viewers, 30
lamps, night, flicker on. Milliseconds; frame gaps as p50 / p95.

| | 300 before | 300 | 1,000 before | 1,000 | 3,000 |
|---|---|---|---|---|---|
| line of sight, p50 | 24 | 0.3 | 290 | 1.0 | 2.8 |
| line of sight, first (builds the index) | - | 3.7 | - | 12 | 36 |
| first lighting | 1,860 | 103 (page warm-up) | 9,159 | 11 | 21 |
| same state again | 1,585 | 0.9 | 8,869 | 0.1 | 0.1 |
| token walking, whole table | 2,017 | 17 / 17 | 27,200 | 17 / 17 | 17 / 17 |
| pan | 50-83 / 117 | 17 / 17 | 50 / 67 | 17 / 17 | 17 / 17 |
| zoom | 83 / 117 | 17 / 17 | 50 / 67 | 17 / 17 | 17 / 17 |

3,000 walls before: not finished in 580 s. 6144 × 4608 picture: token 17 / 34 (max 83), pan 17 / 18
(one 300 on the first decode of the test picture, which has no preview), zoom 17 / 17. Overlay (1,000
walls, token moving every frame): 16.7 / 16.9, the same over `http` and `file://`.

Over budget, once per map: 3,000 walls, first line of sight 36 and first lighting 21. Not measured:
four live cameras, real OBS, opening at 20 Mb/s (bounded by the 6 MB file only), a signed-in panel.

Different from §4:

- No worker: the sweep fits the main thread, which also settles `file://` in OBS.
- No tiles: one picture ≤ 6144 px and, beside it, a 768 px preview (`<id>_p.<ext>` →
  `<id>_p.mini.webp`, `mapPreviewUrl`), swapped once decoded. No versioned paths: file names are
  unique; both go when the map or the campaign is deleted.
- Darkness and fog are 1024 px 2D canvases (`paintLight` / `paintFog`); the SVG masks are gone.
  WebGL2 only draws the animated layer (`aria-mapfx.js`), so it never reads a cross-origin picture;
  without it the map is still.
- Animations today: lamp flicker only, clipped to what the viewers see. Weather, mist and water
  come with the scene model.
- `light.flip` keeps door positions, so older clients are unaffected; `remapFlip` finds the doors
  again when the geometry changes. Stable ids come with the new scene.

## 12. Phase 1 results

`views/aria-look.html` (not linked): tavern and street, cave with river, ruined crypt; light / strong
wash, map alone / day / night, animations, « Mesurer ». Renderer `aria-ink.js`. Same machine, 7 workers.
Milliseconds; ranges over the recorded runs, at 1904 x 985, dpr 1, headless Chrome.

| | CPU canvases (kept) | GPU canvases |
|---|---|---|
| preparation, tavern / cave / crypt | 634-768 / 522-547 / 267-311 | not kept |
| 6120 x 4284 draw, tavern / cave / crypt | 5,000-5,100 / 5,400-5,500 / 5,800-5,900 | 300-400, queued only (first tavern 8,800) |
| then WebP, tavern / cave / crypt | 4,100 / 3,400-3,700 / 3,400-3,500 | 6,500-13,000, holds the queued work |
| draw + WebP | about 9,000-10,000 | about 11,000-15,000 |
| 4080 x 2856 draw | 1,800-2,000 | not kept |
| one 512 px tile at 64 px a cell, alone, read back | 190-280 | 90-175 (first 185-390) |
| longest frame of the pan | 267-283 | 817-1,133 |

CPU canvases, animations on: pan 16.7 / 17 and zoom 16.7 / 33.3 (p50 / p95; zoom max 50). WebP 2.6-3.3 MB.

Over budget: export 9-10 s for 5 s (a third or more is the WebP encoding, to be moved to a worker so the
editor does not freeze); final stroke 190-280 for 150 (a GPU canvas for that one tile, or a smaller
tile). A GPU draw time without a read back means nothing. Not measured: reroll of a room, 4 cameras,
the 2,000 objects of the editor.

## 13. Look vote (2026-12-03 to 12-06)

Five players voted on Discord from an unlinked questionnaire (claude.ai artifact « Vote des cartes »,
renders of `aria-look.html` and two mock-ups). Counts, winner first:

| question | result |
|---|---|
| 1. Cartographe everywhere / overviews only | everywhere 3, overviews only 2 |
| 2. Battle maps: prototype / ink + light wash / strict / Gravure / Braise / Chaume | prototype 3, ink + light wash 2, others 0 |
| 3. Colour strength | strong 4, light 1 |
| 4. Detail from line / colour / both | both 4, line 1 |
| 5. Shadows | soft 5 |
| 6. Title, compass, scale, border: overviews (optional on boards) / everywhere / nowhere | everywhere 3, overviews 1, nowhere 1 |
| 7. Place names written on discovery | yes 5 |
| 8. Night scenes as they are / too dark | as they are 4, too dark 1 |

Decided:
- One look for every map: the phase 1 prototype (`aria-look.html`, strong wash) is the base. Votes 1 and 2
  agree on it: the prototype is the Cartographe ink with a coloured wash. The light wash is dropped.
- Richer by both line and colour: hatching, stippling, wood grain and worn lines on top of textures and
  painted wear (§6). Soft cast shadows, not hatched. Lamp light stays dynamic.
- Cartouche, compass, scale and double border on every map, boards included; the GM can hide them
  per map (two of five did not want them on boards).
- Place names hidden until discovered, and the GM can reveal one before (a player was told where it is).
- Night unchanged.

Player remarks to carry into the scene model (phase 2):
- « Encre et lavis léger » did not work on the crypt (moot, light wash dropped).
- Remembered areas should show the map as it was last seen: no door opened, object moved or token
  seen there since. Today `exploreMemory` dims the current map, so later changes show through; a
  memory needs the scene's state at the time it was seen (at least door states per remembered cell).
