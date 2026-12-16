// ═══════════════════════════════════════════
//  ARIA — SHARED RUNTIME
// ═══════════════════════════════════════════
// Loaded before aria-player.js / aria-gm.js on their respective pages. It holds
// everything the two panels had byte-identical copies of: the DOM builder, the
// split-pane engine, the music transport, the save-key gateway, the card deck and
// the small utilities. Only ONE panel script ever shares a page with this file, so
// a name declared here must not also be declared in either panel.
//
// Per-panel differences go through the ARIA object below rather than through a
// forked copy of the function. Each panel calls ARIA.configure() near the top of
// its own file, before anything here is invoked.

// ═══════════════════════════════════════════
//  PANEL HOOKS
// ═══════════════════════════════════════════
const ARIA = {
    role:        'player',            // 'player' | 'gm' — the saves table's type column
    tag:         'ARIA',              // console log prefix
    splitKey:    'aria-split-layout', // localStorage key for the pane layout
    defaultPane: 'tab-skills',        // pane to fall back to when none are open
    joinCode:    () => '',            // active campaign join code, for channel scoping
    overlayId:   () => '',            // 'player_{charId}' | 'gm_{campaignId}', for the overlay route
    syncAll:     async () => {},      // full push of local data to Supabase
    clearLocal:  () => {},            // drop this save key's local data on key switch
    afterRestore: () => {},           // re-enter the last character/campaign on load
    onMusicPhase: () => {},           // ('start'|'faded', track) — refresh panel music UI
    configure(opts) { Object.assign(ARIA, opts); initSplitState(); },
};

// ═══════════════════════════════════════════
//  POP-OUT WINDOWS — page-level shims
// ═══════════════════════════════════════════
// Any pane (and the right-column thread) can leave the page for a real browser window,
// e.g. on another monitor (popOutPane, further down). The pane's own node moves into a
// same-origin popup and THIS page keeps running it: handlers, state, Ably and Supabase
// syncs are untouched, there is no second session. What makes a moved node work is
// here, installed before the panels register anything:
//  - lookups: document.getElementById / querySelector fall back to the popups.
//  - document.activeElement answers for the focused popup, so a render that spares
//    the field being typed in still spares it there.
//  - listeners added to `document` (and to `window` for keys, pointer and iframe
//    messages) are mirrored on every popup's document/window, so outside-click
//    closers, drags, shortcuts and the VDO iframes' postMessage keep working.
//  - alert / confirm / prompt open in the window the user is working in.
// Code that acts on `document` itself in another way (execCommand, a full-screen
// shield appended to document.body, a modal opened from a pane) must use the node's
// ownerDocument or carryTo() — see makeNotes, attachCamResize, the modals.
// shortcut: document.querySelectorAll is not extended (the layout engine relies on it
// to leave popped panes alone); a pane that needs it must query its own root.
const _popWins = new Map();            // pane id → { win, ph, pane }
const _hasDom = typeof Document !== 'undefined';   // false under the node self-check
const _docGetById = _hasDom ? Document.prototype.getElementById : null;
const _docQuery = _hasDom ? Document.prototype.querySelector : null;
const _docAdd = _hasDom ? EventTarget.prototype.addEventListener : null;
const _docRemove = _hasDom ? EventTarget.prototype.removeEventListener : null;
const _mirrored = [];                  // [target 'doc' | 'win', type, fn, opts]
const _WIN_MIRROR = new Set(['keydown', 'keyup', 'message', 'mousemove', 'mouseup', 'pointermove', 'pointerup']);
let _activeDoc = null;                 // document of the last pointer/key action (null = this page)
function _popDocs() { return [..._popWins.values()].filter(r => !r.win.closed).map(r => r.win.document); }
function isPoppedOut(id) { return _popWins.has(id); }
// The document the user is working in: the focused popup, else the last one acted in.
function activeDoc() {
    if (!_hasDom) return null;
    for (const d of _popDocs()) if (d.hasFocus()) return d;
    return _activeDoc && _popDocs().includes(_activeDoc) ? _activeDoc : document;
}
if (_hasDom) {
    document.getElementById = function (id) {
        const n = _docGetById.call(this, id);
        if (n || !_popWins.size) return n;
        for (const d of _popDocs()) { const m = _docGetById.call(d, id); if (m) return m; }
        return null;
    };
    document.querySelector = function (sel) {
        const n = _docQuery.call(this, sel);
        if (n || !_popWins.size) return n;
        for (const d of _popDocs()) { const m = _docQuery.call(d, sel); if (m) return m; }
        return null;
    };
    const activeGet = Object.getOwnPropertyDescriptor(Document.prototype, 'activeElement').get;
    Object.defineProperty(document, 'activeElement', { configurable: true, get() {
        for (const d of _popDocs()) if (d.hasFocus()) return activeGet.call(d);
        return activeGet.call(document);
    } });
    document.addEventListener = function (type, fn, opts) {
        _mirrored.push(['doc', type, fn, opts]);
        for (const d of _popDocs()) _docAdd.call(d, type, fn, opts);
        return _docAdd.call(this, type, fn, opts);
    };
    document.removeEventListener = function (type, fn, opts) {
        const i = _mirrored.findIndex(m => m[0] === 'doc' && m[1] === type && m[2] === fn);
        if (i >= 0) _mirrored.splice(i, 1);
        for (const d of _popDocs()) _docRemove.call(d, type, fn, opts);
        return _docRemove.call(this, type, fn, opts);
    };
    window.addEventListener = function (type, fn, opts) {
        if (_WIN_MIRROR.has(type)) {
            _mirrored.push(['win', type, fn, opts]);
            for (const d of _popDocs()) _docAdd.call(d.defaultView, type, fn, opts);
        }
        return _docAdd.call(this, type, fn, opts);
    };
    window.removeEventListener = function (type, fn, opts) {
        const i = _mirrored.findIndex(m => m[0] === 'win' && m[1] === type && m[2] === fn);
        if (i >= 0) _mirrored.splice(i, 1);
        for (const d of _popDocs()) _docRemove.call(d.defaultView, type, fn, opts);
        return _docRemove.call(this, type, fn, opts);
    };
    for (const k of ['alert', 'confirm', 'prompt']) {
        const own = window[k].bind(window);
        window[k] = (...a) => { const d = activeDoc(); return d && d !== document ? d.defaultView[k](...a) : own(...a); };
    }
    const mark = e => { _activeDoc = e.target?.ownerDocument || e.target; };
    document.addEventListener('pointerdown', mark, true);
    document.addEventListener('keydown', mark, true);
}
// Hang every mirrored listener on a new popup.
function _popMirror(win) {
    for (const [t, type, fn, opts] of _mirrored) _docAdd.call(t === 'doc' ? win.document : win, type, fn, opts);
}

// ═══════════════════════════════════════════
//  UTILITIES
// ═══════════════════════════════════════════
// There is deliberately no _escHtml / _escJs here.
//
// Both panels used to carry a copy of each, applied at ~70 call sites, plus the rule
// that _escJs output must be wrapped in _escHtml because the HTML parser decodes an
// attribute before the JS engine sees it. All of that existed because data was being
// concatenated into markup and then into inline handler source. Nothing does that any
// more: every render builds elements with el(), where a value assigned to textContent
// is text and a function assigned to onclick is a reference. If you find yourself
// reaching for an escape helper, you are about to reintroduce the thing it defends
// against — build the node instead.

// Allow only http(s) URLs from remote-controlled records. File grants travel over
// Ably and file rows live in Supabase — a javascript: URL assigned to iframe.src
// would execute in this origin.
// A shared file's URL, or '' — only files in this project's own public storage. File
// grants travel over Ably, so the URL is a claim: a javascript: one would run in this
// origin, and any other https one would put an arbitrary page in the viewer under
// the campaign's name (phishing). Every real one comes from uploadFileToSupabase().
function _fileUrl(u) {
    const s = String(u ?? '').trim();
    return s.startsWith(SUPABASE_URL + '/storage/v1/object/public/') && !/[\s"'<>]/.test(s) ? s : '';
}

// Coerce a remote-supplied value to a finite number, or null. Presence payloads are
// remote-controlled (anyone with the Ably key can publish), and these land in
// arithmetic and in element sizing.
// A character's armor value, for damage reduction. `valeur` is the field, but sheets
// saved before the Armure input parsed "Cuir 3" hold valeur 0 with the number left in
// the name — fall back to a trailing number there. Also coerces a string valeur.
function armorValue(c) {
    const p = (c && c.protection) || {};
    const v = parseInt(p.valeur, 10);
    if (v > 0) return v;
    const m = String(p.nom || '').match(/(\d+)\s*$/);
    return m ? +m[1] : 0;
}
function _finiteNum(v) { if (v === null || v === undefined || v === '') return null; const n = +v; return Number.isFinite(n) ? n : null; }

// Shape check for remote-supplied ids. They key Maps and dataset attributes; a
// value of the wrong shape is a malformed message, not an escaping problem.
function _isIdToken(v) { return /^[A-Za-z0-9_-]{1,64}$/.test(String(v)); }

// _nowISO() lives in aria-supabase.js — it is part of the persistence layer and
// that file loads first on every page, including the two that have no shared.js.

// Id for a locally created record. crypto.randomUUID needs a secure context, so
// file:// falls back to timestamp + random. This expression was pasted inline
// thirteen times across the two panels — nine of them in aria-gm.js alone, one of
// which sat below that file's own _uid() helper.
function uid() {
    return crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
}

// A random 8-character campaign join code, avoiding any in `used`. The alphabet drops I, O, 0 and 1 — the code
// gets read aloud and typed by hand. The code is the invitation: 32^8 ≈ 10^12 and a
// CSPRNG keep it from being guessed through join_code_taken / hub_campaign_by_code.
function generateJoinCode(used = new Set()) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let attempt = 0; attempt < 50; attempt++) {
        // 256 is a multiple of 32, so `% 32` is unbiased
        code = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => chars[b % chars.length]).join('');
        if (!used.has(code)) return code;
    }
    return code;
}

// A code nobody is using — ours or anyone else's. The database is the only place
// that knows the second half of that question, since RLS hides other accounts'
// campaigns, and a shared code means two tables on the same Ably channels.
//
// Falls back to a locally-unique code after a few refusals: the unique constraint
// on campaigns.join_code is the real guarantee, and refusing to create a campaign
// because Supabase is unreachable would be a worse failure than a duplicate that
// cannot actually be stored.
// `used` holds the codes the caller already knows of (the GM's own campaigns).
async function freeJoinCode(used = new Set()) {
    used = new Set(used);
    for (let attempt = 0; attempt < 8; attempt++) {
        const code = generateJoinCode(used);
        if (!await sbJoinCodeTaken(code)) return code;
        used.add(code);
    }
    console.warn('freeJoinCode: aucune réponse exploitable, code local retenu');
    return generateJoinCode(used);
}

// Blank character sheets, one per ARIA variant. The player panel creates from them
// and back-fills skills a template gained later; the Hub creates from them when a
// player joins a table.
const DEFAULT_CHAR_ANCIENT = {
    name: "", class: "", ariaType: 'ancient',
    stats: { FOR: 0, DEX: 0, END: 0, INT: 0, CHA: 0, PV: 0 },
    physical: { age: "", taille: "", poids: "", yeux: "", cheveux: "", signes: "", histoire: "" },
    inventory: [], weapons: [{ nom: '', degats: '' }, { nom: '', degats: '' }, { nom: '', degats: '' }],
    protection: { nom: '', valeur: 0 },
    skills: [
        { name: "Artisanat, construire", link: "DEX/INT", pct: 0 },
        { name: "Combat rapproché",      link: "FOR/DEX", pct: 0 },
        { name: "Combat à distance",     link: "FOR/DEX", pct: 0 },
        { name: "Connaissance de la nature", link: "DEX/INT", pct: 0 },
        { name: "Connaissance des secrets",  link: "INT/CHA", pct: 0 },
        { name: "Courir, sauter",        link: "DEX/END", pct: 0 },
        { name: "Discrétion",            link: "DEX/CHA", pct: 0 },
        { name: "Droit",                 link: "INT/CHA", pct: 0 },
        { name: "Esquiver",              link: "DEX/INT", pct: 0 },
        { name: "Intimider",             link: "FOR/CHA", pct: 0 },
        { name: "Lire, écrire",          link: "INT/CHA", pct: 0 },
        { name: "Mentir, convaincre",    link: "INT/CHA", pct: 0 },
        { name: "Perception",            link: "INT/CHA", pct: 0 },
        { name: "Piloter",               link: "DEX/END", pct: 0 },
        { name: "Psychologie",           link: "END/INT", pct: 0 },
        { name: "Réflexes",              link: "DEX/INT", pct: 0 },
        { name: "Serrures et pièges",    link: "DEX/END", pct: 0 },
        { name: "Soigner",               link: "INT/CHA", pct: 0 },
        { name: "Survie",                link: "END/INT", pct: 0 },
        { name: "Voler",                 link: "DEX/INT", pct: 0 },
    ],
    specials: [], campaignKey: '',
    money: { couronne: 0, orbe: 0, sceptre: 0, sou: 0 },
    vials: 0, potionRecipes: [], potions: [], substances: [], karma: 0,
};

const DEFAULT_CHAR_CONTEMPORARY = {
    name: "", class: "", ariaType: 'contemporary',
    stats: { PV: 0 },
    physical: { age: "", taille: "", poids: "", yeux: "", cheveux: "", signes: "", histoire: "" },
    inventory: [], weapons: [{ nom: '', degats: '' }, { nom: '', degats: '' }, { nom: '', degats: '' }],
    protection: { nom: '', valeur: 0 },
    skills: [
        { name: "Courir, sauter",          link: "", pct: 0 },
        { name: "Discrétion",              link: "", pct: 0 },
        { name: "Intimider",               link: "", pct: 0 },
        { name: "Mentir, convaincre",      link: "", pct: 0 },
        { name: "Perception",              link: "", pct: 0 },
        { name: "Psychologie",             link: "", pct: 0 },
        { name: "Réflexes",               link: "", pct: 0 },
        { name: "Soigner",                 link: "", pct: 0 },
        { name: "Armes à feu",             link: "", pct: 0 },
        { name: "Bidouiller",              link: "", pct: 0 },
        { name: "Conduire un véhicule",    link: "", pct: 0 },
        { name: "Connaissance de la ville",link: "", pct: 0 },
        { name: "Être sympathique",        link: "", pct: 0 },
        { name: "Intuition",               link: "", pct: 0 },
        { name: "Médecine légale",         link: "", pct: 0 },
        { name: "Relations louches",       link: "", pct: 0 },
        { name: "Relations respectables",  link: "", pct: 0 },
        { name: "Tabasser",                link: "", pct: 0 },
    ],
    specials: [], campaignKey: '',
    money: { francs: 0 },
    vials: 0, potionRecipes: [], potions: [], substances: [], karma: 0,
};

// Promise that resolves after ms milliseconds.
function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

// Does one roll entry pass the Succès / Échec / Critique / Dés pill filter? An empty
// filter set passes everything, and Succès / Échec include their critical variants —
// which is what the pill labels promise.
//
// Both panels show the same five pills, and each used to carry its own predicate.
// They had drifted: the GM's ended in `rollFilter.has(type)`, so a critical success
// was hidden while the "Succès" pill was lit, and a critical failure while "Échec"
// was. One definition, so the pills cannot mean two things again.
function rollPassesFilter(entry, filter) {
    if (!filter.size) return true;
    if (entry.threshold === null) return filter.has('die');
    const type = rollType(entry.roll, entry.threshold);
    if (filter.has('crit')    && (type === 'crit-success' || type === 'crit-fail')) return true;
    if (filter.has('success') && (type === 'success'      || type === 'crit-success')) return true;
    if (filter.has('fail')    && (type === 'fail'         || type === 'crit-fail')) return true;
    return false;
}

// ── Dice formulas ─────────────────────────────────────────────────────────────
// Split a formula ("2d6+2", "1d8-1", "3d4", "5") into signed terms, for
// rollDiceFormula. The grammar used to be written out once per panel and the two
// copies had already drifted on the empty case.
function _diceTerms(formula) {
    const expr = String(formula ?? '').replace(/\s+/g, '').toLowerCase();
    if (!expr) return [];
    return expr.split(/(?=[+-])/).filter(Boolean).map(token => {
        const sign = token[0] === '-' ? -1 : 1;
        const raw  = token.replace(/^[+-]/, '');
        const m    = raw.match(/^(\d+)d(\d+)$/);
        return m ? { sign, count: +m[1], sides: +m[2] } : { sign, flat: parseInt(raw) };
    });
}

// Evaluate a dice formula locally. `breakdown` shows each dice term's individual
// rolls, e.g. "[3+5] +2".
function rollDiceFormula(formula) {
    let total = 0;
    const parts = [];
    for (const t of _diceTerms(formula)) {
        const lead = t.sign < 0 ? '−' : parts.length ? '+' : '';
        if (t.sides) {
            const rolls = Array.from({ length: t.count }, () => 1 + Math.floor(Math.random() * t.sides));
            total += t.sign * rolls.reduce((a, b) => a + b, 0);
            parts.push(`${lead}[${rolls.join('+')}]`);
        } else if (!isNaN(t.flat)) {
            total += t.sign * t.flat;
            parts.push(`${lead}${t.flat}`);
        }
    }
    return { total, breakdown: parts.join(' ') };
}

// Scope a channel name to the active campaign. An empty join code falls back to the
// bare global channel (backward compatible; unlinked players).
function campaignChannel(base) {
    const t = (ARIA.joinCode() || '').trim().toUpperCase();
    return t ? `${base}-${t}` : base;
}

// ═══════════════════════════════════════════
//  DOM BUILDER
// ═══════════════════════════════════════════
// el('button', { className:'pc-btn', textContent:'☀', onclick: () => f(id) }, child)
//
// This exists so that data never becomes markup. textContent cannot be XSSed, and a
// function assigned to onclick is a reference rather than a source string, so ids do
// not have to survive a trip through the HTML parser and then the JS parser. That
// removes the whole escape-then-escape-again discipline the string templates needed,
// along with the CSS.escape on the selectors used to find those nodes again — hold
// the element instead of looking it up.
//
// props are assigned directly onto the element, so anything the DOM exposes works:
// className, textContent, id, title, src, onclick, value, placeholder. Two keys get
// special handling: `style` and `dataset` take an object, and `class` is accepted as
// an alias for className. Children may be nodes, strings, or any falsy value (skipped —
// 0 included, so `arr.length && el(...)` cannot leak a stray "0"; use String(n) for a
// numeric child), which makes conditional children read as `cond && el(...)`.
function el(tag, props = null, ...kids) {
    const n = document.createElement(tag);
    if (props) {
        for (const [k, v] of Object.entries(props)) {
            if (v === null || v === undefined) continue;
            if (k === 'style' || k === 'dataset') Object.assign(n[k], v);
            else if (k === 'class') n.className = v;
            else n[k] = v;
        }
    }
    append(n, kids);
    return n;
}

// Append children to a node, flattening arrays and skipping falsy values.
function append(parent, kids) {
    for (const k of kids) {
        if (!k) continue;
        if (Array.isArray(k)) append(parent, k);
        else parent.append(k);
    }
    return parent;
}

// Replace a node's children in one shot. The DOM equivalent of `innerHTML = ...`,
// without the parse step — and without detaching anything that was already correct
// when used through the keyed reconciler below.
function fill(node, ...kids) {
    if (!node) return node;
    node.replaceChildren();
    append(node, kids);
    return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

// Zones are <polygon>s in a viewBox of 0–100 on both axes, which is exactly the percentage
// coordinate system the pins already use. Hover, outline and fill are native CSS — no
// collision maths, no canvas. The reveal is a transition on fill and opacity.
//
// el() cannot build this: document.createElement('svg') makes an HTML element that never
// renders as a graphic — SVG needs createElementNS. This is the one layer hand-rolled for
// that reason; the rest of the panel DOM still goes through el().
//
// Same JS on both panels — it's the CSS (.zone-known / .zone-fog) that tells the MJ's
// see-through fog from the player's opaque black. aria-overlay.js does not load this file
// and builds its own string-based equivalent (_owZones) — that is a different rendering
// model, not a duplicate of this one.
//
// `vb` is the coordinate space ({ w, h }): 100×100 — percentages — unless a map says
// otherwise; the tactical maps to come work in image pixels.
function _mapZoneLayer(clear, fog, vb = { w: 100, h: 100 }) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'map-zones');
    svg.setAttribute('viewBox', `0 0 ${vb.w} ${vb.h}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    // Soft edges for the fog: a black polygon with a hard border reads as a hole cut in
    // the picture. The blur is in viewBox units, so it stays ~0.6% of the map whatever
    // the display size; the region is widened so the blur is not clipped at the bbox.
    const defs = document.createElementNS(SVG_NS, 'defs');
    const filter = document.createElementNS(SVG_NS, 'filter');
    filter.setAttribute('id', 'map-soft');
    ['x', 'y'].forEach(k => filter.setAttribute(k, '-10%'));
    ['width', 'height'].forEach(k => filter.setAttribute(k, '120%'));
    const blur = document.createElementNS(SVG_NS, 'feGaussianBlur');
    blur.setAttribute('stdDeviation', String(Math.max(vb.w, vb.h) * .006));
    filter.appendChild(blur); defs.appendChild(filter); svg.appendChild(defs);
    const add = (z, cls) => {
        // z.zone is remote-controlled: it arrives over Ably ('aria-map' / 'state') with no
        // validation, so anyone holding the Ably key can publish garbage in its place. An
        // uncaught throw here would abort el()'s argument evaluation and take down the whole
        // renderMapTab() — a malformed zone must be silently skipped, never trusted.
        if (!Array.isArray(z.zone) || z.zone.length < 3) return;
        const pts = z.zone.filter(v => Array.isArray(v) && v.length === 2)
            .map(([x, y]) => `${Number(x) || 0},${Number(y) || 0}`);
        if (pts.length < 3) return;
        const poly = document.createElementNS(SVG_NS, 'polygon');
        poly.setAttribute('points', pts.join(' '));
        poly.setAttribute('class', cls);
        // Without this the stroke thickness distorts the moment the map changes size —
        // and it changes size constantly in the pane engine.
        poly.setAttribute('vector-effect', 'non-scaling-stroke');
        svg.appendChild(poly);
    };
    clear.forEach(z => add(z, 'zone-known'));
    fog.forEach(z => add(z, 'zone-fog'));
    return svg;
}

// ═══════════════════════════════════════════
//  MAP VIEW — one renderer for the GM tab and the player tab
// ═══════════════════════════════════════════
// The map used to be rebuilt wholesale by fill() on every change, in two hand-written
// copies: the <img> (up to 20 MB) was destroyed and re-decoded on every pin drop, and on
// the player's side on every state received; the GM's open card lost its caret whenever a
// player asked to move. Here the DOM is built once per container and then updated:
//   - the image is kept, its src only re-assigned when it differs;
//   - pins go through reconcile();
//   - the card is created once per POI and updated in place by the caller, who must
//     leave alone an input that has the focus;
//   - zones are rebuilt, they hold nothing focusable.
// Zoom and pan live here too: a transform on .map-world, so the percentage coordinates
// stay right (getBoundingClientRect() includes the transform). The card is a sibling of
// the zoomed layer, not a child — a transformed ancestor would scale it and trap it.
//
// The view assumes nothing about its container: it fills whatever box it is given.
//
// opts: { imageUrl, alt, vb?, title, kicker, empty,
//         grid: mapGrid(map) | null, zones: [clear, fog], extra: [nodes],
//         pins: [{ id, x, y, name, cls, tokens: [{ name, cls }] }],
//         tokens: [{ id, x, y, size, ini, name, cls, hp, markers: [glyph], draggable }],
//         card: { key, x, y, create(), update(node) } | null,
//         onBackground(e, {x, y} | null), onPinDown(e, id), onTokenClick(id), onTokenDrop(id, x, y),
//         center: {x, y} | null (the ◎ button), follow: { on, toggle() } | null (the « Suivre le MJ » chip),
//         ruler: { on, toggle() } | null (the measuring button), rulerCls,
//         tool: 'ruler' | 'ping' | 'rect' | null, sideTools: [nodes] (the GM's vertical toolbar),
//         fog: mapFog(map) | null, fogSee (the GM sees through it), onRect({x, y}, {x, y}),
//         light: lightView() | null, lightSee (the GM sees through it), lightWalls: [[ax, ay, bx, by]],
//         explored: exploreMemory() | null,
//         onRuler([[x,y],[x,y]] | null), onPing({x, y}, shift), onViewChange({x, y, k}, byUser) }
//
// Measuring: a right-click drag always measures; with tool 'ruler' a left drag does too.
// Pinging: a long press (500 ms, held still) anywhere, tokens included; with tool 'ping' a
// plain click. The panel publishes both (makeMapFx) — the view only draws the local ruler.
function mapView(container, opts) {
    if (!container) return;
    if (!opts.imageUrl) {
        container._mapView = null;
        fill(container, el('div', { className: 'map-empty', textContent: opts.empty || '' }));
        return;
    }
    let v = container._mapView;
    if (!v || v.root.parentNode !== container) v = container._mapView = _mapViewBuild(container);
    v.opts = opts;
    const vb = opts.vb || { w: 100, h: 100 };

    // The URL arrives over Ably on the player's side: only our own public storage.
    const url = _fileUrl(opts.imageUrl);
    if (v.url !== url) { v.url = url; _mapViewPicture(v, url); _mapViewFit(v); }
    v.img.alt = opts.alt || '';
    v.title.textContent = opts.title || '';
    v.kicker.textContent = opts.kicker || '';

    // A state arrives on every token move: a layer is only rebuilt when what it draws changed.
    _mapLayer(v, 'grid', [opts.grid, vb], () => _mapGridLayer(opts.grid, vb));
    _mapLayer(v, 'zones', [opts.zones, vb], () => _mapZoneLayer(opts.zones?.[0] || [], opts.zones?.[1] || [], vb));
    v.fog.style.display = opts.fog ? '' : 'none';
    v.fog.classList.toggle('see', !!opts.fogSee);
    if (opts.fog) paintFog(v.fog, opts.fog, vb, !!opts.fogSee);
    v.light.style.display = opts.light ? '' : 'none';
    v.light.classList.toggle('see', !!opts.lightSee);
    if (opts.light) paintLight(v.light, opts.light, vb, opts.explored);
    mapAnim(v.anim, opts.light, vb);
    const fogEdges = opts.fog && opts.fogSee ? opts.fog.ops.filter(o => o.t === 'r').map(o => o.pts) : null;
    const walls = opts.light && opts.lightSee && opts.lightWalls || null;
    _mapLayer(v, 'edges', [fogEdges, walls, vb], () => _mapEdgeLayer(fogEdges, walls, vb));
    fill(v.extra, ...(opts.extra || []));
    reconcile(v.pins, (opts.pins || []).map(p => [p.id, p]),
        id => el('div', { onpointerdown: e => v.opts.onPinDown?.(e, id) },
            el('span', { className: 'map-pin-dot' }),
            el('span', { className: 'map-pin-label' }),
            el('div', { className: 'map-tokens' })),
        (node, p) => {
            node.className = 'map-pin' + (p.cls ? ' ' + p.cls : '');
            node.style.left = (Number(p.x) || 0) / vb.w * 100 + '%';
            node.style.top  = (Number(p.y) || 0) / vb.h * 100 + '%';
            node.children[1].textContent = p.name || '';
            // A disc with the initial, and the name beside it: who is where must read
            // without a gesture.
            fill(node.children[2], (p.tokens || []).map(t =>
                el('span', { className: 'map-token' + (t.cls ? ' ' + t.cls : '') },
                    el('b', { className: 'map-token-ini', textContent: (t.name || '?').trim().charAt(0).toUpperCase() }),
                    el('span', { className: 'map-token-name', textContent: t.name }))));
        });

    // Tokens are map objects: they scale with the zoom (a 2-cell token covers two cells at
    // any zoom); only their name label is held at a constant size, in CSS.
    const cell = opts.grid?.cell || vb.w / 30;
    reconcile(v.toks, (opts.tokens || []).map(t => [t.id, t]),
        id => el('div', { onpointerdown: e => _mapViewTokenDown(v, e, id) },
            el('b', { className: 'map-tok-ini' }),
            el('div', { className: 'map-tok-hp' }, el('i')),
            el('div', { className: 'map-tok-marks' }),
            el('div', { className: 'map-tok-name' })),
        (node, t) => {
            const size = Math.max(1, Math.min(4, Number(t.size) || 1));
            node.className = 'map-tok' + (t.cls ? ' ' + t.cls : '') + (t.draggable ? ' draggable' : '');
            _mapViewPlaceToken(node, t.x, t.y, size, cell, vb);
            node.children[0].textContent = t.ini || '';
            const hp = t.hp == null ? null : Math.max(0, Math.min(1, +t.hp || 0));
            node.children[1].style.display = hp == null ? 'none' : '';
            node.children[1].firstChild.style.width = (hp ?? 0) * 100 + '%';
            node.children[1].dataset.level = hp == null ? '' : hp <= 0 ? 'dead' : hp > .6 ? 'ok' : hp > .3 ? 'mid' : 'low';
            node.children[2].textContent = (t.markers || []).join('');
            // Out of the fight: greyed and crossed in CSS, said in words under the disc.
            node.children[3].textContent = (t.name || '') + (hp === 0 ? ' · hors de combat' : '');
            // Lost HP since the last render: a short flash (the class is reset so a second
            // hit replays it).
            if (hp != null && node._hp != null && hp < node._hp) {
                node.classList.remove('hit'); void node.offsetWidth; node.classList.add('hit');
            }
            node._hp = hp;
        });
    v.centerBtn.style.display = opts.center ? '' : 'none';
    v.rulerBtn.style.display = opts.ruler ? '' : 'none';
    v.rulerBtn.classList.toggle('on', !!opts.ruler?.on);
    v.followBtn.style.display = opts.follow ? '' : 'none';
    v.followBtn.classList.toggle('on', !!opts.follow?.on);
    fill(v.side, ...(opts.sideTools || []));
    v.side.style.display = opts.sideTools?.length ? '' : 'none';
    v.root.classList.toggle('tool-ruler', opts.tool === 'ruler');
    v.root.classList.toggle('tool-ping', opts.tool === 'ping');
    v.root.classList.toggle('tool-rect', opts.tool === 'rect');

    const c = opts.card;
    if (!c) { v.card?.remove(); v.card = null; v.cardKey = null; v.cardAt = null; }
    else {
        if (v.cardKey !== c.key || !v.card?.isConnected) {
            v.card?.remove();
            v.card = c.create();
            v.cardKey = c.key;
            v.root.append(v.card);
        }
        c.update?.(v.card);
        v.cardAt = { x: (Number(c.x) || 0) / vb.w * 100, y: (Number(c.y) || 0) / vb.h * 100 };
    }
    _mapViewPlaceCard(v);
}

// The picture, behind its small preview while it loads and decodes: swapped in one go, so
// the first pan never waits on a decode.
function _mapViewPicture(v, url) {
    const show = (src, preview) => { v.img.classList.toggle('preview', preview); v.img.setAttribute('src', src); };
    const mini = mapPreviewUrl(url);
    if (!mini) { show(url, false); return; }
    show(mini, true);
    const full = new Image();
    full.src = url;
    full.decode().catch(() => {}).then(() => { if (v.url === url) show(url, false); });
}

// The card node of a container's view, or null.
function mapViewCard(container) { return container?._mapView?.card || null; }

function _mapViewBuild(container) {
    const v = { k: 1, tx: 0, ty: 0, card: null, cardKey: null, cardAt: null, opts: {} };
    v.img = el('img', { className: 'aria-map', draggable: false });
    v.zones = document.createElementNS(SVG_NS, 'svg');
    v.fog = el('canvas', { className: 'map-fog' });
    v.light = el('canvas', { className: 'map-light' });
    v.anim = el('canvas', { className: 'map-anim' });
    v.edges = document.createElementNS(SVG_NS, 'svg');
    v.grid = document.createElementNS(SVG_NS, 'svg');
    v.extra = el('div', { className: 'map-extra' });
    v.pins = el('div', { className: 'map-pins' });
    v.toks = el('div', { className: 'map-toks' });
    v.measure = el('div', { className: 'map-measure' });
    // Rulers and pings, ours and everyone else's. Keyed nodes: one ruler per author.
    v.fx = el('div', { className: 'map-fx' });
    v.frame = el('div', { className: 'aria-frame', id: 'map-frame' }, v.img, v.anim, v.grid, v.zones, v.fog, v.light, v.edges, v.extra, v.toks, v.pins, v.measure, v.fx);
    v.frame.style.setProperty('--map-grain', _mapGrain());
    v.world = el('div', { className: 'map-world' }, v.frame);
    v.viewport = el('div', { className: 'map-viewport' }, v.world);
    v.title = el('div', { className: 'map-cart-title' });
    v.kicker = el('div', { className: 'map-cart-kicker' });
    const zoomBtn = (label, title, fn) => el('button', { className: 'map-zoom-btn', textContent: label, title, onclick: fn });
    v.side = el('div', { className: 'map-side-tools' });
    v.root = el('div', { className: 'map-view' },
        v.viewport,
        el('div', { className: 'map-cartouche' }, v.title, v.kicker),
        v.side,
        el('div', { className: 'map-zoom' },
            v.followBtn = el('button', { className: 'map-follow', textContent: 'Suivre le MJ', title: 'Suivre la vue du MJ (F)',
                onclick: () => v.opts.follow?.toggle() }),
            zoomBtn('+', 'Zoomer', () => _mapViewZoomAt(v, 1.4, undefined, undefined, true)),
            zoomBtn('−', 'Dézoomer', () => _mapViewZoomAt(v, 1 / 1.4, undefined, undefined, true)),
            zoomBtn('⤢', 'Ajuster', () => _mapViewFit(v, true)),
            v.centerBtn = zoomBtn('◎', 'Recentrer sur mon jeton', () => v.opts.center && _mapViewCenter(v, v.opts.center, true)),
            v.rulerBtn = zoomBtn('⟷', 'Mesurer (M) · clic droit-glisser mesure aussi', () => v.opts.ruler?.toggle())));
    fill(container, v.root);
    v.img.addEventListener('load', () => {
        v.img.style.setProperty('--ar', v.img.naturalWidth / v.img.naturalHeight);
        _mapViewPlaceCard(v);
        if (v.pendingView) mapViewSetView(container, v.pendingView);
    });

    // Wheel zooms around the cursor. Not passive, or preventDefault() is ignored and the
    // pane scrolls as well.
    v.viewport.addEventListener('wheel', e => {
        e.preventDefault();
        _mapViewZoomAt(v, e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY, true);
    }, { passive: false });
    // The right button measures; its menu would cover the ruler.
    v.viewport.addEventListener('contextmenu', e => e.preventDefault());

    // A press on the background pans once it travels past a few pixels; otherwise it is a
    // click, handed to the panel. Pins and zone vertices have their own handlers.
    v.viewport.addEventListener('pointerdown', e => {
        if (e.button === 2) { _mapViewRulerDrag(v, e); return; }
        if (e.button !== 0 || e.target.closest('.map-pin, .zone-vertex, .map-tok')) return;
        if (v.opts.tool === 'ruler') { _mapViewRulerDrag(v, e); return; }
        if (v.opts.tool === 'rect') { _mapViewRectDrag(v, e); return; }
        const x0 = e.clientX, y0 = e.clientY, tx0 = v.tx, ty0 = v.ty;
        let panning = false;
        // Held still for 500 ms: a ping, and the release is not a click.
        let pinged = false;
        const long = setTimeout(() => { pinged = true; _mapViewPingAt(v, e); }, 500);
        v.viewport.setPointerCapture(e.pointerId);
        const move = ev => {
            if (!panning && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
            clearTimeout(long);
            if (pinged) return;
            panning = true;
            v.viewport.classList.add('panning');
            v.tx = tx0 + ev.clientX - x0; v.ty = ty0 + ev.clientY - y0;
            _mapViewApply(v, true);
        };
        const end = ev => {
            v.viewport.removeEventListener('pointermove', move);
            v.viewport.removeEventListener('pointerup', end);
            v.viewport.removeEventListener('pointercancel', end);
            v.viewport.classList.remove('panning');
            clearTimeout(long);
            if (pinged || panning || ev.type === 'pointercancel' || !v.frame.isConnected) return;
            if (v.opts.tool === 'ping') { _mapViewPingAt(v, ev); return; }
            // A press that never left the spot is a click. Outside the picture the panel
            // gets null coordinates: it closes what is open and places nothing.
            const r = v.frame.getBoundingClientRect();
            const inside = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
            const vb = v.opts.vb || { w: 100, h: 100 };
            v.opts.onBackground?.(ev, inside ? {
                x: (ev.clientX - r.left) / r.width * vb.w,
                y: (ev.clientY - r.top) / r.height * vb.h } : null);
        };
        v.viewport.addEventListener('pointermove', move);
        v.viewport.addEventListener('pointerup', end);
        v.viewport.addEventListener('pointercancel', end);
    });
    // The pane engine resizes the box all the time; the card follows its pin.
    new ResizeObserver(() => _mapViewPlaceCard(v)).observe(v.viewport);
    return v;
}

// `byUser`: the change came from a hand on the map (wheel, drag, a button) — which is
// what stops « Suivre le MJ » — and not from a view applied by the code.
// Film grain over every map: one small tile of noise, made once.
let _mapGrainUrl = null;
function _mapGrain() {
    if (_mapGrainUrl) return _mapGrainUrl;
    const c = el('canvas', { width: 128, height: 128 }), x = c.getContext('2d'), d = x.createImageData(128, 128);
    for (let i = 0; i < d.data.length; i += 4) {
        d.data[i] = d.data[i + 1] = d.data[i + 2] = Math.random() < .5 ? 0 : 255;
        d.data[i + 3] = Math.random() * 255;
    }
    x.putImageData(d, 0, 0);
    return _mapGrainUrl = `url(${c.toDataURL()})`;
}

function _mapViewApply(v, byUser = false) {
    v.world.classList.add('moving');
    clearTimeout(v.movingTimer);
    v.movingTimer = setTimeout(() => v.world.classList.remove('moving'), 220);
    v.world.style.transform = `translate(${v.tx}px, ${v.ty}px) scale(${v.k})`;
    // Pins, names and tokens keep their size while the map zooms (CSS divides by it).
    v.world.style.setProperty('--map-k', v.k);
    _mapViewPlaceCard(v);
    if (byUser !== null) _mapViewChanged(v, byUser);
}
function _mapViewChanged(v, byUser) {
    const view = _mapViewGet(v);
    if (view) v.opts.onViewChange?.(view, byUser);
}

function _mapViewFit(v, byUser = false) { v.k = 1; v.tx = 0; v.ty = 0; _mapViewApply(v, byUser); }

// Bring a point (map units) to the middle of the box, zoomed in to at least x2.
function _mapViewCenter(v, p, byUser = false) { _mapViewCenterAt(v, p, Math.max(2, v.k), byUser); }
function _mapViewCenterAt(v, p, k, byUser = false) {
    const vb = v.opts.vb || { w: 100, h: 100 };
    const vr = v.viewport.getBoundingClientRect(), wr = v.world.getBoundingClientRect(), fr = v.frame.getBoundingClientRect();
    if (!fr.width) return;
    const lx = (fr.left + fr.width * p.x / vb.w - wr.left) / v.k;
    const ly = (fr.top + fr.height * p.y / vb.h - wr.top) / v.k;
    k = Math.min(8, Math.max(1, k));
    v.tx = vr.left + vr.width / 2 - (wr.left - v.tx) - k * lx;
    v.ty = vr.top + vr.height / 2 - (wr.top - v.ty) - k * ly;
    v.k = k;
    _mapViewApply(v, byUser);
}

// The view as map units: the point at the middle of the box and the zoom (1 = fitted).
// Box sizes differ between screens; the centre and the zoom are what carry over.
function _mapViewGet(v) {
    const vb = v.opts.vb || { w: 100, h: 100 };
    const vr = v.viewport.getBoundingClientRect(), fr = v.frame.getBoundingClientRect();
    if (!fr.width || !vr.width) return null;
    return { x: (vr.left + vr.width / 2 - fr.left) / fr.width * vb.w,
             y: (vr.top + vr.height / 2 - fr.top) / fr.height * vb.h, k: v.k };
}
function mapViewGetView(container) { const v = container?._mapView; return v ? _mapViewGet(v) : null; }
// Apply a view received from elsewhere (« Suivre le MJ »): not a hand on the map.
function mapViewSetView(container, view) {
    const v = container?._mapView;
    if (!v || !view) return;
    // Picture not laid out yet (a new map): applied when it loads.
    if (!v.frame.getBoundingClientRect().width) { v.pendingView = view; return; }
    v.pendingView = null;
    if (view.k <= 1.001) { _mapViewFit(v); return; }
    _mapViewCenterAt(v, view, view.k);
}
// Centre every screen on a point (the GM's Maj + ping): once, at least x2.
function mapViewFocus(container, p) { const v = container?._mapView; if (v) _mapViewCenter(v, p); }

// Zoom by `f` keeping the point under (cx, cy) still — the centre of the box when no
// point is given. transform-origin is 0 0, so the world's on-screen rect is (layout +
// translate) and a local point is (screen − rect) / k.
function _mapViewZoomAt(v, f, cx, cy, byUser = false) {
    const k = Math.min(8, Math.max(1, v.k * f));
    if (k === v.k) return;
    const vr = v.viewport.getBoundingClientRect();
    if (cx === undefined) { cx = vr.left + vr.width / 2; cy = vr.top + vr.height / 2; }
    const r = v.world.getBoundingClientRect();
    const lx = (cx - r.left) / v.k, ly = (cy - r.top) / v.k;
    v.tx += (cx - k * lx) - r.left;
    v.ty += (cy - k * ly) - r.top;
    v.k = k;
    if (k === 1) { v.tx = 0; v.ty = 0; }
    _mapViewApply(v, byUser);
}

// A token's box: `size` cells wide, centred on (x, y), in percentages of the frame.
function _mapViewPlaceToken(node, x, y, size, cell, vb) {
    const w = size * cell;
    node.style.left = ((Number(x) || 0) - w / 2) / vb.w * 100 + '%';
    node.style.top = ((Number(y) || 0) - w / 2) / vb.h * 100 + '%';
    node.style.width = w / vb.w * 100 + '%';
    node.style.height = w / vb.h * 100 + '%';
}

// Drag a token. It follows the pointer, snaps to the grid as it goes when the grid is
// magnetic, and shows the distance from where it started — the panel only hears about the
// drop (or about a click, when the pointer never really moved).
function _mapViewTokenDown(v, e, id) {
    const t = (v.opts.tokens || []).find(x => x.id === id);
    if (!t || e.button !== 0) return;
    e.preventDefault();
    const start = { x: +t.x, y: +t.y };
    // The ruler starts from the token's centre; the ping tool pings where it points.
    if (v.opts.tool === 'ruler') { _mapViewRulerDrag(v, e, start); return; }
    if (v.opts.tool === 'ping') { _mapViewPingAt(v, e); return; }
    if (v.opts.tool === 'rect') { _mapViewRectDrag(v, e); return; }
    const node = e.currentTarget;
    const vb = v.opts.vb || { w: 100, h: 100 }, g = v.opts.grid;
    const size = Math.max(1, Math.min(4, Number(t.size) || 1)), cell = g?.cell || vb.w / 30;
    let cur = start, moved = false, pinged = false;
    const long = setTimeout(() => { if (!moved) { pinged = true; _mapViewPingAt(v, e); } }, 500);
    node.setPointerCapture(e.pointerId);
    const move = ev => {
        if (!v.frame.isConnected || pinged) return;
        if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return;
        clearTimeout(long);
        moved = true;
        if (!t.draggable) return;
        const r = v.frame.getBoundingClientRect();
        const p = { x: Math.min(vb.w, Math.max(0, (ev.clientX - r.left) / r.width * vb.w)),
                    y: Math.min(vb.h, Math.max(0, (ev.clientY - r.top) / r.height * vb.h)) };
        cur = g && g.snap ? gridSnap(p.x, p.y, g, size) : p;
        node.classList.add('dragging');
        _mapViewPlaceToken(node, cur.x, cur.y, size, cell, vb);
        _mapViewMeasure(v, start, cur, g, vb);
    };
    const end = ev => {
        node.removeEventListener('pointermove', move);
        node.removeEventListener('pointerup', end);
        node.removeEventListener('pointercancel', end);
        node.classList.remove('dragging');
        clearTimeout(long);
        fill(v.measure);
        if (pinged) return;
        if (ev.type === 'pointercancel') { _mapViewPlaceToken(node, start.x, start.y, size, cell, vb); return; }
        if (moved) { if (t.draggable) v.opts.onTokenDrop?.(id, cur.x, cur.y); }
        else v.opts.onTokenClick?.(id);
    };
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', end);
    node.addEventListener('pointercancel', end);
}

// The measuring line of a drag: dashed, from the start to the token, with the distance
// in cells and in the grid's unit. Nothing without a grid (a world map has no scale).
function _mapViewMeasure(v, a, b, g, vb) {
    if (!g) { fill(v.measure); return; }
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${vb.w} ${vb.h}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    const line = document.createElementNS(SVG_NS, 'line');
    [['x1', a.x], ['y1', a.y], ['x2', b.x], ['y2', b.y]].forEach(([k, n]) => line.setAttribute(k, n));
    line.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.append(line);
    fill(v.measure, svg, el('div', { className: 'map-measure-label', textContent: gridDistance(a, b, g).text,
        style: { left: b.x / vb.w * 100 + '%', top: b.y / vb.h * 100 + '%' } }));
}

// A pointer event as map units, clamped to the picture.
function _mapViewPt(v, ev) {
    const vb = v.opts.vb || { w: 100, h: 100 }, r = v.frame.getBoundingClientRect();
    return { x: Math.min(vb.w, Math.max(0, (ev.clientX - r.left) / r.width * vb.w)),
             y: Math.min(vb.h, Math.max(0, (ev.clientY - r.top) / r.height * vb.h)) };
}
function _mapViewPingAt(v, ev) {
    if (!v.frame.isConnected) return;
    v.opts.onPing?.(_mapViewPt(v, ev), !!ev.shiftKey);
}

// Measure: from the press (or a token's centre) to the pointer, ends on cell centres when the
// grid is magnetic. Drawn here at every move; the panel hears the points (to share them) and
// null on release. Only on a map with a scale.
function _mapViewRulerDrag(v, e, from) {
    const g = v.opts.grid;
    if (!g) return;
    e.preventDefault();
    const snap = p => g.snap ? gridSnap(p.x, p.y, g, 1) : p;
    const a = from || snap(_mapViewPt(v, e));
    const target = v.viewport;
    target.setPointerCapture(e.pointerId);
    const move = ev => {
        if (!v.frame.isConnected) return;
        const b = snap(_mapViewPt(v, ev));
        _mapViewDrawRuler(v, 'self', a, b, v.opts.rulerCls || '', '');
        v.opts.onRuler?.([[a.x, a.y], [b.x, b.y]]);
    };
    const end = () => {
        target.removeEventListener('pointermove', move);
        target.removeEventListener('pointerup', end);
        target.removeEventListener('pointercancel', end);
        _mapViewFadeRuler(v, 'self');
        v.opts.onRuler?.(null);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
}

// A rectangle dragged on the map (the GM's fog tool): corners on grid intersections when
// the grid is magnetic, drawn while dragging, handed to the panel on release.
function _mapViewRectDrag(v, e) {
    e.preventDefault();
    const g = v.opts.grid, vb = v.opts.vb || { w: 100, h: 100 };
    const snap = p => g && g.snap ? gridSnap(p.x, p.y, g, 2) : p;
    const a = snap(_mapViewPt(v, e));
    let b = a;
    const target = v.viewport;
    target.setPointerCapture(e.pointerId);
    const move = ev => {
        if (!v.frame.isConnected) return;
        b = snap(_mapViewPt(v, ev));
        fill(v.measure, el('div', { className: 'map-rect-draft', style: {
            left: Math.min(a.x, b.x) / vb.w * 100 + '%', top: Math.min(a.y, b.y) / vb.h * 100 + '%',
            width: Math.abs(b.x - a.x) / vb.w * 100 + '%', height: Math.abs(b.y - a.y) / vb.h * 100 + '%' } }));
    };
    const end = ev => {
        target.removeEventListener('pointermove', move);
        target.removeEventListener('pointerup', end);
        target.removeEventListener('pointercancel', end);
        fill(v.measure);
        if (ev.type === 'pointercancel') return;
        if (Math.abs(b.x - a.x) > vb.w / 200 && Math.abs(b.y - a.y) > vb.h / 200) v.opts.onRect?.(a, b);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
}

// The layer `name` of the view, rebuilt by make() when `key` (plain data) changed.
function _mapLayer(v, name, key, make) {
    const k = JSON.stringify(key);
    v.keys ||= {};
    if (v.keys[name] === k) return;
    v.keys[name] = k;
    const node = make();
    v[name].replaceWith(node);
    v[name] = node;
}

// What only the GM sees of the fog and the darkness (paintFog() / paintLight() in
// aria-supabase.js draw those): revealed areas outlined in dashed violet, and the walls and
// closed doors that cut sight.
function _mapEdgeLayer(fogEdges, walls, vb) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'map-edges');
    svg.setAttribute('viewBox', `0 0 ${vb.w} ${vb.h}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    const add = (n, attrs) => {
        const e = document.createElementNS(SVG_NS, n);
        for (const k in attrs) e.setAttribute(k, attrs[k]);
        e.setAttribute('vector-effect', 'non-scaling-stroke');
        svg.append(e);
    };
    (fogEdges || []).forEach(p => add('polygon', { points: p.map(q => q.join(',')).join(' '), class: 'map-fog-edge' }));
    if (walls?.length) add('path', { class: 'map-light-wall', d: walls.map(([ax, ay, bx, by]) => `M${ax} ${ay}L${bx} ${by}`).join('') });
    return svg;
}

// One ruler per author, keyed in the fx layer: a dashed line in the author's colour and a
// bubble « Nom · 3 cases · 4,5 m ». Fading: kept 2 s after the release, then gone.
function _mapViewDrawRuler(v, key, a, b, cls, name) {
    const g = v.opts.grid, vb = v.opts.vb || { w: 100, h: 100 };
    if (!g) return;
    let node = _fxNode(v.fx, 'r:' + key);
    if (!node) {
        node = el('div', { className: 'map-ruler' });
        node.dataset.key = 'r:' + key;
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('preserveAspectRatio', 'none');
        const line = document.createElementNS(SVG_NS, 'line');
        line.setAttribute('vector-effect', 'non-scaling-stroke');
        svg.append(line);
        node.append(svg, el('div', { className: 'map-ruler-label' }));
        v.fx.append(node);
    }
    clearTimeout(node._fade);
    node.className = 'map-ruler' + (cls ? ' ' + cls : '');
    const svg = node.firstChild;
    svg.setAttribute('viewBox', `0 0 ${vb.w} ${vb.h}`);
    [['x1', a.x], ['y1', a.y], ['x2', b.x], ['y2', b.y]].forEach(([k, n]) => svg.firstChild.setAttribute(k, n));
    const lab = node.lastChild;
    lab.textContent = (name ? name + ' · ' : '') + gridDistance(a, b, g).text;
    lab.style.left = b.x / vb.w * 100 + '%';
    lab.style.top = b.y / vb.h * 100 + '%';
    // A remote ruler whose release was lost goes by itself.
    if (key !== 'self') node._fade = setTimeout(() => _mapViewFadeRuler(v, key), 5000);
}
function _mapViewFadeRuler(v, key) {
    const node = _fxNode(v.fx, 'r:' + key);
    if (!node) return;
    clearTimeout(node._fade);
    node._fade = setTimeout(() => {
        node.classList.add('fading');
        node._fade = setTimeout(() => node.remove(), 400);
    }, 2000);
}
// keyedNode() reads reconcile()'s map; the fx layer keys its nodes by data-key instead.
function _fxNode(container, key) { return [...container.children].find(n => n.dataset.key === key) || null; }

// Draw a ruler received from someone else, or fade it (pts null). Points are clamped to the
// picture: they come off Ably.
function mapViewRuler(container, key, pts, cls, name) {
    const v = container?._mapView;
    if (!v) return;
    if (!pts) { _mapViewFadeRuler(v, key); return; }
    const vb = v.opts.vb || { w: 100, h: 100 };
    const P = q => ({ x: Math.min(vb.w, Math.max(0, +q[0])), y: Math.min(vb.h, Math.max(0, +q[1])) });
    _mapViewDrawRuler(v, key, P(pts[0]), P(pts[1]), cls, name);
}

// A ping: a wave in the author's colour with their name, 1.2 s. Size held on screen.
function mapViewPing(container, p, cls, name) {
    const v = container?._mapView;
    if (!v) return;
    const vb = v.opts.vb || { w: 100, h: 100 };
    const x = Math.min(vb.w, Math.max(0, +p.x)), y = Math.min(vb.h, Math.max(0, +p.y));
    const node = el('div', { className: 'map-ping' + (cls ? ' ' + cls : ''),
            style: { left: x / vb.w * 100 + '%', top: y / vb.h * 100 + '%' } },
        el('i'), el('i'), el('span', { className: 'map-ping-name', textContent: name || '' }));
    v.fx.append(node);
    setTimeout(() => node.remove(), 1200);
}

// Rulers and pings at the table ('aria-map' / 'ruler', 'ping'), the same for both panels.
// Nothing is stored: a message draws, then fades. The author is msg.clientId — never a
// payload field — so a message with none (an overlay token) is dropped; the name shown is
// the roster's. Our own echo is dropped by connection, the local drawing came first.
//   cfg: { stage() → the map container, conn() → our Ably connection id,
//          nameOf(clientId) → name, selfCls 'gm' | 'pj', selfName() → name,
//          onFocus({x, y}) → the GM's Maj + ping recentres this screen }
function makeMapFx(cfg) {
    let ch = null, timer = null, last = 0, pending = null;
    const clsOf = id => String(id).startsWith('gm-') ? 'gm' : 'pj';
    const num2 = q => Array.isArray(q) && q.length === 2 && q.every(n => Number.isFinite(+n));
    const send = () => { timer = null; last = Date.now(); ch?.publish('ruler', { pts: pending }); };
    const r1 = n => Math.round(n * 10) / 10;
    return {
        attach(channel) {
            ch = channel;
            ch.subscribe('ruler', msg => {
                const id = msg.clientId;
                if (!id || msg.connectionId === cfg.conn()) return;
                const pts = msg.data?.pts;
                const ok = Array.isArray(pts) && pts.length === 2 && pts.every(num2);
                mapViewRuler(cfg.stage(), id, ok ? pts : null, clsOf(id), cfg.nameOf(id));
            });
            ch.subscribe('ping', msg => {
                const id = msg.clientId, d = msg.data || {};
                if (!id || msg.connectionId === cfg.conn()) return;
                if (!Number.isFinite(+d.x) || !Number.isFinite(+d.y)) return;
                const p = { x: +d.x, y: +d.y };
                mapViewPing(cfg.stage(), p, clsOf(id), cfg.nameOf(id));
                if (d.focus && ablyFromGM(msg)) cfg.onFocus?.(p);
            });
        },
        // Called at every pointer move of a ruler: about ten sends a second, the release
        // (null) at once.
        ruler(pts) {
            pending = pts ? pts.map(q => q.map(r1)) : null;
            if (!pts) { clearTimeout(timer); send(); return; }
            if (timer) return;
            const wait = 100 - (Date.now() - last);
            if (wait <= 0) send(); else timer = setTimeout(send, wait);
        },
        // `focus` only means something from the GM (checked by the receivers too).
        ping(p, focus) {
            mapViewPing(cfg.stage(), p, cfg.selfCls, cfg.selfName());
            ch?.publish('ping', { x: r1(p.x), y: r1(p.y), focus: !!focus && cfg.selfCls === 'gm' });
        },
    };
}

// Anchor the card beside its pin, never on it: right of the pin, or left when it would
// overflow; vertically centred on the pin, then clamped inside the box so it is never cut.
function _mapViewPlaceCard(v) {
    if (!v.card || !v.cardAt) return;
    const box = v.root.getBoundingClientRect();
    const fr = v.frame.getBoundingClientRect();
    if (!box.width || !fr.width) return;
    const px = fr.left + fr.width * v.cardAt.x / 100 - box.left;
    const py = fr.top + fr.height * v.cardAt.y / 100 - box.top;
    // The pin's name and tokens hang below it and are wider than the dot: clear their
    // whole extent, not just the point, or the card hides who is standing there.
    let left = px, right = px;
    const pin = keyedNode(v.pins, v.cardKey) || keyedNode(v.toks, v.cardKey);
    if (pin) for (const n of pin.querySelectorAll('*')) {
        const r = n.getBoundingClientRect();
        if (!r.width) continue;
        left = Math.min(left, r.left - box.left); right = Math.max(right, r.right - box.left);
    }
    const w = v.card.offsetWidth, h = v.card.offsetHeight, gap = 12, pad = 8;
    let x = right + gap;
    if (x + w > box.width - pad) x = left - gap - w;
    x = Math.max(pad, Math.min(box.width - w - pad, x));
    const y = Math.max(pad, Math.min(box.height - h - pad, py - h / 2));
    v.card.style.left = x + 'px';
    v.card.style.top = y + 'px';
}

// The grid of a tactical map: one <pattern>, so it costs the same at any zoom and any
// number of cells. Under the zones — the fog must hide it too. Each line is drawn twice,
// dark then light, so it reads on a pale parchment as on a dark dungeon. The width is in
// image pixels, scaled to the picture so it stays about one screen pixel at fit.
function _mapGridLayer(g, vb) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'map-grid');
    if (!g || !g.show) return svg;
    svg.setAttribute('viewBox', `0 0 ${vb.w} ${vb.h}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    const sw = Math.max(vb.w, vb.h) / 900;
    const at = (n, attrs) => { const e = document.createElementNS(SVG_NS, n); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
    const pat = at('pattern', { id: 'map-grid-cell', patternUnits: 'userSpaceOnUse',
        x: g.ox, y: g.oy, width: g.cell, height: g.cell });
    const d = `M ${g.cell} 0 L 0 0 0 ${g.cell}`;
    pat.append(at('path', { d, class: 'map-grid-dark', fill: 'none', 'stroke-width': sw * 2 }),
               at('path', { d, class: 'map-grid-line', fill: 'none', 'stroke-width': sw }));
    const defs = at('defs', {}); defs.append(pat);
    svg.append(defs, at('rect', { width: vb.w, height: vb.h, fill: 'url(#map-grid-cell)' }));
    return svg;
}

// Keyed in-place reconciliation of a container's children.
//
// Removing an iframe from the DOM terminates its WebRTC connection, so a container
// holding camera tiles can never be rebuilt wholesale. Every such render used to
// hand-roll this: build the element as a template string on first sight, then a
// second parallel branch that reached back in with querySelector to update each
// field individually. Two representations of one element, kept in step by hand.
//
// Here `create` runs once per key and `update` runs on every pass, so there is one
// description of the element and the identity of the DOM node is preserved.
//   items  — iterable of [key, data]
//   create — (key, data) => Element   (called once; the element is retained)
//   update — (element, data, key) => void   (optional; called on every pass)
function reconcile(container, items, create, update) {
    if (!container) return;
    if (!container._ariaKeyed) container._ariaKeyed = new Map();
    const live = container._ariaKeyed;
    const seen = new Set();
    for (const [key, data] of items) {
        seen.add(key);
        let node = live.get(key);
        // Recreate when the node is missing or no longer a child of this container —
        // something outside cleared it. Testing parentNode rather than isConnected
        // matters: a container that is itself detached (a closed pane, a fragment
        // being built) has children that are all !isConnected, and treating those as
        // dead would recreate and append a duplicate on every single pass.
        if (node && node.parentNode !== container) { node = null; live.delete(key); }
        if (!node) {
            node = create(key, data);
            if (!node) { seen.delete(key); continue; }
            live.set(key, node);
            container.append(node);
        }
        if (update) update(node, data, key);
    }
    for (const [key, node] of live) {
        if (!seen.has(key)) { node.remove(); live.delete(key); }
    }
}

// The element reconcile() created for a key, or null. This is why the renders no
// longer need CSS.escape: an id that has to survive a CSS selector must be escaped
// (and an unescaped quote *throws*, which used to propagate out of the forEach and
// freeze the whole tab), but a Map key is just a value.
function keyedNode(container, key) {
    return container?._ariaKeyed?.get(key) ?? null;
}

// Drop every reconciled child of a container and forget the keys. Used where the
// iframes genuinely must go — a closed pane, a cleared room — so the next open
// rebuilds from scratch rather than reviving stale nodes.
function clearKeyed(container) {
    if (!container) return;
    container.replaceChildren();
    container._ariaKeyed?.clear();
}

// Point an iframe at a URL only when it differs. Re-assigning the same src reloads
// the frame and kills the WebRTC connection behind it, so every camera path has to
// check first.
function setFrameSrc(frame, src) {
    if (frame && frame.src !== src) frame.src = src;
}

// ═══════════════════════════════════════════
//  CARD DECK
// ═══════════════════════════════════════════
const SUITS = [
    { name: 'spades', sym: '♠', cls: 'c-black', pillCls: '' },
    { name: 'clubs', sym: '♣', cls: 'c-black', pillCls: '' },
    { name: 'hearts', sym: '♥', cls: 'c-red', pillCls: 'c-red' },
    { name: 'diamonds', sym: '♦', cls: 'c-red', pillCls: 'c-red' },
];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUIT_FR = { spades: 'Pique', clubs: 'Trèfle', hearts: 'Cœur', diamonds: 'Carreau' };
const ALL_CARDS = [];
for (const s of SUITS) for (const r of RANKS) ALL_CARDS.push({ id: `${r}-${s.name}`, rank: r, suit: s });
ALL_CARDS.push({ id: 'joker-red', isJoker: true, jokerColor: 'red', label: 'Joker Rouge' });
ALL_CARDS.push({ id: 'joker-black', isJoker: true, jokerColor: 'black', label: 'Joker Noir' });

// Look up a card in ALL_CARDS by its ID string.
function cardById(id) { return ALL_CARDS.find(c => c.id === id); }

// Fisher-Yates shuffle of an array, returning a new array.
function shuffle(a) { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }

// Build a freshly shuffled deck of all 54 cards.
function buildDeck() { return shuffle([...ALL_CARDS]); }

// Render the face of a playing card into the shared drawn-card element.
function renderCardContent(card) {
    renderCardFace(document.getElementById('drawn-card'), card);
}

// Render a card face into any element (the player deck and the GM private deck
// each have their own).
function renderCardFace(face, card) {
    if (!face) return;
    const corner = (pos, rank, sym, purple) => el('div', { className: 'card-corner ' + pos },
        el('span', { className: 'rank', style: purple ? { fontSize: '14px', color: 'var(--card-purple)' } : null, textContent: rank }),
        sym && el('span', { className: 'suit-small', textContent: sym }));
    if (card.isJoker) {
        face.className = `flip-face ${card.jokerColor === 'red' ? 'c-red' : 'c-black'}`;
        fill(face,
            corner('tl', 'JKR', null, true),
            el('div', { className: 'card-center', style: { flexDirection: 'column', gap: '6px' } },
                el('span', { style: { fontSize: '50px', lineHeight: '1', color: 'var(--card-purple)' }, textContent: '★' }),
                el('span', { style: { fontFamily: "'Cormorant Garamond',serif", fontSize: '10px', fontWeight: '700', letterSpacing: '.12em', color: 'var(--card-purple)' }, textContent: card.label.toUpperCase() })),
            corner('br', 'JKR', null, true));
    } else {
        face.className = `flip-face ${card.suit.cls}`;
        fill(face,
            corner('tl', card.rank, card.suit.sym),
            el('div', { className: 'card-center', textContent: card.suit.sym }),
            corner('br', card.rank, card.suit.sym));
    }
}

// Human label for a card, for status lines.
function cardLabel(card) {
    return card.isJoker ? card.label : `${card.rank} de ${SUIT_FR[card.suit.name] || card.suit.name}`;
}

// ═══════════════════════════════════════════
//  DECK ENGINE
// ═══════════════════════════════════════════
// A deck with a draw stage and a "suivi du talon" pill tracker. The player has one
// (shared with the table over Ably, persisted per character); the GM has a private
// one. Both used to be written out in full — ~180 lines each, `gm`-prefixed — and
// the copies had diverged in ways that were all bugs in the GM's:
//
//   * gmTogglePill had no `if (drawing) return` guard, so clicking a pill during a
//     draw mutated the deck under the animation.
//   * gmMakePill never called refreshPill on the element it had just created, so a
//     freshly built tracker rendered every drawn/excluded card as untouched. A
//     gmRefreshAllPills() call bolted onto the end of gmManualReshuffle hid it.
//   * gmTogglePill / gmClearExclusions showed no status line where the player's did.
//
// The two decks differ in four real ways, and only those are hooks.
//   prefix   — element id prefix: '' for the player, 'gm-' for the GM
//   persist  — () => void        save state (player: localStorage + Supabase)
//   publish  — (type, extra)     mirror the action over Ably (player only)
//   fly      — async () => void  card-flies-from-deck animation (player only)
//   announce — (remainingOnly)   post-reshuffle feedback; defaults to the status line
function makeDeck({ prefix = '', persist, publish, fly, announce } = {}) {
    let deck = [], drawn = new Set(), excluded = new Set(), lastCardId = null;
    let drawing = false, statusTimer = null;

    const $ = id => document.getElementById(prefix + id);
    const pillEl = id => document.getElementById(`${prefix}pill-${id}`);

    // ── state ────────────────────────────────────────────────────────────────
    // The shape the player persists and publishes; also what load() accepts back.
    function state() {
        return { excluded: [...excluded], drawn: [...drawn], deckIds: deck.map(c => c.id), lastCardId };
    }

    function load(saved) {
        deck = saved?.deckIds?.map(cid => cardById(cid)).filter(Boolean) || buildDeck();
        drawn = new Set(saved?.drawn || []);
        excluded = new Set(saved?.excluded || []);
        lastCardId = saved?.lastCardId || null;
        drawing = false;
    }

    function reset() { load(null); }

    // Build the tracker, sync the counters, and re-show the last drawn card.
    function mount() {
        buildTracker();
        updateCount();
        if (lastCardId) restore();
    }

    // ── tracker ──────────────────────────────────────────────────────────────
    function buildTracker() {
        const container = $('tracker-suits');
        if (!container) return;
        const row = (symCls, sym, pills) => el('div', { className: 'suit-row-t' },
            el('span', { className: `suit-sym ${symCls}`, textContent: sym }),
            el('div', { className: 'rank-pills' }, pills));
        fill(container,
            SUITS.map(suit => row(suit.cls, suit.sym,
                RANKS.map(rank => makePill(`${rank}-${suit.name}`, rank, suit.pillCls)))),
            row('c-purple', '★', [makePill('joker-red', 'R★', 'is-joker'),
                                  makePill('joker-black', 'N★', 'is-joker')]));
    }

    function makePill(id, label, extraCls) {
        const p = el('span', {
            id: `${prefix}pill-${id}`,
            className: 'rank-pill' + (extraCls ? ' ' + extraCls : ''),
            textContent: label,
            onclick: () => togglePill(id),
        });
        refreshPill(p, id);
        return p;
    }

    function refreshPill(p, id) {
        p.classList.toggle('drawn', drawn.has(id));
        p.classList.toggle('excluded', excluded.has(id));
    }

    function refreshPillById(id) { const p = pillEl(id); if (p) refreshPill(p, id); }
    function refreshAllPills() { ALL_CARDS.forEach(c => refreshPillById(c.id)); }

    // Slide a card back into the deck at a random depth.
    function reinsert(card) { deck.splice(Math.floor(Math.random() * (deck.length + 1)), 0, card); }

    // Cycle a card: in deck → excluded → back in deck. A drawn card goes back too.
    function togglePill(id) {
        if (drawing) return;
        const card = cardById(id);
        if (!card) return;
        const name = cardLabel(card);
        if (excluded.has(id))     { excluded.delete(id); reinsert(card); status(`${name} re-inclus`); }
        else if (drawn.has(id))   { drawn.delete(id);    reinsert(card); status(`${name} remis`); }
        else                      { excluded.add(id);
                                    const i = deck.findIndex(c => c.id === id);
                                    if (i !== -1) deck.splice(i, 1);
                                    status(`${name} exclu`); }
        updateCount();
        refreshPillById(id);
        persist?.();
    }

    function clearExclusions() {
        if (drawing) return;
        excluded.forEach(id => { const c = cardById(id); if (c) reinsert(c); });
        excluded.clear();
        updateCount();
        refreshAllPills();
        status('Exclusions effacées');
        persist?.();
    }

    // ── chrome ───────────────────────────────────────────────────────────────
    function updateCount() {
        const n = deck.length;
        const count = $('deck-count');
        if (count) count.textContent = n === 0 ? 'Vide' : `${n} carte${n !== 1 ? 's' : ''}`;
        $('deck-wrap')?.classList.toggle('empty', n === 0);
        $('reshuffle-btn')?.classList.toggle('visible', n === 0);
        $('reshuffle-remaining-btn')?.classList.toggle('visible', n > 1 && n < ALL_CARDS.length - excluded.size);
        $('clear-exclusions-btn')?.classList.toggle('visible', excluded.size > 0);
    }

    function status(msg) {
        const node = $('card-status');
        if (!node) return;
        node.textContent = msg;
        clearTimeout(statusTimer);
        statusTimer = setTimeout(() => { node.textContent = ''; }, 2200);
    }

    // ── stage ────────────────────────────────────────────────────────────────
    // `.flipped` means "face showing" in both stylesheets (see the note in
    // aria-gm.css), so one implementation drives both stages.
    function hideStage() {
        const wrap = $('flip-wrap');
        if (wrap) { wrap.classList.remove('flipped'); wrap.classList.add('hidden'); }
        $('drawn-card')?.classList.remove('ready');
    }

    async function reveal(card) {
        const wrap = $('flip-wrap');
        const face = $('drawn-card');
        renderCardFace(face, card);
        face?.classList.add('ready');
        if (!wrap) return;
        wrap.classList.remove('hidden');
        wrap.getBoundingClientRect();
        await delay(30);
        wrap.classList.add('flipped');
    }

    // Re-show the last drawn card after a reload, with no flip animation.
    function restore() {
        const card = cardById(lastCardId);
        const wrap = $('flip-wrap');
        if (!card || !wrap) return;
        renderCardFace($('drawn-card'), card);
        $('drawn-card')?.classList.add('ready');
        wrap.classList.remove('hidden');
        wrap.style.transition = 'none';
        wrap.classList.add('flipped');
        wrap.getBoundingClientRect();
        wrap.style.transition = '';
    }

    async function animateShuffle() {
        const overlay = $('shuffle-overlay');
        const wrap = $('deck-wrap');
        if (!overlay || !wrap) { await delay(300); return; }
        carryTo(wrap.ownerDocument, overlay);   // over the deck, in whichever window it is
        const rect = wrap.getBoundingClientRect();
        const dirs = ['left', 'right', 'left', 'right'];
        const ghosts = dirs.map((dir, i) => {
            const g = el('div', { className: 'shuffle-ghost', style: {
                width: `${rect.width}px`, height: `${rect.height}px`,
                left: `${rect.left}px`, top: `${rect.top}px`,
                animation: `shuffle-${dir} 0.52s ${i * 0.08}s ease-in-out forwards`,
            } }, el('div', { className: 'deck-pattern' }));
            overlay.append(g);
            return g;
        });
        wrap.classList.remove('shuffling'); wrap.getBoundingClientRect(); wrap.classList.add('shuffling');
        await delay(680);
        ghosts.forEach(g => g.remove());
        wrap.classList.remove('shuffling');
    }

    // ── actions ──────────────────────────────────────────────────────────────
    async function draw() {
        if (drawing || deck.length === 0) return;
        drawing = true;
        hideStage();
        await fly?.();
        const card = deck.pop();
        drawn.add(card.id);
        lastCardId = card.id;
        refreshPillById(card.id);
        updateCount();
        await reveal(card);
        status(cardLabel(card));
        persist?.();
        publish?.('draw', { cardId: card.id });
        drawing = false;
    }

    async function reshuffle(remainingOnly) {
        if (drawing) return;
        drawing = true;
        hideStage();
        await animateShuffle();
        if (remainingOnly) {
            deck = shuffle(deck);
        } else {
            drawn.clear();
            deck = shuffle(ALL_CARDS.filter(c => !excluded.has(c.id)));
            lastCardId = null;
        }
        refreshAllPills();
        updateCount();
        persist?.();
        publish?.('reshuffle', {});
        if (announce) await announce(remainingOnly);
        else status(remainingOnly ? '↺ Restant mélangé' : '↺ Mélangé');
        drawing = false;
    }

    return { load, reset, mount, state, draw, reshuffle, clearExclusions, buildTracker, updateCount };
}

// ═══════════════════════════════════════════
//  NOTES
// ═══════════════════════════════════════════
// A named-notes list: sidebar on the left, name + body editor on the right. Both
// panels have exactly this widget — the player's scoped to a character, the GM's to
// a campaign — and each carried its own copy of all eight functions, identical but
// for a `gm` prefix, one storage key and three element ids. The copies had already
// started to drift (the GM's dropped the `Array.isArray` branch comment, the
// player's kept a redundant `notesList = parsed` assignment), which is exactly how
// a fix applied to one and not the other goes unnoticed.
//
//   key()     — localStorage key. Called on every access rather than captured: the
//               player's key follows the *current* character, which changes.
//   ids       — { list, name, area } element ids
//   sync      — (note, position) => void   persist one note remotely
//   syncSoon  — (note, position) => void   debounced variant, for keystrokes
//   remove    — (id) => void               drop one note remotely
function makeNotes({ key, ids, sync, syncSoon, remove }) {
    let list = [];
    let currentId = null;
    const $ = which => document.getElementById(ids[which]);
    const posOf = note => list.indexOf(note);
    const current = () => list.find(n => n.id === currentId) || null;

    function persist() { localStorage.setItem(key(), JSON.stringify(list)); }

    // A save written before notes were named is a bare string, not an array.
    function load() {
        const raw = localStorage.getItem(key());
        let parsed = null;
        if (raw) { try { parsed = JSON.parse(raw); } catch (_) {} }
        list = Array.isArray(parsed) ? parsed
             : raw ? [{ id: uid(), name: 'Notes', content: raw }]
             : [];
        currentId = list[0]?.id ?? null;
        render();
    }

    // Drag a note onto another to take its place. Every note is re-synced, since
    // `position` is the array index and a move shifts everything in between.
    let dragId = null;
    function move(fromId, toId) {
        const from = list.findIndex(n => n.id === fromId), to = list.findIndex(n => n.id === toId);
        if (from < 0 || to < 0 || from === to) return;
        list.splice(to, 0, list.splice(from, 1)[0]);
        persist();
        list.forEach((n, i) => sync?.(n, i));
        renderList();
    }

    function renderList() {
        fill($('list'), list.map(note =>
            el('div', { className: 'notes-item' + (note.id === currentId ? ' active' : ''), draggable: true, title: 'Glisser pour réordonner',
                ondragstart: e => { dragId = note.id; e.dataTransfer.effectAllowed = 'move'; e.currentTarget.classList.add('dragging'); },
                ondragend: e => { dragId = null; e.currentTarget.classList.remove('dragging'); },
                ondragover: e => { if (dragId && dragId !== note.id) { e.preventDefault(); e.currentTarget.classList.add('drop-target'); } },
                ondragleave: e => e.currentTarget.classList.remove('drop-target'),
                ondrop: e => { e.preventDefault(); e.currentTarget.classList.remove('drop-target'); move(dragId, note.id); } },
                el('span', { className: 'notes-item-name', textContent: note.name || 'Sans titre',
                    onclick: () => select(note.id) }),
                el('button', { className: 'notes-item-delete', title: 'Supprimer', textContent: '✕',
                    onclick: e => { e.stopPropagation(); del(note.id); } }))));
    }

    function renderEditor() {
        const nameInput = $('name'), area = $('area'), shareBtn = $('share');
        if (!nameInput || !area) return;
        const note = current();
        nameInput.value = note ? note.name : '';
        fill(area, ...(note?.content ? noteNodes(note.content) : []));
        nameInput.disabled = !note;
        area.contentEditable = note ? 'true' : 'false';
        if (!area.dataset.bound) {
            area.dataset.bound = '1';
            // Plain text only: pasted web/Word HTML would carry structure the
            // serializer drops without a word.
            area.addEventListener('paste', e => {
                e.preventDefault();
                // ownerDocument: the pane may sit in a pop-out window (popOutPane).
                area.ownerDocument.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
            });
        }
        if (shareBtn) {
            shareBtn.disabled = !note;
            shareBtn.textContent = note && note.shared ? 'Partagée' : 'Privée';
            shareBtn.classList.toggle('on', !!(note && note.shared));
        }
    }

    function render() { renderList(); renderEditor(); }

    function select(id) {
        currentId = id;
        render();
        $('area')?.focus();
    }

    function add() {
        const note = { id: uid(), name: 'Nouvelle note', content: '' };
        list.push(note);
        persist();
        sync?.(note, posOf(note));
        select(note.id);
        const nameInput = $('name');
        if (nameInput) { nameInput.focus(); nameInput.select(); }
    }

    function del(id) {
        remove?.(id);
        const idx = list.findIndex(n => n.id === id);
        list = list.filter(n => n.id !== id);
        currentId = list[Math.min(idx, list.length - 1)]?.id ?? null;
        persist();
        render();
    }

    // Write the field the user is typing in back to the note. Only renderList() is
    // safe to call from here — renderEditor() would rewrite the field being typed
    // in and reset the caret, so rename() refreshes the list alone.
    function save() {
        const note = current();
        if (!note) return;
        note.content = noteSerialize($('area'));
        persist();
        syncSoon?.(note, posOf(note));
    }

    // Toolbar: bold / italic / underline / insertUnorderedList. Fires `input`, which saves.
    function format(cmd) {
        if (!current()) return;
        const area = $('area'), doc = area.ownerDocument;   // a pop-out window's, if moved
        area.focus();
        doc.execCommand('styleWithCSS', false, false);   // <b>, not <span style>
        doc.execCommand(cmd);
    }

    // A shared note shows in every participant's Journal (journal_notes()).
    function share() {
        const note = current();
        if (!note) return;
        note.shared = !note.shared;
        persist();
        renderEditor();
        sync?.(note, posOf(note));
    }

    function rename() {
        const note = current();
        if (!note) return;
        note.name = $('name').value;
        persist();
        renderList();
        syncSoon?.(note, posOf(note));
    }

    return { load, add, select, del, save, rename, share, format, get list() { return list; } };
}

// ── Note formatting ─────────────────────────────────────────────────────────
// A note stays plain text in the database, with light markers: **gras**, *italique*,
// __souligné__ and "- " at the start of a line for a bullet. The panels edit it in a
// contenteditable (noteNodes → DOM, noteSerialize → text), the Journal renders it with
// noteNodes. No HTML is ever stored, so a shared note cannot carry markup to the table.
// shortcut: no escaping — a literal "*x*" typed in a note comes back italic.
const _NOTE_MARK = /\*\*(.+?)\*\*(?!\*)|__(.+?)__|\*(.+?)\*/;
function noteRuns(text, st = {}) {
    const out = [];
    let rest = text;
    for (let m; (m = _NOTE_MARK.exec(rest)); ) {
        if (m.index) out.push({ t: rest.slice(0, m.index), ...st });
        const [inner, k] = m[1] != null ? [m[1], 'b'] : m[2] != null ? [m[2], 'u'] : [m[3], 'i'];
        out.push(...noteRuns(inner, { ...st, [k]: true }));
        rest = rest.slice(m.index + m[0].length);
    }
    if (rest) out.push({ t: rest, ...st });
    return out;
}
// [{ bullet, runs }] per line.
function noteLines(text) {
    return String(text || '').split('\n').map(line => {
        const bullet = line.startsWith('- ');
        return { bullet, runs: noteRuns(bullet ? line.slice(2) : line) };
    });
}
// One <div> per line (what Chrome's contenteditable makes on Enter), consecutive
// bullets in one <ul>. wrap(text) lets the Journal highlight its search matches.
function noteNodes(text, wrap = t => t) {
    const nodes = [];
    let ul = null;
    for (const { bullet, runs } of noteLines(text)) {
        const kids = runs.map(r => {
            let n = wrap(r.t);
            if (r.u) n = el('u', {}, n);
            if (r.i) n = el('i', {}, n);
            if (r.b) n = el('b', {}, n);
            return n;
        });
        if (!kids.length) kids.push(el('br'));
        if (bullet) {
            if (!ul) nodes.push(ul = el('ul'));
            ul.append(el('li', {}, ...kids));
        } else {
            ul = null;
            nodes.push(el('div', {}, ...kids));
        }
    }
    return nodes;
}
// The contenteditable back to marked text. Blocks (div, p, li) are lines; a <br>
// that ends a block is Chrome's placeholder for an empty line, not a line break.
function noteSerialize(root) {
    const lines = [];
    let line = '', bullet = false, open = false;
    const flush = () => { lines.push((bullet ? '- ' : '') + line); line = ''; bullet = false; open = false; };
    const MARK = { B: '**', STRONG: '**', I: '*', EM: '*', U: '__' };
    (function walk(node) {
        for (const c of node.childNodes) {
            if (c.nodeType === 3) { line += c.nodeValue; open = true; continue; }
            if (c.nodeType !== 1) continue;
            const tag = c.tagName;
            if (tag === 'BR') { if (c.nextSibling || node === root) flush(); continue; }
            if (MARK[tag]) {
                if (!c.textContent) continue;
                line += MARK[tag]; walk(c); line += MARK[tag]; open = true;
                continue;
            }
            if (tag === 'UL' || tag === 'OL') { if (open) flush(); walk(c); continue; }
            if (tag === 'DIV' || tag === 'P' || tag === 'LI') {
                if (open) flush();
                bullet = tag === 'LI';
                const before = lines.length;
                walk(c);
                // A block that only wrapped other blocks has no line of its own;
                // one that produced nothing (<div><br></div>) is an empty line.
                if (open || lines.length === before) flush();
                continue;
            }
            walk(c);   // span or anything else: keep its text
        }
    })(root);
    if (open) flush();
    return lines.join('\n');
}

// Camera logging, off by default. The push/lock/device/stats chatter narrated every
// render and every presence change and drowned everything else in the console. The
// state it printed is still available on demand — ariaCamDiag() prints a snapshot,
// and ariaCamLog(true) turns the running commentary back on for the session (which
// ariaCamDiag does itself, so the async pushStats reply still lands).
let camLogOn = false;
function camLog(...a) { if (camLogOn) console.log(...a); }
window.ariaCamLog = (on = true) => (camLogOn = !!on, 'camera logs ' + (camLogOn ? 'ON' : 'OFF'));

// ═══════════════════════════════════════════
//  CAMERA (VDO.ninja push + view)
// ═══════════════════════════════════════════
// Both panels publish one webcam into the GM's VDO.ninja room and view everyone
// else's, and both carried a byte-identical copy of the whole mechanism under
// gm-prefixed names: the single-pusher Web Lock, the push/view URL builders, the
// kill switch, its cross-tab sync, and the 📹 button. That is precisely the
// duplication the deck and notes factories exist to prevent.
//
// What genuinely differs is the work after a state change — the player refreshes the
// Caméras tab and the presence rail, the GM its topbar button and the "Votre caméra"
// preview. That is the `onChange` hook, and nothing else is forked.
//
//   tag        — console prefix ('[VDO]' / '[GM]')
//   sidPrefix  — stream id prefix ('aria_' / 'aria_gm_'; see sidSafe — VDO.ninja
//                allows only [A-Za-z0-9_], so a hyphen would be rewritten under us)
//   lockPrefix — Web Lock name prefix ('aria-push-' / 'aria-gm-push-')
//   frameId    — element id of the hidden push iframe
//   ownerId()  — charId / campaignId; falsy when nothing is open
//   offKey()   — localStorage key for the kill switch, scoped to the owner
//   room()     — active VDO room name, '' when none
//   password() — room password, '' when none
//   onChange() — panel work after any state change (re-render tabs / preview)
//   announce() — republish presence so peers see the new advertised streamId
function makeCamera({ tag, sidPrefix, lockPrefix, frameId,
                      ownerId, offKey, room, password,
                      onChange = () => {}, announce = () => {} }) {
    let off = false, lockHeld = false, _release = null, _abort = null;

    // ── Which physical camera to publish ──────────────────────────────────────
    // Not scoped to the character/campaign: it names a device on *this machine*, so
    // the same choice is right for every character the browser opens, and for the GM
    // panel in the next tab. A machine running OBS has a virtual camera that Chrome
    // is perfectly happy to hand out first, which is how you end up broadcasting
    // OBS's own output back into the table.
    //
    // VDO.ninja matches &videodevice against the *normalised label* — its
    // normalizeDeviceLabel() is `\W+ → _` lowercased, and it tries startsWith, then
    // includes, then an exact deviceId. deviceIds are base64 and would be mangled by
    // that same normalisation, so the label is the only value worth storing.
    const DEV_KEY = 'aria-camera-device', DEV_LIST_KEY = 'aria-camera-device-list';
    const devLabel = l => String(l || '').replace(/\W+/g, '_').toLowerCase();
    let videoDevice = localStorage.getItem(DEV_KEY) || '';
    // Cached so the picker is populated on the next page load instead of sitting
    // empty until the push iframe answers — which it can only do once it has the
    // webcam, several seconds in, and never at all when this tab isn't the pusher.
    let devices = [];
    try { devices = JSON.parse(localStorage.getItem(DEV_LIST_KEY) || '[]'); } catch (_) {}

    // Every log line that carries a VDO.ninja URL goes through this: the room
    // password is enough to join the room and watch the whole table, and these logs
    // get pasted into bug reports.
    const _redact = u => String(u).replace(/([?&]password=)[^&]*/, '$1***');

    // VDO.ninja sanitizes every stream id to [A-Za-z0-9_] (`\W+` → `_`) before it
    // publishes, so `?push=aria-11b0286b` is announced in the room as `aria_11b0286b`
    // — and a viewer asking for `?view=aria-11b0286b` matches nothing and stays
    // black. Apply the same rule here so what we advertise, push and view is the id
    // VDO.ninja actually uses. Also applied to ids received from peers, which may
    // come from an older build that still advertised hyphens.
    const sidSafe = s => String(s || '').replace(/\W+/g, '_');

    // The stream id is a pure function of the owner UUID, so every tab of one
    // participant derives the same one — which is exactly why only one may push.
    const streamId = () => { const id = ownerId(); return id ? sidSafe(sidPrefix + id.slice(0, 8)) : ''; };

    // "Is anyone publishing this stream?" Every term is state that all of the
    // participant's tabs read identically, so they advertise the same id and no
    // consumer can see it flip. Deliberately NOT gated on lockHeld: a non-holding tab
    // would then advertise '' under the same clientId as its pushing sibling.
    const live = () => !!ownerId() && !!room() && !off;

    const cam = {
        get off()      { return off; },
        get lockHeld() { return lockHeld; },
        streamId, live,

        // What presence advertises. Empty unless some tab is actually pushing — an id
        // nobody publishes makes every receiver open a viewer on a dead stream: a
        // black box on each peer's rail and, worse, on the OBS output.
        advertisedId() { return live() ? streamId() : ''; },

        // Viewer URL. &solo is required alongside &room — without it VDO.ninja
        // ignores &view and renders the "Join Room with Camera" landing page. The
        // password is required too: streams pushed into a protected room are
        // encrypted, so a bare ?view=SID stays black.
        // kbps: the bitrate this tile asks the publisher for (&videobitrate), so a
        // small tile costs the sender a fraction of a big one. Omitted = VDO.ninja's
        // default, capped by the sender's &mvb. Every site that compares a frame's src
        // to viewSrc() must pass the same kbps, or the frame reloads on each render.
        viewSrc(sid, muted, kbps) {
            let src = `https://vdo.ninja/?view=${encodeURIComponent(sidSafe(sid))}&autoplay&cleanoutput`;
            if (muted) src += '&muted';
            if (kbps) src += `&videobitrate=${kbps}`;
            if (room()) src += `&solo&room=${encodeURIComponent(room())}`;
            if (password()) src += `&password=${encodeURIComponent(password())}`;
            return src;
        },

        // ── Single-pusher lock ────────────────────────────────────────────────
        // Two tabs would publish into the same room under the same stream id. An
        // exclusive Web Lock names the one tab that owns the webcam: the browser
        // queues the others and releases it when the holder's tab goes away
        // *including a crash*, at which point the next in the queue starts pushing.
        // No TTL to tune, no claim record to read back, no "taking over" state.
        //
        // The lock answers "which tab pushes" and nothing else — see live().
        acquireLock() {
            cam.releaseLock();
            if (!ownerId()) return;
            // Web Locks needs a secure context with a real origin; from file:// it
            // throws. Nothing can push there anyway (getUserMedia refuses too), so
            // assume sole ownership rather than leaving nobody pushing at all.
            if (!navigator.locks) { lockHeld = true; onChange(); return; }
            const ac = new AbortController();
            _abort = ac;
            try {
                navigator.locks.request(lockPrefix + ownerId(), { mode: 'exclusive', signal: ac.signal },
                    () => new Promise(res => {
                        _abort = null; _release = res; lockHeld = true;
                        camLog(tag, 'push lock acquired — this tab owns the webcam');
                        onChange();
                    })
                ).catch(() => {});   // AbortError when we left the queue before being granted
            } catch (_) { lockHeld = true; onChange(); }
        },

        // Leave the queue, or hand the lock to the next tab, on owner switch.
        releaseLock() {
            if (_abort)   { try { _abort.abort(); } catch (_) {} _abort = null; }
            if (_release) { _release(); _release = null; }
            lockHeld = false;
        },

        // ── Kill switch ───────────────────────────────────────────────────────
        // Persisted per owner so a participant who opted out is not re-broadcast by
        // the next page load. The GM decides the room; each participant decides
        // whether to publish into it.
        loadOff() { off = localStorage.getItem(offKey()) === '1'; },

        toggle() {
            off = !off;
            if (ownerId()) localStorage.setItem(offKey(), off ? '1' : '0');
            camLog(tag, 'camera', off ? 'OFF (local)' : 'ON');
            onChange();      // the lock stays ours; we just stop publishing into it
            announce();
        },

        // live() reads the kill switch, so every tab of a participant must agree on
        // it — otherwise two tabs sharing a clientId would advertise different stream
        // ids and the tile would flip between them. `storage` fires only in the
        // *other* tabs, so this never re-enters the tab that made the change.
        // Returns true when it handled the event.
        syncFromStorage(e) {
            if (!ownerId() || e.key !== offKey()) return false;
            const v = e.newValue === '1';
            if (v === off) return false;
            off = v;
            camLog(tag, 'camera', off ? 'OFF' : 'ON', '(synced from another tab)');
            onChange();
            announce();
            return true;
        },

        // ── Push iframe ───────────────────────────────────────────────────────
        // Two separate questions. live() — is this stream being published at all, by
        // this tab or a sibling? — drives the self preview. `shouldPush` adds lock
        // ownership and drives the frame: a tab that isn't the pusher still views
        // what its sibling publishes.
        syncPushFrame() {
            const frame = document.getElementById(frameId);
            if (!frame) { camLog(tag, 'push frame not found: #' + frameId); return; }
            if (!(live() && lockHeld)) {
                const why = off ? 'camera cut locally'
                          : !room() ? 'no vdoRoom (the GM has not set one, or its presence has not arrived)'
                          : !ownerId() ? 'nothing open'
                          : 'another tab holds the push lock';
                camLog(tag, 'NOT PUSHING —', why, '| clearing push iframe |', cam.diag());
                cam.blankPushFrame();
                return;
            }
            // Blank &view: "no streams will play; only publishing will be allowed" —
            // without it the push page joins as a full room client and downloads (and
            // renders) every other guest's video next to the self preview.
            // &audiodevice=0 — NOT &noaudio. &noaudio is a *viewer-side* option: it
            // silences incoming streams and does nothing to what we publish, so the
            // push page kept asking for the microphone. Chrome asks for camera AND
            // mic in one prompt, and denying it fails getUserMedia outright — the
            // webcam then never starts and nothing on screen says why. &audiodevice=0
            // disables the mic before capture, so only the camera is requested.
            // The Accueil's Options › Micro sets 'aria-mic' (per browser, like the
            // camera device); with it on, the mic is published too — table voice.
            const mic = localStorage.getItem('aria-mic') === '1' ? '' : '&audiodevice=0';
            // Bitrate cap (kbps) on each outgoing copy. In a room every viewer gets its
            // own P2P copy, so upload = per-copy bitrate × viewers — uncapped it reached
            // ~24 Mbit/s and saturated the home uplink (ping spikes for the whole
            // house). Viewers ask for less on small tiles (viewSrc kbps); this is the
            // ceiling. 'aria-cam-eco' (Accueil › Options › Qualité caméra, per browser)
            // lowers it for a weak uplink. &limittotalbitrate was dropped: the docs only
            // say it "tries", with no word on how it splits, so it could override the
            // per-tile requests.
            // shortcut: 600/1500 are estimates — tune them after a measured session.
            const mvb = localStorage.getItem('aria-cam-eco') === '1' ? 600 : 1500;
            let src = `https://vdo.ninja/?push=${streamId()}&room=${encodeURIComponent(room())}&view&autostart&webcam${mic}&cleanoutput&mvb=${mvb}`;
            // Without this VDO.ninja takes whatever Chrome offers first, which on a
            // streaming machine is usually the OBS virtual camera.
            if (videoDevice) src += `&videodevice=${encodeURIComponent(videoDevice)}`;
            if (password()) src += `&password=${encodeURIComponent(password())}`;
            if (frame.src === src) { camLog(tag, 'PUSHING (unchanged):', _redact(src)); return; }
            camLog(tag, 'PUSHING:', _redact(src));
            // The load event is the last thing this side can observe by itself.
            // Everything after it happens inside a cross-origin iframe, so ask
            // VDO.ninja directly once it has had time to get the webcam.
            frame.onload = () => {
                camLog(tag, 'push iframe loaded — requesting VDO.ninja stats + device list in 5s');
                setTimeout(() => { cam.pushStats(); cam.askDevices(); }, 5000);
            };
            frame.src = src;
        },

        // Blank the push iframe without touching the kill switch — for leaving a
        // character/campaign, where the owner id is about to stop resolving.
        // 'about:blank', never '': an empty src resolves to the page's own URL and
        // would load a second copy of the whole app inside the hidden iframe.
        blankPushFrame() {
            const frame = document.getElementById(frameId);
            if (frame && frame.src && frame.src !== 'about:blank') {
                camLog(tag, 'push iframe blanked — the webcam is released');
                frame.onload = null;   // don't run the stats probe against about:blank
                frame.src = 'about:blank';
            }
        },

        // Sync the 📹 kill-switch button. Hidden while no room is set — nothing is
        // published either way then, so the control would be a no-op.
        renderToggle(btnId) {
            const btn = document.getElementById(btnId);
            if (!btn) return;
            btn.style.display = room() ? '' : 'none';
            btn.classList.toggle('off', off);
            btn.textContent = off ? '🚫' : '📹';
            btn.title = off ? 'Caméra coupée — cliquer pour rétablir' : 'Couper ma caméra';
        },

        // ── Diagnostics ───────────────────────────────────────────────────────
        // The picture crosses four boundaries before it exists: the GM's presence
        // data has to carry a room, this tab has to win the Web Lock, the kill
        // switch has to be off, and a cross-origin iframe has to actually be granted
        // the webcam. None of them reports failure back here, and each one failing
        // looks identical from the outside (a black tile, or no tile). So print every
        // term at once rather than guessing which one stopped.
        diag() {
            const frame = document.getElementById(frameId);
            return {
                tag,
                owner:        ownerId() || '(none — no character/campaign open)',
                room:         room() || '(none — no picture is possible without it)',
                password:     password() ? '(set)' : '(none)',
                killSwitch:   off ? 'CUT — this participant opted out' : 'on',
                lockHeld:     lockHeld ? 'yes — this tab owns the webcam' : 'no — another tab of this participant is pushing, or the grant has not landed',
                live:         live(),
                streamId:     streamId() || '(none)',
                advertisedId: cam.advertisedId() || '(empty — peers will not open a tile for us)',
                pushFrame:    !frame ? `(missing #${frameId})`
                              : (!frame.src || frame.src === 'about:blank') ? '(blank — not publishing)'
                              : _redact(frame.src),
                protocol:        location.protocol,
                isSecureContext: window.isSecureContext,
                webLocks:        !!navigator.locks,
                mediaDevices:    !!navigator.mediaDevices,
            };
        },
        logDiag(why) { console.log(tag, 'CAM DIAG' + (why ? ' — ' + why : ''), cam.diag()); },

        // Ask the push iframe what VDO.ninja itself sees. This is the only signal
        // that crosses the iframe boundary: local state can say "we should be
        // publishing" while the webcam was never granted, or granted and reaching
        // nobody. total_outbound_connections in the reply is the number that settles
        // it. The answer arrives asynchronously on the message listener below.
        // ── Camera device picker ──────────────────────────────────────────────
        // The parent page can't enumerate cameras usefully: enumerateDevices() returns
        // blank labels until *this origin* has been granted the camera, and it never
        // is — the push iframe owns the webcam and it is a different origin. So ask
        // the iframe, which does have the grant. The answer lands on the message
        // listener below.
        askDevices() {
            const frame = document.getElementById(frameId);
            if (!frame?.contentWindow || !frame.src || frame.src === 'about:blank') return;
            frame.contentWindow.postMessage({ getDeviceList: true }, '*');
        },
        get videoDevice() { return videoDevice; },
        devices() { return devices.slice(); },

        // Re-src the push iframe onto the chosen camera. There is no documented
        // postMessage to switch device at runtime, so the URL is the switch — which
        // means a reload of the push frame, and a couple of seconds of black for
        // everyone watching. Acceptable for a setting changed once per machine.
        setVideoDevice(v) {
            videoDevice = String(v || '');
            if (videoDevice) localStorage.setItem(DEV_KEY, videoDevice);
            else localStorage.removeItem(DEV_KEY);
            camLog(tag, 'camera device →', videoDevice || '(auto)');
            const frame = document.getElementById(frameId);
            if (frame) frame.src = 'about:blank';   // force syncPushFrame past its "unchanged" check
            cam.syncPushFrame();
            onChange();
        },

        // Fill a <select> with the known cameras. Kept here rather than in each panel
        // because both need exactly this, and the list lives in this closure.
        renderDevicePick(selectId) {
            const sel = document.getElementById(selectId);
            if (!sel) return;
            sel.style.display = room() ? '' : 'none';   // nothing is published without a room
            fill(sel, el('option', { value: '', textContent: 'Caméra : automatique' }),
                ...devices.map(d => el('option', { value: d.value, textContent: d.label })));
            // A device saved on a previous run may not be plugged in now; keep the
            // stored value selectable rather than silently falling back to automatic.
            if (videoDevice && !devices.some(d => d.value === videoDevice)) {
                sel.appendChild(el('option', { value: videoDevice, textContent: videoDevice + ' (absente)' }));
            }
            sel.value = videoDevice;
            sel.onchange = () => cam.setVideoDevice(sel.value);
        },

        pushStats() {
            const frame = document.getElementById(frameId);
            if (!frame?.contentWindow || !frame.src || frame.src === 'about:blank') {
                camLog(tag, 'pushStats: no push iframe loaded — nothing to ask');
                return;
            }
            camLog(tag, 'pushStats: asking VDO.ninja…');
            frame.contentWindow.postMessage({ getStats: true }, '*');
        },
    };

    // What the push iframe reports about itself. VDO.ninja posts its own actions to
    // the parent window and answers {getStats:true}; both are logged verbatim,
    // because a device-permission failure inside that iframe is otherwise completely
    // invisible from here — the app goes on believing it is publishing.
    window.addEventListener('message', e => {
        const frame = document.getElementById(frameId);
        if (!frame || !e.source || e.source !== frame.contentWindow) return;
        const d = e.data;
        if (d && d.deviceList) {
            // A flat array of MediaDeviceInfo-shaped entries; we only publish video.
            devices = (Array.isArray(d.deviceList) ? d.deviceList : [])
                .filter(x => x && x.kind === 'videoinput' && x.label)
                .map(x => ({ value: devLabel(x.label), label: x.label }));
            camLog(tag, 'cameras ←', devices.map(x => x.label).join(' | ') || '(none reported)');
            try { localStorage.setItem(DEV_LIST_KEY, JSON.stringify(devices)); } catch (_) {}
            onChange();
        } else if (d && d.stats) {
            const out = d.stats.total_outbound_connections;
            camLog(tag, 'push stats ←', out === 0 ? 'NOBODY IS RECEIVING THIS STREAM (0 outbound)' : `${out} outbound connection(s)`, d.stats);
        } else if (d && d.action) {
            camLog(tag, 'push action ←', d.action, d.value ?? '');
        } else {
            camLog(tag, 'push message ←', d);
        }
    });

    return cam;
}

// ═══════════════════════════════════════════
//  FILE VIEWER
// ═══════════════════════════════════════════
// The modal that previews a granted/uploaded file. Both panels had a line-for-line
// copy differing only in the `gm-` id prefix — the same shape makeDeck already
// takes a prefix for.
//
//   prefix — element id prefix: '' for the player, 'gm-' for the GM
//   files  — () => the list to look the id up in (playerFiles / gmFiles)
function makeFileViewer({ prefix = '', files }) {
    const $ = suffix => document.getElementById(prefix + suffix);
    return {
        open(fileId) {
            const f = files().find(x => x.id === fileId);
            if (!f) return;
            $('fv-title').textContent = f.name;
            const body = $('fv-body');
            fill(body);
            // f.type can be missing on a malformed grant or an old row — guard it.
            // The URL is remote-controlled (grants travel over Ably), so a
            // javascript: src would execute in this origin: _fileUrl or nothing.
            const url = _fileUrl(f.url);
            const type = f.type || '';
            if (url && type.startsWith('image/')) {
                const img = el('img', { className: 'fv-image', src: url });
                body.append(img);
                wireImageZoom(img);
            } else if (url && type === 'application/pdf') {
                body.append(el('iframe', { className: 'fv-iframe', src: url }));
            } else if (url && type.startsWith('text/')) {
                const pre = el('pre', { className: 'fv-text', textContent: 'Chargement…' });
                body.append(pre);
                fetch(url).then(r => r.text())
                    .then(t => { pre.textContent = t; })
                    .catch(() => { pre.textContent = 'Erreur de chargement.'; });
            } else {
                body.append(el('div', { className: 'fv-unsupported' },
                    el('div', { className: 'fv-unsupported-icon', textContent: fileIcon(type) }),
                    el('div', { className: 'fv-unsupported-name', textContent: f.name }),
                    url && el('a', { className: 'fv-download-link', href: url, target: '_blank',
                        rel: 'noopener', textContent: 'Ouvrir dans un nouvel onglet' })));
            }
            carryTo(activeDoc(), $('file-viewer-scrim'), $('file-viewer-modal'));   // the window it was opened from
            $('file-viewer-scrim').classList.add('show');
            $('file-viewer-modal').classList.add('show');
        },
        close() {
            $('file-viewer-scrim').classList.remove('show');
            $('file-viewer-modal').classList.remove('show');
            fill($('fv-body'));
        },
    };
}

// Three-letter badge for a MIME type, shown on file rows and in the viewer's
// unsupported-type fallback.
function fileIcon(type) {
    if (!type) return 'DOC';
    if (type.startsWith('image/')) return 'IMG';
    if (type === 'application/pdf') return 'PDF';
    if (type.startsWith('text/')) return 'TXT';
    return 'DOC';
}

// ═══════════════════════════════════════════
//  CONFIG MODAL
// ═══════════════════════════════════════════
let config = JSON.parse(localStorage.getItem('aria-config') || '{}');

function toggleConfig() {
    const ui = document.getElementById('cfg-ui-toggle');
    if (ui) ui.textContent = UI_OLD ? 'Interface : ancienne — passer à la nouvelle' : "Interface : nouvelle — passer à l'ancienne";
    const fx = document.getElementById('cfg-map-fx');
    if (fx) fx.textContent = mapAnimLabel();
    document.getElementById('config-modal').classList.toggle('show');
    document.getElementById('config-scrim').classList.toggle('show');
}

// Pan/zoom an <img> with the wheel and drag (file previews, monster art).
function wireImageZoom(img) {
    let scale = 1, tx = 0, ty = 0;
    const apply = () => { img.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`; };
    img.addEventListener('wheel', e => {
        e.preventDefault();
        const ns = Math.min(6, Math.max(1, scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
        const rect = img.getBoundingClientRect();
        const cx = e.clientX - rect.left, cy = e.clientY - rect.top;
        tx -= cx * (ns / scale - 1);
        ty -= cy * (ns / scale - 1);
        scale = ns;
        if (scale === 1) { tx = 0; ty = 0; }
        apply();
    }, { passive: false });
    img.addEventListener('mousedown', e => {
        if (scale === 1) return;
        e.preventDefault();
        const sx = e.clientX - tx, sy = e.clientY - ty;
        img.classList.add('panning');
        const move = ev => { tx = ev.clientX - sx; ty = ev.clientY - sy; apply(); };
        const up = () => { img.classList.remove('panning'); document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
    });
    img.addEventListener('dblclick', e => { e.preventDefault(); scale = 1; tx = 0; ty = 0; apply(); });
}

// ═══════════════════════════════════════════
//  SAVE KEY GATEWAY
// ═══════════════════════════════════════════
let saveKey = localStorage.getItem('aria-save-key') || null;
let _pendingNewKey = null;

// Check whether Supabase sync is configured and a save key is available. Every
// table but overlay_configs is behind RLS now, so a save key without a session
// reads and writes nothing — being signed in is part of being ready.
function _supabaseReady() { return !!SUPABASE_URL && !!SUPABASE_ANON_KEY && !!saveKey && sbSignedIn(); }

// Signing in happens on Connexion (index.html) only; without a session the panel
// sends you there. Signed in, the gateway is the save-key stage — shown only to an
// account that owns no save yet: a new save, or claiming an old key.
function showGateway(stage) {
    const signedIn = sbSignedIn();
    if (stage === 'auth' || !signedIn) { location.replace('../index.html'); return; }
    _pendingNewKey = uid();
    document.getElementById('gateway-key-display').textContent = _pendingNewKey;

    const who = document.getElementById('gateway-account');
    if (who) {
        who.style.display = signedIn ? '' : 'none';
        const label = document.getElementById('gateway-account-mail');
        if (label) label.textContent = sbUserEmail();
    }
    const cancel = document.getElementById('gateway-cancel');
    if (cancel) cancel.style.display = saveKey ? '' : 'none';
    document.getElementById('file-gateway').style.display = 'flex';
    gateBackdrop(true);
}

// The stone arch behind the gateway and selection screens; torn down in the app.
let _gateBg = null;
function gateBackdrop(on) {
    if (on && !_gateBg) _gateBg = ariaBg.mount('arch', document.getElementById('dungeon-bg-root'));
    else if (!on && _gateBg) { _gateBg.destroy(); _gateBg = null; }
}

// Sign out and go back to Connexion. The local data stays: it belongs to the save
// key, and clearing it here would lose anything not yet synced.
// "← Seuil": back to the campaign's Accueil (a join code works as well as an id),
// or to the Hub when the panel sits at no campaign.
function goSeuil(camp) {
    location.assign(camp ? 'aria-accueil.html?camp=' + encodeURIComponent(camp) : 'aria-hub.html');
}

function signOut() {
    sbSignOut();
    saveKey = null;
    localStorage.removeItem('aria-save-key');
    location.assign('../index.html');
}

// Adopt the account's own save key, or ask which one to set up. Shared by the
// sign-in path and by the reload path, so both resolve the key the same way.
async function enterWithSession() {
    const owned = await sbOwnedSaves();
    // sbOwnedSaves() returns [] both for a new account and for a session whose
    // refresh token died in _sbFetch. Those need different stages, and only the
    // session says which: offering "new save / claim a key" to a signed-out user
    // would land on a write nothing can accept.
    if (!sbSignedIn()) { showGateway('auth'); return; }

    // One account can hold both a player save and a GM save — `type` is what tells
    // them apart, and only this panel knows which one it is.
    const mine = owned.find(r => r.type === ARIA.role) || owned[0];
    if (!mine) { showGateway('keys'); return; }   // nothing yet: new save, or claim an old key

    saveKey = mine.save_key;
    localStorage.setItem('aria-save-key', saveKey);
    const ok = await loadFromSupabase();
    hideGateway();
    showSelectionScreen();
    if (ok) ARIA.syncAll();
    ARIA.afterRestore();
}

// Hide the file-gateway panel.
function hideGateway() {
    document.getElementById('file-gateway').style.display = 'none';
}

// Copy the displayed save key to the clipboard.
function copyGatewayKey() {
    const key = document.getElementById('gateway-key-display').textContent;
    navigator.clipboard.writeText(key).catch(() => {});
    const btn = document.getElementById('gateway-copy-btn');
    if (btn) { btn.textContent = 'Copié !'; setTimeout(() => { btn.textContent = 'Copier'; }, 2000); }
}

// Confirm new save key creation: persist it, create the Supabase row, and sync data.
async function confirmNewKey() {
    if (!_pendingNewKey) return;
    saveKey = _pendingNewKey;
    localStorage.setItem('aria-save-key', saveKey);
    // `owner` is not sent: the column defaults to auth.uid(), so the row belongs to
    // whoever is signed in. Sending it from here would be a second place to get it
    // wrong, and RLS would reject any value but this one anyway.
    await sbUpsert('saves', { save_key: saveKey, type: ARIA.role });
    await ARIA.syncAll();
    hideGateway();
    showSelectionScreen();
}

// Attach a save key created before accounts existed to the signed-in account.
//
// This used to just verify the key existed and adopt it locally, because the key
// was the whole access control. It no longer is: claim_save_key() writes the
// ownership row-side, and until it succeeds RLS returns nothing for that key — so
// adopting it locally without claiming would give a panel that syncs into a void.
async function submitExistingKey() {
    const input = document.getElementById('gateway-key-input');
    const key = input ? input.value.trim() : '';
    if (!key) return;
    if (!sbSignedIn()) { showGateway('auth'); return; }   // session expired while the panel was open

    if (!await sbClaimSaveKey(key)) {
        alert('Clé introuvable, ou déjà rattachée à un autre compte.');
        return;
    }
    // Switching keys: drop the old key's local data so it never merges into the new one.
    if (saveKey && key !== saveKey) ARIA.clearLocal();
    saveKey = key;
    localStorage.setItem('aria-save-key', key);
    await loadFromSupabase();
    hideGateway();
    showSelectionScreen();
    ARIA.afterRestore();
}

// Update the save-key status label on the selection screen.
// The account is what the row identifies now, so it shows the address rather than
// eight characters of a UUID. The key itself is still behind `Copier` — the OBS
// overlay URL is built from it.
function updateSaveKeyStatus() {
    const label = document.getElementById('sel-save-label');
    if (!label) return;
    label.textContent = sbUserEmail() || (saveKey ? saveKey.slice(0, 8) + '…' : '—');
    label.className = 'sel-save-label' + (saveKey ? ' connected' : '');
}

// Open the claim panel and focus its input. Reachable from the selection screen so
// a key from before accounts can still be attached after the fact.
function changeSaveKey() {
    showGateway('keys');
    const input = document.getElementById('gateway-key-input');
    if (input) input.focus();
}

// Copy the current save key to the clipboard.
function copySaveKey() {
    if (!saveKey) return;
    navigator.clipboard.writeText(saveKey).catch(() => {});
    const btns = document.querySelectorAll('.sel-save-btn');
    const copyBtn = [...btns].find(b => b.textContent === 'Copier');
    if (copyBtn) { copyBtn.textContent = 'Copié !'; setTimeout(() => { copyBtn.textContent = 'Copier'; }, 2000); }
}

// ═══════════════════════════════════════════
//  OVERLAY ROUTE CHANNEL
// ═══════════════════════════════════════════
// The OBS overlay URL used to carry ?overlay= and ?campaign=, so it had to be
// re-copied into OBS on every campaign/character switch. It now carries only the
// save key, and this channel answers "which campaign/character is that save key
// currently playing" — live. The overlay reloads itself with the new pair.
//
// Global channel (not campaign-scoped): the save key is what it is keyed on, and
// that is also what the overlay URL carries. The overlay asks with 'hello' on
// startup rather than relying on message history, so it can be (re)started at any
// time, before or after the panel.
let _routeCh = null;

function initRouteChannel(ably) {
    _routeCh = null;
    if (!ably || !saveKey) return;
    _routeCh = ably.channels.get('aria-route-' + saveKey);
    _routeCh.subscribe('hello', () => publishRoute());
    publishRoute();
}

function publishRoute() {
    if (!_routeCh) return;
    _routeCh.publish('route', { mode: ARIA.role, overlay: ARIA.overlayId(), campaign: ARIA.joinCode() || '' });
}

// Cancel key entry: return to the gateway if no key exists, else just hide it.
function cancelGateway() {
    if (saveKey) { hideGateway(); } else { showGateway(); }
}

// On load: the session decides. Without one, nothing can be read at all, so the
// gateway comes up on its sign-in stage rather than trying and failing silently.
//
// enterWithSession() does the rest — including the push-back sync, which only runs
// when the load succeeded: after a failed (offline) load, syncing would overwrite
// newer remote data with stale local state.
async function tryRestoreSupabase() {
    if (!sbSignedIn()) { showGateway('auth'); return; }
    await enterWithSession();
}

// ═══════════════════════════════════════════
//  SPLIT-PANE TAB ENGINE (design frames 22-24)
// ═══════════════════════════════════════════
// openPanes lists the open tabs left → right; paneWeights holds their relative
// widths (normalized to sum 100). Panes are the existing .tab-content divs
// (classes + inline grid placement only — never reparented, so camera iframes are
// untouched). No pane-count limit.
//
// renderTabLayout() is NOT here: each panel does its own post-layout work (the GM
// refreshes its player cards and push iframe, the player its cameras grid and
// presence rail). Everything below calls it by name, resolved at call time.
let openPanes = ['tab-skills'];
let paneWeights = [100];
let focusIdx = 0;

// ═══════════════════════════════════════════
//  COFFRES — shared inventories (a ship's cargo and purse, a group chest…)
// ═══════════════════════════════════════════
// The GM prepares them (Coffres tab: name, shared or not — its own rows); players see
// the shared ones in their Inventaire. The contents (items, purse) change only through
// stash_op() (specs/campaign_stashes.sql), for the GM and the players alike, GM online
// or not: an op is a delta applied under a row lock, so two players clicking + at once
// add up. sendStashOp() applies it here at once with applyStashOp (the same rule), then
// keeps the server's answer; `stash-changed` on aria-damage tells the others to reload.
const STASH_COINS = {
    ancient: [
        { key: 'couronne', label: 'Couronne', color: '#eca456' },
        { key: 'orbe',     label: 'Orbe',     color: '#b8c4cc' },
        { key: 'sceptre',  label: 'Sceptre',  color: '#c87533' },
        { key: 'sou',      label: 'Roi',      color: '#8a8a94' },   // iron coin, « roi » in the rules; key stays 'sou' (stored data)
    ],
    contemporary: [{ key: 'francs', label: 'Francs', color: '' }],
};
function stashCoins(ariaType) { return STASH_COINS[ariaType === 'contemporary' ? 'contemporary' : 'ancient']; }

// Apply one op to `stashes` in place; true when something changed. Mirrors stash_op():
// the GM ({ gm: true }) reaches hidden stashes too, a player the visible ones. item-add
// adds `qty` (default 1) to the item of that name, any case, else makes a row; a
// quantity never goes below 0 — the op is refused instead (a « Prendre » on an item
// someone just took fails). Coins are clamped at 0.
function applyStashOp(stashes, op, ariaType, { gm = false } = {}) {
    const o = op || {};
    const s = (stashes || []).find(x => x.id === o.stash && (gm || x.visible));
    if (!s) return false;
    s.items ||= []; s.money ||= {};
    const name = v => String(v ?? '').trim().slice(0, 80);
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const d = Math.trunc(_finiteNum(o.d) ?? 0);
    const it = s.items.find(i => i.id === o.item);
    switch (o.t) {
        case 'item-add': {
            const n = name(o.name);
            if (!n) return false;
            const q = clamp(Math.trunc(_finiteNum(o.qty) ?? 1), 1, 99999);
            const same = s.items.find(i => String(i.name ?? '').toLowerCase() === n.toLowerCase());
            if (same) { same.qty = Math.min(99999, (same.qty || 0) + q); return true; }
            if (s.items.length >= 200) return false;
            s.items.push({ id: uid(), name: n, qty: q });
            return true;
        }
        case 'item-qty': {
            if (!it || !d) return false;
            const q = (it.qty || 0) + clamp(d, -1000, 1000);
            if (q < 0) return false;
            it.qty = Math.min(99999, q);
            return true;
        }
        case 'item-name': {
            const n = name(o.name);
            if (!it || !n || n === it.name) return false;
            it.name = n;
            return true;
        }
        case 'item-del':
            if (!it) return false;
            s.items.splice(s.items.indexOf(it), 1);
            return true;
        case 'money':
            if (!d || !stashCoins(ariaType).some(c => c.key === o.key)) return false;
            s.money[o.key] = clamp((s.money[o.key] || 0) + clamp(d, -1e6, 1e6), 0, 1e9);
            return true;
    }
    return false;
}

// Send one op: applied here at once, then by stash_op(). The server's stash replaces
// ours once no other op of this page is in flight on it (an earlier answer would undo
// a later click). Resolves true when the server took it; on false the caller reloads,
// since the change shown here is then wrong. `getStashes` is read after the await:
// the list may have been replaced meanwhile.
const _stashInFlight = new Map();
function stashBusy(id) { return (_stashInFlight.get(id) || 0) > 0; }
async function sendStashOp(getStashes, op, ariaType, { gm = false, charId = null, onChange = () => {} } = {}) {
    if (!applyStashOp(getStashes(), op, ariaType, { gm })) return false;
    onChange();
    _stashInFlight.set(op.stash, (_stashInFlight.get(op.stash) || 0) + 1);
    const { data } = await sbRpc('stash_op', { p_stash: op.stash, p_op: op, p_char: charId });
    _stashInFlight.set(op.stash, _stashInFlight.get(op.stash) - 1);
    if (data && !stashBusy(op.stash)) {
        const s = getStashes().find(x => x.id === op.stash);
        if (s) { stashTakeContents(s, data); onChange(); }
    }
    return !!data;
}
// Copy a server row's contents (stash_op / stash_list / the table) onto a stash.
function stashTakeContents(s, row) {
    s.items = Array.isArray(row?.items) ? row.items.filter(i => i && typeof i === 'object').slice(0, 200) : [];
    s.money = row?.money && typeof row.money === 'object' && !Array.isArray(row.money) ? row.money : {};
}

// The +/- quantity control of an inventory, vials or stash row.
function qtyCtrl(value, dec, inc, decDisabled, incDisabled) {
    return el('div', { className: 'inv-qty-ctrl' },
        el('button', { className: 'qty-btn', textContent: '−', disabled: !!decDisabled, onclick: dec }),
        el('span', { className: 'inv-qty-val', textContent: value }),
        el('button', { className: 'qty-btn', textContent: '+', disabled: !!incDisabled, onclick: inc }));
}

// One stash: purse, items, add field. `onOp(op)` sends the op (sendStashOp). `head`
// replaces the title (the GM's rename / shared / delete tools); `onTake(item)` adds a
// « Prendre » button per item (the player's: one unit into their own inventory).
function stashCard(s, ariaType, onOp, { readOnly = false, head = null, onTake = null } = {}) {
    const m = s.money || {};
    const op = o => onOp({ stash: s.id, ...o });
    const coin = c => el('div', { className: 'money-box' },
        el('span', { className: 'money-box-label', textContent: c.label },
            c.color && el('span', { className: 'money-box-dot', style: { color: c.color }, textContent: '●' })),
        el('div', { className: 'money-box-ctrl' },
            el('button', { className: 'qty-btn', textContent: '−', disabled: readOnly, onclick: () => op({ t: 'money', key: c.key, d: -1 }) }),
            el('input', { className: 'money-box-input', type: 'text', inputMode: 'numeric', value: m[c.key] ?? 0, disabled: readOnly,
                dataset: { v: String(m[c.key] ?? 0) },
                oninput: e => { e.target.value = e.target.value.replace(/[^0-9]/g, ''); },
                onchange: e => { e.target.dataset.v = e.target.value; op({ t: 'money', key: c.key, d: (parseInt(e.target.value) || 0) - (m[c.key] || 0) }); } }),
            el('button', { className: 'qty-btn', textContent: '+', disabled: readOnly, onclick: () => op({ t: 'money', key: c.key, d: 1 }) })));
    const add = el('input', { className: 'inv-name-input', placeholder: 'Nouvel objet…', maxLength: 80, dataset: { v: '', add: '1', stash: s.id } });
    // Emptied before the op: a GM applies it at once, and a field still holding text
    // would hold the re-render back (see renderStashList).
    const doAdd = () => { const name = add.value.trim(); add.value = ''; if (name) op({ t: 'item-add', name }); };
    add.onkeydown = e => { if (e.key === 'Enter') doAdd(); };
    const items = s.items || [];
    return el('div', { className: 'stash-card' + (onTake && !readOnly ? ' has-take' : '') },
        el('div', { className: 'stash-head' }, head || el('span', { className: 'stash-name', textContent: s.name || 'Coffre' })),
        el('div', { className: 'inv-money-grid' }, stashCoins(ariaType).map(coin)),
        items.length ? items.map(it => el('div', { className: 'inv-row' },
            el('input', { className: 'inv-name-input', value: it.name || '', maxLength: 80, disabled: readOnly, dataset: { v: it.name || '' },
                onchange: e => { e.target.dataset.v = e.target.value; op({ t: 'item-name', item: it.id, name: e.target.value }); } }),
            qtyCtrl(it.qty ?? 0, () => op({ t: 'item-qty', item: it.id, d: -1 }), () => op({ t: 'item-qty', item: it.id, d: 1 }),
                readOnly || !it.qty, readOnly),
            el('div', { className: 'inv-row-acts' },
                onTake && !readOnly && el('button', { className: 'stash-take', textContent: 'Prendre', disabled: !it.qty,
                    title: 'Prendre 1 dans mon inventaire', onclick: () => onTake(it) }),
                !readOnly && el('button', { className: 'del-btn', textContent: '✕', title: 'Retirer',
                    onclick: () => op({ t: 'item-del', item: it.id }) }))))
            : el('div', { className: 'stash-empty', textContent: 'Vide.' }),
        !readOnly && el('div', { className: 'stash-add' }, add,
            el('button', { className: 'stash-add-btn', textContent: '+ Ajouter', onclick: doAdd })));
}

// Render a list of stashes into `box`. A state arriving while a field holds unsent
// text (its value differs from the rendered one, `data-v`) waits for it to lose focus,
// or it would eat the text. The add field keeps the focus across the re-render, so
// items can be added one after another.
function renderStashList(box, stashes, ariaType, onOp, opts = {}) {
    if (!box) return;
    const a = document.activeElement;
    const inBox = a?.tagName === 'INPUT' && box.contains(a);
    if (inBox && a.type !== 'checkbox' && a.value !== (a.dataset.v ?? '')) {
        box._stashLater = () => renderStashList(box, stashes, ariaType, onOp, opts);
        if (!box._stashBound) {
            box._stashBound = true;
            box.addEventListener('focusout', () => setTimeout(() => {
                if (box.contains(document.activeElement)) return;
                const later = box._stashLater; box._stashLater = null; later?.();
            }));
        }
        return;
    }
    box._stashLater = null;
    const refocus = inBox && a.dataset.add ? a.dataset.stash : null;
    fill(box, (stashes || []).map(s => stashCard(s, ariaType, onOp, { readOnly: opts.readOnly, head: opts.head?.(s), onTake: opts.onTake })));
    if (refocus) [...box.querySelectorAll('input[data-add]')].find(i => i.dataset.stash === refocus)?.focus();
}

// ═══════════════════════════════════════════
//  DRAWER LAYOUT — vue de jeu (specs/2026-11-25-vue-de-jeu-design.md)
// ═══════════════════════════════════════════
// Replaces the split panes when the panel sets ARIA.drawers(). The same .tab-content
// divs are reused, never reparented: one of them may be the *stage* (the centre of
// the screen — the map, or the cameras when there is none, from ARIA.stagePane()),
// and at most one other is open as a *drawer* over it. A *side* pane
// (ARIA.sidePane() — the cameras, when the map holds the centre) sits in the right
// column. openPanes keeps meaning "the panes on screen" ([stage, side, drawer]), so
// every openPanes.includes(...) check in
// the panels keeps working. `?ui=old` turns all of this off for one release.
// The choice also sticks per browser (`aria-ui` = 'old', set by the Configuration switch,
// so links and reloads keep it); `?ui=old` / `?ui=new` in the URL win over it.
const UI_OLD = (() => {
    if (typeof location === 'undefined') return false;
    const q = new URLSearchParams(location.search).get('ui');
    if (q) return q === 'old';
    try { return localStorage.getItem('aria-ui') === 'old'; } catch { return false; }
})();
// Configuration switch: remember the other interface and reload without ?ui=.
function toggleUiOld() {
    try { if (UI_OLD) localStorage.removeItem('aria-ui'); else localStorage.setItem('aria-ui', 'old'); } catch {}
    const u = new URL(location.href);
    u.searchParams.delete('ui');
    location.assign(u.href);
}
let drawerPane = null;

function drawerMode() { return !!ARIA.drawers?.(); }

// Turn the old tab bar into the section rail. `spec` is [[tabId, label]] in rail
// order; a null label keeps the button (the layout engine still reads its
// display) but hides it from the rail. Each panel calls this from its
// mountPlayUI(), at load, before anything is rendered.
function mountPlayRail(spec) {
    document.body.classList.add('ui-play');
    const rail = document.querySelector('.content > .tabs');
    rail.classList.add('play-rail');
    rail.setAttribute('aria-label', 'Sections');
    document.querySelector('.main').prepend(rail);
    spec.forEach(([id, label]) => {
        const b = rail.querySelector(`.tab-btn[data-tab="${id}"]`);
        if (!b) return;
        if (label) b.textContent = label; else b.classList.add('rail-hidden');
        b.onclick = () => toggleDrawer(id);   // replaces the inline switchTab()
        rail.appendChild(b);
    });
    mountDrawerGrip();
    mountSideFold();
    document.addEventListener('keydown', e => {
        // Esc first puts a map tool down (ARIA.escape), then closes the drawer.
        if (e.key === 'Escape' && (ARIA.escape?.() || closeDrawer())) { e.preventDefault(); return; }
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
        // Letter shortcuts of the map (M measure, F follow the GM), ARIA.keys.
        const fn = ARIA.keys?.()?.[e.key.toLowerCase()];
        if (fn) { e.preventDefault(); fn(); return; }
        // 1-8 open the rail's sections in order, never while typing.
        if (!/^[1-8]$/.test(e.key)) return;
        const btns = [...rail.querySelectorAll('.tab-btn')].filter(b => b.offsetParent !== null);
        const b = btns[+e.key - 1];
        if (b) { e.preventDefault(); b.click(); }
    });
}
// Drawer width: a grip on the drawer's right edge, one width per pane, per browser
// (`aria-drawer-w` = { paneId: px }); double-click forgets it. The centre makes room
// (margin = --drawer-w, kept equal to the drawer's real width by a ResizeObserver)
// instead of sitting under the drawer.
const _drawerWidths = (() => { try { return JSON.parse(localStorage.getItem('aria-drawer-w') || '{}'); } catch { return {}; } })();
const _drawerRO = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(([e]) => {
    document.querySelector('.main')?.style.setProperty('--drawer-w', e.target.offsetWidth + 'px');
});
function mountDrawerGrip() {
    const main = document.querySelector('.main');
    const grip = el('div', { className: 'drawer-grip', title: 'Glisser pour élargir · double-clic : largeur par défaut' });
    main.append(grip);
    const save = () => { try { localStorage.setItem('aria-drawer-w', JSON.stringify(_drawerWidths)); } catch {} };
    grip.addEventListener('pointerdown', e => {
        const pane = drawerPane && document.getElementById(drawerPane);
        if (!pane || e.button !== 0) return;
        e.preventDefault();
        grip.setPointerCapture(e.pointerId);
        grip.classList.add('dragging');
        const x0 = e.clientX, w0 = pane.offsetWidth;
        const move = ev => { pane.style.width = Math.max(320, w0 + ev.clientX - x0) + 'px'; };
        const end = () => {
            grip.removeEventListener('pointermove', move);
            grip.removeEventListener('pointerup', end);
            grip.removeEventListener('pointercancel', end);
            grip.classList.remove('dragging');
            _drawerWidths[pane.id] = pane.offsetWidth;   // after the CSS max-width clamp
            save();
        };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', end);
        grip.addEventListener('pointercancel', end);
    });
    grip.addEventListener('dblclick', () => {
        if (!drawerPane) return;
        delete _drawerWidths[drawerPane]; save();
        document.getElementById(drawerPane).style.width = '';
    });
}

// The right column (table thread / roll feed) folds to a thin strip, per browser
// (`aria-side-folded`). A dot marks what arrived while it was folded.
function mountSideFold() {
    const main = document.querySelector('.main'), side = document.getElementById('play-side');
    if (!side) return;
    const btn = el('button', { className: 'play-fold', type: 'button' });
    const sync = () => {
        const folded = main.classList.contains('side-folded');
        btn.textContent = folded ? '‹' : '›';
        btn.title = folded ? 'Déplier le fil' : 'Replier le fil';
        if (!folded) btn.classList.remove('unread');
    };
    btn.onclick = () => {
        main.classList.toggle('side-folded');
        try { localStorage.setItem('aria-side-folded', main.classList.contains('side-folded') ? '1' : ''); } catch {}
        sync();
    };
    try { main.classList.toggle('side-folded', localStorage.getItem('aria-side-folded') === '1'); } catch {}
    new MutationObserver(() => { if (main.classList.contains('side-folded')) btn.classList.add('unread'); })
        .observe(side, { childList: true, subtree: true });
    main.append(btn);
    sync();
}

// Below 1280 px the vue de jeu does not fit: a screen over everything says so and
// offers a page that does (the Fiche for a player, the Accueil for the GM). CSS decides
// when it shows; `href()` is read on click, once the campaign is known.
function mountPlayNarrow(label, href) {
    document.body.append(el('div', { className: 'play-narrow' },
        el('div', { className: 'pn-title', textContent: 'Élargissez la fenêtre pour jouer' }),
        el('div', { className: 'pn-sub', textContent: 'La table demande au moins 1280 pixels de large.' }),
        el('a', { className: 'pn-link', href: '#', textContent: label,
                  onclick: e => { e.preventDefault(); location.assign(href()); } })));
}
// Move one existing node (with its ids and handlers) into a new region.
function playMove(sel, toId) {
    const n = document.querySelector(sel);
    if (n) document.getElementById(toId).appendChild(n);
}
function stagePane() { return ARIA.stagePane?.() || null; }

function _tabShown(id) {
    if (isPoppedOut(id)) return false;   // in its own window
    const btn = document.querySelector(`.tab-btn[data-tab="${id}"]`);
    return !!(btn && btn.style.display !== 'none' && document.getElementById(id));
}

// Rail click: open that drawer, or close it when it is the one already open.
function toggleDrawer(id) {
    if (isPoppedOut(id)) return popOutPane(id);   // already in its window: bring it forward
    drawerPane = drawerPane === id ? null : id;
    renderTabLayout();
}
function closeDrawer() {
    if (!drawerPane) return false;
    drawerPane = null;
    renderTabLayout();
    return true;
}

function applyDrawerLayout() {
    const stage = stagePane();
    const side = (ARIA.sidePane?.() || null);
    if (drawerPane && (!_tabShown(drawerPane) || isPoppedOut(drawerPane) || drawerPane === stage || drawerPane === side)) drawerPane = null;
    openPanes = [stage, side, drawerPane].filter(id => id && !isPoppedOut(id));
    _popSync();
    paneWeights = openPanes.map(() => 100 / openPanes.length);
    focusIdx = Math.max(0, openPanes.length - 1);
    const content = document.querySelector('.content');
    if (content) {
        content.classList.remove('split-mode');
        content.style.gridTemplateColumns = '';
        content.querySelectorAll('.split-pane-hdr, .split-divider').forEach(e => e.remove());
        content.classList.toggle('has-stage', !!stage);
        content.classList.toggle('has-side', !!side);
        content.classList.toggle('drawer-open', !!drawerPane);
    }
    // A thread floated over the portraits (player « Fil ») goes back with the drawer.
    if (!drawerPane) document.querySelector('.main')?.classList.remove('fil-open');
    document.querySelectorAll('.tab-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.tab === drawerPane);
        b.classList.remove('open');
        b.classList.toggle('is-stage', b.dataset.tab === stage || b.dataset.tab === side);
    });
    document.querySelectorAll('.tab-content').forEach(t => {
        t.classList.toggle('active', openPanes.includes(t.id));
        t.classList.toggle('stage-pane', t.id === stage);
        t.classList.toggle('side-pane', t.id === side);
        t.classList.toggle('drawer-pane', t.id === drawerPane);
        t.classList.remove('split-primary');
        t.style.gridColumn = ''; t.style.gridRow = '';
        t.style.width = t.id === drawerPane && _drawerWidths[t.id] ? _drawerWidths[t.id] + 'px' : '';
    });
    _drawerRO?.disconnect();
    const dp = drawerPane && document.getElementById(drawerPane);
    if (dp) _drawerRO?.observe(dp);
}

// Restore the persisted pane layout. Called from ARIA.configure(), once the panel
// has supplied its storage key (hidden tabs are pruned later, in renderTabLayout).
function initSplitState() {
    openPanes = [ARIA.defaultPane];
    paneWeights = [100];
    focusIdx = 0;
    _splitHeld = []; _splitFallback = null;
    try {
        const sl = JSON.parse(localStorage.getItem(ARIA.splitKey) || 'null');
        if (sl && Array.isArray(sl.panes) && sl.panes.length) {
            openPanes = [...new Set(sl.panes)];
            paneWeights = (Array.isArray(sl.weights) && sl.weights.length === openPanes.length)
                ? sl.weights.slice() : openPanes.map(() => 1);
        }
    } catch (_) {}
}

// Panes of the saved layout whose tab is not on the page yet — Carte before the GM shows
// a map, Caméras before the room is known, Documents before a grant: [{ id, share, at }],
// share = its fraction of the whole row when it left (the others are renormalized).
// They stay in the saved layout and come back at their place when their tab appears,
// instead of the load trimming them out of it. A pane closed by the user is not held.
let _splitHeld = [];
// The pane shown only because every saved pane was held (null otherwise): it gives way
// to the held ones when they appear, and is never saved in their place.
let _splitFallback = null;
function splitHeld(id) { return _splitHeld.some(h => h.id === id); }

// Put held panes back into (panes, weights) at their place and share of the row.
function _splitMerge(panes, weights, held) {
    const sum = weights.reduce((a, b) => a + b, 0) || 100;
    const rest = Math.max(0.05, 1 - held.reduce((a, h) => a + h.share, 0));
    for (const h of [...held].sort((a, b) => a.at - b.at)) {
        if (panes.includes(h.id)) continue;
        const at = Math.min(h.at, panes.length);
        panes.splice(at, 0, h.id); weights.splice(at, 0, panes.length > 1 ? h.share * sum / rest : 100);
    }
}

function _persistSplit() {
    let panes = openPanes.slice(), weights = paneWeights.slice();
    if (_splitFallback && panes.length === 1 && panes[0] === _splitFallback && _splitHeld.length) { panes = []; weights = []; }
    _splitMerge(panes, weights, _splitHeld);
    if (!panes.length) return;
    localStorage.setItem(ARIA.splitKey, JSON.stringify({ panes, weights: weights.map(w => Math.round(w * 100) / 100) }));
}

function _normWeights() {
    const sum = paneWeights.reduce((a, b) => a + b, 0) || 1;
    paneWeights = paneWeights.map(w => w * 100 / sum);
}

// Back to a single default pane (character/campaign switch).
function resetSplitState() {
    openPanes = [ARIA.defaultPane]; paneWeights = [100]; focusIdx = 0; drawerPane = null;
    _splitHeld = []; _splitFallback = null;
}

// Click on a tab button: classic tab switch — but only in single-pane mode.
// Once a split is open, panes change through drag-to-dock only. Exception:
// under the 900px breakpoint the split collapses to the single tab bar
// (pane headers hidden), so clicks must keep working there.
function switchTab(id, _btn) {
    if (isPoppedOut(id)) return popOutPane(id);   // focuses its window
    // Vue de jeu: a code-driven switch opens that drawer; the default pane (the
    // fallback when a conditional tab disappears) and the stage just re-assert.
    if (drawerMode()) {
        if (id !== ARIA.defaultPane && id !== stagePane()) drawerPane = id;
        return renderTabLayout();
    }
    if (openPanes.length > 1) {
        if (window.innerWidth > 900) return;
        const j = openPanes.indexOf(id);
        if (j > 0) {           // move the clicked pane to the visible front slot
            openPanes.unshift(openPanes.splice(j, 1)[0]);
            paneWeights.unshift(paneWeights.splice(j, 1)[0]);
        } else if (j < 0) {
            openPanes[0] = id; // replace the visible pane, keep the others
        }
    } else {
        openPanes[0] = id;
    }
    focusIdx = 0;
    renderTabLayout();
}

// Shared half of renderTabLayout: prune hidden panes, apply classes and grid
// placement. Each panel's renderTabLayout calls this, then does its own work.
function applyTabLayout() {
    if (drawerMode()) return applyDrawerLayout();
    const tabOn = id => { const b = document.querySelector(`.tab-btn[data-tab="${id}"]`); return !!b && b.style.display !== 'none'; };
    // Held panes whose tab is back return at their place (the fallback pane gives way).
    const back = _splitHeld.filter(h => tabOn(h.id) && !isPoppedOut(h.id) && document.getElementById(h.id));
    if (back.length) {
        if (_splitFallback && openPanes.length === 1 && openPanes[0] === _splitFallback) { openPanes = []; paneWeights = []; focusIdx = 0; }
        _splitFallback = null;
        _splitHeld = _splitHeld.filter(h => !back.includes(h));
        const focused = openPanes[focusIdx];
        _splitMerge(openPanes, paneWeights, back);
        focusIdx = Math.max(0, openPanes.indexOf(focused));
    }
    // Drop panes whose tab was hidden (conditional tabs set display:none on the button);
    // those stay in the saved layout (_splitHeld). A popped-out pane is just dropped.
    const rowSum = paneWeights.reduce((a, b) => a + b, 0) || 1;
    for (let i = openPanes.length - 1; i >= 0; i--) {
        const id = openPanes[i];
        const popped = isPoppedOut(id) || !document.getElementById(id);
        if (popped || !tabOn(id)) {
            if (!popped && !splitHeld(id)) _splitHeld.push({ id, share: paneWeights[i] / rowSum, at: i });
            openPanes.splice(i, 1); paneWeights.splice(i, 1);
            if (focusIdx > i) focusIdx--;
        }
    }
    if (!openPanes.length) {
        // The default pane, else the first tab still on this page (one may be in its own window).
        const here = id => !isPoppedOut(id) && _docGetById.call(document, id)
            && document.querySelector(`.tab-btn[data-tab="${id}"]`)?.style.display !== 'none';
        const first = [ARIA.defaultPane, ...[...document.querySelectorAll('.tab-btn')].map(b => b.dataset.tab)].find(here);
        openPanes = first ? [first] : []; paneWeights = first ? [100] : [];
        _splitFallback = _splitHeld.length ? first : null;
    }
    if (focusIdx >= openPanes.length) focusIdx = openPanes.length - 1;
    _normWeights();
    const split = openPanes.length > 1;
    const content = document.querySelector('.content');
    content?.classList.toggle('split-mode', split);
    document.querySelectorAll('.tab-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.tab === openPanes[focusIdx]);
        b.classList.toggle('open', b.dataset.tab !== openPanes[focusIdx] && openPanes.includes(b.dataset.tab));
    });
    document.querySelectorAll('.tab-content').forEach(t => {
        const i = openPanes.indexOf(t.id);
        t.classList.toggle('active', i >= 0);
        t.classList.toggle('split-primary', i === 0);
        if (i >= 0 && split) { t.style.gridColumn = String(2 * i + 1); t.style.gridRow = '3'; }
        else { t.style.gridColumn = ''; t.style.gridRow = ''; }
    });
}

// Finish a layout pass: rebuild the split chrome and persist. Panels call this at
// the end of their renderTabLayout, after their own pane-specific work.
function finishTabLayout() {
    // Drawers never split, and their pane list must not overwrite the layout the
    // old interface (?ui=old) restores from ARIA.splitKey.
    if (drawerMode()) return;
    updateSplitChrome();
    _persistSplit();
}

let _dockDrag = null;          // { tabId, label, started, startX, startY, insert }
let _dockSuppressClick = false;
let _dividerDrag = null;       // { idx } — divider between panes idx and idx+1

// Human label for a tab (the button's text).
function tabLabel(id) {
    const btn = document.querySelector(`.tab-btn[data-tab="${id}"]`);
    return btn ? btn.textContent.trim() : '';
}

// Rebuild the split chrome (pane headers + dividers) to match the pane list.
function updateSplitChrome() {
    const content = document.querySelector('.content');
    if (!content) return;
    content.querySelectorAll('.split-pane-hdr, .split-divider').forEach(e => e.remove());
    if (openPanes.length < 2) { content.style.gridTemplateColumns = ''; return; }
    _applySplitColumns();
    openPanes.forEach((id, i) => {
        const close = el('button', { className: 'sph-close', title: 'Fermer le panneau', textContent: '×',
            onmousedown: e => e.stopPropagation(), onclick: () => closePane(i) });
        const pop = el('button', { className: 'sph-pop', title: 'Ouvrir dans une fenêtre (autre écran)', textContent: '⧉',
            onmousedown: e => e.stopPropagation(), onclick: () => popOutPane(id) });
        const hdr = el('div', { className: 'split-pane-hdr', title: 'Cliquer puis cliquer un autre panneau pour les échanger · glisser pour ré-ancrer',
            style: { gridColumn: String(2 * i + 1) }, onmousedown: e => startPaneDrag(e, i) },
            el('span', { className: 'sph-grip', textContent: '⋮⋮' }),
            el('span', { className: 'sph-label', textContent: tabLabel(id) }),
            el('span', { className: 'sph-spacer' }),
            el('span', { className: 'sph-focus', textContent: 'Focus' }),
            pop, close);
        content.append(hdr);
        if (i < openPanes.length - 1) {
            content.append(el('div', {
                className: 'split-divider',
                title: 'Glisser pour répartir — double-clic : répartition égale',
                style: { gridColumn: String(2 * i + 2) },
                onmousedown: e => startDividerDrag(e, i),
                ondblclick: resetSplitRatio,
            }, el('span'), el('span'), el('span')));
        }
    });
    updateSplitFocus();
    _swapMark();
}

// Swap two open panes (click a header, then another pane). Only the pane ids
// trade slots: the columns keep their widths, and nothing is reparented, so a
// camera iframe never reloads (panes are placed by grid-column only).
let _swapPick = null;          // pane id chosen by a header click, waiting for its target
function _swapMark() {
    const content = document.querySelector('.content');
    if (!content) return;
    if (_swapPick && (openPanes.length < 2 || !openPanes.includes(_swapPick))) _swapPick = null;
    content.classList.toggle('swap-picking', !!_swapPick);
    content.querySelectorAll(':scope > .split-pane-hdr').forEach((h, i) => {
        h.classList.toggle('swap-pick', openPanes[i] === _swapPick);
    });
    document.querySelectorAll('.tab-content').forEach(t => t.classList.toggle('swap-src', t.id === _swapPick));
}
function swapPanes(a, b) {
    const i = openPanes.indexOf(a), j = openPanes.indexOf(b);
    if (i < 0 || j < 0 || i === j) return;
    [openPanes[i], openPanes[j]] = [openPanes[j], openPanes[i]];
    focusIdx = j;
    renderTabLayout();
}
// Capture-phase click: the first click on a header picks its pane; the next click
// on another pane (header or body) swaps them and is swallowed, so it does not
// also press a button inside that pane. The same header, or anything outside the
// panes, cancels. Runs before the drag click-suppressor (it reads its flag).
function _swapClick(e) {
    if (_dockSuppressClick || drawerMode() || openPanes.length < 2) return;
    const content = document.querySelector('.content');
    const hdr = e.target.closest('.split-pane-hdr');
    const pane = e.target.closest('.tab-content');
    const id = hdr ? openPanes[[...content.querySelectorAll(':scope > .split-pane-hdr')].indexOf(hdr)]
             : pane && openPanes.includes(pane.id) ? pane.id : null;
    const onClose = !!e.target.closest('.sph-close, .sph-pop');
    if (!_swapPick) {
        if (hdr && id && !onClose) { _swapPick = id; _swapMark(); }
        return;
    }
    const from = _swapPick;
    _swapPick = null;
    if (id && id !== from && !onClose) {
        e.preventDefault(); e.stopPropagation();
        swapPanes(from, id);
    } else {
        _swapMark();
    }
}

// Set the grid column template from the pane weights (light path for divider drag).
function _applySplitColumns() {
    const content = document.querySelector('.content');
    if (content) content.style.gridTemplateColumns = paneWeights.map(w => `minmax(0,${w.toFixed(2)}fr)`).join(' 9px ');
}

// Cosmetic "Focus" chip — marks the focused pane (frames 22/24).
function updateSplitFocus() {
    document.querySelectorAll('.content > .split-pane-hdr').forEach((h, i) => {
        h.classList.toggle('focused', i === focusIdx);
        h.querySelector('.sph-focus')?.classList.toggle('on', i === focusIdx);
    });
}

// Close pane i; the remaining panes share the freed width.
function closePane(i) {
    if (openPanes.length <= 1) return;
    openPanes.splice(i, 1); paneWeights.splice(i, 1);
    if (focusIdx > i) focusIdx--;
    if (focusIdx >= openPanes.length) focusIdx = openPanes.length - 1;
    renderTabLayout();
}

// Dock a tab at insertion slot k (0..N, between existing panes). A panel never
// opens twice — if the tab is already open, its pane moves to the new slot.
function dockTab(id, k) {
    if (isPoppedOut(id)) return popOutPane(id);
    const j = openPanes.indexOf(id);
    if (j >= 0) {
        const w = paneWeights[j];
        openPanes.splice(j, 1); paneWeights.splice(j, 1);
        if (k > j) k--;
        openPanes.splice(k, 0, id); paneWeights.splice(k, 0, w);
    } else {
        openPanes.splice(k, 0, id);
        paneWeights.splice(k, 0, 100 / Math.max(1, openPanes.length - 1));
    }
    focusIdx = k;
    renderTabLayout();
}

// The dockable region: the content area below the tab strip (viewport coords).
function _dockRegion() {
    const content = document.querySelector('.content');
    if (!content) return null;
    const cr = content.getBoundingClientRect();
    const tabs = content.querySelector('.tabs');
    const top = tabs ? tabs.getBoundingClientRect().bottom : cr.top;
    if (cr.bottom - top < 60) return null;
    return { left: cr.left, right: cr.right, top, bottom: cr.bottom };
}

// Pane pixel edges across the dock region (accounts for the 9px dividers) — n+1 values.
function _paneEdges(region) {
    const n = openPanes.length;
    const inner = (region.right - region.left) - 9 * (n - 1);
    const sum = paneWeights.reduce((a, b) => a + b, 0) || 1;
    const edges = [region.left];
    let x = region.left;
    for (let i = 0; i < n; i++) {
        x += inner * paneWeights[i] / sum + (i < n - 1 ? 9 : 0);
        edges.push(i === n - 1 ? region.right : x);
    }
    return edges;
}

// Begin a potential drag from a tab button (starts after a 6px move threshold).
function _dockBegin(tabId, e) {
    _dockDrag = { tabId, label: tabLabel(tabId), started: false, startX: e.clientX, startY: e.clientY, insert: null };
}

// Begin re-anchoring an open pane by its header (frame 24: drag header to re-dock).
function startPaneDrag(e, idx) {
    if (e.button !== 0) return;
    const id = openPanes[idx];
    if (!id) return;
    e.preventDefault();
    focusIdx = idx;
    updateSplitFocus();
    _dockBegin(id, e);
}

function _dockMove(e) {
    if (!_dockDrag) return;
    if (!_dockDrag.started) {
        if (Math.abs(e.clientX - _dockDrag.startX) + Math.abs(e.clientY - _dockDrag.startY) < 6) return;
        _dockDrag.started = true;
        document.body.classList.add('dock-dragging');
        const ghost = document.getElementById('drag-ghost');
        const gl = document.getElementById('drag-ghost-label');
        if (gl) gl.textContent = _dockDrag.label;
        if (ghost) ghost.style.display = 'flex';
    }
    const ghost = document.getElementById('drag-ghost');
    if (ghost) { ghost.style.left = (e.clientX + 14) + 'px'; ghost.style.top = (e.clientY + 12) + 'px'; }
    const region = _dockRegion();
    const overlay = document.getElementById('dock-overlay');
    let insert = null, zone = null;
    if (region && e.clientX >= region.left && e.clientX <= region.right && e.clientY >= region.top && e.clientY <= region.bottom) {
        const edges = _paneEdges(region);
        let i = 0;
        while (i < openPanes.length - 1 && e.clientX >= edges[i + 1]) i++;
        const mid = (edges[i] + edges[i + 1]) / 2;
        insert = e.clientX < mid ? i : i + 1;
        zone = e.clientX < mid ? { left: edges[i], right: mid } : { left: mid, right: edges[i + 1] };
    }
    _dockDrag.insert = insert;
    if (overlay) {
        if (zone) {
            overlay.style.display = 'flex';
            overlay.style.left = zone.left + 'px';
            overlay.style.top = region.top + 'px';
            overlay.style.width = (zone.right - zone.left) + 'px';
            overlay.style.height = (region.bottom - region.top) + 'px';
            const lbl = document.getElementById('dock-label');
            if (lbl) lbl.textContent = _dockDrag.label;
        } else {
            overlay.style.display = 'none';
        }
    }
}

function _dockEnd() {
    if (!_dockDrag) return;
    const { tabId, started, insert } = _dockDrag;
    _dockDrag = null;
    if (!started) return; // plain click on the tab button — let it through
    _dockSuppressClick = true;
    _swapPick = null;     // a real drag drops a pending swap
    // The click (if any) fires synchronously after mouseup; clear the flag right
    // after so an unrelated later click is never swallowed.
    setTimeout(() => { _dockSuppressClick = false; }, 0);
    document.body.classList.remove('dock-dragging');
    const ghost = document.getElementById('drag-ghost');
    if (ghost) ghost.style.display = 'none';
    const overlay = document.getElementById('dock-overlay');
    if (overlay) overlay.style.display = 'none';
    if (insert !== null) dockTab(tabId, insert);
}

// Divider drag (frame 22/23): resize the two panes around divider idx;
// double-click redistributes all panes equally.
function startDividerDrag(e, idx) {
    if (e.button !== 0) return;
    e.preventDefault();
    _dividerDrag = { idx };
    document.body.classList.add('dock-dragging');
}

function _dividerMove(e) {
    if (!_dividerDrag) return;
    const region = _dockRegion();
    if (!region) return;
    const i = _dividerDrag.idx;
    if (i >= openPanes.length - 1) return;
    const edges = _paneEdges(region);
    const span = edges[i + 2] - edges[i] - 9;   // px shared by the two panes
    if (span <= 0) return;
    const px = Math.min(Math.max(e.clientX - edges[i], span * 0.15), span * 0.85);
    const pairW = paneWeights[i] + paneWeights[i + 1];
    paneWeights[i] = pairW * px / span;
    paneWeights[i + 1] = pairW - paneWeights[i];
    _applySplitColumns();
}

function _dividerEnd() {
    if (!_dividerDrag) return;
    _dividerDrag = null;
    document.body.classList.remove('dock-dragging');
    _persistSplit();
}

function resetSplitRatio() {
    paneWeights = openPanes.map(() => 100 / openPanes.length);
    _applySplitColumns();
    _persistSplit();
}

// Global listeners for the dock/divider engines (registered once at load).
window.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.addEventListener('mousedown', e => {
            if (e.button !== 0 || drawerMode()) return;
            _dockBegin(btn.dataset.tab, e);
        });
    });
    document.addEventListener('mousemove', e => { _dockMove(e); _dividerMove(e); });
    // Chromium suppresses the compat mouseup after a preventDefault'd mousedown
    // drag (pane headers) — listen to pointerup too; both enders are idempotent.
    document.addEventListener('mouseup', () => { _dockEnd(); _dividerEnd(); });
    document.addEventListener('pointerup', () => { _dockEnd(); _dividerEnd(); });
    // Header click → pane click swaps two panes; registered before the suppressor below.
    document.addEventListener('click', _swapClick, true);
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && _swapPick) { _swapPick = null; _swapMark(); e.preventDefault(); }
    });
    // After a real drag, swallow the click that would otherwise switch tabs.
    document.addEventListener('click', e => {
        if (_dockSuppressClick) { e.stopPropagation(); e.preventDefault(); _dockSuppressClick = false; }
    }, true);
    // Track which pane holds focus (drives the Focus chip and tab-click target).
    document.querySelector('.content')?.addEventListener('mousedown', e => {
        if (openPanes.length < 2) return;
        const pane = e.target.closest('.tab-content');
        if (!pane) return;
        const i = openPanes.indexOf(pane.id);
        if (i >= 0) { focusIdx = i; updateSplitFocus(); }
    });
    mountPopControls();
    // A popup's panel lives on this page's code: closing or reloading the page closes them.
    window.addEventListener('pagehide', () => { for (const { win } of _popWins.values()) win.close(); });
});

// ═══════════════════════════════════════════
//  POP-OUT WINDOWS — panes, controls, modals
// ═══════════════════════════════════════════
// popOutPane(id) moves a pane (a .tab-content, or the thread column #play-side) into
// a popup window; popInPane(id), « Ramener » or closing that window puts it back where
// it was (a comment marks the place). The shims at the top of this file keep the moved
// node working on this page's code. The layout engine treats a popped pane as gone
// (_tabShown, applyTabLayout, applyDrawerLayout) and its tab/rail button, dimmed,
// brings its window forward.
// shortcut: Chrome keeps a popup on the opener's screen unless the site has the Window
// Management permission, so a position saved on another monitor may not be honoured.
// shortcut: a moved iframe reloads — popping the cameras (or a file preview) restarts
// them once, on the way out and on the way back.
// shortcut: reloading or leaving this page closes the popups (their panes run on its
// code); they are not reopened by themselves — a browser opens a window only on a click.
const POP_THREAD = 'play-side';
function _popLabel(id) { return id === POP_THREAD ? 'Fil' : tabLabel(id); }
function _popGeo() { try { return JSON.parse(localStorage.getItem('aria-pop-geo') || '{}'); } catch { return {}; } }

// Inline on*= attributes compile lazily in the realm of the document they sit in;
// reading each one first compiles it here, where `notes`, `fileViewer`… exist.
function _popCompile(root) {
    [root, ...root.querySelectorAll('*')].forEach(n => {
        for (const a of n.attributes) if (a.name.startsWith('on')) void n[a.name];
    });
}

// Controls. Old layout: ⧉ at the end of the tab bar (the focused pane) and on each
// split header (updateSplitChrome). Vue de jeu: round buttons on the drawer's edge, the
// stage's corner, the side pane and the thread; each pops whatever holds that place
// (aria-panel.css shows the ones that apply).
function mountPopControls() {
    if (drawerMode()) {
        const main = _docQuery.call(document, '.main');
        if (!main) return;
        const mk = (slot, title, get) => el('button', { className: 'pop-ctl pop-' + slot, type: 'button', title, textContent: '⧉',
            onclick: () => { const id = get(); if (id) popOutPane(id); } });
        main.append(...[
            mk('drawer', 'Ouvrir ce tiroir dans une fenêtre (autre écran)', () => drawerPane),
            mk('stage', 'Ouvrir le centre dans une fenêtre (autre écran)', () => stagePane()),
            mk('side', 'Ouvrir la colonne dans une fenêtre (autre écran)', () => ARIA.sidePane?.() || null),
            _docGetById.call(document, POP_THREAD) && mk('thread', 'Ouvrir le fil dans une fenêtre (autre écran)', () => POP_THREAD),
        ].filter(Boolean));
    } else {
        _docQuery.call(document, '.content > .tabs')?.append(el('button', { className: 'tabs-pop', type: 'button',
            title: 'Ouvrir le panneau actif dans une fenêtre (autre écran)', textContent: '⧉',
            onclick: () => { const id = openPanes[focusIdx]; if (id) popOutPane(id); } }));
    }
}
function _popSync() {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('popped', isPoppedOut(b.dataset.tab)));
    _docQuery.call(document, '.main')?.classList.toggle('side-popped', isPoppedOut(POP_THREAD));
}
function _popMoved(id) { window.dispatchEvent(new CustomEvent('aria-pane-moved', { detail: { id } })); }

function popOutPane(id) {
    const open = _popWins.get(id);
    if (open && !open.win.closed) { open.win.focus(); return; }
    const pane = _docGetById.call(document, id);
    if (!pane) return;
    const g = _popGeo()[id] || {};
    const feat = ['popup', `width=${g.w || 760}`, `height=${g.h || 640}`]
        .concat(g.x != null ? [`left=${g.x}`, `top=${g.y}`] : []).join(',');
    const win = window.open('', 'aria-pop-' + id, feat);
    if (!win) { alert('Le navigateur a bloqué la fenêtre : autorisez les fenêtres pop-up pour ce site.'); return; }
    const d = win.document;
    // A popup left over from before a reload is reused by name: everything is rebuilt.
    d.documentElement.lang = 'fr';
    d.documentElement.className = document.documentElement.className;
    d.head.replaceChildren(...[...document.head.querySelectorAll('link[rel="stylesheet"], style')].map(n => {
        const c = n.cloneNode(true);
        if (c.tagName === 'LINK') c.href = n.href;   // absolute: the popup is about:blank
        return c;
    }));
    d.title = `${_popLabel(id) || 'ARIA'} — ARIA`;   // after the head is replaced (it holds <title>)
    d.body.className = document.body.className + ' pop-body';
    _popCompile(pane);
    const ph = document.createComment('pop:' + id);
    pane.before(ph);
    if (drawerPane === id) drawerPane = null;
    const wasActive = pane.classList.contains('active');
    pane.classList.remove('stage-pane', 'side-pane', 'drawer-pane', 'split-primary', 'swap-src');
    pane.classList.add('active', 'popped');
    pane.style.width = ''; pane.style.gridColumn = ''; pane.style.gridRow = '';
    d.body.replaceChildren(el('div', { className: 'pop-shell' },
        el('div', { className: 'pop-bar' },
            el('span', { className: 'pop-bar-label', textContent: _popLabel(id) }),
            el('button', { className: 'pop-home', type: 'button', textContent: '⇱ Ramener',
                title: 'Remettre ce panneau dans la table', onclick: () => popInPane(id) })),
        pane));
    _popWins.set(id, { win, ph, pane, wasActive });
    _popMirror(win);
    _docAdd.call(win, 'pagehide', () => popInPane(id));
    _popSync();
    renderTabLayout();
    _popMoved(id);
}

function popInPane(id) {
    const rec = _popWins.get(id);
    if (!rec) return;
    _popWins.delete(id);
    const { win, ph, pane, wasActive } = rec;
    if (!win.closed) {
        const geo = _popGeo();
        geo[id] = { x: win.screenX, y: win.screenY, w: win.innerWidth, h: win.innerHeight };
        try { localStorage.setItem('aria-pop-geo', JSON.stringify(geo)); } catch {}
    }
    _carryHome(win.document);
    if (_activeDoc === win.document) _activeDoc = null;
    // The node is held here, not looked up: the popup may already be tearing down.
    pane.classList.remove('popped');
    if (!wasActive) pane.classList.remove('active');
    ph.replaceWith(pane);
    if (!win.closed) win.close();
    _popSync();
    renderTabLayout();
    _popMoved(id);
}

// A modal opened from a pane shows in that pane's window: carryTo(doc, ...nodes) moves
// the nodes there (a comment keeps their place here); carryTo(document, …) or the
// window closing brings them back.
const _carried = new Map();            // node → placeholder comment on this page
function carryTo(doc, ...nodes) {
    doc = doc || document;
    for (const n of nodes) {
        if (!n || n.ownerDocument === doc) continue;
        if (doc === document) { _carried.get(n)?.replaceWith(n); _carried.delete(n); continue; }
        if (!_carried.has(n)) { const ph = document.createComment('carried'); n.before(ph); _carried.set(n, ph); _popCompile(n); }
        doc.body.append(n);
    }
}
function _carryHome(doc) {
    for (const [n, ph] of _carried) if (n.ownerDocument === doc) { ph.replaceWith(n); _carried.delete(n); }
}

// ═══════════════════════════════════════════
//  MUSIC TRANSPORT
// ═══════════════════════════════════════════
// Two slots (A/B) so a track can be cross-faded into its successor. Each slot backs
// both an <audio> element (uploaded files) and a YouTube IFrame player. The GM drives
// this from the Musique tab and mirrors the commands over Ably; the player runs the
// same transport from the received commands.
let musicMasterVolume = parseInt(localStorage.getItem('aria-music-volume') || '80');
let musicFadeDuration = 3000;
let musicCurrentIndex = -1;
let musicIsPlaying = false;
let _musicCurrentSlot = 'A';
let _musicFadeRaf = null;
let _musicMuted = false;

const _musicSlots = {
    A: { audio: null, ytEndedCb: null },
    B: { audio: null, ytEndedCb: null },
};

let _ytAPIReady = false;
let _ytPendingCbs = [];
let _ytSlotA = null;   // YT.Player instance
let _ytSlotB = null;

// Effective output volume: 0 when muted, otherwise the master volume.
// Mute silences playback without moving the volume slider.
function _musicEffVol() { return _musicMuted ? 0 : musicMasterVolume; }

// Lazily create and return the Audio element for a given slot (A or B).
function _getAudio(slot) {
    if (!_musicSlots[slot].audio) _musicSlots[slot].audio = new Audio();
    return _musicSlots[slot].audio;
}

// Set the volume (0–100) on a music slot's Audio element and YouTube player.
function _setSlotVol(slot, vol) {
    const v = Math.max(0, Math.min(100, vol));
    const audio = _musicSlots[slot].audio;
    if (audio) audio.volume = v / 100;
    const yt = slot === 'A' ? _ytSlotA : _ytSlotB;
    if (yt) { try { yt.setVolume(v); } catch (_) {} }
}

// Stop and clear a music slot: pause audio, stop YouTube, clear ended callback.
function _stopSlot(slot) {
    const audio = _musicSlots[slot].audio;
    if (audio) { audio.pause(); audio.onended = null; audio.src = ''; }
    const yt = slot === 'A' ? _ytSlotA : _ytSlotB;
    if (yt) { try { yt.stopVideo(); } catch (_) {} }
    _musicSlots[slot].ytEndedCb = null;
}

// Lazily load the YouTube IFrame API script and call back when it is ready.
function _ensureYTAPI(cb) {
    if (_ytAPIReady) { cb(); return; }
    _ytPendingCbs.push(cb);
    if (document.getElementById('yt-iframe-api')) return;
    window.onYouTubeIframeAPIReady = () => {
        _ytAPIReady = true;
        _ytPendingCbs.splice(0).forEach(fn => fn());
    };
    const s = document.createElement('script');
    s.id = 'yt-iframe-api';
    s.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(s);
}

// Ensure both YouTube player slots A and B are initialized, then call back.
function _ensureYTSlots(cb) {
    _ensureYTAPI(() => {
        if (_ytSlotA && _ytSlotB) { cb(); return; }
        let readyCount = 0;
        const onSlotReady = () => { readyCount++; if (readyCount === 2) cb(); };
        _ytSlotA = new YT.Player('yt-player-a', {
            host: 'https://www.youtube-nocookie.com',   // no YouTube cookies on players' browsers
            width: '1', height: '1',
            playerVars: { autoplay: 0, controls: 0, disablekb: 1, fs: 0 },
            events: {
                onReady: onSlotReady,
                onStateChange: e => { if (e.data === YT.PlayerState.ENDED && _musicSlots.A.ytEndedCb) _musicSlots.A.ytEndedCb(); },
            },
        });
        _ytSlotB = new YT.Player('yt-player-b', {
            host: 'https://www.youtube-nocookie.com',   // no YouTube cookies on players' browsers
            width: '1', height: '1',
            playerVars: { autoplay: 0, controls: 0, disablekb: 1, fs: 0 },
            events: {
                onReady: onSlotReady,
                onStateChange: e => { if (e.data === YT.PlayerState.ENDED && _musicSlots.B.ytEndedCb) _musicSlots.B.ytEndedCb(); },
            },
        });
    });
}

// Load a track into a slot at volume 0 and call onStarted once playback begins.
function _loadSlotAtZeroVol(track, slot, onStarted) {
    _setSlotVol(slot, 0);
    if (track.type === 'file') {
        const audio = _getAudio(slot);
        audio.onended = null;
        audio.src = track.url;
        audio.volume = 0;
        const p = audio.play();
        if (p) p.then(onStarted).catch(() => _showMusicUnlockPrompt(() => audio.play().then(onStarted)));
        else onStarted();
    } else {
        _ensureYTSlots(() => {
            const yt = slot === 'A' ? _ytSlotA : _ytSlotB;
            _musicSlots[slot].ytEndedCb = null;
            yt.loadVideoById(track.youtubeId);
            yt.setVolume(0);
            setTimeout(() => {
                try { yt.playVideo(); } catch (_) {}
                onStarted();
                // Detect autoplay block: state stays unstarted/cued if the browser blocked it
                setTimeout(() => {
                    try {
                        const state = yt.getPlayerState();
                        if (state !== 1 && state !== 3) { // not playing or buffering
                            _showMusicUnlockPrompt(() => { try { yt.playVideo(); } catch (_) {} });
                        }
                    } catch (_) {}
                }, 1500);
            }, 800);
        });
    }
}

// Cross-fade volume from one audio slot to another over musicFadeDuration ms.
function _runCrossfade(fromSlot, toSlot, onDone) {
    if (_musicFadeRaf) { cancelAnimationFrame(_musicFadeRaf); _musicFadeRaf = null; }
    const start = performance.now();
    const fromStart = _musicEffVol();
    function tick(now) {
        const t = Math.min(1, (now - start) / musicFadeDuration);
        _setSlotVol(fromSlot, (1 - t) * fromStart);
        _setSlotVol(toSlot, t * _musicEffVol());
        if (t < 1) { _musicFadeRaf = requestAnimationFrame(tick); }
        else { _musicFadeRaf = null; _stopSlot(fromSlot); onDone(); }
    }
    _musicFadeRaf = requestAnimationFrame(tick);
}

// Register the "track ended" callback for a slot (audio onended or YouTube state change).
function _setSlotEndedCallback(slot, track, cb) {
    if (track.type === 'file') {
        const audio = _musicSlots[slot].audio;
        if (audio) audio.onended = cb;
    } else {
        _musicSlots[slot].ytEndedCb = cb;
    }
}

// Show a "click to enable audio" banner for browsers that block autoplay.
function _showMusicUnlockPrompt(onUnlock) {
    let prompt = document.getElementById('music-unlock-prompt');
    if (!prompt) {
        prompt = el('div', { id: 'music-unlock-prompt', className: 'music-unlock-prompt', textContent: '▶ Cliquer pour activer le son' });
        document.body.append(prompt);
    }
    prompt.style.display = 'flex';
    // onclick, not addEventListener: a second blocked track replaces the pending
    // unlock instead of stacking, or one click would start every track at once.
    prompt.onclick = () => { prompt.style.display = 'none'; prompt.onclick = null; onUnlock(); };
}

// Start a track in the idle slot and cross-fade into it. Auto-advance is armed onto
// _musicAutoAdvance, which each panel defines over its own queue. ARIA.onMusicPhase
// is the panel's chance to refresh its own UI — the player updates its music bar,
// the GM re-renders the Musique tab and starts its progress ticker.
function _musicTriggerPlay(track, index) {
    if (_musicFadeRaf) { cancelAnimationFrame(_musicFadeRaf); _musicFadeRaf = null; }
    const currentSlot = _musicCurrentSlot;
    const nextSlot = currentSlot === 'A' ? 'B' : 'A';
    // Disarm the outgoing slot before the transition, or its ended event fires
    // auto-advance a second time mid-crossfade.
    _musicSlots[currentSlot].ytEndedCb = null;
    if (_musicSlots[currentSlot].audio) _musicSlots[currentSlot].audio.onended = null;
    musicCurrentIndex = index;
    musicIsPlaying = true;
    ARIA.onMusicPhase('start', track);
    _loadSlotAtZeroVol(track, nextSlot, () => {
        _runCrossfade(currentSlot, nextSlot, () => {
            _musicCurrentSlot = nextSlot;
            _setSlotEndedCallback(nextSlot, track, _musicAutoAdvance);
            ARIA.onMusicPhase('faded', track);
        });
    });
}

// ═══════════════════════════════════════════
//  PRESENCE
// ═══════════════════════════════════════════
// Re-read the whole presence set rather than patching a local copy, so no app can
// drift from the server's view. applyPresenceSet is panel-specific.
async function refreshPresenceSet() {
    if (!ablyPresence) return;
    try { applyPresenceSet(await ablyPresence.presence.get()); }
    catch (err) { console.error(`[${ARIA.tag}] presence get:`, err); }
}

// ═══════════════════════════════════════════
//  ROLL ROW (vue de jeu step 7)
// ═══════════════════════════════════════════
// Every roll and card draw of the table, as one row of cards over the centre
// (specs/2026-11-25-vue-de-jeu-design.md, *Jets et cartes*). Slots, not a list: a new
// card takes the first free slot, else goes right of the last; a full line wraps. A card
// that leaves keeps its slot empty until every card is gone, so nothing slides under the
// reader's eye. The block is centred both ways, each line centred, and shrinks when it
// would outgrow the stage. A card lives `ms` from its own arrival; hovering any card
// pauses them all. `onLeave(item)` hands it to the panel's thread.
//
//   item = { kind: 'roll', char, skillName, roll, threshold, bonusMalus, hidden, mine }
//        | { kind: 'card', char, cardId, mine }
// Every string reaches the DOM through el()'s textContent: payloads are remote.
const ROLL_ROW = { w: 214, h: 132, gap: 12, ms: 3000, cardMs: 4000 };

function makeRollRow({ onLeave } = {}) {
    const root = el('div', { className: 'roll-row' });
    const block = el('div', { className: 'roll-row-block' });
    root.append(block);
    let slots = [];                    // { item, node, left } | null
    const hovered = new Set();
    let tick = null;

    function layout() {
        const n = slots.length;
        if (!n) { block.style.width = block.style.height = '0px'; return; }
        const W = Math.max(1, root.clientWidth - 32), H = Math.max(1, root.clientHeight - 32);
        const { w, h, gap } = ROLL_ROW;
        // The largest scale at which the block fits: a smaller card fits more per line,
        // so the line count is recomputed at each step down.
        const fit = s => {
            const per = Math.max(1, Math.floor((W / s + gap) / (w + gap)));
            const lines = Math.ceil(n / per);
            return { per, lines, ok: (lines * h + (lines - 1) * gap) * s <= H };
        };
        let s = 1, f = fit(1);
        while (!f.ok && s > .2) { s = Math.round((s - .05) * 100) / 100; f = fit(s); }
        const { per, lines } = f;
        const bw = Math.min(n, per) * (w + gap) - gap, bh = lines * (h + gap) - gap;
        block.style.width = bw + 'px';
        block.style.height = bh + 'px';
        block.style.transform = `translate(-50%, -50%) scale(${s})`;
        slots.forEach((slot, i) => {
            if (!slot) return;
            const line = Math.floor(i / per), col = i % per;
            const count = Math.min(per, n - line * per);
            const x0 = (bw - (count * (w + gap) - gap)) / 2;
            slot.node.style.left = x0 + col * (w + gap) + 'px';
            slot.node.style.top = line * (h + gap) + 'px';
        });
    }

    function leave(slot) {
        const i = slots.indexOf(slot);
        if (i < 0) return;
        slots[i] = null;
        hovered.delete(slot.node);
        slot.node.classList.add('leaving');
        setTimeout(() => slot.node.remove(), 260);
        if (slots.every(x => !x)) { slots = []; clearInterval(tick); tick = null; }
        else layout();
        onLeave?.(slot.item);
    }

    function push(item) {
        const node = item.kind === 'card' ? _rollRowCard(item) : _rollRowRoll(item);
        node.addEventListener('pointerenter', () => hovered.add(node));
        node.addEventListener('pointerleave', () => hovered.delete(node));
        const slot = { item, node, left: item.kind === 'card' ? ROLL_ROW.cardMs : ROLL_ROW.ms };
        const free = slots.indexOf(null);
        if (free >= 0) slots[free] = slot; else slots.push(slot);
        block.append(node);
        layout();
        if (!tick) tick = setInterval(() => {
            if (hovered.size) return;
            slots.filter(Boolean).forEach(sl => { sl.left -= 100; if (sl.left <= 0) leave(sl); });
        }, 100);
    }

    new ResizeObserver(() => layout()).observe(root);
    return { root, push, size: () => slots.filter(Boolean).length };
}

// The verdict of a roll item: { cls, label } (none for a die or a damage roll).
function rollVerdict(item) {
    if (item.threshold === null || item.threshold === undefined || !Number.isFinite(+item.roll)) return null;
    const t = rollType(+item.roll, +item.threshold);
    return { 'crit-success': { cls: 'cs', label: 'Succès critique' }, success: { cls: 's', label: 'Succès' },
             fail: { cls: 'f', label: 'Échec' }, 'crit-fail': { cls: 'cf', label: 'Échec critique' } }[t] || null;
}

function _rollRowRoll(item) {
    const v = rollVerdict(item);
    const bm = +item.bonusMalus || 0;
    const detail = item.threshold === null || item.threshold === undefined ? ''
        : `seuil ${item.threshold}` + (bm ? ` · mod ${bm > 0 ? '+' : ''}${bm}` : '');
    return el('div', { className: 'roll-card' + (item.mine ? ' mine' : '') + (v ? ' v-' + v.cls : ' v-die') },
        el('div', { className: 'rc-head' },
            el('span', { className: 'rc-char', textContent: item.char || '—' }),
            item.hidden && el('span', { className: 'rc-tag', textContent: 'caché' })),
        el('div', { className: 'rc-skill', textContent: item.skillName || '' }),
        el('div', { className: 'rc-roll', textContent: item.roll ?? '' }),
        el('div', { className: 'rc-foot' },
            el('span', { className: 'rc-verdict', textContent: v ? v.label : '' }),
            el('span', { className: 'rc-detail', textContent: detail })));
}

// A card draw: the back first, then the flip everyone sees (it starts on receipt, so
// every screen flips together).
function _rollRowCard(item) {
    const card = cardById(item.cardId);
    const face = el('div');
    if (card) renderCardFace(face, card);
    const wrap = el('div', { className: 'rc-flip' },
        el('div', { className: 'flip-inner' },
            el('div', { className: 'card-back-face' }, el('div', { className: 'deck-pattern', textContent: '♛' })),
            face));
    setTimeout(() => wrap.classList.add('flipped'), 380);
    return el('div', { className: 'roll-card draw' + (item.mine ? ' mine' : '') },
        wrap,
        el('div', { className: 'rc-draw-text' },
            el('span', { className: 'rc-char', textContent: item.char || '—' }),
            el('span', { className: 'rc-skill', textContent: 'tire une carte' }),
            el('span', { className: 'rc-card-label', textContent: card ? cardLabel(card) : '?' })));
}

// One line of the thread for a roll or a draw that left the row.
function rollThreadText(item) {
    if (item.kind === 'card') {
        const card = cardById(item.cardId);
        return `tire ${card ? cardLabel(card) : 'une carte'}`;
    }
    const v = rollVerdict(item);
    return `${item.skillName || 'Jet'} · ${item.roll ?? '?'}` + (v ? ` / ${item.threshold} · ${v.label}` : '');
}

// ═══════════════════════════════════════════
//  CHAT
// ═══════════════════════════════════════════
// One global thread per campaign, plus a private thread per pair of participants.
// A thread id is 'global', or the two participant ids sorted and joined with '|' —
// the GM is 'gm', a player is their charId — so both ends derive the same id with
// no roster to agree on first.
//
// Delivery is per-recipient rather than per-thread: a private message is published
// to the recipient's inbox channel (aria-chat-{CODE}-{id}) and to our own, so a
// client subscribes to exactly two channels, its other tabs keep up, and it never
// receives a conversation it is not part of. The same rule filters the read from
// campaign_chat, which is where "saved all the time" lives — a chat kept in
// localStorage would not survive the device it was typed on.
//
// The element ids are all optional: the GM page has no sidebar, so it has no global
// log of its own and the Général row in the thread list is its only view of it.
function makeChat({ selfId, selfName, contacts }) {
    const threads = new Map();   // threadId → [msg], oldest first
    const seen = new Set();      // msg ids — our own publish echoes back to us
    const unread = new Set();
    let current = 'global';
    let ably = null, chGlobal = null, chInbox = null;

    const $ = id => document.getElementById(id);
    const msgs = t => threads.get(t) || [];
    const dmId = other => [selfId(), other].sort().join('|');
    // Who a thread has to reach: the participants that are not us.
    const recipients = t => t === 'global' ? [] : t.split('|').filter(id => id !== selfId());
    const paneOpen = () => openPanes.includes('tab-chat');
    // Inboxes are `aria-chat-CODE:ID`: Ably wildcards only whole ':' segments, and the
    // token grants "publish to any inbox, read only mine" as `…:*` + `…:<self>`.
    const inbox = id => campaignChannel('aria-chat') + ':' + id;
    const chanFor = id => ably ? ably.channels.get(inbox(id)) : null;

    function add(m) {
        if (!m || !m.id) return false;
        if (seen.has(m.id)) {
            // Our own publish echoing back: adopt Ably's timestamp in place of the
            // Date.now() we stamped it with, so it sorts on the same clock as everyone else's.
            const arr = msgs(m.thread), mine = arr.find(x => x.id === m.id);
            if (mine && m.ts && mine.ts !== m.ts) { mine.ts = m.ts; arr.sort((a, b) => a.ts - b.ts); render(); }
            return false;
        }
        seen.add(m.id);
        const arr = msgs(m.thread).concat({ ...m, ts: +m.ts || Date.now() });
        arr.sort((a, b) => a.ts - b.ts);
        threads.set(m.thread, arr);
        return true;
    }

    function receive(m) {
        if (!add(m)) return;
        // The player's sidebar shows the global thread at all times, so a message
        // already on screen must not also light the Messages tab. The GM has no
        // sidebar — no #chat-global-log — and its global unread mark is real.
        const onScreen = (m.thread === current && paneOpen())
                      || (m.thread === 'global' && !!$('chat-global-log'));
        if (m.authorId !== selfId() && !onScreen) unread.add(m.thread);
        if (m.authorId !== selfId()) ping();
        render();
    }

    // Short two-note chime, synthesized: no sound file to host. Live messages only —
    // history loads through add(), never here.
    let actx = null, lastPing = 0;
    // Per browser, both panels: the GM streams and OBS may capture desktop audio.
    const soundOff = () => localStorage.getItem('aria-chat-muted') === '1';
    function renderSound() {
        const b = $('chat-mute');
        if (!b) return;
        b.textContent = soundOff() ? '🔕' : '🔔';
        b.title = soundOff() ? 'Son des messages coupé' : 'Son des nouveaux messages';
    }
    function toggleSound() {
        if (soundOff()) localStorage.removeItem('aria-chat-muted');
        else localStorage.setItem('aria-chat-muted', '1');
        renderSound();
    }
    function ping() {
        // A reconnect flushes queued messages all at once: one chime, not ten.
        if (Date.now() - lastPing < 500 || soundOff()) return;
        lastPing = Date.now();
        try {
            actx = actx || new AudioContext();
            if (actx.state === 'suspended') actx.resume();   // created before any click
            const t = actx.currentTime;
            [[880, 0], [1320, 0.09]].forEach(([f, d]) => {
                const o = actx.createOscillator(), g = actx.createGain();
                o.type = 'sine'; o.frequency.value = f;
                g.gain.setValueAtTime(0.0001, t + d);
                g.gain.exponentialRampToValueAtTime(0.08, t + d + 0.01);
                g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.25);
                o.connect(g).connect(actx.destination);
                o.start(t + d); o.stop(t + d + 0.26);
            });
        } catch (_) {}
    }

    // ── transport ───────────────────────────
    function attach(client) {
        detach();
        if (!client) return;
        ably = client;
        const base = campaignChannel('aria-chat');
        chGlobal = ably.channels.get(base);
        chInbox  = ably.channels.get(inbox(selfId()));
        // Order by Ably's server timestamp, never the sender's clock: PCs at the table
        // drift by seconds, and a reply from a machine running behind sorted above the
        // message it answered. The author must be the connection that sent it —
        // clientIds are bound by the token, so this is what stops writing as someone else.
        const onMsg = m => {
            if (!m.data || m.data.authorId !== ablySender(m.clientId)) return;
            receive({ ...m.data, ts: m.timestamp || m.data.ts });
        };
        chGlobal.subscribe('msg', onMsg);
        chInbox.subscribe('msg', onMsg);
    }

    function detach() {
        chGlobal?.unsubscribe();
        chInbox?.unsubscribe();
        ably = chGlobal = chInbox = null;
    }

    // Character/campaign switch: these threads belong to the campaign we just left.
    function reset() {
        detach();
        threads.clear(); seen.clear(); unread.clear();
        current = 'global';
        render();
    }

    // ── persistence ─────────────────────────
    async function load() {
        const code = (ARIA.joinCode() || '').trim().toUpperCase();
        if (!code) { render(); return; }
        // desc, not asc: the limit is applied after the sort, so ascending would pin
        // the read to the first 500 messages the campaign ever had and stop loading
        // history the moment it passed that mark. add() sorts each thread by ts, so
        // taking the newest 500 costs nothing in display order.
        const rows = await sbSelect('campaign_chat',
            'join_code=eq.' + encodeURIComponent(code) +
            '&or=(thread.eq.global,thread.like.*' + encodeURIComponent(selfId()) + '*)' +
            '&order=created_at.desc&limit=500');
        rows.forEach(r => add({
            id: r.id, thread: r.thread, authorId: r.author_id,
            authorName: r.author_name, body: r.body, ts: Date.parse(r.created_at) || 0,
        }));
        render();
    }

    function persist(m) {
        const code = (ARIA.joinCode() || '').trim().toUpperCase();
        if (!code) return;
        sbInsert('campaign_chat', {
            id: m.id, join_code: code, thread: m.thread, author_id: m.authorId,
            author_name: m.authorName, body: m.body,
        });   // created_at: the column's default now() — server time, like Ably's, not ours
    }

    // ── sending ─────────────────────────────
    function post(thread, body) {
        body = (body || '').trim();
        if (!body) return;
        const m = { id: uid(), thread, authorId: selfId(), authorName: selfName(), body, ts: Date.now() };
        add(m);
        persist(m);
        if (thread === 'global') chGlobal?.publish('msg', m);
        else {
            recipients(thread).forEach(id => chanFor(id)?.publish('msg', m));
            chInbox?.publish('msg', m);
        }
        render();
    }

    // A local line in a thread — a roll or a draw that left the roll row. Never
    // published nor persisted: every client makes its own from the same Ably message,
    // and the roll history keeps the record.
    function note(thread, authorName, body) {
        add({ id: uid(), thread, authorId: '', authorName, body, kind: 'note', ts: Date.now() });
        render();
    }

    function sendFrom(inputId, thread) {
        const input = $(inputId);
        if (!input) return;
        post(thread, input.value);
        input.value = '';
    }
    const send       = () => sendFrom('chat-input', current);
    const sendGlobal = () => sendFrom('chat-global-input', 'global');

    function select(thread) {
        current = thread;
        unread.delete(thread);
        render();
        $('chat-input')?.focus();
    }

    // ── rendering ───────────────────────────
    const stamp = ts => new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

    function renderLog(box, thread) {
        if (!box) return;
        // Only follow the tail when the reader is already at it — scrolling back
        // through a conversation must not be yanked away by the next message.
        const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
        if (!msgs(thread).length) { fill(box, el('div', { className: 'chat-empty', textContent: 'Aucun message.' })); return; }
        fill(box, msgs(thread).map(m => el('div',
            { className: 'chat-msg' + (m.kind === 'note' ? ' note' : m.authorId === selfId() ? ' mine' : '') },
            el('div', { className: 'chat-meta' },
                el('span', { className: 'chat-author', textContent: m.authorName || '—' }),
                el('span', { className: 'chat-time', textContent: stamp(m.ts) })),
            el('div', { className: 'chat-body', textContent: m.body }))));
        if (atBottom) box.scrollTop = box.scrollHeight;
    }

    function title(thread) {
        if (thread === 'global') return 'Général';
        const other = recipients(thread)[0];
        return contacts().find(c => c.id === other)?.name || 'Privé';
    }

    function render() {
        renderSound();
        if (paneOpen()) unread.delete(current);
        renderLog($('chat-global-log'), 'global');
        renderLog($('chat-log'), current);
        renderContacts();
    }

    // The roster part only — title and thread list. Presence changes land here: they
    // used to run the full render(), rebuilding every message of both logs on every
    // HP change or sheet edit of anyone at the table, which grew with the session.
    function renderContacts() {
        const t = $('chat-thread-title');
        if (t) t.textContent = title(current);
        const row = (id, name, online) => el('div',
            { className: 'chat-thread' + (id === current ? ' active' : ''), onclick: () => select(id) },
            el('span', { className: 'chat-thread-dot' + (online ? ' on' : '') }),
            el('span', { className: 'chat-thread-name', textContent: name }),
            unread.has(id) && el('span', { className: 'chat-badge', textContent: '●' }));
        const listed = new Set(['global']);
        const rows = [row('global', 'Général', true)];
        contacts().forEach(c => { listed.add(dmId(c.id)); rows.push(row(dmId(c.id), c.name || '—', c.online)); });
        // A conversation outlives the connection it happened over: a thread whose
        // other end is no longer in the presence set still has to be readable, so
        // anything with history and no contact row gets one, named from the message.
        [...threads.keys()].forEach(t => {
            if (t === 'global' || listed.has(t) || !msgs(t).length) return;
            const other = msgs(t).find(m => m.authorId !== selfId());
            rows.push(row(t, other?.authorName || 'Privé', false));
        });
        fill($('chat-thread-list'), ...rows);
        const btn = $('tab-btn-chat');
        if (btn) btn.classList.toggle('has-unread', unread.size > 0);
    }

    return { attach, detach, reset, load, send, sendGlobal, select, render, renderContacts, post, note, toggleSound,
             dmId, openWith: id => select(dmId(id)) };
}
