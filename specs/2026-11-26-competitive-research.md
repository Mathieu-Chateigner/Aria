# Competitive research — VTTs, map systems, map generators

2026-11-26. What other virtual tabletops do that ARIA does not, which of it fits
ARIA (vanilla JS, no build, Ably 16 KB messages, d100 rules, OBS overlay), and how
to get maps without leaving the site.

Sources are listed at the end. Feature claims come from vendor blogs/help pages and
community docs; nothing was tested hands-on.

---

## 1. Where ARIA stands

Already on par with Roll20/Owlbear for the core of a session: multiple maps with a
map bar, square grid + snapping + scale, free tokens (owner drag, free/validated
moves), hidden tokens, status markers, ruler, ping, recentre-all, « Suivre le MJ »,
manual fog (rect/polygon, GM see-through), world map with POIs and discovered zones,
music, files granted to players (= handouts), journal, cameras, roll row.

ARIA's own advantages nobody else bundles: built-in VDO cameras, the OBS overlay
with its layout editor (Alchemy is the only one courting streamers, and only through
"stream mode"), Spotlight, a fixed d100 resolution.

Not there yet (from the code and the specs): dynamic lighting / walls (spec phase 5,
committed but not coded), initiative, auras, AoE templates, drawing/text on the map,
hex grid, any map import beyond a plain image.

---

## 2. Competitors — what is worth taking

| Product | Positioning | Notable features |
|---|---|---|
| **Roll20** | Most-used, browser | Pages, layers, dynamic lighting with doors/windows, Explorer mode, turn tracker, jukebox, rollable tables, **UVTT import**, **Dungeon Scrawl live-linked maps**, 2026: "View as Player", "Send to Tabletop" (cast map to a TV) |
| **Foundry VTT** | Self-hosted, deepest | Walls/lights with priority between light and darkness, **Scene Regions** (difficult terrain, triggers on enter/leave), **Scene Levels** (floors), unlinked combat across scenes, OS-driven UI settings |
| **Owlbear Rodeo 2.x** | Simplest, no tutorial | Pixel-accurate fog, GPU **dynamic fog** where walls are generated from drawn fog shapes, **2.4: automatic fog/cave detection from the map image**, extension store (initiative, colored status rings, Peekaboo = "who can see whom") |
| **Alchemy** | Cinematic / theatre of the mind | **Scenes**: first-person illustration + ambient soundscape + animated motion overlay, linked to a map variant; stream functions |
| **Shard** | Clean, fast | Split-screen for in-person play, **watch mode** (spectators) |
| **Let's Role** | Free, web | Phone app that rolls into the table in real time, 3D dice as paid cosmetics |

### Recommended for ARIA (ranked by value / cost)

| # | Feature | Seen in | Why it fits | Cost |
|---|---|---|---|---|
| 1 | **Generated dungeons/caves with walls** (section 4) | Roll20 (Dungeon Scrawl), Owlbear 2.4 | Solves "where do maps come from" and feeds phase 5 lighting with real wall data | M |
| 2 | **UVTT (.dd2vtt) import** | Roll20, Foundry, FG | One file = image + grid size + walls + doors + lights. Dungeondraft, DungeonFog, Arkenforge export it. Grid and walls come for free | S |
| 3 | **Dynamic lighting (phase 5)** with walls + doors that players see open/close | Roll20, Foundry, Owlbear | Already decided; items 1–2 give it data. Static geometry in `campaign-files/maps/{id}.json` per decision 6 | L |
| 4 | **Wall detection from image** (dark pixels → wall segments) | Owlbear 2.4 | Turns any imported battlemap into a lit map; canvas pixel read is same-origin after upload | M |
| 5 | **Scenes** — illustration + music track + optional ambient loop, one click shows it to the table and the overlay | Alchemy | ARIA already has music, files, overlay scenes; this is a bundle of existing parts. Strong for theatre-of-the-mind and streams | S–M |
| 6 | **View as player** toggle on the GM map | Roll20 2026 | `visibleTokens()` + `mapFog` already compute it; just render the GM map through the player filter | S |
| 7 | **AoE templates** (circle, cone, line) and **auras** | Roll20, Foundry | Reuse the ruler's geometry and `gridDistance()`; useful for spells/explosions in both variants | S–M |
| 8 | **Regions with effects** (difficult terrain = movement ×2, trap triggers a GM alert) | Foundry | Reuse fog polygon editor; the GM already validates moves, a region can flag them | M |
| 9 | **Initiative / turn order** | everyone | Only if ARIA's combat rules use one — still open (check `Docs/Aide aux combats.pdf`). A plain ordered list on the roster would be enough | S |
| 10 | **Rollable tables** (random encounters, loot, names) | Roll20 | Fits the GM "Jets" drawer; results go through the roll row | S |
| 11 | **Spectator / watch link** | Shard | The overlay already is a read-only view; a "spectator" page = overlay layout in a normal tab | S |
| 12 | **3D dice** | Let's Role, Owlbear | `@3d-dice/dice-box` is MIT but BabylonJS + Ammo workers = heavy vendored payload, and ARIA's d100 is two dice. A CSS 3D d10 pair is cheaper and in-charter | M |
| 13 | **Map levels** (floors) | Foundry | Group maps of one building; switch floor keeps tokens. Already half there with the map bar | M |

Not worth it: compendium/licensed content (Alchemy, Demiplane), mod/extension
store, full rules automation (Foundry) — out of scale for a single-game client.

---

## 3. Map systems elsewhere — gestures to copy

- **Doors as wall segments with a state** (closed/open/locked/secret). Roll20/Foundry:
  players click a door near their token to open it if not locked. In ARIA: door state
  is dynamic → in `state`, geometry static → in the storage JSON.
- **Windows / see-through walls** — blocks movement, not sight (UVTT `objects_line_of_sight`
  maps to transparent barriers in Roll20).
- **Explorer mode** — what a token has seen stays dimmed. Already decided as
  `grayscale(1) brightness(.55)`.
- **Walls from fog shapes** (Owlbear Dynamic Fog): when the GM draws a fog polygon,
  offer "make walls from this outline". Cheap way to light a map with no wall data.
- **Peekaboo** (Owlbear): GM hover on a token shows which others it can see — a
  debugging aid once lighting exists.
- **Light vs darkness priority** (Foundry): a "magical darkness" area that wins over a
  torch. Nice-to-have after phase 5.
- **Send to TV** (Roll20) for in-person play: the overlay URL already does this.
  Worth documenting in the Hub tips rather than building.

---

## 4. Map generators

### 4.1 Existing tools

| Tool | Kind | License | Integration in ARIA |
|---|---|---|---|
| **Watabou One Page Dungeon** | Dungeon, battlemap style | Closed source; generated maps free to use, attribution optional | No iframe API (see world-map spec). But **JSON export** (right-click) carries rooms, doors, notes, image as base64 → import file like Foundry's *One Page Parser* |
| Watabou city / village / Perilous Shores | City, region | Closed (TownGeneratorOS, an old version, is public) | Image + `sourceUrl`, as today |
| **Azgaar Fantasy Map Generator** | World | MIT | Image + `sourceUrl` today. Its **GeoJSON export of markers/burgs** could be imported as POIs. Vendoring stays rejected (size, no build) |
| **mapgen4** (Red Blob Games) | Wilderness/world | Apache 2.0 | WebGL + TypeScript build; algorithms are well documented → reference, not a dependency |
| **Dungeon Scrawl** | Hand-drawn dungeon editor | Proprietary (now Roll20) | PNG/WebP export only |
| **Mipui** | Grid map editor | MIT | Too large to embed; reference only |
| **Dungeondraft / DungeonFog** | Paid editors | Proprietary | Their **UVTT export** is the integration point |
| `@halftheopposite/dungeon`, `dungeoneer`, `dungeon-cartographer` | JS libraries (BSP, caves) | MIT | Small, but npm/ES-module packaging; easier to write the same algorithms in one file than to vendor |

### 4.2 Recommendation: our own generator, `js/aria-mapgen.js`

Writing it is cheaper than integrating anything, and it is the only way to get
**structured output** (walls, doors, rooms) that the lighting phase needs. Images
from third parties give pixels only.

- **Algorithms** (seeded PRNG, same seed = same map, seed stored on the map):
  - Dungeon: BSP split → rooms → corridors (MST + a few extra loops), doors where a
    corridor enters a room.
  - Cave: cellular automata (45 % fill, 4–5 smoothing passes), keep the largest
    region, marching-squares outline → wall polylines.
  - Later: ruins/outdoor (scatter + Poisson-disc trees/rocks), village (watabou-style
    is too big; skip).
- **Output** = what a tactical map already is: a PNG rendered on canvas in the
  charter (dark floor, `--warm` hatching, no external tile art), uploaded through the
  existing map upload; `grid` set from the cell size; `fog = { base: 'dark' }`;
  `walls`/`doors` written to `campaign-files/maps/{mapId}.json` (decision 6) ready
  for phase 5; room centres offered as POIs/notes.
- **UI**: GM « Mondes » drawer → « Générer » : type (donjon / grotte), size in cells,
  density, seed with ⟳, live preview canvas, « Créer la carte ».
- **Same module** hosts the importers: `importUVTT(file)` and `importWatabouJSON(file)`
  both produce `{ image, grid, walls, doors, lights, notes }` — one shape, one write
  path. A `aria-mapgen.selfcheck.js` checks determinism and that every room is
  reachable.
- **Size**: est. 400–600 lines, no dependency, no CSP change, no legal-page change
  (nothing third-party is loaded).

### 4.3 Order

1. `aria-mapgen.js` shape + UVTT import (smallest, immediately useful with
   Dungeondraft maps).
2. Cave + dungeon generators with preview.
3. Watabou JSON import.
4. Phase 5 lighting consuming the walls.
5. Wall detection from an image, walls-from-fog — for maps with no data.

---

## Sources

- Owlbear Rodeo: [2.3 release notes](https://blog.owlbear.rodeo/owlbear-rodeo-2-3-release-notes/), [Realtime dynamic fog](https://blog.owlbear.rodeo/owlbear-rodeo-2-3-release-week-day-3/), [2.4 automatic fog detection](https://blog.owlbear.rodeo/owlbear-rodeo-2-4-release-notes/), [extensions store](https://extensions.owlbear.rodeo)
- Foundry VTT: [2025 year in review](https://foundryvtt.com/article/year-in-review-2025/), [13.346 (Scene Levels)](https://foundryvtt.com/releases/13.346), [14.355](https://foundryvtt.com/releases/14.355)
- Roll20: [2025 review / 2026 roadmap](https://blog.roll20.net/posts/what-you-missed-in-2025-on-roll20/), [UVTT support](https://help.roll20.net/hc/en-us/articles/41643201127831-Universal-Virtual-Tabletop-UVTT-Support), [Generating maps](https://help.roll20.net/hc/en-us/articles/16980316686743-Generating-maps)
- Alchemy: [alchemyrpg.com](https://alchemyrpg.com), [new player's guide](https://startplaying.games/blog/virtual-table-tops/the-new-players-guide-to-alchemy-rpg)
- Shard: [Gnome Stew impressions](https://gnomestew.com/shard-tabletop-vtt-impressions/); Let's Role: [lets-role.com](https://lets-role.com)
- UVTT: [Dungeondraft guide](https://dungeondraft-encyclopaedia.gitbook.io/guide/final-steps/exporting-your-map/universal-vtt), [Roll20 wiki](https://wiki.roll20.net/Uvtt)
- Watabou: [One Page Dungeon comments (source, license, JSON)](https://watabou.itch.io/one-page-dungeon/comments), [Foundry One Page Parser](https://foundryvtt.com/packages/one-page-parser)
- [Azgaar FMG](https://github.com/Azgaar/Fantasy-Map-Generator), [mapgen4](https://www.redblobgames.com/maps/mapgen4/), [Dungeon Scrawl](https://dungeonscrawl.com/about), [@halftheopposite/dungeon](https://www.npmjs.com/package/@halftheopposite/dungeon), [dice-box](https://github.com/3d-dice/dice-box)
