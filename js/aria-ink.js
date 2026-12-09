// Ink look of the Atelier v2 maps (specs/2026-12-02-atelier-v2-design.md §6), phase 1 prototype:
// ink and wash, cast shadows, paper grain, worn edges. Only aria-look.html uses it.
//
// inkPrepare(scene) turns a scene (cells, plain data) into what is drawn; inkTile() draws any
// rectangle of it at any scale, the same pixels whichever tile they fall in: every mark comes
// from a hash of its place. The file is also its own worker: { prepared, colors, wash } once,
// then { id, x, y, w, h, px } per tile, answered by an ImageBitmap.

function inkHash(x, y, k = 0) {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(k | 0, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = Math.imul(h ^ (h >>> 16), 1103515245);
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
function inkRng(seed) {
    return () => {
        seed = seed + 0x6D2B79F5 | 0;
        let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}
function inkNoise(x, y, k = 0, wrap = 0) {
    const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j;
    const u = f * f * (3 - 2 * f), v = g * g * (3 - 2 * g);
    const h = wrap ? (a, b) => inkHash((a % wrap + wrap) % wrap, (b % wrap + wrap) % wrap, k) : (a, b) => inkHash(a, b, k);
    const a = h(i, j), b = h(i + 1, j), c = h(i, j + 1), d = h(i + 1, j + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function inkFbm(x, y, k = 0, oct = 3, wrap = 0) {
    let s = 0, a = .5, n = 0;
    for (let o = 0; o < oct; o++) { s += a * inkNoise(x, y, k + o * 17, wrap); n += a; x *= 2; y *= 2; wrap *= 2; a *= .5; }
    return s / n;
}

// ── Free shapes ──
// A region is a list of shapes merged into contours: { c: [x, y], r } disc, { cap: [[x, y, r?]…], r }
// thick curve, { box: [x, y, w, h], round? }, { poly: [[x, y]…] }; cut: true takes it away.
// `rough` bends the edge, in cells.

function inkCurve(pts, step = .25) {   // Catmull-Rom through the points, extra values blended too
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[Math.max(0, i - 1)], b = pts[i], c = pts[i + 1], d = pts[Math.min(pts.length - 1, i + 2)];
        const n = Math.max(1, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / step));
        for (let q = 0; q < n; q++) {
            const t = q / n, t2 = t * t, t3 = t2 * t;
            out.push(b.map((_, k) => .5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t3)));
        }
    }
    out.push(pts[pts.length - 1]);
    return out;
}
function _inkSeg(x, y, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l)) : 0;
    return [Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t), t];
}
function _inkDist(s, x, y) {
    if (s.c) return Math.hypot(x - s.c[0], y - s.c[1]) - s.r;
    if (s.box) {
        const [bx, by, w, h] = s.box, r = s.round || 0;
        const qx = Math.abs(x - bx - w / 2) - w / 2 + r, qy = Math.abs(y - by - h / 2) - h / 2 + r;
        return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
    }
    if (s.cap) {
        let d = Infinity;
        for (let i = 1; i < s.cap.length; i++) {
            const a = s.cap[i - 1], b = s.cap[i], [e, t] = _inkSeg(x, y, a, b), ra = a[2] ?? s.r, rb = b[2] ?? s.r;
            d = Math.min(d, e - ra - (rb - ra) * t);
        }
        return d;
    }
    let d = Infinity, inside = false;
    for (let i = 0, p = s.poly, j = p.length - 1; i < p.length; j = i++) {
        d = Math.min(d, _inkSeg(x, y, p[j], p[i])[0]);
        if ((p[i][1] > y) !== (p[j][1] > y) && x < (p[j][0] - p[i][0]) * (y - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) inside = !inside;
    }
    return inside ? -d : d;
}
// The contours of a region, floor always on the left of the way they run.
function inkRegion(shapes, W, H, { rough = 0, seed = 1, res = 5, open = false } = {}) {
    shapes = shapes.map(s => s.curve ? { ...s, cap: inkCurve(s.curve, .5) } : s);
    const m = open ? 1.5 : 0, nx = Math.round((W + 2 * m) * res) + 3, ny = Math.round((H + 2 * m) * res) + 3, f = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const x = (i - 1) / res - m, y = (j - 1) / res - m;
        let d = 1e3;
        if (i && j && i < nx - 1 && j < ny - 1) {
            for (const s of shapes) d = s.cut ? Math.max(d, -_inkDist(s, x, y)) : Math.min(d, _inkDist(s, x, y));
            if (rough && Math.abs(d) < rough * 2 + .5) d += (inkFbm(x * .9, y * .9, seed, 3) - .5) * 2 * rough + (inkNoise(x * 3.1, y * 3.1, seed + 5) - .5) * rough * .5;
        } else d = .4;
        f[j * nx + i] = d;
    }
    const next = new Map(), at = new Map();
    const pt = (i, j, vert) => {
        const id = (j * nx + i) * 2 + (vert ? 1 : 0);
        if (!at.has(id)) {
            const a = f[j * nx + i], b = vert ? f[(j + 1) * nx + i] : f[j * nx + i + 1], t = a / (a - b);
            at.set(id, [(i - 1 + (vert ? 0 : t)) / res - m, (j - 1 + (vert ? t : 0)) / res - m]);
        }
        return id;
    };
    const T = { 1: 'LT', 2: 'TR', 4: 'RB', 8: 'BL', 3: 'LR', 6: 'TB', 12: 'RL', 9: 'BT', 7: 'LB', 11: 'BR', 13: 'RT', 14: 'TL', 5: 'LTRB', 10: 'TRBL' };
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
        const k = (f[j * nx + i] < 0) | (f[j * nx + i + 1] < 0) << 1 | (f[(j + 1) * nx + i + 1] < 0) << 2 | (f[(j + 1) * nx + i] < 0) << 3;
        const c = T[k];
        if (!c) continue;
        const e = s => s === 'T' ? pt(i, j, false) : s === 'B' ? pt(i, j + 1, false) : s === 'L' ? pt(i, j, true) : pt(i + 1, j, true);
        for (let q = 0; q < c.length; q += 2) next.set(e(c[q]), e(c[q + 1]));
    }
    const loops = [];
    for (const start of [...next.keys()]) {
        if (!next.has(start)) continue;
        const loop = [];
        for (let k = start; next.has(k);) { const n = next.get(k); next.delete(k); loop.push(at.get(k)); k = n; }
        if (loop.length > 3) loops.push(loop);
    }
    return loops;
}
// Fewer points, at most `tol` away.
function inkSimplify(p, tol) {
    if (p.length < 3) return p;
    const keep = new Uint8Array(p.length), todo = [[0, p.length - 1]];
    keep[0] = keep[p.length - 1] = 1;
    while (todo.length) {
        const [a, b] = todo.pop();
        let best = tol, at = -1;
        for (let i = a + 1; i < b; i++) { const d = _inkSeg(p[i][0], p[i][1], p[a], p[b])[0]; if (d > best) { best = d; at = i; } }
        if (at > 0) { keep[at] = 1; todo.push([a, at], [at, b]); }
    }
    return p.filter((_, i) => keep[i]);
}

// ── Scene → what is drawn ──
// scene: { w, h, seed, base, carve?: { shapes, rough, lined }, terrain: [{ mat, shapes, rough, dir? }],
//   walls: [{ a, b, kind, t, ruin?, open: [{ at, len, k: 'door' | 'ajar' | 'window' | 'gap' }] }],
//   objects: [{ k, x, y, r, s, … }], lights: [{ x, y, r, color }], fx: [{ k, shapes | x, y … }] }
function inkPrepare(sc) {
    const box = loops => {
        const b = [1e9, 1e9, -1e9, -1e9];
        loops.forEach(l => l.forEach(([x, y]) => { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }));
        return b;
    };
    const out = { w: sc.w, h: sc.h, seed: sc.seed, base: sc.base, objects: sc.objects, lights: sc.lights, fx: sc.fx || [], lined: !!sc.carve?.lined };
    if (sc.carve) out.carve = inkRegion(sc.carve.shapes, sc.w, sc.h, { rough: sc.carve.rough || 0, seed: sc.seed, res: sc.carve.rough ? 4 : 8 });
    out.terrain = (sc.terrain || []).map((t, i) => {
        const loops = inkRegion(t.shapes, sc.w, sc.h, { rough: t.rough || 0, seed: sc.seed + 31 * (i + 1), res: t.rough ? 5 : 8, open: true });
        return { mat: t.mat, dir: t.dir || 0, loops, box: box(loops), hard: !!t.hard };
    });
    out.walls = []; out.doors = []; out.windows = [];
    for (const w of sc.walls || []) {
        const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), a = Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]);
        const at = d => [w.a[0] + Math.cos(a) * d, w.a[1] + Math.sin(a) * d];
        let from = 0;
        for (const o of [...(w.open || [])].sort((p, q) => p.at - q.at)) {
            if (o.at > from) out.walls.push({ p: at(from), len: o.at - from, a, kind: w.kind, t: w.t, ruin: w.ruin || 0, s0: from === 0, s1: false });
            const e = { p: at(o.at), len: o.len, a, t: w.t, k: o.k, kind: w.kind };
            if (o.k === 'window') out.windows.push(e); else if (o.k !== 'gap') out.doors.push(e);
            from = o.at + o.len;
        }
        if (len > from) out.walls.push({ p: at(from), len: len - from, a, kind: w.kind, t: w.t, ruin: w.ruin || 0, s0: from === 0, s1: true });
    }
    return out;
}
// The geometry file of the player engine (aria-mapgen.js shape), in pixels.
function inkGeometry(pr, px) {
    const k = p => p.map(v => Math.round(v * px * 10) / 10);
    const line = o => [k(o.p), k([o.p[0] + Math.cos(o.a) * o.len, o.p[1] + Math.sin(o.a) * o.len])];
    return { size: { w: pr.w * px, h: pr.h * px }, grid: { cell: px, ox: 0, oy: 0 },
             walls: [...pr.walls.filter(w => w.kind !== 'fence' && w.ruin < .7).map(line), ...(pr.carve || []).map(l => inkSimplify([...l, l[0]], .07).map(k))],
             seeThrough: pr.windows.map(line), doors: pr.doors.map(d => ({ a: line(d)[0], b: line(d)[1], closed: d.k === 'door' })),
             lights: pr.lights.map(l => ({ x: l.x * px, y: l.y * px, r: l.r * px, color: l.color })) };
}

// ── Drawing helpers ──
const INK_SUN = [.62, .78];   // the way shadows fall

function _inkPath(loops) {
    const p = new Path2D();
    loops.forEach(l => { l.forEach(([x, y], i) => i ? p.lineTo(x, y) : p.moveTo(x, y)); p.closePath(); });
    return p;
}
// A pen stroke of uneven width along the points, as a filled outline.
function _inkRibbon(path, pts, w, seed, wob = 0) {
    const L = [], R = [];
    for (let i = 0; i < pts.length; i++) {
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
        let dx = b[0] - a[0], dy = b[1] - a[1];
        const l = Math.hypot(dx, dy) || 1, x = pts[i][0], y = pts[i][1];
        dx /= l; dy /= l;
        const n = inkNoise(x * 2.3, y * 2.3, seed), k = w * (.45 + 1.1 * n) / 2, o = wob ? (inkNoise(x * 1.7, y * 1.7, seed + 9) - .5) * wob : 0;
        L.push([x - dy * (k + o), y + dx * (k + o)]); R.push([x + dy * (k - o), y - dx * (k - o)]);
    }
    L.forEach(([x, y], i) => i ? path.lineTo(x, y) : path.moveTo(x, y));
    for (let i = R.length - 1; i >= 0; i--) path.lineTo(R[i][0], R[i][1]);
    path.closePath();
}
function _inkSteps(x1, y1, x2, y2, step = .2) {
    const n = Math.max(1, Math.round(Math.hypot(x2 - x1, y2 - y1) / step));
    return Array.from({ length: n + 1 }, (_, i) => [x1 + (x2 - x1) * i / n, y1 + (y2 - y1) * i / n]);
}
// Paths kept by 4-cell square, so a tile only draws its own.
class _InkChunks {
    constructor() { this.m = new Map(); }
    at(x, y) { const k = Math.floor(x / 4) * 1000 + Math.floor(y / 4); let p = this.m.get(k); if (!p) this.m.set(k, p = new Path2D()); return p; }
    each(b, fn) {
        for (let i = Math.floor(b[0] / 4) - 1; i <= Math.floor(b[2] / 4) + 1; i++) for (let j = Math.floor(b[1] / 4) - 1; j <= Math.floor(b[3] / 4) + 1; j++) {
            const p = this.m.get(i * 1000 + j);
            if (p) fn(p);
        }
    }
}

// The palette, at a wash strength: 1 full colour, lower goes towards sepia of the same value.
function _inkPalette(colors, wash) {
    const rgb = {};
    for (const k in colors) {
        const h = colors[k].replace('#', ''), c = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
        const l = c[0] * .3 + c[1] * .55 + c[2] * .15, sep = [l * 1.1 + 5, l * .99, l * .8];
        rgb[k] = c.map((v, i) => Math.round(Math.min(255, sep[i] + (v - sep[i]) * wash)));
    }
    const css = (k, a = 1, l = 0) => {
        const c = rgb[k] || rgb.ink, f = v => Math.max(0, Math.min(255, Math.round(l < 0 ? v * (1 + l) : v + (255 - v) * l)));
        return `rgba(${f(c[0])},${f(c[1])},${f(c[2])},${a})`;
    };
    return { css, wash };
}
function _inkPattern(size, fn) {
    const cv = new OffscreenCanvas(size, size), g = cv.getContext('2d'), im = g.createImageData(size, size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const [v, a] = fn(x, y), i = (y * size + x) * 4;
        im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = a;
    }
    g.putImageData(im, 0, 0);
    return cv;
}
let _inkPats = null;
function _inkPatterns() {
    return _inkPats ||= {
        wash: _inkPattern(256, (x, y) => { const n = inkFbm(x / 32, y / 32, 3, 4, 8); return [Math.max(0, Math.min(255, 128 + (n - .5) * 230)), 255]; }),
        pool: _inkPattern(256, (x, y) => { const n = inkFbm(x / 42.667, y / 42.667, 77, 4, 6), e = Math.abs(n - .5); return [0, Math.max(0, 70 - e * 1100) + Math.max(0, n - .55) * 190]; }),
        grain: _inkPattern(256, (x, y) => { const n = inkHash(x, y, 5) * .6 + inkHash(x >> 1, y >> 1, 6) * .4; return [128 + (n - .5) * 150, 255]; }),
    };
}

// ── Materials ──
// Each draws its marks over the cells of b = [x0, y0, x1, y1], already clipped to its region.
const _inkCells = (b, step, fn) => {
    for (let j = Math.floor(b[1] / step) - 1; j <= Math.ceil(b[3] / step); j++) for (let i = Math.floor(b[0] / step) - 1; i <= Math.ceil(b[2] / step); i++) fn(i, j);
};
// Fills sorted by tint, strokes together: a batch of paths.
class _InkBatch {
    constructor(g, P, mat, n = 6, depth = .3) { Object.assign(this, { g, P, mat, n, depth }); this.fills = Array.from({ length: n }, () => new Path2D()); this.ink = new Path2D(); this.hi = new Path2D(); this.dk = new Path2D(); }
    tint(v) { return this.fills[Math.min(this.n - 1, Math.floor(v * this.n))]; }
    flush(w = .035, a = .75, hi = .16) {
        const { g, P } = this;
        this.fills.forEach((p, i) => { g.fillStyle = P.css(this.mat, 1, (i / (this.n - 1) - .55) * this.depth); g.fill(p); });
        g.fillStyle = P.css('ink', .3); g.fill(this.dk);
        g.lineCap = g.lineJoin = 'round';
        g.strokeStyle = P.css('light', hi); g.lineWidth = w * .9; g.stroke(this.hi);
        g.strokeStyle = P.css('ink', a); g.lineWidth = w; g.stroke(this.ink);
    }
}
function _inkStone(B, x, y, w, h, t, i, j, k, jit = .035) {
    const q = n => (inkHash(i, j, k + n) - .5) * 2 * jit, p = B.tint(t);
    const c = [[x + q(1), y + q(2)], [x + w + q(3), y + q(4)], [x + w + q(5), y + h + q(6)], [x + q(7), y + h + q(8)]];
    for (const path of [p, B.ink]) { c.forEach((v, n) => n ? path.lineTo(v[0], v[1]) : path.moveTo(v[0], v[1])); path.closePath(); }
    B.hi.moveTo(c[3][0] + .035, c[3][1] - .05); B.hi.lineTo(c[0][0] + .035, c[0][1] + .035); B.hi.lineTo(c[1][0] - .05, c[1][1] + .035);
}
const INK_MATS = {
    flag(g, P, b, mat = 'flag') {
        const B = new _InkBatch(g, P, mat, 7, .42), sides = [];
        _inkCells(b, 2, (bi, bj) => {
            const cut = (x, y, w, h, d, k) => {
                const r = inkHash(bi * 7 + k, bj, 11);
                if (d > 2 || Math.max(w, h) <= .75 || d > 0 && r < .16) {
                    _inkStone(B, x, y, w, h, inkHash(bi, bj, k + 90) * .7 + .3 * inkNoise(x * .4, y * .4, 8), bi * 13 + k, bj, 20);
                    if (inkHash(bi, bj, k + 60) < .16) {   // a crack across
                        const s = [[x + w * .2 * r, y], [x + w * .4, y + h * .4], [x + w * .55, y + h * .55], [x + w * (.6 + .4 * r), y + h]];
                        s.forEach((p, n) => n ? sides.push(p) : sides.push(null, p));
                    }
                    if (inkHash(bi, bj, k + 70) < .3) for (let q = 0; q < 5; q++) B.dk.rect(x + inkHash(bi, k, q) * w, y + inkHash(bj, k, q + 9) * h, .035, .03);
                    return;
                }
                const f = .35 + .3 * inkHash(bi, bj, k + 30);
                if (w > h || w === h && r < .5) { const s = Math.round(w * f * 4) / 4 || .25; cut(x, y, s, h, d + 1, k * 2 + 1); cut(x + s, y, w - s, h, d + 1, k * 2 + 2); }
                else { const s = Math.round(h * f * 4) / 4 || .25; cut(x, y, w, s, d + 1, k * 2 + 1); cut(x, y + s, w, h - s, d + 1, k * 2 + 2); }
            };
            cut(bi * 2, bj * 2, 2, 2, 0, 0);
        });
        B.flush(.04, .72);
        g.beginPath();
        for (let i = 0, up = true; i < sides.length; i++) { if (!sides[i]) { up = true; continue; } up ? g.moveTo(...sides[i]) : g.lineTo(...sides[i]); up = false; }
        g.lineWidth = .025; g.strokeStyle = P.css('ink', .6); g.stroke();
    },
    slab(g, P, b, mat = 'slab') {   // large even paving
        const B = new _InkBatch(g, P, mat, 6, .3);
        _inkCells(b, 1, (i, j) => _inkStone(B, i, j, 1, 1, ((i + j) & 1) * .35 + inkHash(i, j, 3) * .6, i, j, 40, .015));
        B.flush(.045, .7);
    },
    marble(g, P, b) {
        const B = new _InkBatch(g, P, 'marble', 6, .55), v = new Path2D();
        _inkCells(b, 1, (i, j) => {
            _inkStone(B, i, j, 1, 1, (i + j & 1 ? .72 : .05) + inkHash(i, j, 3) * .25, i, j, 40, .008);
            if (inkHash(i, j, 4) < .6) { const x = i + inkHash(i, j, 5), y = j + inkHash(i, j, 6); v.moveTo(i, y); v.bezierCurveTo(i + .3, y - .2, x, y + .25, i + 1, j + inkHash(i, j, 7)); }
        });
        B.flush(.03, .6, .2);
        g.lineWidth = .018; g.strokeStyle = P.css('light', .22); g.stroke(v);
    },
    plank(g, P, b, mat = 'plank', dir = 0) {
        g.save();
        if (dir) { g.transform(0, 1, 1, 0, 0, 0); b = [b[1], b[0], b[3], b[2]]; }
        const B = new _InkBatch(g, P, mat, 7, .42), grain = new Path2D(), W = .3;
        for (let j = Math.floor(b[1] / W) - 1; j <= Math.ceil(b[3] / W); j++) {
            const off = inkHash(j, 1, 50) * 2.4;
            for (let i = Math.floor((b[0] - off) / 2.4) - 1; i <= Math.ceil(b[2] / 2.4); i++) {
                const l0 = i * 2.4 + off + (inkHash(i, j, 51) - .5) * .8, l1 = (i + 1) * 2.4 + off + (inkHash(i + 1, j, 51) - .5) * .8, y = j * W;
                _inkStone(B, l0, y, l1 - l0, W, inkHash(i, j, 52), i, j, 53, .012);
                for (let q = 0; q < 4; q++) {
                    const gx = l0 + inkHash(i, j, 60 + q) * (l1 - l0) * .6, gl = .3 + inkHash(i, j, 64 + q) * 1.1, gy = y + .05 + inkHash(i, j, 68 + q) * (W - .1);
                    grain.moveTo(gx, gy); grain.quadraticCurveTo(gx + gl / 2, gy + (inkHash(i, j, 72 + q) - .5) * .08, Math.min(l1 - .05, gx + gl), gy);
                }
                if (inkHash(i, j, 80) < .22) { const kx = l0 + .3 + inkHash(i, j, 81) * 1.4, ky = y + W / 2; for (const r of [.05, .085]) { grain.moveTo(kx + r * 1.5, ky); grain.ellipse(kx, ky, r * 1.5, r, 0, 0, 7); } }
                for (const ex of [l0 + .07, l1 - .07]) for (const ey of [.08, .22]) B.dk.rect(ex - .016, y + ey - .016, .032, .032);
            }
        }
        B.flush(.03, .75, .13);
        g.lineWidth = .016; g.strokeStyle = P.css('ink', .4); g.stroke(grain);
        g.restore();
    },
    cobble(g, P, b, mat = 'cobble') {
        g.fillStyle = P.css(mat, 1, -.5); g.fillRect(b[0] - 1, b[1] - 1, b[2] - b[0] + 2, b[3] - b[1] + 2);
        const B = new _InkBatch(g, P, mat, 7, .5), S = .31;
        _inkCells(b, S, (i, j) => {
            const x = (i + (j & 1) * .5 + (inkHash(i, j, 1) - .5) * .28) * S, y = (j + (inkHash(i, j, 2) - .5) * .24) * S;
            const r = S * (.46 + .1 * inkHash(i, j, 3)), n = 6, a0 = inkHash(i, j, 4) * 6, p = B.tint(inkHash(i, j, 5) * .6 + inkNoise(x * .35, y * .35, 6) * .4);
            let first = true;
            for (let k = 0; k <= n; k++) {
                const a = a0 + k % n / n * 6.2832, rr = r * (.84 + .28 * inkHash(i * 9 + k % n, j, 7)), u = x + Math.cos(a) * rr, v = y + Math.sin(a) * rr * .92;
                if (first) { p.moveTo(u, v); B.ink.moveTo(u, v); first = false; } else { p.lineTo(u, v); B.ink.lineTo(u, v); }
            }
            B.hi.moveTo(x - r * .6, y + r * .1); B.hi.lineTo(x - r * .35, y - r * .45); B.hi.lineTo(x + r * .2, y - r * .6);
        });
        B.flush(.026, .75, .2);
    },
    earth(g, P, b, mat = 'earth') {
        const dk = new Path2D(), hi = new Path2D(), st = new Path2D(), sf = new Path2D();
        _inkCells(b, 1, (i, j) => {
            for (let k = 0; k < 16; k++) { const s = .012 + .026 * inkHash(i, j, k + 200); (k & 3 ? dk : hi).rect(i + inkHash(i, j, k + 1), j + inkHash(i, j, k + 101), s * 1.3, s); }
            for (let k = 0; k < 3; k++) {
                if (inkHash(i, j, k + 30) > .3) continue;
                const x = i + inkHash(i, j, k + 33), y = j + inkHash(i, j, k + 36), r = .03 + .05 * inkHash(i, j, k + 39);
                for (const p of [st, sf]) { p.moveTo(x + r, y); p.ellipse(x, y, r, r * .75, inkHash(i, k, j), 0, 7); }
            }
            if (inkHash(i, j, 45) < .5) {
                const x = i + inkHash(i, j, 46), y = j + inkHash(i, j, 47), l = .25 + .4 * inkHash(i, j, 48);
                st.moveTo(x, y); st.quadraticCurveTo(x + l / 2, y - .07, x + l, y + .03);
            }
        });
        g.fillStyle = P.css('ink', .42); g.fill(dk);
        g.fillStyle = P.css('light', .18); g.fill(hi);
        g.fillStyle = P.css(mat, 1, .14); g.fill(sf);
        g.strokeStyle = P.css('ink', .5); g.lineWidth = .022; g.lineCap = 'round'; g.stroke(st);
    },
    mud(g, P, b) {
        const dk = new Path2D(), hi = new Path2D(), ln = new Path2D();
        _inkCells(b, 1, (i, j) => {
            for (let k = 0; k < 3; k++) {
                const x = i + inkHash(i, j, k), y = j + inkHash(i, j, k + 9), r = .08 + .2 * inkHash(i, j, k + 18);
                dk.moveTo(x + r, y); dk.ellipse(x, y, r, r * .5, .2, 0, 7);
                if (inkHash(i, j, k + 50) < .5) { hi.moveTo(x - r * .6, y - r * .2); hi.quadraticCurveTo(x, y - r * .5, x + r * .6, y - r * .15); }
                ln.moveTo(x - r, y); ln.quadraticCurveTo(x, y + r * .8, x + r, y + .02);
            }
        });
        g.fillStyle = P.css('ink', .22); g.fill(dk);
        g.lineCap = 'round'; g.lineWidth = .022; g.strokeStyle = P.css('ink', .4); g.stroke(ln);
        g.strokeStyle = P.css('light', .22); g.stroke(hi);
    },
    sand(g, P, b) {
        const dk = new Path2D(), ln = new Path2D();
        _inkCells(b, 1, (i, j) => {
            for (let k = 0; k < 22; k++) dk.rect(i + inkHash(i, j, k), j + inkHash(i, j, k + 40), .02, .02);
            for (let k = 0; k < 2; k++) if (inkHash(i, j, 90 + k) < .75) {
                const x = i + inkHash(i, j, 92 + k) - .4, y = j + inkHash(i, j, 94 + k);
                ln.moveTo(x, y); ln.bezierCurveTo(x + .3, y - .12, x + .5, y + .12, x + .85, y);
            }
        });
        g.fillStyle = P.css('ink', .35); g.fill(dk);
        g.lineCap = 'round'; g.lineWidth = .02; g.strokeStyle = P.css('ink', .3); g.stroke(ln);
    },
    rock(g, P, b, mat = 'rock') {   // bare rock: facets, cracks, stipple
        const B = new _InkBatch(g, P, mat, 5, .22), ln = new Path2D(), dk = new Path2D();
        _inkCells(b, 1, (i, j) => {
            if (inkHash(i, j, 1) < .8) {
                const x = i + inkHash(i, j, 2), y = j + inkHash(i, j, 3), r = .3 + .5 * inkHash(i, j, 4), n = 6, p = B.tint(inkHash(i, j, 5));
                for (let k = 0; k < n; k++) { const a = k / n * 6.2832 + inkHash(i, j, 6), q = r * (.55 + .5 * inkHash(i * 7 + k, j, 7)); k ? p.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q * .8) : p.moveTo(x + Math.cos(a) * q, y + Math.sin(a) * q * .8); }
                p.closePath();
            }
            if (inkHash(i, j, 20) < .75) {
                let x = i + inkHash(i, j, 21), y = j + inkHash(i, j, 22), a = inkHash(i, j, 23) * 6.3;
                ln.moveTo(x, y);
                for (let k = 0; k < 4; k++) { a += (inkHash(i, j, 24 + k) - .5) * 1.5; x += Math.cos(a) * .17; y += Math.sin(a) * .17; ln.lineTo(x, y); if (k === 1 && inkHash(i, j, 33) < .5) { ln.lineTo(x + Math.cos(a + 1.2) * .16, y + Math.sin(a + 1.2) * .16); ln.moveTo(x, y); } }
            }
            for (let k = 0; k < 9; k++) { const s = .014 + .026 * inkHash(i, j, 70 + k); dk.rect(i + inkHash(i, j, 40 + k), j + inkHash(i, j, 55 + k), s, s); }
        });
        B.fills.forEach((p, k) => { g.fillStyle = P.css(mat, .5, (k / 4 - .5) * .3); g.fill(p); });
        g.fillStyle = P.css('ink', .45); g.fill(dk);
        g.lineCap = g.lineJoin = 'round'; g.lineWidth = .026; g.strokeStyle = P.css('ink', .6); g.stroke(ln);
        g.save(); g.translate(.025, .03); g.lineWidth = .018; g.strokeStyle = P.css('light', .13); g.stroke(ln); g.restore();
    },
    grass(g, P, b, mat = 'grass') {
        const t = [new Path2D(), new Path2D(), new Path2D()], fl = new Path2D();
        _inkCells(b, .5, (i, j) => {
            const n = inkNoise(i * .2, j * .2, 9);
            for (let k = 0; k < (n > .5 ? 3 : 2); k++) {
                if (inkHash(i, j, k + 3) > .35 + n * .6) continue;
                const x = (i + inkHash(i, j, k + 10)) * .5, y = (j + inkHash(i, j, k + 20)) * .5, p = t[Math.floor(inkHash(i, j, k + 30) * 3)];
                for (const d of [-.055, 0, .05]) { p.moveTo(x + d * .3, y); p.quadraticCurveTo(x + d * .4, y - .06, x + d, y - .1 - .05 * inkHash(i, j, k + 40)); }
            }
            if (inkHash(i, j, 60) < .018) { const x = (i + .5) * .5, y = (j + .5) * .5; for (let a = 0; a < 5; a++) { fl.moveTo(x, y); fl.arc(x + Math.cos(a * 1.257) * .04, y + Math.sin(a * 1.257) * .04, .022, 0, 7); } }
        });
        g.lineCap = 'round'; g.lineWidth = .024;
        [['ink', .6, 0], ['light', .2, 0], [mat, 1, -.45]].forEach(([c, a, l], i) => { g.strokeStyle = P.css(c, a, l); g.stroke(t[i]); });
        g.fillStyle = P.css('light', .6); g.fill(fl);
    },
    moss(g, P, b) {
        const bl = [new Path2D(), new Path2D(), new Path2D()], ar = new Path2D();
        _inkCells(b, .34, (i, j) => {
            const x = (i + inkHash(i, j, 1)) * .34, y = (j + inkHash(i, j, 2)) * .34, r = .06 + .1 * inkHash(i, j, 3), p = bl[Math.floor(inkHash(i, j, 4) * 3)];
            p.moveTo(x + r, y); p.arc(x, y, r, 0, 7);
            if (inkHash(i, j, 5) < .5) { ar.moveTo(x + Math.cos(.4) * r, y + Math.sin(.4) * r); ar.arc(x, y, r, .4, 2.4); }
        });
        bl.forEach((p, i) => { g.fillStyle = P.css('moss', .75, (i - 1) * .16); g.fill(p); });
        g.lineWidth = .022; g.strokeStyle = P.css('ink', .5); g.stroke(ar);
    },
    water(g, P, b) {
        const hi = new Path2D(), dk = new Path2D();
        _inkCells(b, 1, (i, j) => {
            for (let k = 0; k < 4; k++) {
                if (inkHash(i, j, k + 1) > .6) continue;
                const x = i + inkHash(i, j, k + 10), y = j + inkHash(i, j, k + 20), l = .25 + .5 * inkHash(i, j, k + 30), p = k & 1 ? hi : dk;
                p.moveTo(x, y); p.bezierCurveTo(x + l * .3, y - .07, x + l * .6, y + .07, x + l, y - .01);
            }
        });
        g.lineCap = 'round'; g.lineWidth = .024; g.strokeStyle = P.css('ink', .35); g.stroke(dk);
        g.strokeStyle = P.css('foam', .3); g.lineWidth = .02; g.stroke(hi);
    },
    ice(g, P, b) {
        const hi = new Path2D();
        _inkCells(b, 1, (i, j) => { for (let k = 0; k < 3; k++) { const x = i + inkHash(i, j, k), y = j + inkHash(i, j, k + 9), l = .3 + .6 * inkHash(i, j, k + 20); hi.moveTo(x, y); hi.lineTo(x + l, y - l * .5); } });
        g.lineWidth = .018; g.strokeStyle = P.css('light', .35); g.stroke(hi);
    },
    lava(g, P, b) {
        const B = new Path2D();
        _inkCells(b, .7, (i, j) => { const x = (i + inkHash(i, j, 1)) * .7, y = (j + inkHash(i, j, 2)) * .7; for (let k = 0; k < 6; k++) { const a = k * 1.047, r = .2 + .16 * inkHash(i * 5 + k, j, 4); k ? B.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r) : B.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r); } B.closePath(); });
        g.fillStyle = P.css('ink', .8); g.fill(B);
    },
};

// ── Objects ──
// Each draws in cells around (0, 0), facing up. p.body() is what casts the shadow; the rest
// is skipped while shadows are drawn. INK_OBJ[k] = { h: height, flat?, top?, draw(p, o) }.
class _InkPen {
    constructor(g, P) { this.g = g; this.P = P; this.mask = false; }
    // Outline tools: fn(path).
    rect(x, y, w, h, j = .02) { const p = new Path2D(), q = () => (this.rnd() - .5) * 2 * j; p.moveTo(x + q(), y + q()); p.lineTo(x + w + q(), y + q()); p.lineTo(x + w + q(), y + h + q()); p.lineTo(x + q(), y + h + q()); p.closePath(); return p; }
    disc(x, y, r, ry = r, rot = 0) { const p = new Path2D(); p.ellipse(x, y, r, ry, rot, 0, 7); p.closePath(); return p; }
    blob(x, y, r, n = 9, j = .22, sq = 1) {
        const p = new Path2D(), a0 = this.rnd() * 6, v = Array.from({ length: n }, (_, k) => { const a = a0 + k / n * 6.2832, q = r * (1 - j + this.rnd() * 2 * j); return [x + Math.cos(a) * q, y + Math.sin(a) * q * sq]; });
        for (let k = 0; k < n; k++) { const c = v[k], d = v[(k + 1) % n], m = [(c[0] + d[0]) / 2, (c[1] + d[1]) / 2]; k ? p.quadraticCurveTo(c[0], c[1], m[0], m[1]) : p.moveTo(m[0], m[1]); }
        p.quadraticCurveTo(v[0][0], v[0][1], (v[0][0] + v[1][0]) / 2, (v[0][1] + v[1][1]) / 2);
        p.closePath();
        return p;
    }
    facet(x, y, r, n = 6, j = .25) {
        const p = new Path2D(), a0 = this.rnd() * 6;
        for (let k = 0; k < n; k++) { const a = a0 + k / n * 6.2832, q = r * (1 - j + this.rnd() * 2 * j); k ? p.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q * .9) : p.moveTo(x + Math.cos(a) * q, y + Math.sin(a) * q * .9); }
        p.closePath(); return p;
    }
    poly(pts) { const p = new Path2D(); pts.forEach(([x, y], i) => i ? p.lineTo(x, y) : p.moveTo(x, y)); p.closePath(); return p; }
    body(path, col, { lw = .04, size = 1, l = 0, round = 0 } = {}) {
        const { g, P } = this;
        if (this.mask) { g.fillStyle = '#000'; g.fill(path); return; }
        const a = -this.r - .0, c = Math.cos(a), s = Math.sin(a), u = [-INK_SUN[0] * c + INK_SUN[1] * s, -INK_SUN[0] * s - INK_SUN[1] * c].map(v => v * size * .6);
        const gr = g.createLinearGradient(u[0], u[1], -u[0], -u[1]);
        gr.addColorStop(0, P.css(col, 1, .22 + l)); gr.addColorStop(.5, P.css(col, 1, l)); gr.addColorStop(1, P.css(col, 1, -.32 + l));
        g.fillStyle = gr; g.fill(path);
        g.lineJoin = 'round'; g.lineWidth = lw; g.strokeStyle = P.css('ink', .92); g.stroke(path);
    }
    fill(path, col, a = 1, l = 0) { if (this.mask) return; this.g.fillStyle = this.P.css(col, a, l); this.g.fill(path); }
    line(path, w = .025, a = .75, col = 'ink', l = 0) { if (this.mask) return; const g = this.g; g.lineCap = g.lineJoin = 'round'; g.lineWidth = w; g.strokeStyle = this.P.css(col, a, l); g.stroke(path); }
    lines(list, w, a, col, l) { if (this.mask) return; const p = new Path2D(); for (const [x1, y1, x2, y2, bx, by] of list) { p.moveTo(x1, y1); bx === undefined ? p.lineTo(x2, y2) : p.quadraticCurveTo(bx, by, x2, y2); } this.line(p, w, a, col, l); }
    inside(path, fn) { if (this.mask) return; this.g.save(); this.g.clip(path); fn(); this.g.restore(); }
    glow(x, y, r, col, a) { if (this.mask) return; const g = this.g, gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, this.P.css(col, a)); gr.addColorStop(1, this.P.css(col, 0)); g.save(); g.globalCompositeOperation = 'lighter'; g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r); g.restore(); }
    grain(x, y, w, h, n, vert) { const L = []; for (let i = 0; i < n; i++) { const u = this.rnd(), v = this.rnd() * .5, k = .2 + this.rnd() * .5; L.push(vert ? [x + w * u, y + h * v, x + w * u, y + h * Math.min(1, v + k), x + w * u + .03, y + h * (v + k / 2)] : [x + w * v, y + h * u, x + w * Math.min(1, v + k), y + h * u, x + w * (v + k / 2), y + h * u + .03]); } this.lines(L, .016, .5); }
    flame(x, y, s) {
        if (this.mask) return;
        this.glow(x, y, s * 4.5, 'fire', .34);
        [['fire', 1, 1], ['flame', .68, 1], ['light', .36, .95]].forEach(([c, k, a]) => this.fill(this.blob(x, y + s * .1 * (1 - k), s * k, 8, .28), c, a));
    }
    // Planks filling a box, along its width.
    boards(x, y, w, h, n, col = 'wood', vert = false) {
        for (let i = 0; i < n; i++) {
            const q = this.rnd();
            this.fill(vert ? this.rect(x + w * i / n, y, w / n, h, .006) : this.rect(x, y + h * i / n, w, h / n, .006), col, .55, (q - .5) * .45);
            if (i) this.lines([vert ? [x + w * i / n, y, x + w * i / n, y + h] : [x, y + h * i / n, x + w, y + h * i / n]], .022, .8);
        }
        this.grain(x, y, w, h, n * 3, vert);
    }
}
function _inkBarrel(p, x, y, r, open) {
    p.body(p.disc(x, y, r), 'wood', { size: r * 2 });
    if (open) { p.fill(p.disc(x, y, r * .76), 'ink', .8); p.fill(p.disc(x + r * .06, y + r * .06, r * .68), 'water', .9, -.2); p.line(p.disc(x, y, r * .76), .025, .9); return; }
    p.lines([-.55, -.2, .15, .5].map(k => [x + r * k, y - r * .75 * Math.sqrt(1 - k * k), x + r * k, y + r * .75 * Math.sqrt(1 - k * k)]), .02, .7);
    p.line(p.disc(x, y, r * .8), .05, .9, 'iron'); p.line(p.disc(x, y, r * .8), .02, .7);
    p.fill(p.disc(x + r * .3, y - r * .1, r * .09), 'ink', .9);
}
function _inkCrown(p, x, y, r, col) {
    const pts = []; for (let k = 0; k < 11; k++) { const a = k / 11 * 6.2832 + p.rnd() * .3, q = r * (.58 + p.rnd() * .16); pts.push([x + Math.cos(a) * q, y + Math.sin(a) * q, r * (.34 + p.rnd() * .12)]); }
    const path = new Path2D(); pts.forEach(([u, v, q]) => { path.moveTo(u + q, v); path.arc(u, v, q, 0, 7); }); path.moveTo(x + r * .7, y); path.arc(x, y, r * .7, 0, 7);
    if (p.mask) { p.body(path, col); return; }
    p.line(path, .1, .95);
    p.fill(path, col, 1, -.42);
    const tuft = (n, spread, dx, dy, rr, l) => { for (let k = 0; k < n; k++) { const a = p.rnd() * 6.28, q = Math.sqrt(p.rnd()) * r * spread, u = x + dx * r + Math.cos(a) * q, v = y + dy * r + Math.sin(a) * q, s = r * rr * (.7 + .6 * p.rnd()); p.fill(p.disc(u, v, s), col, .85, l + (p.rnd() - .5) * .1); const e = new Path2D(); e.arc(u, v, s, -.2 + p.rnd() * .5, 1.9 + p.rnd() * .5); p.line(e, .022, .55); } };
    p.inside(path, () => { tuft(26, .95, .05, .05, .2, -.22); tuft(22, .75, -.08, -.1, .18, -.02); tuft(16, .5, -.2, -.24, .15, .14); tuft(7, .28, -.3, -.34, .1, .28); });
}
const INK_OBJ = {
    rug: { flat: 1, h: 0, draw(p, o) {
        const w = o.w || 3, h = o.hh || 2, c = o.c || 'red', R = p.rect(-w / 2, -h / 2, w, h, .03);
        const fr = []; for (let y = -h / 2 + .05; y < h / 2; y += .09) fr.push([-w / 2, y, -w / 2 - .12, y + .02], [w / 2, y, w / 2 + .12, y + .02]);
        p.lines(fr, .02, .8, 'bone'); p.body(R, c, { size: 3 });
        p.line(p.rect(-w / 2 + .14, -h / 2 + .14, w - .28, h - .28, .01), .05, .8, 'gold'); p.line(p.rect(-w / 2 + .26, -h / 2 + .26, w - .52, h - .52, .01), .025, .6);
        for (let i = -1; i <= 1; i++) { const x = i * w * .27, s = h * .2; const d = p.poly([[x, -s], [x + s * .8, 0], [x, s], [x - s * .8, 0]]); p.fill(d, 'gold', .55); p.line(d, .022, .7); p.fill(p.disc(x, 0, s * .28), c, 1, -.3); }
    } },
    stain: { flat: 1, h: 0, draw(p, o) { const s = o.s2 || .6; p.fill(p.blob(0, 0, s, 11, .35), o.c || 'ink', .38); p.fill(p.blob(.1, .05, s * .6, 9, .3), o.c || 'ink', .3); for (let i = 0; i < 5; i++) p.fill(p.disc((p.rnd() - .5) * s * 3, (p.rnd() - .5) * s * 3, .02 + p.rnd() * .05), o.c || 'ink', .4); } },
    puddle: { flat: 1, h: 0, draw(p, o) { const s = o.s2 || .6, b = p.blob(0, 0, s, 11, .25, .6); p.fill(b, 'water', .85); p.line(b, .03, .7); p.lines([[-s * .5, -s * .1, 0, -s * .16, -s * .25, -s * .24], [s * .05, s * .15, s * .45, s * .1, s * .25, s * .06]], .022, .5, 'foam'); } },
    crack: { flat: 1, h: 0, draw(p, o) { const L = o.len || 2; let x = -L / 2, y = 0; const l = []; for (let i = 0; i < 10; i++) { const nx = x + L / 10, ny = y + (p.rnd() - .5) * .34; l.push([x, y, nx, ny]); if (p.rnd() < .45) l.push([nx, ny, nx + .1 + p.rnd() * .2, ny + (p.rnd() - .5) * .6]); x = nx; y = ny; } p.lines(l, .06, .85); p.lines(l.map(v => v.slice(0, 4).map((n, i) => n + (i & 1 ? .035 : .03))), .02, .25, 'light'); } },
    circle: { flat: 1, h: 0, draw(p, o) { const r = o.r2 || 1.4, c = o.c || 'red'; for (const [k, w] of [[1, .06], [.86, .025], [.45, .035]]) p.line(p.disc(0, 0, r * k), w, .85, c, .15); const v = [0, 1, 2, 3, 4].map(i => [Math.cos(i * 2.513 - 1.571) * r * .86, Math.sin(i * 2.513 - 1.571) * r * .86]); p.line(p.poly(v), .04, .85, c, .15); for (let i = 0; i < 16; i++) { const a = i * .3927, x = Math.cos(a) * r * .93, y = Math.sin(a) * r * .93; p.lines([[x - .04, y - .05, x + .04, y + .04], [x - .03, y + .05, x + .04, y - .03]], .02, .85, c, .2); } } },
    table: { h: .16, draw(p, o) { const w = o.w || 2, h = o.hh || 1; p.body(p.rect(-w / 2, -h / 2, w, h, .02), 'wood', { size: Math.max(w, h), lw: .05 }); p.boards(-w / 2 + .05, -h / 2 + .05, w - .1, h - .1, Math.max(2, Math.round(h / .26))); this.set(p, w, h, o); },
        set(p, w, h, o) { if (o.bare) return; const n = Math.round(w * h * 1.3); for (let i = 0; i < n; i++) { const x = (p.rnd() - .5) * (w - .4), y = (p.rnd() - .5) * (h - .36), q = p.rnd(); p.fill(p.disc(x + .03, y + .035, .1), 'ink', .4); if (q < .45) { p.fill(p.disc(x, y, .085), 'woodL', 1); p.line(p.disc(x, y, .085), .022, .9); p.fill(p.disc(x, y, .055), 'gold', .9, -.15); p.lines([[x + .085, y, x + .14, y + .01]], .035, .9); } else if (q < .75) { p.fill(p.disc(x, y, .12), 'bone', 1, -.1); p.line(p.disc(x, y, .12), .022, .9); p.line(p.disc(x, y, .075), .016, .6); p.fill(p.blob(x, y, .05, 6, .3), 'red', .85); } else if (q < .88) { p.fill(p.blob(x, y, .1, 7, .15, .7), 'woodL', 1, .1); p.line(p.blob(x, y, .1, 7, .15, .7), .02, .8); } else { p.flame(x, y, .05); } } } },
    round: { h: .16, draw(p, o) { const r = o.r2 || .65; p.body(p.disc(0, 0, r), 'wood', { size: r * 2, lw: .05 }); p.inside(p.disc(0, 0, r - .05), () => p.boards(-r, -r, 2 * r, 2 * r, 5)); p.line(p.disc(0, 0, r - .07), .02, .6); INK_OBJ.table.set(p, r * 1.5, r * 1.5, o); } },
    stool: { h: .08, draw(p) { p.body(p.disc(0, 0, .2), 'woodL', { size: .4 }); p.lines([[-.16, -.05, .16, -.05], [-.16, .07, .16, .07]], .018, .6); } },
    bench: { h: .08, draw(p, o) { const w = o.w || 1.6; p.body(p.rect(-w / 2, -.15, w, .3), 'woodL', { size: w }); p.grain(-w / 2, -.13, w, .26, 7); } },
    chair: { h: .1, draw(p) { p.body(p.rect(-.2, -.18, .4, .38), 'woodL', { size: .5 }); p.body(p.rect(-.23, -.26, .46, .11), 'wood', { size: .5 }); p.grain(-.18, -.12, .36, .28, 4, true); } },
    counter: { h: .18, draw(p, o) { const w = o.w || 4; p.body(p.rect(-w / 2, -.34, w, .68, .015), 'wood', { size: w, lw: .05 }); p.boards(-w / 2 + .05, -.29, w - .1, .58, 2); p.lines([[-w / 2, .2, w / 2, .2]], .03, .7); INK_OBJ.table.set(p, w, .5, { }); } },
    shelf: { h: .24, draw(p, o) { const w = o.w || 2; p.body(p.rect(-w / 2, -.25, w, .5, .01), 'wood', { size: w, l: -.15 }); p.lines([[-w / 2, -.03, w / 2, -.03]], .03, .8); for (let x = -w / 2 + .12; x < w / 2 - .08; x += .12 + p.rnd() * .1) for (const y of [-.14, .11]) { const q = p.rnd(), c = ['green', 'red', 'bone', 'gold', 'blue'][Math.floor(p.rnd() * 5)]; if (q < .25) continue; if (o.books) { p.fill(p.rect(x - .04, y - .09, .085, .18, .01), c, .9, -.1); p.line(p.rect(x - .04, y - .09, .085, .18, .01), .016, .9); } else { p.fill(p.disc(x, y, .06), c, .9); p.line(p.disc(x, y, .06), .02, .9); p.fill(p.disc(x, y, .02), 'ink', .8); } } } },
    barrel: { h: .22, draw(p, o) { _inkBarrel(p, 0, 0, .34, o.open); } },
    barrels: { h: .22, draw(p) { for (const [x, y] of [[-.36, .1], [.34, .16], [0, -.45]]) _inkBarrel(p, x, y, .33); } },
    keg: { h: .22, draw(p) { p.body(p.poly([[-.3, -.42], [.3, -.42], [.36, 0], [.3, .42], [-.3, .42], [-.36, 0]]), 'wood', { size: .9 }); p.lines([-.22, -.08, .08, .22].map(x => [x, -.4, x * 1.1, .4]), .018, .6); for (const y of [-.3, .3]) { p.lines([[-.32, y, .32, y]], .07, .95, 'iron'); p.lines([[-.32, y - .035, .32, y - .035]], .018, .8); } p.body(p.rect(-.05, .42, .1, .14), 'woodL'); } },
    crate: { h: .24, draw(p, o) { const s = o.s2 || .7; p.body(p.rect(-s / 2, -s / 2, s, s, .02), 'woodL', { size: s }); p.boards(-s / 2 + .04, -s / 2 + .04, s - .08, s - .08, 4, 'woodL'); p.line(p.rect(-s / 2 + .07, -s / 2 + .07, s - .14, s - .14, .005), .05, .5, 'wood', -.3); p.lines([[-s / 2 + .08, -s / 2 + .08, s / 2 - .08, s / 2 - .08]], .08, .9, 'woodL', -.1); p.lines([[-s / 2 + .04, -s / 2 + .12, s / 2 - .12, s / 2 - .04], [-s / 2 + .12, -s / 2 + .04, s / 2 - .04, s / 2 - .12]], .018, .8); } },
    sacks: { h: .16, draw(p) { for (const [x, y, r] of [[-.22, .1, .27], [.24, .13, .25], [0, -.18, .26]]) { const b = p.blob(x, y, r, 8, .12); p.body(b, 'sack', { size: r * 2 }); p.lines([[x - .05, y - .03, x + .05, y + .03], [x, y, x + r * .6, y - r * .3], [x, y, x - r * .5, y + r * .4], [x, y, x + r * .2, y + r * .6]], .02, .6); p.fill(p.disc(x, y, .045), 'sack', 1, -.35); } } },
    hay: { h: .2, draw(p, o) { const s = o.s2 || .9; p.body(p.blob(0, 0, s, 14, .13), 'straw', { size: s * 2 }); const l = []; for (let i = 0; i < 60; i++) { const a = p.rnd() * 6.3, q = p.rnd() * s * .85, x = Math.cos(a) * q, y = Math.sin(a) * q, b = p.rnd() * 3; l.push([x, y, x + Math.cos(b) * .2, y + Math.sin(b) * .2]); } p.lines(l.slice(0, 34), .02, .55); p.lines(l.slice(34), .02, .5, 'light'); } },
    bed: { h: .14, draw(p, o) { const w = o.w || 1, c = o.c || 'red'; p.body(p.rect(-w / 2, -1, w, 2, .01), 'wood', { size: 2 }); p.body(p.rect(-w / 2 + .07, -.93, w - .14, 1.84), 'bone', { lw: .025, size: 2, l: -.08 }); const n = w > 1.3 ? 2 : 1; for (let i = 0; i < n; i++) p.body(p.blob(n > 1 ? (i - .5) * .7 : 0, -.7, w / n * .3, 8, .12, .6), 'bone', { lw: .025, size: .5 }); const b = p.poly([[-w / 2 + .03, -.38], [w / 2 - .03, -.44], [w / 2 - .01, .95], [-w / 2 + .01, .96]]); p.body(b, c, { lw: .035, size: 1.6 }); p.lines([[-w / 2 + .03, -.24, w / 2 - .03, -.3]], .05, .8, 'gold'); p.lines([[-w * .2, -.1, -w * .28, .8, -w * .12, .4], [w * .1, 0, w * .2, .85, w * .05, .5], [w * .3, -.15, w * .25, .4, w * .36, .2]], .022, .55); } },
    chest: { h: .18, draw(p) { p.body(p.rect(-.42, -.27, .84, .54), 'wood', { size: .9 }); p.boards(-.4, -.25, .8, .5, 3); for (const x of [-.28, .28]) p.lines([[x, -.27, x, .27]], .075, .95, 'iron', .1); p.body(p.rect(-.07, .12, .14, .18), 'gold', { lw: .025, size: .2 }); } },
    hearth: { h: .3, draw(p, o) { const w = o.w || 2; p.body(p.rect(-w / 2, -.45, w, .95, .015), 'stone', { size: w, lw: .05 }); const l = []; for (let i = 1; i < w * 3; i++) l.push([-w / 2 + i / 3, -.45, -w / 2 + i / 3 + .03, -.2]); l.push([-w / 2, -.2, w / 2, -.2]); p.lines(l, .026, .75); const m = p.rect(-w / 2 + .3, -.2, w - .6, .72, .01); p.fill(m, 'ink', .92); p.lines([[-.3, .18, .34, .02], [-.28, .03, .32, .2]], .13, 1, 'wood', -.2); p.lines([[-.3, .18, .34, .02], [-.28, .03, .32, .2]], .03, .9); p.flame(0, .1, .26); } },
    candle: { h: .04, draw(p) { p.body(p.disc(0, 0, .1), 'gold', { size: .2, lw: .025 }); p.flame(0, 0, .055); } },
    brazier: { h: .25, draw(p) { for (const a of [.5, 2.6, 4.7]) p.lines([[0, 0, Math.cos(a) * .46, Math.sin(a) * .46]], .08, 1, 'iron', -.4); p.body(p.disc(0, 0, .34), 'iron', { size: .7, lw: .05 }); p.fill(p.disc(0, 0, .26), 'ink', .9); for (let i = 0; i < 8; i++) p.fill(p.facet((p.rnd() - .5) * .32, (p.rnd() - .5) * .32, .07, 5), 'fire', .9, -.3); p.flame(0, 0, .2); } },
    campfire: { h: .06, draw(p) { p.fill(p.blob(0, 0, .6, 10, .2), 'ink', .45); for (let i = 0; i < 10; i++) { const a = i * .628; p.body(p.facet(Math.cos(a) * .42, Math.sin(a) * .42, .11 + p.rnd() * .04), 'stone', { size: .25, lw: .03 }); } for (const a of [.3, 1.4, 2.5]) { const x = Math.cos(a) * .3, y = Math.sin(a) * .3; p.lines([[-x, -y, x, y]], .13, 1, 'ink'); p.lines([[-x, -y, x, y]], .08, 1, 'wood', -.1); } p.flame(0, 0, .25); } },
    torch: { h: .2, draw(p) { p.body(p.rect(-.06, -.1, .12, .22), 'iron', { size: .2, lw: .025 }); p.flame(0, .1, .1); } },
    lamp: { h: .5, draw(p) { p.body(p.disc(0, 0, .11), 'iron', { size: .2 }); p.body(p.rect(-.035, -.4, .07, .4), 'iron', { lw: .03 }); p.body(p.facet(0, -.45, .14, 6, 0), 'gold', { size: .3, lw: .03 }); p.flame(0, -.45, .07); } },
    stairs: { flat: 1, h: 0, draw(p, o) { const w = o.w || 2, n = o.n || 6, L = o.len || 2; for (let i = 0; i < n; i++) { const y = -L / 2 + L * i / n; p.fill(p.rect(-w / 2, y, w, L / n, .008), o.c || 'stone', 1, (o.up ? i / n : 1 - i / n) * .75 - .72); p.lines([[-w / 2, y, w / 2, y]], .035, .85); p.lines([[-w / 2 + .03, y + .045, w / 2 - .03, y + .045]], .018, .25, 'light'); } p.line(p.rect(-w / 2, -L / 2, w, L, .005), .045, .9); } },
    sarco: { h: .2, draw(p, o) { p.body(p.rect(-.56, -1.1, 1.12, 2.2, .015), 'stone', { size: 2.2, lw: .055, l: -.12 }); const off = o.broken ? .16 : 0; if (o.broken) { p.fill(p.rect(-.42, -.95, .84, 1.9), 'ink', .9); p.fill(p.disc(0, -.62, .13), 'bone', .9, -.15); p.lines([[0, -.5, 0, .25], [-.16, -.35, .16, -.35], [-.14, -.2, .14, -.2], [-.12, -.06, .12, -.06], [0, .25, -.12, .7], [0, .25, .12, .7]], .05, .85, 'bone', -.2); }
        p.g.save(); if (o.broken) { p.g.translate(off + .3, .24); p.g.rotate(.16); } const lid = o.broken ? p.poly([[-.46, -.3], [-.1, -.42], [.18, -.22], [.46, -.34], [.46, 1], [-.46, 1]]) : p.poly([[-.4, -1], [.4, -1], [.48, -.6], [.42, 1], [-.42, 1], [-.48, -.6]]); p.body(lid, 'stone', { size: 2, lw: .045, l: .06 });
        if (!o.broken) { p.line(p.poly([[-.32, -.92], [.32, -.92], [.39, -.58], [.34, .92], [-.34, .92], [-.39, -.58]]), .022, .6); const b = p.poly([[-.17, -.34], [.17, -.34], [.2, .2], [.11, .85], [-.11, .85], [-.2, .2]]); p.fill(b, 'stone', .9, .17); p.line(b, .026, .75); p.body(p.disc(0, -.55, .17), 'stone', { size: .3, lw: .03, l: .15 }); p.lines([[0, -.3, 0, .5], [-.1, -.12, .1, -.12], [-.17, .02, .1, .12], [.17, .02, -.1, .12]], .028, .75); } else p.lines([[-.2, .1, .1, .7], [.2, 0, .3, .4]], .025, .6); p.g.restore(); } },
    column: { h: .55, draw(p, o) { const r = o.r2 || .42; p.body(p.rect(-r * 1.2, -r * 1.2, r * 2.4, r * 2.4, .015), 'stone', { size: 1, lw: .045, l: -.2 }); p.body(p.disc(0, 0, r), 'stone', { size: r * 2, lw: .045, l: .12 }); p.line(p.disc(0, 0, r * .74), .022, .6); const l = []; for (let i = 0; i < 12; i++) { const a = i * .5236; l.push([Math.cos(a) * r * .8, Math.sin(a) * r * .8, Math.cos(a) * r * .97, Math.sin(a) * r * .97]); } p.lines(l, .022, .6); } },
    stump: { h: .14, draw(p) { p.body(p.rect(-.5, -.5, 1, 1, .02), 'stone', { size: 1, lw: .045, l: -.2 }); p.body(p.facet(0, 0, .4, 9, .16), 'stone', { size: .8, lw: .04, l: .08 }); p.lines([[-.2, -.1, 0, .05], [0, .05, .22, -.04], [0, .05, .03, .25]], .025, .7); } },
    drum: { h: .2, draw(p, o) { const L = o.len || 1.3; p.body(p.poly([[-L / 2, -.36], [L / 2 - .08, -.37], [L / 2 + .06, -.1], [L / 2 - .05, .12], [L / 2 + .02, .36], [-L / 2 + .04, .36], [-L / 2 - .07, .05]]), 'stone', { size: 1, lw: .045 }); p.lines([-.24, -.12, 0, .12, .24].map(y => [-L / 2 + .03, y, L / 2 - .05, y + .01]), .022, .55); } },
    statue: { h: .5, draw(p) { p.body(p.rect(-.5, -.5, 1, 1, .015), 'stone', { size: 1, lw: .05, l: -.2 }); p.line(p.rect(-.4, -.4, .8, .8, .005), .022, .6); p.body(p.blob(0, .05, .34, 9, .1, .6), 'stone', { size: .7, l: .1 }); p.body(p.disc(0, -.02, .16), 'stone', { size: .3, l: .22 }); p.body(p.poly([[.2, -.06], [.27, -.1], [.32, .42], [.25, .44]]), 'stone', { size: .4, lw: .03, l: .1 }); p.lines([[-.22, .08, -.1, .24], [0, .14, 0, .26], [.16, .1, .1, .22]], .024, .7); } },
    altar: { h: .25, draw(p) { p.body(p.rect(-1.3, -.55, 2.6, 1.1, .01), 'stone', { size: 2.4, lw: .055 }); p.line(p.rect(-1.2, -.45, 2.4, .9, .005), .022, .6); const c = p.rect(-.55, -.6, 1.1, 1.22, .02); p.body(c, 'red', { size: 1.3, lw: .035 }); p.line(p.rect(-.47, -.52, .94, 1.06, .01), .035, .85, 'gold'); p.body(p.disc(0, -.05, .17), 'gold', { size: .34, lw: .03 }); p.fill(p.disc(0, -.05, .1), 'red', 1, -.4); for (const x of [-.95, .95]) { p.fill(p.disc(x, -.1, .1), 'bone', 1); p.line(p.disc(x, -.1, .1), .022, .9); p.flame(x, -.1, .06); } } },
    bones: { h: .03, draw(p) { for (let i = 0; i < 6; i++) { const x = (p.rnd() - .5) * 1, y = (p.rnd() - .5) * .8, a = p.rnd() * 3.1, u = Math.cos(a) * .16, v = Math.sin(a) * .16; p.lines([[x - u, y - v, x + u, y + v]], .09, .9); p.lines([[x - u, y - v, x + u, y + v]], .05, 1, 'bone', -.1); for (const k of [-1, 1]) { p.fill(p.disc(x + u * k, y + v * k, .04), 'bone', 1, -.1); } } const x = (p.rnd() - .5) * .4, y = (p.rnd() - .5) * .4; p.body(p.blob(x, y, .13, 8, .08), 'bone', { size: .3, lw: .03 }); p.fill(p.disc(x - .045, y + .03, .03), 'ink', .95); p.fill(p.disc(x + .045, y + .03, .03), 'ink', .95); } },
    rubble: { h: .1, draw(p, o) { const s = o.s2 || 1, n = Math.round(11 * s * s) + 5; for (let i = 0; i < n; i++) { const a = p.rnd() * 6.28, q = Math.pow(p.rnd(), .7) * s, r = (.22 - .14 * q / s) * (.5 + p.rnd() * .8); p.body(p.facet(Math.cos(a) * q, Math.sin(a) * q, r, 5 + Math.floor(p.rnd() * 3)), o.c || 'stone', { size: r * 2, lw: .032, l: (p.rnd() - .5) * .22 }); } } },
    boulder: { h: .3, draw(p, o) { const s = o.s2 || .6; p.body(p.facet(0, 0, s, 8, .16), 'rock', { size: s * 2, lw: .05, l: .04 }); p.fill(p.facet(-s * .2, -s * .22, s * .5, 6, .2), 'rock', .8, .2); const l = []; for (let i = 0; i < 7; i++) l.push([s * (.1 + i * .08), s * (.62 - i * .1), s * (.3 + i * .07), s * (.36 - i * .1)]); p.lines(l, .022, .65); p.lines([[-s * .3, -s * .1, 0, s * .2], [0, s * .2, s * .1, s * .5]], .026, .7); } },
    stalag: { h: .3, draw(p, o) { const s = o.s2 || .34; p.body(p.facet(0, 0, s, 9, .16), 'rock', { size: s * 2, lw: .045 }); p.fill(p.facet(-s * .07, -s * .08, s * .62, 8, .15), 'rock', .9, .13); p.line(p.facet(-s * .07, -s * .08, s * .6, 8, .12), .02, .55); p.fill(p.facet(-s * .12, -s * .14, s * .28, 6, .15), 'rock', 1, .34); p.line(p.facet(-s * .12, -s * .14, s * .28, 6, .1), .022, .75); } },
    shroom: { h: .1, draw(p, o) { const n = o.n || 4; for (let i = 0; i < n; i++) { const x = (p.rnd() - .5) * .9, y = (p.rnd() - .5) * .8, r = .09 + p.rnd() * .15; p.body(p.disc(x, y, r, r * .92), o.c || 'shroom', { size: r * 2, lw: .03 }); for (let k = 0; k < 4; k++) p.fill(p.disc(x + (p.rnd() - .5) * r, y + (p.rnd() - .5) * r, r * .14), 'light', .7); } if (o.glow) p.glow(0, 0, 1.3, o.c || 'shroom', .28); } },
    crystal: { h: .25, draw(p, o) { const c = o.c || 'crystal'; p.glow(0, 0, 1.6, c, .3); for (let i = 0; i < 6; i++) { const a = i * 1.05 + p.rnd() * .5, L = .35 + p.rnd() * .4, w = .1 + p.rnd() * .05, u = Math.cos(a), v = Math.sin(a); const tip = [u * L, v * L], m = [u * L * .72, v * L * .72]; p.body(p.poly([[-v * w * .6, u * w * .6], [m[0] - v * w, m[1] + u * w], tip, [m[0] + v * w, m[1] - u * w], [v * w * .6, -u * w * .6]]), c, { size: .8, lw: .035 }); p.lines([[0, 0, ...m], [...m, ...tip]], .02, .6, 'light'); } p.body(p.facet(0, 0, .16, 6, .15), c, { size: .3, l: .2, lw: .03 }); } },
    tree: { h: .7, top: 1, draw(p, o) { _inkCrown(p, 0, 0, o.r2 || 1.3, o.c || 'leaf'); } },
    bush: { h: .2, draw(p, o) { _inkCrown(p, 0, 0, o.r2 || .5, o.c || 'leaf'); } },
    deadtree: { h: .5, draw(p, o) { const s = o.s2 || 1; const arm = (x, y, a, L, w, d) => { const nx = x + Math.cos(a) * L, ny = y + Math.sin(a) * L, q = [[-Math.sin(a) * w + x, Math.cos(a) * w + y], [nx - Math.sin(a) * w * .5, ny + Math.cos(a) * w * .5], [nx + Math.sin(a) * w * .5, ny - Math.cos(a) * w * .5], [Math.sin(a) * w + x, -Math.cos(a) * w + y]]; p.body(p.poly(q), 'wood', { lw: .03, size: .4 }); if (d) for (let i = 0; i < 2; i++) arm(nx, ny, a + (i ? .5 : -.5) + (p.rnd() - .5) * .5, L * .72, w * .55, d - 1); }; for (let i = 0; i < 5; i++) arm(0, 0, i * 1.257 + p.rnd() * .5, .5 * s, .1 * s, 2); p.body(p.blob(0, 0, .24 * s, 8, .15), 'wood', { size: .5 }); } },
    roots: { h: .06, draw(p, o) { for (let i = 0; i < (o.n || 6); i++) { let x = (p.rnd() - .5) * .6, y = 0, a = -1.57 + (p.rnd() - .5) * 2.2; const v = [[x, y]]; for (let k = 0; k < 9; k++) { a += (p.rnd() - .5) * .9; x += Math.cos(a) * .2; y += Math.sin(a) * .2; v.push([x, y]); } const path = new Path2D(); const c = inkCurve(v, .08), w = .16; const L = [], R = []; c.forEach((q, k) => { const n = c[Math.min(c.length - 1, k + 1)], m = c[Math.max(0, k - 1)], dx = n[0] - m[0], dy = n[1] - m[1], l = Math.hypot(dx, dy) || 1, s = w * (1 - k / c.length) / 2 + .006; L.push([q[0] - dy / l * s, q[1] + dx / l * s]); R.unshift([q[0] + dy / l * s, q[1] - dx / l * s]); }); p.body(p.poly([...L, ...R]), 'wood', { lw: .028, size: .4 }); } } },
    web: { flat: 1, h: 0, draw(p) { const l = [], n = 6; for (let i = 0; i <= n; i++) { const a = i / n * 1.571; l.push([0, 0, Math.cos(a) * 1.1, Math.sin(a) * 1.1]); } for (let r = .25; r < 1.1; r += .2) for (let i = 0; i < n; i++) { const a = i / n * 1.571, b = (i + 1) / n * 1.571, m = (a + b) / 2; l.push([Math.cos(a) * r, Math.sin(a) * r, Math.cos(b) * r, Math.sin(b) * r, Math.cos(m) * r * .86, Math.sin(m) * r * .86]); } p.lines(l, .018, .45, 'light'); } },
    well: { h: .25, draw(p) { p.body(p.disc(0, 0, .85), 'stone', { size: 1.7, lw: .055 }); const l = []; for (let i = 0; i < 14; i++) { const a = i * .4488; l.push([Math.cos(a) * .56, Math.sin(a) * .56, Math.cos(a) * .85, Math.sin(a) * .85]); } p.lines(l, .03, .8); p.fill(p.disc(0, 0, .56), 'ink', .95); p.fill(p.disc(.08, .1, .42), 'water', .75, -.2); p.line(p.disc(0, 0, .56), .04, .9); p.body(p.rect(-1.05, -.07, 2.1, .14), 'wood', { size: 2, lw: .035 }); p.body(p.rect(-.2, -.11, .4, .22), 'sack', { lw: .025, size: .4 }); p.body(p.disc(.3, .3, .15), 'wood', { size: .3, lw: .03 }); } },
    cart: { h: .28, draw(p) { for (const x of [-.72, .72]) { p.body(p.rect(x - .07, -.4, .14, 1.1), 'wood', { size: 1, l: -.2 }); } p.body(p.rect(-.6, -.75, 1.2, 1.9, .015), 'woodL', { size: 2, lw: .05 }); p.boards(-.55, -.7, 1.1, 1.8, 5, 'woodL', true); p.line(p.rect(-.55, -.7, 1.1, 1.8, .005), .05, .7, 'wood', -.3); for (const x of [-.4, .4]) p.body(p.rect(x - .04, -1.9, .08, 1.2), 'wood', { lw: .03, size: 1 }); INK_OBJ.sacks.draw(p); } },
    stall: { h: .5, top: 1, draw(p, o) { const w = o.w || 2.4, c = o.c || 'red'; for (const x of [-w / 2, w / 2]) p.body(p.disc(x, .75, .06), 'wood'); const n = 8; p.body(p.rect(-w / 2 - .1, -.8, w + .2, 1.5, .03), 'bone', { size: w, lw: .05, l: -.12 }); for (let i = 0; i < n; i += 2) { const x = -w / 2 - .1 + (w + .2) * i / n; p.fill(p.rect(x, -.79, (w + .2) / n, 1.48, .01), c, .9); } p.lines([[-w / 2 - .1, 0, w / 2 + .1, 0]], .03, .6); p.lines([[-w / 2 - .1, .04, w / 2 + .1, .04]], .03, .2, 'light'); const l = []; for (let i = 0; i < n; i++) { const x = -w / 2 - .1 + (w + .2) * (i + .5) / n, q = (w + .2) / n / 2; l.push([x - q, .7, x + q, .7, x, .95]); } p.lines(l, .035, .9); } },
    wheelbarrow: { h: .15, draw(p) { p.body(p.poly([[-.3, -.4], [.3, -.4], [.24, .35], [-.24, .35]]), 'woodL', { size: .8 }); p.boards(-.22, -.34, .44, .66, 3, 'woodL', true); p.body(p.rect(-.05, -.72, .1, .34), 'iron'); for (const x of [-.26, .26]) p.lines([[x, .3, x * 1.1, .85]], .06, 1, 'wood'); } },
    woodpile: { h: .2, draw(p, o) { const n = o.n || 7; for (let i = 0; i < n; i++) { const x = -.75 + i * 1.5 / (n - 1); p.body(p.rect(x - .12, -.4 + p.rnd() * .1, .23, .75, .02), 'wood', { size: .8, lw: .03, l: (p.rnd() - .5) * .2 }); } p.grain(-.8, -.35, 1.6, .7, 18, true); } },
    tent: { h: .4, draw(p, o) { const c = o.c || 'sack'; p.body(p.poly([[-1, -1.05], [0, -1.18], [1, -1.05], [.98, 1.05], [0, 1.2], [-.98, 1.05]]), c, { size: 2.2, lw: .05 }); p.lines([[0, -1.18, 0, 1.2]], .045, .9); p.lines([[-.9, -.5, -.05, -.6, -.5, -.45], [-.92, .4, -.05, .5, -.5, .6], [.9, -.4, .05, -.5, .5, -.35], [.9, .5, .05, .55, .5, .68]], .022, .5); p.fill(p.poly([[-.28, 1.16], [0, .5], [.28, 1.16], [0, 1.2]]), 'ink', .9); p.lines([[-1, -1.05, -1.3, -1.3], [1, -1.05, 1.3, -1.3], [-1, 1.05, -1.3, 1.3], [1, 1.05, 1.3, 1.3]], .025, .8); } },
    bedroll: { h: .05, draw(p, o) { p.body(p.rect(-.32, -.85, .64, 1.7, .03), o.c || 'green', { size: 1.6 }); p.body(p.blob(0, -.62, .24, 8, .1, .6), 'bone', { lw: .025, size: .4 }); p.lines([[-.3, -.3, .3, -.34], [-.12, 0, -.16, .7, -.06, .4], [.14, 0, .18, .7, .1, .4]], .022, .55); } },
    boat: { h: .16, draw(p) { const h = new Path2D(); h.moveTo(0, -1.35); h.bezierCurveTo(.75, -.7, .65, .7, .35, 1.2); h.lineTo(-.35, 1.2); h.bezierCurveTo(-.65, .7, -.75, -.7, 0, -1.35); h.closePath(); p.body(h, 'wood', { size: 2.4, lw: .06 }); const n = new Path2D(); n.moveTo(0, -1.12); n.bezierCurveTo(.58, -.6, .5, .6, .27, 1.08); n.lineTo(-.27, 1.08); n.bezierCurveTo(-.5, .6, -.58, -.6, 0, -1.12); n.closePath(); p.fill(n, 'wood', 1, -.35); p.line(n, .03, .8); p.lines([[0, -1.1, 0, 1.05], [-.2, -.75, -.17, 1.05], [.2, -.75, .17, 1.05]], .02, .6); for (const y of [-.35, .45]) p.body(p.rect(-.5, y - .1, 1, .2), 'woodL', { lw: .03, size: 1 }); p.body(p.rect(.1, -.9, .05, 1.8, .01), 'woodL', { lw: .022 }); p.body(p.blob(.125, .95, .1, 7, .1), 'woodL', { lw: .022, size: .2 }); } },
    bridge: { h: .14, draw(p, o) { const L = o.len || 4, w = o.w || 1.6, n = Math.round(L / .27); for (let i = 0; i < n; i++) { if (o.old && p.rnd() < .08) continue; const q = (p.rnd() - .5) * .16, y = -L / 2 + i * L / n; p.body(p.rect(-w / 2 + q, y + .02, w + (p.rnd() - .5) * .14, L / n - .045, .015), 'woodL', { size: 1.4, lw: .03, l: (p.rnd() - .5) * .25 }); p.lines([[-w / 2 + .1, y + L / n / 2, w / 2 - .1, y + L / n / 2 + (p.rnd() - .5) * .05]], .015, .4); } for (const x of [-w / 2 + .1, w / 2 - .1]) { p.lines([[x, -L / 2 - .1, x, L / 2 + .1, x + .05, 0]], .09, .95); p.lines([[x, -L / 2 - .1, x, L / 2 + .1, x + .05, 0]], .05, 1, 'sack'); for (const y of [-L / 2 - .1, L / 2 + .1]) p.body(p.disc(x, y, .12), 'wood', { size: .25, lw: .035 }); } } },
    dais: { h: .06, draw(p, o) { const w = o.w || 4, h = o.hh || 2.5; p.body(p.rect(-w / 2, -h / 2, w, h, .01), o.c || 'slab', { size: w, lw: .05 }); const l = []; for (let x = -w / 2 + 1; x < w / 2; x++) l.push([x, -h / 2, x, h / 2]); for (let y = -h / 2 + .75; y < h / 2; y += .75) l.push([-w / 2, y, w / 2, y]); p.lines(l, .022, .5); p.line(p.rect(-w / 2 + .12, -h / 2 + .12, w - .24, h - .24, .005), .03, .6); } },
    pit: { flat: 1, h: 0, draw(p, o) { const s = o.s2 || 1.2; p.fill(p.facet(0, 0, s * 1.08, 12, .16), 'stone', 1, -.3); p.fill(p.facet(0, 0, s, 12, .16), 'ink', .75); p.fill(p.facet(s * .06, s * .08, s * .82, 11, .16), 'ink', .95); const l = []; for (let i = 0; i < 26; i++) { const a = i * .2417; l.push([Math.cos(a) * s * .72, Math.sin(a) * s * .72, Math.cos(a + .1) * s * 1.02, Math.sin(a + .1) * s * 1.02]); } p.lines(l, .022, .5, 'light'); } },
    sign: { h: .3, draw(p) { p.body(p.disc(0, 0, .07), 'wood'); p.body(p.rect(-.45, -.05, .9, .1), 'woodL', { size: .9 }); } },
    fence: { h: .15, draw(p, o) { const L = o.len || 2; for (const y of [-.06, .06]) p.body(p.rect(-L / 2, y - .035, L, .07, .012), 'woodL', { lw: .025, size: L }); for (let x = -L / 2; x <= L / 2 + .01; x += 1) p.body(p.rect(x - .08, -.13, .16, .26, .015), 'wood', { lw: .03, size: .3 }); } },
    flower: { h: .05, draw(p, o) { for (let i = 0; i < 9; i++) { const x = (p.rnd() - .5) * (o.w || .9), y = (p.rnd() - .5) * .5; p.fill(p.disc(x, y, .07), 'leaf', 1, .05); p.fill(p.disc(x, y - .02, .045), ['red', 'gold', 'violet', 'bone'][Math.floor(p.rnd() * 4)], 1, .1); p.line(p.disc(x, y - .02, .045), .015, .6); } } },
    lily: { flat: 1, h: 0, draw(p) { for (let i = 0; i < 4; i++) { const x = (p.rnd() - .5) * 1.1, y = (p.rnd() - .5) * .9, r = .13 + p.rnd() * .08, d = new Path2D(), a = p.rnd() * 6; d.moveTo(x, y); d.arc(x, y, r, a, a + 5.6); d.closePath(); p.fill(d, 'leaf', 1, .08); p.line(d, .025, .8); } } },
};

// ── One tile ──
const _inkKit = new WeakMap();
// Everything px-independent, built once per scene and thread.
function _inkScene(pr) {
    let k = _inkKit.get(pr);
    if (k) return k;
    k = { terrain: pr.terrain.map(t => ({ ...t, path: _inkPath(t.loops) })) };
    if (pr.carve) {
        k.carve = _inkPath(pr.carve);
        k.hatch = [new _InkChunks(), new _InkChunks()]; k.edge = new _InkChunks(); k.blocks = [0, 1, 2, 3].map(() => new _InkChunks()); k.joints = new _InkChunks();
        pr.carve.forEach((loop, li) => {
            let acc = 0, n = 0;
            for (let i = 0; i < loop.length; i++) {
                const a = loop[i], b = loop[(i + 1) % loop.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
                if (!l) continue;
                const ux = dx / l, uy = dy / l, ox = -uy, oy = ux;   // outward
                _inkRibbon(k.edge.at(a[0], a[1]), [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b], pr.lined ? .12 : .17, 3, 0);
                for (acc += l; acc > .16; acc -= .16) {
                    n++;
                    const h = q => inkHash(n, li + 1, q), far = h(1) * h(2) * 1.9 + (pr.lined ? .45 : .12), x = a[0] + ox * far + ux * (h(3) - .5) * .3, y = a[1] + oy * far + uy * (h(3) - .5) * .3;
                    const ang = Math.atan2(oy, ox) + (Math.floor(inkNoise(x * .8, y * .8, 4) * 4) - 1.5) * .55, c = Math.cos(ang), s = Math.sin(ang), m = 3 + Math.floor(h(5) * 2);
                    for (let q = 0; q < m; q++) {
                        const o = (q - m / 2) * .085, len = (.16 + .2 * h(6 + q)) * (1 - far * .2), p = k.hatch[h(20) < .5 ? 0 : 1].at(x, y);
                        p.moveTo(x - s * o - c * len, y + c * o - s * len); p.lineTo(x - s * o + c * len, y + c * o + s * len);
                    }
                }
            }
            if (pr.lined) {   // masonry lining: two courses of blocks along the edge
                let s = 0, j = 0;
                for (let i = 0; i < loop.length; i++) {
                    const a = loop[i], b = loop[(i + 1) % loop.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
                    s += l;
                    if (s < .34 + .3 * inkHash(j, li, 5)) continue;
                    s = 0; j++;
                    const ux = (b[0] - a[0]) / (l || 1), uy = (b[1] - a[1]) / (l || 1), p = k.joints.at(a[0], a[1]), o = j & 1 ? [0, .2] : [.2, .4];
                    p.moveTo(a[0] - uy * o[0], a[1] + ux * o[0]); p.lineTo(a[0] - uy * o[1], a[1] + ux * o[1]);
                }
                for (let i = 0; i < loop.length; i++) {
                    const a = loop[i], b = loop[(i + 1) % loop.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, p = k.joints.at(a[0], a[1]), q = [[a[0] - (b[1] - a[1]) / l * .2, a[1] + (b[0] - a[0]) / l * .2], [b[0] - (b[1] - a[1]) / l * .2, b[1] + (b[0] - a[0]) / l * .2]];
                    p.moveTo(...q[0]); p.lineTo(...q[1]);
                }
            }
        });
    }
    k.objects = pr.objects.map((o, i) => ({ o, def: INK_OBJ[o.k], i })).filter(e => e.def);
    _inkKit.set(pr, k);
    return k;
}
const _inkReach = o => (o.w || 0) / 2 + (o.hh || 0) / 2 + (o.len || 0) / 2 + (o.r2 || 0) + (o.s2 || 0) + 2.4;

function _inkObject(g, P, e, mask) {
    const { o, def } = e, p = new _InkPen(g, P);
    g.save();
    g.translate(o.x, o.y); g.rotate(o.r || 0); if (o.s) g.scale(o.s, o.s);
    p.r = o.r || 0; p.mask = mask; p.rnd = inkRng(Math.imul(Math.round(o.x * 97), 7919) + Math.round(o.y * 89) * 31 + e.i);
    def.draw(p, o);
    g.restore();
}
function _inkWall(g, P, w, mask) {
    g.save();
    g.translate(w.p[0], w.p[1]); g.rotate(w.a);
    const t = w.t, x0 = w.s0 ? -t / 2 : 0, x1 = w.len + (w.s1 ? t / 2 : 0), seed = Math.round(w.p[0] * 53 + w.p[1] * 97);
    const body = new Path2D();
    if (w.kind === 'stone' || w.kind === 'rubble') {
        const B = new _InkBatch(g, P, 'stone', 6, .5), n = Math.max(2, Math.round(t / .24)), ch = t / n;
        for (let r = 0; r < n; r++) for (let x = x0 - (r & 1) * .2, i = 0; x < x1; i++) {
            const l = .28 + .34 * inkHash(i, r, seed), a = Math.max(x0, x), b = Math.min(x1, x + l);
            x += l;
            if (b - a < .05 || w.ruin && inkNoise(a * .9 + seed, r * .7, 8) < w.ruin) continue;
            _inkStone(B, a, -t / 2 + r * ch, b - a, ch, inkHash(i, r, seed + 5), i, r, seed % 1000, .022);
            body.rect(a, -t / 2 + r * ch, b - a, ch);
        }
        if (mask) { g.fillStyle = '#000'; g.fill(body); } else { g.strokeStyle = P.css('ink', 1); g.lineWidth = .13; g.lineJoin = 'round'; g.stroke(body); B.flush(.032, .85, .24); }
    } else {
        body.rect(x0, -t / 2, x1 - x0, t);
        if (mask) { g.fillStyle = '#000'; g.fill(body); }
        else {
            g.fillStyle = P.css('wood', 1, -.05); g.fill(body);
            const gr = new Path2D();
            for (let i = 0; i < (x1 - x0) * 5; i++) { const x = x0 + inkHash(i, seed, 1) * (x1 - x0), y = (inkHash(i, seed, 2) - .5) * t * .8; gr.moveTo(x, y); gr.lineTo(Math.min(x1, x + .2 + .5 * inkHash(i, seed, 3)), y); }
            g.lineWidth = .018; g.strokeStyle = P.css('ink', .6); g.stroke(gr);
            g.lineWidth = .02; g.strokeStyle = P.css('light', .25); g.beginPath(); g.moveTo(x0, -t / 2 + .035); g.lineTo(x1, -t / 2 + .035); g.stroke();
            g.lineWidth = .05; g.strokeStyle = P.css('ink', .95); g.stroke(body);
            for (let i = 0, n = Math.max(1, Math.round((x1 - x0) / 2)); i <= n; i++) {
                const x = x0 + (x1 - x0) * i / n, s = t * 1.35, q = new Path2D();
                q.rect(Math.max(x0, Math.min(x1 - s, x - s / 2)), -s / 2, s, s);
                g.fillStyle = P.css('woodL', 1, -.1); g.fill(q); g.lineWidth = .04; g.stroke(q);
            }
        }
    }
    g.restore();
}
function _inkDoor(g, P, d, mask) {
    g.save();
    g.translate(d.p[0], d.p[1]); g.rotate(d.a);
    const p = new _InkPen(g, P); p.r = d.a; p.mask = mask; p.rnd = inkRng(Math.round(d.p[0] * 31 + d.p[1] * 57));
    if (d.k === 'window') {
        p.body(p.rect(0, -d.t / 2, d.len, d.t, .005), 'stone', { lw: .045, l: -.25, size: 1 });
        p.fill(p.rect(.06, -.09, d.len - .12, .18, .003), 'glass', .9); p.line(p.rect(.06, -.09, d.len - .12, .18, .003), .03, .9);
        p.lines([[d.len / 2, -.09, d.len / 2, .09]], .03, .9); p.lines([[.12, .04, .3, -.05]], .025, .7, 'light');
    } else {
        if (!mask) p.fill(p.rect(0, -d.t / 2, d.len, d.t, .003), 'ink', .4);
        g.save();
        if (d.k === 'ajar') g.rotate(-1.15);
        p.body(p.rect(.02, -.09, d.len - .04, .18, .006), 'woodL', { lw: .045, size: d.len });
        p.lines([.25, .5, .75].map(k => [d.len * k, -.08, d.len * k, .08]), .022, .8);
        for (const k of [.15, .85]) p.lines([[d.len * k, -.09, d.len * k, .09]], .06, .95, 'iron');
        p.body(p.disc(d.len * .9, 0, .05), 'gold', { lw: .02, size: .1 });
        g.restore();
        for (const x of [-.02, d.len + .02]) p.body(p.rect(x - .07, -d.t / 2 - .04, .14, d.t + .08, .004), 'wood', { lw: .035, size: .4 });
    }
    g.restore();
}

// Draw the rectangle (x, y, w, h) in pixels of the scene at px per cell; returns the canvas.
function inkTile(pr, P, x, y, w, h, px) {
    const K = _inkScene(pr), M = Math.ceil(px * 1.1), W = w + 2 * M, H = h + 2 * M;
    // On the CPU: a GPU canvas only queues its work, and the export then waits longer reading it back.
    // shortcut: a 6144 px export takes 9-10 s for a 5 s target, WebP included (spec §12).
    const layer = () => { const c = new OffscreenCanvas(W, H), q = c.getContext('2d', { willReadFrequently: true }); q.setTransform(px, 0, 0, px, M - x, M - y); return q; };
    const b = [(x - M) / px, (y - M) / px, (x + w + M) / px, (y + h + M) / px];
    const hit = (bx, by, r) => bx + r > b[0] && bx - r < b[2] && by + r > b[1] && by - r < b[3];
    const pats = _inkPatterns();
    const over = (q, name, cells, op, a) => {
        const p = q.createPattern(pats[name], 'repeat');
        p.setTransform(new DOMMatrix([cells / 256, 0, 0, cells / 256, 0, 0]));
        q.save(); q.globalCompositeOperation = op; q.globalAlpha = a; q.fillStyle = p; q.fillRect(b[0], b[1], b[2] - b[0], b[3] - b[1]); q.restore();
    };
    const g = layer();

    // Ground.
    const mat = (name, dir, area) => {
        g.fillStyle = P.css(name); g.fillRect(area[0], area[1], area[2] - area[0], area[3] - area[1]);
        const base = { sandstone: 'flag', tile: 'slab' }[name] || name;
        INK_MATS[base]?.(g, P, area, name, dir);
    };
    if (pr.base) mat(pr.base, 0, b);
    for (const t of K.terrain) {
        const a = [Math.max(b[0], t.box[0]), Math.max(b[1], t.box[1]), Math.min(b[2], t.box[2]), Math.min(b[3], t.box[3])];
        if (a[0] >= a[2] || a[1] >= a[3]) continue;
        g.save(); g.clip(t.path);
        if (t.mat === 'shade') { g.fillStyle = P.css('ink', .35); g.fillRect(a[0], a[1], a[2] - a[0], a[3] - a[1]); g.restore(); continue; }
        mat(t.mat, t.dir, a);
        g.lineJoin = 'round';
        if (t.mat === 'water' || t.mat === 'ice' || t.mat === 'lava') {   // shallows to depth, then foam
            for (const [k, c, al, l] of [[2.4, 'water', .3, .14], [1.3, 'water', .35, .2], [.55, 'foam', .2, 0], [.22, 'foam', .28, 0]]) { g.lineWidth = k; g.strokeStyle = P.css(c, al, l); g.stroke(t.path); }
        } else if (!t.hard) for (const [k, al] of [[.9, .12], [.4, .16], [.14, .3]]) { g.lineWidth = k; g.strokeStyle = P.css('ink', al); g.stroke(t.path); }
        g.restore();
        if (!t.hard) {
            g.lineWidth = t.mat === 'water' ? .09 : .035; g.strokeStyle = P.css('ink', t.mat === 'water' ? .85 : .5); g.stroke(t.path);
            if (t.mat === 'water') { g.save(); g.lineWidth = .7; g.strokeStyle = P.css('ink', .16); g.stroke(t.path); g.restore(); }
        }
    }
    // Wash: broad pools and dry brush, stronger with the wash.
    over(g, 'wash', 8.5, 'overlay', .3 + .3 * P.wash);
    over(g, 'pool', 11, 'source-over', .2 + .25 * P.wash);

    const list = K.objects.filter(e => hit(e.o.x, e.o.y, _inkReach(e.o)));
    for (const e of list) if (e.def.flat) _inkObject(g, P, e, false);

    // Cast shadows: the silhouettes swept along the light, softened once.
    const cast = (draw, steps, blur, al) => {
        const m = layer(); draw(m);
        const s = new OffscreenCanvas(W, H), q = s.getContext('2d', { willReadFrequently: true });
        const n = Math.max(2, Math.ceil(steps * px / 10));
        for (let i = 0; i <= n; i++) q.drawImage(m.canvas, INK_SUN[0] * steps * px * i / n, INK_SUN[1] * steps * px * i / n);
        g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
        g.globalAlpha = al; if (blur) g.filter = `blur(${blur * px}px)`;
        g.drawImage(s, 0, 0);
        g.restore();
    };
    const solid = list.filter(e => !e.def.flat && !e.def.top), tops = list.filter(e => e.def.top);
    if (solid.length) {
        cast(m => solid.forEach(e => _inkObject(m, P, e, true)), .14, .035, .62);
        const tall = solid.filter(e => e.def.h >= .25);
        if (tall.length) cast(m => tall.forEach(e => _inkObject(m, P, e, true)), .5, .07, .34);
    }
    const walls = pr.walls.filter(v => hit(v.p[0] + Math.cos(v.a) * v.len / 2, v.p[1] + Math.sin(v.a) * v.len / 2, v.len / 2 + 1));
    const doors = [...pr.doors, ...pr.windows].filter(v => hit(v.p[0], v.p[1], v.len + 1));
    const wallMask = m => { walls.forEach(v => _inkWall(m, P, v, true)); doors.forEach(v => _inkDoor(m, P, v, true)); };
    const rockMask = m => { m.save(); m.fillStyle = '#000'; m.fillRect(b[0], b[1], b[2] - b[0], b[3] - b[1]); m.globalCompositeOperation = 'destination-out'; m.fill(K.carve); m.restore(); };
    for (const e of solid) if (e.def.h < .3) _inkObject(g, P, e, false);
    if (walls.length || doors.length) { cast(wallMask, .55, .05, .5); cast(wallMask, 0, .3, .5); }
    if (K.carve) { cast(rockMask, .7, .07, .55); cast(rockMask, 0, .45, .6); }
    for (const e of solid) if (e.def.h >= .3) _inkObject(g, P, e, false);

    // Rock: dark paper, hatching along the edge, the edge itself.
    if (K.carve) {
        const q = layer();
        q.fillStyle = P.css('sheet'); q.fillRect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
        q.lineJoin = 'round';
        for (const [k, al] of [[3, .35], [1.9, .4], [1, .55]]) { q.lineWidth = k; q.strokeStyle = P.css('void', al); q.stroke(K.carve); }
        over(q, 'wash', 9, 'overlay', .42);
        q.lineCap = 'round';
        q.lineWidth = .034; q.strokeStyle = P.css('hatch', .85); K.hatch[0].each(b, p => q.stroke(p));
        q.lineWidth = .026; q.strokeStyle = P.css('hatch', .5); K.hatch[1].each(b, p => q.stroke(p));
        if (pr.lined) {
            q.lineJoin = 'miter'; q.lineWidth = .96; q.strokeStyle = P.css('ink'); q.stroke(K.carve);
            q.lineWidth = .82; q.strokeStyle = P.css('stone', 1, -.12); q.stroke(K.carve);
            q.lineWidth = .4; q.strokeStyle = P.css('stone', 1, .06); q.stroke(K.carve);
            q.lineWidth = .032; q.strokeStyle = P.css('ink', .85); K.joints.each(b, p => q.stroke(p));
            over(q, 'wash', 3, 'overlay', .4);
        } else {
            q.lineWidth = .62; q.strokeStyle = P.css('rock', 1, -.22); q.stroke(K.carve);
            q.lineWidth = .4; q.strokeStyle = P.css('rock', 1, -.02); q.stroke(K.carve);
            over(q, 'wash', 2.8, 'overlay', .4);
        }
        q.fillStyle = P.css('ink', 1); K.edge.each(b, p => q.fill(p));
        q.save(); q.globalCompositeOperation = 'destination-out'; q.fill(K.carve); q.restore();
        g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(q.canvas, 0, 0); g.restore();
        g.fillStyle = P.css('light', .16); g.save(); g.translate(.03, .04); g.clip(K.carve); g.translate(.02, .02); g.lineWidth = .035; g.strokeStyle = P.css('light', .22); g.stroke(K.carve); g.restore();
    }
    walls.forEach(v => _inkWall(g, P, v, false));
    doors.forEach(v => _inkDoor(g, P, v, false));
    if (tops.length) { cast(m => tops.forEach(e => _inkObject(m, P, e, true)), .75, .09, .5); tops.forEach(e => _inkObject(g, P, e, false)); }

    // Fires warm the ground around them, faintly: the real light is the engine's.
    for (const l of pr.lights) {
        if (!hit(l.x, l.y, 3) || l.cold) continue;
        const gr = g.createRadialGradient(l.x, l.y, 0, l.x, l.y, 2.6);
        gr.addColorStop(0, P.css('fire', .2)); gr.addColorStop(1, P.css('fire', 0));
        g.save(); g.globalCompositeOperation = 'lighter'; g.fillStyle = gr; g.fillRect(l.x - 3, l.y - 3, 6, 6); g.restore();
    }
    // Paper: grain, and worn darker edges of the sheet.
    over(g, 'grain', 3.4, 'overlay', .2);
    const E = 1.6;
    for (const [ax, ay, bx, by] of [[0, 0, E, 0], [pr.w, 0, pr.w - E, 0], [0, 0, 0, E], [0, pr.h, 0, pr.h - E]]) {
        const gr = g.createLinearGradient(ax, ay, bx, by);
        gr.addColorStop(0, P.css('sheet', .85)); gr.addColorStop(.35, P.css('sheet', .35)); gr.addColorStop(1, P.css('sheet', 0));
        g.fillStyle = gr; g.fillRect(b[0], b[1], b[2] - b[0], b[3] - b[1]);
    }
    const out = new OffscreenCanvas(w, h);
    out.getContext('2d', { willReadFrequently: true }).drawImage(g.canvas, -M, -M);
    return out;
}

// Worker side.
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
    let pr = null, P = null;
    self.onmessage = e => {
        const d = e.data;
        if (d.prepared) pr = d.prepared;
        if (d.colors) P = _inkPalette(d.colors, d.wash);
        if (d.id === undefined) return;
        const t = performance.now(), bmp = inkTile(pr, P, d.x, d.y, d.w, d.h, d.px).transferToImageBitmap();
        self.postMessage({ id: d.id, x: d.x, y: d.y, bmp, ms: performance.now() - t }, [bmp]);
    };
}
