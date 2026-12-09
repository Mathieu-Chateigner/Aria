// Atelier de cartes (views/aria-atelier.html) — the map editor, in its own window.
//
// It holds no session and writes nothing itself. Over a BroadcastChannel of the origin it
// asks the open GM panel (aria-gm.js, « Atelier » section) for a map of the campaign named in
// the address (?camp=&map=), and on « Enregistrer » hands back what to store; the panel
// uploads it like any import. Two ways to make a map:
//   board  a cell plan (aria-mapgen.js shape: a dungeon, or an outdoor board) painted here —
//          floors, water, buildings, doors, furniture, lights — drawn « Cartographe » by
//          drawBoard(); its walls follow the floor. A generated map reopens here from its
//          recipe, an Atelier map from its board file.
//   trace  walls, doors and lights drawn over the map's own picture, in image pixels, so
//          dynamic lighting works on any uploaded map; the picture is untouched.
// ?demo opens it with no panel (nothing can be saved).

const AT_PX = 32;   // pixels a cell while editing; the saved picture gets its own size
const AT_LIGHT_COLOURS = [['#ffb760', 'Flamme'], ['#ffd9a0', 'Bougie'], ['#a9c2e8', 'Lune'], ['#b99cf0', 'Arcane'], ['#9ed49a', 'Poison']];
const AT_RADII = [2, 4, 6, 9, 12];
const AT_DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];   // a piece turned r quarter turns has its back at AT_DIRS[r]
const AT_WALL_PIECES = new Set(['lit', 'coffre', 'tonneau', 'caisse', 'etagere', 'foyer', 'bois']);
const AT_SIZES = { interieur: { s: [24, 18], m: [32, 24], l: [44, 32] }, exterieur: { s: [32, 24], m: [48, 36], l: [64, 48] } };
const AT_GEN = { donjon: ['Donjon', genDungeon], grotte: ['Grotte', genCave], village: ['Village', genVillage], ville: ['Ville', genCity] };

// [id, label, key, paints?] by group, per kind of map.
const AT_TOOLS = {
    interieur: [
        ['Peindre', [['sol', 'Sol', 'S', 1], ['eau', 'Eau', 'E', 1], ['roc', 'Roc', 'R', 1]]],
        ['Placer', [['porte', 'Porte', 'D'], ['colonne', 'Colonne', 'C'], ['mobilier', 'Mobilier', 'F'], ['lumiere', 'Lumière', 'L'], ['gomme', 'Gomme', 'X']]],
    ],
    exterieur: [
        ['Sols', [['herbe', 'Herbe', 'H', 1], ['rue', 'Rue', 'U', 1], ['pave', 'Pavé', 'P', 1], ['cour', 'Cour', 'O', 1], ['eau', 'Eau', 'E', 1]]],
        ['Bâtir', [['batiment', 'Bâtiment', 'B', 1], ['rempart', 'Rempart', 'W', 1], ['porte', 'Porte', 'D']]],
        ['Placer', [['arbre', 'Arbre', 'T'], ['puits', 'Puits', 'J'], ['mobilier', 'Mobilier', 'F'], ['lumiere', 'Lumière', 'L'], ['gomme', 'Gomme', 'X']]],
    ],
    trace: [
        ['Tracer sur l’image', [['mur', 'Mur', 'W'], ['porte', 'Porte', 'D'], ['lumiere', 'Lumière', 'L'], ['gomme', 'Gomme', 'X']]],
    ],
};
const AT_GROUND = { herbe: 0, rue: 1, pave: 2, cour: 3, eau: 4 };
const AT_HINTS = {
    sol: 'Glisser pour peindre le sol · les murs suivent · clic droit : roc',
    eau: 'Glisser pour peindre l’eau',
    roc: 'Glisser pour remettre de la roche · clic droit : sol',
    herbe: 'Glisser pour peindre · clic droit : herbe', rue: 'Glisser pour tracer une rue · clic droit : herbe',
    pave: 'Glisser pour paver · clic droit : herbe', cour: 'Glisser pour une cour en terre battue · clic droit : herbe',
    batiment: 'Pinceau partant d’un bâtiment : l’agrandit · Rectangle : une nouvelle pièce · murs automatiques',
    rempart: 'Glisser pour bâtir un rempart · clic droit : herbe',
    porte: 'Clic sur un passage : porte · reclic : double, secrète, grille, escalier, aucune',
    colonne: 'Clic sur le sol : colonne · reclic : l’enlève',
    mobilier: 'Clic : poser · clic sur un meuble : le tourner · Q change l’orientation',
    lumiere: 'Clic : poser une lumière · clic sur une lumière : la choisir, glisser pour la déplacer',
    gomme: 'Clic : enlève ce qui est posé sur la case',
    arbre: 'Clic : un arbre · reclic : l’enlève', puits: 'Clic : un puits · reclic : l’enlève',
    mur: 'Clic : points du mur · double-clic, Entrée ou clic droit : terminer · Échap : annuler · Maj : à angle droit',
};
const AT_HINT_DOOR_OUT = 'Clic près d’un mur de bâtiment : porte · reclic : l’enlève';
const AT_HINT_DOOR_TRACE = 'Glisser d’un bord à l’autre de l’ouverture : porte';
const AT_HINT_GOMME_TRACE = 'Clic sur un mur, une porte ou une lumière : l’enlève';

const _q = new URLSearchParams(location.search);
const AT = {
    camp: _q.get('camp') || '', mapId: _q.get('map') || '', demo: _q.has('demo'),
    from: Math.random().toString(36).slice(2, 12), tab: null, campaign: '', maps: [], map: null,
    mode: null,          // 'board' | 'trace'
    board: null, trace: null, img: null,
    tool: null, brush: 'pinceau', prop: 'table', rot: -1, light: { r: 4, color: '#ffd9a0', k: 'brasero' }, sel: -1,
    undo: [], redo: [], dirty: false, saving: false, night: false, nightCache: null,
    view: { z: 1, x: 0, y: 0 }, colors: null, ui: null,
    drag: null, hover: null, poly: null, space: false,
};

const $ = id => document.getElementById(id);
function h(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
        if (v == null || v === false) continue;
        if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
        else if (k === 'className' || k === 'textContent' || k === 'title' || k === 'type' || k === 'value' || k === 'disabled') n[k] = v;
        else if (k === 'dataset') Object.assign(n.dataset, v);
        else n.setAttribute(k, v);
    }
    kids.flat(Infinity).forEach(c => { if (c != null && c !== false) n.append(c); });
    return n;
}
function fillEl(n, ...kids) { n.replaceChildren(); kids.flat(Infinity).forEach(c => { if (c != null && c !== false) n.append(c); }); }

function say(text, bad = false) {
    const m = $('at-msg');
    m.textContent = text || '';
    m.classList.toggle('bad', !!bad);
}

// ── The GM panel, over the channel ──
let chan = null;
const waiters = new Map();
function send(o) { chan.postMessage({ ...o, camp: AT.camp, from: AT.from, tab: AT.tab }); }
function ask(o, want, ms) {
    return new Promise((ok, ko) => {
        const timer = setTimeout(() => { waiters.delete(want); ko(new Error('le panneau MJ ne répond pas')); }, ms);
        waiters.set(want, d => { clearTimeout(timer); ok(d); });
        send(o);
    });
}
function onChannel(e) {
    const d = e.data;
    if (!d || typeof d !== 'object' || d.to !== AT.from || d.camp !== AT.camp) return;
    if (AT.tab && d.tab !== AT.tab) return;
    if (d.t === 'progress') { say(String(d.msg || '')); return; }
    const w = waiters.get(d.t);
    if (w) { waiters.delete(d.t); w(d); }
}

async function connect() {
    say('Connexion au panneau MJ…');
    AT.tab = null;
    let here;
    try { here = await ask({ t: 'hello' }, 'here', 2500); }
    catch { noPanel(); return; }
    AT.tab = here.tab;
    AT.campaign = String(here.campaign || '');
    AT.maps = Array.isArray(here.maps) ? here.maps : [];
    say('');
    try {
        const d = AT.mapId && AT.maps.some(m => m.id === AT.mapId) ? await ask({ t: 'open', map: AT.mapId }, 'map', 20000)
                                                                  : await ask({ t: 'new' }, 'map', 20000);
        if (d.map && !AT.maps.some(m => m.id === d.map.id)) AT.maps.push({ id: d.map.id, name: d.map.name });
        loadMap(d);
    } catch (e) { say('Erreur : ' + e.message, true); }
    renderBar();
}

function noPanel() {
    AT.mode = null;
    renderAll();
    const start = $('at-start');
    start.hidden = false;
    fillEl(start, h('div', { className: 'at-start-in' },
        h('h1', { textContent: 'Panneau MJ introuvable' }),
        h('p', { textContent: AT.camp
            ? 'L’Atelier enregistre par le panneau MJ. Ouvrez la campagne dans le panneau MJ, dans ce navigateur, puis réessayez.'
            : 'Ouvrez l’Atelier depuis l’onglet Carte du panneau MJ.' }),
        AT.camp && h('button', { className: 'at-btn at-primary', type: 'button', textContent: 'Réessayer', onclick: connect })));
    say('');
}

// ── Loading a map ──
function loadMap(d) {
    if (d.missing || !d.map) { say('Cette carte n’existe plus dans la campagne.', true); return; }
    AT.map = d.map;
    AT.mapId = d.map.id;
    history.replaceState(null, '', `?camp=${encodeURIComponent(AT.camp)}&map=${encodeURIComponent(AT.mapId)}`);
    AT.undo = []; AT.redo = []; AT.dirty = false; AT.sel = -1; AT.poly = null;
    renderBar();
    const m = d.map;
    if (m.board) {
        try { setBoard(boardFromJSON(m.board)); return; }
        catch (e) { say('Plan illisible : ' + e.message, true); }
    }
    if (m.gen && AT_GEN[m.gen.type]) { setBoard(AT_GEN[m.gen.type][1](m.gen.seed, m.gen.size)); return; }
    if (m.geometry && m.imageUrl) { setTrace(m.geometry); return; }
    showStart();
}

function normalize(b) {
    b.props = Array.isArray(b.props) ? b.props : [];
    b.lights = Array.isArray(b.lights) ? b.lights : [];
    if (!b.outdoor && !b.water) b.water = new Uint8Array(b.w * b.h);
    b.notes = b.notes || [];
    return b;
}

function setBoard(b) {
    AT.mode = 'board';
    AT.board = normalize(b);
    AT.undo = []; AT.redo = []; AT.poly = null; AT.nightCache = null;
    AT.trace = null;
    AT.tool = b.outdoor ? 'rue' : 'sol';
    AT.brush = 'pinceau';
    AT.sel = -1;
    $('at-start').hidden = true;
    $('at-img').hidden = true;
    $('at-art').hidden = false;
    renderAll();
    renderArt(true);
    fit();
}

function setTrace(geo) {
    const pts = l => (Array.isArray(l) ? l : []).filter(p => Array.isArray(p) && Number.isFinite(+p[0]) && Number.isFinite(+p[1])).map(p => [+p[0], +p[1]]);
    const g = geo || {};
    AT.mode = 'trace';
    AT.board = null;
    AT.undo = []; AT.redo = []; AT.poly = null; AT.nightCache = null;
    AT.trace = {
        walls: (Array.isArray(g.walls) ? g.walls : []).map(pts).filter(l => l.length >= 2),
        seeThrough: (Array.isArray(g.seeThrough) ? g.seeThrough : []).map(pts).filter(l => l.length >= 2),
        doors: (Array.isArray(g.doors) ? g.doors : []).filter(d => d && pts([d.a, d.b]).length === 2)
            .map(d => ({ a: [+d.a[0], +d.a[1]], b: [+d.b[0], +d.b[1]], closed: d.closed !== false })),
        lights: (Array.isArray(g.lights) ? g.lights : []).filter(l => l && Number.isFinite(+l.x) && Number.isFinite(+l.y) && +l.r > 0)
            .map(l => ({ x: +l.x, y: +l.y, r: +l.r, color: /^#[0-9a-f]{6}$/i.test(l.color) ? l.color : '#ffd9a0', intensity: +l.intensity || 1 })),
    };
    AT.tool = 'mur';
    AT.sel = -1;
    $('at-start').hidden = true;
    $('at-art').hidden = true;
    const img = $('at-img');
    img.hidden = false;
    const ready = () => {
        AT.img = { w: AT.map.size?.w || img.naturalWidth, h: AT.map.size?.h || img.naturalHeight };
        img.width = AT.img.w; img.height = AT.img.h;
        renderAll();
        fit();
    };
    img.onload = ready;
    img.onerror = () => say('Image de la carte illisible.', true);
    if (img.getAttribute('src') === AT.map.imageUrl && img.complete && img.naturalWidth) ready();
    else img.src = AT.map.imageUrl;
    renderAll();
}

// ── Start screen: what to make on a map with no plan yet ──
function showStart() {
    AT.mode = null;
    renderAll();
    const m = AT.map || {};
    const start = $('at-start');
    start.hidden = false;
    const replaces = m.imageUrl && h('div', { className: 'at-note at-warn', textContent: 'Remplacera l’image de la carte à l’enregistrement.' });
    const sizes = kind => h('div', { className: 'at-row' }, [['s', 'Petit'], ['m', 'Moyen'], ['l', 'Grand']].map(([k, label]) => {
        const [w, hh] = AT_SIZES[kind][k];
        return h('button', { className: 'at-btn', type: 'button', textContent: `${label} · ${w} × ${hh}`,
            onclick: () => { setBoard(blankBoard(kind, w, hh)); setDirty(); } });
    }));
    fillEl(start, h('div', { className: 'at-start-in' },
        h('h1', { textContent: m.name || 'Nouvelle carte' }),
        h('p', { textContent: 'Choisissez par quoi commencer. Les murs se calculent tout seuls à partir du sol et des bâtiments ; portes et lumières servent à l’éclairage dynamique de la table.' }),
        h('div', { className: 'at-cards' },
            AT.demo && demoTraceCard(),
            m.imageUrl && !AT.demo && h('div', { className: 'at-card' },
                h('h2', { textContent: 'Tracer sur l’image' }),
                h('div', { className: 'at-note', textContent: 'Murs, portes et lumières dessinés par-dessus l’image de la carte. L’image ne change pas ; l’éclairage dynamique suit le tracé.' }),
                h('div', { className: 'at-row' }, h('button', { className: 'at-btn at-primary', type: 'button', textContent: 'Tracer',
                    onclick: () => setTrace(null) }))),
            h('div', { className: 'at-card' },
                h('h2', { textContent: 'Intérieur' }),
                h('div', { className: 'at-note', textContent: 'Donjon, crypte, auberge : on peint le sol dans la roche, puis portes, mobilier et lumières.' }),
                sizes('interieur'), replaces),
            h('div', { className: 'at-card' },
                h('h2', { textContent: 'Extérieur' }),
                h('div', { className: 'at-note', textContent: 'Hameau, rue, place : herbe, rues, eau, bâtiments et leurs portes, arbres et puits.' }),
                sizes('exterieur'), replaces && replaces.cloneNode(true)),
            h('div', { className: 'at-card' },
                h('h2', { textContent: 'Partir d’un plan généré' }),
                h('div', { className: 'at-note', textContent: 'Un plan tiré au hasard, avec ses lumières : braseros des salles, feux de camp des grottes, réverbères et foyers des villes. Il s’ouvre de nuit ; à retoucher ensuite.' }),
                h('div', { className: 'at-row' }, Object.entries(AT_GEN).map(([type, [label, gen]]) =>
                    h('button', { className: 'at-btn', type: 'button', textContent: label,
                        onclick: () => { setBoard(gen(Math.floor(Math.random() * 1e9), 'm')); AT.night = true; setDirty(); renderSide(); drawOver(); } }))),   // by night, so its lights show
                replaces && replaces.cloneNode(true)))));
}

// The demonstration has no campaign map to trace over: an example picture (a cave drawn
// here, its walls left for the visitor to trace), or one of the visitor's own, read locally.
function demoTraceCard() {
    const use = (url, size, cell) => { Object.assign(AT.map, { imageUrl: url, size, grid: cell ? { cell, ox: 0, oy: 0 } : null }); setTrace(null); };
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': 'Choisir une image',
        onchange: e => {
            const f = e.target.files[0];
            if (!f) return;
            if (!/^image\//.test(f.type)) { say('Ce fichier n’est pas une image.', true); return; }
            use(URL.createObjectURL(f), null, 0);
        } });
    return h('div', { className: 'at-card' },
        h('h2', { textContent: 'Tracer sur une image' }),
        h('div', { className: 'at-note', textContent: 'Murs, portes et lumières dessinés par-dessus une image. Dans la campagne, c’est l’image de la carte ; ici, un exemple ou une image à vous, qui reste dans ce navigateur.' }),
        h('div', { className: 'at-row' },
            h('button', { className: 'at-btn at-primary', type: 'button', textContent: 'Image d’exemple',
                onclick: () => {
                    const cv = document.createElement('canvas');
                    drawBoard(cv, genCave(11, 's'), 40, AT.colors);
                    use(cv.toDataURL('image/webp', .9), { w: cv.width, h: cv.height }, 40);
                } }),
            h('button', { className: 'at-btn', type: 'button', textContent: 'Choisir une image…', onclick: () => file.click() }),
            file));
}

// ── Undo ──
function snap() { return JSON.stringify(AT.mode === 'board' ? boardToJSON(AT.board) : AT.trace); }
function restore(s) {
    if (AT.mode === 'board') AT.board = normalize(boardFromJSON(JSON.parse(s)));
    else AT.trace = JSON.parse(s);
    AT.sel = -1;
}
// Apply an edit as one undo step; nothing is recorded when it changed nothing.
function change(fn) {
    if (!AT.mode) return false;
    const before = snap();
    fn();
    if (AT.mode === 'board') cleanup(AT.board);
    if (snap() === before) { drawOver(); return false; }
    AT.undo.push(before);
    if (AT.undo.length > 80) AT.undo.shift();
    AT.redo = [];
    setDirty();
    refresh();
    return true;
}
function undo() { if (!AT.undo.length) return; AT.redo.push(snap()); restore(AT.undo.pop()); setDirty(); refresh(); }
function redo() { if (!AT.redo.length) return; AT.undo.push(snap()); restore(AT.redo.pop()); setDirty(); refresh(); }
function setDirty() { AT.dirty = true; renderBar(); }

// What no longer fits after an edit goes: water off the floor, doors and things on rock,
// doors of a town that no longer sit on a building's wall, trees on a house.
function cleanup(b) {
    const W = b.w, H = b.h, n = W * H, at = (x, y) => Math.floor(y) * W + Math.floor(x);
    const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
    if (!b.outdoor) {
        for (let k = 0; k < n; k++) if (!b.floor[k]) b.water[k] = 0;
        const floor = (x, y) => inside(x, y) && b.floor[at(x, y)] === 1;
        b.doors = b.doors.filter(d => floor(d.x, d.y));
        b.columns = b.columns.filter(([x, y]) => floor(x, y));
        b.props = b.props.filter(p => floor(p.x, p.y));
        b.lights = b.lights.filter(l => floor(l.x, l.y));
        return;
    }
    const L = (x, y) => b.label[y * W + x];
    b.doors = b.doors.filter(d => {
        const [ax, ay, bx, by] = d.side === 'h' ? [d.x, d.y - 1, d.x, d.y] : [d.x - 1, d.y, d.x, d.y];
        return inside(ax, ay) && inside(bx, by) && L(ax, ay) !== L(bx, by) && Math.max(L(ax, ay), L(bx, by)) > 0;
    });
    const openGround = (x, y) => inside(x, y) && L(Math.floor(x), Math.floor(y)) === 0 && b.ground[at(x, y)] !== 4;
    b.trees = b.trees.filter(([x, y]) => openGround(x, y));
    b.wells = b.wells.filter(([x, y]) => openGround(x, y));
    b.props = b.props.filter(p => inside(p.x, p.y));
    b.lights = b.lights.filter(l => inside(l.x, l.y));
}

// ── Drawing ──
let _artPending = false;
function renderArt(now = false) {
    if (AT.mode !== 'board') return;
    const go = () => {
        _artPending = false;
        const cv = $('at-art');
        drawBoard(cv, AT.board, AT_PX, AT.colors);
        cv.style.width = cv.width + 'px';
        cv.style.height = cv.height + 'px';
        drawOver();
    };
    if (now) { go(); return; }
    if (_artPending) return;
    _artPending = true;
    requestAnimationFrame(go);
}

function worldSize() {
    if (AT.mode === 'board') return { w: AT.board.w * AT_PX, h: AT.board.h * AT_PX };
    if (AT.mode === 'trace' && AT.img) return { w: AT.img.w, h: AT.img.h };
    return null;
}

function applyView() {
    const v = AT.view;
    $('at-world').style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.z})`;
    $('at-zoom').textContent = AT.mode ? `Zoom ${Math.round(v.z * 100)} %` : '';
    drawOver();
}

function fit() {
    const s = worldSize(), st = $('at-stage');
    if (!s) return;
    const W = st.clientWidth, H = st.clientHeight - 50;
    const z = Math.max(.05, Math.min(4, Math.min(W / s.w, H / s.h) * .94));
    AT.view = { z, x: (W - s.w * z) / 2, y: 50 + (H - s.h * z) / 2 };
    applyView();
}

function zoomAt(f, sx, sy) {
    const v = AT.view, z = Math.max(.05, Math.min(6, v.z * f));
    v.x = sx - (sx - v.x) * z / v.z;
    v.y = sy - (sy - v.y) * z / v.z;
    v.z = z;
    applyView();
}

// Colours of the editing marks, from the charter's variables.
function readUi() {
    const v = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
    const a = (hex, k) => {
        const s = hex.replace('#', '');
        return /^[0-9a-f]{6}$/i.test(s) ? `rgba(${parseInt(s.slice(0, 2), 16)},${parseInt(s.slice(2, 4), 16)},${parseInt(s.slice(4), 16)},${k})` : hex;
    };
    const violet = v('--violet') || '#a98bdd', ember = v('--ember') || '#eca456', ink = v('--ink-0') || '#030405';
    return { violet, violet2: v('--violet2') || '#c4aef0', ember, warm: v('--warm') || '#f3ede1', bad: v('--bad') || '#e25a4f',
             violetFill: a(violet, .28), violetSoft: a(violet, .12), emberFill: a(ember, .25), dark: a(ink, .84) };
}

// The geometry the night preview lights with, in world units.
function editGeometry() {
    if (AT.mode === 'board') return boardGeometry(AT.board, AT_PX);
    if (AT.mode === 'trace') return { walls: AT.trace.walls, doors: AT.trace.doors, lights: AT.trace.lights };
    return null;
}

function nightPools() {
    if (AT.nightCache) return AT.nightCache;
    const geo = lightGeoCheck(editGeometry() || {}), segs = lightBlockers(geo, []);
    const s = worldSize();
    AT.nightCache = geo.lamps.map(p => ({ ...p, poly: visionPolygon(p.x, p.y, segs,
        { x0: Math.max(0, p.x - p.r), y0: Math.max(0, p.y - p.r), x1: Math.min(s.w, p.x + p.r), y1: Math.min(s.h, p.y + p.r) }) }));
    return AT.nightCache;
}

function drawOver() {
    const cv = $('at-over'), st = $('at-stage'), dpr = window.devicePixelRatio || 1;
    const W = st.clientWidth, H = st.clientHeight;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d'), ui = AT.ui, v = AT.view, s = worldSize();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cv.width, cv.height);
    if (!AT.mode || !s) return;
    g.setTransform(dpr * v.z, 0, 0, dpr * v.z, dpr * v.x, dpr * v.y);
    const u = 1 / v.z;   // one screen pixel, in world units

    if (AT.night) {
        g.save();
        g.fillStyle = ui.dark; g.fillRect(0, 0, s.w, s.h);
        g.globalCompositeOperation = 'destination-out';
        for (const p of nightPools()) {
            if (p.poly.length < 3) continue;
            g.save();
            g.beginPath(); p.poly.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.clip();
            const gr = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
            gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(.6, 'rgba(0,0,0,.85)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
            g.fillStyle = gr; g.fillRect(p.x - p.r, p.y - p.r, 2 * p.r, 2 * p.r);
            g.restore();
        }
        g.restore();
    }

    if (AT.mode === 'board') drawBoardMarks(g, u);
    else drawTraceMarks(g, u);
}

function drawBoardMarks(g, u) {
    const ui = AT.ui, b = AT.board, P = AT_PX, d = AT.drag;
    // Pending paint: the cells of the stroke, or the rectangle.
    if (d?.cells) {
        g.fillStyle = ui.violetFill;
        d.cells.forEach(k => g.fillRect((k % b.w) * P, Math.floor(k / b.w) * P, P, P));
    }
    if (d?.rect) {
        const r = rectOf(d.rect);
        g.fillStyle = ui.violetFill; g.fillRect(r.x0 * P, r.y0 * P, (r.x1 - r.x0 + 1) * P, (r.y1 - r.y0 + 1) * P);
        g.strokeStyle = ui.violet; g.lineWidth = 2 * u; g.setLineDash([6 * u, 5 * u]);
        g.strokeRect(r.x0 * P, r.y0 * P, (r.x1 - r.x0 + 1) * P, (r.y1 - r.y0 + 1) * P);
        g.setLineDash([]);
        g.fillStyle = ui.warm; g.font = `${13 * u}px Archivo, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(`${r.x1 - r.x0 + 1} × ${r.y1 - r.y0 + 1}`, (r.x0 + r.x1 + 1) * P / 2, (r.y0 + r.y1 + 1) * P / 2);
    }
    // Lights stay findable by day: a ring each, the chosen one with its reach.
    b.lights.forEach((l, i) => {
        g.beginPath(); g.arc(l.x * P, l.y * P, P * .36, 0, 2 * Math.PI);
        g.strokeStyle = i === AT.sel ? ui.warm : ui.violet; g.lineWidth = (i === AT.sel ? 2.5 : 1.5) * u; g.stroke();
        if (i === AT.sel) {
            g.beginPath(); g.arc(l.x * P, l.y * P, l.r * P, 0, 2 * Math.PI);
            g.setLineDash([6 * u, 6 * u]); g.lineWidth = 1.5 * u; g.strokeStyle = ui.violet; g.stroke(); g.setLineDash([]);
        }
    });
    const hv = AT.hover;
    if (!hv || d?.rect) return;
    if (AT.tool === 'porte' && b.outdoor) {
        const e = edgeAt(hv.wx, hv.wy);
        if (!e) return;
        g.strokeStyle = e.ok ? ui.ember : ui.bad; g.lineWidth = 4 * u;
        g.beginPath();
        if (e.side === 'h') { g.moveTo(e.x * P, e.y * P); g.lineTo((e.x + 1) * P, e.y * P); }
        else { g.moveTo(e.x * P, e.y * P); g.lineTo(e.x * P, (e.y + 1) * P); }
        g.stroke();
        return;
    }
    if (hv.cx < 0 || hv.cy < 0 || hv.cx >= b.w || hv.cy >= b.h) return;
    g.strokeStyle = ui.violet; g.lineWidth = 2 * u;
    g.strokeRect(hv.cx * P + u, hv.cy * P + u, P - 2 * u, P - 2 * u);
    if (AT.tool === 'mobilier' && !b.props.some(p => p.x === hv.cx && p.y === hv.cy)) {
        const r = AT.rot >= 0 ? AT.rot : autoRot(hv.cx, hv.cy);
        const [dx, dy] = AT_DIRS[r];
        g.strokeStyle = ui.ember; g.lineWidth = 3 * u; g.beginPath();
        const cx = (hv.cx + .5 + dx * .5) * P, cy = (hv.cy + .5 + dy * .5) * P;
        g.moveTo(cx - dy * P * .35, cy - dx * P * .35); g.lineTo(cx + dy * P * .35, cy + dx * P * .35); g.stroke();
    }
}

function drawTraceMarks(g, u) {
    const ui = AT.ui, t = AT.trace;
    const line = (pts, color, w, dash) => {
        g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
        g.strokeStyle = color; g.lineWidth = w * u; g.setLineDash(dash ? [6 * u, 5 * u] : []); g.stroke(); g.setLineDash([]);
    };
    g.lineCap = 'round'; g.lineJoin = 'round';
    t.seeThrough.forEach(l => line(l, ui.violet2, 2, true));
    t.walls.forEach(l => line(l, ui.violet2, 3.5));
    t.walls.forEach(l => l.forEach(([x, y]) => { g.fillStyle = ui.violet; g.fillRect(x - 2.5 * u, y - 2.5 * u, 5 * u, 5 * u); }));
    t.doors.forEach(d => line([d.a, d.b], ui.ember, 6));
    t.lights.forEach((l, i) => {
        g.beginPath(); g.arc(l.x, l.y, 9 * u, 0, 2 * Math.PI); g.fillStyle = ui.emberFill; g.fill();
        g.strokeStyle = i === AT.sel ? ui.warm : ui.ember; g.lineWidth = 2 * u; g.stroke();
        if (i === AT.sel) { g.beginPath(); g.arc(l.x, l.y, l.r, 0, 2 * Math.PI); g.setLineDash([6 * u, 6 * u]); g.stroke(); g.setLineDash([]); }
    });
    const hv = AT.hover, p = hv && tracePoint(hv, false);
    if (AT.poly) line(p ? [...AT.poly, p] : AT.poly, ui.warm, 3);
    if (AT.drag?.door && p) line([AT.drag.door, p], ui.ember, 6);
    if (p && (AT.tool === 'mur' || AT.tool === 'porte')) {
        g.beginPath(); g.arc(p[0], p[1], (p.snapped ? 7 : 4) * u, 0, 2 * Math.PI);
        g.strokeStyle = p.snapped ? ui.warm : ui.violet; g.lineWidth = 2 * u; g.stroke();
    }
}

// ── Pointer → world, cell ──
function hoverOf(e) {
    const r = $('at-stage').getBoundingClientRect(), v = AT.view;
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    const wx = (sx - v.x) / v.z, wy = (sy - v.y) / v.z;
    return { sx, sy, wx, wy, cx: Math.floor(wx / AT_PX), cy: Math.floor(wy / AT_PX), shift: e.shiftKey };
}
function rectOf(r) {
    const b = AT.board, cl = (v, m) => Math.max(0, Math.min(m - 1, v));
    return { x0: cl(Math.min(r.x0, r.x1), b.w), x1: cl(Math.max(r.x0, r.x1), b.w), y0: cl(Math.min(r.y0, r.y1), b.h), y1: cl(Math.max(r.y0, r.y1), b.h) };
}
const inBoard = (x, y) => x >= 0 && y >= 0 && x < AT.board.w && y < AT.board.h;

// ── Painting ──
const PAINT = t => AT_TOOLS[AT.board?.outdoor ? 'exterieur' : 'interieur'].some(([, list]) => list.some(([id, , , p]) => id === t && p));

// The value a paint tool lays (alt: the right button's, which undoes it).
function paintValue(tool, alt) {
    const b = AT.board;
    if (!b.outdoor) {
        const t = alt ? (tool === 'roc' ? 'sol' : 'roc') : tool;
        return { floor: t === 'roc' ? 0 : 1, water: t === 'eau' ? 1 : 0 };
    }
    if (alt) return { label: 0, ground: 0 };
    if (tool in AT_GROUND) return { label: 0, ground: AT_GROUND[tool] };
    if (tool === 'rempart') return { label: -1 };
    return { label: 'room' };
}
function nextRoom(b) { let m = 0; if (b.outdoor) for (const v of b.label) if (v > m) m = v; return m + 1; }
function setCell(b, k, val, room) {
    if (!b.outdoor) { b.floor[k] = val.floor; b.water[k] = val.water; return; }
    b.label[k] = val.label === 'room' ? room : val.label;
    if (val.ground !== undefined) b.ground[k] = val.ground;
}
// The cells of the region under (x, y) — same floor and water, or same building / ground.
function region(b, x, y) {
    const key = k => b.outdoor ? (b.label[k] !== 0 ? 'L' + b.label[k] : 'G' + b.ground[k]) : b.floor[k] * 2 + b.water[k];
    const k0 = y * b.w + x, want = key(k0), seen = new Uint8Array(b.w * b.h), out = [], stack = [k0];
    seen[k0] = 1;
    while (stack.length) {
        const k = stack.pop(); out.push(k);
        const cx = k % b.w, cy = Math.floor(k / b.w);
        for (const [dx, dy] of AT_DIRS) {
            const nx = cx + dx, ny = cy + dy, n = ny * b.w + nx;
            if (nx < 0 || ny < 0 || nx >= b.w || ny >= b.h || seen[n] || key(n) !== want) continue;
            seen[n] = 1; stack.push(n);
        }
    }
    return out;
}

// A wall piece turns its back to a wall next to it; else the orientation chosen.
function autoRot(x, y) { return Math.max(0, wallDir(x, y)); }
// The side of a cell that has a wall (rock, or another building or the street), or -1.
function wallDir(x, y) {
    const b = AT.board, here = b.outdoor ? b.label[y * b.w + x] : 1;
    for (let r = 0; r < 4; r++) {
        const nx = x + AT_DIRS[r][0], ny = y + AT_DIRS[r][1];
        if (!inBoard(nx, ny)) continue;
        if (b.outdoor ? b.label[ny * b.w + nx] !== here : !b.floor[ny * b.w + nx]) return r;
    }
    return -1;
}

// The building edge nearest a point of an outdoor board, and whether a door fits there.
function edgeAt(wx, wy) {
    const b = AT.board, x = Math.floor(wx / AT_PX), y = Math.floor(wy / AT_PX);
    if (!inBoard(x, y)) return null;
    const fx = wx / AT_PX - x, fy = wy / AT_PX - y;
    const c = [[fy, x, y, 'h'], [1 - fy, x, y + 1, 'h'], [fx, x, y, 'v'], [1 - fx, x + 1, y, 'v']].sort((p, q) => p[0] - q[0])[0];
    const [, ex, ey, side] = c;
    const [ax, ay, bx, by] = side === 'h' ? [ex, ey - 1, ex, ey] : [ex - 1, ey, ex, ey];
    const L = (i, j) => b.label[j * b.w + i];
    const ok = inBoard(ax, ay) && inBoard(bx, by) && L(ax, ay) !== L(bx, by) && Math.max(L(ax, ay), L(bx, by)) > 0;
    return { x: ex, y: ey, side, ok };
}

const DOOR_CYCLE = [1, 5, 6, 4, 3];   // porte, double, secrète, grille, escalier, then none

function boardClick(hv, alt) {
    const b = AT.board, x = hv.cx, y = hv.cy, t = AT.tool;
    if (t === 'porte' && b.outdoor) {
        const e = edgeAt(hv.wx, hv.wy);
        if (!e) return;
        if (!e.ok) { say('Une porte se pose sur le mur d’un bâtiment.', true); return; }
        change(() => {
            const i = b.doors.findIndex(d => d.x === e.x && d.y === e.y && d.side === e.side);
            if (i >= 0) b.doors.splice(i, 1); else b.doors.push({ x: e.x, y: e.y, side: e.side });
        });
        return;
    }
    if (!inBoard(x, y)) return;
    const k = y * b.w + x, floor = b.outdoor || b.floor[k] === 1;
    const near = (px, py, r) => Math.hypot(px - x - .5, py - y - .5) < r;
    if (t === 'porte') {
        if (!floor) { say('Une porte se pose sur un passage du sol.', true); return; }
        change(() => {
            const i = b.doors.findIndex(d => d.x === x && d.y === y);
            if (i >= 0) {
                const next = DOOR_CYCLE[DOOR_CYCLE.indexOf(b.doors[i].type) + 1];
                if (next) b.doors[i].type = next; else b.doors.splice(i, 1);
            } else {
                const f = (i2, j2) => inBoard(i2, j2) && b.floor[j2 * b.w + i2] === 1;
                const across = f(x - 1, y) && f(x + 1, y) && !(f(x, y - 1) && f(x, y + 1));
                b.doors.push({ x, y, dx: across ? 1 : 0, dy: across ? 0 : 1, type: 1 });
            }
        });
        say(doorName(b.doors.find(d => d.x === x && d.y === y)));
    } else if (t === 'colonne') {
        if (!floor) return;
        change(() => {
            const i = b.columns.findIndex(([cx, cy]) => Math.floor(cx) === x && Math.floor(cy) === y);
            if (i >= 0) b.columns.splice(i, 1); else b.columns.push([x + .5, y + .5]);
        });
    } else if (t === 'arbre' || t === 'puits') {
        const list = t === 'arbre' ? b.trees : b.wells;
        change(() => {
            const i = list.findIndex(([px, py]) => near(px, py, .75));
            if (i >= 0) list.splice(i, 1); else list.push(t === 'arbre' ? [x + .5, y + .5, .8 + Math.random() * .4] : [x + .5, y + .5]);
        });
    } else if (t === 'mobilier') {
        if (!floor) return;
        change(() => {
            const p = b.props.find(q => q.x === x && q.y === y);
            if (p) p.r = (p.r + 1) & 3;
            else b.props.push({ k: AT.prop, x, y, r: AT.rot >= 0 ? AT.rot : AT_WALL_PIECES.has(AT.prop) ? autoRot(x, y) : 0 });
        });
    } else if (t === 'gomme' || alt) {
        change(() => {
            b.props = b.props.filter(p => p.x !== x || p.y !== y);
            b.lights = b.lights.filter(l => Math.floor(l.x) !== x || Math.floor(l.y) !== y);
            b.columns = b.columns.filter(([cx, cy]) => Math.floor(cx) !== x || Math.floor(cy) !== y);
            if (b.outdoor) {
                b.trees = b.trees.filter(([px, py]) => !near(px, py, .75));
                b.wells = b.wells.filter(([px, py]) => !near(px, py, .75));
                b.doors = b.doors.filter(d => !(d.x === x && d.y === y));
            } else b.doors = b.doors.filter(d => d.x !== x || d.y !== y);
        });
        AT.sel = -1;
    }
}

function doorName(d) {
    if (!d) return 'Porte enlevée.';
    return { 1: 'Porte.', 5: 'Porte double.', 6: 'Porte secrète (fermée, invisible sur le plan).', 4: 'Grille : bloque le passage, pas la vue.', 3: 'Escalier.' }[d.type] || '';
}

// ── Lights (both modes) ──
function lightList() { return AT.mode === 'board' ? AT.board.lights : AT.trace.lights; }
function cellPx() { return AT.mode === 'board' ? 1 : (AT.map?.grid?.cell || Math.max(AT.img?.w || 0, AT.img?.h || 0) / 30 || 50); }
// The light under the pointer, or -1.
function lightAt(hv) {
    const list = lightList(), z = AT.view.z;
    const [x, y, tol] = AT.mode === 'board' ? [hv.wx / AT_PX, hv.wy / AT_PX, Math.max(.4, 12 / z / AT_PX)] : [hv.wx, hv.wy, 14 / z];
    let best = -1, bd = tol;
    list.forEach((l, i) => { const d = Math.hypot(l.x - x, l.y - y); if (d < bd) { bd = d; best = i; } });
    return best;
}
function lightDown(hv) {
    const i = lightAt(hv);
    if (i >= 0) { AT.sel = i; AT.drag = { light: i, moved: false, before: snap() }; renderOpts(); renderSide(); drawOver(); return; }
    const k = cellPx(), [x, y] = AT.mode === 'board' ? [hv.cx + .5, hv.cy + .5] : [hv.wx, hv.wy];
    if (AT.mode === 'board' && (!inBoard(hv.cx, hv.cy) || (!AT.board.outdoor && !AT.board.floor[hv.cy * AT.board.w + hv.cx]))) return;
    if (lightList().length >= BOARD_MAX_LIGHTS) { say(`Au plus ${BOARD_MAX_LIGHTS} lumières par carte.`, true); return; }
    const l = { x, y, r: AT.light.r * k, color: AT.light.color, intensity: 1 };
    if (AT.mode === 'board' && AT.light.k !== 'brasero') {
        l.k = AT.light.k;
        if (l.k === 'lanterne' && !fitLantern(l)) { say('Une lanterne murale se fixe sur une case contre un mur.', true); return; }
    }
    change(() => lightList().push(l));
    AT.sel = lightList().length - 1;
    renderSide(); drawOver();
}
function setLight(key, v) {
    const l = lightList()[AT.sel];
    AT.light[key] = v;
    if (!l) { renderOpts(); renderSide(); return; }
    if (key === 'k') {
        if (AT.mode !== 'board') return;
        const n = { ...l, k: v === 'brasero' ? undefined : v };
        if (n.k === 'lanterne' && !fitLantern(n)) { say('Une lanterne murale se fixe sur une case contre un mur.', true); renderOpts(); return; }
        if (n.k !== 'lanterne') { delete n.d; n.x = Math.floor(l.x) + .5; n.y = Math.floor(l.y) + .5; }
        if (!n.k) delete n.k;
        change(() => { lightList()[AT.sel] = n; });
        renderOpts();
        return;
    }
    change(() => { if (key === 'r') l.r = v * cellPx(); else l.color = v; });
}
// A wall lantern hangs off the wall of its cell, .32 of a cell out (aria-mapgen.js drawLamps).
// False when the cell has no wall.
function fitLantern(l) {
    const x = Math.floor(l.x), y = Math.floor(l.y), r = wallDir(x, y);
    if (r < 0) return false;
    l.d = r;
    l.x = x + .5 + AT_DIRS[r][0] * .18;
    l.y = y + .5 + AT_DIRS[r][1] * .18;
    return true;
}

// ── Tracing ──
// The pointer as a point of the tracing, snapped to a wall end or a wall nearby; with Maj,
// square to the last point of the wall being drawn.
function tracePoint(hv, snapLines = true) {
    let x = hv.wx, y = hv.wy;
    const tol = 10 / AT.view.z, t = AT.trace;
    if (hv.shift && (AT.poly?.length || AT.drag?.door)) {
        const [lx, ly] = AT.poly ? AT.poly[AT.poly.length - 1] : AT.drag.door;
        if (Math.abs(x - lx) > Math.abs(y - ly)) y = ly; else x = lx;
    }
    let best = null, bd = tol;
    const ends = [...t.walls.flatMap(l => [l[0], l[l.length - 1], ...l]), ...t.doors.flatMap(d => [d.a, d.b]), ...(AT.poly ? [AT.poly[0]] : [])];
    for (const p of ends) { const d = Math.hypot(p[0] - x, p[1] - y); if (d < bd) { bd = d; best = [p[0], p[1]]; } }
    if (!best && snapLines) for (const l of t.walls) for (let i = 1; i < l.length; i++) {
        const q = closestOnSeg(x, y, l[i - 1], l[i]);
        const d = Math.hypot(q[0] - x, q[1] - y);
        if (d < bd) { bd = d; best = q; }
    }
    const p = best || [x, y];
    const out = [Math.round(Math.min(AT.img.w, Math.max(0, p[0])) * 10) / 10, Math.round(Math.min(AT.img.h, Math.max(0, p[1])) * 10) / 10];
    out.snapped = !!best;
    return out;
}
function closestOnSeg(x, y, [ax, ay], [bx, by]) {
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
    return [ax + dx * t, ay + dy * t];
}
function segDist(x, y, a, b) { const q = closestOnSeg(x, y, a, b); return Math.hypot(q[0] - x, q[1] - y); }

// A door drawn along a wall opens it: the stretch of wall under the door goes, so only the
// door (closed or open) blocks there.
function addTraceDoor(a, b) {
    const t = AT.trace, tol = 2.5;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    t.walls = t.walls.flatMap(l => {
        const out = [];
        let cur = [l[0]];
        for (let i = 1; i < l.length; i++) {
            const p = l[i - 1], q = l[i];
            if (segDist(a[0], a[1], p, q) > tol || segDist(b[0], b[1], p, q) > tol) { cur.push(q); continue; }
            // Both door ends on this segment: keep p → nearer end, then farther end → q.
            const dp = e => Math.hypot(e[0] - p[0], e[1] - p[1]);
            const [n, f] = dp(a) <= dp(b) ? [a, b] : [b, a];
            if (dp(n) > .5) cur.push(closestOnSeg(n[0], n[1], p, q));
            if (cur.length >= 2) out.push(cur);
            const fq = closestOnSeg(f[0], f[1], p, q);
            cur = Math.hypot(q[0] - fq[0], q[1] - fq[1]) > .5 ? [fq, q] : [q];
        }
        if (cur.length >= 2) out.push(cur);
        return out;
    });
    if (len > 0) t.doors.push({ a, b, closed: true });
}

function finishWall() {
    const p = AT.poly;
    AT.poly = null;
    if (!p) return;
    const pts = p.filter((q, i) => !i || Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) > .5);
    if (pts.length >= 2) change(() => AT.trace.walls.push(pts));
    else drawOver();
    renderOpts();
}

function traceErase(hv) {
    const t = AT.trace, tol = 9 / AT.view.z, x = hv.wx, y = hv.wy;
    const li = lightAt(hv);
    if (li >= 0) { change(() => t.lights.splice(li, 1)); AT.sel = -1; renderSide(); return; }
    const di = t.doors.findIndex(d => segDist(x, y, d.a, d.b) < tol);
    if (di >= 0) { change(() => t.doors.splice(di, 1)); return; }
    for (const key of ['walls', 'seeThrough']) for (let w = 0; w < t[key].length; w++) {
        const l = t[key][w];
        for (let i = 1; i < l.length; i++) if (segDist(x, y, l[i - 1], l[i]) < tol) {
            // The segment goes; the wall either side of it stays.
            change(() => {
                const parts = [l.slice(0, i), l.slice(i)].filter(q => q.length >= 2);
                t[key].splice(w, 1, ...parts);
            });
            return;
        }
    }
}

// ── Events ──
function bindStage() {
    const st = $('at-stage');
    st.addEventListener('contextmenu', e => e.preventDefault());
    st.addEventListener('wheel', e => {
        if (!AT.mode) return;
        e.preventDefault();
        const hv = hoverOf(e);
        zoomAt(Math.exp(-e.deltaY * .0015), hv.sx, hv.sy);
    }, { passive: false });
    st.addEventListener('pointerdown', e => {
        if (!AT.mode || e.target.closest('.at-opts')) return;
        const hv = hoverOf(e);
        AT.hover = hv;
        st.setPointerCapture(e.pointerId);
        if (e.button === 1 || (e.button === 0 && AT.space)) {
            AT.drag = { pan: true, sx: hv.sx, sy: hv.sy, vx: AT.view.x, vy: AT.view.y };
            st.classList.add('pan');
            return;
        }
        if (e.button !== 0 && e.button !== 2) return;
        const alt = e.button === 2;
        if (AT.mode === 'trace') return traceDown(hv, alt, e.detail);
        if (AT.tool === 'lumiere' && !alt) return lightDown(hv);
        if (PAINT(AT.tool)) {
            if (!inBoard(hv.cx, hv.cy)) return;
            const b = AT.board, val = paintValue(AT.tool, alt);
            if (AT.brush === 'remplir') {
                const room = nextRoom(b);
                change(() => region(b, hv.cx, hv.cy).forEach(k => setCell(b, k, val, room)));
                return;
            }
            const k0 = hv.cy * b.w + hv.cx;
            const room = b.outdoor && AT.brush === 'pinceau' && b.label[k0] > 0 && AT.tool === 'batiment' ? b.label[k0] : nextRoom(b);
            AT.drag = AT.brush === 'rect' ? { rect: { x0: hv.cx, y0: hv.cy, x1: hv.cx, y1: hv.cy }, val, room }
                                          : { cells: new Set([k0]), val, room, last: [hv.cx, hv.cy] };
            drawOver();
            return;
        }
        boardClick(hv, alt);
    });
    st.addEventListener('pointermove', e => {
        const hv = hoverOf(e), d = AT.drag;
        AT.hover = hv;
        if (d?.pan) { AT.view.x = d.vx + hv.sx - d.sx; AT.view.y = d.vy + hv.sy - d.sy; applyView(); return; }
        if (d?.rect) { d.rect.x1 = hv.cx; d.rect.y1 = hv.cy; }
        else if (d?.cells) {
            // Every cell on the way, so a fast stroke leaves no gaps.
            const [lx, ly] = d.last, n = Math.max(Math.abs(hv.cx - lx), Math.abs(hv.cy - ly));
            for (let s = 1; s <= n; s++) {
                const x = Math.round(lx + (hv.cx - lx) * s / n), y = Math.round(ly + (hv.cy - ly) * s / n);
                if (inBoard(x, y)) d.cells.add(y * AT.board.w + x);
            }
            d.last = [hv.cx, hv.cy];
        } else if (d?.light !== undefined) {
            const l = lightList()[d.light];
            if (l) {
                if (AT.mode === 'board') { l.x = Math.max(0, Math.min(AT.board.w, Math.round(hv.wx / AT_PX * 2) / 2)); l.y = Math.max(0, Math.min(AT.board.h, Math.round(hv.wy / AT_PX * 2) / 2)); }
                else { l.x = Math.max(0, Math.min(AT.img.w, hv.wx)); l.y = Math.max(0, Math.min(AT.img.h, hv.wy)); }
                d.moved = true;
                AT.nightCache = null;
            }
        }
        updateCell(hv);
        drawOver();
    });
    const up = () => {
        const d = AT.drag;
        AT.drag = null;
        $('at-stage').classList.remove('pan');
        if (!d || d.pan) return;
        const b = AT.board;
        if (d.cells) change(() => d.cells.forEach(k => setCell(b, k, d.val, d.room)));
        else if (d.rect) {
            const r = rectOf(d.rect);
            change(() => { for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) setCell(b, y * b.w + x, d.val, d.room); });
        } else if (d.light !== undefined && d.moved) {
            // A wall lantern moved away from any wall becomes a lamp post.
            const l = lightList()[d.light];
            if (AT.mode === 'board' && l?.k === 'lanterne' && !fitLantern(l)) { l.k = 'reverbere'; delete l.d; l.x = Math.floor(l.x) + .5; l.y = Math.floor(l.y) + .5; }
            // The move happened live; record it as one step from where it started.
            const after = snap();
            if (after !== d.before) { AT.undo.push(d.before); AT.redo = []; setDirty(); refresh(); }
            if (AT.mode === 'board') cleanup(AT.board);
        } else if (d.door) {
            const p = tracePoint(AT.hover);
            if (Math.hypot(p[0] - d.door[0], p[1] - d.door[1]) > 3) change(() => addTraceDoor(d.door, [p[0], p[1]]));
        }
        drawOver();
    };
    st.addEventListener('pointerup', up);
    st.addEventListener('pointercancel', () => { AT.drag = null; drawOver(); });
    st.addEventListener('pointerleave', () => { if (!AT.drag) { AT.hover = null; drawOver(); } });
    new ResizeObserver(() => drawOver()).observe(st);
}

function traceDown(hv, alt, clicks) {
    const t = AT.tool;
    if (t === 'mur') {
        if (alt) { finishWall(); return; }
        if (clicks >= 2) { finishWall(); return; }
        const p = tracePoint(hv);
        if (AT.poly && AT.poly.length >= 2 && Math.hypot(p[0] - AT.poly[0][0], p[1] - AT.poly[0][1]) < 1) {
            AT.poly.push([AT.poly[0][0], AT.poly[0][1]]);   // back on the first point: a closed room
            finishWall();
            return;
        }
        (AT.poly = AT.poly || []).push([p[0], p[1]]);
        renderOpts();
        drawOver();
    } else if (t === 'porte' && !alt) {
        const p = tracePoint(hv);
        AT.drag = { door: [p[0], p[1]] };
    } else if (t === 'lumiere' && !alt) lightDown(hv);
    else if (t === 'gomme' || alt) traceErase(hv);
}

function updateCell(hv) {
    const c = $('at-cell');
    if (AT.mode === 'board') c.textContent = inBoard(hv.cx, hv.cy) ? `Case ${hv.cx + 1}, ${hv.cy + 1}` : '';
    else if (AT.mode === 'trace') c.textContent = `${Math.round(hv.wx)}, ${Math.round(hv.wy)} px`;
}

function bindKeys() {
    document.addEventListener('keydown', e => {
        if (e.target.closest('input, select, textarea')) return;
        const k = e.key;
        if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'Z')) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
        if ((e.ctrlKey || e.metaKey) && (k === 'y' || k === 'Y')) { e.preventDefault(); redo(); return; }
        if ((e.ctrlKey || e.metaKey) && (k === 's' || k === 'S')) { e.preventDefault(); save(); return; }
        if (e.ctrlKey || e.metaKey || e.altKey || !AT.mode) return;
        if (k === ' ') { AT.space = true; $('at-stage').classList.add('pan'); e.preventDefault(); return; }
        if (k === 'Escape') {
            if (AT.poly) { AT.poly = null; renderOpts(); drawOver(); }
            else if (AT.drag && !AT.drag.pan) { AT.drag = null; drawOver(); }
            else if (AT.sel >= 0) { AT.sel = -1; renderSide(); drawOver(); }
            return;
        }
        if (k === 'Enter' && AT.poly) { finishWall(); return; }
        if ((k === 'Delete' || k === 'Backspace') && AT.sel >= 0) { removeLight(); return; }
        if ((k === 'q' || k === 'Q') && AT.tool === 'mobilier') { AT.rot = AT.rot >= 3 ? -1 : AT.rot + 1; renderOpts(); drawOver(); return; }
        if (k === '0') { fit(); return; }
        const tool = toolList().find(([, , key]) => key.toLowerCase() === k.toLowerCase());
        if (tool) pickTool(tool[0]);
    });
    document.addEventListener('keyup', e => { if (e.key === ' ') { AT.space = false; $('at-stage').classList.remove('pan'); } });
}

function removeLight() {
    if (AT.sel < 0) return;
    const i = AT.sel;
    AT.sel = -1;
    change(() => lightList().splice(i, 1));
    renderSide();
}

// ── Panels ──
function kindKey() { return AT.mode === 'trace' ? 'trace' : AT.board?.outdoor ? 'exterieur' : 'interieur'; }
function toolList() { return AT.mode ? AT_TOOLS[kindKey()].flatMap(([, l]) => l) : []; }

function pickTool(id) {
    if (AT.poly && id !== 'mur') finishWall();
    AT.tool = id;
    if (id !== 'lumiere') AT.sel = -1;
    renderTools(); renderOpts(); renderSide(); drawOver();
}

function renderTools() {
    const nav = $('at-tools');
    if (!AT.mode) { fillEl(nav); return; }
    fillEl(nav, AT_TOOLS[kindKey()].map(([group, list]) => [
        h('div', { className: 'at-group', textContent: group }),
        list.map(([id, label, key, paint]) => h('button', { className: 'at-tool' + (AT.tool === id ? ' on' : ''), type: 'button',
            'aria-pressed': String(AT.tool === id), onclick: () => pickTool(id) },
            paint ? h('span', { className: `at-swatch sw-${kindKey()}-${id}` }) : null,
            label, h('span', { className: 'at-key', textContent: key }))),
    ]));
}

function chip(label, on, onclick, extra = '') {
    return h('button', { className: 'at-chip' + (on ? ' on' : '') + (extra ? ' ' + extra : ''), type: 'button', textContent: label, onclick });
}

function renderOpts() {
    const bar = $('at-opts'), t = AT.tool;
    if (!AT.mode) { fillEl(bar); return; }
    const parts = [];
    if (AT.mode === 'board' && PAINT(t)) {
        parts.push(...[['pinceau', 'Pinceau'], ['rect', 'Rectangle'], ['remplir', 'Remplir']].map(([k, label]) =>
            chip(label, AT.brush === k, () => { AT.brush = k; renderOpts(); })));
    } else if (t === 'mobilier') {
        parts.push(...Object.entries(BOARD_PROPS).map(([k, label]) => chip(label, AT.prop === k, () => { AT.prop = k; renderOpts(); })));
        parts.push(h('span', { className: 'at-optsep' }),
            chip('Orientation : ' + (AT.rot < 0 ? 'auto' : ['↑', '→', '↓', '←'][AT.rot]) + ' (Q)', false,
                () => { AT.rot = AT.rot >= 3 ? -1 : AT.rot + 1; renderOpts(); drawOver(); }));
    } else if (t === 'lumiere') {
        if (AT.mode === 'board') parts.push(...[['brasero', 'Brasero'], ['reverbere', 'Réverbère'], ['lanterne', 'Lanterne murale']].map(([k, label]) =>
            chip(label, (lightList()[AT.sel] ? lightList()[AT.sel].k || 'brasero' : AT.light.k) === k, () => setLight('k', k))), h('span', { className: 'at-optsep' }));
        parts.push(...AT_RADII.map(r => chip(`${r} cases`, AT.light.r === r, () => setLight('r', r))));
        parts.push(h('span', { className: 'at-optsep' }),
            ...AT_LIGHT_COLOURS.map(([c, label]) => chip(label, AT.light.color === c, () => setLight('color', c))));
    } else if (t === 'mur' && AT.poly) {
        parts.push(chip('Terminer le mur (Entrée)', true, finishWall), chip('Annuler (Échap)', false, () => { AT.poly = null; renderOpts(); drawOver(); }));
    }
    fillEl(bar, parts);
    const hint = t === 'porte' ? (AT.mode === 'trace' ? AT_HINT_DOOR_TRACE : AT.board.outdoor ? AT_HINT_DOOR_OUT : AT_HINTS.porte)
               : t === 'gomme' && AT.mode === 'trace' ? AT_HINT_GOMME_TRACE : AT_HINTS[t] || '';
    $('at-hint').textContent = hint + (AT.mode ? ' · Espace + glisser : déplacer · 0 : tout voir' : '');
}

function renderSide() {
    const side = $('at-side');
    if (!AT.mode) { fillEl(side); return; }
    const parts = [];
    const kv = (k, v) => h('div', { className: 'at-kv' }, h('span', { textContent: k }), h('b', { textContent: v }));
    if (AT.mode === 'board') {
        const b = AT.board;
        parts.push(h('div', { className: 'at-h', textContent: 'Plan' }),
            kv('Type', b.outdoor ? 'Extérieur' : 'Intérieur'),
            kv('Taille', `${b.w} × ${b.h} cases`));
        const wIn = h('input', { className: 'at-num', type: 'text', inputmode: 'numeric', value: String(b.w), 'aria-label': 'Largeur en cases',
            oninput: e => { e.target.value = e.target.value.replace(/[^0-9]/g, '').slice(0, 3); } });
        const hIn = h('input', { className: 'at-num', type: 'text', inputmode: 'numeric', value: String(b.h), 'aria-label': 'Hauteur en cases',
            oninput: e => { e.target.value = e.target.value.replace(/[^0-9]/g, '').slice(0, 3); } });
        parts.push(h('div', { className: 'at-fields' }, wIn, h('span', { textContent: '×' }), hIn,
            h('button', { className: 'at-btn', type: 'button', textContent: 'Redimensionner', onclick: () => resize(+wIn.value, +hIn.value) })));
        if (b.outdoor) parts.push(h('div', { className: 'at-fields' }, h('span', { textContent: 'Meubles auto' }),
            chip('Oui', b.auto !== false, () => change(() => { b.auto = true; })), chip('Non', b.auto === false, () => change(() => { b.auto = false; }))));
        if (!b.outdoor) parts.push(h('div', { className: 'at-fields' }, h('span', { textContent: 'Murs' }),
            chip('Taillés', !b.cave, () => change(() => { b.cave = false; })), chip('Grotte', !!b.cave, () => change(() => { b.cave = true; }))));
        parts.push(h('div', { className: 'at-h', textContent: 'Contenu' }), h('div', { className: 'at-legend' },
            h('div', {}, h('span', { textContent: 'Portes' }), h('span', { textContent: String(b.doors.length) })),
            h('div', {}, h('span', { textContent: 'Mobilier' }), h('span', { textContent: String(b.props.length) })),
            h('div', {}, h('span', { textContent: 'Lumières' }), h('span', { textContent: String(b.lights.length) })),
            b.outdoor && b.auto !== false && h('div', {}, h('span', { textContent: 'Foyers et bougies (auto)' }),
                h('span', { textContent: String(_furnishLights(b).length) })),
            b.outdoor && h('div', {}, h('span', { textContent: 'Arbres' }), h('span', { textContent: String(b.trees.length) })),
            b.outdoor && h('div', {}, h('span', { textContent: 'Puits' }), h('span', { textContent: String(b.wells.length) })),
            !b.outdoor && h('div', {}, h('span', { textContent: 'Colonnes' }), h('span', { textContent: String(b.columns.length) }))));
    } else {
        const t = AT.trace;
        parts.push(h('div', { className: 'at-h', textContent: 'Image' }),
            kv('Taille', AT.img ? `${AT.img.w} × ${AT.img.h} px` : '…'),
            kv('Case', `${Math.round(cellPx())} px`),
            h('div', { className: 'at-h', textContent: 'Tracé' }), h('div', { className: 'at-legend' },
                h('div', {}, h('span', { textContent: 'Murs' }), h('span', { textContent: String(t.walls.length) })),
                h('div', {}, h('span', { textContent: 'Portes' }), h('span', { textContent: String(t.doors.length) })),
                h('div', {}, h('span', { textContent: 'Lumières' }), h('span', { textContent: String(t.lights.length) }))));
    }
    parts.push(h('div', { className: 'at-h', textContent: 'Aperçu' }), h('div', { className: 'at-fields' },
        chip('Jour', !AT.night, () => { AT.night = false; renderSide(); drawOver(); }),
        chip('Nuit', AT.night, () => { AT.night = true; AT.nightCache = null; renderSide(); drawOver(); })));
    const l = lightList()[AT.sel];
    if (l) {
        const k = cellPx(), r = Math.round(l.r / k * 10) / 10;
        parts.push(h('div', { className: 'at-h', textContent: 'Lumière choisie' }),
            kv('Portée', `${r} case${r > 1 ? 's' : ''}`),
            h('div', { className: 'at-swatches' }, AT_RADII.map(n => chip(String(n), Math.abs(r - n) < .05, () => setLight('r', n)))),
            h('div', { className: 'at-swatches' }, AT_LIGHT_COLOURS.map(([c, label]) => {
                const b = h('button', { className: 'at-colour' + (l.color === c ? ' on' : ''), type: 'button', title: label, 'aria-label': label,
                    onclick: () => setLight('color', c) });
                b.style.background = c;   // the light's own colour (data), not a theme colour
                return b;
            })),
            h('button', { className: 'at-btn', type: 'button', textContent: 'Supprimer la lumière', onclick: removeLight }));
    }
    parts.push(h('div', { className: 'at-h', textContent: 'Aide' }), h('div', { className: 'at-help',
        textContent: 'Molette : zoom · Espace + glisser ou clic molette : déplacer · 0 : tout voir · Ctrl+Z / Ctrl+Y : annuler, rétablir · Ctrl+S : enregistrer. Les joueurs voient la carte une fois enregistrée.' }));
    fillEl(side, parts);
}

function resize(w, hh) {
    const b = AT.board;
    if (!(w >= 4 && hh >= 4 && w <= BOARD_MAX && hh <= BOARD_MAX)) { say(`Taille entre 4 et ${BOARD_MAX} cases.`, true); return; }
    if (w === b.w && hh === b.h) return;
    change(() => {
        const n = blankBoard(b.outdoor ? 'exterieur' : 'interieur', w, hh);
        for (let y = 0; y < Math.min(hh, b.h); y++) for (let x = 0; x < Math.min(w, b.w); x++) {
            const s = y * b.w + x, d = y * w + x;
            if (b.outdoor) { n.label[d] = b.label[s]; n.ground[d] = b.ground[s]; }
            else { n.floor[d] = b.floor[s]; n.water[d] = b.water[s]; }
        }
        const keep = (x, y) => x < w && y < hh;
        Object.assign(n, { title: b.title, cave: b.cave,
            doors: b.doors.filter(d => keep(d.x, d.y)), props: b.props.filter(p => keep(p.x, p.y)),
            lights: b.lights.filter(l => keep(l.x, l.y)), notes: b.notes.filter(t => keep(t.x, t.y)) });
        if (b.outdoor) Object.assign(n, { trees: b.trees.filter(([x, y]) => keep(x, y)), wells: b.wells.filter(([x, y]) => keep(x, y)) });
        else n.columns = b.columns.filter(([x, y]) => keep(x, y));
        AT.board = n;
    });
    fit();
}

function renderBar() {
    $('at-mapname').textContent = AT.map ? AT.map.name : AT.demo ? 'Démonstration' : '…';
    document.title = `ARIA — Atelier${AT.map ? ' · ' + AT.map.name : ''}`;
    $('at-state').textContent = AT.demo ? 'démonstration : rien n’est enregistré'
        : AT.saving ? 'enregistrement…' : AT.dirty ? 'modifications non enregistrées' : AT.mode ? 'enregistré' : '';
    $('at-save').disabled = !AT.mode || AT.saving || AT.demo || !AT.tab;
    $('at-new').disabled = AT.saving || (!AT.demo && !AT.tab);
    $('at-undo').disabled = !AT.undo.length;
    $('at-redo').disabled = !AT.redo.length;
    const sel = $('at-maps');
    sel.hidden = AT.maps.length < 2;
    if (!sel.hidden) fillEl(sel, AT.maps.map(m => h('option', { value: m.id, textContent: m.name, ...(m.id === AT.mapId ? { selected: 'selected' } : {}) })));
}

function refresh() {
    AT.nightCache = null;
    renderArt();
    renderSide();
    renderBar();
    drawOver();
}

function renderAll() { renderBar(); renderTools(); renderOpts(); renderSide(); drawOver(); }

// ── Saving ──
async function save() {
    if (!AT.mode || AT.saving || AT.demo || !AT.tab) return;
    if (AT.poly) finishWall();
    const m = AT.map;
    if (AT.mode === 'board' && m.imageUrl && !m.board && !m.gen
        && !confirm(`Remplacer l’image de « ${m.name} » par ce plan ?`)) return;
    AT.saving = true;
    renderBar();
    try {
        let msg;
        if (AT.mode === 'board') {
            say('Dessin du plan…');
            const b = AT.board, px = boardPx(b);
            const cv = document.createElement('canvas');
            drawBoard(cv, b, px, AT.colors);
            const raw = await new Promise(r => cv.toBlob(r, 'image/webp', .9));
            if (!raw) throw new Error('dessin du plan impossible');
            msg = { t: 'save', kind: 'board', map: m.id, board: boardToJSON(b), raw, px };
        } else msg = { t: 'save', kind: 'trace', map: m.id, geometry: AT.trace };
        say('Envoi au panneau MJ…');
        const r = await ask(msg, 'saved', 180000);
        if (!r.ok) throw new Error(r.msg || 'échec');
        if (r.map?.map) AT.map = r.map.map;
        AT.dirty = false;
        say('✓ Enregistré dans la campagne.');
    } catch (e) {
        say('Erreur : ' + e.message, true);
    }
    AT.saving = false;
    renderBar();
}

async function newMap() {
    if (AT.demo) {   // back to the start screen; nothing was saved anyway
        if (AT.map.imageUrl.startsWith('blob:')) URL.revokeObjectURL(AT.map.imageUrl);
        Object.assign(AT.map, { imageUrl: '', size: null, grid: null });
        AT.undo = []; AT.redo = []; AT.dirty = false;
        showStart();
        renderBar();
        return;
    }
    if (AT.dirty && !confirm('Abandonner les modifications non enregistrées ?')) return;
    try {
        const d = await ask({ t: 'new' }, 'map', 20000);
        if (d.map) AT.maps.push({ id: d.map.id, name: d.map.name });
        loadMap(d);
    } catch (e) { say('Erreur : ' + e.message, true); }
}

// ── Start ──
function boot() {
    AT.colors = mapColors();
    AT.ui = readUi();
    bindStage();
    bindKeys();
    $('at-undo').addEventListener('click', undo);
    $('at-redo').addEventListener('click', redo);
    $('at-save').addEventListener('click', save);
    $('at-new').addEventListener('click', newMap);
    $('at-maps').addEventListener('change', e => {
        if (AT.dirty && !confirm('Abandonner les modifications non enregistrées ?')) { renderBar(); return; }
        location.search = `?camp=${encodeURIComponent(AT.camp)}&map=${encodeURIComponent(e.target.value)}`;
    });
    // Opened from the panel: going back closes this window, the panel is still there.
    $('at-back').addEventListener('click', e => { if (window.opener && !window.opener.closed) { e.preventDefault(); window.close(); } });
    window.addEventListener('beforeunload', e => { if (AT.dirty && !AT.demo) { e.preventDefault(); e.returnValue = ''; } });
    window.addEventListener('resize', drawOver);
    if (AT.demo) {
        AT.map = { id: 'demo', name: 'Démonstration', kind: 'monde', imageUrl: '', size: null, grid: null, gen: null, board: null, geometry: null };
        showStart();
        renderBar();
        return;
    }
    if (!AT.camp || typeof BroadcastChannel === 'undefined') { noPanel(); return; }
    chan = new BroadcastChannel('aria-atelier');
    chan.onmessage = onChannel;
    connect();
}

boot();
