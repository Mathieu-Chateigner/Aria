// Map engine benchmark (aria-bench.html): the real mapView() and lighting of the panels on a
// synthetic dungeon, with no session. Budget (specs/2026-12-02-atelier-v2-design.md): vision
// < 4 ms at 3,000 walls, a full lighting update < 16 ms, 60 frames a second.
// Results also land in window.BENCH.

const _benchQ = new URLSearchParams(location.search);
// ?image=6144: the largest picture of an Atelier map.
const BENCH_W = +_benchQ.get('image') || 4096, BENCH_H = BENCH_W * 3 / 4, BENCH_CELL = 64;

// Same numbers on every run and every machine.
function benchRandom(seed) {
    return () => {
        seed = seed + 0x6D2B79F5 | 0;
        let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}

// `n` walls: four in five on the cell edges (a building's), the rest slanted (a cave's).
function benchGeometry(n) {
    const rnd = benchRandom(7), cols = BENCH_W / BENCH_CELL, rows = BENCH_H / BENCH_CELL, walls = [];
    const int = k => Math.floor(rnd() * k);
    while (walls.length < n) {
        if (rnd() < .8) {
            const x = int(cols) * BENCH_CELL, y = int(rows) * BENCH_CELL, len = (1 + int(3)) * BENCH_CELL;
            walls.push(rnd() < .5 ? [[x, y], [x + len, y]] : [[x, y], [x, y + len]]);
        } else {
            const x = rnd() * BENCH_W, y = rnd() * BENCH_H, a = rnd() * Math.PI * 2, l = 20 + rnd() * 90;
            walls.push([[x, y], [x + Math.cos(a) * l, y + Math.sin(a) * l]]);
        }
    }
    const lights = Array.from({ length: 30 }, () => ({ x: rnd() * BENCH_W, y: rnd() * BENCH_H, r: BENCH_CELL * 6, color: '#ffb760' }));
    return lightGeoCheck({ walls, doors: [], lights });
}

function benchState(n) {
    const url = SUPABASE_URL + '/storage/v1/object/public/bench/geo' + n + '.json';
    _lightGeo.set(url + '?v=1', benchGeometry(n));
    const rnd = benchRandom(11);
    return {
        kind: 'tactique', mapId: 'bench' + n, size: { w: BENCH_W, h: BENCH_H }, name: n + ' murs',
        grid: { cell: BENCH_CELL, ox: 0, oy: 0, show: true },
        light: { mode: 'nuit', vision: BENCH_CELL * 8, url, v: '1', ex: 0, flip: [] },
        tokens: Array.from({ length: 6 }, (_, i) => ({ id: 't' + i, own: 'c' + i, name: 'PJ ' + (i + 1), size: 1,
            x: 400 + rnd() * (BENCH_W - 800), y: 400 + rnd() * (BENCH_H - 800), hp: 1 })),
    };
}

function benchPicture() {
    const cv = document.createElement('canvas'), rnd = benchRandom(3);
    cv.width = BENCH_W; cv.height = BENCH_H;
    const g = cv.getContext('2d');
    g.fillStyle = 'rgb(96,88,74)';
    g.fillRect(0, 0, BENCH_W, BENCH_H);
    for (let i = 0; i < 60000; i++) {
        g.fillStyle = `rgba(${40 + rnd() * 160 | 0},${40 + rnd() * 140 | 0},${30 + rnd() * 110 | 0},.35)`;
        g.fillRect(rnd() * BENCH_W, rnd() * BENCH_H, 3 + rnd() * 40, 3 + rnd() * 40);
    }
    return new Promise(r => cv.toBlob(b => r(URL.createObjectURL(b)), 'image/webp', .85));
}

// What renderMapTab() does on a state, with the same calls.
function benchRender(st, pic, who) {
    const t0 = performance.now();
    const light = lightView(st, lightGeometry(mapLight(st)), who);
    const t1 = performance.now();
    const explored = exploreMemory(st, light, who);
    const t2 = performance.now();
    const seen = visibleTokens(st, who, light);
    mapView(document.getElementById('bench-stage'), { imageUrl: pic, vb: mapVB(st), grid: mapGrid(st), light, explored,
        title: st.name, kicker: 'Banc',
        tokens: seen.map(t => ({ id: t.id, x: t.x, y: t.y, size: 1, name: t.name, ini: 'P', hp: t.hp })) });
    const t3 = performance.now();
    return { view: t1 - t0, explore: t2 - t1, draw: t3 - t2, all: t3 - t0 };
}

const benchFrame = () => new Promise(requestAnimationFrame);
const benchPct = (a, p) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))];
const benchMs = v => v == null ? '-' : v.toFixed(v < 10 ? 2 : 0);

// Frame times while `step(i)` runs once per frame.
async function benchFrames(n, step, maxMs = 8000) {
    const gaps = [], work = [];
    let last = await benchFrame();
    const t0 = performance.now();
    for (let i = 0; i < n && performance.now() - t0 < maxMs; i++) {
        const w = performance.now();
        step(i);
        work.push(performance.now() - w);
        const t = await benchFrame();
        gaps.push(t - last);
        last = t;
    }
    return { frames: gaps.length, p50: benchPct(gaps, .5), p95: benchPct(gaps, .95), max: Math.max(...gaps),
             work50: benchPct(work, .5), work95: benchPct(work, .95) };
}

async function benchCase(n, pic) {
    const st = benchState(n), geo = lightGeometry(mapLight(st)), box = { x0: 0, y0: 0, x1: BENCH_W, y1: BENCH_H };
    for (const k of Object.keys(localStorage)) if (k.startsWith('aria-explore:bench')) localStorage.removeItem(k);
    const out = { walls: n };
    // One line of sight over the whole map, each from a point never asked before.
    const rnd = benchRandom(23), vis = [];
    for (let i = 0, sum = 0; i < 20 && sum < 6000; i++) {
        const t = performance.now();
        visionPolygon(100 + rnd() * (BENCH_W - 200), 100 + rnd() * (BENCH_H - 200), lightBlockers(geo, []), box);
        vis.push(performance.now() - t);
        sum += vis[i];
    }
    out.visionFirst = vis[0];
    out.vision50 = benchPct(vis, .5);
    out.vision95 = benchPct(vis, .95);
    out.first = benchRender(st, pic, null);
    await new Promise(r => setTimeout(r, 600));
    // A state arriving with nothing changed for the lighting (HP, a monster…).
    out.same = benchPct([0, 1, 2].map(() => benchRender(st, pic, null).all), .5);
    // One token walking, an update every frame: whole table, then one player.
    for (const [key, who] of [['walkTable', null], ['walkPlayer', 'c0']])
        out[key] = await benchFrames(90, i => { st.tokens[0].x += i % 60 < 30 ? 6 : -6; benchRender(st, pic, who); });
    benchRender(st, pic, null);
    const c = document.getElementById('bench-stage');
    out.pan = await benchFrames(120, i => mapViewSetView(c, { x: BENCH_W / 2 + Math.sin(i / 15) * 900, y: BENCH_H / 2, k: 2.5 }));
    await new Promise(r => setTimeout(r, 400));
    out.zoom = await benchFrames(120, i => mapViewSetView(c, { x: BENCH_W / 2, y: BENCH_H / 2, k: 2.2 + Math.sin(i / 20) * 1.2 }));
    // The sharp redraw once the hand stops, 220 ms later.
    out.rest = await benchFrames(30, () => {});
    mapViewSetView(c, { x: BENCH_W / 2, y: BENCH_H / 2, k: 1 });
    return out;
}

function benchGPU() {
    const gl = document.createElement('canvas').getContext('webgl'), x = gl?.getExtension('WEBGL_debug_renderer_info');
    return x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : 'inconnu';
}

async function benchRun() {
    const say = t => { document.getElementById('bench-status').textContent = t; };
    window._fileUrl = u => u;   // the picture is a blob: of our own
    const pic = await benchPicture(), sizes = _benchQ.get('murs') ? [+_benchQ.get('murs')] : [300, 1000, 3000];
    const res = { gpu: benchGPU(), dpr: devicePixelRatio, size: [innerWidth, innerHeight], cases: [] };
    const f = x => `p50 ${benchMs(x.p50)} p95 ${benchMs(x.p95)} max ${benchMs(x.max)} (calcul p50 ${benchMs(x.work50)} p95 ${benchMs(x.work95)}, ${x.frames} images)`;
    for (const n of sizes) {
        say(n + ' murs…');
        await benchFrame(); await benchFrame();
        res.cases.push(await benchCase(n, pic));
        document.getElementById('bench-out').textContent = `${res.gpu} · dpr ${res.dpr} · ${res.size.join('×')}\n`
            + res.cases.map(c => `\n${c.walls} murs (ms)`
            + `\n  vision, premier point  ${benchMs(c.visionFirst)}, p50 ${benchMs(c.vision50)}, p95 ${benchMs(c.vision95)}`
            + `\n  premier éclairage      ${benchMs(c.first.all)} = vue ${benchMs(c.first.view)} + mémoire ${benchMs(c.first.explore)} + dessin ${benchMs(c.first.draw)}`
            + `\n  état sans changement   ${benchMs(c.same)}`
            + `\n  jeton, toute la table  ${f(c.walkTable)}\n  jeton, un joueur       ${f(c.walkPlayer)}`
            + `\n  déplacement            ${f(c.pan)}\n  zoom                   ${f(c.zoom)}
  arrêt du zoom          ${f(c.rest)}`).join('\n');
    }
    say('terminé');
    window.BENCH = res;
}
document.getElementById('bench-run').onclick = benchRun;
if (_benchQ.has('auto')) benchRun();
