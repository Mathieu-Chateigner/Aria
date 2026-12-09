// ═══════════════════════════════════════════
//  ARIA OVERLAY EDITOR
// ═══════════════════════════════════════════
const params     = new URLSearchParams(window.location.search);
const OWNER_TYPE = params.get('type') || 'player';
const OWNER_ID   = params.get('id')   || '';
const OVERLAY_ID = OWNER_TYPE + '_' + OWNER_ID;

// The preview is the real overlay, which authenticates with the save key (same
// origin, so it is in localStorage). This page itself gets an 'editor' token from the
// ably-token function: publish on this layout's channel, and nothing else.
const SAVE_KEY   = localStorage.getItem('aria-save-key') || '';

// Same-origin lookup for the join code, so the preview iframe and test-event
// publishers land on the campaign-scoped channels the real overlay listens to
// (see "Per-campaign channel scoping" in CLAUDE.md) instead of the global ones.
function getCampaignCode() {
    try {
        if (OWNER_TYPE === 'gm') {
            const camps = JSON.parse(localStorage.getItem('aria-gm-campaigns') || '[]');
            return (camps.find(c => c.id === OWNER_ID)?.joinCode || '').toUpperCase();
        }
        const chars = JSON.parse(localStorage.getItem('aria-characters') || '[]');
        return (chars.find(c => c.id === OWNER_ID)?.campaignKey || '').toUpperCase();
    } catch (_) { return ''; }
}
const CAMPAIGN = getCampaignCode();
function campaignChannel(base) { return CAMPAIGN ? `${base}-${CAMPAIGN}` : base; }

let widgets       = [];
let layoutLoaded  = false;   // set by init(): the image sweep runs only against a layout really read
// Scenes: config.widgets is the default scene (id ''), so OBS URLs without &scene=
// keep working; extra scenes live in config.scenes = [{ id, name, widgets }]. The
// OBS URL carries the id, so renaming a scene doesn't break a browser source.
let scenes        = [];
let sceneId       = '';
let selectedId    = null;
let snapToGrid    = false;
let ablyClient    = null;
let ablyChannel   = null;
let autoSaveTimer = null;
// Undo (Ctrl+Z): snapshots of `widgets` taken before each change, current scene only.
let undoStack     = [];

// Widget types whose render picks a single player from presence — 'character_name'
// used to always show the first one connected. This is the list that gets a "Joueur
// lié" picker in the props panel instead.
const LINKABLE_TYPES = ['character_name', 'hp_bar', 'stats', 'protection', 'skills', 'weapons', 'inventory', 'potions'];

const WIDGET_DEFS = {
    persistent: [
        { type: 'character_name',    label: 'Nom / Classe',        defaultW: 30, defaultH: 8  },
        { type: 'hp_bar',            label: 'Barre de PV',          defaultW: 30, defaultH: 10 },
        { type: 'stats',             label: 'Statistiques',          defaultW: 30, defaultH: 18 },
        { type: 'protection',        label: 'Protection',            defaultW: 25, defaultH: 7  },
        { type: 'skills',            label: 'Compétences',           defaultW: 28, defaultH: 25 },
        { type: 'weapons',           label: 'Armes',                 defaultW: 28, defaultH: 15 },
        { type: 'inventory',         label: 'Inventaire',            defaultW: 28, defaultH: 20 },
        { type: 'potions',           label: 'Potions',               defaultW: 25, defaultH: 15 },
        { type: 'custom_text',       label: 'Texte libre',           defaultW: 30, defaultH: 10 },
        { type: 'image',             label: 'Image / fond',          defaultW: 100, defaultH: 100 },
        { type: 'map',               label: 'Carte',                 defaultW: 40, defaultH: 45 },
        { type: 'campaign_name',     label: 'Nom campagne',          defaultW: 30, defaultH: 8 },
        { type: 'player_hp_summary', label: 'PV joueurs (résumé)',   defaultW: 30, defaultH: 30 },
        { type: 'player_stats',      label: 'Stats joueurs',         defaultW: 35, defaultH: 35, gmOnly: true },
        { type: 'player_inventory',  label: 'Inventaires joueurs',   defaultW: 30, defaultH: 30, gmOnly: true },
        { type: 'player_skills',     label: 'Compétences joueurs',   defaultW: 30, defaultH: 30, gmOnly: true },
        { type: 'monster_list',      label: 'Monstres',              defaultW: 30, defaultH: 30, gmOnly: true },
        { type: 'roll_history',      label: 'Historique jets',       defaultW: 35, defaultH: 25 },
        { type: 'camera',            label: 'Caméra joueur',         defaultW: 25, defaultH: 20 },
    ],
    event: [
        { type: 'roll_card',         label: 'Carte de jet',         defaultW: 16.5, defaultH: 24 },
        { type: 'card_draw',         label: 'Carte tirée',          defaultW: 10.5, defaultH: 29 },
        { type: 'damage_number',     label: 'Nombre de dégâts',     defaultW: 15, defaultH: 12 },
        { type: 'heal_number',       label: 'Nombre de soin',       defaultW: 15, defaultH: 12 },
        { type: 'hp_bar_animation',  label: 'Barre PV (animation)', defaultW: 22, defaultH: 9.3 },
        { type: 'mort_screen',       label: 'Écran MORT',           defaultW: 100, defaultH: 100 },
        { type: 'waiting_screen',    label: "Écran d'attente",      defaultW: 10.6, defaultH: 5.8 },
        // Full-screen VFX: nothing to place, so they are checkboxes in the palette
        // rather than boxes on the canvas. Present in the layout = enabled.
        { type: 'screen_shake',       label: 'Secousse écran',       defaultW: 100, defaultH: 100, toggleOnly: true },
        { type: 'damage_vignette',    label: 'Vignette rouge',       defaultW: 100, defaultH: 100, toggleOnly: true },
        { type: 'blood_particles',    label: 'Particules de sang',   defaultW: 100, defaultH: 100, toggleOnly: true },
        { type: 'crit_particles',     label: 'Confettis critiques',  defaultW: 100, defaultH: 100, toggleOnly: true },
    ],
};

const TOGGLE_ONLY_TYPES = new Set(WIDGET_DEFS.event.filter(d => d.toggleOnly).map(d => d.type));

const WIDGET_LABELS = Object.fromEntries(
    [...WIDGET_DEFS.persistent, ...WIDGET_DEFS.event].map(d => [d.type, d.label])
);

// Load overlay config from Supabase, connect Ably, and initialize the editor canvas.
async function init() {
    if (!OWNER_ID) {
        document.getElementById('editor-owner-label').textContent = 'Aucun personnage/campagne sélectionné';
        return;
    }

    const got = await sbSelectOrNull('overlay_configs', 'id=eq.' + encodeURIComponent(OVERLAY_ID));
    layoutLoaded = got !== null;   // a failed read must not pass for "no picture in use"
    const rows = got || [];
    if (rows.length && rows[0].config?.widgets) {
        widgets = rows[0].config.widgets;
        // Layouts saved before the height was locked can hold any height for an
        // event widget; the overlay ignores it, so re-derive it from the width.
        widgets.forEach(w => lockEventRatio(w, 'w'));
        scenes = Array.isArray(rows[0].config.scenes) ? rows[0].config.scenes : [];
        scenes.forEach(sc => (sc.widgets || []).forEach(w => lockEventRatio(w, 'w')));
    }
    scenes.unshift({ id: '', name: 'Principale', widgets });

    document.getElementById('editor-owner-label').textContent =
        OWNER_TYPE === 'player' ? 'Joueur — ' + OWNER_ID : 'MJ — ' + OWNER_ID;

    if (OWNER_ID && sbSignedIn()) {
        ablyClient = ablyConnect({ kind: 'editor', overlay: OVERLAY_ID });
        ablyChannel = ablyClient.channels.get('aria-overlay-config:' + OVERLAY_ID);
    }

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);
    renderPalette();
    renderEffectToggles();
    renderCanvas();
    bindTopbarButtons();
    bindPropsPanel();
    initPreview();

    const canvas = document.getElementById('editor-canvas');
    canvas.addEventListener('mousedown', e => { if (e.target === canvas) selectWidget(null); });
    canvas.addEventListener('dragover', e => e.preventDefault());
    canvas.addEventListener('drop', e => {
        e.preventDefault();
        const type = e.dataTransfer.getData('widgetType');
        if (!type) return;
        const rect = canvas.getBoundingClientRect();
        addWidget(type, ((e.clientX - rect.left) / rect.width) * 100, ((e.clientY - rect.top) / rect.height) * 100);
    });
}

// Resize the editor canvas AND the live preview frame to the same pixel size —
// widget positions are percentages, so the two only look comparable ("what the
// overlay shows") when both boxes are literally the same size, not just both 16:9.
function resizeCanvas() {
    const wrap         = document.getElementById('editor-canvas-wrap');
    const previewWrap  = document.getElementById('preview-canvas-wrap');
    const canvas       = document.getElementById('editor-canvas');
    const previewFrame = document.getElementById('preview-frame-wrap');
    // Both boxes are centred in columns of the same height, so they line up as long
    // as they get the same size. The label above and the test buttons below are
    // out of flow, so the height is capped to keep clear of both symmetrically.
    const labelH = (wrap.querySelector('.palette-section-label')?.offsetHeight || 0) + 10;
    const testsH = (document.getElementById('preview-tests-wrap')?.offsetHeight || 0) + 10;
    const availW = Math.min(wrap.clientWidth - 28, previewWrap.clientWidth);
    const availH = Math.min(wrap.clientHeight - 32, previewWrap.clientHeight) - 2 * Math.max(labelH, testsH);
    const w = Math.min(availW, availH * 16 / 9);
    const h = w * 9 / 16;
    canvas.style.width  = w + 'px';
    canvas.style.height = h + 'px';
    previewFrame.style.width  = w + 'px';
    previewFrame.style.height = h + 'px';
    // The iframe itself stays 1920x1080 — what OBS renders — and is scaled to fit.
    const frame = document.getElementById('preview-frame');
    if (frame) frame.style.transform = `scale(${previewFrame.clientWidth / 1920})`;
}

// Bind click handlers for the Save and Grid Snap topbar buttons.
// ── SCENES ────────────────────────────────────
function currentScene() { return scenes.find(sc => sc.id === sceneId) || scenes[0]; }

function renderScenePicker() {
    const pick = document.getElementById('scene-pick');
    pick.innerHTML = '';
    scenes.forEach(sc => {
        const opt = document.createElement('option');
        opt.value = sc.id;
        opt.textContent = sc.name;
        pick.appendChild(opt);
    });
    pick.value = sceneId;
    document.getElementById('btn-scene-delete').disabled = !sceneId;
    document.getElementById('btn-scene-rename').disabled = !sceneId;
}

// `widgets` is reassigned by deletes, so write it back before leaving the scene.
function switchScene(id) {
    currentScene().widgets = widgets;
    sceneId = id;
    widgets = currentScene().widgets;
    selectedId = null;
    undoStack = [];
    renderScenePicker();
    renderCanvas(); renderEffectToggles(); syncPropsPanel();
    document.getElementById('preview-frame').src = buildPreviewUrl();
}

function bindSceneButtons() {
    document.getElementById('scene-pick').addEventListener('change', e => switchScene(e.target.value));
    document.getElementById('btn-scene-add').addEventListener('click', () => {
        const name = (prompt('Nom de la nouvelle scène (copie de « ' + currentScene().name + ' ») :') || '').trim();
        if (!name) return;
        currentScene().widgets = widgets;
        // Fresh widget ids: content-update targets a widgetId, a shared one would
        // write into the other scene's widget.
        const copy = JSON.parse(JSON.stringify(widgets)).map(w => ({ ...w, id: crypto.randomUUID() }));
        const id = crypto.randomUUID().slice(0, 8);
        scenes.push({ id, name, widgets: copy });
        switchScene(id);
        saveConfig();
    });
    document.getElementById('btn-scene-rename').addEventListener('click', () => {
        if (!sceneId) return;
        const name = (prompt('Nouveau nom :', currentScene().name) || '').trim();
        if (!name) return;
        currentScene().name = name;
        renderScenePicker(); saveConfig();
    });
    document.getElementById('btn-scene-delete').addEventListener('click', () => {
        if (!sceneId || !confirm('Supprimer la scène « ' + currentScene().name + ' » ?')) return;
        scenes = scenes.filter(sc => sc.id !== sceneId);
        sceneId = '';
        widgets = scenes[0].widgets;
        switchScene('');
        saveConfig();
    });
    document.getElementById('btn-scene-url').addEventListener('click', async () => {
        const p = new URLSearchParams({ s: SAVE_KEY });
        if (sceneId) p.set('scene', sceneId);
        const url = new URL('aria-overlay.html?' + p, location.href).href;
        const btn = document.getElementById('btn-scene-url');
        try { await navigator.clipboard.writeText(url); btn.textContent = '✓ Copiée'; }
        catch (_) { prompt('URL OBS de cette scène :', url); }
        setTimeout(() => { btn.textContent = '📋 URL scène'; }, 1200);
    });
}

function bindTopbarButtons() {
    renderScenePicker();
    bindSceneButtons();
    document.getElementById('btn-save').addEventListener('click', saveConfig);
    document.getElementById('btn-undo').addEventListener('click', undo);
    document.getElementById('btn-grid-snap').addEventListener('click', () => {
        snapToGrid = !snapToGrid;
        document.getElementById('btn-grid-snap').classList.toggle('active', snapToGrid);
        document.getElementById('editor-canvas').classList.toggle('grid-on', snapToGrid);
    });
}

// Populate the widget palette sidebar from WIDGET_DEFS.
function renderPalette() {
    const persistentEl = document.getElementById('palette-persistent');
    const eventEl      = document.getElementById('palette-event');
    persistentEl.innerHTML = '';
    eventEl.innerHTML = '';

    for (const def of WIDGET_DEFS.persistent) {
        if (def.gmOnly && OWNER_TYPE !== 'gm') continue;
        const el = document.createElement('div');
        el.className = 'palette-item';
        el.textContent = def.label;
        el.draggable = true;
        el.addEventListener('dragstart', e => e.dataTransfer.setData('widgetType', def.type));
        el.addEventListener('click', () => addWidget(def.type, 10, 10));
        persistentEl.appendChild(el);
    }

    for (const def of WIDGET_DEFS.event) {
        if (def.toggleOnly) continue;
        const el = document.createElement('div');
        el.className = 'palette-item event-item';
        el.textContent = def.label;
        el.draggable = true;
        el.addEventListener('dragstart', e => e.dataTransfer.setData('widgetType', def.type));
        el.addEventListener('click', () => addWidget(def.type, 30, 30));
        eventEl.appendChild(el);
    }
}

// Full-screen VFX have no position: they are either in the layout or not. One
// checkbox each, instead of four stacked 100%-wide boxes nothing could be selected
// through.
function renderEffectToggles() {
    const box = document.getElementById('palette-effects');
    box.innerHTML = '';
    for (const def of WIDGET_DEFS.event.filter(d => d.toggleOnly)) {
        const row = document.createElement('label');
        row.className = 'palette-item effect-item';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = widgets.some(w => w.type === def.type);
        cb.addEventListener('change', () => {
            if (cb.checked) addWidget(def.type, 0, 0);
            else { pushUndo(); widgets = widgets.filter(w => w.type !== def.type); }
            scheduleAutoSave();
        });
        row.appendChild(cb);
        row.appendChild(document.createTextNode(def.label));
        box.appendChild(row);
    }
}

// Create and add a new widget of the given type at (x, y) on the canvas.
function addWidget(type, x, y) {
    const allDefs = [...WIDGET_DEFS.persistent, ...WIDGET_DEFS.event];
    const def = allDefs.find(d => d.type === type);
    if (!def) return;
    pushUndo();
    const widget = {
        id: crypto.randomUUID(),
        type,
        category: WIDGET_DEFS.event.some(d => d.type === type) ? 'event' : 'persistent',
        x: snapVal(x), y: snapVal(y), w: def.defaultW, h: def.defaultH,
        visible: true,
        config: { opacity: 1, fontSize: 14 },
    };
    if (type === 'custom_text' || type === 'campaign_name') widget.config.content = '';
    if (['skills','inventory','potions','roll_history','player_hp_summary','player_stats',
         'player_inventory','player_skills','monster_list'].includes(type)) widget.config.maxItems = 8;
    if (type === 'camera') widget.config.streamId = '';
    if (type === 'image') { widget.x = 0; widget.y = 0; widget.config.src = ''; }
    lockEventRatio(widget, 'w');
    widgets.push(widget);
    renderCanvas();
    if (!TOGGLE_ONLY_TYPES.has(type)) selectWidget(widget.id);
    scheduleAutoSave();
}

// Remember the layout before a change, for Ctrl+Z.
function pushUndo(snap = JSON.stringify(widgets)) {
    if (undoStack[undoStack.length - 1] === snap) return;
    undoStack.push(snap);
    if (undoStack.length > 50) undoStack.shift();
}
function undo() {
    if (!undoStack.length) return;
    widgets = JSON.parse(undoStack.pop());
    currentScene().widgets = widgets;
    if (!widgets.some(w => w.id === selectedId)) selectedId = null;
    renderCanvas(); renderEffectToggles(); syncPropsPanel(); scheduleAutoSave();
}

// Snap a percentage value to the nearest grid step when grid snap is enabled.
function snapVal(v) {
    return snapToGrid ? Math.round(v / 5) * 5 : Math.round(v * 10) / 10;
}

// Event widgets are drawn on stream at their natural size scaled by w / baseW
// (see EVENT_BASE_SIZE in aria-overlay.js) — their height is NOT free, it follows
// the width. So the editor locks their box to the same ratio; otherwise the
// outline here and the card on stream had nothing to do with each other.
// mort_screen is excluded: it is full-screen and gets no scale.
const EVENT_RATIO = Object.fromEntries(WIDGET_DEFS.event
    .filter(d => d.type !== 'mort_screen' && !d.toggleOnly)
    .map(d => [d.type, d.defaultH / d.defaultW]));

function eventRatio(type) { return EVENT_RATIO[type] || 0; }

// Force an event widget's height back onto its ratio (driving from 'w' or 'h').
function lockEventRatio(widget, drive) {
    const r = eventRatio(widget.type);
    if (!r) return;
    if (drive === 'h') widget.w = widget.h / r;
    // aria-overlay.js clamps the scale to [0.3, 3]; past that the box would grow
    // while the card on stream stops growing.
    const baseW = WIDGET_DEFS.event.find(d => d.type === widget.type).defaultW;
    widget.w = snapVal(Math.max(0.3 * baseW, Math.min(3 * baseW, widget.w)));
    widget.h = snapVal(widget.w * r);
}

// Alignment snapping: while the grid is off, a dragged/resized edge or centre that
// lands within SNAP_T percent of a canvas edge/centre or of another widget's
// edge/centre locks onto it, and a guide line is drawn. Hold Alt to bypass.
const SNAP_T = 0.8;

function snapCands(exceptId) {
    const others = widgets.filter(w => w.id !== exceptId);
    return {
        x: [0, 50, 100, ...others.flatMap(w => [w.x, w.x + w.w / 2, w.x + w.w])],
        y: [0, 50, 100, ...others.flatMap(w => [w.y, w.y + w.h / 2, w.y + w.h])],
    };
}

// Best snap for a set of [offsetFromOrigin, absolutePosition] edges against candidates.
// Returns { origin, line } — the new origin value and the guide to draw — or null.
function snapEdges(edges, cands) {
    let best = null;
    for (const [off, val] of edges)
        for (const c of cands) {
            const d = Math.abs(val - c);
            if (d <= SNAP_T && (!best || d < best.d)) best = { d, origin: c - off, line: c };
        }
    return best;
}

function snapMove(widget, x, y) {
    const c = snapCands(widget.id);
    const bx = snapEdges([[0, x], [widget.w / 2, x + widget.w / 2], [widget.w, x + widget.w]], c.x);
    const by = snapEdges([[0, y], [widget.h / 2, y + widget.h / 2], [widget.h, y + widget.h]], c.y);
    return { x: bx ? bx.origin : x, y: by ? by.origin : y, guides: [bx && ['x', bx.line], by && ['y', by.line]] };
}

// Snap one edge value to its candidate list; returns [value, guideLine|null].
function snapOne(val, cands) {
    const b = snapEdges([[0, val]], cands);
    return b ? [b.origin, b.line] : [val, null];
}

// Draw (or clear) the guide lines on the canvas.
function showGuides(guides) {
    const canvas = document.getElementById('editor-canvas');
    canvas.querySelectorAll('.snap-guide').forEach(g => g.remove());
    for (const g of guides) {
        if (!g) continue;
        const [axis, at] = g;
        const line = document.createElement('div');
        line.className = 'snap-guide ' + axis;
        line.style[axis === 'x' ? 'left' : 'top'] = at + '%';
        canvas.appendChild(line);
    }
}

// Rebuild all widget DOM elements on the editor canvas from the widgets array.
function renderCanvas() {
    const canvas = document.getElementById('editor-canvas');
    [...canvas.children].forEach(c => c.remove());

    for (const widget of widgets) {
        if (TOGGLE_ONLY_TYPES.has(widget.type)) continue;
        const el = document.createElement('div');
        el.className = 'editor-widget' + (widget.category === 'event' ? ' event-widget' : '')
                     + (widget.type === 'image' ? ' image-widget' : '');
        if (widget.type === 'image' && /^https:\/\/[^\s"'()\\]+$/.test(widget.config?.src || '')) el.style.backgroundImage = `url("${widget.config.src}")`;
        if (widget.id === selectedId) el.classList.add('selected');
        el.dataset.id = widget.id;
        el.style.left = widget.x + '%'; el.style.top = widget.y + '%';
        el.style.width = widget.w + '%'; el.style.height = widget.h + '%';
        el.style.opacity = widget.config?.opacity ?? 1;

        const label = document.createElement('div');
        label.className = 'widget-label';
        label.textContent = WIDGET_LABELS[widget.type] || widget.type;
        el.appendChild(label);

        // A ratio-locked event widget always scales as one image, so a side handle
        // would move both dimensions at once — it looked like the side handles did
        // what the corners do. Those widgets only get the corners.
        const dirs = eventRatio(widget.type) ? ['nw','ne','se','sw'] : ['nw','n','ne','e','se','s','sw','w'];
        for (const dir of dirs) {
            const h = document.createElement('div');
            h.className = 'resize-handle ' + dir;
            h.addEventListener('mousedown', e => { e.stopPropagation(); startResize(e, widget.id, dir); });
            el.appendChild(h);
        }

        el.addEventListener('mousedown', e => {
            if (e.target.classList.contains('resize-handle')) return;
            selectWidget(widget.id);
            startDrag(e, widget.id);
        });
        canvas.appendChild(el);
    }
}

// Begin dragging a widget, tracking mouse movement relative to the canvas.
function startDrag(e, widgetId) {
    const canvas = document.getElementById('editor-canvas');
    const rect = canvas.getBoundingClientRect();
    const widget = widgets.find(w => w.id === widgetId);
    const startX = e.clientX, startY = e.clientY, origX = widget.x, origY = widget.y;
    const before = JSON.stringify(widgets);

    function onMove(e) {
        let x = origX + ((e.clientX - startX) / rect.width) * 100;
        let y = origY + ((e.clientY - startY) / rect.height) * 100;
        let guides = [];
        if (!snapToGrid && !e.altKey) ({ x, y, guides } = snapMove(widget, x, y));
        showGuides(guides);
        widget.x = snapVal(Math.max(0, Math.min(100 - widget.w, x)));
        widget.y = snapVal(Math.max(0, Math.min(100 - widget.h, y)));
        const el = document.querySelector(`.editor-widget[data-id="${widgetId}"]`);
        if (el) { el.style.left = widget.x + '%'; el.style.top = widget.y + '%'; }
        syncPropsPanel();
    }
    function onUp() {
        showGuides([]); document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp);
        if (JSON.stringify(widgets) !== before) { pushUndo(before); scheduleAutoSave(); }
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    e.preventDefault();
}

// Begin resizing a widget using a named handle direction (n/s/e/w corners).
function startResize(e, widgetId, handle) {
    const canvas = document.getElementById('editor-canvas');
    const rect = canvas.getBoundingClientRect();
    const widget = widgets.find(w => w.id === widgetId);
    const startX = e.clientX, startY = e.clientY;
    const { x: sx, y: sy, w: sw, h: sh } = widget;
    const MIN = 5;
    const before = JSON.stringify(widgets);

    const cands = snapCands(widgetId);

    // Ratio lock: forced for event widgets (the overlay derives their height from
    // their width anyway), on Ctrl for everything else. Alt already means "no snap".
    const vertical = handle === 'n' || handle === 's';

    function onMove(e) {
        const dx = ((e.clientX - startX) / rect.width) * 100;
        const dy = ((e.clientY - startY) / rect.height) * 100;
        const snap = !snapToGrid && !e.altKey;
        let guides = [];
        const fit = (val, axis) => {
            if (!snap) return val;
            const [v, line] = snapOne(val, cands[axis]);
            if (line !== null) guides.push([axis, line]);
            return v;
        };
        let nx = sx, ny = sy, nw = sw, nh = sh;
        if (handle.includes('e')) nw = Math.max(MIN, fit(sx + sw + dx, 'x') - sx);
        if (handle.includes('s')) nh = Math.max(MIN, fit(sy + sh + dy, 'y') - sy);
        if (handle.includes('w')) { nx = Math.min(fit(sx + dx, 'x'), sx + sw - MIN); nw = sx + sw - nx; }
        if (handle.includes('n')) { ny = Math.min(fit(sy + dy, 'y'), sy + sh - MIN); nh = sy + sh - ny; }

        const ratio = eventRatio(widget.type) || (e.ctrlKey ? sh / sw : 0);
        if (ratio) {
            if (vertical) nw = nh / ratio; else nh = nw * ratio;
            if (handle.includes('w')) nx = sx + sw - nw;
            if (handle.includes('n')) ny = sy + sh - nh;
            // the derived axis no longer sits on whatever it snapped to
            guides = guides.filter(g => g[0] === (vertical ? 'y' : 'x'));
        }
        widget.x = snapVal(nx); widget.y = snapVal(ny);
        widget.w = snapVal(nw); widget.h = snapVal(nh);
        lockEventRatio(widget, vertical ? 'h' : 'w');   // also applies the scale clamp
        showGuides(guides);
        const el = document.querySelector(`.editor-widget[data-id="${widgetId}"]`);
        if (el) { el.style.left = widget.x + '%'; el.style.top = widget.y + '%'; el.style.width = widget.w + '%'; el.style.height = widget.h + '%'; }
        syncPropsPanel();
    }
    function onUp() {
        showGuides([]); document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp);
        if (JSON.stringify(widgets) !== before) { pushUndo(before); scheduleAutoSave(); }
    }
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    e.preventDefault();
}

// Set the selected widget by ID and sync the properties panel.
function selectWidget(id) {
    selectedId = id;
    document.querySelectorAll('.editor-widget').forEach(el => el.classList.toggle('selected', el.dataset.id === id));
    syncPropsPanel();
}

// Reflect the selected widget's current properties into the right panel inputs.
function syncPropsPanel() {
    const panel = document.getElementById('props-panel');
    const empty = document.getElementById('props-empty');
    const widget = widgets.find(w => w.id === selectedId);
    if (!widget) { panel.style.display = 'none'; empty.style.display = ''; return; }
    panel.style.display = ''; empty.style.display = 'none';
    document.getElementById('props-type-label').textContent = WIDGET_LABELS[widget.type] || widget.type;
    document.getElementById('prop-x').value         = Math.round(widget.x * 10) / 10;
    document.getElementById('prop-y').value         = Math.round(widget.y * 10) / 10;
    document.getElementById('prop-w').value         = Math.round(widget.w * 10) / 10;
    document.getElementById('prop-h').value         = Math.round(widget.h * 10) / 10;
    document.getElementById('prop-opacity').value   = widget.config?.opacity ?? 1;
    document.getElementById('prop-font-size').value = widget.config?.fontSize ?? 14;
    const hasContent  = ['custom_text','campaign_name'].includes(widget.type);
    const hasMaxItems = ['skills','inventory','potions','roll_history','player_hp_summary',
                         'player_stats','player_inventory','player_skills','monster_list'].includes(widget.type);
    document.getElementById('prop-content-wrap').style.display  = hasContent  ? '' : 'none';
    document.getElementById('prop-maxitems-wrap').style.display = hasMaxItems ? '' : 'none';
    if (hasContent)  document.getElementById('prop-content').value  = widget.config?.content  || '';
    if (hasMaxItems) document.getElementById('prop-maxitems').value = widget.config?.maxItems || 8;
    const hasHideName = widget.type === 'hp_bar';
    document.getElementById('prop-hidename-wrap').style.display = hasHideName ? '' : 'none';
    if (hasHideName) document.getElementById('prop-hidename').checked = !!widget.config?.hideName;
    const hasStreamId = widget.type === 'camera';
    document.getElementById('prop-stream-id-wrap').style.display = hasStreamId ? '' : 'none';
    if (hasStreamId) {
        document.getElementById('prop-stream-id').value = widget.config?.streamId || '';
        refreshStreamPicker();
    }
    document.getElementById('prop-image-wrap').style.display = widget.type === 'image' ? '' : 'none';
    const hasCharId = LINKABLE_TYPES.includes(widget.type);
    document.getElementById('prop-charid-wrap').style.display = hasCharId ? '' : 'none';
    if (hasCharId) refreshCharIdPicker(widget.config?.charId || '');
}

// Same source as availableStreams(), but the charId rather than the derived
// stream id — the "Joueur lié" picker locks a widget to one player instead of
// falling back to whichever presence entry arrives first.
function availablePlayers() {
    const out = [];
    if (OWNER_TYPE === 'gm' && OWNER_ID) {
        let known = {};
        try { known = JSON.parse(localStorage.getItem('aria-gm-known-players-' + OWNER_ID) || '{}'); } catch (_) {}
        Object.values(known).forEach(p => {
            if (!p?.charId) return;
            out.push({ charId: p.charId, label: p.name || p.charId });
        });
    } else if (OWNER_ID) {
        let chars = [];
        try { chars = JSON.parse(localStorage.getItem('aria-characters') || '[]'); } catch (_) {}
        const me = chars.find(c => c.id === OWNER_ID);
        out.push({ charId: OWNER_ID, label: (me?.name || 'Vous') + ' (vous)' });
        // Table-mates seen once in this campaign, written by the player panel.
        let seen = {};
        try { seen = JSON.parse(localStorage.getItem('aria-known-players-' + OWNER_ID) || '{}'); } catch (_) {}
        Object.entries(seen).forEach(([charId, name]) => { if (charId !== OWNER_ID) out.push({ charId, label: name || charId }); });
        // Players already linked in a layout, from before that list existed; named
        // from the camera picker's history when it knows them.
        let streams = {};
        try { streams = JSON.parse(localStorage.getItem('aria-known-streams-' + OWNER_ID) || '{}'); } catch (_) {}
        scenes.flatMap(sc => sc.widgets || []).forEach(w => {
            const id = w.config?.charId;
            if (id && !out.some(p => p.charId === id)) out.push({ charId: id, label: streams['aria_' + id.slice(0, 8)] || id });
        });
    }
    return out;
}

function refreshCharIdPicker(current) {
    const pick = document.getElementById('prop-charid-pick');
    if (!pick) return;
    pick.innerHTML = '';
    const none = document.createElement('option');
    none.value = '';
    // On a player overlay "auto" is that overlay's own character (the only entry the
    // picker offers anyway); on a GM overlay it is the first known player.
    none.textContent = OWNER_TYPE === 'gm' ? '— auto (1er joueur connu) —' : '— auto (vous) —';
    pick.appendChild(none);
    availablePlayers().forEach(p => {
        const opt = document.createElement('option');
        opt.value = p.charId;
        opt.textContent = p.label;   // textContent: names come from presence payloads
        pick.appendChild(opt);
    });
    pick.value = [...pick.options].some(o => o.value === current) ? current : '';
}

// Stream IDs are derived from UUIDs (player: 'aria_' + charId[0..8], GM:
// 'aria_gm_' + campaignId[0..8]) and displayed nowhere in the player/GM panels, so
// the camera widget's ID field was unfillable without the devtools. Rebuild the
// list from the same localStorage the panels write, on the same origin.
function availableStreams() {
    const out = [];
    if (OWNER_TYPE === 'gm' && OWNER_ID) {
        out.push({ sid: 'aria_gm_' + OWNER_ID.slice(0, 8), label: 'MJ (vous)' });
        let known = {};
        try { known = JSON.parse(localStorage.getItem('aria-gm-known-players-' + OWNER_ID) || '{}'); } catch (_) {}
        Object.values(known).forEach(p => {
            if (!p?.charId) return;
            out.push({ sid: 'aria_' + String(p.charId).slice(0, 8), label: p.name || p.charId });
        });
    } else if (OWNER_ID) {
        let chars = [];
        try { chars = JSON.parse(localStorage.getItem('aria-characters') || '[]'); } catch (_) {}
        const me = chars.find(c => c.id === OWNER_ID);
        out.push({ sid: 'aria_' + OWNER_ID.slice(0, 8), label: (me?.name || 'Vous') + ' (vous)' });
        let seen = {};
        try { seen = JSON.parse(localStorage.getItem('aria-known-streams-' + OWNER_ID) || '{}'); } catch (_) {}
        Object.entries(seen).forEach(([sid, name]) => { if (sid !== out[0].sid) out.push({ sid, label: name || sid }); });
    }
    return out;
}

// Fill the picker with the detected streams and mirror the current value into it.
function refreshStreamPicker() {
    const pick  = document.getElementById('prop-stream-pick');
    const input = document.getElementById('prop-stream-id');
    const hint  = document.getElementById('prop-stream-hint');
    if (!pick || !input) return;
    const streams = availableStreams();
    pick.innerHTML = '';
    const none = document.createElement('option');
    none.value = '';
    none.textContent = '— choisir —';
    pick.appendChild(none);
    streams.forEach(s => {
        const opt = document.createElement('option');
        opt.value = s.sid;
        opt.textContent = s.label;   // textContent: names come from presence payloads
        pick.appendChild(opt);
    });
    pick.value = streams.some(s => s.sid === input.value) ? input.value : '';
    if (hint) {
        hint.textContent = streams.length > 1
            ? 'Joueurs vus au moins une fois dans cette campagne.'
            : OWNER_TYPE === 'gm'
                ? 'Aucun joueur détecté — ouvre le panneau MJ avec les joueurs connectés, puis rouvre cet éditeur.'
                : 'Aucune autre caméra détectée — ouvre ton panneau pendant une séance, puis rouvre cet éditeur.';
    }
}

// Bind change and input events on all properties panel fields.
function bindPropsPanel() {
    function applyNum(fieldId, apply) {
        document.getElementById(fieldId).addEventListener('change', () => {
            const widget = widgets.find(w => w.id === selectedId);
            if (!widget) return;
            pushUndo();
            apply(widget, parseFloat(document.getElementById(fieldId).value) || 0);
            renderCanvas(); scheduleAutoSave();
        });
    }
    applyNum('prop-x',         (w, v) => { w.x = Math.max(0, Math.min(95, v)); });
    applyNum('prop-y',         (w, v) => { w.y = Math.max(0, Math.min(95, v)); });
    applyNum('prop-w',         (w, v) => { w.w = Math.max(5, v); lockEventRatio(w, 'w'); });
    applyNum('prop-h',         (w, v) => { w.h = Math.max(5, v); lockEventRatio(w, 'h'); });
    applyNum('prop-opacity',   (w, v) => { w.config.opacity  = Math.max(0, Math.min(1, v)); });
    applyNum('prop-font-size', (w, v) => { w.config.fontSize = Math.max(8, v); });
    applyNum('prop-maxitems',  (w, v) => { w.config.maxItems = Math.max(1, v); });

    // A typed text or stream id is one undo step per visit to the field.
    ['prop-content', 'prop-stream-id'].forEach(id => document.getElementById(id).addEventListener('focus', () => pushUndo()));
    document.getElementById('prop-content').addEventListener('input', () => {
        const widget = widgets.find(w => w.id === selectedId);
        if (!widget) return;
        widget.config.content = document.getElementById('prop-content').value;
        scheduleAutoSave();
        if (ablyChannel) ablyChannel.publish('content-update', { overlayId: OVERLAY_ID, widgetId: widget.id, content: widget.config.content });
    });

    document.getElementById('prop-stream-id').addEventListener('input', () => {
        const widget = widgets.find(w => w.id === selectedId);
        if (!widget) return;
        widget.config.streamId = document.getElementById('prop-stream-id').value.trim();
        const pick = document.getElementById('prop-stream-pick');
        if (pick) pick.value = [...pick.options].some(o => o.value === widget.config.streamId) ? widget.config.streamId : '';
        scheduleAutoSave();
    });

    document.getElementById('prop-stream-pick').addEventListener('change', () => {
        const widget = widgets.find(w => w.id === selectedId);
        if (!widget) return;
        const sid = document.getElementById('prop-stream-pick').value;
        if (!sid) return;   // '— choisir —' keeps whatever was typed manually
        pushUndo();
        widget.config.streamId = sid;
        document.getElementById('prop-stream-id').value = sid;
        scheduleAutoSave();
    });

    document.getElementById('prop-hidename').addEventListener('change', () => {
        const widget = widgets.find(w => w.id === selectedId);
        if (!widget) return;
        pushUndo();
        widget.config.hideName = document.getElementById('prop-hidename').checked;
        renderCanvas(); scheduleAutoSave();
    });

    document.getElementById('prop-charid-pick').addEventListener('change', () => {
        const widget = widgets.find(w => w.id === selectedId);
        if (!widget) return;
        pushUndo();
        widget.config.charId = document.getElementById('prop-charid-pick').value;
        scheduleAutoSave();
    });

    document.getElementById('btn-delete-widget').addEventListener('click', () => {
        if (!selectedId) return;
        pushUndo();
        widgets = widgets.filter(w => w.id !== selectedId);
        selectedId = null; renderCanvas(); syncPropsPanel(); scheduleAutoSave();
    });

    // Image: uploaded to the owner's own storage path (the insert policy accepts
    // <campaignId>/… for a GM, art/<charId>-… for a player), fresh name each time.
    document.getElementById('prop-image-file').addEventListener('change', async e => {
        const file = e.target.files[0];
        e.target.value = '';
        const widget = widgets.find(w => w.id === selectedId);
        if (!file || !widget || widget.type !== 'image') return;
        if (!/^image\//.test(file.type)) { alert('Choisissez une image.'); return; }
        const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
        const path = IMAGE_DIR + IMAGE_PREFIX + `${crypto.randomUUID()}.${ext}`;
        const hint = document.getElementById('prop-image-hint');
        hint.textContent = 'Envoi…';
        const url = await sbUploadPublic('campaign-files', path, file);
        if (!url) { hint.textContent = "Échec de l'envoi (20 Mo max, jpg/png/webp)."; return; }
        hint.textContent = '';
        pushUndo();
        widget.config.src = url;
        renderCanvas(); scheduleAutoSave();
    });
}

document.addEventListener('keydown', e => {
    if (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
    if (e.key !== 'Delete' && e.key !== 'Backspace') return;
    if (!selectedId) return;
    pushUndo();
    widgets = widgets.filter(w => w.id !== selectedId);
    selectedId = null; renderCanvas(); syncPropsPanel(); scheduleAutoSave();
});

// ── IMAGES ────────────────────────────────────
// The « Image / fond » pictures are this owner's own files, all named …overlay-…
// (IMAGE_DIR + IMAGE_PREFIX). Once the layout is saved, a picture no scene uses any more
// (replaced, its widget or its scene deleted) is removed from storage — unless this
// visit's undo history can still bring it back. The bucket is listed (an uploader sees
// its own files), so what an earlier visit left behind goes too.
// shortcut: the layout open in a second editor tab is not looked at; its undo history
// can point at a picture removed here.
const IMAGE_DIR    = OWNER_TYPE === 'gm' ? `${OWNER_ID}/` : 'art/';
const IMAGE_PREFIX = OWNER_TYPE === 'gm' ? 'overlay-' : `${OWNER_ID}-overlay-`;
let _imagesSwept = null;   // the pictures in use at the last sweep
async function sweepOverlayImages() {
    if (!OWNER_ID || !layoutLoaded || !sbSignedIn()) return;
    currentScene().widgets = widgets;
    const base = `${SUPABASE_URL}/storage/v1/object/public/campaign-files/`;
    const text = JSON.stringify(scenes) + undoStack.join('');
    const used = new Set();
    for (const m of text.matchAll(/https:\/\/[^"\\\s]+/g)) if (m[0].startsWith(base)) used.add(m[0].slice(base.length));
    const key = [...used].sort().join('|');
    if (key === _imagesSwept) return;
    try {
        await _sbFreshSession();
        const res = await fetch(`${SUPABASE_URL}/storage/v1/object/list/campaign-files`, {
            method: 'POST', headers: { ...sbAuthHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ prefix: IMAGE_DIR, search: IMAGE_PREFIX, limit: 1000 }),
        });
        if (!res.ok) return;
        const gone = (await res.json())
            .map(o => IMAGE_DIR + o.name)
            .filter(p => p.startsWith(IMAGE_DIR + IMAGE_PREFIX) && !used.has(p));
        if (gone.length) {
            const del = await fetch(`${SUPABASE_URL}/storage/v1/object/campaign-files`, {
                method: 'DELETE', headers: { ...sbAuthHeaders(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ prefixes: gone }),
            });
            if (!del.ok) return;
        }
        _imagesSwept = key;
    } catch (e) { console.warn('[EDITOR] image sweep failed:', e); }
}

// Debounce auto-save: saves 1.5s after the last widget change.
function scheduleAutoSave() {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(saveConfig, 1500);
}

// Save the widget layout to Supabase and broadcast a layout-update via Ably.
async function saveConfig() {
    clearTimeout(autoSaveTimer);
    currentScene().widgets = widgets;
    const config = {
        widgets: scenes[0].widgets,
        scenes: scenes.slice(1).map(({ id, name, widgets }) => ({ id, name, widgets })),
    };
    const saved = await sbUpsert('overlay_configs', { id: OVERLAY_ID, owner_type: OWNER_TYPE, owner_id: OWNER_ID, config, updated_at: new Date().toISOString() }, 'id');
    if (saved) sweepOverlayImages();
    if (ablyChannel) ablyChannel.publish('layout-update', { overlayId: OVERLAY_ID, config });
    const btn = document.getElementById('btn-save');
    const orig = btn.textContent;
    btn.textContent = '✓ Sauvegardé';
    setTimeout(() => { btn.textContent = orig; }, 1200);
}

// ── PREVIEW ───────────────────────────────────
// Live "what the overlay shows" panel. Rather than re-implementing overlay
// rendering here, embed the real aria-overlay.html for this owner/campaign —
// it already listens to the same layout-update channel this editor publishes
// on, plus every game channel, so it stays live with zero extra sync code.
function buildPreviewUrl() {
    const p = new URLSearchParams({ s: SAVE_KEY, mode: OWNER_TYPE, overlay: OVERLAY_ID });
    if (CAMPAIGN) p.set('campaign', CAMPAIGN);
    if (sceneId) p.set('scene', sceneId);
    return '../views/aria-overlay.html?' + p.toString();
}

const TEST_EVENTS = [
    { label: 'Succès',          fn: () => testRoll(45, 60, true)  },
    { label: 'Échec',           fn: () => testRoll(75, 60, false) },
    { label: 'Critique succès', fn: () => testRoll(5, 60, true)   },
    { label: 'Critique échec',  fn: () => testRoll(97, 60, false) },
    { label: 'Dé simple',       fn: () => testRoll(4, null, null, 'd6') },
    { label: 'Carte tirée',     fn: () => testDeliver('showDrawnCard', { cardId: 'A-spades' }) },
    { label: 'Dégâts',          fn: () => testDamage(6) },
    { label: 'Soin',            fn: () => testHeal(6) },
    { label: 'Écran MORT',      fn: () => testDamage(999) },
    { label: 'Secousse',        fn: () => testDeliver('shakeScreen') },
    { label: 'Vignette',        fn: () => testDeliver('flashVignette') },
    { label: 'Sang',            fn: () => testDeliver('spawnBlood', 45) },
];

function initPreview() {
    document.getElementById('preview-frame').src = buildPreviewUrl();
    const wrap = document.getElementById('preview-tests');
    wrap.innerHTML = '';
    TEST_EVENTS.forEach(t => {
        const btn = document.createElement('button');
        btn.className = 'test-btn';
        btn.type = 'button';
        btn.textContent = t.label;
        btn.addEventListener('click', t.fn);
        wrap.appendChild(btn);
    });
}

function testPlayer() {
    const players = availablePlayers();
    return players[0] || { charId: 'test-char', label: 'Joueur test' };
}

// Test events are for THIS editor's preview only — they used to be published on the
// campaign's real Ably channels, so every player's overlay flashed them and a test
// "Dégâts" actually hit the targeted player. The preview iframe is same-origin and
// aria-overlay.js declares its VFX entry points as top-level functions, so calling
// them directly delivers the effect to nobody else.
function testDeliver(fn, data) {
    const win = document.getElementById('preview-frame').contentWindow;
    try { win?.[fn]?.(data); } catch (_) {}
}

function testRoll(roll, threshold, success, skillName) {
    const p = testPlayer();
    testDeliver('showRoll', {
        skillName: skillName || 'Compétence test', threshold, roll, success,
        char: p.label, bonusMalus: 0, playerId: 'preview',
    });
}

function testDamage(damage) {
    const p = testPlayer();
    const maxHP = 20;
    const hpBefore = Math.min(maxHP, damage + 8);
    const hpAfter = Math.max(0, hpBefore - damage);
    testDeliver('showDamage', { targetId: p.charId, damage, hpBefore, hpAfter, maxHP, charName: p.label, source: 'gm' });
}

function testHeal(amount) {
    const p = testPlayer();
    const maxHP = 20;
    const hpBefore = Math.max(0, maxHP - amount - 4);
    const hpAfter = Math.min(maxHP, hpBefore + amount);
    testDeliver('showHeal', { targetId: p.charId, amount, hpBefore, hpAfter, maxHP, charName: p.label, source: 'gm' });
}

document.addEventListener('DOMContentLoaded', init);
