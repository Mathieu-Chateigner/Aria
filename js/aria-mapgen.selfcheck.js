// Self-check for js/aria-mapgen.js — Universal VTT import.
//
//     node js/aria-mapgen.selfcheck.js
const assert = require('assert');
const fs = require('fs');
const { parseUVTT, uvttColor, uvttImageMime, scaleMapGeometry } =
    new Function(fs.readFileSync(__dirname + '/aria-mapgen.js', 'utf8') +
        '\nreturn { parseUVTT, uvttColor, uvttImageMime, scaleMapGeometry };')();

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const file = {
    format: 0.3,
    resolution: { map_origin: { x: 1, y: 2 }, map_size: { x: 10, y: 5 }, pixels_per_grid: 100 },
    line_of_sight: [[{ x: 1, y: 2 }, { x: 3, y: 2 }, { x: 3, y: 4 }], [{ x: 5, y: 5 }], 'junk'],
    objects_line_of_sight: [[{ x: 2, y: 3 }, { x: 2.5, y: 3 }]],
    portals: [{ position: { x: 4, y: 2 }, bounds: [{ x: 3.5, y: 2 }, { x: 4.5, y: 2 }], closed: true },
              { bounds: [{ x: 6, y: 2 }, { x: 7, y: 2 }], closed: false }, { bounds: [] }],
    lights: [{ position: { x: 6, y: 4 }, range: 3, intensity: 2, color: 'ffeccd8b' },
             { position: { x: 1, y: 1 }, range: 0 }],
    image: PNG,
};

// Shape, origin offset, grid units → pixels.
const { geometry: g, image } = parseUVTT(JSON.stringify(file));
assert.deepStrictEqual(g.size, { w: 1000, h: 500 });
assert.deepStrictEqual(g.grid, { cell: 100, ox: 0, oy: 0 });
assert.deepStrictEqual(g.walls, [[[0, 0], [200, 0], [200, 200]]]);   // one-point line and junk dropped
assert.deepStrictEqual(g.seeThrough, [[[100, 100], [150, 100]]]);
assert.deepStrictEqual(g.doors, [{ a: [250, 0], b: [350, 0], closed: true },
                                 { a: [500, 0], b: [600, 0], closed: false }]);
assert.strictEqual(g.lights.length, 1);                              // range 0 dropped
assert.deepStrictEqual(g.lights[0], { x: 500, y: 200, r: 300, color: '#eccd8b', intensity: 1 });
assert.strictEqual(image.mime, 'image/png');
assert.strictEqual(image.b64, PNG);

// Missing pieces are empty lists, not errors.
const bare = parseUVTT({ resolution: file.resolution, image: PNG }).geometry;
assert.deepStrictEqual([bare.walls, bare.seeThrough, bare.doors, bare.lights], [[], [], [], []]);

// Refusals carry a readable reason.
assert.throws(() => parseUVTT('{'), /JSON invalide/);
assert.throws(() => parseUVTT({ image: PNG }), /résolution/);
assert.throws(() => parseUVTT({ resolution: file.resolution }), /image/);

// Colors and image types.
assert.strictEqual(uvttColor('ff112233'), '#112233');
assert.strictEqual(uvttColor('#A0B0C0'), '#a0b0c0');
assert.strictEqual(uvttColor(null), '#ffeccd');
assert.strictEqual(uvttImageMime('/9j/4AAQ'), 'image/jpeg');
assert.strictEqual(uvttImageMime('UklGRiQA'), 'image/webp');
assert.strictEqual(uvttImageMime('data:image/webp;base64,xxxx'), 'image/webp');
assert.strictEqual(parseUVTT({ resolution: file.resolution, image: 'data:image/jpeg;base64,/9j/4AAQSkZJRgAB' }).image.b64, '/9j/4AAQSkZJRgAB');

// Scaling follows a shrunk image.
const h = scaleMapGeometry(g, 0.5);
assert.deepStrictEqual(h.size, { w: 500, h: 250 });
assert.strictEqual(h.grid.cell, 50);
assert.deepStrictEqual(h.walls[0][2], [100, 100]);
assert.deepStrictEqual(h.doors[0].b, [175, 0]);
assert.strictEqual(h.lights[0].r, 150);
assert.strictEqual(g.grid.cell, 100);                                // input untouched

// ── Watabou One Page Dungeon ──
const { parseWatabou, cellWalls, dungeonGeometry } =
    new Function(fs.readFileSync(__dirname + '/aria-mapgen.js', 'utf8') +
        '\nreturn { parseWatabou, cellWalls, dungeonGeometry };')();

// One 2×2 cell square: four merged walls.
const sq = new Uint8Array([0, 0, 0, 0,
                           0, 1, 1, 0,
                           0, 1, 1, 0,
                           0, 0, 0, 0]);
assert.deepStrictEqual(cellWalls(sq, 4, 4).sort().map(String).sort(),
    [[[1, 1], [3, 1]], [[1, 3], [3, 3]], [[1, 1], [1, 3]], [[3, 1], [3, 3]]].map(String).sort());

// Two rooms side by side (x -1..0 and 2..3, row 5) joined by a door cell at x 1.
const opd = {
    title: 'La crypte', story: 'Sous le moulin.',
    rects: [{ x: -1, y: 5, w: 2, h: 1 }, { x: 2, y: 5, w: 2, h: 1 }, { x: 'a', y: 0, w: 1, h: 1 }],
    doors: [{ x: 1, y: 5, dir: { x: 1, y: 0 }, type: 1 }, { x: 9, y: 9, dir: { x: 0, y: 1 }, type: 0 }],
    notes: [{ text: 'Un autel.', ref: '1', pos: { x: 0.5, y: 5.5 } }, { text: '', pos: { x: 0, y: 0 } }],
    columns: [{ x: 3, y: 5 }],
};
const d = parseWatabou(JSON.stringify(opd));
assert.strictEqual(d.title, 'La crypte');
assert.deepStrictEqual([d.w, d.h], [5 + 4, 1 + 4]);                  // 5 × 1 cells + 2 of margin each side
const fl = [...d.floor].map((v, i) => v ? [i % d.w, Math.floor(i / d.w)] : null).filter(Boolean);
assert.deepStrictEqual(fl, [[2, 2], [3, 2], [4, 2], [5, 2], [6, 2]]);  // shifted by the margin, door cell is floor
assert.deepStrictEqual(d.doors, [{ x: 4, y: 2, dx: 1, dy: 0, type: 1 }]);   // type 0 dropped
assert.deepStrictEqual(d.notes, [{ x: 3.5, y: 2.5, ref: '1', text: 'Un autel.' }]);
assert.deepStrictEqual(d.columns, [[6, 2]]);

const dg = dungeonGeometry(d, 10);
assert.deepStrictEqual(dg.size, { w: 90, h: 50 });
assert.deepStrictEqual(dg.grid, { cell: 10, ox: 0, oy: 0 });
assert.strictEqual(dg.walls.length, 4);                              // the 5-cell strip: top, bottom, two ends
assert.deepStrictEqual(dg.doors, [{ a: [45, 20], b: [45, 30], closed: true }]);   // vertical line, horizontal way
assert.deepStrictEqual(dg.seeThrough, []);

// Door kinds: bars see-through, secret marked, opening and stairs nothing.
const kinds = parseWatabou({ rects: [{ x: 0, y: 0, w: 1, h: 1 }],
    doors: [2, 3, 4, 6].map((type, i) => ({ x: 0, y: i + 1, dir: { x: 0, y: 1 }, type })) });
const kg = dungeonGeometry(kinds, 1);
assert.strictEqual(kg.seeThrough.length, 1);
assert.deepStrictEqual(kg.doors.map(x => !!x.secret), [true]);
assert.deepStrictEqual(kg.seeThrough[0], [[2, 5.5], [3, 5.5]]);       // horizontal line, vertical way

assert.throws(() => parseWatabou('{'), /JSON invalide/);
assert.throws(() => parseWatabou({ rects: [] }), /aucune salle/);
assert.throws(() => parseWatabou({ resolution: {} }), /aucune salle/);
assert.throws(() => parseWatabou({ rects: [{ x: 0, y: 0, w: 500, h: 1 }] }), /trop grand/);

// ── Generators ──
const { mapRng, genDungeon, genCave } =
    new Function(fs.readFileSync(__dirname + '/aria-mapgen.js', 'utf8') +
        '\nreturn { mapRng, genDungeon, genCave };')();

const r1 = mapRng(42), r2 = mapRng(42);
const seq = [r1(), r1(), r1()];
assert.deepStrictEqual(seq, [r2(), r2(), r2()]);
assert.ok(seq.every(v => v >= 0 && v < 1));

// Every floor cell reachable from any other (doors are floor), nothing on the margin.
function connected(m) {
    const cells = [...m.floor].reduce((n, v) => n + v, 0);
    const start = m.floor.indexOf(1), seen = new Uint8Array(m.floor.length), stack = [start];
    seen[start] = 1; let n = 0;
    while (stack.length) {
        const c = stack.pop(), x = c % m.w, y = (c - x) / m.w; n++;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([i, j]) => {
            const X = x + i, Y = y + j, k = Y * m.w + X;
            if (X >= 0 && Y >= 0 && X < m.w && Y < m.h && m.floor[k] && !seen[k]) { seen[k] = 1; stack.push(k); }
        });
    }
    return cells > 0 && n === cells;
}
const onMargin = m => [...m.floor].some((v, k) => v && (k % m.w < 2 || k % m.w >= m.w - 2 || k < 2 * m.w || k >= (m.h - 2) * m.w));

for (const seed of [1, 7, 42, 1234, 987654321]) for (const size of ['s', 'm', 'l']) {
    const a = genDungeon(seed, size), b = genDungeon(seed, size);
    assert.deepStrictEqual([...a.floor], [...b.floor], 'dungeon deterministic');
    assert.deepStrictEqual(a.doors, b.doors);
    assert.ok(connected(a), `dungeon ${seed}/${size} connected`);
    assert.ok(!onMargin(a), `dungeon ${seed}/${size} margin`);
    a.doors.forEach(d => assert.strictEqual(a.floor[d.y * a.w + d.x], 1));
    const c = genCave(seed, size);
    assert.deepStrictEqual([...c.floor], [...genCave(seed, size).floor], 'cave deterministic');
    assert.ok(connected(c), `cave ${seed}/${size} connected`);
    assert.ok(!onMargin(c), `cave ${seed}/${size} margin`);
    assert.ok([...c.floor].reduce((n, v) => n + v, 0) > c.w * c.h * .08, `cave ${seed}/${size} big enough`);
}
assert.notDeepStrictEqual([...genDungeon(1).floor], [...genDungeon(2).floor]);

// ── Towns ──
const { genVillage, genCity, labelWalls, townGeometry, boardGeometry, genTownPlan } =
    new Function(fs.readFileSync(__dirname + '/aria-mapgen.js', 'utf8') +
        '\nreturn { genVillage, genCity, labelWalls, townGeometry, boardGeometry, genTownPlan };')();

// Every room of every building can be walked into from outside, through its doors only;
// the town wall (-1) is never crossed.
function townReachable(b) {
    const L = (x, y) => b.label[y * b.w + x];
    const door = new Set(b.doors.map(d => d.side + d.x + ',' + d.y));
    const seen = new Uint8Array(b.w * b.h), stack = [];
    for (let k = 0; k < seen.length; k++) if (b.label[k] === 0) { seen[k] = 1; stack.push(k); }
    while (stack.length) {
        const c = stack.pop(), x = c % b.w, y = (c - x) / b.w;
        [[1, 0, 'v', x + 1, y], [-1, 0, 'v', x, y], [0, 1, 'h', x, y + 1], [0, -1, 'h', x, y]].forEach(([i, j, s, ex, ey]) => {
            const X = x + i, Y = y + j, k = Y * b.w + X;
            if (X < 0 || Y < 0 || X >= b.w || Y >= b.h || seen[k] || L(X, Y) === -1) return;
            if (L(X, Y) !== L(x, y) && !door.has(s + ex + ',' + ey)) return;
            seen[k] = 1; stack.push(k);
        });
    }
    return [...b.label].every((l, k) => l <= 0 || seen[k]);
}

for (const seed of [1, 7, 42, 1234, 987654321]) for (const size of ['s', 'm', 'l']) for (const gen of [genVillage, genCity]) {
    const a = gen(seed, size), b = gen(seed, size), tag = `${gen.name} ${seed}/${size}`;
    assert.ok(a.outdoor);
    assert.deepStrictEqual([...a.label], [...b.label], tag + ' deterministic');
    assert.deepStrictEqual(a.doors, b.doors);
    assert.ok(Math.max(...a.label) >= 3, tag + ' has buildings');
    assert.ok(townReachable(a), tag + ' every room reachable');
    a.doors.forEach(d => {               // a door sits between two different areas
        const [p, q] = d.side === 'h' ? [[d.x, d.y - 1], [d.x, d.y]] : [[d.x - 1, d.y], [d.x, d.y]];
        assert.notStrictEqual(a.label[p[1] * a.w + p[0]], a.label[q[1] * a.w + q[0]], tag + ' door on an edge');
    });
    labelWalls(a).forEach(s => s.forEach(([x, y]) => assert.ok(x >= 0 && y >= 0 && x <= a.w && y <= a.h)));
    const g = boardGeometry(a, 10);
    assert.deepStrictEqual(g, townGeometry(a, 10));
    assert.deepStrictEqual(g.size, { w: a.w * 10, h: a.h * 10 });
    assert.strictEqual(g.doors.length, a.doors.length);
}

for (const seed of [1, 7, 42]) for (const type of ['village', 'ville']) for (const size of ['s', 'm', 'l']) {
    const p = genTownPlan(seed, type, size), tag = `plan ${type} ${seed}/${size}`;
    assert.deepStrictEqual(JSON.stringify(p), JSON.stringify(genTownPlan(seed, type, size)), tag + ' deterministic');
    assert.ok(p.buildings.length > 20, tag + ' buildings');
    assert.ok(p.pois.length >= 2, tag + ' places');
    p.pois.forEach(t => assert.ok(t.name && t.x >= 0 && t.x <= 100 && t.y >= 0 && t.y <= 100, tag + ' place in %'));
    assert.ok(typeof p.name === 'string' && p.name.length > 3, tag + ' named');
    assert.strictEqual(!!p.riverName, !!p.river, tag + ' river named');
    assert.strictEqual(!!p.wall, type === 'ville');
    if (p.wall) assert.ok(p.gates.length >= 1, tag + ' gates');
}

const { boardToJSON, boardFromJSON, blankBoard } =
    new Function(fs.readFileSync(__dirname + '/aria-mapgen.js', 'utf8') +
        '\nreturn { boardToJSON, boardFromJSON, blankBoard };')();

// Atelier boards: a file round-trips exactly; what is not a board is refused; junk is dropped.
for (const b of [genDungeon(5, 's'), genCave(5, 's'), genVillage(5, 's'), genCity(5, 's'), blankBoard('interieur', 12, 9), blankBoard('exterieur', 12, 9)]) {
    b.props = [{ k: 'table', x: 2, y: 2, r: 1 }]; b.lights = [{ x: 2.5, y: 2.5, r: 4, color: '#ffb760', intensity: 1 }, { x: 3.5, y: 2.5, r: 4, color: '#ffd9a0', intensity: 1, k: 'reverbere' }, { x: 4.5, y: 2.68, r: 4, color: '#ffd9a0', intensity: 1, k: 'lanterne', d: 2 }];
    const j = JSON.parse(JSON.stringify(boardToJSON(b)));
    assert.strictEqual(JSON.stringify(boardToJSON(boardFromJSON(j))), JSON.stringify(j), 'board round-trip');
}
assert.throws(() => boardFromJSON({ kind: 'x' }));
assert.throws(() => boardFromJSON({ kind: 'interieur', w: 2, h: 2 }));
{
    const j = boardToJSON(blankBoard('interieur', 8, 8));
    j.props.push({ k: 'licorne', x: 1, y: 1, r: 0 }, { k: 'lit', x: 99, y: 1, r: 0 });
    j.lights.push({ x: 1, y: 1, r: 3, color: 'red' });
    const b = boardFromJSON(j);
    assert.strictEqual(b.props.length, 0, 'unknown or outside props dropped');
    assert.strictEqual(b.lights[0].color, '#ffd9a0', 'bad colour replaced');
    assert.strictEqual(blankBoard('exterieur', 8, 8).auto, false, 'hand-made town has no automatic furniture');
    assert.strictEqual(boardFromJSON(boardToJSON(genVillage(3, 's'))).auto, true, 'generated town keeps its furniture');
}

// Lights of the generators: braziers and campfires on the floor, hearths inside the houses.
{
    const { genDungeon, genCave, genVillage, genCity, boardGeometry } =
        new Function(fs.readFileSync(__dirname + '/aria-mapgen.js', 'utf8') +
            '\nreturn { genDungeon, genCave, genVillage, genCity, boardGeometry };')();
    for (const seed of [1, 7, 42]) {
        for (const d of [genDungeon(seed, 'm'), genCave(seed, 'm')]) {
            assert.ok(d.lights.length >= 1, 'generated lights');
            d.lights.forEach(l => assert.strictEqual(d.floor[Math.floor(l.y) * d.w + Math.floor(l.x)], 1, 'light on the floor'));
            assert.strictEqual(boardGeometry(d, 10).lights.length, d.lights.length);
        }
        for (const t of [genVillage(seed, 'm'), genCity(seed, 'm')]) {
            const ls = boardGeometry(t, 10).lights;
            assert.ok(ls.length >= 2, 'hearths and candles');
            const lamps = ls.filter(l => t.label[Math.floor(l.y / 10) * t.w + Math.floor(l.x / 10)] === 0);
            assert.ok(lamps.length >= 2, 'street lamps');
            lamps.forEach(l => assert.ok([1, 2].includes(t.ground[Math.floor(l.y / 10) * t.w + Math.floor(l.x / 10)]), 'lamp on a street or the square'));
            lamps.forEach((l, i) => lamps.slice(i + 1).forEach(m => assert.ok(Math.hypot(l.x - m.x, l.y - m.y) >= 60, 'lamps apart')));
            assert.strictEqual(boardGeometry({ ...t, auto: false }, 10).lights.length, 0, 'no auto furniture, no hearth light');
        }
    }
}

// Picture size, and flipped doors found again after a retouch.
{
    const { boardPx, remapFlip } = new Function(fs.readFileSync(__dirname + '/aria-mapgen.js', 'utf8') + '\nreturn { boardPx, remapFlip };')();
    assert.strictEqual(boardPx({ w: 30, h: 20 }), 70);
    assert.strictEqual(boardPx({ w: 120, h: 80 }), 51);
    assert.strictEqual(boardPx({ w: 400, h: 400 }), 24);
    const door = (x, y, closed = true) => ({ a: [x, y], b: [x, y + 10], closed });
    const old = { grid: { cell: 10, ox: 0, oy: 0 }, doors: [door(10, 10), door(50, 10), door(90, 10)] };
    // The first is gone, one is inserted, the cells are twice as large.
    const big = d => ({ a: d.a.map(n => n * 2 + 4), b: d.b.map(n => n * 2 + 4), closed: d.closed });
    const now = { grid: { cell: 20, ox: 4, oy: 4 }, doors: [big(door(70, 70)), null, big(door(50, 10)), big(door(90, 10, false))] };
    assert.deepStrictEqual(remapFlip([0, 1], old, now), [2]);
    assert.deepStrictEqual(remapFlip([2], old, now), [], 'now open by default: already as it stood');
    assert.deepStrictEqual(remapFlip([1, 9], null, now), []);
}

console.log('aria-mapgen selfcheck: ok');
