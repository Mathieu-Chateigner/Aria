// ═══════════════════════════════════════════
//  PANEL WIRING
// ═══════════════════════════════════════════
// Everything the two panels share lives in aria-shared.js, loaded before this file.
// The differences between them are these hooks, not forked copies of the functions.
ARIA.configure({
    role:         'player',
    tag:          'PLAYER',
    splitKey:     'aria-split-layout',
    defaultPane:  'tab-skills',
    joinCode:     () => character?.campaignKey || '',
    overlayId:    () => currentCharId ? 'player_' + currentCharId : '',
    syncAll:      () => _syncAllPlayerData(),
    clearLocal:   () => _clearLocalPlayerData(),
    afterRestore: () => restoreLastCharacter(),
    onMusicPhase: (phase, track) => { if (phase === 'start') _updatePlayerMusicBar(track); },
    drawers:      () => !UI_OLD,
    stagePane:    () => playStagePane(),
    sidePane:     () => playStagePane() === 'tab-map' && _tabShown('tab-cameras') ? 'tab-cameras' : null,
    // Vue de jeu shortcuts: Esc puts the ruler down first; M measures, F follows the GM.
    escape:       () => { if (!mapRuler) return false; mapRuler = false; renderMapTab(); return true; },
    keys:         () => mapState?.imageUrl ? { m: toggleMapRuler, f: followGM } : null,
});

// ═══════════════════════════════════════════
//  VUE DE JEU — frame (specs/2026-11-25-vue-de-jeu-design.md, step 1)
// ═══════════════════════════════════════════
// The new layout is the old page's nodes moved into new regions at load, before
// initApp: the tab bar becomes the section rail, the HP bar / karma / modifier
// cluster go to the bottom bar, the table thread to the right column. Every id and
// handler stays the one the rest of this file already uses, which is what lets
// `?ui=old` keep the previous screen for one release with no second copy of the
// page. Nothing is moved after initApp — a moved iframe reloads.

// Rail order and labels. Compétences opens from the bottom bar ("Toutes les
// compétences"); the stage and side panes are hidden from the rail by CSS.
const PLAY_RAIL = [
    ['tab-char', 'Fiche'], ['tab-stats', 'Stats'], ['tab-inventory', 'Sac'],
    ['tab-alchemy', 'Alchimie'], ['tab-cards', 'Cartes'], ['tab-notes', 'Notes'],
    ['tab-files', 'Docs'], ['tab-free', 'Jet libre'], ['tab-chat', 'Messages'],
    ['tab-map', 'Carte'], ['tab-cameras', 'Caméras'], ['tab-skills', null],
];

// The roll row over the centre (step 7): every roll and draw of the table; a card that
// leaves it becomes a line of the table thread. null under ?ui=old (float card + toast).
let rollRow = null;

function mountPlayUI() {
    if (UI_OLD) return;
    mountPlayRail(PLAY_RAIL);
    rollRow = makeRollRow({ onLeave: it => chat.note('global', it.char, rollThreadText(it)) });
    document.querySelector('.main').append(rollRow.root);
    mountFil();
    mountPlayNarrow('Ouvrir ma fiche', () => character?.campaignKey
        ? 'aria-fiche.html?camp=' + encodeURIComponent(character.campaignKey) : 'aria-hub.html');
    playMove('#hp-number-wrap', 'pb-hp');
    playMove('.hp-bar-wrap', 'pb-hp');
    playMove('.tb-karma', 'pb-karma');
    playMove('.tb-mod', 'pb-mod');
    playMove('.sidebar-chat', 'play-side');
    // The cameras are always on screen here (centre, or the right column under a
    // map), so the three presence densities have nothing left to do: no Bandeau
    // rail (it would double every viewer), no Tablée stage, no Réduit dots. Not
    // persisted — ?ui=old gets the saved mode back.
    presenceMode = 'play';
}

// Drawer open while the map holds the centre: the camera column folds into round
// portraits (CSS only — the iframes never move) and the table thread hides behind a
// « Fil » button, which floats it over the column. Closing the drawer gives the column
// back (applyDrawerLayout drops .fil-open). The dot counts the messages that arrived
// while the thread was out of sight; roll lines (.note) don't count.
function mountFil() {
    const main = document.querySelector('.main'), content = document.querySelector('.content');
    const log = document.getElementById('chat-global-log');
    const fil = el('button', { className: 'play-fil', title: 'Afficher le fil de la table',
        onclick: () => { main.classList.toggle('fil-open'); sync(); } },
        el('span', { textContent: 'Fil' }), el('span', { className: 'play-fil-dot' }));
    main.append(fil);
    let seen = 0;
    function sync() {
        const n = log ? log.querySelectorAll('.chat-msg:not(.note)').length : 0;
        const away = content.classList.contains('drawer-open') && content.classList.contains('has-side')
                  && !main.classList.contains('fil-open');
        if (!away || n < seen) seen = n;
        fil.classList.toggle('unread', n > seen);
        fil.classList.toggle('on', main.classList.contains('fil-open'));
    }
    if (log) new MutationObserver(sync).observe(log, { childList: true });
    new MutationObserver(sync).observe(content, { attributes: true, attributeFilter: ['class'] });
    sync();
}

// What fills the centre: the shared map, else the cameras, else the placeholder.
function playStagePane() {
    if (_tabShown('tab-map')) return 'tab-map';
    if (_tabShown('tab-cameras')) return 'tab-cameras';
    return null;
}

// The skills the combat reactions roll under (see *Combat reactions* in CLAUDE.md).
function reactionSkills() {
    const all = [...(character.skills || []), ...(character.specials || [])];
    const modern = character.ariaType === 'contemporary';
    return {
        parry: all.find(sk => modern ? /tabasser/i.test(sk.name) : /combat.rapproch/i.test(sk.name)),
        dodge: all.find(sk => modern ? /réflexes/i.test(sk.name) : /esquiv/i.test(sk.name)),
    };
}

// ★ in the Compétences list. Stored on the skill object itself, which is part of the
// characters JSON column — so pins follow the character to every device, like `bonus`.
function toggleSkillPin(sk) {
    if (sk.pinned) delete sk.pinned; else sk.pinned = true;
    commitCharacter();
}

// Bottom bar: identity, armour, pinned skills. Called from renderCombatSidebar(),
// so the pinned thresholds follow the modifier like every other live preview.
function renderPlayBar() {
    if (UI_OLD || !character) return;
    const name = character.name || '—';
    document.getElementById('pb-name').textContent = name;
    document.getElementById('pb-portrait').textContent =
        name.split(/\s+/).filter(Boolean).map(w => w[0]).join('').slice(0, 2).toUpperCase();
    const prot = character.protection || {};
    document.getElementById('pb-armor').textContent = prot.valeur ? `armure ${prot.valeur}` : '';

    const skillPin = (sk, label) => el('button', {
        className: 'pb-pin', title: label,
        onclick: () => sk.name === 'Soigner'
            ? openSoignerTargetPicker(sk.pct + (+sk.bonus || 0))
            : doRoll(label, sk.pct + (+sk.bonus || 0)),
    },
        el('span', { className: 'pb-pin-label', textContent: label }),
        el('span', { className: 'pb-pin-val', textContent: rollThreshold(sk.pct, { bonus: +sk.bonus || 0 }) }));
    const pinned = [...(character.skills || []), ...(character.specials || [])].filter(sk => sk.pinned);
    let pins;
    if (pinned.length) pins = pinned.map(sk => skillPin(sk, sk.name));
    else {
        // Nothing pinned yet: offer the combat reactions, as the old sidebar did.
        const { parry, dodge } = reactionSkills();
        pins = [parry && skillPin(parry, 'Parade'), dodge && skillPin(dodge, dodge.name)];
    }
    const weapons = (character.weapons || []).filter(w => w.nom.trim() && w.favourite && w.degats && w.degats.trim());
    pins.push(...weapons.map(w => el('button', {
        className: 'pb-pin pb-pin-weapon', title: `${w.nom} — dégâts`,
        onclick: () => rollWeaponDamage(w.nom, w.degats),
    },
        el('span', { className: 'pb-pin-label', textContent: w.nom }),
        el('span', { className: 'pb-pin-val', textContent: w.degats }))));
    fill(document.getElementById('pb-pins'), ...pins);
}

// ═══════════════════════════════════════════
//  STATE
// ═══════════════════════════════════════════
// Character will be loaded after selection
let character = null;
let currentCharId = null;

// Per-tab unique ID — persists across refreshes (sessionStorage) but differs between tabs
let playerId = sessionStorage.getItem('aria-player-id');
if (!playerId) { playerId = uid(); sessionStorage.setItem('aria-player-id', playerId); }

let bonusMalus = 0;
// Temporary bonus/malus that auto-expires after a set number of rolls (#11).
// bmNextValue is the modifier; bmNextCount is how many upcoming threshold rolls it
// still applies to. liveBM() = persistent + active temporary (used for live previews);
// _appliedBM is the total BM stamped onto the most recent doRoll, for the roll payload.
let bmNextValue = 0;
let bmNextCount = 0;
// Hidden-roll mode (#15): while armed, rolls publish to a GM-only channel so other
// players and the overlay never receive them. The roller still sees their own card.
let hiddenRollMode = false;
let _appliedBM = 0;
let rollFilter = new Set();
let rollDateFilter = '';   // 'YYYY-MM-DD' local date; empty = no date filter
let multiplier = 1;
let isRolling = false;
let ablyRolls = null, ablyCards = null, ablyDamage = null, ablyMusic = null, ablyRollsHidden = null;
let ablyPresence = null;     // the aria-presence channel — its presence set IS the roster
let ablyMap = null;
let mapState = null;         // last public map state received (or the cached one)
let mapSelectedPoiId = null;
let mapPendingPoiId = null;   // request sent, waiting for the token to move
let mapFollow = true;         // « Suivre le MJ »: on whenever a new map is shown, off at a hand on the map
let mapGMView = null;         // last view the GM sent ({ mapId, x, y, k }), applied while following
let mapRuler = false;         // the measuring tool (M); a right-click drag measures anyway
// Rulers and pings at the table, shared with the GM panel (makeMapFx in aria-shared.js).
const mapFx = makeMapFx({
    stage: () => document.getElementById('map-stage'),
    conn: () => ablyInstance?.connection?.id,
    nameOf: id => String(id).startsWith('gm-') ? 'MJ' : String(mapState?.players?.[id] || ''),
    selfCls: 'pj',
    selfName: () => character?.name || '',
    onFocus: p => mapViewFocus(document.getElementById('map-stage'), p),
});
let mapTokenMove = null;      // { tokenId, x, y, denied } — own token move sent on a validated map
let mapDeniedPoiId  = null;   // last refusal — holds until the player asks again, with no
                               // timeout: only requestMove() clears it, so a player who never
                               // re-asks keeps seeing this same refusal for the rest of the
                               // session, however old. Deliberate: the GM publishes a `state`
                               // on every unrelated map edit, and an unseen refusal must not
                               // be wiped by one before the player has read it.
let mapNotes = {};   // { poiId: text } — private, never leaves character_state

// ── PRESENCE ──────────────────────────────────────────────────────────────────
// Who is here is not something this app computes. Every participant enters the
// presence set of the campaign's `aria-presence` channel with their character
// payload as member data; Ably maintains the membership server-side and pushes
// enter/update/leave to everyone. `presence.get()` is the roster.
//
// Two properties of that set do the work three hand-rolled session registries,
// two grace periods and a heartbeat used to do:
//
//  · One character open in several tabs is several members sharing a clientId
//    (= charId) and differing by connectionId. There is nothing to reconcile, and
//    closing one tab cannot drop the character — the other member is still there.
//  · A refresh opens a NEW connection that enters before the old one is reaped
//    (Ably waits 15s after an abrupt disconnect), so the set is never empty across
//    a reload. Nothing has to be announced on unload, so nothing has to be undone
//    afterwards: no teardown message, no grace period to ignore it, and no
//    auto-re-entry to make that grace period reachable.
//
// Members are merged by clientId below — several tabs, plus the ghost of a tab
// that refreshed, are one participant; the newest `ts` wins.
let peerCameras = new Map(); // charId → { name, streamId }
let gmStreamId = '';
let tableStashes = [];  // the campaign's shared Coffres, as the GM last published them
let gmOnline = false;   // a request sent with no GM in the set waits for an answer nobody got
let vdoRoom = '';
let vdoRoomPassword = '';
let campVdo = { room: '', password: '' };   // the campaign's setting — see loadCampaignVdo()
// Presence density (design frame 25): 'reduit' (dots) | 'bandeau' (rail) | 'tablee' (stage)
let presenceMode = localStorage.getItem('aria-presence-mode') || 'bandeau';
let spotlightCharId = null;   // GM spotlight — that player's face goes big for everyone
let localStageSid = '';       // locally chosen big tile in Tablée (clicking a face)
// Player-side camera. The GM decides the room; this decides whether we publish into
// it at all. Everything mechanical — the single-pusher Web Lock, the push/view URLs,
// the kill switch and its cross-tab sync — lives in makeCamera(); only the post-change
// rendering is ours.
const cam = makeCamera({
    tag: '[VDO]',
    sidPrefix: 'aria_',
    lockPrefix: 'aria-push-',
    frameId: 'vdo-push-frame',
    ownerId:  () => currentCharId,
    offKey:   () => charKey('camera'),
    room:     () => vdoRoom,
    password: () => vdoRoomPassword,
    onChange: () => { cam.syncPushFrame(); updateCamerasTabVisibility(); renderPresenceUI(); },
    announce: () => sendPresence(),
});
let ablyInstance = null;
let currentHP = null;
const knownPlayers = {}; // { charId: { name } } — other players, from the presence set
let soignerTarget = null; // null = self, { charId, name } a player, or { other: true, name }
let soignerPct = 0;

// Card state — initialized after character selection

// tab access granted by GM — stored per character in localStorage
let playerTabs = { cards: false, alchemy: false };

// files granted by GM — stored per character in localStorage
let playerFiles = [];

// pending craft recipe index — set before a roll, cleared by handleResult
let pendingCraft = null;


// Read a per-character JSON key, tolerating absent or corrupt values.
function _charJSON(which, charId, fallback = null) {
    const raw = localStorage.getItem(charKey(which, charId));
    if (!raw) return fallback;
    try { return JSON.parse(raw); } catch (_) { return fallback; }
}

// HP / cards / tabs live in three separate localStorage keys but one DB row. This
// is the only place that mapping is written; syncCharacterState and the full sync
// used to carry a copy each, one of them with the reads inlined as IIFEs.
function _charStateRow(charId) {
    const hp = localStorage.getItem(charKey('hp', charId));
    return {
        character_id: charId,
        hp:    hp !== null ? parseInt(hp) : null,
        cards: _charJSON('cards', charId),
        tabs:  _charJSON('tabs', charId),
        map_notes: _charJSON('mapNotes', charId, {}),
        updated_at: _nowISO(),
    };
}

// Full sync of all characters, states, notes and files to Supabase.
async function _syncAllPlayerData() {
    if (!_supabaseReady()) return;
    const chars = getCharacters();
    await sbPutAll(ENT.character, chars, saveKey);
    await Promise.all(chars.map(c => sbUpsert('character_state', _charStateRow(c.id))));
    for (const c of chars) {
        const notes = _charJSON('notes', c.id, []);
        await sbPutAll(ENT.characterNote, Array.isArray(notes) ? notes : [], c.id, true);
        const files = _charJSON('files', c.id, []);
        await Promise.all((Array.isArray(files) ? files : []).map(f => sbPutFile(f, c.id)));
    }
}

let _charTimer = null;
// Debounced character-rows sync: waits 800ms after the last call, then writes the
// characters list in one request. State, notes and files have their own syncers
// (debouncedSyncState, syncCharacterNote, syncCharacterFile); re-writing them on
// every sheet edit was the full sync's job only (load, migration).
function debouncedSync() {
    clearTimeout(_charTimer);
    _charTimer = setTimeout(() => { if (_supabaseReady()) sbPutAll(ENT.character, getCharacters(), saveKey); }, 800);
}

let _stateTimer = null;
// Debounced sync of the current character's HP, cards, and tabs state.
function debouncedSyncState() {
    clearTimeout(_stateTimer);
    _stateTimer = setTimeout(() => syncCharacterState(currentCharId), 800);
}

let _noteTimer = null;
// Debounced sync of a single note to Supabase.
function debouncedSyncNote(note, position = 0) {
    clearTimeout(_noteTimer);
    _noteTimer = setTimeout(() => syncCharacterNote(note, position), 800);
}

// Sync HP, cards, and tabs for a character to the character_state table.
async function syncCharacterState(charId) {
    if (!_supabaseReady() || !charId) return;
    await sbUpsert('character_state', _charStateRow(charId));
}

// Upsert a single note to the character_notes table. The notes engine owns the list
// and passes the note's position in it.
async function syncCharacterNote(note, position = 0) {
    if (!_supabaseReady() || !currentCharId || !note?.id) return;
    await sbPut(ENT.characterNote, note, currentCharId, { position: Math.max(0, position) });
}

// Delete a note from the character_notes table by ID.
async function deleteCharacterNote(id) {
    if (!_supabaseReady()) return;
    await sbDelete(ENT.characterNote.table, 'id=eq.' + encodeURIComponent(id));
}

// Upsert a GM-granted file record for a character to Supabase.
async function syncCharacterFile(file, charId) {
    if (!_supabaseReady() || !charId || !file?.id) return;
    await sbPutFile(file, charId);
}

// Delete a granted file record from Supabase by file ID.
async function deleteCharacterFile(fileId, charId) {
    if (!_supabaseReady() || !charId) return;
    await sbDelete(ENT.characterFile.table, 'character_id=eq.' + encodeURIComponent(charId) + '&id=eq.' + encodeURIComponent(fileId));
}

// Every per-character localStorage key, named once. charKey(which, id) is the only
// way to build one, and _CHAR_KEY_PREFIXES — the list every deletion path walks —
// is derived from the same table, so a new key cannot be added to one and forgotten
// in the other. That is exactly what happened to 'aria-camera-off-': the prefix list
// and deleteCharacter each spelled the keys out by hand, neither knew about it, and
// a deleted character leaked its camera kill switch forever.
const CHAR_KEYS = {
    hp:     'aria-current-hp-',
    cards:  'aria-cards-',
    notes:  'aria-notes-',
    files:  'aria-player-files-',
    rolls:  'aria-player-rolls-',
    tabs:   'aria-player-tabs-',
    camera: 'aria-camera-off-',
    map:    'aria-map-',
    mapNotes: 'aria-map-notes-',
    streams: 'aria-known-streams-',   // read by the overlay editor's camera picker
    players: 'aria-known-players-',   // read by the overlay editor's "Joueur lié" picker
    stashes: 'aria-stashes-',         // last Coffres state from the GM, read-only without one
};
const _CHAR_KEY_PREFIXES = Object.values(CHAR_KEYS);

// Storage key for one character's slice of `which`; defaults to the open character.
function charKey(which, id = currentCharId) { return CHAR_KEYS[which] + id; }

// Remove every scoped key belonging to one character.
function _dropCharacterKeys(id) {
    _CHAR_KEY_PREFIXES.forEach(p => localStorage.removeItem(p + id));
}

// Remove all locally stored characters and their scoped keys (used when switching
// to a different save key, so the old key's data never merges into the new one).
function _clearLocalPlayerData() {
    getCharacters().forEach(c => _dropCharacterKeys(c.id));
    localStorage.removeItem('aria-characters');
}

// Group child rows by their parent id and write one localStorage key per parent.
// Every character in `ids` gets its key rewritten, including those with no rows:
// the DB is authoritative after a successful load, so an empty result means
// "deleted on another device". Writing only the parents that had rows left those
// deletions local-only, and the next _syncAllPlayerData() upserted them back
// (the same resurrection bug the GM side already guards against).
function _storeByParent(which, entity, rows, parentCol, ids) {
    const byParent = Object.fromEntries(ids.map(id => [id, []]));
    rows.forEach(row => (byParent[row[parentCol]] ||= []).push(fromRow(entity, row)));
    Object.entries(byParent).forEach(([pid, arr]) =>
        localStorage.setItem(charKey(which, pid), JSON.stringify(arr)));
}

// Load all player data (characters, states, notes, files) from Supabase into localStorage.
// Returns true when the load completed (even if the key has no data yet), false on error —
// callers must not push local data back up after a failed load.
async function loadFromSupabase() {
    if (!_supabaseReady()) return false;
    try {
        await runMigration(saveKey, 'player');
        // Strict reads: a failed request must not pass for "no rows", because no rows
        // is acted on — the DB is authoritative after a successful load.
        const chars = await sbSelectStrict(ENT.character.table, 'save_key=eq.' + encodeURIComponent(saveKey));
        if (!chars.length) {
            // Every character was deleted on another device (or this browser holds
            // another account's). Returning early here used to leave them in place,
            // and the full sync that follows a successful load pushed them back up.
            const local = getCharacters();
            if (local.length) {
                // One slot of safety: if the DB was empty because syncing had been
                // failing, this is the only copy left.
                localStorage.setItem('aria-characters-lost', JSON.stringify({ at: _nowISO(), chars: local }));
                _clearLocalPlayerData();
            }
            return true;
        }

        const dbChars = chars.map(row => fromRow(ENT.character, row));
        // Clean up scoped keys of characters deleted on another device (the list
        // below is overwritten, which would otherwise orphan their HP/cards/notes).
        const dbIds = new Set(dbChars.map(c => c.id));
        getCharacters().forEach(c => {
            if (!dbIds.has(c.id)) _dropCharacterKeys(c.id);
        });
        localStorage.setItem('aria-characters', JSON.stringify(dbChars));

        const ids = chars.map(c => c.id).join(',');
        const [states, notes, files] = await Promise.all([
            sbSelectStrict('character_state', 'character_id=in.(' + ids + ')'),
            sbSelectStrict(ENT.characterNote.table, 'character_id=in.(' + ids + ')&order=position.asc'),
            sbSelectStrict(ENT.characterFile.table, 'character_id=in.(' + ids + ')'),
        ]);

        states.forEach(s => {
            if (s.hp !== null && s.hp !== undefined) localStorage.setItem(charKey('hp', s.character_id), s.hp);
            if (s.cards) localStorage.setItem(charKey('cards', s.character_id), JSON.stringify(s.cards));
            if (s.tabs)  localStorage.setItem(charKey('tabs',  s.character_id), JSON.stringify(s.tabs));
            if (s.map_notes) localStorage.setItem(charKey('mapNotes', s.character_id), JSON.stringify(s.map_notes));
        });

        _storeByParent('notes', ENT.characterNote, notes, 'character_id', [...dbIds]);
        _storeByParent('files', ENT.characterFile, files, 'character_id', [...dbIds]);

        return true;
    } catch(e) { console.warn('[ARIA] Supabase load failed:', e); return false; }
}


// ═══════════════════════════════════════════
//  CHARACTER MANAGEMENT
// ═══════════════════════════════════════════
// Shorthands for the three keys the panel reaches for most often.
function hpKey()    { return charKey('hp'); }
function cardKey()  { return charKey('cards'); }
function notesKey() { return charKey('notes'); }

// Read the characters array from localStorage.
function getCharacters() { return JSON.parse(localStorage.getItem('aria-characters') || '[]'); }
// Write the characters array to localStorage and schedule a Supabase sync.
function saveCharacters(chars) { localStorage.setItem('aria-characters', JSON.stringify(chars)); debouncedSync(); }
// Persist the current character object back into the characters array in localStorage.
function saveCurrentCharacter() {
    if (!currentCharId) return;
    const chars = getCharacters();
    const idx = chars.findIndex(c => c.id === currentCharId);
    const entry = { ...character, id: currentCharId };
    if (idx >= 0) chars[idx] = entry;
    else chars.push(entry);
    saveCharacters(chars);
    // The GM's card, the overlay's widgets and the peers' labels all read this from
    // our presence data. The 5s heartbeat used to carry sheet edits to them within a
    // tick; publishing on save is what replaces it (debounced, since an edit touches
    // several fields — and the callers here are already behind a 700ms autosave).
    schedulePresence();
}

// Migrate a single legacy aria-character entry to the multi-character array format.
function migrateIfNeeded() {
    if (localStorage.getItem('aria-characters')) return;
    const oldChar = JSON.parse(localStorage.getItem('aria-character') || 'null');
    if (!oldChar) return;
    const id = uid();
    saveCharacters([{ ...oldChar, id }]);
    const oldHp = localStorage.getItem('aria-current-hp');
    if (oldHp !== null) localStorage.setItem(charKey('hp', id), oldHp);
    const oldCards = localStorage.getItem('aria-cards');
    if (oldCards !== null) localStorage.setItem(charKey('cards', id), oldCards);
}

// Load a character by ID into module state, initializing all derived fields.
function loadCharacterState(id) {
    const chars = getCharacters();
    const data = chars.find(c => c.id === id);
    if (!data) { console.warn('[PLAYER] loadCharacterState: character not found', id); return false; }
    currentCharId = id;
    character = { ...data };
    delete character.id;
    if (!character.physical) character.physical = { age:'', taille:'', poids:'', yeux:'', cheveux:'', signes:'', histoire:'' };
    if (character.physical.histoire === undefined) character.physical.histoire = '';
    if (!character.inventory) character.inventory = [];
    if (!character.weapons) character.weapons = [{ nom:'', degats:'', favourite: false }];
    else character.weapons.forEach(w => { if (w.favourite === undefined) w.favourite = false; });
    if (!character.protection) character.protection = { nom:'', valeur:0 };
    if (!character.potions) character.potions = [];
    if (!character.potionRecipes) character.potionRecipes = [];
    if (character.vials === undefined || character.vials === null) character.vials = 0;
    if (!character.ariaType) character.ariaType = 'ancient';
    if (!character.money) {
        character.money = character.ariaType === 'contemporary'
            ? { francs: 0 }
            : { couronne: 0, orbe: 0, sceptre: 0, sou: 0 };
    }
    if (!character.specials) character.specials = [];
    // Skills are template-owned, and the template can gain entries after a character was
    // created — createCharacter() deep-copies it once and nothing has back-filled it since.
    // Merge by name so a later template addition reaches existing characters: pct/bonus the
    // player set are never touched. Without this the combat sidebar's Parade/Esquive lookup
    // (find() over /combat.rapproch/, /esquiv/, /tabasser/, /réflexes/) silently returns
    // undefined and the button just isn't rendered — no error, no empty state.
    {
        const tpl  = character.ariaType === 'contemporary' ? DEFAULT_CHAR_CONTEMPORARY : DEFAULT_CHAR_ANCIENT;
        const have = new Set((character.skills || []).map(s => s.name));
        character.skills = [...(character.skills || []),
                            ...tpl.skills.filter(s => !have.has(s.name)).map(s => ({ ...s }))];
    }
    if (character.karma === undefined) character.karma = 0;
    deck.load(JSON.parse(localStorage.getItem(cardKey()) || 'null'));
    playerRollHistory = JSON.parse(localStorage.getItem(charKey('rolls', id)) || '[]');
    mapState = _charJSON('map', id, null);
    mapNotes = _charJSON('mapNotes', id, {}) || {};
    console.log('[PLAYER] loadCharacterState:', data.name, '| class:', data.class, '| charId:', id, '| campaignKey:', data.campaignKey || 'none', '| ariaType:', data.ariaType || 'ancient', '| skills:', (data.skills || []).length, '| potionRecipes:', (data.potionRecipes || []).length);
    return true;
}

// Render the character selection grid from localStorage.
function renderSelectionScreen() {
    const chars = getCharacters();
    const grid = document.getElementById('char-grid');
    grid.innerHTML = '';
    if (chars.length === 0) {
        grid.innerHTML = '<div class="sel-empty">Aucun personnage. Créez-en un pour commencer.</div>';
        return;
    }
    chars.forEach(c => {
        const contemporary = (c.ariaType || 'ancient') === 'contemporary';
        grid.append(el('div', { className: 'sel-card', onclick: () => selectCharacter(c.id) },
            el('button', { className: 'sel-card-delete', title: 'Supprimer', textContent: '×',
                onclick: e => { e.stopPropagation(); deleteCharacter(c.id); } }),
            el('div', { className: 'sel-card-head' },
                el('span', { className: 'sel-card-diamond' }),
                el('span', { className: 'sel-card-type' + (contemporary ? ' contemporary' : ''),
                    textContent: contemporary ? 'Contemporain' : 'Médiéval' })),
            el('div', null,
                el('div', { className: 'sel-card-name', textContent: c.name || '—' }),
                el('div', { className: 'sel-card-class', textContent: c.class || '' })),
            el('div', { className: 'sel-card-campaign' + (c.campaignKey ? '' : ' no-campaign'),
                textContent: c.campaignKey ? `Code · ${c.campaignKey}` : 'Sans campagne' }),
            el('div', { className: 'sel-card-cta', textContent: 'Incarner →' })));
    });
}

// Switch the UI to the character selection screen.
function showSelectionScreen() {
    document.getElementById('selection-screen').style.display = 'flex';
    document.getElementById('app-wrapper').style.display = 'none';
    document.getElementById('new-char-form').style.display = 'none';
    renderSelectionScreen();
    updateSaveKeyStatus();
    gateBackdrop(true);
}

// Switch the UI to the main app view.
function showApp() {
    document.getElementById('selection-screen').style.display = 'none';
    document.getElementById('app-wrapper').style.display = 'flex';
    gateBackdrop(false);
}

// Remembered across reloads so a refresh comes straight back into the character.
// A convenience (see LAST_CAMPAIGN_KEY in aria-gm.js). Cleared by an explicit
// "changer de personnage", which is a deliberate exit.
const LAST_CHAR_KEY = 'aria-last-character';

// Re-enter the character this browser was last playing, if it still exists.
function restoreLastCharacter() {
    const id = localStorage.getItem(LAST_CHAR_KEY);
    if (!id) return false;
    const chars = JSON.parse(localStorage.getItem('aria-characters') || '[]');
    if (!chars.some(c => c.id === id)) { localStorage.removeItem(LAST_CHAR_KEY); return false; }
    console.log('[PLAYER] restoring last character:', id);
    selectCharacter(id);
    return true;
}

// Select a character, load its state, start the app, and lazily load roll history.
async function selectCharacter(id) {
    if (!loadCharacterState(id)) return;
    localStorage.setItem(LAST_CHAR_KEY, id);
    showApp();
    initApp();
    if (!localStorage.getItem(charKey('rolls', id))) {
        const rows = await loadCharacterRolls(id);
        if (rows.length) {
            playerRollHistory = rows.map(r => ({ ...fromRow(ENT.characterRoll, r), char: character.name, playerId }));
            if (playerRollHistory.length > PLAYER_ROLL_HISTORY_MAX) playerRollHistory.length = PLAYER_ROLL_HISTORY_MAX;
            localStorage.setItem(charKey('rolls', id), JSON.stringify(playerRollHistory));
            renderRollHistory();
        }
    }
}

// Delete a character from localStorage and Supabase, then re-render the selection screen.
function deleteCharacter(id) {
    if (!confirm('Supprimer ce personnage ? Cette action est irréversible.')) return;
    if (localStorage.getItem(LAST_CHAR_KEY) === id) localStorage.removeItem(LAST_CHAR_KEY);
    // The child tables come from ENT, so adding a character-scoped entity cannot
    // leave rows behind here. This used to be five hand-written sbDelete calls.
    sbDeleteCascade(ENT.character, 'character_id', id);
    const chars = getCharacters().filter(c => c.id !== id);
    saveCharacters(chars);
    _dropCharacterKeys(id);
    renderSelectionScreen();
}

// Show the new-character creation form.
function createCharacter() {
    document.getElementById('new-char-form').style.display = 'flex';
    document.getElementById('new-char-name').value = '';
    document.getElementById('new-char-class').value = '';
    document.getElementById('new-char-campaign').value = '';
    const defaultRadio = document.querySelector('input[name="new-char-type"][value="ancient"]');
    if (defaultRadio) defaultRadio.checked = true;
    document.getElementById('new-char-name').focus();
}

// Create a new character from form inputs and immediately select it.
function confirmCreateCharacter() {
    const name = document.getElementById('new-char-name').value.trim() || 'Nouveau personnage';
    const cls  = document.getElementById('new-char-class').value.trim();
    const campaignKey = document.getElementById('new-char-campaign').value.trim();
    const ariaType = document.querySelector('input[name="new-char-type"]:checked')?.value || 'ancient';
    const template = ariaType === 'contemporary' ? DEFAULT_CHAR_CONTEMPORARY : DEFAULT_CHAR_ANCIENT;
    const id = uid();
    const chars = getCharacters();
    chars.push({ ...JSON.parse(JSON.stringify(template)), name, class: cls, campaignKey, id });
    saveCharacters(chars);
    document.getElementById('new-char-form').style.display = 'none';
    selectCharacter(id);
}

// Hide the new-character form without creating.
function cancelCreateCharacter() {
    document.getElementById('new-char-form').style.display = 'none';
}

// Tear down the current session (Ably, music, VDO) and return to selection screen.
function switchCharacter() {
    if (currentCharId) saveCurrentCharacter();
    currentHP = null; bonusMalus = 0; bmNextValue = 0; bmNextCount = 0; _appliedBM = 0; hiddenRollMode = false; rollFilter.clear();
    pendingCraft = null; soignerTarget = null;
    Object.keys(knownPlayers).forEach(k => delete knownPlayers[k]);
    resetSplitState();
    if (_musicFadeRaf) { cancelAnimationFrame(_musicFadeRaf); _musicFadeRaf = null; }
    _stopSlot('A'); _stopSlot('B'); musicIsPlaying = false;
    const musicBar = document.getElementById('music-bar');
    if (musicBar) musicBar.style.visibility = 'hidden';
    // Closing the connection leaves the presence set — Ably tells everyone, so there
    // is no departure message to publish and nothing to await before closing.
    if (ablyInstance) { try { ablyInstance.close(); } catch(_){} ablyInstance = null; }
    ablyRolls = null; ablyRollsHidden = null; ablyCards = null; ablyDamage = null; ablyMusic = null;
    ablyPresence = null; presenceEntered = false;
    ablyMap = null; mapState = null; mapSelectedPoiId = null; mapPendingPoiId = null; mapDeniedPoiId = null; mapNotes = {}; mapTokenMove = null;
    cam.releaseLock();   // before resetCameraState: it blanks the push iframe
    resetCameraState();
    chat.reset();
    localStorage.removeItem(LAST_CHAR_KEY);   // deliberate exit — don't auto-re-enter
    showSelectionScreen();
}

// Forget everything about the current camera session: room, peers, GM stream,
// spotlight — then blank the push iframe (releasing the webcam) and re-render so the
// rail and Caméras viewer iframes are dropped. Clearing the state alone is not
// enough: their containers only go display:none, which hides the iframes while their
// WebRTC connections stay up.
//
// Shared by switchCharacter() and by saveConfig() when the join code changes, since
// both leave the current campaign. Callers are responsible for closing the OLD Ably
// connection (which leaves its presence set) — this function does not touch Ably.
function resetCameraState() {
    vdoRoom = '';
    vdoRoomPassword = '';
    campVdo = { room: '', password: '' };
    cam.blankPushFrame();     // camera released
    peerCameras.clear();
    gmStreamId = '';
    spotlightCharId = null;
    localStageSid = '';
    renderPresenceUI();
}

// ═══════════════════════════════════════════
//  INIT
// ═══════════════════════════════════════════
window.addEventListener('DOMContentLoaded', async () => {
    mountPlayUI();
    migrateIfNeeded();
    await tryRestoreSupabase();
});

// No `beforeunload` teardown, deliberately. Announcing a departure on unload cannot
// distinguish "closing the tab" from "refreshing", which is what forced a grace
// period to ignore the announcement and then auto-re-entry to make that grace period
// reachable — three mechanisms whose combined effect on a refresh was to do nothing.
// Ably reaps the dropped connection 15s later; a refresh has already re-entered under
// a new connectionId by then, so the presence set is never empty and nobody reacts.
// The Web Lock is released by the browser on unload, crash included.

// Initialize the full player app after a character is selected.
function initApp() {
    console.log('[PLAYER] initApp: char:', character.name, '| charId:', currentCharId);
    currentHP = null;
    cam.loadOff();
    playerTabs = JSON.parse(localStorage.getItem(charKey('tabs')) || '{"cards":false,"alchemy":false}');
    playerFiles = JSON.parse(localStorage.getItem(charKey('files')) || '[]');
    try { tableStashes = JSON.parse(localStorage.getItem(charKey('stashes')) || '[]'); } catch { tableStashes = []; }
    loadTableStashes();
    initCurrentHP();
    renderAll();
    deck.mount();
    loadConfigInputs();
    initAbly();
    applyTabVisibility();
    document.getElementById('tab-char').addEventListener('input', scheduleAutoSave);
    document.getElementById('tab-inventory').addEventListener('input', scheduleAutoSave);
    document.getElementById('tab-alchemy').addEventListener('input', scheduleAutoSave);
    notes.load();
    // No presence heartbeat: `presence.enter` in initAbly announces us once and
    // `presence.update` publishes on change. Nothing polls, and nothing expires.
    cam.acquireLock();
    document.title = character.name ? `ARIA – ${character.name}` : 'ARIA – Joueur';
    updateOverlayEditorBtn();
    const volSlider = document.getElementById('music-bar-volume');
    if (volSlider) volSlider.value = String(musicMasterVolume);
    cam.syncPushFrame();
    // No startSelfView() here: requesting the webcam at boot lit the camera LED even
    // when no VDO room existed and the Caméras tab was never opened. renderCamerasTab()
    // asks for it only when the tab is actually shown.
}

// Configure the overlay editor button href for this character.
function updateOverlayEditorBtn() {
    const btn = document.getElementById('btn-open-overlay-editor');
    if (!btn || !currentCharId) return;
    btn.style.display = '';
    btn.onclick = () => window.open('../views/aria-overlay-editor.html?type=player&id=' + currentCharId, '_blank');
}


// Apply the shared layout pass, then the player-specific pane work.
function renderTabLayout() {
    applyTabLayout();
    // Fill the cameras grid as soon as its pane opens (renders in place).
    if (openPanes.includes('tab-cameras')) renderCamerasTab();
    if (openPanes.includes('tab-chat')) chat.render();   // clears its unread mark
    renderPresenceUI(); // the rail hides while the Cameras pane is open
    document.getElementById('pb-all')?.classList.toggle('active', drawerPane === 'tab-skills');
    finishTabLayout();
}


// ═══════════════════════════════════════════
//  NOTES
// ═══════════════════════════════════════════
// The engine is makeNotes() in aria-shared.js; this is just the character-scoped
// wiring. The HTML calls notes.add() / notes.save() / notes.rename() directly.
const notes = makeNotes({
    key: notesKey,
    ids: { list: 'notes-list', name: 'notes-name-input', area: 'notes-area', share: 'notes-share' },
    sync:     (note, pos) => syncCharacterNote(note, pos),
    syncSoon: (note, pos) => debouncedSyncNote(note, pos),
    remove:   id => deleteCharacterNote(id),
});

// ═══════════════════════════════════════════
//  CHAT
// ═══════════════════════════════════════════
// The engine is makeChat() in aria-shared.js. Contacts come from the presence set,
// so the private threads follow the roster; the GM is always offered, since it is
// the one participant a player always has something to say to.
const chat = makeChat({
    selfId:   () => currentCharId,
    selfName: () => character?.name || 'Joueur',
    contacts: () => [
        { id: 'gm', name: 'MJ', online: gmOnline },
        ...Object.entries(knownPlayers).map(([id, p]) => ({ id, name: p.name, online: true })),
    ],
});

// Show/hide conditional tabs based on GM-granted access and character type.
function applyTabVisibility() {
    const btnCards = document.getElementById('tab-btn-cards');
    const btnAlchemy = document.getElementById('tab-btn-alchemy');
    const btnFiles = document.getElementById('tab-btn-files');
    if (!btnCards || !btnAlchemy) return;
    console.log('[PLAYER] applyTabVisibility: cards=', playerTabs.cards, '| alchemy=', playerTabs.alchemy, '| files=', playerFiles.length);
    btnCards.style.display = playerTabs.cards ? '' : 'none';
    btnAlchemy.style.display = playerTabs.alchemy ? '' : 'none';
    if (btnFiles) btnFiles.style.display = playerFiles.length > 0 ? '' : 'none';
    const btnMap = document.getElementById('tab-btn-map');
    if (btnMap) btnMap.style.display = (mapState && mapState.imageUrl) ? '' : 'none';
    // If the only pane on screen was just hidden, fall back to Compétences. In a split,
    // renderTabLayout below drops it and keeps it in the saved layout for its return
    // (switchTab would have replaced the focused pane, which may be another one).
    const shownAlone = id => document.getElementById(id)?.classList.contains('active') && (drawerMode() || openPanes.length === 1);
    if ((!playerTabs.cards && shownAlone('tab-cards'))
        || (!playerTabs.alchemy && shownAlone('tab-alchemy'))
        || (!playerFiles.length && shownAlone('tab-files'))
        || (!(mapState && mapState.imageUrl) && shownAlone('tab-map'))) {
        switchTab('tab-skills', document.querySelector('.tab-btn'));
    }
    renderInventoryEditor();
    updateCamerasTabVisibility();
    const btnStats = document.getElementById('tab-btn-stats');
    if (btnStats) {
        const isContemporary = character.ariaType === 'contemporary';
        btnStats.style.display = isContemporary ? 'none' : '';
    }
    renderMapTab();
    renderTabLayout(); // re-assert layout / prune panes whose tab was just hidden
}

// Show/hide the Cameras tab. Everything it can display needs a room: a viewer URL
// without &room cannot decrypt a stream pushed into one, so with no room every tile
// would be a black rectangle. gmStreamId and peer streamIds only ever arrive
// alongside a room, so requiring it here is making the implicit precondition
// explicit — and it drops the tab the moment the session ends instead of waiting out
// the 30s peerCameras prune, which is what left black tiles on screen.
function camerasAvailable() { return !!vdoRoom; }
function updateCamerasTabVisibility() {
    const hasAny = camerasAvailable();
    const btn = document.getElementById('tab-btn-cameras');
    if (!btn) return;
    camLog('[VDO] Caméras tab', hasAny ? 'SHOWN' : 'HIDDEN (no vdoRoom)', '| pane open:', openPanes.includes('tab-cameras'));
    btn.style.display = hasAny ? '' : 'none';
    if (hasAny && splitHeld('tab-cameras')) renderTabLayout();   // back to its place in the saved split
    if (!hasAny && openPanes.includes('tab-cameras')) {
        if (openPanes.length === 1) switchTab('tab-skills');
        else renderTabLayout(); // prunes the now-hidden cameras pane
    }
    if (document.getElementById('tab-cameras')?.classList.contains('active')) {
        renderCamerasTab();
    }
    renderPresenceUI();
}

// There is no native getUserMedia self-view. It used to exist as a fallback for
// "no VDO room", but the Caméras tab only appears once a room is known
// (camerasAvailable), so the fallback could never bootstrap — dead code that implied the app
// grabbed the webcam in cases where it never did. The self tile is a muted viewer
// of our own pushed stream; the push iframe owns the camera.

// ═══════════════════════════════════════════
//  PRESENCE LAYER (design frame 25) — three densities, no separate window.
//  Réduit: initials dots in the command bar. Bandeau: face rail docked right.
//  Tablée: the Caméras tab becomes a stage (big face + column of others).
// ═══════════════════════════════════════════
function setPresenceMode(m) {
    presenceMode = m;
    localStorage.setItem('aria-presence-mode', m);
    if (m === 'tablee') {
        const btn = document.getElementById('tab-btn-cameras');
        if (btn && btn.style.display !== 'none' && !openPanes.includes('tab-cameras')) {
            // switchTab is inert while a split is open — dock a cameras pane instead
            if (openPanes.length > 1) dockTab('tab-cameras', openPanes.length);
            else switchTab('tab-cameras', btn);
        }
    }
    renderPresenceUI();
    if (document.getElementById('tab-cameras')?.classList.contains('active')) renderCamerasTab();
}

// The stream ID currently spotlighted by the GM ('' if none / unknown).
function spotlightSid() {
    if (!spotlightCharId) return '';
    // cam.live() covers both halves a tile needs: something is being published, and
    // a room is set — a viewer URL without &room cannot decrypt a stream pushed into
    // a password-protected one, so a tile without it is a guaranteed black rectangle.
    if (spotlightCharId === currentCharId) return cam.advertisedId();
    return peerCameras.get(spotlightCharId)?.streamId || '';
}

// Below 900px the rail folds away — but that is a CSS rule
// (#presence-rail { display:none !important }), and renderPresenceUI() decided
// `show` from JS state alone, so its inline style.display lost to the !important
// while renderPresenceRail() went on opening a viewer iframe per peer into a rail
// nobody could see: invisible WebRTC connections and bandwidth, on top of the
// Caméras grid if that pane was open. matchMedia rather than a resize listener so
// it fires exactly on the breakpoint the stylesheet uses, and only on crossings.
const railNarrowMQ = window.matchMedia('(max-width: 900px)');
railNarrowMQ.addEventListener('change', () => renderPresenceUI());

// Sync the density pills, command-bar dots, and rail with the current mode.
function renderPresenceUI() {
    const hasAny = camerasAvailable();
    const ctl = document.getElementById('presence-ctl');
    if (ctl) ctl.style.display = hasAny ? '' : 'none';
    ['reduit', 'bandeau', 'tablee'].forEach(m =>
        document.getElementById('pres-pill-' + m)?.classList.toggle('active', presenceMode === m));
    // Camera kill switch — only meaningful while a room is active
    cam.renderToggle('pres-cam-toggle');
    // Réduit — initials dots in the command bar ("présence sans pixels")
    const dots = document.getElementById('tb-presence-dots');
    if (dots) {
        if (hasAny && presenceMode === 'reduit') {
            // Built with createElement/textContent: peer names come from presence
            // payloads (anyone with the Ably key can publish them).
            const people = [];
            if (gmStreamId) people.push({ name: 'MJ', spotlit: false });
            peerCameras.forEach((p, charId) => {
                if (charId !== currentCharId && p.streamId) people.push({ name: p.name || '?', spotlit: charId === spotlightCharId });
            });
            dots.innerHTML = '';
            people.forEach(pp => {
                const dot = document.createElement('span');
                // Réduit used to ignore the spotlight entirely — the GM highlighted a
                // player and this density showed nothing.
                dot.className = 'pres-dot' + (pp.spotlit ? ' spotlit' : '');
                dot.title = pp.spotlit ? pp.name + ' — spotlight MJ' : pp.name;
                dot.textContent = pp.name.slice(0, 2).toUpperCase();
                dots.appendChild(dot);
            });
            dots.style.display = people.length ? '' : 'none';
        } else {
            dots.style.display = 'none';
        }
    }
    // Bandeau — face rail docked to the right edge. Suppressed while the Caméras
    // pane is open: the rail and the grid would each open a viewer iframe on the
    // same streams, doubling the WebRTC connections (and the bandwidth) per peer.
    const rail = document.getElementById('presence-rail');
    const camsOpen = openPanes.includes('tab-cameras');
    const camGrid = document.getElementById('cameras-grid');
    if (rail) {
        const show = hasAny && presenceMode === 'bandeau' && !camsOpen && !railNarrowMQ.matches;
        rail.style.display = show ? '' : 'none';
        if (show) {
            renderPresenceRail();
            // One viewer per peer: the rail takes over from the hidden grid. Keeping
            // both meant every peer pushed two copies of its camera to this tab, and
            // at a full table that doubled everyone's upload. The grid is rebuilt by
            // renderCamerasTab() when its pane opens again (a few seconds of black).
            if (camGrid?.childElementCount) camGrid.innerHTML = '';
        }
        // Viewer iframes only — safe to drop. clearKeyed, not innerHTML, so the
        // reconciler forgets the tiles too rather than holding detached nodes.
        else clearKeyed(document.getElementById('presence-rail-grid'));
    }
    // Outside Bandeau the grid is deliberately NOT emptied when its pane closes.
    // .tab-content{display:none} hides the iframes while leaving their WebRTC
    // connections up, so leaving the tab and coming back costs nothing - it used to
    // clear here, and every trip to Inventaire meant watching the whole table
    // reconnect from black on the way back. In Bandeau the rail replaces it (above).
    //
    // It is still cleared the moment the room goes (session over): those iframes are
    // then pointed at streams nobody publishes and would sit loaded for good - the
    // case renderCamerasTab() cannot handle, since it is unreachable once the pane is
    // closed.
    //
    // shortcut: Bandeau trades the free tab trip for one viewer per peer. Moving the
    // iframes between rail and grid with Element.moveBefore() (keeps them loaded)
    // would give both, if the reconnect on reopening Caméras ever bothers anyone.
    if (camGrid && !hasAny && camGrid.childElementCount) camGrid.innerHTML = '';
    // Tablée — the cameras grid renders as a stage
    camGrid?.classList.toggle('stage-mode', presenceMode === 'tablee');
    if (presenceMode === 'tablee') applyStageMain();
}

// In-place render of the Bandeau rail tiles (self · GM · peers). Viewer iframes
// are keyed by stream ID and only re-src'd when their URL changes.
function renderPresenceRail() {
    const grid = document.getElementById('presence-rail-grid');
    if (!grid) return;
    const expected = new Map(); // sid → label
    // Every tile needs the room in its URL — see camerasAvailable(). The self tile
    // already required it; the GM and peer tiles did not, so a stale streamId
    // outlived the room and rendered as a black rectangle.
    if (cam.live()) expected.set(cam.streamId(), (character.name || 'Vous'));
    if (vdoRoom && gmStreamId) expected.set(gmStreamId, 'MJ');
    if (vdoRoom) peerCameras.forEach((p, charId) => { if (p.streamId && charId !== currentCharId) expected.set(p.streamId, p.name || charId); });
    const spot = spotlightSid();
    // Keyed by stream ID: the tile (and the WebRTC connection inside it) survives
    // every re-render in which its stream is still expected. The iframe is only
    // re-src'd when the URL actually changes — re-assigning the same src reloads the
    // frame and drops the connection.
    reconcile(grid, expected, () => {
        const tile = el('div', { className: 'pr-tile' },
            el('iframe', { allow: 'autoplay' }),          // viewer-only permissions
            el('div', { className: 'pr-label' }));
        tile._frame = tile.firstChild;
        tile._label = tile.lastChild;
        return tile;
    }, (tile, label, sid) => {
        const isSelf = cam.live() && sid === cam.streamId();
        // Small rail tiles ask for a low bitrate — the rail is the default view, so
        // this sets most of every peer's upload. shortcut: 300 is an estimate.
        setFrameSrc(tile._frame, cam.viewSrc(sid, isSelf, 300));
        tile._label.textContent = label;
        tile.classList.toggle('spotlit', !!spot && sid === spot);
    });
    camLog('[VDO] renderPresenceRail |', [...expected].map(([sid, l]) => `${l}=${sid}`).join(', ') || '(no tiles)');
}

// The stream ID a rendered camera cell is showing, read back off its iframe URL.
// '' when the cell has no iframe (placeholder) or the URL is unparseable.
function cellSid(cell) {
    const ifr = cell?.querySelector('iframe');
    try { return ifr ? new URL(ifr.src).searchParams.get('view') || '' : ''; } catch { return ''; }
}

// Tablée stage: pick the big tile — GM spotlight wins, then the locally clicked
// face, then the GM stream, then the first tile.
function applyStageMain() {
    const grid = document.getElementById('cameras-grid');
    if (!grid) return;
    const cells = [...grid.querySelectorAll('.camera-cell')];
    if (!cells.length) return;
    // Forget a locally-promoted tile once its stream is gone, otherwise the stale
    // choice silently wins again if that peer reconnects later.
    if (localStageSid && !cells.some(c => cellSid(c) === localStageSid)) localStageSid = '';
    const want = spotlightSid() || localStageSid || gmStreamId || '';
    let main = want ? cells.find(c => cellSid(c) === want) : null;
    if (!main) main = cells[0];
    cells.forEach(c => c.classList.toggle('stage-main', c === main));
}

// -- Camera tile order --------------------------------------------------------
// Drag a tile by its name onto another. The order is CSS `order`, never a DOM move:
// re-appending an iframe reloads it and drops its WebRTC connection. Keyed by stream
// ID like camSizes, so it survives the cells being rebuilt; unknown tiles go last.
const CAM_ORDER_KEY = 'aria-camera-order';
let camOrder = [];
try { camOrder = JSON.parse(localStorage.getItem(CAM_ORDER_KEY)) || []; } catch {}
let camDragSid = null;

function applyCamOrder() {
    document.querySelectorAll('#cameras-grid .camera-cell').forEach(cell => {
        const i = camOrder.indexOf(cellSid(cell));
        cell.style.order = i < 0 ? 999 : i;
    });
}
function moveCam(fromSid, toSid) {
    const cells = [...document.querySelectorAll('#cameras-grid .camera-cell')]
        .sort((a, b) => (+a.style.order || 0) - (+b.style.order || 0));
    const sids = cells.map(cellSid).filter(Boolean);
    const from = sids.indexOf(fromSid), to = sids.indexOf(toSid);
    if (from < 0 || to < 0 || from === to) return;
    sids.splice(to, 0, sids.splice(from, 1)[0]);
    // Keep the rank of streams not on screen right now, after the visible ones.
    camOrder = sids.concat(camOrder.filter(s => !sids.includes(s)));
    localStorage.setItem(CAM_ORDER_KEY, JSON.stringify(camOrder));
    applyCamOrder();
}
window.addEventListener('DOMContentLoaded', () => {
    const grid = document.getElementById('cameras-grid');
    if (!grid) return;
    const done = () => {
        camDragSid = null;
        grid.classList.remove('cam-dragging');
        grid.querySelectorAll('.dragging, .drop-target').forEach(c => c.classList.remove('dragging', 'drop-target'));
    };
    grid.addEventListener('dragstart', e => {
        const cell = e.target.closest?.('.camera-cell');
        camDragSid = cellSid(cell);
        if (!camDragSid) { e.preventDefault(); return; }
        e.dataTransfer.effectAllowed = 'move';
        cell.classList.add('dragging');
        grid.classList.add('cam-dragging');
    });
    grid.addEventListener('dragover', e => {
        const cell = e.target.closest('.camera-cell');
        if (!camDragSid || !cell || cellSid(cell) === camDragSid) return;
        e.preventDefault();
        grid.querySelectorAll('.drop-target').forEach(c => c !== cell && c.classList.remove('drop-target'));
        cell.classList.add('drop-target');
    });
    grid.addEventListener('drop', e => {
        const cell = e.target.closest('.camera-cell');
        e.preventDefault();
        if (camDragSid && cell) moveCam(camDragSid, cellSid(cell));
        done();
    });
    grid.addEventListener('dragend', done);
});

// -- Camera tile size ---------------------------------------------------------
// Two knobs. The slider moves --cam-w on the grid — one width for every tile, the
// common zoom. The corner grip moves that one tile only, stored per stream ID in
// camSizes so the override survives a re-render (a cell is rebuilt whenever the
// roster changes). A tile with no override follows the slider; Réinit. drops both.
const CAM_SIZE_KEY = 'aria-camera-size', CAM_SIZES_KEY = 'aria-camera-sizes', CAM_SIZE_DEFAULT = 280;
const camClampW = px => Math.min(640, Math.max(160, Math.round(px)));
let camSize = camClampW(parseInt(localStorage.getItem(CAM_SIZE_KEY), 10) || CAM_SIZE_DEFAULT);
let camSizes = {};
try { camSizes = JSON.parse(localStorage.getItem(CAM_SIZES_KEY)) || {}; } catch {}

function applyCamSize(persist) {
    const grid = document.getElementById('cameras-grid');
    if (grid) {
        grid.style.setProperty('--cam-w', camSize + 'px');
        // Per-tile overrides, re-applied on every render: '' hands the cell back to
        // the slider rather than freezing it at whatever it happened to measure.
        grid.querySelectorAll('.camera-cell').forEach(cell => {
            const wrap = cell.querySelector('.camera-iframe-wrap');
            const w = camSizes[cellSid(cell)];
            if (wrap) wrap.style.width = w ? w + 'px' : '';
        });
    }
    const slider = document.getElementById('cam-size');
    if (slider && slider.value !== String(camSize)) slider.value = camSize;
    if (persist) {
        localStorage.setItem(CAM_SIZE_KEY, String(camSize));
        localStorage.setItem(CAM_SIZES_KEY, JSON.stringify(camSizes));
    }
}
function setCamSize(px, persist) {
    camSize = camClampW(px);
    applyCamSize(persist);
}
function resetCamSize() { camSizes = {}; setCamSize(CAM_SIZE_DEFAULT, true); }

// The corner grip — this tile only. Attached to every tile including our own, which
// had no way to be resized at all. A cell with no stream ID (placeholder) has nothing
// to key an override on, so its grip falls back to moving the common size.
function attachCamResize(wrap) {
    const handle = document.createElement('div');
    handle.className = 'camera-resize-handle';
    handle.addEventListener('mousedown', e => {
        const startX = e.clientX, startW = wrap.offsetWidth;
        const sid = cellSid(wrap.closest('.camera-cell'));
        // A shield over the page keeps the drag alive across the camera iframes,
        // which would otherwise swallow mousemove as soon as the pointer entered one.
        const shield = document.createElement('div');
        shield.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;z-index:9999;cursor:nwse-resize;';
        wrap.ownerDocument.body.appendChild(shield);   // a pop-out window's, if the pane is there
        const onMove = ev => {
            const w = camClampW(startW + ev.clientX - startX);
            if (sid) { camSizes[sid] = w; wrap.style.width = w + 'px'; }
            else setCamSize(w, false);
        };
        const onUp = () => {
            shield.remove();
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            applyCamSize(true);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
        e.preventDefault();
    });
    wrap.appendChild(handle);
}

// Render/update the cameras grid: self-view, GM iframe, and peer VDO.ninja iframes.
function renderCamerasTab() {
    const grid = document.getElementById('cameras-grid');
    if (!grid) { camLog('[VDO] renderCamerasTab: #cameras-grid not found'); return; }
    // Push failure used to be silent — the self tile just stayed black and the only
    // clue was a console line. getUserMedia needs a secure context, so the file://
    // case is detectable up front; a cut camera is stated too.
    const warn = document.getElementById('cameras-warning');
    if (warn) {
        let msg = '';
        // file:// is a *secure context* per spec (W3C lists it as potentially
        // trustworthy), so isSecureContext alone could never detect the case this
        // warning exists for — it was dead code, and a player opening the page from
        // disk got no explanation at all. Test the scheme; keep isSecureContext for
        // the plain-http case, which is a real one (python -m http.server).
        if (vdoRoom && (location.protocol === 'file:' || !window.isSecureContext)) {
            msg = '⚠ Caméra indisponible : la page doit être servie en HTTPS (page GitHub Pages) — depuis un fichier local le navigateur refuse l’accès webcam. Vous voyez les autres, ils ne vous voient pas.';
        } else if (vdoRoom && cam.off) {
            msg = '📹 Votre caméra est coupée — les autres ne vous voient pas. Bouton 🚫 dans la barre du haut pour rétablir.';
        } else if (vdoRoom && !cam.lockHeld) {
            // Informational, not a failure: the stream is live, this tab just isn't
            // the one publishing it. Stated because the webcam LED belongs to the
            // other tab and that is otherwise puzzling. There is no "taking over"
            // state to report any more — the lock passes the instant its holder dies.
            msg = 'ℹ Ce personnage est aussi ouvert dans un autre onglet, qui diffuse la caméra. Celui-ci se contente de la regarder — une seule webcam par personnage.';
        }
        warn.textContent = msg;
        warn.style.display = msg ? '' : 'none';
        if (msg) camLog('[VDO] cameras warning:', msg);
    }
    // Self tile: a muted viewer of our own pushed stream. The camera itself belongs to
    // #vdo-push-frame; there is no native <video> path. No room or camera cut ⇒ nothing
    // is being published by any tab of this character, so no self tile.
    let selfCell = grid.querySelector('.camera-cell[data-self]');
    if (cam.live()) {   // room included — see spotlightSid()
        const sid = cam.streamId();
        const viewSrc = cam.viewSrc(sid, true);
        if (!selfCell) {
            selfCell = document.createElement('div');
            selfCell.className = 'camera-cell';
            selfCell.dataset.self = '1';
            const wrap = document.createElement('div');
            wrap.className = 'camera-iframe-wrap';
            const iframe = document.createElement('iframe');
            iframe.allow = 'autoplay; fullscreen';
            iframe.style.cssText = 'width:100%;height:100%;border:none;display:block;';
            iframe.src = viewSrc;
            wrap.appendChild(iframe);
            attachCamResize(wrap);
            const labelEl = document.createElement('div');
            labelEl.className = 'camera-label';
            labelEl.textContent = character.name || 'Vous';
            labelEl.draggable = true;
            labelEl.title = 'Glisser pour réordonner les caméras';
            selfCell.appendChild(wrap);
            selfCell.appendChild(labelEl);
            grid.insertBefore(selfCell, grid.firstChild);
        } else {
            const existingIframe = selfCell.querySelector('iframe');
            if (!existingIframe) {
                const wrap = selfCell.querySelector('.camera-iframe-wrap');
                if (wrap) wrap.innerHTML = '';
                const targetWrap = wrap || (() => { const w = document.createElement('div'); w.className = 'camera-iframe-wrap'; selfCell.insertBefore(w, selfCell.firstChild); return w; })();
                const iframe = document.createElement('iframe');
                iframe.allow = 'autoplay; fullscreen';
                iframe.style.cssText = 'width:100%;height:100%;border:none;display:block;';
                iframe.src = viewSrc;
                targetWrap.appendChild(iframe);
            } else if (existingIframe.src !== viewSrc) {
                existingIframe.src = viewSrc;
            }
            const lbl = selfCell.querySelector('.camera-label');
            if (lbl) lbl.textContent = character.name || 'Vous';
        }
    } else if (selfCell) {
        selfCell.remove();
    }
    // Build expected map: streamId → display label. Gated on the room like the self
    // tile above — a viewer URL without &room can't decrypt a stream pushed into one,
    // so a streamId that outlived the room only ever renders black.
    const expected = new Map();
    if (vdoRoom && gmStreamId) expected.set(gmStreamId, 'MJ');
    if (vdoRoom) peerCameras.forEach((p, charId) => {
        if (p.streamId && charId !== currentCharId) expected.set(p.streamId, p.name);
    });
    // Remove cells whose stream ID is no longer needed (self-view cell is excluded)
    [...grid.querySelectorAll('.camera-cell:not([data-self])')].forEach(cell => {
        const iframe = cell.querySelector('.camera-iframe');
        try {
            const sid = iframe ? new URL(iframe.src).searchParams.get('view') || '' : '';
            if (!expected.has(sid)) cell.remove();
        } catch { cell.remove(); }
    });
    // Build set of currently rendered stream IDs
    const rendered = new Map();
    grid.querySelectorAll('.camera-cell:not([data-self])').forEach(cell => {
        const iframe = cell.querySelector('.camera-iframe');
        try {
            const sid = iframe ? new URL(iframe.src).searchParams.get('view') || '' : '';
            if (sid) rendered.set(sid, cell);
        } catch {}
    });
    // Update labels for existing cells; add cells for new stream IDs
    expected.forEach((label, sid) => {
        if (rendered.has(sid)) {
            const cell = rendered.get(sid);
            const labelEl = cell.querySelector('.camera-label');
            if (labelEl) labelEl.textContent = label;
            // Re-src the iframe if the expected URL changed (e.g. the room/password
            // arrived after the cell was first created with a room-less URL).
            const iframe = cell.querySelector('.camera-iframe');
            const expectedSrc = cam.viewSrc(sid, false);
            if (iframe && iframe.src !== expectedSrc) iframe.src = expectedSrc;
        } else {
            const iframeSrc = cam.viewSrc(sid, false);
            const cell = document.createElement('div');
            cell.className = 'camera-cell';
            const wrap = document.createElement('div');
            wrap.className = 'camera-iframe-wrap';
            const iframe = document.createElement('iframe');
            iframe.src = iframeSrc;
            // Viewer-only: no camera/mic/display-capture — only #vdo-push-frame needs those.
            iframe.allow = 'autoplay; fullscreen';
            iframe.allowFullscreen = true;
            iframe.className = 'camera-iframe';
            wrap.appendChild(iframe);
            attachCamResize(wrap);
            const labelEl = document.createElement('div');
            labelEl.className = 'camera-label';
            labelEl.textContent = label;
            labelEl.draggable = true;
            labelEl.title = 'Glisser pour réordonner les caméras';
            cell.appendChild(wrap);
            cell.appendChild(labelEl);
            grid.appendChild(cell);
        }
    });
    // GM spotlight in the grid. It already showed on the Réduit dots and the Bandeau
    // rail, and Tablée promotes it to the big tile — but the plain grid had no cue at
    // all, and renderPresenceUI() suppresses the rail while this pane is open, so a
    // player in Bandeau with Caméras docked saw the spotlight nowhere.
    const spot = spotlightSid();
    // HP under the round portraits of the vue de jeu (shown by CSS only there).
    // shortcut: our own HP refreshes with the next camera render, not on every hit.
    const hpOf = new Map();
    peerCameras.forEach(p => { if (p.streamId && Number.isFinite(+p.hp)) hpOf.set(p.streamId, `${+p.hp} / ${+p.maxHP || '?'} PV`); });
    let spotShown = false;
    grid.querySelectorAll('.camera-cell').forEach(cell => {
        const sid = cellSid(cell);
        const lit = !!spot && sid === spot;
        spotShown ||= lit;
        cell.classList.toggle('spotlit', lit);
        // The vue de jeu's camera column puts the MJ tile first and full width — or the
        // GM's Projecteur pick, while there is one (.has-spot).
        cell.toggleAttribute('data-gm', !!gmStreamId && sid === gmStreamId);
        const hp = cell.dataset.self ? `${currentHP} / ${getMaxHP()} PV` : hpOf.get(sid);
        let hpEl = cell.querySelector('.camera-hp');
        if (hp && !hpEl) cell.append(hpEl = el('div', { className: 'camera-hp' }));
        if (hpEl) { if (hp) hpEl.textContent = hp; else hpEl.remove(); }
    });
    grid.classList.toggle('has-spot', spotShown);
    if (presenceMode === 'tablee') applyStageMain();
    cam.renderDevicePick('cam-device-pick');
    applyCamSize(false);
    applyCamOrder();
    // What the grid decided to show, and why it might be empty. A tile only exists
    // for a stream someone advertises, and only while a room is known.
    camLog('[VDO] renderCamerasTab | self tile:', cam.live() ? cam.streamId() : 'none (' + (cam.off ? 'camera cut' : !vdoRoom ? 'no room' : 'not live') + ')',
        '| peer/MJ tiles:', [...expected].map(([sid, l]) => `${l}=${sid}`).join(', ') || '(none)',
        '| cells in DOM:', grid.querySelectorAll('.camera-cell').length);
}

// Tablée: clicking a face promotes it to the big stage tile (frame 25).
window.addEventListener('DOMContentLoaded', () => {
    document.getElementById('cameras-grid')?.addEventListener('click', e => {
        if (presenceMode !== 'tablee') return;
        const cell = e.target.closest('.camera-cell');
        if (!cell || cell.classList.contains('stage-main')) return;
        localStageSid = cellSid(cell);
        applyStageMain();
    });
});

// ═══════════════════════════════════════════
//  HP
// ═══════════════════════════════════════════
// Return the character's max HP from stats.PV, defaulting to 14 if unset.
function getMaxHP() { return character.stats.PV || 14; }
// Initialize currentHP from localStorage, defaulting to max HP if not stored.
function initCurrentHP() {
    if (currentHP === null) currentHP = parseInt(localStorage.getItem(hpKey()));
    if (currentHP === null || isNaN(currentHP)) currentHP = getMaxHP();
}
// Update the HP number, fraction label, bar fill, and color class.
function updateHPDisplay() {
    const max = getMaxHP(), cur = Math.max(0, Math.min(currentHP, max));
    const numEl = document.getElementById('hp-number');
    numEl.textContent = cur;
    document.getElementById('hp-fraction').textContent = `/ ${max} PV`;
    const pct = max > 0 ? cur / max : 0;
    numEl.className = 'hp-number' + (pct <= 0.25 ? ' critical' : pct <= 0.5 ? ' low' : '');
    const fill = document.getElementById('hp-bar-fill');
    fill.style.width = `${pct * 100}%`;
    fill.style.background = pct > 0.5 ? 'var(--success)' : pct > 0.25 ? '#e8a020' : 'var(--fail)';
}
// Animate the HP bar from its old value to the new value with a ghost trail.
function animateHPChange(hpBefore, hpAfter, maxHP) {
    const ghost = document.getElementById('hp-bar-ghost');
    const fill = document.getElementById('hp-bar-fill');
    const oldPct = maxHP > 0 ? hpBefore / maxHP : 0;
    ghost.style.transition = 'none';
    ghost.style.width = `${oldPct * 100}%`;
    fill.style.transition = 'none';
    fill.style.width = `${oldPct * 100}%`;
    void fill.offsetWidth;
    fill.style.transition = 'width 1.1s ease, background .3s';
    const newPct = maxHP > 0 ? hpAfter / maxHP : 0;
    fill.style.width = `${newPct * 100}%`;
    fill.style.background = newPct > 0.5 ? 'var(--success)' : newPct > 0.25 ? '#e8a020' : 'var(--fail)';
    setTimeout(() => { ghost.style.transition = 'width .4s ease'; ghost.style.width = `${newPct * 100}%`; }, 1200);
}

// ═══════════════════════════════════════════
//  DAMAGE ANIMATIONS (received from GM)
// ═══════════════════════════════════════════
// Apply incoming damage from the GM: update HP, animate bar, trigger VFX.
function handleGMDamage(data) {
    const { damage, hpBefore, hpAfter, maxHP } = data;
    console.log('[PLAYER] handleGMDamage: -', damage, 'PV |', hpBefore, '→', hpAfter, '/', maxHP, hpAfter <= 0 ? '| MORT' : '');
    animateHPChange(hpBefore, hpAfter, maxHP);
    currentHP = hpAfter;
    localStorage.setItem(hpKey(), currentHP); debouncedSyncState();
    updateHPDisplay();
    schedulePresence();   // was carried by the 5s heartbeat
    triggerDamageVFX(damage, false);
    showToast('gm-dmg-toast', `Dégâts reçus : -${damage} PV`);
    if (hpAfter <= 0) showMort();
}
// Apply incoming heal from the GM: update HP, animate bar, show heal number.
function handleGMHeal(data) {
    const { amount, hpBefore, hpAfter, maxHP } = data;
    console.log('[PLAYER] handleGMHeal: +', amount, 'PV |', hpBefore, '→', hpAfter, '/', maxHP);
    animateHPChange(hpBefore, hpAfter, maxHP);
    currentHP = hpAfter;
    localStorage.setItem(hpKey(), currentHP); debouncedSyncState();
    updateHPDisplay();
    schedulePresence();   // was carried by the 5s heartbeat
    showHealNumber(amount);
    showToast('gm-heal-toast', `♥ Soins reçus : +${amount} PV`);
}
// Trigger screen shake, red vignette flash, blood particles, and floating damage number.
function triggerDamageVFX(dmg, local) {
    // screen shake
    document.body.style.animation = 'none';
    void document.body.offsetWidth;
    const shake = document.createElement('style');
    shake.textContent = '@keyframes _shake{0%,100%{transform:translate(0,0)}20%{transform:translate(-5px,2px)}40%{transform:translate(5px,-2px)}60%{transform:translate(-4px,1px)}80%{transform:translate(4px,-1px)}}';
    document.head.appendChild(shake);
    document.body.style.animation = '_shake .4s ease';
    setTimeout(() => { document.body.style.animation = ''; shake.remove(); }, 400);
    // vignette
    const v = document.getElementById('dmg-vignette');
    v.classList.add('show');
    setTimeout(() => v.classList.remove('show'), 600);
    // blood particles
    spawnBloodParticles();
    // damage number
    spawnDmgNumber(`-${dmg}`, false);
}
// Show a floating green heal number on screen.
function showHealNumber(amt) { spawnDmgNumber(`+${amt}`, true); }
// Create and animate a floating damage or heal number element on screen.
function spawnDmgNumber(txt, isHeal) {
    const node = document.createElement('div');
    node.textContent = txt;
    node.style.cssText = `position:fixed;top:40%;left:50%;transform:translate(-50%,-50%);font-family:'Cormorant Garamond',serif;font-size:64px;font-weight:900;color:${isHeal ? '#4cff88' : '#ff4444'};text-shadow:0 0 20px ${isHeal ? 'rgba(76,255,136,.5)' : 'rgba(255,50,50,.6)'};pointer-events:none;z-index:900;transition:all .9s ease-out;`;
    document.body.appendChild(node);
    void node.offsetWidth;
    node.style.transform = 'translate(-50%,-120%)';
    node.style.opacity = '0';
    setTimeout(() => node.remove(), 1000);
}
// Spawn blood splatter particles on the player's damage canvas.
function spawnBloodParticles() {
    const canvas = document.getElementById('dmg-canvas');
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth; canvas.height = window.innerHeight;
    const particles = [];
    for (let i = 0; i < 40; i++) particles.push({
        x: Math.random() * canvas.width, y: Math.random() * canvas.height * .4,
        vx: (Math.random() - .5) * 4, vy: Math.random() * 5 + 2,
        r: Math.random() * 4 + 1, life: 1
    });
    function frame() {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        let alive = false;
        for (const p of particles) {
            p.x += p.vx; p.y += p.vy; p.vy += .18; p.life -= .025;
            if (p.life <= 0) continue;
            alive = true;
            ctx.globalAlpha = p.life;
            ctx.fillStyle = `hsl(${Math.floor(Math.random() * 15)},90%,30%)`;
            ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalAlpha = 1;
        if (alive) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
}
// Flash the MORT screen overlay for 4 seconds.
function showMort() {
    const m = document.getElementById('mort-screen');
    m.classList.add('show');
    setTimeout(() => m.classList.remove('show'), 4000);
}
let toastTimers = {};
// Show a toast notification by element ID for 3.5 seconds.
function showToast(id, msg) {
    clearTimeout(toastTimers[id]);
    const node = document.getElementById(id);
    node.textContent = msg;
    node.classList.add('show');
    toastTimers[id] = setTimeout(() => node.classList.remove('show'), 3500);
}

// ═══════════════════════════════════════════
//  BONUS / MALUS
// ═══════════════════════════════════════════
let otherRollToastTimer = null;
// Show a toast when another player makes a roll, displaying their name and result.
function showOtherRollToast(d) {
    const isDie = d.threshold === null;
    const type = isDie ? 'die' : rollType(d.roll, d.threshold);
    const vcls = { success: 's', fail: 'f', 'crit-success': 'cs', 'crit-fail': 'cf' };
    const vlbl = { success: 'SUCCÈS', fail: 'ÉCHEC', 'crit-success': 'SUCCÈS CRITIQUE', 'crit-fail': 'ÉCHEC CRITIQUE' };
    const toast = document.getElementById('other-roll-toast');
    document.getElementById('ort-char').textContent = d.char || '?';
    document.getElementById('ort-skill').textContent = d.skillName;
    document.getElementById('ort-roll').textContent = d.roll != null ? d.roll : '';
    const vEl = document.getElementById('ort-verdict');
    if (isDie || d.roll == null) { vEl.textContent = ''; vEl.className = 'ort-verdict'; }
    else { vEl.textContent = vlbl[type]; vEl.className = `ort-verdict ${vcls[type]}`; }
    toast.classList.add('show');
    clearTimeout(otherRollToastTimer);
    otherRollToastTimer = setTimeout(() => toast.classList.remove('show'), 4000);
}

// Add a value to the current bonus/malus and refresh the display.
function addBM(v) { bonusMalus += v; updateBMDisplay(); }
// Reset the bonus/malus to 0 and refresh the display.
function resetBM() { bonusMalus = 0; updateBMDisplay(); }
// Active temporary modifier value (0 once it has expired).
function bmNextActive() { return bmNextCount > 0 ? bmNextValue : 0; }
// Persistent + active temporary modifier — for live percentage previews.
function liveBM() { return bonusMalus + bmNextActive(); }

// THE definition of a roll threshold. doRoll() rolls against this number and every
// live preview displays it, so the two cannot disagree.
//
// This expression used to be hand-written at nine call sites, and they had already
// drifted: the potion card floored at 0 while doRoll floored at 1, so a recipe could
// advertise "Succès 0%" and then roll against 1. Skills folded in the per-skill
// bonus, the potion preview silently didn't. CLAUDE.md carried a paragraph telling
// the reader to remember `liveBM() + karma` at each site — that paragraph was the
// bug report for this function's absence.
//
//   base   — skill/stat/recipe percentage
//   bonus  — per-skill permanent modifier (character.skills[n].bonus)
//   skipBM — Jet libre: the typed threshold is used raw, no BM, temp or karma
function rollThreshold(base, { bonus = 0, skipBM = false } = {}) {
    return rollSeuil(skipBM ? base : base + bonus + liveBM() + (character?.karma ?? 0));
}
// Arm a temporary modifier for the next N threshold rolls from the bar inputs.
function setBMNext() {
    const v = parseInt(document.getElementById('bm-next-val').value);
    const n = parseInt(document.getElementById('bm-next-count').value);
    if (isNaN(v) || v === 0 || isNaN(n) || n <= 0) return;
    bmNextValue = v;
    bmNextCount = Math.min(99, n);
    document.getElementById('bm-next-val').value = '';
    document.getElementById('bm-next-count').value = '';
    updateBMDisplay();
}
// Cancel the armed temporary modifier.
function clearBMNext() { bmNextValue = 0; bmNextCount = 0; updateBMDisplay(); }
// Toggle hidden-roll mode (#15): rolls go only to the GM until toggled off again.
function toggleHiddenRoll() { hiddenRollMode = !hiddenRollMode; updateHiddenRollBtn(); }
// Reflect the hidden-roll armed state on its toggle button.
function updateHiddenRollBtn() {
    const btn = document.getElementById('hidden-roll-btn');
    if (!btn) return;
    btn.classList.toggle('active', hiddenRollMode);
    btn.textContent = hiddenRollMode ? 'Jet caché ON' : 'Jet caché';
}
// Render the karma value display with appropriate positive/negative styling.
function renderKarma() {
    const node = document.getElementById('karma-display');
    if (!node) return;
    const k = character.karma ?? 0;
    node.textContent = (k > 0 ? '+' : '') + k;
    node.className = 'karma-display' + (k > 0 ? ' positive' : k < 0 ? ' negative' : '');
}
// Apply a custom ± value from the BM input to the current bonus/malus.
function addCustomBM(sign) {
    const v = parseInt(document.getElementById('bm-custom-val').value);
    if (!isNaN(v)) { bonusMalus += sign * Math.abs(v); updateBMDisplay(); }
}
// Update the BM display label and in-place refresh all affected skill percentages.
function updateBMDisplay() {
    const node = document.getElementById('bm-display');
    node.textContent = (bonusMalus > 0 ? '+' : '') + bonusMalus;
    node.className = 'bm-display' + (bonusMalus > 0 ? ' positive' : bonusMalus < 0 ? ' negative' : '');
    // Render the armed temporary modifier pill (next N rolls).
    const ns = document.getElementById('bm-next-status');
    if (ns) {
        if (bmNextCount > 0) {
            fill(ns,
                el('span', { className: 'bm-next-mod', textContent: `${bmNextValue > 0 ? '+' : ''}${bmNextValue}` }),
                el('span', { className: 'bm-next-cnt', textContent: `${bmNextCount} jet${bmNextCount > 1 ? 's' : ''}` }),
                el('button', { className: 'bm-next-clear', title: 'Annuler', textContent: '✕', onclick: clearBMNext }));
            ns.className = 'bm-next-status ' + (bmNextValue > 0 ? 'positive' : 'negative');
            ns.style.visibility = 'visible';
        } else {
            ns.innerHTML = '';
            ns.className = 'bm-next-status';
            ns.style.visibility = 'hidden';
        }
    }
    // Update only the percentage text in existing skill elements — no DOM rebuild.
    // Lookup by stored index, not name — duplicate names would all match the first entry.
    document.getElementById('skill-list').querySelectorAll('.skill-item').forEach(div => {
        const skill = (character.skills || [])[+div.dataset.skillIdx];
        if (skill) {
            const v = rollThreshold(skill.pct, { bonus: +skill.bonus || 0 });
            div.querySelector('.skill-pct').textContent = v + '%';
            const fill = div.querySelector('.skill-bar-fill');
            if (fill) fill.style.width = v + '%';
        }
    });
    document.getElementById('special-list').querySelectorAll('.skill-item').forEach(div => {
        const sp = (character.specials || [])[+div.dataset.skillIdx];
        if (sp) div.querySelector('.skill-pct').textContent = rollThreshold(sp.pct, { bonus: +sp.bonus || 0 }) + '%';
    });
    // Recipe cards render one .potion-card-chance each, in recipe order (stock
    // cards have no chance span), so the NodeList maps 1:1 onto potionRecipes.
    document.querySelectorAll('#potion-list .potion-card-chance').forEach((node, i) => {
        const r = (character.potionRecipes || [])[i];
        if (r) node.textContent = `Succès ${rollThreshold(r.successChance || 0)}%`;
    });
    updateHiddenRollBtn();
    renderStats();          // stat cards call rollThreshold() at render time
    renderCombatSidebar();
}

// ═══════════════════════════════════════════
//  RENDER
// ═══════════════════════════════════════════
// Full re-render of all player panel sections.
// ── RENDER ────────────────────────────────────────────────────────────────────
// Two tiers, because they have different re-entrancy rules — this is the whole
// reason the old code hand-picked a different subset of renderers at each of the
// twenty-odd mutation sites.
//
// renderDerived() draws the read-only views of `character`. Nothing in them holds a
// caret, so it is always safe to run, however often.
//
// renderEditors() writes into form fields. Running it while the user is typing in
// one of those fields resets the caret, so it runs only when the change came from
// somewhere else: a button, a GM message, a character switch.
function renderDerived() {
    updateTopbarIdentity();
    document.title = character.name ? `ARIA – ${character.name}` : 'ARIA – Joueur';
    renderSkills();
    updateHPDisplay();
    renderPotions();
    renderPlayerFiles();
    renderKarma();
    updateBMDisplay();   // also renders the stat cards and the combat sidebar
}

// renderEditorForm() fans out to the weapons/inventory/skills/specials editors.
function renderEditors() {
    renderEditorForm();
}

function renderAll() {
    renderDerived();
    renderEditors();
}

// The single commit point after mutating `character`. Persist (which also
// republishes presence), then refresh the views — instead of every call site
// remembering which three of a dozen renderers its particular field feeds.
// Pass { editors: true } when the change did not come from typing inside an editor,
// i.e. when the form fields themselves need to be rewritten.
function commitCharacter({ editors = false } = {}) {
    saveCurrentCharacter();
    renderDerived();
    if (editors) renderEditors();
}

// ★/☆ toggle at the head of a skill row (vue de jeu only — hidden by CSS otherwise).
function pinBtn(sk) {
    return el('button', {
        className: 'skill-pin' + (sk.pinned ? ' on' : ''), textContent: sk.pinned ? '★' : '☆',
        title: sk.pinned ? 'Retirer de la barre' : 'Épingler dans la barre',
        onclick: e => { e.stopPropagation(); toggleSkillPin(sk); },
    });
}

// Render the skills and specials lists (sorted) with effective percentages applied.
function renderSkills() {
    const list = document.getElementById('skill-list');
    list.innerHTML = '';
    (character.skills || []).map((skill, idx) => ({ skill, idx })).sort((a, b) => a.skill.name.localeCompare(b.skill.name, 'fr')).forEach(({ skill, idx }) => {
        const bonus = +skill.bonus || 0;
        const eff = rollThreshold(skill.pct, { bonus });
        const div = document.createElement('div');
        const isSoigner = skill.name === 'Soigner';
        div.className = 'skill-item' + (isSoigner ? ' soigner-skill' : '');
        div.dataset.skillName = skill.name;
        div.dataset.skillIdx = idx; // index into character.skills — survives duplicate names
        fill(div,
            pinBtn(skill),
            el('span', { className: 'skill-name', textContent: skill.name }),
            bonus && el('span', { className: 'skill-mod', title: 'Modificateur permanent', textContent: `${bonus > 0 ? '+' : ''}${bonus}` }),
            skill.link && el('span', { className: 'skill-link', textContent: skill.link }),
            el('div', { className: 'skill-bar-wrap' }, el('div', { className: 'skill-bar-fill', style: { width: eff + '%' } })),
            el('span', { className: 'skill-pct', textContent: eff + '%' }));
        if (isSoigner) {
            div.addEventListener('click', () => openSoignerTargetPicker(skill.pct + bonus));
        } else {
            div.addEventListener('click', () => doRoll(skill.name, skill.pct + bonus));
        }
        list.appendChild(div);
    });
    const slist = document.getElementById('special-list');
    slist.innerHTML = '';
    (character.specials || []).map((sp, idx) => ({ sp, idx })).sort((a, b) => a.sp.name.localeCompare(b.sp.name, 'fr')).forEach(({ sp, idx }) => {
        const bonus = +sp.bonus || 0;
        const eff = rollThreshold(sp.pct, { bonus });
        const div = document.createElement('div');
        div.className = 'skill-item';
        div.dataset.skillName = sp.name;
        div.dataset.skillIdx = idx;
        div.style.borderColor = 'rgba(236,164,86,.3)';
        fill(div,
            pinBtn(sp),
            el('div', { className: 'skill-name-wrap' },
                el('span', { className: 'skill-name', textContent: sp.name }),
                sp.desc && el('span', { className: 'skill-desc', textContent: sp.desc })),
            bonus && el('span', { className: 'skill-mod', style: { color: 'var(--ember2)' }, title: 'Modificateur permanent',
                textContent: `${bonus > 0 ? '+' : ''}${bonus}` }),
            el('span', { className: 'skill-pct', style: { color: 'var(--ember2)' }, textContent: eff + '%' }));
        div.addEventListener('click', () => doRoll(sp.name, sp.pct + bonus));
        slist.appendChild(div);
    });
}

// Render the stat grid and multiplier bar; cleared for contemporary characters.
function renderStats() {
    if (character.ariaType === 'contemporary') {
        document.getElementById('mult-bar-btns').innerHTML = '';
        document.getElementById('stat-grid').innerHTML = '';
        return;
    }
    const bar = document.getElementById('mult-bar-btns');
    fill(bar, [1, 2, 3, 4, 5].map(m => el('button', {
        className: 'mult-btn' + (multiplier === m ? ' active' : ''),
        textContent: m > 1 ? '×' + m : '×1',
        onclick: () => setMult(m),
    })));
    const grid = document.getElementById('stat-grid');
    grid.innerHTML = '';
    ['FOR', 'DEX', 'END', 'INT', 'CHA'].forEach(key => {
        const val = character.stats[key] || 0;
        const threshold = rollThreshold(val * multiplier);
        const div = document.createElement('div');
        div.className = 'stat-card';
        div.onclick = () => rollStat(key, val);
        // Big number = the live roll threshold (value × multiplier); updates with the multiplier.
        fill(div,
            el('div', { className: 'stat-key', textContent: key }),
            el('div', { className: 'stat-val', textContent: threshold }, el('span', { className: 'stat-val-pct', textContent: '%' })),
            el('div', { className: 'stat-preview', textContent: `valeur ${val} · ×${multiplier}` }));
        grid.appendChild(div);
    });
}
// Set the stat roll multiplier and re-render the stat grid.
function setMult(m) {
    multiplier = m;
    renderStats();
}

// Update the unified command bar identity cluster: stacked name + class, plus campaign code.
function updateTopbarIdentity() {
    const nameEl = document.getElementById('tb-char-name');
    const classEl = document.getElementById('tb-char-class');
    if (nameEl) nameEl.textContent = character.name || '—';
    if (classEl) classEl.textContent = character.class || '';
    const codeEl = document.getElementById('tb-campaign-code');
    const codeSep = document.getElementById('tb-code-sep');
    if (codeEl) {
        const code = (character.campaignKey || '').trim().toUpperCase();
        const show = !!code;
        codeEl.textContent = show ? code : '—';
        codeEl.style.display = show ? '' : 'none';
        if (codeSep) codeSep.style.display = show ? '' : 'none';
    }
}

// Copy the campaign join code to the clipboard from the topbar chip.
function copyCampaignCode() {
    const code = (character.campaignKey || '').trim().toUpperCase();
    if (!code) return;
    navigator.clipboard?.writeText(code);
    const codeEl = document.getElementById('tb-campaign-code');
    if (codeEl) { const prev = codeEl.textContent; codeEl.textContent = 'Copié'; setTimeout(() => { codeEl.textContent = prev; }, 1000); }
}

// Render the combat sidebar as the design's three sections: Réactions · Protection · Armes.
function renderCombatSidebar() {
    const body = document.getElementById('combat-sidebar-body');
    if (!body) return;
    const effOf = sk => rollThreshold(sk.pct, { bonus: +sk.bonus || 0 });
    const section = (label, ...kids) => el('div', { className: 'sb-section' },
        el('div', { className: 'sb-label', textContent: label }), ...kids);

    renderPlayBar();
    // 1 · Reactions (Parade / Esquive) — two cards
    const { parry: parrySkill, dodge: dodgeSkill } = reactionSkills();
    const reactBtn = (sk, label) => el('button', { className: 'react-btn', textContent: label,
        // Roll under the button's label: the toast/overlay/GM feed should say
        // "Parade", not the underlying skill ("Combat rapproché").
        onclick: () => doRoll(label, sk.pct + (+sk.bonus || 0)) },
        el('span', { className: 'react-pct', textContent: effOf(sk) + '%' }));

    // 2 · Protection — name + value badge
    const prot = character.protection || {};
    const hasProt = (prot.nom && prot.nom.trim()) || prot.valeur;

    // 3 · Armes — favourited weapons, left-border rows
    const weapons = (character.weapons || []).filter(w => w.nom.trim() && w.favourite);

    fill(body,
        (parrySkill || dodgeSkill) && section('Réactions', el('div', { className: 'react-btns' },
            parrySkill && reactBtn(parrySkill, 'Parade'),
            dodgeSkill && reactBtn(dodgeSkill, dodgeSkill.name))),

        hasProt && section('Protection', el('div', { className: 'prot-row' },
            el('span', { className: 'prot-name', textContent: prot.nom || '—' }),
            prot.valeur && el('span', { className: 'prot-val-badge', textContent: prot.valeur }))),

        section('Armes', weapons.length
            ? weapons.map(w => {
                const hasFormula = w.degats && w.degats.trim();
                return el('div', {
                    className: 'weap-row' + (hasFormula ? ' weap-rollable' : ''),
                    onclick: hasFormula ? () => rollWeaponDamage(w.nom, w.degats) : null,
                },
                    el('span', { className: 'weap-name', textContent: w.nom }),
                    el('span', { className: 'weap-dmg' },
                        hasFormula && el('span', { className: 'weap-roll-hint', textContent: 'lancer' }),
                        w.degats || '—'));
            })
            : el('div', { className: 'sb-empty', textContent: 'Aucune arme' })));
}

// ═══════════════════════════════════════════
//  ROLLS
// ═══════════════════════════════════════════
// Execute a free-threshold roll from the "Jet libre" tab form.
function doFreeRoll() {
    const name = document.getElementById('free-name').value.trim() || 'Jet libre';
    const t = parseInt(document.getElementById('free-threshold').value);
    if (isNaN(t) || t < 1 || t > 100) { alert('Seuil invalide (1-100).'); return; }
    doRoll(name, t, true);
}
// Roll a single die. d3 is not a physical die at the table either — it is a d6
// halved, and the grammar keeps that mapping.
function rollDieValue(sides) {
    const v = Math.floor(Math.random() * (sides === 3 ? 6 : sides)) + 1;
    return sides === 3 ? Math.ceil(v / 2) : v;
}
// Roll a standard die (d4/d6/d8/d10/d12/d20) and publish the result.
function rollDie(sides) {
    const result = rollDieValue(sides);
    showDieCard(`d${sides}`, result);
    const dieData = { skillName: `d${sides}`, threshold: null, roll: result, success: null, char: character.name, bonusMalus: 0, playerId };
    publishRoll(dieData);
    pushRollHistory(dieData);
}


// Show a weapon damage result on the float card and publish it to Ably.
function _showWeaponDamageResult(name, formula, result) {
    if (showOwnRoll({ skillName: `${name} (dégâts)`, threshold: null, roll: result.total })) {
        publishRoll({ skillName: `${name} (dégâts)`, threshold: null, roll: result.total, success: null, char: character.name, bonusMalus: 0, playerId });
        pushRollHistory({ skillName: `${name} (dégâts)`, threshold: null, roll: result.total, success: null, char: character.name, bonusMalus: 0, playerId });
        return;
    }
    const card = document.getElementById('float-roll-card');
    const scrim = document.getElementById('roll-scrim');
    card.className = 'float-roll-card';
    clearTimeout(floatCardTimer);
    document.getElementById('fc-char').textContent = name;
    document.getElementById('fc-skill').textContent = formula;
    document.getElementById('fc-roll').textContent = result.total;
    document.getElementById('fc-bonus').textContent = result.breakdown !== String(result.total) ? result.breakdown : '';
    const vEl = document.getElementById('fc-verdict');
    vEl.textContent = 'Dégâts'; vEl.className = 'fc-verdict fv-success';
    document.getElementById('fc-crit-sub').textContent = '';
    void card.offsetWidth;
    scrim.classList.add('show');
    card.classList.add('show');
    floatCardTimer = setTimeout(dismissFloatCard, 5000);
    publishRoll({ skillName: `${name} (dégâts)`, threshold: null, roll: result.total, success: null, char: character.name, bonusMalus: 0, playerId });
    pushRollHistory({ skillName: `${name} (dégâts)`, threshold: null, roll: result.total, success: null, char: character.name, bonusMalus: 0, playerId });
}
// Roll weapon damage from its dice formula.
function rollWeaponDamage(name, formula) {
    if (!formula || !formula.trim()) return;
    _showWeaponDamageResult(name, formula, rollDiceFormula(formula));
}
// Show a plain die result on the float roll card without a verdict.
function showDieCard(diceName, result) {
    if (showOwnRoll({ skillName: diceName, threshold: null, roll: result })) return;
    const card = document.getElementById('float-roll-card');
    const scrim = document.getElementById('roll-scrim');
    card.className = 'float-roll-card die';
    clearTimeout(floatCardTimer);
    document.getElementById('fc-char').textContent = '';
    document.getElementById('fc-skill').textContent = diceName;
    document.getElementById('fc-roll').textContent = result;
    document.getElementById('fc-bonus').textContent = '';
    const vEl = document.getElementById('fc-verdict');
    vEl.textContent = ''; vEl.className = 'fc-verdict';
    document.getElementById('fc-crit-sub').textContent = '';
    void card.offsetWidth;
    scrim.classList.add('show');
    card.classList.add('show');
    floatCardTimer = setTimeout(dismissFloatCard, 5000);
}
// Main skill/stat roll: compute the effective threshold and roll it.
function doRoll(skillName, basePct, skipBM = false) {
    if (isRolling) return;
    const karma = character?.karma ?? 0;
    const tempBM = skipBM ? 0 : bmNextActive();
    _appliedBM = skipBM ? 0 : (bonusMalus + tempBM);
    // Same function the previews call — the displayed % IS the rolled threshold.
    const threshold = rollThreshold(basePct, { skipBM });
    console.log('[PLAYER] doRoll:', skillName, '| base:', basePct, '| BM:', bonusMalus, '| temp:', tempBM, '| karma:', karma, '| threshold:', threshold);
    setRolling(true);
    // Consume one charge of the armed temporary modifier (BM-affected rolls only).
    if (!skipBM && bmNextCount > 0) {
        bmNextCount--;
        if (bmNextCount === 0) bmNextValue = 0;
        updateBMDisplay();
    }
    setTimeout(() => handleResult(skillName, threshold, resolveRoll(threshold).roll), 600);
}
// Roll a stat check using the current multiplier.
function rollStat(key, val) {
    doRoll(`${multiplier > 1 ? multiplier + '× ' : ''}${key}`, val * multiplier);
}
// ── ROLL HISTORY ─────────────────────────────
let playerRollHistory = [];
const PLAYER_ROLL_HISTORY_MAX = 100;

// Add a roll entry to the player roll history, persist it, and sync to Supabase.
function pushRollHistory(entry) {
    const stamped = { ...entry, ts: Date.now() };
    playerRollHistory.unshift(stamped);
    if (playerRollHistory.length > PLAYER_ROLL_HISTORY_MAX) playerRollHistory.pop();
    localStorage.setItem(charKey('rolls'), JSON.stringify(playerRollHistory));
    if (_supabaseReady()) sbInsert(ENT.characterRoll.table, toRow(ENT.characterRoll, stamped, currentCharId));
    renderRollHistory();
}

// Render the roll history list with day separators and active filter pills.
function renderRollHistory() {
    const list = document.getElementById('roll-history-list');
    if (!list) return;

    let filtered = playerRollHistory.filter(r => rollPassesFilter(r, rollFilter));
    if (rollDateFilter) {
        filtered = filtered.filter(r => r.ts && localDateKey(r.ts) === rollDateFilter);
    }

    if (!filtered.length) {
        list.innerHTML = '<div class="roll-history-empty">Aucun jet pour l\'instant.</div>';
        return;
    }

    const days = new Map();
    filtered.forEach(r => {
        const label = r.ts
            ? new Date(r.ts).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
            : 'Session en cours';
        if (!days.has(label)) days.set(label, []);
        days.get(label).push(r);
    });

    list.innerHTML = '';
    let firstDay = true;
    days.forEach((entries, label) => {
        const hdr = document.createElement('div');
        hdr.className = 'rh-day-header' + (firstDay ? ' rh-day-header-first' : '');
        hdr.textContent = label;
        list.appendChild(hdr);
        firstDay = false;
        entries.forEach(r => {
            const isDie = r.threshold === null;
            const row = document.createElement('div');
            if (isDie) {
                row.className = 'rh-row rh-die';
                fill(row,
                    el('span', { className: 'rh-skill', textContent: r.skillName }),
                    el('span', { className: 'rh-roll', textContent: +r.roll || 0 }));
            } else {
                const type = rollType(r.roll, r.threshold);
                const cls = { success: 'rh-success', fail: 'rh-fail', 'crit-success': 'rh-crit-success', 'crit-fail': 'rh-crit-fail' }[type] || '';
                const lbl = { success: 'SUCCÈS', fail: 'ÉCHEC', 'crit-success': 'SUCCÈS CRIT.', 'crit-fail': 'ÉCHEC CRIT.' }[type] || '';
                row.className = `rh-row ${cls}`;
                fill(row,
                    el('span', { className: 'rh-skill', textContent: r.skillName }),
                    el('span', { className: 'rh-roll', textContent: +r.roll || 0 }),
                    el('span', { className: 'rh-verdict', textContent: lbl }));
            }
            list.appendChild(row);
        });
    });
}

// Local 'YYYY-MM-DD' key for a timestamp, matching the value emitted by <input type="date">.
function localDateKey(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// Apply / clear the history date filter.
function setRollDateFilter(v) {
    rollDateFilter = v || '';
    const clearBtn = document.getElementById('rh-date-clear');
    if (clearBtn) clearBtn.style.display = rollDateFilter ? '' : 'none';
    renderRollHistory();
}
function clearRollDateFilter() {
    rollDateFilter = '';
    const input = document.getElementById('rh-date-filter');
    if (input) input.value = '';
    const clearBtn = document.getElementById('rh-date-clear');
    if (clearBtn) clearBtn.style.display = 'none';
    renderRollHistory();
}

// Clear roll history from memory, localStorage, and reset all filter pills.
function clearRollHistory() {
    playerRollHistory = [];
    rollFilter.clear();
    localStorage.removeItem(charKey('rolls'));
    document.querySelectorAll('#rh-filter-bar .rf-pill').forEach(btn => btn.classList.remove('active'));
    const allBtn = document.getElementById('rfp-all');
    if (allBtn) allBtn.classList.add('active');
    clearRollDateFilter();
    renderRollHistory();
}

// Toggle a roll filter pill and re-render the history list.
function toggleRollFilter(key) {
    if (key === 'all') {
        rollFilter.clear();
    } else {
        if (rollFilter.has(key)) rollFilter.delete(key);
        else rollFilter.add(key);
    }
    document.querySelectorAll('#rh-filter-bar .rf-pill').forEach(btn => btn.classList.remove('active'));
    if (rollFilter.size === 0) {
        const allBtn = document.getElementById('rfp-all');
        if (allBtn) allBtn.classList.add('active');
    } else {
        rollFilter.forEach(k => { const node = document.getElementById('rfp-' + k); if (node) node.classList.add('active'); });
    }
    renderRollHistory();
}

// Process the final dice result: show float card, publish, update history, check side-effects.
function handleResult(skillName, threshold, roll) {
    const success = rollSucceeded(rollType(roll, threshold));
    const data = { skillName, threshold, roll, success, char: character.name, bonusMalus: _appliedBM, playerId, hidden: hiddenRollMode };
    setRolling(false);
    showFloatCard(data);
    if (hiddenRollMode) publishRollHidden(data); else publishRoll(data);
    pushRollHistory(data);
    if (skillName === 'Soigner') applySoigner(success);
    if (pendingCraft !== null) { applyCraft(success, pendingCraft); pendingCraft = null; }
}
// Open the Soigner target picker modal listing self and nearby players.
function openSoignerTargetPicker(pct) {
    soignerPct = pct;
    // knownPlayers is rebuilt from the presence set on every change, so everyone in
    // it is live by construction — there is no last-seen age left to filter on.
    const others = Object.entries(knownPlayers).map(([id, p]) => ({ id, name: p.name }));
    const container = document.getElementById('stm-targets');
    container.innerHTML = '';
    const selfBtn = document.createElement('button');
    selfBtn.className = 'stm-btn';
    selfBtn.textContent = `Soi-même (${character.name})`;
    selfBtn.onclick = () => { soignerTarget = null; closeSoignerTargetPicker(); doRoll('Soigner', soignerPct); };
    container.appendChild(selfBtn);
    others.forEach(({ id, name }) => {
        const btn = document.createElement('button');
        btn.className = 'stm-btn';
        btn.textContent = name;
        btn.onclick = () => { soignerTarget = { charId: id, name }; closeSoignerTargetPicker(); doRoll('Soigner', soignerPct); };
        container.appendChild(btn);
    });
    // « Autre »: a PNJ, an animal, an absent player. Nothing is applied: the dice go to
    // the table under that name and the GM applies the result.
    const otherName = el('input', { className: 'free-input stm-other-name', maxLength: 40, placeholder: 'Nom (facultatif)' });
    const rollOther = () => {
        soignerTarget = { other: true, name: otherName.value.trim().slice(0, 40) || 'Autre' };
        closeSoignerTargetPicker(); doRoll('Soigner', soignerPct);
    };
    otherName.onkeydown = e => { if (e.key === 'Enter') rollOther(); };
    container.appendChild(el('div', { className: 'stm-other' },
        el('button', { className: 'stm-btn', textContent: 'Autre…', onclick: rollOther }), otherName));
    carryTo(activeDoc(), document.getElementById('soigner-scrim'), document.getElementById('soigner-target-modal'));
    document.getElementById('soigner-scrim').classList.add('show');
    document.getElementById('soigner-target-modal').classList.add('show');
}
// Close the Soigner target picker modal.
function closeSoignerTargetPicker() {
    document.getElementById('soigner-scrim').classList.remove('show');
    document.getElementById('soigner-target-modal').classList.remove('show');
}
// Cancel Soigner target selection and close the modal.
function cancelSoigner() {
    soignerTarget = null;
    closeSoignerTargetPicker();
}
// Apply the Soigner result: heal (1d6) on success or damage (1d3) on failure, to self or a target.
function applySoigner(success) {
    const target = soignerTarget; // capture before async delay
    soignerTarget = null;
    // The effect fires after a delay — if the user switches
    // characters in that window, it must not apply to the newly loaded character.
    const charAtRoll = currentCharId;
    // Small delay so the float card resolves first, then roll the secondary die.
    setTimeout(() => {
        if (currentCharId !== charAtRoll) return;
        // « Autre » target: the die is announced under its name, and `care` lets the GM
        // apply it to a monster from the roll feed.
        const to = target?.other ? ` → ${target.name}` : '';
        const care = kind => target?.other ? { care: { kind, target: target.name } } : {};
        if (success) {
            const heal = rollDieValue(6);
            publishRoll({ skillName: 'Soigner (soins)' + to, threshold: null, roll: heal, success: null, char: character.name, bonusMalus: 0, playerId, ...care('heal') });
            showOwnRoll({ skillName: 'Soigner (soins)' + to, threshold: null, roll: heal });
            if (target?.other) {
                showToast('gm-heal-toast', `♥ Soins : +${heal} PV → ${target.name}`);
            } else if (!target) {
                const max = getMaxHP();
                const before = currentHP;
                const after = Math.min(max, before + heal);
                animateHPChange(before, after, max);
                currentHP = after;
                localStorage.setItem(hpKey(), currentHP); debouncedSyncState();
                updateHPDisplay();
                showHealNumber(heal);
                showToast('gm-heal-toast', `♥ Soins : +${heal} PV`);
                sendPresence();
            } else {
                if (ablyDamage) ablyDamage.publish('heal', { targetId: target.charId, amount: heal, source: 'player' });
                showToast('gm-heal-toast', `♥ Soins : +${heal} PV → ${target.name}`);
            }
        } else {
            const dmg = rollDieValue(3);
            publishRoll({ skillName: 'Soigner (blessure)' + to, threshold: null, roll: dmg, success: null, char: character.name, bonusMalus: 0, playerId, ...care('wound') });
            showOwnRoll({ skillName: 'Soigner (blessure)' + to, threshold: null, roll: dmg });
            if (target?.other) {
                showToast('gm-dmg-toast', `Blessure : -${dmg} PV → ${target.name}`);
            } else if (!target) {
                const max = getMaxHP();
                const before = currentHP;
                const after = Math.max(0, before - dmg);
                animateHPChange(before, after, max);
                currentHP = after;
                localStorage.setItem(hpKey(), currentHP); debouncedSyncState();
                updateHPDisplay();
                triggerDamageVFX(dmg, true);
                showToast('gm-dmg-toast', `Blessure : -${dmg} PV`);
                if (after <= 0) showMort();
                sendPresence();
            } else {
                if (ablyDamage) ablyDamage.publish('damage', { targetId: target.charId, damage: dmg, source: 'player' });
                showToast('gm-dmg-toast', `Blessure : -${dmg} PV → ${target.name}`);
            }
        }
    }, 1500);
}
let floatCardTimer = null;
// Vue de jeu: our own roll is a card of the roll row (crits keep their confetti).
// False under ?ui=old, where the float card shows it.
function showOwnRoll(data) {
    if (!rollRow) return false;
    rollRow.push({ kind: 'roll', ...data, char: character.name, mine: true });
    const t = data.threshold === null || data.threshold === undefined ? null : rollType(data.roll, data.threshold);
    if (t === 'crit-success') spawnFcParticles('success');
    else if (t === 'crit-fail') spawnFcParticles('fail');
    return true;
}
// Show the floating roll result card with verdict text and crit particle effects.
function showFloatCard(data) {
    if (showOwnRoll(data)) return;
    const card = document.getElementById('float-roll-card');
    const scrim = document.getElementById('roll-scrim');
    const type = rollType(data.roll, data.threshold);
    card.className = 'float-roll-card';
    clearTimeout(floatCardTimer);
    document.getElementById('fc-char').textContent = data.char || '';
    document.getElementById('fc-skill').textContent = data.skillName;
    document.getElementById('fc-roll').textContent = data.roll;
    const fcMod = data.bonusMalus && data.bonusMalus !== 0 ? ` · mod ${data.bonusMalus > 0 ? '+' : ''}${data.bonusMalus}` : '';
    document.getElementById('fc-bonus').textContent = data.threshold === null ? '' : `seuil ${data.threshold}${fcMod}`;
    const vEl = document.getElementById('fc-verdict');
    const sEl = document.getElementById('fc-crit-sub');
    sEl.textContent = '';
    switch (type) {
        case 'crit-success': vEl.textContent = 'SUCCÈS CRITIQUE'; vEl.className = 'fc-verdict fv-crit-success'; sEl.textContent = '✦ les dieux sourient ✦'; card.classList.add('crit-success'); spawnFcParticles('success'); break;
        case 'crit-fail': vEl.textContent = 'ÉCHEC CRITIQUE'; vEl.className = 'fc-verdict fv-crit-fail'; sEl.textContent = '✦ les dieux se détournent ✦'; card.classList.add('crit-fail'); spawnFcParticles('fail'); break;
        case 'success': vEl.textContent = 'SUCCÈS'; vEl.className = 'fc-verdict fv-success'; card.classList.add('success'); break;
        case 'fail': vEl.textContent = 'ÉCHEC'; vEl.className = 'fc-verdict fv-fail'; card.classList.add('fail'); break;
    }
    void card.offsetWidth;
    scrim.classList.add('show');
    card.classList.add('show');
    const dur = (type === 'crit-success' || type === 'crit-fail') ? 8000 : 5000;
    floatCardTimer = setTimeout(dismissFloatCard, dur);
}
// Dismiss the float roll card with an exit animation and stop particles.
function dismissFloatCard() {
    clearTimeout(floatCardTimer);
    const card = document.getElementById('float-roll-card');
    const scrim = document.getElementById('roll-scrim');
    card.classList.remove('show');
    card.classList.add('leaving');
    scrim.classList.remove('show');
    stopFcParticles();
    setTimeout(() => { card.className = 'float-roll-card'; }, 320);
}
// Set the rolling lock state and toggle the rolling indicator chip.
function setRolling(v) {
    isRolling = v;
    document.getElementById('rolling-ind').classList.toggle('active', v);
}

// ═══════════════════════════════════════════
//  ROLL PARTICLES
// ═══════════════════════════════════════════
const fcCanvas = document.getElementById('fc-particles');
const fcCtx = fcCanvas.getContext('2d');
let fcParticles = [], fcAnimFrame = null;
// Resize the float card particle canvas to the window dimensions.
function resizeFcCanvas() { fcCanvas.width = window.innerWidth; fcCanvas.height = window.innerHeight; }
resizeFcCanvas();
window.addEventListener('resize', resizeFcCanvas);
// Spawn confetti particles on the float card canvas for crit success or fail.
function spawnFcParticles(type) {
    fcParticles = [];
    const cx = fcCanvas.width / 2, cy = fcCanvas.height / 2;
    for (let i = 0; i < 70; i++) {
        const angle = Math.random() * Math.PI * 2, speed = 2.5 + Math.random() * 5.5;
        let hue, sat, lit;
        if (type === 'success') { hue = Math.random() > .45 ? 110 + Math.random() * 30 : 42 + Math.random() * 15; sat = 80 + Math.random() * 20; lit = 55 + Math.random() * 35; }
        else { hue = Math.random() > .4 ? Math.random() * 15 : 18 + Math.random() * 12; sat = 85 + Math.random() * 15; lit = 45 + Math.random() * 35; }
        fcParticles.push({ x: cx, y: cy, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 1.5, r: 2.5 + Math.random() * 4, color: `hsl(${hue},${sat}%,${lit}%)`, alpha: 1, gravity: .1 + Math.random() * .1, decay: .011 + Math.random() * .014, star: Math.random() > .55 });
    }
    if (fcAnimFrame) cancelAnimationFrame(fcAnimFrame);
    loopFcParticles();
}
// rAF loop that updates and draws the float card particle system each frame.
function loopFcParticles() {
    fcCtx.clearRect(0, 0, fcCanvas.width, fcCanvas.height);
    fcParticles = fcParticles.filter(p => p.alpha > .02);
    for (const p of fcParticles) {
        p.x += p.vx; p.y += p.vy; p.vy += p.gravity; p.alpha -= p.decay;
        fcCtx.save(); fcCtx.globalAlpha = Math.max(0, p.alpha); fcCtx.fillStyle = p.color; fcCtx.shadowColor = p.color; fcCtx.shadowBlur = 8; fcCtx.translate(p.x, p.y);
        if (p.star) { drawFcStar(fcCtx, p.r); } else { fcCtx.beginPath(); fcCtx.arc(0, 0, p.r / 2, 0, Math.PI * 2); fcCtx.fill(); }
        fcCtx.restore();
    }
    if (fcParticles.length) fcAnimFrame = requestAnimationFrame(loopFcParticles);
    else { fcCtx.clearRect(0, 0, fcCanvas.width, fcCanvas.height); fcAnimFrame = null; }
}
// Draw a 4-pointed star for float card particle effects.
function drawFcStar(ctx, r) { const spikes = 4, out = r / 2, inn = r / 5; let rot = -Math.PI / 2; ctx.beginPath(); for (let i = 0; i < spikes * 2; i++) { const radius = i % 2 === 0 ? out : inn; ctx.lineTo(Math.cos(rot) * radius, Math.sin(rot) * radius); rot += Math.PI / spikes; } ctx.closePath(); ctx.fill(); }
// Stop the float card particle animation and clear the canvas.
function stopFcParticles() { if (fcAnimFrame) { cancelAnimationFrame(fcAnimFrame); fcAnimFrame = null; } fcCtx.clearRect(0, 0, fcCanvas.width, fcCanvas.height); fcParticles = []; }

// ═══════════════════════════════════════════
//  MUSIC ENGINE (PLAYER)
// ═══════════════════════════════════════════
let _playerMusicList  = [];


// Advance to the next track when the current one ends; stops if the list is exhausted.
function _musicAutoAdvance() {
    if (!_playerMusicList.length) return;
    const nextIdx = musicCurrentIndex + 1 < _playerMusicList.length ? musicCurrentIndex + 1 : -1;
    if (nextIdx === -1) { musicIsPlaying = false; return; }
    _musicTriggerPlay(_playerMusicList[nextIdx], nextIdx);
}


// Update the music bar title and make it visible when a track starts.
function _updatePlayerMusicBar(track) {
    const bar   = document.getElementById('music-bar');
    const title = document.getElementById('music-bar-title');
    if (!bar || !title) return;
    if (track) {
        title.textContent = track.name;
        bar.style.visibility = 'visible';
    }
}

// Handle volume slider change: persist the value and apply it to the active slot.
function onMusicVolumeChange(val) {
    musicMasterVolume = parseInt(val);
    localStorage.setItem('aria-music-volume', String(musicMasterVolume));
    _musicMuted = false;            // moving the slider unmutes
    _updateMusicMuteIcon();
    _setSlotVol(_musicCurrentSlot, _musicEffVol());
}

// Toggle mute from the speaker icon — silences audio but leaves the slider untouched.
function toggleMusicMute() {
    _musicMuted = !_musicMuted;
    _setSlotVol(_musicCurrentSlot, _musicEffVol());
    _updateMusicMuteIcon();
}
function _updateMusicMuteIcon() {
    const ic = document.getElementById('music-bar-vol-icon');
    if (ic) {
        ic.textContent = _musicMuted ? '⊘' : '♪';
        ic.title = _musicMuted ? 'Réactiver le son' : 'Couper le son';
    }
}

// Initialize Ably channels and subscribe to all game events (rolls, damage, music, cards).
function initAbly() {
    console.log('[PLAYER] initAbly | campaign channel suffix:', character.campaignKey || '(global)');
    try {
        // clientId is the character UUID: it is what identifies us in the presence
        // set, and what every consumer keys this participant by. Two tabs share it
        // and are told apart by the connectionId Ably assigns each connection, so
        // there is no per-tab id to invent, publish, or reconcile. The token binds it:
        // the ably-token function only signs it for the account that owns the character.
        ablyInstance = ablyConnect(() => ({ kind: 'player', charId: currentCharId, code: ARIA.joinCode() || '' }));
        ablyRolls = ablyInstance.channels.get(campaignChannel('aria-rolls'));
        ablyRollsHidden = ablyInstance.channels.get(campaignChannel('aria-rolls-hidden'));
        ablyCards = ablyInstance.channels.get(campaignChannel('aria-cards'));
        ablyDamage = ablyInstance.channels.get(campaignChannel('aria-damage'));
        ablyMusic = ablyInstance.channels.get(campaignChannel('aria-music'));
        initRouteChannel(ablyInstance);   // tells this save key's OBS overlay which character to show
        ablyMusic.subscribe('music', msg => {
            const d = msg.data;
            if (!d || !ablyFromGM(msg)) return;
            if (d.type === 'play' && d.track) {
                console.log('[PLAYER] music PLAY received:', d.track.name, '| fade:', d.fadeDuration);
                if (d.fadeDuration) musicFadeDuration = d.fadeDuration;
                const existingIdx = _playerMusicList.findIndex(t => t.id === d.track.id);
                if (existingIdx >= 0) {
                    if (musicCurrentIndex !== existingIdx || !musicIsPlaying) {
                        _musicTriggerPlay(_playerMusicList[existingIdx], existingIdx);
                    }
                } else {
                    _playerMusicList.push(d.track);
                    _musicTriggerPlay(d.track, _playerMusicList.length - 1);
                }
            } else if (d.type === 'stop') {
                console.log('[PLAYER] music STOP received');
                if (_musicFadeRaf) { cancelAnimationFrame(_musicFadeRaf); _musicFadeRaf = null; }
                _stopSlot('A');
                _stopSlot('B');
                musicIsPlaying = false;
                const bar = document.getElementById('music-bar');
                if (bar) bar.style.visibility = 'hidden';
            } else if (d.type === 'pause') {
                console.log('[PLAYER] music PAUSE received');
                const slot = _musicCurrentSlot;
                if (_musicSlots[slot].audio) _musicSlots[slot].audio.pause();
                const yt = slot === 'A' ? _ytSlotA : _ytSlotB;
                if (yt) { try { yt.pauseVideo(); } catch(_) {} }
                musicIsPlaying = false;
            } else if (d.type === 'resume') {
                console.log('[PLAYER] music RESUME received');
                const slot = _musicCurrentSlot;
                if (_musicSlots[slot].audio) _musicSlots[slot].audio.play().catch(() => _showMusicUnlockPrompt(() => _musicSlots[slot].audio?.play()));
                const yt = slot === 'A' ? _ytSlotA : _ytSlotB;
                if (yt) { try { yt.playVideo(); } catch(_) {} }
                musicIsPlaying = true;
            }
        });
        ablyMap = ablyInstance.channels.get(campaignChannel('aria-map'));
        mapFx.attach(ablyMap);
        // The GM's view, for « Suivre le MJ ». Only from the GM, numbers checked.
        ablyMap.subscribe('view', msg => {
            const d = msg.data || {};
            if (!ablyFromGM(msg) || ![d.x, d.y, d.k].every(n => Number.isFinite(+n))) return;
            mapGMView = { mapId: String(d.mapId || ''), x: +d.x, y: +d.y, k: Math.min(8, Math.max(1, +d.k)) };
            _applyGMView();
        });
        ablyMap.subscribe('state', msg => {
            if (!ablyFromGM(msg)) return;
            // A new map on the table: follow the GM again.
            if ((msg.data?.mapId || null) !== (mapState?.mapId || null)) mapFollow = true;
            // `state` replaces, it never patches: drop what we had and take this.
            mapState = msg.data || null;
            // The cache follows the state unconditionally, same as the publisher that
            // sends it: a null state (last map deleted) must clear the cached key too,
            // not just skip writing it. Otherwise a stale cache outlives the map it
            // pictures and loadCharacterState() resurrects a deleted map on next load,
            // with no GM online to correct it. A cached picture of a deleted map is
            // worse than no picture.
            if (mapState) localStorage.setItem(charKey('map'), JSON.stringify(mapState));
            else localStorage.removeItem(charKey('map'));
            // Keep the open card unless its place left our view (GM took the discovery
            // back, or switched maps): a state arrives on every token move.
            if (!_mapVisible().some(p => p.id === mapSelectedPoiId)) mapSelectedPoiId = null;
            // An acceptance is recognised by the token having arrived, not by a message.
            if (mapPendingPoiId && mapState?.positions?.[currentCharId] === mapPendingPoiId) mapPendingPoiId = null;
            // Same for a token: accepted when it stands where we asked.
            if (mapTokenMove && !mapTokenMove.denied) {
                const t = visibleTokens(mapState, currentCharId).find(x => x.id === mapTokenMove.tokenId);
                if (!t || (Math.abs(t.x - mapTokenMove.x) < 1 && Math.abs(t.y - mapTokenMove.y) < 1)) mapTokenMove = null;
            }
            applyTabVisibility();   // → renderMapTab, and shows the tab on first arrival
        });
        ablyMap.subscribe('move-denied', msg => {
            if (!ablyFromGM(msg) || msg.data?.charId !== currentCharId) return;
            if (msg.data.tokenId) { mapTokenMove = { tokenId: msg.data.tokenId, denied: true }; renderMapTab(); return; }
            mapPendingPoiId = null;
            mapDeniedPoiId = msg.data.poiId;
            renderMapTab();
        });
        // Covers arriving late: the GM answers a request with the whole state.
        ablyMap.publish('request', {});
        // Chat: live over Ably, history from campaign_chat.
        chat.attach(ablyInstance);
        chat.load();
        ablyInstance.connection.on('connected',    () => { console.log('[PLAYER] Ably connected'); setAblyStatus(true); sendPresence(); });
        ablyInstance.connection.on('failed',       () => { console.error('[PLAYER] Ably connection FAILED'); setAblyStatus(false); });
        ablyInstance.connection.on('disconnected', () => console.warn('[PLAYER] Ably disconnected'));
        ablyInstance.connection.on('suspended',    () => console.warn('[PLAYER] Ably suspended'));
        // The roster. Any change to the set — someone entered, left, or updated their
        // data — is re-read in full rather than patched, so there is no local replica
        // that can drift from the server's.
        ablyPresence = ablyInstance.channels.get(campaignChannel('aria-presence'));
        ablyPresence.presence.subscribe(() => refreshPresenceSet());
        sendPresence();
        loadCampaignVdo();
        // Targeted messages are addressed to the CHARACTER, not to one tab. Every tab
        // of a character receives and applies them, so a message can no longer be
        // delivered to the one tab that just closed — which is what the "repoint the
        // stored playerId at a surviving session" dance existed to avoid.
        const myId = currentCharId;
        ablyDamage.subscribe(msg => {
            const d = msg.data;
            if (!d) return;
            // Everything on this channel but Soigner is the GM's to send. The clientId
            // is bound by the token, so a player cannot pass for the GM here — and
            // whatever a player sends is treated as a Soigner, whatever it claims.
            // Someone changed a Coffre (stash_op): reload what we may see. From the GM or
            // a player of this table — not our own echo, not an overlay token (no
            // clientId). Carries nothing: the reload is the only effect.
            if (msg.name === 'stash-changed') {
                if (msg.clientId && msg.clientId !== myId && (ablyFromGM(msg) || knownPlayers[msg.clientId])) loadTableStashes();
                return;
            }
            if (!ablyFromGM(msg)) {
                // A Soigner comes from a player at this table: a clientId in the presence
                // set. The OBS overlay's token may publish here too (it asks for the
                // monster list) and carries no clientId — whoever holds an overlay URL
                // must not be able to chip at a character's HP with it.
                if (!knownPlayers[msg.clientId]) return;
                if (d.targetId === myId && (msg.name === 'heal' || msg.name === 'damage')) {
                    // Soigner rolls 1d6 to heal and 1d3 on a failure: nothing larger is legitimate.
                    const cap = msg.name === 'heal' ? 6 : 3;
                    const n = Math.max(0, Math.min(cap, Math.floor(+(msg.name === 'heal' ? d.amount : d.damage) || 0)));
                    if (msg.name === 'heal') {
                        const amount = n;
                        const max = getMaxHP();
                        const before = currentHP;
                        const after = Math.min(max, before + amount);
                        handleGMHeal({ amount, hpBefore: before, hpAfter: after, maxHP: max });
                        sendPresence();
                    } else {
                        const damage = n;
                        const max = getMaxHP();
                        const before = currentHP;
                        const after = Math.max(0, before - damage);
                        handleGMDamage({ damage, hpBefore: before, hpAfter: after, maxHP: max });
                        sendPresence();
                    }
                }
                return;
            }
            if (msg.name === 'tab-config') {
                if (d.charId !== myId) return;
                console.log('[PLAYER] tab-config received:', JSON.stringify(d.tabs));
                playerTabs = { ...playerTabs, ...d.tabs };
                localStorage.setItem(charKey('tabs'), JSON.stringify(playerTabs));
                debouncedSyncState();
                applyTabVisibility();
                schedulePresence();   // `tabs` rides along in our presence data
                return;
            }
            if (msg.name === 'potion-grant') {
                if (d.charId !== myId) return;
                if (!d.potion) return;
                console.log('[PLAYER] potion-grant received:', d.potion.name);
                if (!character.potionRecipes) character.potionRecipes = [];
                if (!character.potionRecipes.find(r => r.id === d.potion.id)) {
                    character.potionRecipes.push({ ...d.potion });
                    saveCurrentCharacter();
                    renderPotions();
                    showToast('gm-heal-toast', `Recette reçue : ${d.potion.name}`);
                }
                return;
            }
            if (msg.name === 'potion-revoke') {
                if (d.charId !== myId) return;
                console.log('[PLAYER] potion-revoke received:', d.potionId);
                character.potionRecipes = (character.potionRecipes || []).filter(r => r.id !== d.potionId);
                saveCurrentCharacter();
                renderPotions();
                return;
            }
            if (msg.name === 'vial-grant') {
                if (d.charId !== myId) return;
                console.log('[PLAYER] vial-grant received:', d.qty, 'vials');
                character.vials = (character.vials ?? 0) + (d.qty || 1);
                saveCurrentCharacter();
                renderPotions();
                const n = d.qty || 1;
                showToast('gm-heal-toast', `${n} fiole${n > 1 ? 's' : ''} reçue${n > 1 ? 's' : ''}`);
                return;
            }
            if (msg.name === 'file-grant') {
                if (d.charId !== myId && d.charId !== 'all') return;
                if (!d.file?.id || !_fileUrl(d.file.url)) return;   // only our own storage
                console.log('[PLAYER] file-grant received:', d.file.name, '| for:', d.charId === 'all' ? 'all' : 'me');
                if (!playerFiles.find(f => f.id === d.file.id)) {
                    playerFiles.push(d.file);
                    localStorage.setItem(charKey('files'), JSON.stringify(playerFiles));
                    syncCharacterFile(d.file, currentCharId);
                    applyTabVisibility();
                    renderPlayerFiles();
                    showToast('gm-heal-toast', `Document reçu : ${d.file.name}`);
                }
                return;
            }
            if (msg.name === 'file-revoke') {
                if (d.charId !== myId && d.charId !== 'all') return;
                if (!d.fileId) return;
                console.log('[PLAYER] file-revoke received:', d.fileId);
                playerFiles = playerFiles.filter(f => f.id !== d.fileId);
                localStorage.setItem(charKey('files'), JSON.stringify(playerFiles));
                deleteCharacterFile(d.fileId, currentCharId);
                applyTabVisibility();
                renderPlayerFiles();
                return;
            }
            // What the GM says we may see, sent on connect: drop the documents not in it
            // (revoked or deleted while this panel was closed). The GM's only.
            if (msg.name === 'file-list') {
                if (d.charId !== myId || !Array.isArray(d.ids)) return;
                const keep = new Set(d.ids.filter(_isIdToken));
                const stale = playerFiles.filter(f => !keep.has(f.id));
                if (!stale.length) return;
                console.log('[PLAYER] file-list: dropping', stale.map(f => f.name).join(', '));
                playerFiles = playerFiles.filter(f => keep.has(f.id));
                localStorage.setItem(charKey('files'), JSON.stringify(playerFiles));
                stale.forEach(f => deleteCharacterFile(f.id, currentCharId));
                applyTabVisibility();
                renderPlayerFiles();
                return;
            }
            if (msg.name === 'karma-set') {
                if (d.charId !== myId) return;
                console.log('[PLAYER] karma-set received:', d.karma);
                character.karma = d.karma ?? 0;
                saveCurrentCharacter();
                renderKarma();
                updateBMDisplay();
                renderCombatSidebar();
                return;
            }
            if (d.targetId && d.targetId !== myId) return;
            if (msg.name === 'damage') { console.log('[PLAYER] GM damage received: -', d.damage, 'PV | HP:', d.hpBefore, '→', d.hpAfter, '/', d.maxHP); handleGMDamage(d); }
            if (msg.name === 'heal')   { console.log('[PLAYER] GM heal received: +',  d.amount,  'PV | HP:', d.hpBefore, '→', d.hpAfter, '/', d.maxHP); handleGMHeal(d); }
        });
        loadTableStashes();   // caught up on (re)connect; then `stash-changed` keeps it current
        ablyRolls.subscribe('roll', msg => {
            const d = msg.data;
            // Rolls still carry the per-tab `playerId` — it is what suppresses the
            // toast for our OWN roll, and it is deliberately not the charId: a second
            // tab of this character should still be told about a roll made in the
            // first. (`myId` above is the charId, which addresses the character.)
            if (!d || d.playerId === playerId || !msg.clientId) return;
            console.log('[PLAYER] other player rolled:', d.char, '| skill:', d.skillName, '| roll:', d.roll, '| threshold:', d.threshold, '|', d.success ? 'SUCCÈS' : 'ÉCHEC');
            const who = knownPlayers[msg.clientId]?.name || d.char;
            if (rollRow) rollRow.push({ kind: 'roll', char: who, skillName: String(d.skillName ?? ''),
                roll: d.roll, threshold: d.threshold ?? null, bonusMalus: d.bonusMalus, hidden: false });
            else showOtherRollToast(d);
        });
        // Listen for other players' card draws
        ablyCards.subscribe('draw', msg => {
            const d = msg.data;
            if (!d || !d.playerName || d.playerName === character.name || !msg.clientId) return;
            if (rollRow) { rollRow.push({ kind: 'card', char: knownPlayers[msg.clientId]?.name || d.playerName, cardId: d.cardId }); return; }
            const card = cardById(d.cardId);
            const label = card ? cardLabel(card) : d.cardId;
            showOtherRollToast({ char: d.playerName, skillName: '🃏 ' + label, roll: null, threshold: null, success: null });
        });
    } catch (e) { console.error('Ably:', e); setAblyStatus(false); }
}
// Publish a roll event to the aria-rolls Ably channel.
function publishRoll(data) { if (ablyRolls) ablyRolls.publish('roll', data); }
// Publish a hidden roll to the GM-only channel (other players + overlay never subscribe to it).
function publishRollHidden(data) { if (ablyRollsHidden) ablyRollsHidden.publish('roll', data); }
// Build and copy the OBS overlay URL for this player to the clipboard.
function copyOverlayUrl() {
    const base = window.location.href.replace(/aria-player\.html.*$/, 'aria-overlay.html');
    // Just the save key — not even the role: the overlay gets its Ably token from the
    // ably-token function against that key, and learns which character we are playing
    // (and that it is a player overlay) from whichever panel answers on the route
    // channel. So this URL survives every switch. There is no longer a form carrying
    // the Ably key: no page has it.
    if (!saveKey) return;
    const params = new URLSearchParams({ s: saveKey });
    const url = `${base}?${params}`;
    navigator.clipboard.writeText(url).then(() => {
        const btn = document.querySelector('.config-modal button[onclick="copyOverlayUrl()"]');
        const orig = btn.textContent;
        btn.textContent = '✓ Copié !';
        setTimeout(() => btn.textContent = orig, 2000);
    });
}
// Publish a card event (draw/reshuffle) to the aria-cards Ably channel.
function publishCard(type, extra = {}) {
    if (ablyCards) ablyCards.publish(type, { ...extra, ...deck.state() });
}
// ── Presence: publish ─────────────────────────────────────────────────────────
let presenceEntered = false;
let _presenceTimer = null;
// The member data this tab publishes. Sent on entry and on every change — never on
// a timer, so a table sitting still costs nothing.
function presenceData() {
    // Advertise a stream ID only while this character's camera is actually being
    // published: an ID nobody is pushing makes every receiver open a viewer iframe on
    // a dead stream — a black box on the GM's card, on each peer's rail, and on the
    // OBS output. cam.live() is shared state, so every tab of this character
    // publishes the same value and the tile cannot flip between them.
    return {
        role: 'player',
        charId: currentCharId, name: character.name, charClass: character.class,
        hp: currentHP, maxHP: getMaxHP(), stats: character.stats,
        protection: character.protection,
        skills: character.skills,
        specials: character.specials,
        weapons: character.weapons,
        inventory: character.inventory,
        potions: character.potions,
        vials: character.vials ?? 0,
        potionRecipeIds: (character.potionRecipes || []).map(r => r.id),
        tabs: playerTabs,
        money: character.money || { couronne: 0, orbe: 0, sceptre: 0, sou: 0 },
        karma: character.karma ?? 0,
        campaignKey: character.campaignKey || '',
        ariaType: character.ariaType || 'ancient',
        streamId: cam.advertisedId(),
        ts: Date.now(),
    };
}
// Announce ourselves, or republish after a change. `enter` is only used once; the
// SDK re-enters automatically after a reconnect, so there is no resend loop here.
function sendPresence() {
    if (!ablyPresence) return;
    const d = presenceData();
    if (presenceEntered) {
        ablyPresence.presence.update(d).catch(err => console.error('[PLAYER] presence update:', err));
    } else {
        ablyPresence.presence.enter(d).then(
            () => { presenceEntered = true; console.log('[PLAYER] entered presence as', currentCharId); },
            err => console.error('[PLAYER] presence enter:', err));
    }
}
// Coalesce bursts — editing the character sheet touches several fields in a row.
function schedulePresence() {
    clearTimeout(_presenceTimer);
    _presenceTimer = setTimeout(sendPresence, 250);
}

// Collapse members to participants. Several tabs of one person share a clientId and
// differ by connectionId; so does the ghost of a tab that refreshed, until Ably reaps
// it 15s later. Newest ts wins, which is always a live tab.
function _mergeMembers(members) {
    const byId = new Map();
    (members || []).forEach(m => {
        const key = m.clientId || '';
        const d = m.data || {};
        if (!key) return;
        const prev = byId.get(key);
        if (!prev || (d.ts || 0) >= (prev.ts || 0)) byId.set(key, d);
    });
    return byId;
}
// The campaign's own VDO settings, read from the database when we enter (campaign_vdo,
// specs/campaign_vdo.sql), so the cameras work without the GM. A GM in the presence
// set overrides it live and refreshes it. Only ever applied through
// refreshPresenceSet(), so a late database answer cannot beat a GM who is present.
// (campVdo is declared next to vdoRoom, at the top.)
async function loadCampaignVdo() {
    const code = ARIA.joinCode();
    if (!code) return;
    const { ok, data } = await sbRpc('campaign_vdo', { p_code: code });
    // Function missing (SQL not run yet) or campaign left meanwhile: keep the
    // GM-only behaviour rather than guess.
    if (!ok || ARIA.joinCode() !== code) return;
    const row = Array.isArray(data) ? data[0] : null;
    campVdo = { room: row?.room || '', password: row?.password || '' };
    camLog('[VDO] campaign settings | room:', campVdo.room || '(none)', campVdo.password ? '(password set)' : '(no password)');
    refreshPresenceSet();
}

function applyPresenceSet(members) {
    const byId = _mergeMembers(members);
    // The room is the campaign's (campVdo); the GM only updates it live, and decides
    // the MJ tile and the spotlight. A GM leaving no longer ends the session: players
    // keep the room and go on seeing each other.
    // The GM is whoever holds a 'gm-…' clientId — the token binds it to the account that
    // owns the campaign. `role` in the data is only a claim: anyone could write it, and
    // whoever passed for the GM here would decide which VDO room our webcam pushes into.
    const gm = [...byId].find(([id, d]) => id.startsWith('gm-') && d.role === 'gm')?.[1];
    const gmWas = gmOnline;
    gmOnline = !!gm;
    if (gmWas !== gmOnline) renderMapTab();   // the move button is gated on it
    if (gm) campVdo = { room: gm.vdoRoom || '', password: gm.vdoRoomPassword || '' };
    const room = campVdo.room;
    const pw = campVdo.password;
    const roomChanged = room !== vdoRoom || pw !== vdoRoomPassword;
    vdoRoom = room;
    vdoRoomPassword = pw;
    gmStreamId = gm ? (gm.streamId || '') : '';
    spotlightCharId = gm ? (gm.spotlightCharId || null) : null;
    // Peers, for the camera tiles and the Soigner target picker. Both are keyed by
    // charId: Soigner now targets the character, so every tab of the target applies
    // the HP change and none of them can be addressed after closing.
    peerCameras.clear();
    Object.keys(knownPlayers).forEach(k => delete knownPlayers[k]);
    byId.forEach((d, charId) => {
        if (d.role !== 'player' || charId.startsWith('gm-') || charId === currentCharId) return;
        knownPlayers[charId] = { name: d.name };
        if (d.streamId) peerCameras.set(charId, { name: d.name || charId, streamId: d.streamId, hp: d.hp, maxHP: d.maxHP });
    });
    // Every stream seen once in this campaign, for the overlay editor's camera picker
    // (it has no presence of its own). Stream ids are derived from stable UUIDs.
    try {
        const seen = JSON.parse(localStorage.getItem(charKey('streams')) || '{}');
        if (gmStreamId) seen[gmStreamId] = 'MJ';
        peerCameras.forEach(p => { seen[p.streamId] = p.name; });
        localStorage.setItem(charKey('streams'), JSON.stringify(seen));
    } catch (_) {}
    try {
        const seen = JSON.parse(localStorage.getItem(charKey('players')) || '{}');
        Object.entries(knownPlayers).forEach(([id, p]) => { seen[id] = p.name || seen[id] || ''; });
        localStorage.setItem(charKey('players'), JSON.stringify(seen));
    } catch (_) {}
    // Everything the camera layer depends on arrives here and nowhere else, so this
    // is the log that says whether the session even has a picture to render: no room
    // (none on the campaign, and no GM to give one) ⇒ nothing is published by
    // anybody, and every downstream "black tile" question is answered already.
    camLog('[VDO] presence applied |', members?.length ?? 0, 'members →', byId.size, 'participants |',
        'GM:', gm ? 'present' : 'absent (room from the campaign)',
        '| room:', vdoRoom || '(none)', vdoRoomPassword ? '(password set)' : '(no password)',
        '| roomChanged:', roomChanged,
        '| MJ streamId:', gmStreamId || '(none — MJ not publishing)',
        '| spotlight:', spotlightCharId || '(none)',
        '| peers publishing:', [...peerCameras].map(([id, p]) => `${p.name}=${p.streamId}`).join(', ') || '(none)');
    // The room is what decides whether we publish at all, so a change to it changes
    // the stream ID we advertise — say so now rather than leaving receivers to guess.
    if (roomChanged) { cam.syncPushFrame(); sendPresence(); }
    chat.renderContacts();   // the contact list is the roster
    updateCamerasTabVisibility();   // → renderPresenceUI + renderCamerasTab
}

// One command that prints the whole camera path for this tab: our own publishing
// state (cam.diag), what the GM told us, who else is publishing, and what is
// actually rendered right now with the URL of every tile. Type ariaCamDiag() in the
// console — this is the thing to paste into a bug report.
window.ariaCamDiag = function () {
    const tiles = [...document.querySelectorAll('#cameras-grid .camera-cell')].map(c => ({
        self: !!c.dataset.self, sid: cellSid(c),
        src: (c.querySelector('iframe')?.src || '(none)').replace(/([?&]password=)[^&]*/, '$1***'),
    }));
    const rail = [...document.querySelectorAll('#presence-rail-grid .pr-tile')].map(t => ({
        label: t._label?.textContent,
        src: (t._frame?.src || '(none)').replace(/([?&]password=)[^&]*/, '$1***'),
    }));
    ariaCamLog(true);   // the pushStats reply below arrives async, on camLog
    console.log('[VDO] ── camera diagnostic ─────────────────────────────');
    console.log('[VDO] me:', cam.diag());
    console.log('[VDO] session: room=', vdoRoom || '(none)', '| MJ stream=', gmStreamId || '(none)',
        '| spotlight=', spotlightCharId || '(none)', '| ably=', ablyPresence ? 'connected' : 'NOT CONNECTED',
        '| campaignKey=', character.campaignKey || '(EMPTY — this character is on the global channels, it will never see a GM on a join code)');
    console.log('[VDO] peers:', [...peerCameras].map(([id, p]) => `${p.name} → ${p.streamId}`));
    console.log('[VDO] Caméras tab:', camerasAvailable() ? 'available' : 'hidden (no room)',
        '| pane open:', openPanes.includes('tab-cameras'), '| mode:', presenceMode);
    console.log('[VDO] grid tiles:', tiles);
    console.log('[VDO] rail tiles:', rail);
    cam.pushStats();
    return 'see console — cam.pushStats() reply arrives in a moment';
};
// Update the Ably status dot and text labels in the topbar and config modal.
function setAblyStatus(ok) {
    // classList (not className=) so extra classes like .tb-conn-dot on the topbar dot survive.
    ['ably-dot', 'cfg-ably-dot2'].forEach(id => { const node = document.getElementById(id); if (node) { node.classList.add('status-dot'); node.classList.remove('connected', 'error'); node.classList.add(ok ? 'connected' : 'error'); } });
    ['ably-status', 'cfg-ably-status2'].forEach(id => { const node = document.getElementById(id); if (node) node.textContent = ok ? 'Ably connecté' : 'Ably erreur'; });
}

window.addEventListener('storage', e => {
    if (e.key === 'aria-config') {
        const newCfg = JSON.parse(e.newValue || '{}');
        config = { ...config, ...newCfg };
        return;
    }
    // Another tab of this browser (the Fiche page) saved the sheet: adopt it, or our
    // next save pushes the stale copy back over it.
    // shortcut: a Fiche edit made on another device is still overwritten by an open panel; needs a version check on characters.
    if (e.key === 'aria-characters' && currentCharId && character) {
        const { id, ...fresh } = getCharacters().find(c => c.id === currentCharId) || {};
        if (id && JSON.stringify(fresh) !== JSON.stringify(character)) { character = fresh; renderAll(); schedulePresence(); }
        return;
    }
    // Keep every tab of this character agreeing on the kill switch — see
    // cam.syncFromStorage(), which re-renders and republishes presence when it moved.
    cam.syncFromStorage(e);
});
// Populate the config modal inputs from the current config and character.
function loadConfigInputs() {
    const idEl = document.getElementById('cfg-identity-display');
    if (idEl) idEl.textContent = character.name || '—';
    document.getElementById('cfg-campaign-key').value = character.campaignKey || '';
}
// Save config modal changes to localStorage. Reconnects Ably only on a campaign
// switch (or when the connection is gone) — see below.
function saveConfig() {
    const newCampaignKey = document.getElementById('cfg-campaign-key').value.trim().toUpperCase();
    // Editing the join code re-subscribes every channel onto another campaign's
    // suffix (campaignChannel() reads character.campaignKey), so it is a campaign
    // switch and needs the same teardown switchCharacter does — otherwise the push
    // iframe goes on broadcasting the webcam into the room of the campaign just left
    // and the old table's peer tiles stay live. Leaving the old campaign's presence
    // set is handled by closing the old connection.
    const campaignChanged = newCampaignKey !== (character.campaignKey || '');
    character.campaignKey = newCampaignKey;
    saveCurrentCharacter();
    // The Ably connection is only torn down when the campaign changed. It used to be
    // closed unconditionally, which left the presence set: every peer saw us leave and
    // rebuilt our tile, and this tab rebuilt its whole grid from an empty set — one
    // "Reconnecter" and the table's cameras all restarted. Nothing else in this modal
    // touches the connection (the Ably key comes from index.html). Reconnecting is
    // still the fallback when the connection is actually gone.
    if (campaignChanged) {
        // Close before reinit — nulling the refs without closing leaves the old
        // WebSocket subscribed, duplicating every incoming message. The close is also
        // what leaves the old campaign's presence set, so there is nothing to publish
        // first and nothing to await before closing.
        if (ablyInstance) { try { ablyInstance.close(); } catch (_) {} }
        ablyRolls = null; ablyRollsHidden = null; ablyCards = null; ablyDamage = null; ablyMusic = null; ablyInstance = null;
        ablyPresence = null; presenceEntered = false;
        resetCameraState();
        chat.reset();   // the threads belong to the campaign just left
        // Soigner targets are campaign-scoped too; the new campaign's presence set
        // repopulates the picker.
        Object.keys(knownPlayers).forEach(k => delete knownPlayers[k]);
    }
    if (!ablyInstance) initAbly();
}

// ═══════════════════════════════════════════
//  CHARACTER EDITOR
// ═══════════════════════════════════════════
// Populate all character editor form inputs from the current character object.
function renderEditorForm() {
    document.getElementById('ed-name').value = character.name;
    document.getElementById('ed-class').value = character.class || '';
    const attrsBlock = document.getElementById('cs-attrs-block');
    if (attrsBlock) {
        attrsBlock.querySelectorAll('.cs-attr:not(.cs-attr-pv)').forEach(node => {
            node.style.display = character.ariaType === 'contemporary' ? 'none' : '';
        });
    }
    if (character.ariaType !== 'contemporary') {
        document.getElementById('ed-for').value = character.stats.FOR ?? 0;
        document.getElementById('ed-dex').value = character.stats.DEX ?? 0;
        document.getElementById('ed-end').value = character.stats.END ?? 0;
        document.getElementById('ed-int').value = character.stats.INT ?? 0;
        document.getElementById('ed-cha').value = character.stats.CHA ?? 0;
    }
    document.getElementById('ed-pv').value = character.stats.PV ?? 0;
    const p = character.physical || {};
    document.getElementById('ed-age').value = p.age || '';
    document.getElementById('ed-taille').value = p.taille || '';
    document.getElementById('ed-poids').value = p.poids || '';
    document.getElementById('ed-yeux').value = p.yeux || '';
    document.getElementById('ed-cheveux').value = p.cheveux || '';
    document.getElementById('ed-signes').value = p.signes || '';
    document.getElementById('ed-histoire').value = p.histoire || '';
    const prot = character.protection || {};
    document.getElementById('ed-prot-nom').value = prot.nom || '';
    document.getElementById('ed-prot-val').value = prot.valeur || 0;
    renderWeaponsEditor();
    renderInventoryEditor();
    renderSkillsEditor();
    renderSpecialsEditor();
}
// Render the weapons editor list with name, damage, and favourite star toggle.
function renderWeaponsEditor() {
    const list = document.getElementById('weapons-editor-list');
    if (!list) return;
    list.innerHTML = '';
    (character.weapons || []).forEach((w, i) => {
        const row = document.createElement('div');
        row.className = 'weap-row';
        fill(row,
            el('input', { className: 'editor-input', value: w.nom, placeholder: "Nom de l'arme",
                oninput: e => { character.weapons[i].nom = e.target.value; renderCombatSidebar(); } }),
            el('input', { className: 'editor-input weap-dmg', value: w.degats, placeholder: 'ex: 2d6+2',
                oninput: e => { character.weapons[i].degats = e.target.value; renderCombatSidebar(); } }),
            el('button', { className: 'weap-fav-btn' + (w.favourite ? ' active' : ''), textContent: '★',
                title: 'Équipée (affichée dans la barre de combat)', onclick: () => toggleWeaponFavourite(i) }),
            el('button', { className: 'del-btn', textContent: '✕', onclick: () => removeWeapon(i) }));
        list.appendChild(row);
    });
}
// Add a new empty weapon slot and re-render the weapons editor.
function addWeapon() {
    if (!character.weapons) character.weapons = [];
    character.weapons.push({ nom: '', degats: '', favourite: false });
    commitCharacter({ editors: true });
}
// Remove a weapon by index and re-render the editor and combat sidebar.
function removeWeapon(i) {
    character.weapons.splice(i, 1);
    commitCharacter({ editors: true });
}
// Toggle a weapon's equipped (favourite) status and refresh both editor and combat sidebar.
function toggleWeaponFavourite(i) {
    character.weapons[i].favourite = !character.weapons[i].favourite;
    commitCharacter({ editors: true });
}
// Render the money editor fields based on character type (ancient coins vs. contemporary francs).
function renderMoneyEditor() {
    const node = document.getElementById('inv-money-editor');
    if (!node) return;
    const m = character.money || {};
    // Each denomination is its own box: label on the left, − value + on the right (value editable).
    const coinBox = (key, label, color) => el('div', { className: 'money-box' },
        el('span', { className: 'money-box-label', textContent: label },
            color && el('span', { className: 'money-box-dot', style: { color }, textContent: '●' })),
        el('div', { className: 'money-box-ctrl' },
            el('button', { className: 'qty-btn', textContent: '−', onclick: () => bumpMoney(key, -1) }),
            el('input', { className: 'money-box-input', type: 'text', inputMode: 'numeric', value: m[key] ?? 0,
                oninput: e => updateMoney(key, e.target.value) }),
            el('button', { className: 'qty-btn', textContent: '+', onclick: () => bumpMoney(key, 1) })));
    fill(node, el('div', { className: 'inv-money-grid' },
        character.ariaType === 'contemporary'
            ? coinBox('francs', 'Francs', '')
            : STASH_COINS.ancient.map(c => coinBox(c.key, c.label, c.color))));
}
// Update a single money denomination value (from the editable field).
function updateMoney(key, val) {
    if (!character.money) {
        character.money = character.ariaType === 'contemporary'
            ? { francs: 0 }
            : { couronne: 0, orbe: 0, sceptre: 0, sou: 0 };
    }
    character.money[key] = parseInt(val.replace(/[^0-9]/g, '')) || 0;
    commitCharacter();   // typed into the money field — leave the editors alone
}
// Increment/decrement a money denomination via the +/- buttons.
function bumpMoney(key, delta) {
    if (!character.money) {
        character.money = character.ariaType === 'contemporary'
            ? { francs: 0 }
            : { couronne: 0, orbe: 0, sceptre: 0, sou: 0 };
    }
    character.money[key] = Math.max(0, (character.money[key] || 0) + delta);
    commitCharacter({ editors: true });
}
// Render the inventory editor list (the empty vials live in the Alchimie tab).
function renderInventoryEditor() {
    renderMoneyEditor();
    const list = document.getElementById('inv-editor-list');
    if (!list) return;
    list.innerHTML = '';
    // Name stays editable; quantity is adjusted only via the +/- buttons.
    // With a Coffre shared, each row gets « Déposer »: one unit into the chosen chest.
    const move = tableStashes.length > 0;
    document.getElementById('tab-inventory')?.classList.toggle('inv-has-move', move);
    fill(list, (character.inventory || []).map((it, i) => el('div', { className: 'inv-row' },
        el('input', { className: 'inv-name-input', value: it.name || '', placeholder: "Nom de l'objet",
            oninput: e => { character.inventory[i].name = e.target.value; } }),
        qtyCtrl(it.qty ?? 1, () => bumpInventoryQty(i, -1), () => bumpInventoryQty(i, 1)),
        el('div', { className: 'inv-row-acts' },
            move && depositControl(it),
            el('button', { className: 'del-btn', textContent: '✕', onclick: () => removeInventoryRow(i) })))));
    renderTableStashes();
}
// « Déposer »: a button with one Coffre, a list to pick from with several.
function depositControl(it) {
    const off = !(it.qty > 0) || !String(it.name || '').trim();
    if (tableStashes.length === 1) {
        const s = tableStashes[0];
        return el('button', { className: 'stash-take', textContent: 'Déposer', disabled: off,
            title: `Déposer 1 dans « ${s.name || 'Coffre'} »`, onclick: () => depositToStash(it, s.id) });
    }
    const pick = el('select', { className: 'stash-deposit', disabled: off, title: 'Déposer 1 dans un coffre',
        onchange: e => { const id = e.target.value; e.target.value = ''; if (id) depositToStash(it, id); } },
        el('option', { value: '', textContent: 'Déposer…' }),
        tableStashes.map(s => el('option', { value: s.id, textContent: s.name || 'Coffre' })));
    return pick;
}

// ── COFFRES ──────────────────────────────────
// The campaign's shared Coffres, under the personal inventory (see the Coffres note
// in aria-shared.js). Read through stash_list(), changed through stash_op(), GM
// online or not; `stash-changed` tells the rest of the table.
let _stashLoadTimer = null;
function loadTableStashes() {
    clearTimeout(_stashLoadTimer);
    _stashLoadTimer = setTimeout(async () => {
        const charId = currentCharId;
        if (!charId || !_supabaseReady()) return;
        const { ok, data } = await sbRpc('stash_list', { p_char: charId });
        if (!ok || charId !== currentCharId) return;
        const old = new Map(tableStashes.map(s => [s.id, s]));
        tableStashes = (Array.isArray(data) ? data : []).filter(r => r && _isIdToken(r.id)).slice(0, 30).map(r => {
            // a stash with an op of ours in flight keeps what we show until the answer
            const s = stashBusy(r.id) && old.get(r.id) || { id: r.id };
            s.name = String(r.name || 'Coffre').slice(0, 80);
            s.visible = true;
            if (!stashBusy(r.id)) stashTakeContents(s, r);
            return s;
        });
        _storeTableStashes();
        renderInventoryEditor();
    }, 200);
}
function _storeTableStashes() { if (currentCharId) localStorage.setItem(charKey('stashes'), JSON.stringify(tableStashes)); }
// Send one op; told to the table when the server took it, reloaded when refused.
async function tableStashOp(op) {
    const ok = await sendStashOp(() => tableStashes, op, character?.ariaType,
        { charId: currentCharId, onChange: () => { _storeTableStashes(); renderTableStashes(); } });
    if (ok) ablyDamage?.publish('stash-changed', {}); else loadTableStashes();
    return ok;
}
function renderTableStashes() {
    const wrap = document.getElementById('inv-stashes-wrap');
    if (!wrap) return;
    wrap.style.display = tableStashes.length ? '' : 'none';
    renderStashList(document.getElementById('inv-stashes'), tableStashes, character?.ariaType, tableStashOp,
        { readOnly: !_supabaseReady(), onTake: takeFromStash });
}
// Moving between one's own inventory and a Coffre: the inventory side changes first
// (a second click cannot spend the same unit twice) and is put back when refused.
async function depositToStash(it, stashId) {
    const name = String(it.name || '').trim();
    if (!name || !(it.qty > 0)) return;
    it.qty--;
    commitCharacter({ editors: true });
    if (await tableStashOp({ stash: stashId, t: 'item-add', name, qty: 1 })) return;
    _inventoryAdd(name, 1);
    showToast('gm-dmg-toast', 'Dépôt impossible — coffre plus partagé ?');
}
async function takeFromStash(item) {
    const s = tableStashes.find(x => (x.items || []).includes(item));
    if (!s || !(item.qty > 0)) return;
    const name = item.name;
    if (!await tableStashOp({ stash: s.id, t: 'item-qty', item: item.id, d: -1 })) {
        showToast('gm-dmg-toast', 'Déjà pris par quelqu’un d’autre');
        return;
    }
    _inventoryAdd(name, 1);
}
// Add to the personal inventory, on the row of that name (any case) when there is one.
function _inventoryAdd(name, qty) {
    character.inventory ||= [];
    const row = character.inventory.find(i => String(i.name || '').trim().toLowerCase() === name.toLowerCase());
    if (row) row.qty = (row.qty || 0) + qty;
    else character.inventory.push({ name, qty });
    commitCharacter({ editors: true });
}
// Adjust an inventory item's quantity via the +/- buttons (min 0).
function bumpInventoryQty(i, delta) {
    if (!character.inventory[i]) return;
    character.inventory[i].qty = Math.max(0, (character.inventory[i].qty || 0) + delta);
    commitCharacter({ editors: true });
}
// Add a new empty inventory item and refresh the editor and sidebar.
function addInventoryRow() { character.inventory.push({ name: '', qty: 1 }); commitCharacter({ editors: true }); }
// Remove an inventory item by index and refresh the editor and sidebar.
function removeInventoryRow(i) { character.inventory.splice(i, 1); commitCharacter({ editors: true }); }

// ── POTIONS ──────────────────────────────────
// Render the alchemy tab: vials counter, known recipes, and crafted potions stock.
function renderPotions() {
    const container = document.getElementById('potion-list');
    const empty = document.getElementById('alchemy-empty');
    if (!container) return;
    const recipes = character.potionRecipes || [];
    const potions = character.potions || [];
    const vials = character.vials ?? 0;

    container.innerHTML = '';
    // Empty vials sit here, next to the « Créer » buttons that spend them.
    container.appendChild(el('div', { className: 'inv-row inv-row-vials' },
        el('span', { className: 'inv-vials-name', textContent: 'Fioles vides' }),
        qtyCtrl(vials, () => changeVials(-1), () => changeVials(1), vials <= 0),
        el('span')));

    // Recipes section — card grid (design frame 09)
    if (recipes.length) {
        const hdr = document.createElement('div');
        hdr.className = 'alchemy-section-hdr';
        hdr.textContent = 'Recettes connues';
        container.appendChild(hdr);
        const grid = document.createElement('div');
        grid.className = 'potion-grid';
        recipes.forEach((r, i) => {
            const chance = rollThreshold(r.successChance || 0);
            const meta = [r.ingredients || '', r.desc || ''].filter(Boolean).join(' — ');
            grid.append(el('div', { className: 'potion-card' },
                el('div', { className: 'potion-card-top' },
                    el('span', { className: 'potion-card-name', textContent: r.name })),
                el('div', { className: 'potion-card-desc', textContent: meta || '\u00a0' }),
                el('div', { className: 'potion-card-foot' },
                    el('span', { className: 'potion-card-chance', textContent: `Succès ${chance}%` }),
                    el('button', { className: 'potion-card-action', textContent: 'Créer →',
                        disabled: vials <= 0 || isRolling, onclick: () => craftPotion(i) }))));
        });
        container.appendChild(grid);
    }

    // Crafted potions section — card grid
    const stock = potions.filter(p => p.name);
    if (stock.length) {
        const hdr = document.createElement('div');
        hdr.className = 'alchemy-section-hdr';
        hdr.textContent = 'Potions en stock';
        container.appendChild(hdr);
        const grid = document.createElement('div');
        grid.className = 'potion-grid';
        potions.forEach((p, i) => {
            if (!p.name) return;
            grid.append(el('div', { className: 'potion-card' + (!p.qty ? ' depleted' : '') },
                el('div', { className: 'potion-card-top' },
                    el('span', { className: 'potion-card-name', textContent: p.name }),
                    el('span', { className: 'potion-card-qty' + (!p.qty ? ' depleted' : ''), textContent: `×${p.qty ?? 0}` })),
                el('div', { className: 'potion-card-desc', textContent: p.desc || '\u00a0' }),
                el('div', { className: 'potion-card-foot' },
                    el('button', { className: 'potion-card-del', title: 'Retirer', textContent: '✕', onclick: () => removePotion(i) }),
                    el('button', { className: 'potion-card-action use', textContent: 'Utiliser →',
                        disabled: !p.qty, onclick: () => usePotion(i) }))));
        });
        container.appendChild(grid);
    }

    const hasContent = recipes.length > 0 || stock.length > 0;
    if (empty) empty.style.display = hasContent ? 'none' : '';

    // Identified substances: the player's own list, form is static in the HTML so a
    // re-render never eats what is being typed.
    fill(document.getElementById('substance-list'), (character.substances || []).map((s, i) =>
        el('div', { className: 'potion-card' },
            el('div', { className: 'potion-card-top' },
                el('span', { className: 'potion-card-name', textContent: s.name })),
            el('div', { className: 'potion-card-desc', textContent: s.note || ' ' }),
            el('div', { className: 'potion-card-foot' },
                el('button', { className: 'potion-card-del', title: 'Retirer', textContent: '✕', onclick: () => removeSubstance(i) })))));
}

function addSubstance() {
    const nameEl = document.getElementById('sub-name');
    const noteEl = document.getElementById('sub-note');
    const name = nameEl.value.trim();
    if (!name) return;
    (character.substances ||= []).push({ name, note: noteEl.value.trim() });
    nameEl.value = noteEl.value = '';
    commitCharacter({ editors: true });
}
function removeSubstance(i) {
    character.substances.splice(i, 1);
    commitCharacter({ editors: true });
}


// Increment or decrement the vials counter and update all related views.
function changeVials(delta) {
    character.vials = Math.max(0, (character.vials ?? 0) + delta);
    commitCharacter({ editors: true });
}
// Toggle the custom potion add form visibility.
function toggleCustomPotionForm() {
    const form = document.getElementById('custom-potion-form');
    if (!form) return;
    form.style.display = form.style.display === 'none' ? '' : 'none';
}
// Add a custom (non-recipe) potion to stock from the form inputs.
function addCustomPotion() {
    const name = (document.getElementById('cpf-name')?.value || '').trim();
    if (!name) return;
    const desc = (document.getElementById('cpf-desc')?.value || '').trim();
    if (!character.potions) character.potions = [];
    const existing = character.potions.find(p => p.name === name && !p.recipeId);
    if (existing) { existing.qty = (existing.qty || 0) + 1; }
    else { character.potions.push({ name, desc, qty: 1 }); }
    document.getElementById('cpf-name').value = '';
    document.getElementById('cpf-desc').value = '';
    saveCurrentCharacter();
    renderPotions();
    sendPresence();
}
// Spend a vial and trigger a craft skill roll for the given recipe index.
function craftPotion(recipeIdx) {
    if ((character.vials ?? 0) <= 0 || isRolling) return;
    const recipe = (character.potionRecipes || [])[recipeIdx];
    if (!recipe) return;
    character.vials = (character.vials ?? 0) - 1;
    saveCurrentCharacter();
    // Store the recipe id, not the index — a potion-revoke arriving before the
    // roll resolves would shift indexes and credit the wrong recipe.
    pendingCraft = recipe.id;
    doRoll(recipe.name, recipe.successChance || 0);
}
// Apply the craft roll result: add to the alchemy stock on success (not the inventory), show a toast.
function applyCraft(success, recipeId) {
    const charAtRoll = currentCharId; // bail if the user switches characters mid-delay
    setTimeout(() => {
        if (currentCharId !== charAtRoll) return;
        const recipe = (character.potionRecipes || []).find(r => r.id === recipeId);
        if (!recipe) return;
        if (success) {
            if (!character.potions) character.potions = [];
            const existing = character.potions.find(p => p.recipeId === recipe.id);
            if (existing) {
                existing.qty = (existing.qty || 0) + 1;
            } else {
                character.potions.push({ recipeId: recipe.id, name: recipe.name, qty: 1 });
            }
            showToast('gm-heal-toast', `${recipe.name} créée avec succès !`);
        } else {
            showToast('gm-dmg-toast', `Création échouée — fiole brisée`);
        }
        saveCurrentCharacter();
        renderPotions();
        renderInventoryEditor();
        sendPresence();
    }, 1500);
}
// Remove a crafted potion from stock by index.
function removePotion(i) {
    if (!character.potions) return;
    character.potions.splice(i, 1);
    saveCurrentCharacter();
    renderPotions();
}
// Consume one unit of a potion and show a toast.
function usePotion(i) {
    const p = character.potions[i];
    if (!p || !p.qty) return;
    p.qty--;
    saveCurrentCharacter();
    renderPotions();
    renderInventoryEditor();
    showToast('gm-heal-toast', `${p.name || 'Potion'} utilisée${p.qty > 0 ? ` (×${p.qty} restante${p.qty > 1 ? 's' : ''})` : ' — épuisée'}`);
}
// Render the skills percentage editor list, sorted alphabetically.
function renderSkillsEditor() {
    const list = document.getElementById('skills-editor-list');
    if (!list) return;
    list.innerHTML = '';
    (character.skills || []).map((sk, i) => ({ sk, i }))
        .sort((a, b) => a.sk.name.localeCompare(b.sk.name, 'fr'))
        .forEach(({ sk, i }) => {
            const row = document.createElement('div');
            row.className = 'skill-editor-row';
            fill(row,
                el('span', { className: 'sname', textContent: sk.name }),
                el('input', { className: 'spct', type: 'text', inputMode: 'numeric', value: sk.pct, title: 'Seuil de base (%)',
                    oninput: e => { e.target.value = e.target.value.replace(/[^0-9]/g, ''); character.skills[i].pct = +e.target.value || 0; } }),
                el('input', { className: 'smod', type: 'text', inputMode: 'numeric', value: sk.bonus ? sk.bonus : '',
                    placeholder: 'mod', title: 'Modificateur permanent (±)',
                    oninput: e => { e.target.value = e.target.value.replace(/[^0-9-]/g, '').replace(/(?!^)-/g, ''); character.skills[i].bonus = parseInt(e.target.value) || 0; } }));
            list.appendChild(row);
        });
}
// Render the special skills editor list with name, percentage, and description inputs.
function renderSpecialsEditor() {
    const list = document.getElementById('specials-editor-list');
    if (!list) return;
    list.innerHTML = '';
    (character.specials || []).forEach((sp, i) => {
        const row = document.createElement('div');
        row.className = 'specials-row';
        fill(row,
            el('input', { value: sp.name || '', placeholder: 'Nom',
                oninput: e => { character.specials[i].name = e.target.value; } }),
            el('input', { type: 'text', inputMode: 'numeric', value: sp.pct || 0,
                oninput: e => { e.target.value = e.target.value.replace(/[^0-9]/g, ''); character.specials[i].pct = +e.target.value || 0; } }),
            el('input', { type: 'text', inputMode: 'numeric', value: sp.bonus ? sp.bonus : '', placeholder: 'mod',
                title: 'Modificateur permanent (±)',
                oninput: e => { e.target.value = e.target.value.replace(/[^0-9-]/g, '').replace(/(?!^)-/g, ''); character.specials[i].bonus = parseInt(e.target.value) || 0; } }),
            el('input', { value: sp.desc || '', placeholder: 'Description',
                oninput: e => { character.specials[i].desc = e.target.value; } }),
            el('button', { className: 'del-btn', textContent: '✕', onclick: () => removeSpecial(i) }));
        list.appendChild(row);
    });
}
// Add a new empty special skill entry and re-render.
function addSpecialRow() { character.specials.push({ name: '', desc: '', pct: 0 }); commitCharacter({ editors: true }); }
// Remove a special skill by index and re-render.
function removeSpecial(i) { character.specials.splice(i, 1); commitCharacter({ editors: true }); }
// Read all character editor form inputs back into the character object.
function readEditorInputs() {
    character.name = document.getElementById('ed-name').value.trim();
    character.class = document.getElementById('ed-class').value.trim();
    if (character.ariaType !== 'contemporary') {
        character.stats.FOR = +document.getElementById('ed-for').value;
        character.stats.DEX = +document.getElementById('ed-dex').value;
        character.stats.END = +document.getElementById('ed-end').value;
        character.stats.INT = +document.getElementById('ed-int').value;
        character.stats.CHA = +document.getElementById('ed-cha').value;
    }
    character.stats.PV = +document.getElementById('ed-pv').value;
    // spread: the Fiche keeps level / origine / personnalite / portrait / backdrop here too
    character.physical = {
        ...character.physical,
        age: document.getElementById('ed-age').value.trim(),
        taille: document.getElementById('ed-taille').value.trim(),
        poids: document.getElementById('ed-poids').value.trim(),
        yeux: document.getElementById('ed-yeux').value.trim(),
        cheveux: document.getElementById('ed-cheveux').value.trim(),
        signes: document.getElementById('ed-signes').value.trim(),
        histoire: document.getElementById('ed-histoire').value.trim(),
    };
    character.protection = { ...character.protection, nom: document.getElementById('ed-prot-nom').value.trim(), valeur: +document.getElementById('ed-prot-val').value || 0 };
}

let autoSaveTimer = null;
// Debounce an auto-save of the character after 700ms of inactivity.
function scheduleAutoSave() {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(autoSaveChar, 700);
}
// Auto-save: read editor inputs, adjust HP if max PV changed, and refresh the UI.
function autoSaveChar() {
    if (!document.getElementById('tab-char')?.classList.contains('active')) {
        saveCurrentCharacter();
        return;
    }
    initCurrentHP();
    const oldMax = character.stats.PV;
    readEditorInputs();
    const newMax = character.stats.PV;
    if (newMax !== oldMax) {
        if (newMax > oldMax) {
            currentHP = Math.min(newMax, currentHP + (newMax - oldMax));
        } else {
            currentHP = Math.min(currentHP, newMax);
        }
        localStorage.setItem(hpKey(), currentHP);
    }
    // Derived views only — the caret is in an editor field right now. That rule used
    // to be an inlined list of renderers here; it is commitCharacter's default.
    commitCharacter();
    sendPresence();   // immediate, rather than the 250ms debounce saveCurrentCharacter arms
    flashSaveStatus();
}
let saveStatusTimer = null;
// Briefly flash the "saved" status indicator in the character editor.
function flashSaveStatus() {
    const node = document.getElementById('cs-save-status');
    if (!node) return;
    node.classList.add('show');
    clearTimeout(saveStatusTimer);
    saveStatusTimer = setTimeout(() => node.classList.remove('show'), 2000);
}

// ═══════════════════════════════════════════
//  CARD SYSTEM
// ═══════════════════════════════════════════
// The engine is makeDeck() in aria-shared.js. The player's deck is the shared one:
// persisted per character and mirrored to the table over Ably.
const deck = makeDeck({
    persist: saveCardState,
    publish: (type, extra) => {
        publishCard(type, { ...extra, playerName: character.name });
        if (type === 'draw') rollRow?.push({ kind: 'card', char: character.name, cardId: extra.cardId, mine: true });
    },
    fly: animateFly,
    announce: async remainingOnly => {
        const flash = document.getElementById('reshuffle-flash');
        document.getElementById('reshuffle-msg').textContent = remainingOnly ? '↺ Restant mélangé' : '↺ Mélangé';
        flash.classList.add('show');
        await delay(900);
        flash.classList.remove('show');
    },
});

// Persist the deck state and schedule the Supabase state sync.
function saveCardState() {
    localStorage.setItem(cardKey(), JSON.stringify(deck.state()));
    debouncedSyncState();
}

// Animate a card flying from the deck position to the stage area.
async function animateFly() {
    const stage = document.querySelector('.card-stage');
    const wrap = document.getElementById('deck-wrap');
    const flyEl = document.getElementById('fly-card');
    const deckRect = wrap.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    const cw = deckRect.width, ch = deckRect.height, sx = deckRect.left, sy = deckRect.top;
    const ex = stageRect.left + (stageRect.width - cw) / 2, ey = stageRect.top + (stageRect.height - ch) / 2;
    const mx = (sx + ex) / 2, my = Math.min(sy, ey) - 30;
    flyEl.style.cssText = `left:${sx}px;top:${sy}px;width:${cw}px;height:${ch}px;opacity:1;`;
    flyEl.style.setProperty('--fly-x0', '0px'); flyEl.style.setProperty('--fly-y0', '0px');
    flyEl.style.setProperty('--fly-xm', `${mx - sx}px`); flyEl.style.setProperty('--fly-ym', `${my - sy}px`);
    flyEl.style.setProperty('--fly-x1', `${ex - sx}px`); flyEl.style.setProperty('--fly-y1', `${ey - sy}px`);
    flyEl.classList.remove('flying'); flyEl.getBoundingClientRect(); flyEl.classList.add('flying');
    await delay(430); flyEl.classList.remove('flying'); flyEl.style.opacity = '0';
}

// ═══════════════════════════════════════════
//  PLAYER FILES
// ═══════════════════════════════════════════

// The preview modal for a GM-granted file. Same engine as the GM's, which reaches
// the identical markup through the 'gm-' id prefix.
const fileViewer = makeFileViewer({ files: () => playerFiles });

// Render the GM-granted files list in the Fichiers tab.
function renderPlayerFiles() {
    const list = document.getElementById('player-files-list');
    const empty = document.getElementById('player-files-empty');
    if (!list) return;
    list.innerHTML = '';
    if (!playerFiles.length) {
        if (empty) empty.style.display = '';
        return;
    }
    if (empty) empty.style.display = 'none';
    // Files are granted by the GM over Ably — name and id are remote strings.
    playerFiles.forEach(f => {
        list.append(el('div', { className: 'player-file-row' },
            el('div', { className: 'pf-icon', textContent: fileIcon(f.type) }),
            el('div', { className: 'pf-name', textContent: f.name }),
            el('button', { className: 'pf-open-btn', textContent: 'Ouvrir', onclick: () => fileViewer.open(f.id) })));
    });
}

// ═══════════════════════════════════════════
//  CARTE
// ═══════════════════════════════════════════

// The POIs this character may see. One definition, shared with the GM tab and both
// overlays — see visiblePois() in aria-supabase.js.
function _mapVisible() { return visiblePois(mapState, currentCharId); }

// Tokens standing on one POI, as { charId, name, isMe }. Other players' tokens fall out
// for free: we only render POIs we know, so a player standing somewhere we don't know has
// nowhere to be drawn.
function _mapTokensAt(poiId) {
    const pos = mapState?.positions || {};
    return Object.keys(pos)
        .filter(cid => pos[cid] === poiId)
        .map(cid => ({ charId: cid, name: cid === currentCharId ? 'Vous' : (mapState.players?.[cid] || '?'),
                       isMe: cid === currentCharId }));
}

// Ask the GM to move our token onto a POI. No GM in the presence set ⇒ no request:
// publishing anyway would leave the button stuck on "sent" waiting for an answer
// nobody received. There is no acceptance message — a `state` with our token on
// this POI clears mapPendingPoiId (see the `state` subscriber above); only a
// refusal needs to be told to us.
function requestMove(poiId) {
    if (!ablyMap || !gmOnline) return;
    mapPendingPoiId = poiId;
    mapDeniedPoiId = null;
    ablyMap.publish('move-request', { charId: currentCharId, charName: character.name || '', poiId });
    renderMapTab();
}

let _mapNoteTimer = null;
// Auto-save a map note. localStorage is the runtime truth; character_state is the
// persistence layer, reached through the same debounced state sync as HP and tabs.
function saveMapNote(poiId, text) {
    mapNotes[poiId] = text;
    localStorage.setItem(charKey('mapNotes'), JSON.stringify(mapNotes));
    clearTimeout(_mapNoteTimer);
    _mapNoteTimer = setTimeout(() => debouncedSyncState(), 500);
}

// The stage is mapView() (aria-shared.js), shared with the GM tab: the image and the open
// card survive a state arriving, which happens on every token move at the table.
function renderMapTab() {
    const stage = document.getElementById('map-stage');
    if (!stage) return;
    if (!mapState || !mapState.imageUrl) { mapView(stage, { empty: '' }); renderMapNotesDrawer(); return; }
    const visible = _mapVisible();
    const fog = fogZones(mapState, currentCharId);
    const sel = visible.find(p => p.id === mapSelectedPoiId) || null;
    // A tactical map is in image pixels (mapVB), with its grid; a world map in percentages.
    const grid = mapGrid(mapState);
    // The manual fog of a tactical map (phase 4): opaque here; visibleTokens() already
    // dropped what stands under it, our own token excepted.
    const darkness = mapFog({ kind: mapState.kind, fog: mapState.fogMask });
    // Dynamic lighting (phase 5): what our own tokens see; all dark while the walls load.
    const light = lightView(mapState, lightGeometry(mapLight(mapState), renderMapTab), currentCharId);
    const explored = exploreMemory(mapState, light, currentCharId);
    const seen = visibleTokens(mapState, currentCharId, light);
    mapView(stage, {
        imageUrl: mapState.imageUrl, alt: mapState.name || '', vb: mapVB(mapState), grid, fog: darkness, light, explored,
        title: mapState.name || '',
        kicker: mapTokenMove?.denied ? 'Déplacement refusé par le MJ'
              : mapTokenMove ? 'Déplacement demandé au MJ…'
              : (fog.length || darkness ? 'Exploration · brouillard actif' : 'Exploration')
              + (light ? (light.night ? ' · de nuit' : ' · éclairage dynamique') : '')
              + (grid ? ` · 1 case = ${String(grid.per).replace('.', ',')} ${grid.unit}` : ''),
        // Our own token can be dragged while the GM is there to receive it; the others are
        // only drawn. Names and HP come resolved in the state.
        tokens: seen.map(t => ({
            id: t.id, x: t.x, y: t.y, size: t.size, name: String(t.name || '?'),
            ini: String(t.name || '?').trim().charAt(0).toUpperCase(), hp: t.hp, markers: markerGlyphs(t.markers),
            cls: [t.kind === 'monstre' && 'monster', t.hp === 0 && 'dead', t.own === currentCharId && 'me'].filter(Boolean).join(' '),
            draggable: t.own === currentCharId && gmOnline })),
        center: (() => { const me = seen.find(t => t.own === currentCharId);
                         return me ? { x: +me.x, y: +me.y } : null; })(),
        follow: { on: mapFollow, toggle: () => mapFollow ? (mapFollow = false, renderMapTab()) : followGM() },
        ruler: grid ? { on: mapRuler, toggle: toggleMapRuler } : null,
        rulerCls: 'pj', tool: mapRuler ? 'ruler' : null,
        onRuler: pts => mapFx.ruler(pts),
        onPing: p => mapFx.ping(p, false),
        // A hand on the map (wheel, drag, a button) stops following the GM.
        onViewChange: (view, byUser) => { if (byUser && mapFollow) { mapFollow = false; renderMapTab(); } },
        onTokenDrop: (id, x, y) => {
            if (!ablyMap) return;
            ablyMap.publish('token-move', { tokenId: id, x, y });
            if (mapState.moves === 'validation') mapTokenMove = { tokenId: id, x, y };
            else {
                // Free map: move it here at once; the GM's next state confirms (or puts it
                // back, if the move was refused).
                const t = mapState.tokens.find(z => z.id === id);
                if (t) { t.x = x; t.y = y; }
                mapTokenMove = null;
            }
            renderMapTab();
        },
        zones: [visible.filter(p => (p.zone || []).length), fog],
        pins: visible.map(p => ({
            id: p.id, x: p.x, y: p.y, name: p.name,
            cls: 'discovered' + (p.id === mapSelectedPoiId ? ' selected' : ''),
            tokens: _mapTokensAt(p.id).map(t => ({ name: t.name, cls: t.isMe ? 'me' : '' })),
        })),
        card: sel && { key: sel.id, x: sel.x, y: sel.y,
                       create: () => el('div', { className: 'map-poi-card' }),
                       update: node => fill(node, ..._poiCardPlayer(sel)) },
        onPinDown: (e, id) => {
            mapSelectedPoiId = mapSelectedPoiId === id ? null : id;
            renderMapTab();
            // The card reads, the drawer writes: clicking a pin unfolds the drawer and
            // puts the caret on that POI's row.
            // After the mousedown that follows this pointerdown: clicking the pin (not
            // focusable) would otherwise blur the field we just focused.
            const dr = document.getElementById('map-notes-drawer');
            if (dr && mapSelectedPoiId) requestAnimationFrame(() => {
                dr.open = true; document.getElementById('map-note-' + id)?.focus(); });
        },
        onBackground: () => { if (mapSelectedPoiId) { mapSelectedPoiId = null; renderMapTab(); } },
    });
    renderMapNotesDrawer();
}

// « Suivre le MJ »: back on (F or the chip), and straight to where the GM is looking.
function followGM() {
    mapFollow = true;
    renderMapTab();
    _applyGMView();
}
function _applyGMView() {
    if (!mapFollow || !mapGMView || !mapState?.imageUrl || mapGMView.mapId !== (mapState.mapId || '')) return;
    mapViewSetView(document.getElementById('map-stage'), mapGMView);
}
function toggleMapRuler() {
    if (!mapGrid(mapState)) return;
    mapRuler = !mapRuler;
    renderMapTab();
}

// The grouping view AND the only writing surface. One row per DISCOVERED POI: it is
// filtered by _mapVisible(), so if the GM takes a discovery back the note stays stored but
// leaves the list — otherwise the place's name would leak through its own note.
function renderMapNotesDrawer() {
    const list = document.getElementById('map-notes-list');
    const empty = document.getElementById('map-notes-empty');
    if (!list) return;
    const pois = _mapVisible();
    // The empty-state message lives as a sibling of #map-notes-list, not inside it —
    // reconcile() only tracks children it created itself (container._ariaKeyed), so a
    // message appended as a plain child via fill() was invisible to it: never in `seen`,
    // never removed, and every later row landed after it. Toggling a sibling keeps
    // reconcile() the sole owner of the list.
    if (empty) empty.style.display = pois.length ? 'none' : '';
    // Presence churn (an HP tick, a tab-config change, anyone's saveCurrentCharacter())
    // republishes the map constantly, and this drawer is the writing surface — it was
    // chosen for exactly this reason (spec decision 10). reconcile() keeps each row's
    // node identity, and the activeElement check below leaves an input the player is
    // typing in alone; without both, a rebuild-by-fill() reset the caret on every tick.
    reconcile(list, pois.map(p => [p.id, p]),
        (id, p) => el('div', { className: 'map-note-row' },
            el('span', { className: 'map-note-name' }),
            el('input', { className: 'map-note-input', id: 'map-note-' + p.id,
                placeholder: 'Ma note', oninput: e => saveMapNote(p.id, e.target.value) })),
        (node, p) => {
            node.querySelector('.map-note-name').textContent = p.name;
            const input = node.querySelector('.map-note-input');
            if (input !== document.activeElement) input.value = mapNotes[p.id] || '';
        });
}

// The floating card READS; the drawer writes. A floating card closes on an outside click,
// and a player is not made to type into a volatile container — see Task 10 for the drawer.
function _poiCardPlayer(poi) {
    return [
        el('div', { className: 'map-poi-title', textContent: poi.name }),
        poi.publicDesc && el('div', { className: 'map-poi-desc', textContent: poi.publicDesc }),
        mapNotes[poi.id] && el('div', { className: 'map-poi-label', textContent: 'Ma note' }),
        mapNotes[poi.id] && el('div', { className: 'map-poi-mynote', textContent: mapNotes[poi.id] }),
        el('button', {
            className: 'map-move-btn' + (mapDeniedPoiId === poi.id ? ' denied' : ''),
            disabled: !gmOnline || mapPendingPoiId === poi.id || mapState?.positions?.[currentCharId] === poi.id,
            textContent: mapState?.positions?.[currentCharId] === poi.id ? 'Vous y êtes'
                       : !gmOnline                     ? 'MJ absent'
                       : mapPendingPoiId === poi.id    ? 'Demande envoyée…'
                       : mapDeniedPoiId  === poi.id    ? 'Refusé'
                       : 'Demander à s’y rendre',
            onclick: () => requestMove(poi.id) }),
    ];
}



