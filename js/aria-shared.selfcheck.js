// Self-check for the pure logic in aria-shared.js — the parts with real branching
// that no longer have a second copy to disagree with. Run it after touching the dice
// grammar or the roll-filter pills:
//
//     node js/aria-shared.selfcheck.js
//
// No framework and no build: it stubs the two browser globals aria-shared.js touches
// at load time, evals the file, and asserts. Everything else in that file needs a
// real DOM and is exercised by opening the panels.
const assert = require('assert');
const fs = require('fs');

// aria-shared.js is a classic script: eval it in this scope so its top-level
// declarations become visible here, with the globals it reads at load time stubbed.
const _listeners = {};
global.window = { addEventListener(type, fn) { (_listeners[type] ||= []).push(fn); } };
const _store = new Map();
global.localStorage = {
    getItem: k => (_store.has(k) ? _store.get(k) : null),
    setItem: (k, v) => _store.set(k, String(v)),
    removeItem: k => _store.delete(k),
};
const src = fs.readFileSync(__dirname + '/aria-roll.js', 'utf8') + '\n' + fs.readFileSync(__dirname + '/aria-shared.js', 'utf8');
global.SUPABASE_URL = 'https://proj.supabase.co';
const { rollDiceFormula, rollPassesFilter, rollType, append, makeCamera, makeChat, _fileUrl, generateJoinCode, noteLines, applyStashOp } =
    new Function(src + '\nreturn { rollDiceFormula, rollPassesFilter, rollType, append, makeCamera, makeChat, _fileUrl, generateJoinCode, noteLines, applyStashOp };')();

// ── Shared file URLs ─────────────────────────────────────────────────────────
// Only our own public storage: a file grant is remote-controlled.
const okFile = 'https://proj.supabase.co/storage/v1/object/public/campaign-files/a.png';
assert.strictEqual(_fileUrl(okFile), okFile);
assert.strictEqual(_fileUrl('javascript:alert(1)'), '');
assert.strictEqual(_fileUrl('https://evil.example/storage/v1/object/public/x.png'), '');
assert.strictEqual(_fileUrl('https://proj.supabase.co.evil.example/storage/v1/object/public/x'), '');
assert.strictEqual(_fileUrl(okFile + '" onerror="x'), '');

// ── Dice formulas ─────────────────────────────────────────────────────────────
// Flat terms are exact, so assert their totals directly.
assert.strictEqual(rollDiceFormula('5').total, 5);
assert.strictEqual(rollDiceFormula('2+3').total, 5);
assert.strictEqual(rollDiceFormula('10-4').total, 6);
assert.deepStrictEqual(rollDiceFormula(''), { total: 0, breakdown: '' });
assert.deepStrictEqual(rollDiceFormula(null), { total: 0, breakdown: '' });

// Dice terms are random, so assert the bounds and the breakdown shape instead.
for (let i = 0; i < 200; i++) {
    const r = rollDiceFormula('2d6+2');
    assert.ok(r.total >= 4 && r.total <= 14, 'total out of range: ' + r.total);
    assert.match(r.breakdown, /^\[\d+\+\d+\] \+2$/, 'bad breakdown: ' + r.breakdown);

    const neg = rollDiceFormula('1d4-1');
    assert.ok(neg.total >= 0 && neg.total <= 3, 'negative modifier: ' + neg.total);
    assert.match(neg.breakdown, /^\[\d+\] −1$/, 'bad breakdown: ' + neg.breakdown);
}
// Whitespace and case are normalised away.
assert.match(rollDiceFormula(' 3 D 4 ').breakdown, /^\[\d+\+\d+\+\d+\]$/);


// ── Roll filter pills ─────────────────────────────────────────────────────────
// The regression this replaced: the GM's copy ended in `has(type)`, so a critical
// success vanished while "Succès" was lit. Succès/Échec include their crits.
const critSuccess = { roll: 5,  threshold: 50, success: true  };   // <= floor(50/10)
const critFail    = { roll: 97, threshold: 50, success: false };   // >=96
const plainOk     = { roll: 40, threshold: 50, success: true  };
const plainFail   = { roll: 60, threshold: 50, success: false };
const die         = { roll: 4,  threshold: null, success: null };
assert.strictEqual(rollType(5, 50), 'crit-success');   // guards the fixtures
assert.strictEqual(rollType(97, 50), 'crit-fail');

const S = (...k) => new Set(k);
// Empty filter passes everything, dice rolls included.
for (const e of [critSuccess, critFail, plainOk, plainFail, die])
    assert.ok(rollPassesFilter(e, S()), 'empty filter must pass everything');

assert.ok(rollPassesFilter(critSuccess, S('success')), 'Succès must include crit successes');
assert.ok(rollPassesFilter(critFail,    S('fail')),    'Échec must include crit failures');
assert.ok(rollPassesFilter(plainOk,     S('success')));
assert.ok(rollPassesFilter(plainFail,   S('fail')));
assert.ok(rollPassesFilter(critSuccess, S('crit')));
assert.ok(rollPassesFilter(critFail,    S('crit')));

assert.ok(!rollPassesFilter(plainFail, S('success')));
assert.ok(!rollPassesFilter(plainOk,   S('fail')));
assert.ok(!rollPassesFilter(plainOk,   S('crit')), 'a plain success is not a crit');
// Dice rolls (threshold null) answer only to the Dés pill.
assert.ok(rollPassesFilter(die, S('die')));
assert.ok(!rollPassesFilter(die, S('success')));
assert.ok(!rollPassesFilter(plainOk, S('die')));
// Pills combine as a union.
assert.ok(rollPassesFilter(die, S('success', 'die')));
assert.ok(rollPassesFilter(plainFail, S('success', 'fail')));

// ── Child appending (append/el) ──────────────────────────────
// `0` is falsy but was appended as the text "0", so `online.length && el(...)` printed
// a stray 0 in the Jet MJ panel whenever nobody was online. Numbers are skipped too:
// pass String(n) to render a real zero.
const fakeParent = { kids: [], append(k) { this.kids.push(k); } };
append(fakeParent, [0, '', null, undefined, false, NaN, 'a', ['b', 0, ['c']]]);
assert.deepStrictEqual(fakeParent.kids, ['a', 'b', 'c']);

// ── Map filters (aria-supabase.js) ────────────────────────────────────────────
// Loaded by all four pages, so both filters are written once. They decide what each
// spectator sees; a divergence here is a leak on stream.
const sbSrc = fs.readFileSync(__dirname + '/aria-supabase.js', 'utf8');
const { visiblePois, fogZones, mapVB, mapGrid, gridSnap, gridCalib, gridDistance, visibleTokens, mapFog, fogVisible,
        mapLight, lightGeoCheck, lightBlockers, visionPolygon, lightView, lightSees, SUPABASE_URL,
        exploreMemory, exploreSeen, mapPreviewUrl } =
    new Function(sbSrc + '\nreturn { visiblePois, fogZones, mapVB, mapGrid, gridSnap, gridCalib, gridDistance, visibleTokens, mapFog, fogVisible, mapLight, lightGeoCheck, lightBlockers, visionPolygon, lightView, lightSees, SUPABASE_URL, exploreMemory, exploreSeen, mapPreviewUrl };')();

// ── Tactical map geometry ─────────────────────────────────────────────────────
// A world map works in percentages, a tactical one in image pixels.
assert.deepStrictEqual(mapVB({ kind: 'monde', size: { w: 1600, h: 900 } }), { w: 100, h: 100 });
assert.deepStrictEqual(mapVB({ kind: 'tactique', size: { w: 1600, h: 900 } }), { w: 1600, h: 900 });
// A tactical map whose size is missing or forged falls back rather than dividing by 0.
assert.deepStrictEqual(mapVB({ kind: 'tactique', size: { w: 0, h: 'x' } }), { w: 100, h: 100 });
assert.strictEqual(mapGrid({ kind: 'monde', grid: { cell: 70 } }), null);
assert.strictEqual(mapGrid({ kind: 'tactique', grid: { cell: 1 } }).cell, 8);   // clamped
assert.strictEqual(mapGrid({ kind: 'tactique', grid: {} }).snap, true);
// Snapping lands on the centre of the cell: 70 px cells, a pin dropped at 100 px → cell 2.
assert.deepStrictEqual(gridSnap(100, 10, { cell: 70, ox: 0, oy: 0 }), { x: 105, y: 35 });
// …and honours the offset, including a point left of it.
assert.deepStrictEqual(gridSnap(5, 5, { cell: 70, ox: 10, oy: 10 }), { x: -25, y: -25 });
// Calibration from the two corners of one drawn cell, in either order.
assert.deepStrictEqual(gridCalib({ x: 150, y: 80 }, { x: 220, y: 150 }), { cell: 70, ox: 10, oy: 10 });
assert.deepStrictEqual(gridCalib({ x: 221, y: 151 }, { x: 150, y: 80 }), { cell: 71, ox: 8, oy: 9 });
assert.strictEqual(gridCalib({ x: 0, y: 0 }, { x: 2, y: 2 }), null);   // too small to be a cell
// A 2-cell token lands on an intersection, a 3-cell one on a cell centre.
assert.deepStrictEqual(gridSnap(100, 100, { cell: 70, ox: 0, oy: 0 }, 2), { x: 70, y: 70 });
assert.deepStrictEqual(gridSnap(100, 100, { cell: 70, ox: 0, oy: 0 }, 3), { x: 105, y: 105 });
// 210 px at 70 px a cell and 1.5 m a cell: 3 cells, 4.5 m.
assert.strictEqual(gridDistance({ x: 0, y: 0 }, { x: 210, y: 0 }, { cell: 70, per: 1.5, unit: 'm' }).text, '3 cases · 4,5 m');
assert.strictEqual(gridDistance({ x: 0, y: 0 }, { x: 70, y: 0 }, { cell: 70, per: 1.5, unit: 'm' }).text, '1 case · 1,5 m');
// Hidden tokens never reach a spectator, even in a forged state; junk renders as nothing.
assert.deepStrictEqual(visibleTokens({ tokens: [{ id: 'a', x: 1, y: 1 }, { id: 'b', x: 2, y: 2, hidden: true }] }, 'alice').map(t => t.id), ['a']);
assert.deepStrictEqual(visibleTokens({ tokens: 'x' }, null), []);
assert.deepStrictEqual(visibleTokens({ tokens: [null, { id: 'c', x: 'nope', y: 1 }] }, null), []);

// ── Manual fog (carte tactique, phase 4) ─────────────────────────────────────
// A dark map with one revealed square (0..100) and a covered square inside it (40..60).
const sq = (a, b) => [[a, a], [b, a], [b, b], [a, b]];
const fogSt = { kind: 'tactique', fogMask: { base: 'dark', ops: [{ t: 'r', pts: sq(0, 100) }, { t: 'h', pts: sq(40, 60) }] },
    tokens: [{ id: 'lit', x: 10, y: 10 }, { id: 'dark', x: 200, y: 200 }, { id: 'covered', x: 50, y: 50 },
             { id: 'mine', x: 300, y: 300, own: 'alice' }, { id: 'bob', x: 250, y: 250, own: 'bob' }] };
// A token in an unrevealed area is not in a player's visibleTokens — another player's too;
// our own always is.
assert.deepStrictEqual(visibleTokens(fogSt, 'alice').map(t => t.id), ['lit', 'mine']);
assert.deepStrictEqual(visibleTokens(fogSt, null).map(t => t.id), ['lit']);   // overlay, no charId
// A world map ignores fog; a map from before the fog (null) is fully revealed.
assert.strictEqual(visibleTokens({ ...fogSt, kind: 'monde' }, null).length, 5);
assert.strictEqual(mapFog({ kind: 'tactique', fog: null }), null);
assert.strictEqual(mapFog({ kind: 'tactique', fog: { base: 'clear', ops: [] } }), null);
// Garbage from Ably: bad ops dropped, never a throw.
assert.deepStrictEqual(mapFog({ kind: 'tactique', fog: { base: 'dark', ops: [null, { t: 'x', pts: sq(0, 1) }, { t: 'r', pts: 'no' }, { t: 'r', pts: [[0, 0], [1, 1]] }] } }),
    { base: 'dark', ops: [] });
assert.strictEqual(fogVisible({ base: 'clear', ops: [{ t: 'h', pts: sq(0, 10) }] }, 5, 5), false);
assert.strictEqual(fogVisible({ base: 'clear', ops: [{ t: 'h', pts: sq(0, 10) }] }, 15, 5), true);

const poiA = { id: 'a', name: 'Taverne', x: 10, y: 10, publicDesc: 'ok', discoveredBy: ['alice'], zone: [] };
const poiB = { id: 'b', name: 'Crypte',  x: 20, y: 20, publicDesc: '',   discoveredBy: ['bob'],   zone: [[0,0],[10,0],[10,10]] };
const poiC = { id: 'c', name: 'Secret',  x: 30, y: 30, publicDesc: '',   discoveredBy: [],        zone: [] };
const mapState = { pois: [poiA, poiB, poiC], fog: [], positions: {}, players: {} };

// 1. A player sees only the POIs whose discoveredBy contains them.
assert.deepStrictEqual(visiblePois(mapState, 'alice').map(p => p.id), ['a']);
assert.deepStrictEqual(visiblePois(mapState, 'bob').map(p => p.id),   ['b']);
// 2. The table view (null charId) sees the union of every discovery.
assert.deepStrictEqual(visiblePois(mapState, null).map(p => p.id), ['a', 'b']);
// 3. A POI nobody has discovered appears in neither view.
assert.ok(!visiblePois(mapState, 'alice').some(p => p.id === 'c'));
assert.ok(!visiblePois(mapState, null).some(p => p.id === 'c'));
// 4. An empty pois list does not throw.
assert.deepStrictEqual(visiblePois({ pois: [] }, 'alice'), []);
assert.deepStrictEqual(visiblePois({ pois: [] }, null), []);

// state.pois carries what at least one player discovered, state.fog what nobody did but
// which has a zone. fogZones() recomposes, per spectator, the set of black districts.
const fogState = {
    pois: [poiA, poiB, poiC],                       // a: alice, b: bob (zone), c: nobody, no zone
    fog:  [{ id: 'd', zone: [[50,50],[60,50],[60,60]] }],   // nobody discovered d
};
// 5. A POI nobody discovered, with a zone, is in the fog.
assert.ok(fogZones(fogState, 'alice').some(z => z.id === 'd'));
assert.ok(fogZones(fogState, null).some(z => z.id === 'd'));
// 6. A POI Bob discovered and Alice did not is in Alice's fog, not in Bob's.
assert.ok(fogZones(fogState, 'alice').some(z => z.id === 'b'));
assert.ok(!fogZones(fogState, 'bob').some(z => z.id === 'b'));
// 7. An undiscovered POI WITHOUT a zone shows up nowhere — neither clear nor fogged.
assert.ok(!visiblePois(fogState, 'alice').some(p => p.id === 'c'));
assert.ok(!fogZones(fogState, 'alice').some(z => z.id === 'c'));
// 8. No fog entry carries a name or a description. This is the assertion that guards the
//    "geometry only" rule: a player must be able to draw a black district without
//    learning anything about what is in it.
const aliceFog = fogZones(fogState, 'alice');
// Non-empty on purpose: a loop over an empty array would pass vacuously, the exact failure
// mode assertion 7 just had. Alice's fog must hold d (nobody found it) and b (Bob did,
// she did not).
assert.strictEqual(aliceFog.length, 2);
for (const z of aliceFog) {
    assert.deepStrictEqual(Object.keys(z).sort(), ['id', 'zone']);
    assert.strictEqual(z.name, undefined);
    assert.strictEqual(z.publicDesc, undefined);
}

// ── Dynamic lighting (carte tactique, phase 5) ───────────────────────────────
{
    const url = SUPABASE_URL + '/storage/v1/object/public/campaign-files/c/maps/m.json';
    // Settings off Ably: an unknown mode, a foreign or crafted address is no lighting.
    assert.strictEqual(mapLight({ kind: 'tactique', light: { mode: 'x', url } }), null);
    assert.strictEqual(mapLight({ kind: 'tactique', light: { mode: 'jour', url: 'https://evil.example/m.json' } }), null);
    assert.strictEqual(mapLight({ kind: 'tactique', light: { mode: 'jour', url: url + '?a=1' } }), null);
    assert.strictEqual(mapLight({ kind: 'monde', light: { mode: 'jour', url } }), null);
    assert.deepStrictEqual(mapLight({ kind: 'tactique', light: { mode: 'nuit', url, v: 12, vision: 210, flip: [1, 'x', 2.5] } }),
        { mode: 'nuit', url, v: '12', vision: 210, ex: 0, flip: [1] });
    // A 100x100 room split by a wall at x = 50, with a door in it (y 40..60).
    const geo = lightGeoCheck({ walls: [[[50, 0], [50, 40]], [[50, 60], [50, 100]], 'junk', [[1, 'a']]],
                                doors: [{ a: [50, 40], b: [50, 60], closed: true }, { a: 'x' }],
                                lights: [{ x: 80, y: 50, r: 15 }, { x: 1, y: 1, r: -2 }] });
    assert.strictEqual(geo.segs.length, 2);
    assert.strictEqual(geo.doors[1], null);                // kept at its index, ignored
    assert.strictEqual(geo.lamps.length, 1);
    assert.strictEqual(lightBlockers(geo, []).length, 3);  // the closed door blocks
    assert.strictEqual(lightBlockers(geo, [0]).length, 2); // flipped open
    // On a crowded map, the swept line of sight agrees with the plain test: hidden when a
    // wall crosses the straight line.
    {
        let s = 5;
        const rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
        const segs = Array.from({ length: 120 }, () => { const x = rnd() * 1000, y = rnd() * 1000; return [x, y, x + rnd() * 200 - 100, y + rnd() * 200 - 100]; });
        const side = (ax, ay, bx, by, x, y) => (bx - ax) * (y - ay) - (by - ay) * (x - ax);
        const cut = (g, x, y, u, v) => side(...g, x, y) * side(...g, u, v) < 0 && side(x, y, u, v, g[0], g[1]) * side(x, y, u, v, g[2], g[3]) < 0;
        let wrong = 0, shown = 0;
        for (let k = 0; k < 20; k++) {
            const x = 50 + rnd() * 900, y = 50 + rnd() * 900;
            const view = { night: false, lamps: [], viewers: [{ x, y, r: Infinity, poly: visionPolygon(x, y, segs, { x0: 0, y0: 0, x1: 1000, y1: 1000 }) }] };
            for (let j = 0; j < 200; j++) {
                const u = rnd() * 1000, v = rnd() * 1000, free = !segs.some(g => cut(g, x, y, u, v));
                if (free) shown++;
                if (lightSees(view, u, v) !== free) wrong++;
            }
        }
        assert.ok(shown > 200 && wrong <= 4, 'line of sight: ' + wrong + ' of 4000 points differ, ' + shown + ' shown');
    }
    // The preview beside a large picture.
    assert.strictEqual(mapPreviewUrl('https://x/campaign-files/c/ab_p.webp'), 'https://x/campaign-files/c/ab_p.mini.webp');
    assert.strictEqual(mapPreviewUrl('https://x/campaign-files/c/ab.webp'), null);
    assert.strictEqual(mapPreviewUrl(null), null);
    // A wall between A and B hides B (spec, check 6).
    const box = { x0: 0, y0: 0, x1: 100, y1: 100 };
    const sees = (flip, x, y) => lightSees({ night: false, lamps: [],
        viewers: [{ x: 20, y: 50, r: Infinity, poly: visionPolygon(20, 50, lightBlockers(geo, flip), box) }] }, x, y);
    assert.strictEqual(sees([], 30, 10), true);
    assert.strictEqual(sees([], 80, 50), false);
    assert.strictEqual(sees([0], 80, 50), true);           // door open
    assert.strictEqual(sees([0], 80, 5), false);           // still behind the wall
    // Whole states: by day a player sees their side; by night only their light, or a lamp in sight.
    const st = (mode, flip) => ({ kind: 'tactique', size: { w: 100, h: 100 }, light: { mode, url, v: 1, vision: 20, flip },
        tokens: [{ id: 'a', x: 20, y: 50, own: 'pc1' }, { id: 'b', x: 85, y: 50 }, { id: 'c', x: 20, y: 90 }] });
    const ids = (s, g) => visibleTokens(s, 'pc1', lightView(s, g, 'pc1')).map(t => t.id).join();
    assert.strictEqual(ids(st('jour', []), geo), 'a,c');
    assert.strictEqual(ids(st('jour', [0]), geo), 'a,b,c');
    assert.strictEqual(ids(st('nuit', [0]), geo), 'a,b');   // b in the lamp's pool, c in the dark
    assert.strictEqual(ids(st('nuit', []), geo), 'a');
    assert.strictEqual(ids(st('jour', []), undefined), 'a'); // geometry still loading: dark
    assert.strictEqual(ids(st('jour', []), null), 'a,b,c');  // unreadable file: no walls
    // The whole table (charId null) sees through every player's token; with none, nothing.
    assert.strictEqual(lightView({ ...st('jour', []), tokens: [{ id: 'b', x: 85, y: 50 }] }, geo, null).viewers.length, 0);
    assert.strictEqual(visibleTokens(st('jour', []), null, lightView(st('jour', []), geo, null)).map(t => t.id).join(), 'a,c');

    // Exploration: what was seen stays remembered after the token leaves, per epoch.
    const walk = (x, ex) => ({ ...st('nuit', [0]), mapId: 'm1', grid: { cell: 10 }, light: { ...st('nuit', [0]).light, ex },
                               tokens: [{ id: 'a', x, y: 50, own: 'pc1' }] });
    const mem0 = exploreMemory(walk(20, 0), lightView(walk(20, 0), geo, 'pc1'), 'pc1');
    assert.strictEqual(exploreSeen(mem0, 25, 50), true);
    assert.strictEqual(exploreSeen(mem0, 95, 5), false);
    const mem1 = exploreMemory(walk(95, 0), lightView(walk(95, 0), geo, 'pc1'), 'pc1');
    assert.strictEqual(exploreSeen(mem1, 25, 50), true);       // still remembered
    assert.strictEqual(exploreSeen(mem1, 95, 45), true);       // and the new place
    const reread = exploreMemory(walk(95, 0), { night: true, viewers: [], lamps: [] }, 'pc1');
    assert.strictEqual(exploreSeen(reread, 25, 50), true);     // read back, nothing new seen
    const fresh = exploreMemory(walk(95, 1), { night: true, viewers: [], lamps: [] }, 'pc1');
    assert.strictEqual(exploreSeen(fresh, 25, 50), false);     // « Oublier »: a new epoch
    assert.strictEqual(exploreMemory(walk(95, 0), lightView(walk(95, 0), geo, 'pc2'), 'pc2').bits.some(b => b), false);
}

// ── VDO.ninja stream ids ──────────────────────────────────────────────────────
// VDO.ninja rewrites every stream id to [A-Za-z0-9_] before publishing, so an id we
// push as `aria-gm-c2ac119b` is announced in the room as `aria_gm_c2ac119b`. What we
// push, advertise and view must already be in that form or the viewer asks for a
// stream nobody publishes and renders black — which is exactly what happened.
const cam = makeCamera({
    tag: '[TEST]', sidPrefix: 'aria_gm_', lockPrefix: 'x-', frameId: 'x',
    ownerId: () => 'c2ac119b-25ff-439d-a37c-721ce29bb86d',
    offKey: () => 'k', room: () => 'salle', password: () => 'pw',
});
assert.strictEqual(cam.streamId(), 'aria_gm_c2ac119b');
assert.strictEqual(cam.advertisedId(), 'aria_gm_c2ac119b');
// A peer on an older build still advertises hyphens; the viewer must normalise it
// rather than open a URL VDO.ninja will never match.
assert.ok(cam.viewSrc('aria-11b0286b').includes('view=aria_11b0286b'));
assert.ok(!cam.viewSrc('aria-11b0286b').includes('aria-11b0286b'));
// A tile's bitrate request is opt-in: without kbps the URL must not change, or
// every frame built before this argument existed would reload on the next render.
assert.ok(cam.viewSrc('x', false, 300).includes('&videobitrate=300'));
assert.ok(!cam.viewSrc('x', false).includes('videobitrate'));
// No room ⇒ nothing is published, so nothing is advertised.
const dark = makeCamera({ tag: '[TEST]', sidPrefix: 'aria_', lockPrefix: 'x-', frameId: 'x',
    ownerId: () => '11b0286b-09c0-4b93-82c2-c08116d09cae', offKey: () => 'k',
    room: () => '', password: () => '' });
assert.strictEqual(dark.streamId(), 'aria_11b0286b');
assert.strictEqual(dark.advertisedId(), '');

// -- Camera device selection ---------------------------------------------------
// VDO.ninja picks whatever camera Chrome hands it first, which on a machine running
// OBS is the OBS virtual camera. &videodevice pins it, matched against the label
// normalised the same way VDO.ninja's own normalizeDeviceLabel does.
{
    // Minimal fake push iframe. syncPushFrame only reads .src and sets .onload, and
    // the message handler checks e.source against .contentWindow.
    const frame = { src: '', onload: null, contentWindow: { posted: [], postMessage(m) { this.posted.push(m); } } };
    global.document = { getElementById: () => frame };
    const dcam = makeCamera({
        tag: '[TEST]', sidPrefix: 'aria_', lockPrefix: 'x-', frameId: 'x',
        ownerId: () => '11b0286b-09c0-4b93-82c2-c08116d09cae',
        offKey: () => 'off', room: () => 'salle', password: () => 'secret',
    });
    dcam.acquireLock();                     // no navigator.locks in node => sole owner
    assert.ok(dcam.lockHeld);
    dcam.syncPushFrame();
    assert.ok(frame.src.includes('push=aria_11b0286b'));
    assert.ok(!frame.src.includes('videodevice'), 'no device chosen => let VDO.ninja decide');

    // The push iframe answers getDeviceList with a flat array; only cameras with a
    // label are usable, since the label is what &videodevice matches on.
    const onMessage = _listeners.message[_listeners.message.length - 1];
    onMessage({ source: frame.contentWindow, data: { deviceList: [
        { kind: 'videoinput', label: 'OBS Virtual Camera' },
        { kind: 'audioinput', label: 'Microphone (USB)' },
        { kind: 'videoinput', label: 'HD Pro Webcam C920' },
        { kind: 'videoinput', label: '' },
    ] } });
    assert.deepStrictEqual(dcam.devices(), [
        { value: 'obs_virtual_camera', label: 'OBS Virtual Camera' },
        { value: 'hd_pro_webcam_c920', label: 'HD Pro Webcam C920' },
    ]);

    // Choosing one re-srcs the push frame with the pinned device, and it survives a
    // reload: the value is stored, not held in the page.
    dcam.setVideoDevice('hd_pro_webcam_c920');
    assert.ok(frame.src.includes('videodevice=hd_pro_webcam_c920'), frame.src);
    assert.strictEqual(localStorage.getItem('aria-camera-device'), 'hd_pro_webcam_c920');
    const reloaded = makeCamera({
        tag: '[TEST]', sidPrefix: 'aria_', lockPrefix: 'x-', frameId: 'x',
        ownerId: () => '11b0286b-09c0-4b93-82c2-c08116d09cae',
        offKey: () => 'off', room: () => 'salle', password: () => 'secret',
    });
    assert.strictEqual(reloaded.videoDevice, 'hd_pro_webcam_c920');
    assert.strictEqual(reloaded.devices().length, 2, 'device list is cached for the next load');

    // Back to automatic clears the param rather than pinning an empty device.
    dcam.setVideoDevice('');
    assert.ok(!frame.src.includes('videodevice'), frame.src);
    delete global.document;
}

// -- Chat thread ids ----------------------------------------------------------
// The whole private-chat design rests on both ends deriving the same thread id from
// their own point of view, with no roster and nothing agreed on first. If these two
// ever disagree, each side writes into a thread the other never reads.
{
    const mk = id => makeChat({ selfId: () => id, selfName: () => id, contacts: () => [] });
    const gm = mk('gm'), player = mk('abc-123');
    assert.strictEqual(gm.dmId('abc-123'), player.dmId('gm'));
    assert.strictEqual(gm.dmId('abc-123'), 'abc-123|gm');
    // A thread id carries both participants, so the Supabase read filter
    // (thread LIKE %self%) and the inbox routing both find it from either side.
    assert.ok(gm.dmId('abc-123').includes('gm') && player.dmId('gm').includes('abc-123'));
}

// join codes: 8 characters of the read-aloud alphabet, never one already used
{
    for (let i = 0; i < 200; i++) assert.match(generateJoinCode(), /^[A-HJ-NP-Z2-9]{8}$/);
    const first = generateJoinCode();
    assert.notStrictEqual(generateJoinCode(new Set([first])), first);
}

// note formatting markers: **gras**, *italique*, __souligné__, "- " bullets
{
    const runs = t => noteLines(t)[0].runs;
    assert.deepStrictEqual(runs('a **b** c'), [{ t: 'a ' }, { t: 'b', b: true }, { t: ' c' }]);
    assert.deepStrictEqual(runs('***x***'), [{ t: 'x', b: true, i: true }]);
    assert.deepStrictEqual(runs('__u__'), [{ t: 'u', u: true }]);
    assert.deepStrictEqual(runs('**x *y***'), [{ t: 'x ', b: true }, { t: 'y', b: true, i: true }]);
    // unclosed markers stay literal
    assert.deepStrictEqual(runs('5 ** 3'), [{ t: '5 ** 3' }]);
    assert.deepStrictEqual(runs('a*b'), [{ t: 'a*b' }]);
    assert.deepStrictEqual(runs(''), []);
    const l = noteLines(['- item', '-x', '', '  indent '].join('\n'));
    assert.deepStrictEqual(l.map(x => x.bullet), [true, false, false, false]);
    assert.deepStrictEqual(l[0].runs, [{ t: 'item' }]);
    assert.deepStrictEqual(l[3].runs, [{ t: '  indent ' }]);
}

// Coffres: ops are clamped deltas; a player reaches visible stashes only
{
    const st = () => [{ id: 's1', visible: true, items: [{ id: 'i1', name: 'Corde', qty: 2 }], money: {} },
                      { id: 's2', visible: false, items: [], money: {} }];
    let s = st();
    assert.ok(applyStashOp(s, { stash: 's1', t: 'item-qty', item: 'i1', d: 1 }, 'ancient'));
    assert.ok(applyStashOp(s, { stash: 's1', t: 'item-qty', item: 'i1', d: 1 }, 'ancient'));
    assert.strictEqual(s[0].items[0].qty, 4);                      // two clicks add up
    assert.ok(!applyStashOp(s, { stash: 's1', t: 'item-qty', item: 'i1', d: -99 }, 'ancient'));
    assert.strictEqual(s[0].items[0].qty, 4);                      // below 0: refused, not floored
    assert.ok(applyStashOp(s, { stash: 's1', t: 'item-qty', item: 'i1', d: -4 }, 'ancient'));
    assert.ok(!applyStashOp(s, { stash: 's1', t: 'item-qty', item: 'i1', d: -1 }, 'ancient'));  // « Prendre » on the last one, twice
    assert.ok(applyStashOp(s, { stash: 's1', t: 'item-add', name: 'corde', qty: 3 }, 'ancient'));
    assert.strictEqual(s[0].items.length, 1);                      // a deposit joins the row of that name
    assert.strictEqual(s[0].items[0].qty, 3);
    assert.ok(applyStashOp(s, { stash: 's1', t: 'item-add', name: 'Pelle', qty: -5 }, 'ancient'));
    assert.strictEqual(s[0].items[1].qty, 1);                      // qty at least 1
    assert.ok(applyStashOp(s, { stash: 's1', t: 'item-del', item: s[0].items[1].id }, 'ancient'));
    assert.ok(!applyStashOp(s, { stash: 's2', t: 'item-add', name: 'x' }, 'ancient'));  // hidden
    assert.ok(applyStashOp(s, { stash: 's2', t: 'item-add', name: 'x' }, 'ancient', { gm: true }));
    assert.ok(!applyStashOp(s, { stash: 's1', t: 'money', key: 'francs', d: 5 }, 'ancient'));
    assert.ok(applyStashOp(s, { stash: 's1', t: 'money', key: 'orbe', d: 5 }, 'ancient'));
    applyStashOp(s, { stash: 's1', t: 'money', key: 'orbe', d: -1e9 }, 'ancient');
    assert.strictEqual(s[0].money.orbe, 0);
    assert.ok(!applyStashOp(s, { stash: 's1', t: 'money', key: 'orbe', d: 'x' }, 'ancient'));
    assert.ok(applyStashOp(s, { stash: 's1', t: 'item-add', name: '  ' + 'a'.repeat(200) }, 'ancient'));
    assert.strictEqual(s[0].items[1].name.length, 80);
    assert.ok(applyStashOp(s, { stash: 's1', t: 'item-del', item: 'i1' }, 'ancient'));
    assert.ok(!applyStashOp(s, { stash: 's1', t: '__proto__' }, 'ancient'));
    assert.ok(!applyStashOp(s, null, 'ancient'));
}

console.log('aria-shared self-check: all assertions passed');
