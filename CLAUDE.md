# CLAUDE.md

TTRPG client and OBS overlay for the ARIA role-playing game, vanilla HTML/CSS/JS (no framework, no build step). Pages talk in real time over Ably and persist to Supabase. This repository **is production**: it is published as-is on GitHub Pages at `https://mathieu-chateigner.github.io/Aria/`.

---

## Workflow

**Never commit or push.** The user commits and pushes manually — a push publishes to production.

Last step of every task: overwrite the `commits` file at the repo root (gitignored) with a plain-text summary of this batch only. No markdown. Format:

```
type: short summary line (this becomes the GitHub commit title)

Changes:

- file : what changed and why
```

Types: `feat`, `fix`, `docs`, `refactor`, `style`.

---

## Skills — load the one matching the task

The detailed notes live in `.claude/skills/` (gitignored: this repository is public, the notes stay on the machine). They are copied from the private AriaTest checkout (`../AriaTest/.claude/skills/`), which holds the reference copy.

| skill | load before |
|---|---|
| `vdo-camera` | anything camera: push/viewer iframes, stream ids, room, kill switch, device picker |
| `ably-message` | a channel, payload, presence field, chat, or `supabase/functions/ably-token` |
| `add-table` | any `specs/*.sql`, RLS, Storage, `ENT`, sync or delete cascade |
| `shared-widget` | a feature on both panels, a new top-level name, `aria-shared.js`, `aria-panel.css` |
| `game-rules` | rolls, thresholds, modifiers, Soigner, the character object, `commitCharacter` |
| `gm-panel` | non-trivial `aria-gm.js` work: campaigns, join codes, music, groups, files |
| `overlay` | `aria-overlay.js`, `aria-overlay-editor.js`, the OBS URL |
| `port-handoff-page` | a redesigned page: Connexion, Hub, Accueil, Fiche, Journal, legal, or a new one |
| `verify` | finishing any code change |

Map feature (world map + tactical map): design in `specs/2026-08-28-carte-points-interet-design.md` and `specs/2026-10-05-carte-tactique-design.md`; renderer `mapView()` in `aria-shared.js`.

Map editor (Atelier, `aria-atelier.js`): no session, no Ably. It talks to the open GM panel over `BroadcastChannel('aria-atelier')` (`hello` / `open` / `new` / `save`, every message names the campaign; the GM side is `_atelierMessage` in `aria-gm.js`), and the panel is the only writer: it recomputes the geometry from the checked board (`boardFromJSON` → `boardGeometry`) and uploads like any import. Two modes: a cell board (`aria-mapgen.js` shape, saved beside the geometry as `maps/<map>.board.json`, `geo.board`) painted with floors, water, buildings, doors, furniture (`BOARD_PROPS`) and lights; or walls / doors / lights traced in image pixels over the map's own picture (`geo.traced`). A generated map reopens from its recipe. `?demo` runs it with no panel. Map pictures go up through `uploadMapImage()`: a large one is named `<id>_p.<ext>` and has a small preview `<id>_p.mini.webp` (`mapPreviewUrl`), deleted with it by `deleteMapImage()`. A retouch keeps lighting and opened doors (`remapFlip`). Atelier v2: `specs/2026-12-02-atelier-v2-design.md`, phase 0 (player engine) coded.

---

## Development

- No build, no package manager, no test runner. Checks: see the `verify` skill (`node --check`, the `js/*.selfcheck.js`, then the browser).
- Chrome only (OBS browser sources use CEF). Hard-refresh after edits (`Ctrl+Shift+R`).
- Preview server: `.claude/launch.json` (`aria-static`, `python -m http.server 8082`). Hub, Accueil, Fiche and Journal render without an account with `?demo`. The panels need a signed-in session. Streamlabs needs HTTP too; standard OBS works from `file://`.

---

## Supabase — production vs test

- **Aria** `npybuksklkvdmbhyzdjs` is production and is what `js/aria-supabase.js` points at (`SUPABASE_URL` / `SUPABASE_ANON_KEY`, the only place to change). Accounts, RLS and Ably tokens are live there since 2026-11-08.
- **Reading** production to compare a schema or count rows is fine. **Never write to it** — no migration, no backfill, no function deploy — unless the user asks for that exact action. A new `specs/*.sql` is written here and run by the user.
- **AriaTest** `qpxaaauzzbahsdhsjaqn` (eu-west-3) is the test project, used by the sibling `../AriaTest` checkout. Try SQL there first, and always pass `--project-ref` explicitly to `supabase` commands.

---

## Files

```
index.html                  Connexion (login / signup / reset)
og-image.png                social preview card (1200x630)
views/
  aria-hub.html             Hub "la taverne": tables, explore, create, requests, messages
  aria-accueil.html         Accueil "le seuil": per-campaign menu (?camp=ID)
  aria-fiche.html           character sheet of that campaign (?camp=ID)
  aria-journal.html         campaign notes by session (?camp=ID)
  aria-code.html            CGU (accepted by the signup checkbox)
  aria-confidentialite.html privacy policy (GDPR art. 13)
  aria-mentions.html        mentions légales (LCEN)
  aria-player.html          player panel (the Table; vue de jeu frame, ?ui=old = previous layout)
  aria-gm.html              GM panel
  aria-overlay.html         OBS overlay
  aria-overlay-editor.html  overlay layout editor
  aria-atelier.html         Atelier de cartes: map editor, own window opened from the GM's Carte tab
  aria-bench.html           map engine benchmark, no session (`?murs=`, `?image=`, `?auto`)
  aria-look.html            Atelier v2 ink look prototype, not linked, no session (`?scene=`, `?lavis=`, `?lumiere=`, `?mesures`)
css/
  aria-tokens.css           redesign palette + fonts; first on redesigned pages
  aria-fonts.css            Archivo + Cormorant Garamond as data URIs (file:// refuses font files)
  aria-panel.css            rules shared by both panels; loaded before aria-player/gm.css
  aria-play.css             vue de jeu frame (rail, drawers, bottom bar), all under body.ui-play
  aria-<page>.css           one per page; aria-code.css serves the three legal pages
js/
  aria-supabase.js          Supabase REST + auth session + ENT mapping + Ably token connect
  aria-shared.js            shared panel runtime: el(), factories, split panes, music, map view
  aria-mapfx.js             animated layer of the maps (WebGL2 lamp flicker), quality levels (`aria-map-fx`)
  aria-ink.js               Atelier v2 ink renderer, 512 px tiles on CPU canvases, also its own worker
  aria-roll.js              d100 resolution, the only definition
  aria-bg.js                procedural backgrounds (ariaBg.mount(scene))
  aria-chargement.js        boot screen: ariaLoading(promise)
  aria-hub-data.js          data layer of Hub/Accueil/Fiche/Journal (live + ?demo)
  aria-<page>.js            one per page
  *.selfcheck.js            node-runnable checks
  vendor/ably.min-2.29.0.js Ably, self-hosted and pinned (the CSP allows no CDN script)
specs/                      SQL migrations (*.sql), attack scripts (*.check.py), design docs (*.md)
supabase/functions/         ably-token, purge-inactive (Edge Functions, deployed by the user)
plans/                      implementation plans
```

The redesign prototypes (`design_handoff_aria/*.dc.html`) live in the AriaTest checkout only; source comments cite them as `AriaTest/design_handoff_aria/…`. `Docs/` is gitignored and local (holds `Aide aux combats.pdf`, the parade/esquive source of truth). `Aria.sln` is tracked (Visual Studio), `.vs/` ignored.

---

## Architecture in one screen

- **Realtime: Ably.** Game channels are suffixed with the campaign join code (`campaignChannel(base)`; codes are 8 characters). No page holds the Ably key: tokens come from the `ably-token` Edge Function with a bound clientId (player = `charId`, GM = `gm-{campaignId}`, overlay and editor = none). **Consumers trust `msg.clientId` / `member.clientId`, never identity claims in payloads** — a message with no clientId comes from an overlay token and must not be acted on. Presence sets are the roster; there is no heartbeat and no `beforeunload`. Details: `ably-message`.
- **Persistence: Supabase.** Every table but `overlay_configs` is behind RLS keyed on `saves.owner`. localStorage is the runtime truth; Supabase persists through per-entity debounced syncs. `ENT` in `aria-supabase.js` is the only row↔object mapping. **After a successful load the database is authoritative, an empty result included** (it means "deleted on another device"), so the panels' `loadFromSupabase()` reads with `sbSelectStrict()` — a failed request must never pass for an empty one. Details: `add-table`.
- **Accounts.** Signing in happens on Connexion only (email + password, or Discord). The panels' `tryRestoreSupabase()` asks for the session (none → back to Connexion), then `enterWithSession()` picks the owned save whose `type` matches the panel; the gateway's second stage (`#file-gateway`, starts `display:none` — never `flex` in HTML) only shows when the account owns none. `submitExistingKey()` claims a pre-account key via `claim_save_key`. "Se souvenir de moi" unticked = `aria-forget` + session cookie `aria-alive`.
- **Per-browser config** `aria-config` = `{ youtubeApiKey }` only. Campaign settings (VDO room) live on the campaign; per-character state on `CHAR_KEYS`, per-campaign on `CAMP_KEYS`.
- **Rolls.** `aria-roll.js`: seuil clamped to 1–100 (100 % is still not auto-success), critical success at roll ≤ max(1, floor(seuil / 10)), critical failure at roll ≥ 96 even under the seuil. Details: `game-rules`.
- **Overlay** runs in OBS without a session, bootstrapped from the save key (`?s=`), which is therefore a secret. The editor's « Image / fond » pictures are the owner's files named `…overlay-…` in `campaign-files`; after each save `sweepOverlayImages()` deletes those no scene and no undo step uses. Details: `overlay`.

---

## Panels

Player tabs: Compétences · Caractéristiques · Jet libre · Inventaire · Notes · Messages · Cartes · Alchimie · Documents · Carte · Caméras · Personnage. Cartes/Alchimie appear when the GM enables them (`tab-config`), Documents when a file is granted, Carte when a map is shown, Caméras while a VDO room is known. Crafted potions and empty vials live in Alchimie only, never in the inventory. Soigner can target « Autre… » (an NPC, an animal): the roll carries `care` and the GM applies the die to a monster from the roll feed (`_careControl`).

GM tabs: Joueurs · Monstres · Carte · Jets · Cartes · Coffres · Alchimie · Fichiers · Musique · Messages · Notes.

**Coffres** (shared inventories: a ship's cargo and purse, a group chest; `specs/campaign_stashes.sql`). The GM owns the rows — create, rename, « Partagé » or not, delete — synced like its other lists; the contents (items, purse) change only through the definer function `stash_op()`, for the GM and the players alike, GM online or not: an op is a delta applied under a row lock (`applyStashOp` in `aria-shared.js` is the same rule, applied at once on screen by `sendStashOp`), and a quantity never goes below 0 (the op is refused). So `ENT.stash` reads `items` / `money` but never writes them (`ro: true`). Players read the shared ones with `stash_list(charId)` under their Inventaire, « Déposer » / « Prendre » move one unit between their inventory and a chest; after a change, `stash-changed` on `aria-damage` makes everyone reload.

**Vue de jeu** (`specs/2026-11-25-vue-de-jeu-design.md`, steps 1–7 coded; only the removal of `?ui=old` is left): `mountPlayUI()` moves the old page's nodes into new regions at load — tab bar → section rail, HP/karma/modifier → bottom bar (`#play-bar`), table thread → right column (`#play-side`) — so every id and handler is unchanged and `?ui=old` (`UI_OLD`) skips the move and shows the previous layout (also remembered per browser as `aria-ui` = 'old' by the Configuration switch `toggleUiOld()`; `?ui=new` / `?ui=old` win). Panes then go through the drawer layout in `aria-shared.js` (`ARIA.drawers` / `ARIA.stagePane` hooks): the stage (map, else cameras, else `#play-stage-empty`) fills the centre, the cameras go to the right column above the thread when the map holds the centre (`ARIA.sidePane`; `.main` is a grid and `.content` is `display:contents`, so the pane changes place by CSS only — never reparent it, its iframes would reload), and at most one drawer (`drawerPane`, `toggleDrawer` / `closeDrawer`, Esc) opens beside it — the stage starts after the drawer (`--drawer-w`), `.drawer-grip` drags its width, kept per pane (`aria-drawer-w`), and the right column folds (`.play-fold`, `aria-side-folded`); `openPanes` still lists what is on screen. The presence densities are off there (`presenceMode = 'play'`, not persisted). Pinned skills are `skill.pinned` on the character (★ in Compétences); with none, the bottom bar offers Parade/Esquive. The GM panel uses the same frame (`mountPlayRail` / `playMove` in `aria-shared.js`): its stage is the map, else Joueurs (which then moves to the right column above the roll feed); the bottom bar follows the monster selected by a click on its card (`selectMonster`, `renderGMPlayBar`): HP with damage/heal (`damageMonster` / `healMonster`, the one HP path), attacks as pins, and the hidden GM d100 + dice; the last roll shows above the bar (`#pb-gm-result`). On a tactical map, a click on a monster token selects it the same way, and a monster card dragged by its grip (⠿) onto the map becomes a hidden linked token (`_mapStageDrop`). `mountPlayRail` also binds `1`–`8` to the rail, plus the letters of `ARIA.keys` (`M` ruler, `F` follow the GM) and `ARIA.escape` (Esc drops a map tool before closing a drawer). Step 5: `mapView` measures (right-click drag, or the ruler tool), pings (long press, or the ping tool; GM Maj = recentre everyone) and reports its view; `makeMapFx` carries rulers and pings over `aria-map` (author = `msg.clientId`), the GM sends `view` for « Suivre le MJ », the overlay draws rulers and pings. The GM's map tools are a vertical toolbar (`_gmMapTools`, `setMapTool`); « Placer » opens `_placeMenu` (monsters, characters, free token `{ ref: null, free: true, name }`). Step 6, the manual fog of a tactical map: `map.fog = { base: 'dark' | 'clear', ops: [{ t: 'r' | 'h', pts }] }` replayed in order, published as `state.fogMask` (`state.fog` is the POI fog); `mapFog` / `fogVisible` in `aria-supabase.js` are the only rule and `visibleTokens()` drops what stands under it (one's own token excepted); drawn by `paintFog` (panels and overlay; the GM's outlines and walls by `_mapEdgeLayer`). Dynamic lighting (phase 5) needs a map with stored walls (`m.grid.geo`, generated or imported): `m.grid.light = { mode: 'jour' | 'nuit', cells, flip }` (GM toolbar « Éclairage », « Vision », door handles), published as `state.light` with the geometry file's URL; each receiver loads the file once (`lightGeometry`) and computes what its own tokens see (`lightView` / `lightSees` / `visionPolygon` in `aria-supabase.js`, the only rule; charId null = the whole table); `visibleTokens(state, charId, view)` drops what no one of ours sees; drawn by `paintLight` (panels and overlay), with the lamps' flicker by `mapAnim` (`aria-mapfx.js`) under it. Exploration memory: `exploreMemory(state, view, who)` keeps a half-cell bit raster per map / geometry version / epoch / viewer in localStorage (per browser), drawn dimmed by `paintLight`; the GM's « Oublier » raises `light.ex`. Step 7: every roll and card draw of the table is a card of `makeRollRow()` over the centre (`rollRow`, null under `?ui=old`; the player's own goes through `showOwnRoll()`, a card that leaves becomes a local `chat.note` line; the GM's own rolls never go there); GM top bar mini-player (`#tb-music-play` / `#tb-music-vol`) and ⚑ `#tb-flag` (`focusOldestMove`); a drawer open over the map folds the player's camera column into round portraits by CSS, with « Fil » (`mountFil`) floating the thread; the GM's ☀ spotlight is the Projecteur (`.cameras-grid.has-spot`); below 1280 px `mountPlayNarrow()` covers the page.

**Pop-out windows** (both panels, both layouts): any pane, and the thread column `#play-side`, can leave for a real browser window (another monitor) with `popOutPane(id)`: its node moves into a same-origin popup that the page keeps running (no second session), and « Ramener », closing the window or leaving the page puts it back (`popInPane`). Controls: ⧉ at the end of the tab bar and on split headers under `?ui=old`; round ⧉ on the drawer edge, the centre, the side column and the thread in the vue de jeu. The shims at the top of `aria-shared.js` keep moved nodes working: `getElementById` / `querySelector` / `activeElement` fall back to the popups, `document` listeners (and `window` key/pointer/`message` ones) are mirrored on each popup, `alert`/`confirm`/`prompt` open where the user is. A popped pane counts as gone (`_tabShown`, the stage hooks). Code that touches `document` otherwise must use the node's `ownerDocument`, and a modal opened from a pane goes through `carryTo(activeDoc(), …)`. Under `?ui=old`, a click on a split header then on another pane swaps the two (`swapPanes`).

Both re-enter the last character/campaign on load (`aria-last-character` / `aria-gm-last-campaign`, cleared by `switchCharacter()` / `switchCampaign()`). "← Seuil" (`goSeuil`) opens the campaign's Accueil; `ARIA` opens the selection screen. Under `?ui=old`, panes dock by drag only (split-pane engine in `aria-shared.js`).

A campaign's variant (`ariaType`: `ancient` médiéval / `contemporary`) is chosen when it is created — in the Hub form or the GM panel — and never changes: it picks the character template of whoever sits down, and the GM only lists characters of that variant.

---

## Conventions

- Each page = `.html` + `.css` + `.js`. Code both panels need lives once in `aria-shared.js` behind an `ARIA` hook or a factory option — never a `gm`-prefixed twin.
- Every page but the OBS overlay carries a CSP meta: `script-src 'self'` (no inline script, no CDN) on redesigned pages; the panels still allow `'unsafe-inline'` for their legacy `on*=` attributes. A new external script means a CSP change and a legal-page check.
- Build DOM with `el()` / `fill()` / `reconcile()`; data never becomes markup and generated markup has no inline `on*=`. The overlay is the exception (string-built, every field through `esc()`).
- Never detach or re-src a live camera iframe; never `innerHTML = ''` a container holding one. The one exception is the user popping the Caméras pane out to its own window (`popOutPane`), which reloads it once each way.
- Numeric inputs: `type="text" inputmode="numeric"` + `oninput` filter (`/[^0-9]/g`, or `/[^0-9-]/g` then `/(?!^)-/g` for a sign). No `type="number"`.
- Layout-shifting elements toggle `visibility`, not `display:none`.
- Colors through CSS variables only. Dark only. Redesign palette in `css/aria-tokens.css` (`--ember` player accent, `--violet` GM accent, `--text`, `--warm`, `--dim`, `--ok`, `--bad`); fonts Archivo (UI) and Cormorant Garamond (display).
- New personal data, recipient or third-party script → update the legal pages. No external trackers, fonts or embeds without a consent banner.
- A known limit left in code gets a `shortcut:` comment (older ones say `ponytail:`).
