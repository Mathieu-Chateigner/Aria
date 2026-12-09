// Ink look prototype (aria-look.html): three scenes drawn by aria-ink.js on a worker pool,
// shown in the panels' own mapView(), with an animated layer over the picture.
// Phase 1 of specs/2026-12-02-atelier-v2-design.md. Timings also land in window.LOOK.

const _lookQ = new URLSearchParams(location.search);
const LOOK = { scene: _lookQ.get('scene') || 'taverne', wash: _lookQ.get('lavis') || 'fort',
               light: _lookQ.get('lumiere') || 'carte', px: +_lookQ.get('px') || 102 };
const TILE = 512, PI = Math.PI;

// ── Scenes ── (cells; see aria-ink.js for the format)
const ob = (k, x, y, r = 0, more) => ({ k, x, y, r, ...more });
const ring = (k, n, x, y, d, more) => Array.from({ length: n }, (_, i) => {
    const a = i / n * 2 * PI;
    return ob(k, x + Math.cos(a) * d, y + Math.sin(a) * d, a + PI / 2, more);
});
// Scattered objects: same ones on every run.
function strew(seed, n, x, y, w, h, kinds, ok = () => true) {
    const rnd = inkRng(seed), out = [];
    for (let i = 0; i < n; i++) {
        const px = x + rnd() * w, py = y + rnd() * h, [k, more] = kinds[Math.floor(rnd() * kinds.length)], r = rnd() * 6.28, s = .75 + rnd() * .5;
        if (ok(px, py)) out.push({ k, x: px, y: py, r, s, ...more });
    }
    return out;
}

function sceneTaverne() {
    const W = (a, b, open = [], kind = 'stone', t = .5) => ({ a, b, kind, t, open });
    const street = [[-1, 22.6], [8, 23.4], [18, 22.4], [28, 23.2], [41, 21.6]];
    const alley = [[31.2, 22], [30.4, 15], [31.6, 8], [31, -1]];
    const near = (x, y) => y > 20 && y < 26 || x > 29 && x < 32.8;
    const inside = (x, y) => x > 2.2 && x < 19.8 && y > 1.2 && y < 18.8 || x > 22.2 && x < 29.5 && y > 3 && y < 15 || x > 33 && y > 1 && y < 14;
    return {
        w: 40, h: 28, seed: 12, base: 'grass',
        terrain: [
            { mat: 'mud', rough: .5, shapes: [{ curve: street, r: 2.9 }, { curve: alley, r: 1.45 }, { c: [11, 20.3], r: 2 }, { cap: [[25, 15], [25.5, 21]], r: .9 }] },
            { mat: 'cobble', rough: .28, shapes: [{ curve: street, r: 2.2 }, { curve: alley, r: .95 }, { c: [11, 20], r: 1.3 }] },
            { mat: 'earth', rough: .4, shapes: [{ c: [36, 18], r: 1.6 }, { cap: [[35, 25.5], [40, 26.4]], r: .8 }, { c: [21, 17.6], r: 1.3 }] },
            { mat: 'plank', hard: true, shapes: [{ box: [3, 2, 16, 16] }] },
            { mat: 'flag', hard: true, shapes: [{ box: [13.5, 2, 5.5, 6] }] },
            { mat: 'plank', dir: PI / 2, hard: true, shapes: [{ box: [3, 2, 10.5, 4.6] }] },
            { mat: 'plank', dir: PI / 2, hard: true, shapes: [{ box: [23, 4, 6, 10] }] },
            { mat: 'tile', hard: true, shapes: [{ box: [33.5, 2, 6.5, 6] }] },
            { mat: 'plank', hard: true, shapes: [{ box: [33.5, 8, 6.5, 5.5] }] },
        ],
        walls: [
            W([3, 2], [19, 2], [{ at: 3.2, len: 1.2, k: 'window' }, { at: 7.6, len: 1.2, k: 'window' }]),
            W([19, 2], [19, 18], [{ at: 3, len: 1.1, k: 'door' }, { at: 8.4, len: 1.4, k: 'window' }, { at: 12.2, len: 1.4, k: 'window' }]),
            W([19, 18], [3, 18], [{ at: 2, len: 1.4, k: 'window' }, { at: 7.2, len: 1.6, k: 'ajar' }, { at: 12, len: 1.4, k: 'window' }]),
            W([3, 18], [3, 2], [{ at: 2.6, len: 1.4, k: 'window' }, { at: 13, len: 1.2, k: 'window' }]),
            W([3, 6.6], [13.5, 6.6], [{ at: 3, len: 1, k: 'door' }, { at: 8.6, len: 1, k: 'ajar' }], 'wood', .24),
            W([8, 2], [8, 6.6], [], 'wood', .24),
            W([13.5, 2], [13.5, 8], [], 'wood', .24),
            W([13.5, 8], [19, 8], [{ at: .5, len: 1.1, k: 'ajar' }], 'wood', .24),
            W([23, 4], [29, 4], [{ at: 2.4, len: 1.2, k: 'window' }]), W([29, 4], [29, 14], [{ at: 4, len: 1.2, k: 'window' }]),
            W([29, 14], [23, 14], [{ at: 3, len: 1.2, k: 'door' }]), W([23, 14], [23, 4], [{ at: 4, len: 1.2, k: 'window' }]),
            W([23, 9], [29, 9], [{ at: 4, len: 1, k: 'gap' }], 'wood', .24),
            W([33.5, 2], [40, 2]), W([33.5, 13.5], [33.5, 2], [{ at: 2.4, len: 1.2, k: 'door' }, { at: 7.6, len: 1.2, k: 'window' }]),
            W([40, 13.5], [33.5, 13.5], [{ at: 2, len: 1.4, k: 'window' }]), W([33.5, 8], [40, 8], [{ at: 2.6, len: 1, k: 'ajar' }], 'wood', .24),
            { a: [19.2, 16.6], b: [22.9, 16.6], kind: 'fence', t: .12, open: [{ at: 1.4, len: 1, k: 'gap' }] },
            { a: [19.2, 2.2], b: [22.9, 2.2], kind: 'fence', t: .12 },
        ],
        objects: [
            // Grande salle
            ob('hearth', 3.75, 12, -PI / 2, { w: 3 }), ob('rug', 6.9, 12, PI / 2, { w: 4, hh: 2.6, c: 'red' }),
            ob('table', 7, 12, 0, { w: 1.1, hh: 2.2 }), ob('bench', 6, 12, PI / 2), ob('bench', 8, 12, PI / 2),
            ob('round', 10.8, 9.6), ...ring('stool', 4, 10.8, 9.6, 1.02), ob('round', 11.2, 14.9), ...ring('stool', 5, 11.2, 14.9, 1.05),
            ob('round', 6, 16), ...ring('chair', 4, 6, 16, 1.06), ob('table', 15.2, 15.6, 0, { w: 2.6, hh: 1.1 }), ob('bench', 15.2, 14.6, 0, { w: 2.2 }), ob('bench', 15.2, 16.6, 0, { w: 2.2 }),
            ob('counter', 16.4, 10.4, 0, { w: 4.4 }), ob('stool', 14.8, 11.2), ob('stool', 15.9, 11.25), ob('stool', 17, 11.2), ob('shelf', 16.6, 8.45, 0, { w: 3 }), ob('keg', 18.4, 9.3, PI / 2),
            ob('stain', 9.4, 13.4, 1, { s2: .4, c: 'red' }), ob('stain', 13, 12, 2, { s2: .5 }), ob('crack', 12.6, 17, .3, { len: 1.4 }),
            ob('candle', 10.9, 9.5), ob('candle', 11.3, 15), ob('candle', 15.2, 15.5), ob('candle', 6, 15.9), ob('chest', 3.75, 8.3, -PI / 2), ob('stairs', 4.6, 7.5, PI / 2, { w: 1.2, len: 1.8, n: 6, up: 1 }),
            // Chambres
            ob('bed', 4, 3.6, 0, { w: 1.1, c: 'green' }), ob('chest', 6.8, 2.8), ob('rug', 5.9, 4.5, 0, { w: 1.8, hh: 1.2, c: 'blue' }), ob('candle', 5, 2.7),
            ob('bed', 11.9, 3.6, 0, { w: 1.7, c: 'red' }), ob('shelf', 9.6, 2.6, 0, { w: 2, books: 1 }), ob('chair', 9, 5, 2), ob('rug', 10.2, 4.9, 0, { w: 2, hh: 1.2, c: 'violet' }),
            // Cuisine
            ob('hearth', 16.2, 2.8, 0, { w: 2 }), ob('table', 16.2, 5.6, 0, { w: 2.4, hh: 1.1 }), ob('barrels', 14.5, 3.2), ob('sacks', 18.2, 7.2), ob('crate', 18.3, 3.2, .2), ob('barrel', 14.3, 6.2, 0, { open: 1 }),
            // Cour
            ob('barrels', 20, 5), ob('crate', 20.2, 3.2, .15), ob('crate', 21, 3.4, -.3, { s2: .55 }), ob('woodpile', 20.4, 8.6, PI / 2), ob('cart', 21.4, 11.6, .25), ob('hay', 22, 14.6), ob('wheelbarrow', 20.2, 14.6, -.6),
            // Maison
            ob('bed', 24.1, 5.5, 0, { w: 1.6, c: 'blue' }), ob('chest', 27.8, 4.8), ob('shelf', 28.4, 7, PI / 2, { w: 1.8, books: 1 }), ob('table', 25.6, 11.6, 0, { w: 1.8, hh: 1 }), ob('chair', 25.6, 10.7), ob('chair', 25.6, 12.5, PI), ob('hearth', 28.3, 11.4, PI / 2, { w: 1.8 }), ob('candle', 25.5, 11.6), ob('rug', 26.4, 6.6, .05, { w: 2.2, hh: 1.4, c: 'green' }),
            // Échoppe
            ob('counter', 36.6, 4.4, 0, { w: 3.4 }), ob('shelf', 37, 2.6, 0, { w: 4.4 }), ob('shelf', 39.3, 5, PI / 2, { w: 2.6, books: 1 }), ob('rug', 35.6, 6.3, 0, { w: 2.6, hh: 1.4, c: 'gold' }), ob('crate', 38.8, 12.6, .1), ob('crate', 37.9, 12.8, -.2, { s2: .55 }), ob('barrels', 39, 9.2), ob('table', 35.6, 11, PI / 2, { w: 2, hh: 1 }), ob('candle', 35.6, 11.3), ob('candle', 36.3, 4.3),
            // Rue
            ob('well', 36, 18), ob('stall', 24.6, 19.3, 0, { c: 'red' }), ob('stall', 28, 18.9, .04, { c: 'green' }), ob('barrel', 22.9, 19.4), ob('sacks', 26.3, 19.1), ob('sign', 12.8, 19, .1),
            ob('lamp', 8.4, 19.6), ob('lamp', 32.8, 19.4), ob('lamp', 20.6, 26), ob('puddle', 14.6, 22.5, 0, { s2: .7 }), ob('puddle', 26.6, 23.8, 0, { s2: .5 }), ob('puddle', 31, 12.4, 1, { s2: .45 }), ob('cart', 4.6, 24.6, 1.45), ob('hay', 7.2, 25.8, 0, { s2: .7 }),
            ob('tree', 1.2, 20, 0, { r2: 1.3 }), ob('tree', 37.8, 20.6, 0, { r2: 1.35 }), ob('tree', 33.4, 16.4, 0, { r2: 1.15 }), ob('tree', 2.2, 27, 0, { r2: 1.25 }), ob('tree', 12.6, 27.2, 0, { r2: 1.4 }), ob('tree', 26.6, 27, 0, { r2: 1.3 }), ob('tree', 33.4, 26.8, 0, { r2: 1.5 }), ob('tree', 25.7, 1.4, 0, { r2: 1.4 }), ob('tree', .9, 5.4, 0, { r2: 1.05 }), ob('tree', 1, 13, 0, { r2: 1.1 }), ob('bush', 28.6, 2.4), ob('bush', 22.2, 1.2, 0, { r2: .6 }), ob('bush', 1.4, 9.4), ob('bush', 21.6, 18.2), ob('flower', 24.6, 14.9), ob('flower', 28, 14.9), ob('flower', 34.6, 14.4), ob('flower', 37.6, 14.4),
            ...strew(5, 44, 0, 0, 40, 28, [['flower', { w: .5 }], ['bush', { r2: .3 }], ['rubble', { s2: .3 }]], (x, y) => !near(x, y) && !inside(x, y)),
        ],
        lights: [
            { x: 4.1, y: 12, r: 7, color: '#ffad5c' }, { x: 16.2, y: 3.2, r: 5, color: '#ffad5c' }, { x: 10.8, y: 9.6, r: 4, color: '#ffcf8a' }, { x: 11.2, y: 15, r: 4, color: '#ffcf8a' }, { x: 15.2, y: 15.5, r: 4, color: '#ffcf8a' }, { x: 5, y: 2.8, r: 3, color: '#ffcf8a' },
            { x: 28, y: 11.4, r: 5, color: '#ffad5c' }, { x: 35.6, y: 11.3, r: 4, color: '#ffcf8a' }, { x: 36.3, y: 4.3, r: 4, color: '#ffcf8a' }, { x: 8.4, y: 19.2, r: 5, color: '#ffcf8a' }, { x: 32.8, y: 19, r: 5, color: '#ffcf8a' }, { x: 20.6, y: 25.6, r: 5, color: '#ffcf8a' },
        ],
        fx: [{ k: 'rain', outdoor: [[3, 2, 16, 16], [23, 4, 6, 10], [33.5, 2, 7, 11.5]] }],
        tokens: [['Brom', 9.2, 12.2], ['Lise', 14, 9.6], ['Orsan', 16, 20.8], ['Maelle', 24.8, 16.6]],
    };
}

function sceneGrotte() {
    const river = [[-1, 8, .9], [5, 9.5, 1.1], [10, 13.4, 1.15], [16, 13.2, 1.3], [21, 15.6, 1.6], [26, 19, 2.2]];
    const out = [[29, 20.5, 2], [33, 23.6, 1.3], [37, 24, 1.1], [41, 26, 1.1]];
    const water = [{ curve: river, r: 1 }, { curve: out, r: 1 }, { c: [27, 19], r: 3.9 }, { c: [30.4, 20.4], r: 2.8 }, { c: [24.6, 21], r: 2.2 }];
    const dry = (x, y) => Math.min(...inkCurve(river, .5).map(p => Math.hypot(p[0] - x, p[1] - y) - p[2])) > .5 && Math.hypot(27 - x, 19 - y) > 5 && Math.hypot(31 - x, 20.6 - y) > 3.6;
    return {
        w: 40, h: 28, seed: 41, base: 'rock', flow: [...river, ...out],
        carve: { rough: 1.1, shapes: [
            { c: [8, 11], r: 5.2 }, { c: [5.4, 9], r: 4.4 }, { curve: [[-2, 8.2], [4, 9.2]], r: 2 }, { c: [16.5, 12.4], r: 5 }, { c: [13, 16], r: 3.4 },
            { c: [27, 18.4], r: 7 }, { c: [31, 20], r: 4.6 }, { curve: [[32, 22], [36, 24], [42, 26]], r: 2.2 }, { c: [21, 14], r: 4 },
            { curve: [[18, 9.5], [21, 5.6], [26, 4.6]], r: 1.15 }, { c: [29.4, 5.2], r: 3.7 }, { c: [33, 6.4], r: 2.7 },
            { curve: [[32, 8], [34.8, 12], [34, 15.6]], r: .95 }, { curve: [[11, 18], [9.4, 21], [8, 23]], r: 1 }, { c: [6.6, 23.6], r: 3 }, { c: [10, 24.4], r: 2.1 },
            { curve: [[8, 6], [10, 3.2], [13, 2.8]], r: .8 }, { c: [14.2, 3.4], r: 1.9 }, { curve: [[24, 24], [20, 25], [16, 24.6]], r: .9 }, { c: [16, 24.4], r: 1.7 },
            { c: [22.6, 10], r: .85, cut: true }, { c: [12.3, 8.4], r: .7, cut: true }, { c: [33.8, 17.4], r: .7, cut: true },
        ] },
        terrain: [
            { mat: 'earth', rough: .8, shapes: [{ c: [8.6, 7.6], r: 3 }, { c: [13.4, 16.6], r: 2.3 }, { c: [30, 5.4], r: 2.4 }, { c: [7, 23.6], r: 2.1 }] },
            { mat: 'moss', rough: .7, shapes: [{ c: [20.6, 10.8], r: 1.6 }, { c: [31, 14.6], r: 1.5 }, { c: [14.4, 3.4], r: 1.2 }, { c: [4.6, 12.8], r: 1.4 }] },
            { mat: 'sand', rough: .55, shapes: [{ curve: river, r: 1.55 }, ...water.slice(1).map(s => s.c ? { c: s.c, r: s.r + .75 } : { curve: s.curve, r: 1.6 })] },
            { mat: 'water', rough: .35, shapes: [...water, { c: [28.4, 18.2], r: 1.35, cut: true }, { c: [29.2, 18.9], r: .9, cut: true }] },
        ],
        walls: [],
        objects: [
            ob('bridge', 13.2, 13.5, 0.05, { len: 4, w: 1.5 }), ob('boat', 24.7, 16.9, 1.1), ob('crystal', 28.5, 18.1), ob('chest', 29.2, 18.9, .4), ob('bones', 28, 17.5),
            ob('campfire', 8.6, 7.6), ob('bedroll', 7, 6.4, -.8), ob('bedroll', 10.2, 6.2, .9, { c: 'red' }), ob('bedroll', 10.4, 9, 2.2, { c: 'blue' }), ob('tent', 5.4, 5.6, -.5), ob('crate', 6.2, 8.6, .4), ob('sacks', 7.2, 9), ob('woodpile', 10.9, 7.5, 1.4), ob('barrel', 5.5, 8.1), ob('stain', 9.4, 8.6, 0, { s2: .5 }),
            ob('crystal', 30, 3.2), ob('crystal', 33.6, 5.4, 1, { s: 1.2 }), ob('crystal', 31.6, 7.4, 2, { s: .8, c: 'violet' }), ob('crystal', 27.4, 6.6, 2, { s: .7 }), ob('altar', 30, 5.2, 0, { s: .9 }), ob('circle', 30, 5.4, 0, { r2: 2, c: 'violet' }), ob('bones', 32.4, 4), ob('candle', 28.8, 4.8), ob('candle', 31.2, 4.9),
            ob('shroom', 20.6, 10.6, 0, { n: 7, s: 1.3, c: 'crystal', glow: 1 }), ob('shroom', 31, 14.6, 0, { n: 6, s: 1.3, c: 'crystal', glow: 1 }), ob('shroom', 14.4, 3.2, 0, { n: 8, s: 1.2 }), ob('shroom', 15, 4.2, 0, { n: 5 }), ob('shroom', 4.6, 13, 0, { n: 6 }), ob('shroom', 21.4, 12, 0, { n: 5 }), ob('shroom', 16.4, 24.6, 0, { n: 7, c: 'violet', glow: 1 }),
            ob('web', 5, 21.4, 0), ob('web', 4.3, 25.4, -PI / 2), ob('web', 11.6, 23.1, PI / 2, { s: .8 }), ob('bones', 6.4, 23.4), ob('bones', 8, 24.6), ob('bones', 7.6, 22.8), ob('stain', 7.2, 24, 0, { c: 'red', s2: .7 }), ob('rubble', 10.4, 25), ob('roots', 9, 20.4, PI, { n: 5 }), ob('pit', 10, 24.2, 0, { s2: .9 }),
            ob('lily', 26, 20.6), ob('lily', 31, 21, 1), ob('lily', 23.8, 18.8, 2), ob('rubble', 18, 8.4), ob('rubble', 34.2, 13, 1, { s2: .7 }), ob('crack', 18, 15.2, .6, { len: 2.4 }), ob('crack', 14, 10.4, 2, { len: 2 }), ob('puddle', 16.8, 10.2, 0, { s2: .6 }), ob('puddle', 33.4, 10.4, 0, { s2: .4 }),
            ob('boulder', 18.4, 10.8, 0, { s2: .8 }), ob('boulder', 22.6, 13, 1, { s2: .6 }), ob('boulder', 11, 15.8, 1, { s2: .5 }), ob('boulder', 32.8, 18, 1, { s2: .7 }), ob('stalag', 24.8, 13.6), ob('stalag', 25.4, 13.1, 0, { s2: .25 }), ob('torch', 17, 8.7), ob('torch', 33, 22.4, PI), ob('lamp', 21.1, 19.5),
            ...strew(9, 70, 2, 4, 33, 21, [['stalag', { s2: .22 }], ['boulder', { s2: .22 }], ['rubble', { s2: .4 }], ['stalag', { s2: .3 }]], (x, y) => dry(x, y) && Math.hypot(x - 8.6, y - 7.6) > 2.8 && Math.hypot(x - 30, y - 5) > 2.4 && !(x > 11.4 && x < 15 && y > 10 && y < 17)),
        ],
        lights: [
            { x: 8.6, y: 7.6, r: 8, color: '#ffad5c' }, { x: 17, y: 8.8, r: 5, color: '#ffbf70' }, { x: 33, y: 22.2, r: 5, color: '#ffbf70' }, { x: 22.6, y: 17, r: 4.5, color: '#ffcf8a' }, { x: 28.5, y: 18.1, r: 5, color: '#7cc0cf', cold: 1 }, { x: 33.6, y: 5.4, r: 5, color: '#7cc0cf', cold: 1 }, { x: 30, y: 3.4, r: 5, color: '#7cc0cf', cold: 1 }, { x: 20.6, y: 10.6, r: 3, color: '#7cc0cf', cold: 1 }, { x: 31, y: 14.6, r: 3, color: '#7cc0cf', cold: 1 }, { x: 16.4, y: 24.6, r: 3, color: '#a98bdd', cold: 1 }, { x: 31.6, y: 7.4, r: 3, color: '#a98bdd', cold: 1 },
        ],
        fx: [{ k: 'mist', shapes: [{ c: [27, 19], r: 5 }, { c: [31, 20.5], r: 4 }, { curve: river.slice(3), r: 2 }, { c: [36, 24], r: 2 }] }, { k: 'dust', shapes: [{ c: [30, 5], r: 4 }] }],
        tokens: [['Brom', 9.6, 10], ['Lise', 13.2, 12.6], ['Orsan', 18, 12], ['Maelle', 22.6, 15.2]],
    };
}

function sceneCrypte() {
    return {
        w: 40, h: 28, seed: 77, base: 'flag',
        carve: { lined: true, shapes: [
            { box: [11, 8, 18, 12] }, { box: [14, 6, 12, 16] },
            { box: [29, 12, 3, 4] }, { box: [32, 9.4, 6.4, 9.2] }, { c: [35.2, 9.4], r: 2.6 },
            { box: [7, 13, 4, 2] }, { box: [1.8, 9, 5.4, 10] },
            { box: [18.5, 21, 3, 4] }, { box: [16, 24.2, 8, 2.8] },
            { box: [18.8, 3, 2.4, 4] }, { box: [14.6, 1.4, 10.8, 2.8] },
            { box: [28, 18.2, 2, 1.6] }, { box: [28.6, 18.2, 1.6, 5] }, { box: [27, 21.4, 8, 5] },
            { box: [8.6, 6, 1.6, 8] }, { box: [3, 1.8, 8, 5] }, { c: [10.4, 23], r: 2.9 }, { box: [10.4, 19.6, 1.8, 2] }, { box: [4, 22.2, 4, 1.6] },
        ] },
        terrain: [
            { mat: 'slab', hard: true, shapes: [{ box: [18, 6, 4, 16] }, { box: [11, 13, 18, 2] }] },
            { mat: 'marble', hard: true, shapes: [{ box: [32, 9.4, 6.4, 9.2] }, { c: [35.2, 9.4], r: 2.6 }] },
            { mat: 'sandstone', hard: true, shapes: [{ box: [14.6, 1.4, 10.8, 2.8] }] },
            { mat: 'earth', rough: .9, shapes: [{ c: [26.6, 8.6], r: 2.9 }, { c: [29, 8], r: 2 }, { c: [10.4, 23], r: 2 }] },
            { mat: 'mud', rough: .6, shapes: [{ box: [3.2, 2, 7.6, 4.6] }] },
            { mat: 'water', rough: .35, shapes: [{ c: [5.2, 4], r: 2.1 }, { c: [8, 4.6], r: 1.7 }, { c: [3.6, 2.6], r: 1.4 }] },
            { mat: 'moss', rough: .8, shapes: [{ c: [23.8, 10.2], r: 1.2 }, { c: [28, 11], r: 1 }, { c: [10, 6.6], r: .9 }, { c: [12, 19], r: 1 }, { c: [28, 22], r: .8 }] },
        ],
        walls: [
            { a: [11, 13], b: [11, 15], kind: 'stone', t: .4, open: [{ at: .3, len: 1.4, k: 'door' }] },
            { a: [29.1, 12], b: [29.1, 16], kind: 'stone', t: .4, open: [{ at: 1.1, len: 1.8, k: 'ajar' }] },
            { a: [18.5, 22.1], b: [21.5, 22.1], kind: 'stone', t: .4, open: [{ at: .7, len: 1.6, k: 'door' }] },
            { a: [18.8, 5.4], b: [21.2, 5.4], kind: 'stone', t: .4, open: [{ at: .5, len: 1.4, k: 'door' }] },
            { a: [1.8, 12.6], b: [5, 12.6], kind: 'rubble', t: .45, ruin: .35 }, { a: [1.8, 15.6], b: [4.6, 15.6], kind: 'rubble', t: .45, ruin: .45 },
        ],
        objects: [
            // Nef
            ...[9.4, 18.6].flatMap(y => [13, 16.2, 23.8, 27].filter(x => !(y < 10 && x > 23)).map(x => ob('column', x, y))), ob('stump', 23.8, 9.4), ob('drum', 25.6, 10.8, .5), ob('drum', 27.4, 9, 1.8, { len: 1 }),
            ob('rug', 20, 16.4, PI / 2, { w: 9, hh: 1.7, c: 'red' }), ob('dais', 20, 7.6, 0, { w: 5, hh: 2.6 }), ob('altar', 20, 7.4), ob('candle', 18.6, 7.1), ob('candle', 21.4, 7.1), ob('brazier', 17, 7.6), ob('brazier', 23, 7.6),
            ob('sarco', 14.6, 11.5), ob('sarco', 14.6, 16.4), ob('sarco', 25.4, 16.4, 0, { broken: 1 }), ob('bones', 26.6, 16.8), ob('brazier', 17, 20.6), ob('brazier', 23, 20.6),
            ob('rubble', 26.8, 8.6, 0, { s2: 1.6 }), ob('rubble', 28.2, 10, 0, { s2: 1 }), ob('boulder', 28, 8.6, 0, { s2: .8 }), ob('boulder', 25.2, 8, 1, { s2: .5 }), ob('roots', 28.2, 9, 2.4, { n: 8, s: 1.2 }), ob('roots', 25, 6.6, 3.1, { n: 5 }),
            ob('crack', 21, 12.4, .4, { len: 3 }), ob('crack', 15.4, 14, 1.2, { len: 2 }), ob('stain', 20, 9.6, 0, { c: 'red', s2: .8 }), ob('web', 11.1, 8.1), ob('web', 28.9, 19.9, PI),
            // Chapelle est
            ob('statue', 35.2, 8.4), ob('circle', 35.2, 13.6, 0, { r2: 2, c: 'violet' }), ob('sarco', 35.2, 13.6, 0, { s: 1.05 }), ob('brazier', 33, 10.6), ob('brazier', 37.5, 10.6), ob('column', 33, 17.2, 0, { r2: .34 }), ob('column', 37.4, 17.2, 0, { r2: .34 }), ob('crystal', 35.2, 17.6, 0, { s: .8, c: 'violet' }), ob('crack', 34, 16, .9, { len: 2 }),
            // Ossuaire
            ...[9.9, 11.3, 14, 17, 18.2].map(y => ob('shelf', 2.2, y, -PI / 2, { w: 1.1 })), ob('bones', 3.6, 10.4), ob('bones', 5.6, 11.4, 1), ob('bones', 3.4, 14, 2), ob('bones', 5.8, 16.8, 1), ob('bones', 3.8, 17.4, 3), ob('bones', 5, 14.8), ob('sarco', 6.1, 10.4, 0, { broken: 1, s: .85 }), ob('rubble', 5, 12.6), ob('torch', 4.6, 9.15), ob('web', 7.1, 18.9, PI), ob('stain', 5, 17, 0, { s2: .6 }),
            // Entrée, réserve, salle inondée, crypte sud
            ob('stairs', 20, 26, 0, { w: 2.6, len: 1.8, n: 7, up: 1 }), ob('torch', 17, 24.35), ob('torch', 23, 24.35), ob('barrels', 16.8, 26.2), ob('rubble', 23.3, 26.4, 0, { s2: .6 }),
            ob('chest', 16, 2.2), ob('chest', 24, 2.2), ob('shelf', 18, 1.75, 0, { w: 2.4, books: 1 }), ob('shelf', 21.8, 1.75, 0, { w: 2.4, books: 1 }), ob('table', 20, 2.9, 0, { w: 1.6, hh: .8 }), ob('candle', 20, 2.9), ob('web', 14.7, 1.5), ob('web', 25.3, 1.5, PI / 2),
            ob('lily', 5.2, 4.2), ob('lily', 8, 5), ob('drum', 9.6, 3, .7), ob('column', 4, 5.9, 0, { r2: .36 }), ob('boulder', 10.2, 5.8, 0, { s2: .4 }), ob('roots', 7, 2, PI, { n: 6 }),
            ob('sarco', 29.2, 24.2, PI / 2), ob('sarco', 33, 24.2, PI / 2), ob('brazier', 31.1, 22.2), ob('bones', 31, 25.4), ob('rubble', 34.2, 25.6, 0, { s2: .7 }), ob('barrel', 27.6, 22),
            ob('pit', 10.4, 23.1, 0, { s2: 1.4 }), ob('rubble', 12, 24.4, 0, { s2: .7 }), ob('bones', 8.6, 24), ob('roots', 10.4, 20.8, PI, { n: 6 }), ob('web', 4.1, 22.3),
            ...strew(3, 34, 11.5, 8.5, 17, 11, [['rubble', { s2: .28 }], ['rubble', { s2: .18 }], ['crack', { len: 1 }], ['bones', { s: .6 }]]),
        ],
        lights: [
            ...[[17, 7.6], [23, 7.6], [17, 20.6], [23, 20.6], [33, 10.6], [37.5, 10.6], [31.1, 22.2]].map(([x, y]) => ({ x, y, r: 6, color: '#ffad5c' })),
            ...[[4.6, 9.4], [17, 24.6], [23, 24.6]].map(([x, y]) => ({ x, y, r: 5, color: '#ffbf70' })), { x: 20, y: 2.9, r: 4, color: '#ffcf8a' }, { x: 35.2, y: 17.4, r: 3.5, color: '#a98bdd', cold: 1 },
        ],
        fx: [{ k: 'mist', shapes: [{ box: [3, 2, 8, 5] }, { c: [10.4, 23], r: 2.6 }, { c: [35.2, 13.6], r: 2.6 }] }, { k: 'dust', shapes: [{ c: [25.5, 10], r: 4.5 }] }],
        tokens: [['Brom', 20, 14], ['Lise', 18.8, 18], ['Orsan', 21.4, 17], ['Maelle', 13, 14]],
    };
}
const LOOK_SCENES = { taverne: ['Taverne et rue', sceneTaverne], grotte: ['Grotte', sceneGrotte], crypte: ['Crypte en ruine', sceneCrypte] };

// ── Drawing on the worker pool ──
function lookColors() {
    const out = {}, css = getComputedStyle(document.documentElement);
    for (const k of ['sheet', 'void', 'hatch', 'ink', 'light', 'stone', 'rock', 'flag', 'slab', 'sandstone', 'tile', 'marble', 'plank', 'cobble', 'earth', 'mud', 'sand', 'grass', 'moss', 'water', 'foam', 'ice', 'lava', 'wood', 'woodL', 'iron', 'gold', 'red', 'green', 'blue', 'violet', 'bone', 'sack', 'straw', 'leaf', 'shroom', 'crystal', 'glass', 'fire', 'flame'])
        out[k] = css.getPropertyValue('--map-' + k).trim();
    return out;
}
const lookPool = Array.from({ length: Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 1)) }, () => new Worker('../js/aria-ink.js'));

// The whole map, tile by tile; the pool keeps nothing from one scene to the next.
function lookRender(prepared, wash, px) {
    const w = Math.round(prepared.w * px), h = Math.round(prepared.h * px), cv = document.createElement('canvas'), tiles = [], ms = [];
    cv.width = w; cv.height = h;
    const g = cv.getContext('2d'), colors = lookColors();
    for (let y = 0; y < h; y += TILE) for (let x = 0; x < w; x += TILE) tiles.push({ id: tiles.length, x, y, w: Math.min(TILE, w - x), h: Math.min(TILE, h - y), px });
    const t0 = performance.now(), total = tiles.length;
    return new Promise((ok, no) => {
        for (const wk of lookPool) {
            const next = () => { const t = tiles.shift(); if (t) wk.postMessage(t); };
            wk.onerror = e => no(new Error(e.message));
            wk.onmessage = e => {
                g.drawImage(e.data.bmp, e.data.x, e.data.y); e.data.bmp.close(); ms.push(e.data.ms);
                if (ms.length === total) ok({ cv, ms, all: performance.now() - t0 }); else next();
            };
            wk.postMessage({ prepared, colors, wash });
            next();
        }
    });
}

// ── Animated layer ── one WebGL2 canvas over the picture, under the darkness.
const FLAME = { hearth: [0, .1, .3], torch: [0, .1, .13], brazier: [0, 0, .26], campfire: [0, 0, .3], candle: [0, 0, .06], lamp: [0, -.45, .09] };
const _FX_VS = `#version 300 es
in vec2 p; uniform vec4 box; uniform vec2 size; out vec2 w;
void main() { w = box.xy + p * box.zw; gl_Position = vec4(w.x / size.x * 2. - 1., 1. - w.y / size.y * 2., 0., 1.); }`;
const _FX_FS = `#version 300 es
precision highp float;
in vec2 w; out vec4 o;
uniform int mode; uniform float t; uniform vec2 size; uniform sampler2D zone; uniform sampler2D flow;
uniform vec3 at; uniform float seed; uniform vec3 foam, mist, fire, flame;
float h(vec2 p) { p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { return n(p) * .55 + n(p * 2.1 + 7.) * .3 + n(p * 4.3 + 19.) * .15; }
// Light lines on the water: where a drifting noise crosses its middle.
float ripple(vec2 p) { return smoothstep(.07, 0., abs(n(p) - .5)) * smoothstep(.35, .7, n(p * .37 + 31.)); }
void zones() {
    vec4 z = texture(zone, w / size), c = vec4(0.);
    if (z.r > .01) {
        vec2 f = texture(flow, w / size).rg * 2. - 1.;
        float s = length(f);
        // Two phases of the same drift, faded in turn, so the pattern never stretches.
        vec2 d = s > .1 ? f * .9 : vec2(.12, .09);
        float a = fract(t * .25), b = fract(t * .25 + .5), k = abs(a * 2. - 1.);
        vec2 q = w * 1.9, q2 = s > .1 ? vec2(dot(q, f / s) * .55, dot(q, vec2(-f.y, f.x) / s) * 1.5) : q * vec2(.8, 1.3);
        vec2 dir = s > .1 ? vec2(s * 1.5, 0.) : d * 2.;
        float r = mix(ripple(q2 - dir * a * 4.), ripple(q2 + 17.3 - dir * b * 4.), k);
        float sh = n(w * .8 + vec2(t * .25, -t * .17)) - .5;
        c.rgb += foam * (r * .42 + max(0., sh) * .12) * z.r;
        c.a += max(0., -sh) * .22 * z.r;
    }
    if (z.g > .01) {
        float m = fbm(w * .42 + vec2(t * .11, t * .04) + fbm(w * .3 - t * .05) * 1.4);
        float a = smoothstep(.38, .85, m) * .5 * z.g;
        c = c * (1. - a) + vec4(mist * a, a);
    }
    if (z.b > .01) {   // rain: short slanted strokes, and rings where it lands
        vec2 q = vec2(w.x + w.y * .18, w.y) * vec2(3.4, .7); q.y -= t * 5.5;
        vec2 i = floor(q), f = fract(q);
        float r = step(.62, h(i)) * smoothstep(.1, 0., abs(f.x - .5)) * smoothstep(0., .5, f.y) * smoothstep(.55, .5, f.y);
        vec2 q2 = w * 1.6, i2 = floor(q2); float tt = t * 1.3 + h(i2) * 7., k = fract(tt);
        vec2 c2 = fract(q2) - .5 - (vec2(h(i2 + floor(tt)), h(i2 - floor(tt))) - .5) * .5;
        float ring = smoothstep(.035, 0., abs(length(c2) - k * .22)) * (1. - k) * step(.45, h(i2 + floor(tt) * 3.));
        c.rgb += foam * (r * .2 + ring * .28) * z.b;
    }
    if (z.a > .01) {   // dust in the air
        vec2 q = w * 1.2 + vec2(sin(t * .2) * .3, -t * .08); vec2 i = floor(q);
        vec2 p = fract(q) - .5 - (vec2(h(i), h(i + 9.)) - .5) * .7;
        c.rgb += flame * smoothstep(.05, 0., length(p)) * (.5 + .5 * sin(t * 1.7 + h(i) * 40.)) * .55 * z.a * step(.4, h(i + 4.));
    }
    o = c;
}
void fires() {
    vec2 p = (w - at.xy) / at.z;
    float d = length(p), f = fbm(vec2(atan(p.y, p.x) * 1.6 + seed, d * 1.6 - t * 2.4) + seed * 9.);
    float fl = n(vec2(t * 6. + seed * 40., seed)) * .5 + n(vec2(t * 2.1, seed * 7.)) * .5;
    float core = smoothstep(1.25, .1, d + (f - .5) * 1.3), hot = smoothstep(.75, 0., d + (f - .5) * .7);
    vec3 c = fire * core * (.35 + .4 * fl) + flame * hot * (.25 + .5 * fl) + fire * exp(-d * .85) * .16 * fl;
    if (at.z > .12) for (int i = 0; i < 5; i++) {   // embers, carried up and to the side
        float k = float(i), q = t * .45 + k * .37 + seed * 3., a = fract(q), j = floor(q);
        vec2 e = vec2(h(vec2(j, k + seed)) - .5, h(vec2(k, j)) - .5) * 1.2 + vec2(a * 1.5 + sin(a * 9. + k) * .3, -a * 4.);
        c += fire * smoothstep(.16, .02, length(p - e)) * (1. - a) * 1.2;
    }
    o = vec4(c * smoothstep(6., 4., d), 0.);
}
void main() { if (mode == 0) zones(); else fires(); }`;

class LookFx {
    constructor(cv) {
        this.cv = cv;
        const gl = this.gl = cv.getContext('webgl2', { alpha: true, antialias: false, depth: false, powerPreference: 'low-power' });
        if (!gl) return;
        const pr = gl.createProgram();
        for (const [type, src] of [[gl.VERTEX_SHADER, _FX_VS], [gl.FRAGMENT_SHADER, _FX_FS]]) {
            const s = gl.createShader(type);
            gl.shaderSource(s, src); gl.compileShader(s);
            if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.error('[LOOK]', gl.getShaderInfoLog(s));
            gl.attachShader(pr, s);
        }
        gl.linkProgram(pr); gl.useProgram(pr);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
        const a = gl.getAttribLocation(pr, 'p');
        gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
        this.u = {};
        for (const k of ['box', 'size', 'mode', 't', 'zone', 'flow', 'at', 'seed', 'foam', 'mist', 'fire', 'flame']) this.u[k] = gl.getUniformLocation(pr, k);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const col = lookColors(), rgb = k => [1, 3, 5].map(i => parseInt(col[k].slice(i, i + 2), 16) / 255);
        gl.uniform3fv(this.u.foam, rgb('foam')); gl.uniform3fv(this.u.mist, rgb('foam').map(v => v * .8)); gl.uniform3fv(this.u.fire, rgb('fire')); gl.uniform3fv(this.u.flame, rgb('flame'));
        gl.uniform1i(this.u.zone, 0); gl.uniform1i(this.u.flow, 1);
    }
    // The zones of a scene as two small textures: what moves where, and which way water runs.
    set(scene, pr) {
        this.pr = pr;
        const gl = this.gl;
        if (!gl) return;
        const k = 8, w = pr.w * k, h = pr.h * k, data = new Uint8Array(w * h * 4), dir = new Uint8Array(w * h * 4).fill(128);
        const cv = new OffscreenCanvas(w, h), g = cv.getContext('2d', { willReadFrequently: true });
        const chan = (i, blur, draw) => {
            g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, h); g.fillStyle = '#fff'; g.filter = blur ? `blur(${blur * k}px)` : 'none';
            g.setTransform(k, 0, 0, k, 0, 0); draw();
            const d = g.getImageData(0, 0, w, h).data;
            for (let q = 0; q < w * h; q++) data[q * 4 + i] = Math.max(data[q * 4 + i], d[q * 4 + 3]);
        };
        pr.terrain.filter(t => t.mat === 'water').forEach(t => chan(0, .12, () => g.fill(_inkPath(t.loops))));
        for (const f of pr.fx) {
            if (f.k === 'rain') chan(2, .1, () => { g.fillRect(0, 0, pr.w, pr.h); g.filter = 'none'; f.outdoor.forEach(r => g.clearRect(...r)); });
            else chan(f.k === 'mist' ? 1 : 3, 1, () => g.fill(_inkPath(inkRegion(f.shapes, pr.w, pr.h, { res: 4, open: true }))));
        }
        // Mist and dust stay off the solid rock.
        if (pr.carve) {
            g.setTransform(k, 0, 0, k, 0, 0); g.filter = 'none'; g.clearRect(0, 0, pr.w, pr.h); g.fill(_inkPath(pr.carve));
            const d = g.getImageData(0, 0, w, h).data;
            for (let q = 0; q < w * h; q++) for (const i of [0, 1, 3]) data[q * 4 + i] = data[q * 4 + i] * d[q * 4 + 3] / 255;
        }
        if (scene.flow) {
            const c = inkCurve(scene.flow, .5);
            for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
                let best = 1e9, at = 1;
                for (let i = 1; i < c.length; i++) { const d = (c[i][0] - x / k) ** 2 + (c[i][1] - y / k) ** 2; if (d < best) { best = d; at = i; } }
                const dx = c[at][0] - c[at - 1][0], dy = c[at][1] - c[at - 1][1], l = Math.hypot(dx, dy) || 1, s = Math.max(.25, 1 - Math.sqrt(best) / 4), q = (y * w + x) * 4;
                dir[q] = 128 + dx / l * s * 127; dir[q + 1] = 128 + dy / l * s * 127;
            }
        }
        [data, dir].forEach((d, i) => {
            gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, d);
            for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, p, v);
        });
        this.flames = pr.objects.filter(o => FLAME[o.k]).map(o => {
            const [x, y, r] = FLAME[o.k], a = o.r || 0, s = o.s || 1;
            return { x: o.x + (x * Math.cos(a) - y * Math.sin(a)) * s, y: o.y + (x * Math.sin(a) + y * Math.cos(a)) * s, r: r * s, seed: inkHash(o.x * 10, o.y * 10) };
        });
    }
    draw(t) {
        const q = MAP_ANIM[mapAnimLevel()], { gl, u, pr } = this;
        this.cv.style.display = q.fps ? '' : 'none';
        if (!gl || !pr || !q.fps || t - (this.last || 0) < 1000 / q.fps - 4) return;
        this.last = t;
        const k = q.px * 2 / Math.max(pr.w, pr.h), w = Math.round(pr.w * k), h = Math.round(pr.h * k);
        if (this.cv.width !== w || this.cv.height !== h) { this.cv.width = w; this.cv.height = h; }
        gl.viewport(0, 0, w, h); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform2f(u.size, pr.w, pr.h); gl.uniform1f(u.t, t / 1000 % 1000);
        gl.uniform1i(u.mode, 0); gl.uniform4f(u.box, 0, 0, pr.w, pr.h); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.uniform1i(u.mode, 1);
        for (const f of this.flames) {
            gl.uniform3f(u.at, f.x, f.y, f.r); gl.uniform1f(u.seed, f.seed);
            gl.uniform4f(u.box, f.x - f.r * 6, f.y - f.r * 6, f.r * 12, f.r * 12); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
    }
}

// ── Page ──
const lookSay = t => { document.getElementById('look-status').textContent = t; };
const lookStage = document.getElementById('look-stage');
window._fileUrl = u => u;   // the picture is a blob: of our own
let lookNow = null, lookFx = null;

function lookState() {
    const { scene, pr, px, v } = lookNow, url = SUPABASE_URL + '/storage/v1/object/public/bench/look-' + LOOK.scene + '.json';
    _lightGeo.set(url + '?v=' + v, lightGeoCheck(inkGeometry(pr, px)));
    return {
        kind: 'tactique', mapId: 'look-' + LOOK.scene, size: { w: pr.w * px, h: pr.h * px }, name: LOOK_SCENES[LOOK.scene][0],
        grid: { cell: px, ox: 0, oy: 0, show: true },
        light: LOOK.light === 'carte' ? null : { mode: LOOK.light, vision: px * 6, url, v, ex: 0, flip: [] },
        tokens: scene.tokens.map(([name, x, y], i) => ({ id: 't' + i, own: 'c' + i, name, size: 1, x: x * px, y: y * px, hp: 1 })),
    };
}
function lookShow() {
    const st = lookState(), l = mapLight(st), light = l ? lightView(st, lightGeometry(l), null) : null;
    for (const k of Object.keys(localStorage)) if (k.startsWith('aria-explore:look')) localStorage.removeItem(k);
    mapView(lookStage, { imageUrl: lookNow.url, vb: mapVB(st), grid: LOOK.light === 'carte' ? null : mapGrid(st), light, explored: light ? exploreMemory(st, light, null) : null,
        title: st.name, kicker: 'Encre v2',
        tokens: LOOK.light === 'carte' ? [] : st.tokens.map(t => ({ id: t.id, x: t.x, y: t.y, size: 1, name: t.name, ini: t.name[0], hp: 1 })) });
    if (!lookFx) {
        const cv = el('canvas', { className: 'map-anim' });
        lookStage.querySelector('.map-anim').before(cv);
        lookFx = new LookFx(cv);
        const loop = t => { lookFx.draw(t); requestAnimationFrame(loop); };
        requestAnimationFrame(loop);
    }
    if (lookFx.of !== lookNow) { lookFx.of = lookNow; lookFx.set(lookNow.scene, lookNow.pr); }
}
async function lookDraw() {
    lookSay('dessin…');
    const t0 = performance.now(), scene = LOOK_SCENES[LOOK.scene][1](), pr = inkPrepare(scene), prep = performance.now() - t0;
    const { cv, ms, all } = await lookRender(pr, LOOK.wash === 'fort' ? 1 : .45, LOOK.px);
    const blob = await new Promise(r => cv.toBlob(r, 'image/webp', .92));
    if (lookNow) URL.revokeObjectURL(lookNow.url);
    lookNow = { scene, pr, px: LOOK.px, url: URL.createObjectURL(blob), v: (LOOK.scene + LOOK.px).replace(/\W/g, '') };
    lookShow();
    lookSay(`${cv.width}×${cv.height} · préparation ${prep.toFixed(0)} ms · dessin ${all.toFixed(0)} ms (${ms.length} tuiles)`);
    window.LOOKED = (window.LOOKED || 0) + 1;
}
let lookBusy = Promise.resolve();
const lookGo = fn => lookBusy = lookBusy.then(fn).catch(e => { console.error(e); lookSay('erreur : ' + e.message); });

const pct = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
async function lookFrames(n, step) {
    const gaps = [];
    let last = await new Promise(requestAnimationFrame);
    for (let i = 0; i < n; i++) { step(i); const t = await new Promise(requestAnimationFrame); gaps.push(t - last); last = t; }
    return `p50 ${pct(gaps, .5).toFixed(1)} p95 ${pct(gaps, .95).toFixed(1)} max ${Math.max(...gaps).toFixed(0)}`;
}
async function lookMeasure() {
    const lines = [`${lookPool.length} workers · dpr ${devicePixelRatio} · ${innerWidth}×${innerHeight}`];
    for (const k in LOOK_SCENES) {
        lookSay('mesure ' + k + '…');
        const t0 = performance.now(), pr = inkPrepare(LOOK_SCENES[k][1]()), prep = performance.now() - t0;
        const px = Math.floor(6144 / Math.max(pr.w, pr.h));
        await lookRender(pr, 1, 20);   // warm: the paths of the scene are built once per worker
        const r = await lookRender(pr, 1, px), t1 = performance.now();
        const blob = await new Promise(q => r.cv.toBlob(q, 'image/webp', .9)), enc = performance.now() - t1;
        // One 512 px tile again at editing scale, as a finished ink stroke would ask.
        const e = await lookRender(pr, 1, 64);
        lines.push(`${k.padEnd(8)} préparation ${prep.toFixed(0)} ms · export ${r.cv.width}×${r.cv.height} ${r.all.toFixed(0)} ms (tuile p50 ${pct(r.ms, .5).toFixed(0)} p95 ${pct(r.ms, .95).toFixed(0)}) · webp ${enc.toFixed(0)} ms, ${(blob.size / 1e6).toFixed(1)} Mo · écran 64 px/case ${e.all.toFixed(0)} ms (tuile p50 ${pct(e.ms, .5).toFixed(0)} p95 ${pct(e.ms, .95).toFixed(0)})`);
    }
    const { pr, px } = lookNow;
    lines.push('déplacement avec animations (ms) ' + await lookFrames(180, i => mapViewSetView(lookStage, { x: pr.w * px * (.5 + .2 * Math.sin(i / 15)), y: pr.h * px / 2, k: 2.5 })));
    lines.push('zoom avec animations (ms)        ' + await lookFrames(180, i => mapViewSetView(lookStage, { x: pr.w * px / 2, y: pr.h * px / 2, k: 2.2 + Math.sin(i / 20) * 1.2 })));
    mapViewSetView(lookStage, { x: pr.w * px / 2, y: pr.h * px / 2, k: 1 });
    document.getElementById('look-out').textContent = lines.join('\n');
    lookSay('mesures en bas de page');
    window.LOOK_MEASURES = lines;
}
function lookSet(id, key, opts, redraw) {
    const box = document.getElementById(id);
    const draw = () => fill(box, ...opts.map(([v, name]) => el('button', { textContent: name, className: LOOK[key] === v ? 'on' : '',
        onclick: () => { LOOK[key] = v; draw(); lookGo(redraw ? lookDraw : lookShow); } })));
    draw();
}
lookSet('look-scene', 'scene', Object.entries(LOOK_SCENES).map(([k, v]) => [k, v[0]]), true);
lookSet('look-wash', 'wash', [['leger', 'Lavis léger'], ['fort', 'Lavis fort']], true);
lookSet('look-light', 'light', [['carte', 'Carte seule'], ['jour', 'Jour'], ['nuit', 'Nuit']], false);
const lookAnimBtn = document.getElementById('look-anim');
lookAnimBtn.textContent = mapAnimLabel();
lookAnimBtn.onclick = () => mapAnimCycle(lookAnimBtn);
document.getElementById('look-measure').onclick = () => lookGo(lookMeasure);
lookGo(lookDraw);
if (_lookQ.has('mesures')) lookGo(lookMeasure);
