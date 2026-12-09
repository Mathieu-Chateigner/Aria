// Map import and generation — pure functions, no DOM, no network.
// specs/2026-11-26-competitive-research.md, section 4.2.
//
// Every source (Universal VTT file today; Watabou JSON and the in-house generator later)
// ends in the same shape, in pixels of the map image:
//
//   { size: { w, h },                      image pixels
//     grid: { cell, ox, oy },              cell side in pixels, grid origin
//     walls:      [[[x, y], …], …],        polylines that block movement and sight
//     seeThrough: [[[x, y], …], …],        block movement only (pillars, furniture)
//     doors:  [{ a: [x, y], b: [x, y], closed }],
//     lights: [{ x, y, r, color, intensity }] }   r in pixels, color '#rrggbb'
//
// The walls, doors and lights feed the dynamic lighting (specs/2026-10-05-carte-tactique-design.md,
// phase 5): lightGeoCheck() / lightView() in aria-supabase.js read this file back.

const MAPGEO_MAX_LINES = 20000;     // polylines + doors + lights, a pathological file stops here
const MAPGEO_MAX_POINTS = 200000;   // points over every polyline

// Universal VTT (.dd2vtt, .df2vtt, .uvtt — Dungeondraft, DungeonFog, Arkenforge…).
// Coordinates in the file are in grid cells from `map_origin`; the image is
// map_size × pixels_per_grid pixels with its top-left on map_origin, so the grid starts
// at the image corner. Returns { geometry, image: { mime, b64 } } or throws a French
// message the GM can read.
function parseUVTT(data) {
    if (typeof data === 'string') {
        try { data = JSON.parse(data); } catch { throw new Error('fichier illisible (JSON invalide)'); }
    }
    if (!data || typeof data !== 'object') throw new Error('fichier illisible');
    const res = data.resolution || {};
    const ppg = Number(res.pixels_per_grid);
    const cw = Number(res.map_size?.x), ch = Number(res.map_size?.y);
    if (!(ppg > 0) || !(cw > 0) || !(ch > 0)) throw new Error('pas un fichier Universal VTT (résolution absente)');
    if (typeof data.image !== 'string' || data.image.length < 16) throw new Error('le fichier ne contient pas d’image');
    const ox = Number(res.map_origin?.x) || 0, oy = Number(res.map_origin?.y) || 0;

    let lines = 0, points = 0;
    const pt = p => {
        const x = Number(p?.x), y = Number(p?.y);
        return Number.isFinite(x) && Number.isFinite(y) ? [(x - ox) * ppg, (y - oy) * ppg] : null;
    };
    const polylines = list => (Array.isArray(list) ? list : []).flatMap(line => {
        if (!Array.isArray(line) || lines >= MAPGEO_MAX_LINES) return [];
        const pts = line.map(pt).filter(Boolean);
        if (pts.length < 2 || points + pts.length > MAPGEO_MAX_POINTS) return [];
        lines++; points += pts.length;
        return [pts];
    });
    const walls = polylines(data.line_of_sight);
    const seeThrough = polylines(data.objects_line_of_sight);

    const doors = (Array.isArray(data.portals) ? data.portals : []).flatMap(d => {
        const b = Array.isArray(d?.bounds) ? d.bounds.map(pt).filter(Boolean) : [];
        if (b.length < 2 || lines >= MAPGEO_MAX_LINES) return [];
        lines++;
        return [{ a: b[0], b: b[1], closed: d.closed !== false }];
    });

    const lights = (Array.isArray(data.lights) ? data.lights : []).flatMap(l => {
        const p = pt(l?.position), r = Number(l?.range);
        if (!p || !(r > 0) || lines >= MAPGEO_MAX_LINES) return [];
        lines++;
        const i = Number(l.intensity);
        return [{ x: p[0], y: p[1], r: r * ppg, color: uvttColor(l.color),
                  intensity: Number.isFinite(i) ? Math.max(0, Math.min(1, i)) : 1 }];
    });

    return {
        geometry: { size: { w: cw * ppg, h: ch * ppg }, grid: { cell: ppg, ox: 0, oy: 0 },
                    walls, seeThrough, doors, lights },
        image: { mime: uvttImageMime(data.image), b64: data.image.replace(/^data:[^,]*,/, '') },
    };
}

// UVTT colors are 'aarrggbb' (alpha first), sometimes 'rrggbb'. Anything else: warm white.
function uvttColor(c) {
    const s = String(c || '').replace(/^#/, '').toLowerCase();
    if (/^[0-9a-f]{8}$/.test(s)) return '#' + s.slice(2);
    if (/^[0-9a-f]{6}$/.test(s)) return '#' + s;
    return '#ffeccd';
}

// The image is bare base64 (or, from some exporters, a data: URL). The first bytes say
// what it is; PNG is what Dungeondraft writes.
function uvttImageMime(b64) {
    const m = /^data:(image\/[a-z+]+);/.exec(b64);
    if (m) return m[1];
    const s = b64.replace(/^data:[^,]*,/, '');
    if (s.startsWith('/9j/')) return 'image/jpeg';
    if (s.startsWith('UklGR')) return 'image/webp';
    return 'image/png';
}

// The same geometry for an image that came out k times its size (the upload shrinks
// pictures over 4096 px): every coordinate and the grid follow.
function scaleMapGeometry(g, k) {
    const p = ([x, y]) => [x * k, y * k];
    return {
        size: { w: g.size.w * k, h: g.size.h * k },
        grid: { cell: g.grid.cell * k, ox: g.grid.ox * k, oy: g.grid.oy * k },
        walls: g.walls.map(l => l.map(p)),
        seeThrough: g.seeThrough.map(l => l.map(p)),
        doors: g.doors.map(d => ({ a: p(d.a), b: p(d.b), closed: d.closed })),
        lights: g.lights.map(l => ({ ...l, x: l.x * k, y: l.y * k, r: l.r * k })),
    };
}

// The long side of a picture Aria draws itself, and the cell size that fits a board in it.
const BOARD_MAX_PX = 6144;
function boardPx(b) { return Math.max(24, Math.min(70, Math.floor(BOARD_MAX_PX / Math.max(b.w, b.h)))); }

// The flipped doors (`light.flip`, numbers in the old geometry file) found again in a new
// one: the nearest door within half a cell, kept open or closed as it stood. Cells from each
// grid's origin, so a board redrawn at another size still matches.
function remapFlip(flip, oldGeo, newGeo) {
    const mid = g => {
        const { cell = 1, ox = 0, oy = 0 } = g?.grid || {};
        return (Array.isArray(g?.doors) ? g.doors : []).map(d => {
            const x = ((+d?.a?.[0] + +d?.b?.[0]) / 2 - ox) / cell, y = ((+d?.a?.[1] + +d?.b?.[1]) / 2 - oy) / cell;
            return Number.isFinite(x) && Number.isFinite(y) ? { x, y, closed: d.closed !== false } : null;
        });
    };
    const from = mid(oldGeo), to = mid(newGeo), out = new Set();
    for (const i of Array.isArray(flip) ? flip : []) {
        const o = from[i];
        if (!o) continue;
        let best = -1, near = .5;
        to.forEach((d, j) => {
            const l = d ? Math.hypot(d.x - o.x, d.y - o.y) : 1;
            if (l < near) { near = l; best = j; }
        });
        if (best >= 0 && to[best].closed === o.closed) out.add(best);
    }
    return [...out].sort((a, b) => a - b);
}

// ── Watabou One Page Dungeon (right-click → Export JSON) ──
// The export holds no picture, and its PNG has margins and a title that line up with no
// grid, so Aria draws the map itself from the cells: the grid then matches by
// construction. Schema as read by the Foundry importer (one-page-parser): rects
// { x, y, w, h } in cells (y down), doors { x, y, dir: { x, y }, type } on a cell of their
// own, notes { text, ref, pos: { x, y } }. Door types: 1 door, 2 opening, 3 / 8 stairs,
// 4 bars, 5 double door, 6 secret, 7 flush door; 0 nothing.
// shortcut: rotunda rooms are drawn square, water is ignored.

const WATABOU_MARGIN = 2;      // empty cells around the dungeon, room for the hatching
const WATABOU_MAX_CELLS = 400; // a side longer than this is not a dungeon
const DOOR_SOLID = [1, 5, 6, 7];

function parseWatabou(data) {
    if (typeof data === 'string') {
        try { data = JSON.parse(data); } catch { throw new Error('fichier illisible (JSON invalide)'); }
    }
    if (!data || !Array.isArray(data.rects)) throw new Error('pas un export One Page Dungeon (aucune salle)');
    const int = v => v !== null && v !== '' && Number.isFinite(+v) ? Math.round(+v) : null;
    const rects = data.rects.flatMap(r => {
        const x = int(r?.x), y = int(r?.y), w = int(r?.w), h = int(r?.h);
        return x === null || y === null || !(w > 0) || !(h > 0) ? [] : [{ x, y, w, h }];
    });
    if (!rects.length) throw new Error('pas un export One Page Dungeon (aucune salle)');
    const doors = (Array.isArray(data.doors) ? data.doors : []).flatMap(d => {
        const x = int(d?.x), y = int(d?.y), type = int(d?.type) ?? 1;
        if (x === null || y === null || type === 0) return [];
        // dir is the way through; anything but a horizontal axis reads as vertical.
        const dx = Math.sign(+d.dir?.x || 0), dy = dx ? 0 : 1;
        return [{ x, y, dx, dy, type }];
    });

    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const grow = (x, y, w, h) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + w); y1 = Math.max(y1, y + h); };
    rects.forEach(r => grow(r.x, r.y, r.w, r.h));
    doors.forEach(d => grow(d.x, d.y, 1, 1));
    const w = x1 - x0 + 2 * WATABOU_MARGIN, h = y1 - y0 + 2 * WATABOU_MARGIN;
    if (w > WATABOU_MAX_CELLS || h > WATABOU_MAX_CELLS) throw new Error('donjon trop grand');
    const sx = WATABOU_MARGIN - x0, sy = WATABOU_MARGIN - y0;   // file cells → our cells

    // floor[y * w + x] = 1 for every walkable cell, door cells included.
    const floor = new Uint8Array(w * h);
    rects.forEach(r => {
        for (let y = r.y; y < r.y + r.h; y++)
            for (let x = r.x; x < r.x + r.w; x++) floor[(y + sy) * w + x + sx] = 1;
    });
    doors.forEach(d => { floor[(d.y + sy) * w + d.x + sx] = 1; });

    const cell = p => {
        const x = Number(p?.x), y = Number(p?.y);
        return Number.isFinite(x) && Number.isFinite(y) ? [x + sx, y + sy] : null;
    };
    const notes = (Array.isArray(data.notes) ? data.notes : []).flatMap(n => {
        const p = cell(n?.pos);
        const text = String(n?.text ?? '').trim().slice(0, 2000);
        return p && text ? [{ x: p[0], y: p[1], ref: String(n.ref ?? '').slice(0, 8), text }] : [];
    });
    const columns = (Array.isArray(data.columns) ? data.columns : []).map(cell).filter(Boolean);

    return {
        title: String(data.title ?? '').trim().slice(0, 120),
        story: String(data.story ?? '').trim().slice(0, 4000),
        w, h, floor,
        doors: doors.map(d => ({ ...d, x: d.x + sx, y: d.y + sy })),
        notes, columns,
    };
}

// The walls of a cell grid: every edge between a floor cell and a non-floor cell, merged
// into the longest straight runs. Segments in cells, [[x, y], [x, y]].
function cellWalls(floor, w, h) {
    const at = (x, y) => x >= 0 && y >= 0 && x < w && y < h && floor[y * w + x] === 1;
    const out = [];
    for (let y = 0; y <= h; y++) {                       // horizontal edges, above row y
        let start = null;
        for (let x = 0; x <= w; x++) {
            const edge = x < w && at(x, y - 1) !== at(x, y);
            if (edge && start === null) start = x;
            if (!edge && start !== null) { out.push([[start, y], [x, y]]); start = null; }
        }
    }
    for (let x = 0; x <= w; x++) {                       // vertical edges, left of column x
        let start = null;
        for (let y = 0; y <= h; y++) {
            const edge = y < h && at(x - 1, y) !== at(x, y);
            if (edge && start === null) start = y;
            if (!edge && start !== null) { out.push([[x, start], [x, y]]); start = null; }
        }
    }
    return out;
}

// A door is a line across the middle of its cell, square to the way through. In cells.
function _doorLine(d) {
    return d.dy ? [[d.x, d.y + .5], [d.x + 1, d.y + .5]] : [[d.x + .5, d.y], [d.x + .5, d.y + 1]];
}

// A parsed dungeon as the shared geometry, at `px` pixels per cell. Bars block movement,
// not sight; a secret door is a closed door marked secret; openings and stairs are floor.
function dungeonGeometry(d, px) {
    const P = ([x, y]) => [x * px, y * px];
    const doors = [], seeThrough = [];
    d.doors.forEach(dd => {
        const [a, b] = _doorLine(dd).map(P);
        if (dd.type === 4) seeThrough.push([a, b]);
        else if (DOOR_SOLID.includes(dd.type)) doors.push(dd.type === 6 ? { a, b, closed: true, secret: true } : { a, b, closed: true });
    });
    return {
        size: { w: d.w * px, h: d.h * px }, grid: { cell: px, ox: 0, oy: 0 },
        walls: cellWalls(d.floor, d.w, d.h).map(s => s.map(P)),
        seeThrough, doors, lights: _boardLights(d, px),
    };
}

// Wall segments (cells) cut into unit edges and chained into closed loops: the outline of
// each room or cave, and of each pillar of rock inside one.
function _wallLoops(segs) {
    const edges = [];
    segs.forEach(([[ax, ay], [bx, by]]) => {
        const n = Math.abs(bx - ax) + Math.abs(by - ay), sx = Math.sign(bx - ax), sy = Math.sign(by - ay);
        for (let k = 0; k < n; k++) edges.push([[ax + sx * k, ay + sy * k], [ax + sx * (k + 1), ay + sy * (k + 1)]]);
    });
    const at = new Map(), key = ([x, y]) => x + ',' + y;
    edges.forEach((e, i) => e.forEach(p => { const k = key(p); if (!at.has(k)) at.set(k, []); at.get(k).push(i); }));
    const used = new Uint8Array(edges.length), loops = [];
    for (let i = 0; i < edges.length; i++) {
        if (used[i]) continue;
        used[i] = 1;
        const loop = [edges[i][0]];
        let cur = edges[i][1];
        for (;;) {
            loop.push(cur);
            const next = (at.get(key(cur)) || []).find(j => !used[j]);
            if (next === undefined) break;
            used[next] = 1;
            const e = edges[next];
            cur = e[0][0] === cur[0] && e[0][1] === cur[1] ? e[1] : e[0];
        }
        loops.push(loop);
    }
    return loops;
}

// A closed loop rounded by corner cutting, after nudging its corners: a cave's wall.
function _roughLoop(loop, amp) {
    let p = loop.map(([x, y]) => [x + _jit(x, y, 91) * amp, y + _jit(x, y, 92) * amp]);
    for (let it = 0; it < 3; it++) {
        const q = [];
        for (let i = 0; i < p.length; i++) {
            const [ax, ay] = p[i], [bx, by] = p[(i + 1) % p.length];
            q.push([ax * .75 + bx * .25, ay * .75 + by * .25], [ax * .25 + bx * .75, ay * .25 + by * .75]);
        }
        p = q;
    }
    return p;
}

// Draw a cell dungeon (Watabou, genDungeon) or a cave (genCave, d.cave), « Cartographe »
// style: rock as clusters of short strokes around the rooms, flagstones and rubble on the
// floor, a shadow along the walls, the walls inked; a cave's walls are rounded.
// shortcut: a cave's drawn wall strays up to half a cell from the stored (square) walls.
function drawDungeon(canvas, d, px, colors) {
    const c = colors;
    canvas.width = d.w * px; canvas.height = d.h * px;
    const CW = canvas.width, CH = canvas.height;
    const g = canvas.getContext('2d');
    const shown = d.floor.slice();
    d.doors.forEach(dd => { if (dd.type === 6) shown[dd.y * d.w + dd.x] = 0; });
    const isFloor = (x, y) => x >= 0 && y >= 0 && x < d.w && y < d.h && shown[y * d.w + x] === 1;
    const lw = k => Math.max(1, px * k);
    _paper(g, CW, CH, c, px / 3);

    // Rock: clusters of three or four short parallel strokes, each at its own angle.
    g.strokeStyle = c.hatch; g.lineWidth = lw(1 / 32); g.beginPath();
    for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) {
        if (isFloor(x, y)) continue;
        let near = 9;
        for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if (isFloor(x + i, y + j)) near = Math.min(near, Math.max(Math.abs(i), Math.abs(j)));
        if (near > 2) continue;
        const n = near === 1 ? 3 : 2;
        for (let k = 0; k < n; k++) {
            if (near === 2 && _cellHash(x, y, k + 40) < .45) continue;
            const cx = (x + _cellHash(x, y, k)) * px, cy = (y + _cellHash(x, y, k + 3)) * px, a = _cellHash(x, y, k + 6) * Math.PI;
            const m = 3 + Math.floor(_cellHash(x, y, k + 9) * 2), len = px * (.3 + .22 * _cellHash(x, y, k + 12)), sp = px * .09;
            const ux = Math.cos(a), uy = Math.sin(a);
            for (let q = 0; q < m; q++) {
                const o = (q - (m - 1) / 2) * sp, l = len * (.75 + .25 * _cellHash(x, y, k * 7 + q + 20));
                g.moveTo(cx - uy * o - ux * l / 2, cy + ux * o - uy * l / 2); g.lineTo(cx - uy * o + ux * l / 2, cy + ux * o + uy * l / 2);
            }
        }
    }
    g.stroke();

    const loops = _wallLoops(cellWalls(shown, d.w, d.h)).map(l => d.cave ? _roughLoop(l, .3) : l);
    const floorPath = () => {
        g.beginPath();
        loops.forEach(l => { l.forEach(([x, y], i) => i ? g.lineTo(x * px, y * px) : g.moveTo(x * px, y * px)); g.closePath(); });
    };
    floorPath(); g.fillStyle = c.floor; g.fill('evenodd');

    g.save(); floorPath(); g.clip('evenodd');
    if (d.cave) {   // uneven ground: stipple and pebbles
        g.fillStyle = c.hatch;
        for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) {
            if (!isFloor(x, y)) continue;
            for (let k = 0; k < 6; k++) g.fillRect((x + _cellHash(x, y, k + 50)) * px, (y + _cellHash(x, y, k + 56)) * px, lw(1 / 30), lw(1 / 30));
        }
    } else {        // flagstones: the grid, some slabs split, a few cracks
        g.strokeStyle = c.grid; g.lineWidth = 1; g.beginPath();
        for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) if (isFloor(x, y)) g.rect(x * px + .5, y * px + .5, px - 1, px - 1);
        g.stroke();
        g.strokeStyle = c.hatch; g.lineWidth = lw(1 / 40); g.beginPath();
        for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) {
            if (!isFloor(x, y)) continue;
            const r = _cellHash(x, y, 60);
            if (r < .18) { g.moveTo(x * px + px / 2, y * px); g.lineTo(x * px + px / 2, y * px + px); }
            else if (r < .3) {
                const sx = (x + .2 + .6 * _cellHash(x, y, 61)) * px, sy = (y + .2 + .6 * _cellHash(x, y, 62)) * px;
                g.moveTo(sx, sy); g.lineTo(sx + px * .18, sy + px * .08); g.lineTo(sx + px * .26, sy + px * .22);
                g.moveTo(sx + px * .18, sy + px * .08); g.lineTo(sx + px * .3, sy - px * .02);
            }
        }
        g.stroke();
    }
    if (d.water) {   // water: a wash, ripples, an inked bank
        const wet = (x, y) => isFloor(x, y) && d.water[y * d.w + x] === 1;
        g.fillStyle = c.water;
        for (let k = 0; k < 2; k++) for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) if (wet(x, y)) g.fillRect(x * px, y * px, px, px);
        _ripples(g, wet, d.w, d.h, px, c);
        _bank(g, wet, isFloor, d.w, d.h, px, c);
    }
    // Rubble by the walls.
    g.strokeStyle = c.inkSoft; g.fillStyle = c.stone; g.lineWidth = lw(1 / 40);
    for (let y = 0; y < d.h; y++) for (let x = 0; x < d.w; x++) {
        if (!isFloor(x, y) || d.water?.[y * d.w + x] || _cellHash(x, y, 70) > (d.cave ? .22 : .1)) continue;
        if (isFloor(x - 1, y) && isFloor(x + 1, y) && isFloor(x, y - 1) && isFloor(x, y + 1)) continue;
        for (let k = 0; k < 4; k++) {
            const r = px * (.04 + .06 * _cellHash(x, y, k + 71));
            g.beginPath(); g.ellipse((x + .2 + .6 * _cellHash(x, y, k + 75)) * px, (y + .2 + .6 * _cellHash(x, y, k + 79)) * px, r, r * .8, _cellHash(x, y, k) * 3, 0, 2 * Math.PI);
            g.fill(); g.stroke();
        }
    }
    floorPath(); g.strokeStyle = c.shadeSoft; g.lineWidth = px * .6; g.lineJoin = 'round'; g.stroke();
    floorPath(); g.lineWidth = px * .28; g.stroke();
    g.restore();

    d.columns.forEach(([x, y]) => {
        g.beginPath(); g.arc(x * px + px * .08, y * px + px * .08, px / 5, 0, 2 * Math.PI); g.fillStyle = c.shade; g.fill();
        g.beginPath(); g.arc(x * px, y * px, px / 5, 0, 2 * Math.PI); g.fillStyle = c.stone; g.fill();
        g.strokeStyle = c.wall; g.lineWidth = lw(1 / 18); g.stroke();
        g.beginPath(); g.arc(x * px, y * px, px / 9, 0, 2 * Math.PI); g.strokeStyle = c.hatch; g.lineWidth = lw(1 / 40); g.stroke();
    });

    floorPath(); g.strokeStyle = c.wall; g.lineWidth = lw(d.cave ? 1 / 9 : 1 / 8); g.lineJoin = 'round'; g.lineCap = 'square'; g.stroke();

    d.doors.forEach(dd => {
        if (dd.type === 2 || dd.type === 6) return;
        g.save();
        g.translate((dd.x + .5) * px, (dd.y + .5) * px);
        if (!dd.dy) g.rotate(Math.PI / 2);               // drawn for a vertical way through
        g.strokeStyle = c.wall; g.lineWidth = Math.max(1.5, px / 18);
        if (dd.type === 4) {
            g.fillStyle = c.wall;
            for (let i = -2; i <= 2; i++) { g.beginPath(); g.arc(i * px * .18, 0, px / 18, 0, 2 * Math.PI); g.fill(); }
        } else if (dd.type === 3 || dd.type === 8) {
            g.lineWidth = Math.max(1, px / 30);
            for (let i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(-px * .5, i * px * .18); g.lineTo(px * .5, i * px * .18); g.stroke(); }
        } else {
            g.fillStyle = c.door;
            g.fillRect(-px * .42, -px * .13, px * .84, px * .26);
            g.strokeRect(-px * .42, -px * .13, px * .84, px * .26);
            g.strokeStyle = c.ink; g.lineWidth = Math.max(1, px / 40); g.beginPath();
            if (dd.type === 5) { g.moveTo(0, -px * .13); g.lineTo(0, px * .13); }
            else { g.moveTo(-px * .14, -px * .13); g.lineTo(-px * .14, px * .13); g.moveTo(px * .14, -px * .13); g.lineTo(px * .14, px * .13); }
            g.stroke();
        }
        g.restore();
    });
    drawProps(g, d, px, c);
    drawLamps(g, d, px, c);
    _vignette(g, CW, CH, c);
}

// ── In-house generators ──
// Same output as parseWatabou(), so drawDungeon() and dungeonGeometry() serve both. Same
// seed and size = same map: the seed is kept on the map (grid.geo.gen) to redo it.

// mulberry32: a 32-bit seed, uniform in [0, 1).
function mapRng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Cells across × down, margin included.
const MAPGEN_SIZES = {
    donjon: { s: [32, 24], m: [46, 34], l: [62, 46] },
    grotte: { s: [40, 30], m: [60, 44], l: [80, 60] },
};

// Rooms in a binary space partition, joined by a minimum spanning tree of one-cell
// corridors plus a few loops; a door where a corridor meets a room square-on.
function genDungeon(seed, size = 'm') {
    const [W, H] = MAPGEN_SIZES.donjon[size] || MAPGEN_SIZES.donjon.m;
    const rnd = mapRng(seed), ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const MIN = 8, M = 2;
    const leaves = [];
    const split = (x, y, w, h, depth) => {
        const canX = w >= 2 * MIN, canY = h >= 2 * MIN;
        if ((!canX && !canY) || depth > 5 || (depth >= 3 && rnd() < .25)) { leaves.push({ x, y, w, h }); return; }
        const vertical = canX && (!canY || rnd() < (w > h ? .75 : .25));
        if (vertical) { const c = ri(MIN, w - MIN); split(x, y, c, h, depth + 1); split(x + c, y, w - c, h, depth + 1); }
        else          { const c = ri(MIN, h - MIN); split(x, y, w, c, depth + 1); split(x, y + c, w, h - c, depth + 1); }
    };
    split(M, M, W - 2 * M, H - 2 * M, 0);

    const floor = new Uint8Array(W * H), roomAt = new Int16Array(W * H);   // roomAt: room index + 1
    const rooms = leaves.map((l, i) => {
        const w = ri(Math.min(4, l.w - 2), Math.min(12, l.w - 2)), h = ri(Math.min(4, l.h - 2), Math.min(10, l.h - 2));
        const x = ri(l.x + 1, l.x + l.w - 1 - w), y = ri(l.y + 1, l.y + l.h - 1 - h);
        for (let j = y; j < y + h; j++) for (let k = x; k < x + w; k++) { floor[j * W + k] = 1; roomAt[j * W + k] = i + 1; }
        return { x, y, w, h, cx: ri(x, x + w - 1), cy: ri(y, y + h - 1) };
    });

    // Prim over room centres, then about one extra link in six among the short ones.
    const dist = (a, b) => Math.abs(a.cx - b.cx) + Math.abs(a.cy - b.cy);
    const links = [], inTree = [0];
    while (inTree.length < rooms.length) {
        let best = null;
        inTree.forEach(i => rooms.forEach((r, j) => {
            if (inTree.includes(j)) return;
            const d = dist(rooms[i], r);
            if (!best || d < best.d) best = { i, j, d };
        }));
        links.push([best.i, best.j]); inTree.push(best.j);
    }
    const linked = new Set(links.map(([a, b]) => Math.min(a, b) + ',' + Math.max(a, b)));
    rooms.forEach((a, i) => rooms.forEach((b, j) => {
        if (j <= i || linked.has(i + ',' + j) || dist(a, b) > (W + H) / 4 || rnd() > .18) return;
        links.push([i, j]); linked.add(i + ',' + j);
    }));
    // Corridors are cheapest paths (Dijkstra) from centre to centre: through rooms and old
    // corridors cheaply, through rock at a price, and dear right beside a room or a
    // corridor — so they walk into a room square-on instead of hugging its wall.
    const N4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const inside = (x, y) => x >= M && y >= M && x < W - M && y < H - M;
    const beside = (x, y, test) => N4.some(([i, j]) => inside(x + i, y + j) && test((y + j) * W + x + i));
    const cost = k => {
        const x = k % W, y = (k - x) / W;
        if (floor[k]) return 1;
        if (beside(x, y, n => roomAt[n] > 0)) return 8;
        if (beside(x, y, n => floor[n] === 1)) return 5;
        return 2;
    };
    links.forEach(([i, j]) => {
        const a = rooms[i], b = rooms[j], from = a.cy * W + a.cx, to = b.cy * W + b.cx;
        const best = new Float64Array(W * H).fill(Infinity), prev = new Int32Array(W * H).fill(-1);
        const heap = [[0, from]];   // binary min-heap of [cost, cell]
        const push = e => { heap.push(e); let c = heap.length - 1;
            while (c) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; } };
        const pop = () => { const top = heap[0], last = heap.pop();
            if (heap.length) { heap[0] = last; let c = 0;
                for (;;) { const l = 2 * c + 1, r = l + 1; let m = c;
                    if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
                    if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
                    if (m === c) break; [heap[m], heap[c]] = [heap[c], heap[m]]; c = m; } }
            return top; };
        best[from] = 0;
        while (heap.length) {
            const [d, k] = pop();
            if (k === to) break;
            if (d > best[k]) continue;
            const x = k % W, y = (k - x) / W;
            for (const [i, j] of N4) {
                if (!inside(x + i, y + j)) continue;
                const n = (y + j) * W + x + i, nd = d + cost(n);
                if (nd < best[n]) { best[n] = nd; prev[n] = k; push([nd, n]); }
            }
        }
        for (let k = to; k >= 0; k = prev[k]) floor[k] = 1;
    });

    // A corridor cell touching a room, with rock on both of its other sides, is a doorway.
    const isF = (x, y) => x >= 0 && y >= 0 && x < W && y < H && floor[y * W + x] === 1;
    const isRoom = (x, y) => isF(x, y) && roomAt[y * W + x] > 0;
    const doors = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (!isF(x, y) || isRoom(x, y)) continue;
        const horiz = (isRoom(x - 1, y) || isRoom(x + 1, y)) && !isF(x, y - 1) && !isF(x, y + 1);
        const vert  = (isRoom(x, y - 1) || isRoom(x, y + 1)) && !isF(x - 1, y) && !isF(x + 1, y);
        if (horiz === vert || rnd() < .3) continue;
        const r = rnd();
        const type = r < .6 ? 1 : r < .75 ? 2 : r < .86 ? 5 : r < .94 ? 4 : 6;
        doors.push(horiz ? { x, y, dx: 1, dy: 0, type } : { x, y, dx: 0, dy: 1, type });
    }

    const columns = [];
    rooms.forEach(r => {
        if (r.w < 6 || r.h < 6 || rnd() > .35) return;
        columns.push([r.x + 1.5, r.y + 1.5], [r.x + r.w - 1.5, r.y + 1.5], [r.x + 1.5, r.y + r.h - 1.5], [r.x + r.w - 1.5, r.y + r.h - 1.5]);
    });
    // Braziers, from a hash of the room (the seed's layout stays as it was): about half the
    // rooms get one in the middle, a large one two along its length. Off the columns.
    const lights = [];
    rooms.forEach(r => {
        if (_cellHash(r.x, r.y, 31) > .55) return;
        const long = r.w >= r.h, n = r.w * r.h >= 64 ? 2 : 1;
        for (let k = 1; k <= n; k++) {
            const x = long ? r.x + r.w * k / (n + 1) : r.x + r.w / 2, y = long ? r.y + r.h / 2 : r.y + r.h * k / (n + 1);
            const cx = Math.floor(x) + .5, cy = Math.floor(y) + .5;
            if (columns.some(([px, py]) => Math.hypot(px - cx, py - cy) < 1)) continue;
            lights.push({ x: cx, y: cy, r: n > 1 ? 5 : 4, color: '#ffb760', intensity: 1 });
        }
    });
    return { title: '', story: '', w: W, h: H, floor, doors, notes: [], columns, lights };
}

// Chambers and tunnels: irregular round chambers scattered apart, joined by a spanning
// tree (plus a few loops) of winding tunnels — a walk that heads for the next chamber
// three steps in five and wanders otherwise — then one smoothing pass and only the
// largest connected cave kept. A plain cellular automaton gave one big open blob.
// shortcut: walls follow the cells, in steps.
function genCave(seed, size = 'm') {
    const [W, H] = MAPGEN_SIZES.grotte[size] || MAPGEN_SIZES.grotte.m;
    const rnd = mapRng(seed), ri = (a, b) => a + Math.floor(rnd() * (b - a + 1)), M = 3;
    let rock = new Uint8Array(W * H).fill(1);
    const inside = (x, y) => x >= M && y >= M && x < W - M && y < H - M;
    const open = (x, y) => { if (inside(x, y)) rock[y * W + x] = 0; };

    const want = { s: 5, m: 8, l: 13 }[size] || 8, ch = [];
    for (let t = 0; ch.length < want && t < 500; t++) {
        const r = ri(2, 6), x = ri(M + r, W - M - 1 - r), y = ri(M + r, H - M - 1 - r);
        if (!ch.some(c => Math.hypot(c.x - x, c.y - y) < c.r + r + 3)) ch.push({ x, y, r });
    }
    // A chamber: radius drawn at k angles and interpolated between them.
    ch.forEach(c => {
        const k = 6 + ri(0, 4), rad = Array.from({ length: k }, () => c.r * (.7 + rnd() * .6));
        for (let y = c.y - c.r - 2; y <= c.y + c.r + 2; y++) for (let x = c.x - c.r - 2; x <= c.x + c.r + 2; x++) {
            const a = (Math.atan2(y - c.y, x - c.x) + Math.PI) / (2 * Math.PI) * k;
            const i = Math.floor(a) % k, f = a - Math.floor(a);
            if (Math.hypot(x - c.x, (y - c.y) * 1.15) <= rad[i] * (1 - f) + rad[(i + 1) % k] * f) open(x, y);
        }
    });
    const links = [], tree = [0];
    while (tree.length < ch.length) {
        let b = null;
        tree.forEach(i => ch.forEach((c, j) => {
            if (tree.includes(j)) return;
            const d = Math.hypot(ch[i].x - c.x, ch[i].y - c.y);
            if (!b || d < b.d) b = { i, j, d };
        }));
        links.push([b.i, b.j]); tree.push(b.j);
    }
    ch.forEach((a, i) => ch.forEach((b, j) => {
        if (j > i && rnd() < .12 && Math.hypot(a.x - b.x, a.y - b.y) < (W + H) / 4) links.push([i, j]);
    }));
    const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    links.forEach(([i, j]) => {
        let x = ch[i].x, y = ch[i].y;
        const tx = ch[j].x, ty = ch[j].y;
        for (let guard = 0; (x !== tx || y !== ty) && guard < 4000; guard++) {
            if (rnd() < .6) {
                const ax = Math.abs(tx - x), ay = Math.abs(ty - y);
                if (ax > ay || (ax === ay && rnd() < .5)) x += Math.sign(tx - x); else y += Math.sign(ty - y);
            } else {
                const [i2, j2] = STEPS[Math.floor(rnd() * 4)];
                if (inside(x + i2, y + j2)) { x += i2; y += j2; }
            }
            open(x, y); open(x + 1, y); open(x, y + 1);
            if (rnd() < .3) open(x - 1, y);
        }
    });

    // One smoothing pass: lone rock opens, a pocket closed on six sides fills.
    const count = (x, y) => {
        let n = 0;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
            if (!i && !j) continue;
            const X = x + i, Y = y + j;
            n += X < 0 || Y < 0 || X >= W || Y >= H ? 1 : rock[Y * W + X];
        }
        return n;
    };
    const next = rock.slice();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const n = count(x, y), k = y * W + x;
        next[k] = !inside(x, y) || n >= 6 ? 1 : n <= 2 ? 0 : rock[k];
    }
    rock = next;
    // Largest 4-connected open region.
    const region = new Int32Array(W * H).fill(-1);
    let best = -1, bestSize = 0, id = 0;
    for (let s = 0; s < W * H; s++) {
        if (rock[s] || region[s] >= 0) continue;
        let n = 0; const stack = [s]; region[s] = id;
        while (stack.length) {
            const c = stack.pop(), x = c % W, y = (c - x) / W; n++;
            [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([i, j]) => {
                const X = x + i, Y = y + j, k = Y * W + X;
                if (X >= 0 && Y >= 0 && X < W && Y < H && !rock[k] && region[k] < 0) { region[k] = id; stack.push(k); }
            });
        }
        if (n > bestSize) { best = id; bestSize = n; }
        id++;
    }
    const floor = new Uint8Array(W * H);
    for (let k = 0; k < W * H; k++) floor[k] = region[k] === best && best >= 0 ? 1 : 0;
    // A campfire in the two widest chambers still open after the cut (one in a small cave).
    const lights = ch.map((c, i) => ({ c, i })).filter(({ c }) => floor[c.y * W + c.x]).sort((p, q) => q.c.r - p.c.r || p.i - q.i)
        .slice(0, size === 's' ? 1 : 2).filter(({ c }) => c.r >= 3)
        .map(({ c }) => ({ x: c.x + .5, y: c.y + .5, r: 5, color: '#ffb760', intensity: 1 }));
    return { title: '', story: '', w: W, h: H, floor, doors: [], notes: [], columns: [], cave: true, lights };
}

// ── Settlements, street level (tactical boards) ──
// An outdoor board is not a cell dungeon: the ground is walkable everywhere and walls are
// the outlines of buildings, so it has its own shape and its own walls and drawing:
//   { outdoor: true, w, h,
//     label: Int16Array   0 outside, k > 0 room k of a building, -1 solid (town wall)
//     ground: Uint8Array  0 grass, 1 street, 2 paved square, 3 yard, 4 water (Atelier)
//     doors: [{ x, y, side }]   side 'h' = edge above cell (x, y), 'v' = edge left of it
//     trees: [[x, y, r]], wells: [[x, y]], notes: [] }        in cells
// boardGeometry() / drawBoard() take either shape.

const TOWN_SIZES = {
    village: { s: [40, 30], m: [56, 42], l: [72, 54] },
    ville:   { s: [44, 34], m: [60, 46], l: [80, 60] },
};

function _townBoard(w, h) {
    return { outdoor: true, title: '', story: '', w, h, label: new Int16Array(w * h), ground: new Uint8Array(w * h),
             doors: [], trees: [], wells: [], notes: [], floor: null, columns: [] };
}

// The edges of a building's outline (between its rooms and anything else) that open on
// `ok` cells, as door candidates.
function _doorCandidates(b, x, y, w, h, ok) {
    const out = [], L = (X, Y) => b.label[Y * b.w + X];
    for (let i = x; i < x + w; i++) {
        if (y > 0 && ok(i, y - 1)) out.push({ x: i, y, side: 'h', out: [i, y - 1] });
        if (y + h < b.h && ok(i, y + h)) out.push({ x: i, y: y + h, side: 'h', out: [i, y + h] });
    }
    for (let j = y; j < y + h; j++) {
        if (x > 0 && ok(x - 1, j)) out.push({ x, y: j, side: 'v', out: [x - 1, j] });
        if (x + w < b.w && ok(x + w, j)) out.push({ x: x + w, y: j, side: 'v', out: [x + w, j] });
    }
    // Not on a corner cell: a door there would open on the wall's end.
    return out.filter(d => d.side === 'h' ? d.x > x && d.x < x + w - 1 : d.y > y && d.y < y + h - 1)
              .filter(d => L(d.out[0], d.out[1]) === 0);
}

// Put a building on cells x..x+w-1, y..y+h-1: one room, or two split across its long side
// with a door between them. Returns false when no outer door fits.
function _placeBuilding(b, rnd, nextId, x, y, w, h, preferGround) {
    const id = nextId();
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) b.label[j * b.w + i] = id;
    const outside = (X, Y) => b.label[Y * b.w + X] === 0;
    let cands = _doorCandidates(b, x, y, w, h, outside);
    const best = cands.filter(d => preferGround.includes(b.ground[d.out[1] * b.w + d.out[0]]));
    if (best.length) cands = best;
    if (!cands.length) {
        for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) b.label[j * b.w + i] = 0;
        return false;
    }
    const d = cands[Math.floor(rnd() * cands.length)];
    b.doors.push({ x: d.x, y: d.y, side: d.side });
    if ((w >= 7 || h >= 7) && rnd() < .6) {
        const id2 = nextId();
        if (w >= h) {
            const c = x + 3 + Math.floor(rnd() * (w - 5));
            for (let j = y; j < y + h; j++) for (let i = c; i < x + w; i++) b.label[j * b.w + i] = id2;
            b.doors.push({ x: c, y: y + 1 + Math.floor(rnd() * (h - 2)), side: 'v' });
        } else {
            const c = y + 3 + Math.floor(rnd() * (h - 5));
            for (let j = c; j < y + h; j++) for (let i = x; i < x + w; i++) b.label[j * b.w + i] = id2;
            b.doors.push({ x: x + 1 + Math.floor(rnd() * (w - 2)), y: c, side: 'h' });
        }
    }
    return true;
}

// A wandering road `width` cells wide from one edge to the other: across (horizontal) or
// down. Returns the cells of its centre line.
function _townRoad(b, rnd, horizontal, at, width, from = 0, to = null) {
    const len = horizontal ? b.w : b.h, cross = horizontal ? b.h : b.w;
    let c = at, slope = 0;
    const centre = [];
    for (let t = from; t < (to ?? len); t++) {
        if (rnd() < .2) slope = Math.max(-1, Math.min(1, slope + (rnd() < .5 ? -1 : 1)));
        if (t % 3 === 0) c = Math.max(3, Math.min(cross - 4 - width, c + slope));
        for (let k = 0; k < width; k++) {
            const x = horizontal ? t : c + k, y = horizontal ? c + k : t;
            b.ground[y * b.w + x] = 1;
        }
        centre.push(horizontal ? [t, c] : [c, t]);
    }
    return centre;
}

// A hamlet: a main road across, a branch, a small square with a well where they meet,
// houses near the roads facing them, trees on the grass.
function genVillage(seed, size = 'm') {
    const [W, H] = TOWN_SIZES.village[size] || TOWN_SIZES.village.m;
    const rnd = mapRng(seed), ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const b = _townBoard(W, H);
    let id = 0; const nextId = () => ++id;
    const main = _townRoad(b, rnd, true, ri(Math.floor(H * .35), Math.floor(H * .6)), 3);
    const jx = ri(Math.floor(W * .3), Math.floor(W * .7));
    const jy = main[jx][1];
    const down = rnd() < .5;
    _townRoad(b, rnd, false, jx, 2, down ? jy : 0, down ? null : jy + 3);
    // The square: paved, centred on the junction, with a well.
    const sx = Math.max(1, jx - 4), sy = Math.max(1, jy - 3);
    for (let y = sy; y < Math.min(H - 1, sy + 9); y++) for (let x = sx; x < Math.min(W - 1, sx + 10); x++) b.ground[y * W + x] = 2;
    b.wells.push([sx + 5, sy + 4.5]);

    const free = (x, y, w, h, pad) => {
        if (x - pad < 1 || y - pad < 1 || x + w + pad > W - 1 || y + h + pad > H - 1) return false;
        for (let j = y - pad; j < y + h + pad; j++) for (let i = x - pad; i < x + w + pad; i++)
            if (b.label[j * W + i] !== 0 || b.ground[j * W + i] !== 0) return false;
        return true;
    };
    const nearRoad = (x, y, w, h, r) => {
        for (let j = Math.max(0, y - r); j < Math.min(H, y + h + r); j++)
            for (let i = Math.max(0, x - r); i < Math.min(W, x + w + r); i++) if (b.ground[j * W + i] === 1 || b.ground[j * W + i] === 2) return true;
        return false;
    };
    const want = Math.round(W * H / 160);
    for (let t = 0, n = 0; t < 3000 && n < want; t++) {
        const w = ri(5, 9), h = ri(4, 7), x = ri(1, W - w - 1), y = ri(1, H - h - 1);
        if (!free(x, y, w, h, 1) || !nearRoad(x, y, w, h, 3)) continue;
        if (_placeBuilding(b, rnd, nextId, x, y, w, h, [1, 2])) n++;
    }
    _townTrees(b, rnd, .035);
    return b;
}

// Trees on open grass, away from walls and roads; [x, y, r] in cells.
function _townTrees(b, rnd, density) {
    const { w: W, h: H } = b;
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        if (rnd() > density) continue;
        let clear = true;
        for (let j = -1; j <= 1 && clear; j++) for (let i = -1; i <= 1; i++) {
            const k = (y + j) * W + x + i;
            if (b.label[k] !== 0 || b.ground[k] !== 0) { clear = false; break; }
        }
        if (clear && !b.trees.some(([X, Y]) => Math.hypot(X - x, Y - y) < 2.2)) b.trees.push([x + .5, y + .5, .7 + rnd() * .6]);
    }
}

// A walled district: crooked streets on a loose grid, blocks packed with buildings that
// share walls, one block left as a paved square with a fountain, a town wall on one side
// with a gate where a street meets it, yards inside the blocks.
function genCity(seed, size = 'm') {
    const [W, H] = TOWN_SIZES.ville[size] || TOWN_SIZES.ville.m;
    const rnd = mapRng(seed), ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const b = _townBoard(W, H);
    let id = 0; const nextId = () => ++id;
    // The town wall: three cells of stone along one edge.
    const wallSide = ['top', 'left', 'bottom', 'right'][ri(0, 3)];
    const inWall = (x, y) => wallSide === 'top' ? y < 3 : wallSide === 'bottom' ? y >= H - 3 : wallSide === 'left' ? x < 3 : x >= W - 3;
    // Street lines: positions along each axis, 2–3 wide, blocks of 8–14 between.
    const lines = (len) => {
        const out = []; let p = ri(5, 9);
        while (p < len - 6) { const wd = ri(2, 3); out.push([p, wd]); p += wd + ri(8, 14); }
        return out;
    };
    const xs = lines(W), ys = lines(H);
    const street = (x, y) => xs.some(([p, wd]) => x >= p && x < p + wd) || ys.some(([p, wd]) => y >= p && y < p + wd);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const k = y * W + x;
        if (inWall(x, y)) b.label[k] = -1;
        b.ground[k] = street(x, y) ? 1 : 3;
    }
    // A gate: the wall opens where the first street running into it crosses.
    const gate = wallSide === 'top' || wallSide === 'bottom' ? xs[Math.floor(xs.length / 2)] : ys[Math.floor(ys.length / 2)];
    if (gate) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (!inWall(x, y)) continue;
        const along = wallSide === 'top' || wallSide === 'bottom' ? x : y;
        if (along >= gate[0] && along < gate[0] + gate[1]) { b.label[y * W + x] = 0; b.ground[y * W + x] = 1; }
    }
    // Blocks: the rectangles between streets, clipped off the wall.
    const spans = (list, len) => {
        const out = []; let s = 0;
        list.forEach(([p, wd]) => { if (p - s >= 3) out.push([s, p]); s = p + wd; });
        if (len - s >= 3) out.push([s, len]);
        return out;
    };
    const blocks = [];
    spans(xs, W).forEach(([x0, x1]) => spans(ys, H).forEach(([y0, y1]) => {
        while (x0 < x1 && inWall(x0, y0) && inWall(x0, y1 - 1) && (wallSide === 'left')) x0++;
        while (x1 > x0 && inWall(x1 - 1, y0) && (wallSide === 'right')) x1--;
        while (y0 < y1 && inWall(x0, y0) && (wallSide === 'top')) y0++;
        while (y1 > y0 && inWall(x0, y1 - 1) && (wallSide === 'bottom')) y1--;
        if (x1 - x0 >= 3 && y1 - y0 >= 3) blocks.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
    }));
    // The square: the block nearest the middle.
    const mid = blocks.reduce((m, k) => Math.hypot(k.x + k.w / 2 - W / 2, k.y + k.h / 2 - H / 2)
        < Math.hypot(m.x + m.w / 2 - W / 2, m.y + m.h / 2 - H / 2) ? k : m, blocks[0]);
    blocks.forEach(k => {
        if (k === mid) {
            for (let y = k.y; y < k.y + k.h; y++) for (let x = k.x; x < k.x + k.w; x++) b.ground[y * W + x] = 2;
            b.wells.push([k.x + k.w / 2, k.y + k.h / 2]);
            return;
        }
        // Lots by binary split, then buildings, street-facing first so inner lots can
        // still open on a yard.
        const lots = [];
        const cut = (x, y, w, h) => {
            if ((w <= 8 && h <= 8) || (w < 8 && h < 8)) { lots.push({ x, y, w, h }); return; }
            if (w >= h) { const c = ri(4, w - 4); cut(x, y, c, h); cut(x + c, y, w - c, h); }
            else        { const c = ri(4, h - 4); cut(x, y, w, c); cut(x, y + c, w, h - c); }
        };
        cut(k.x, k.y, k.w, k.h);
        const onStreet = l => l.x === k.x || l.y === k.y || l.x + l.w === k.x + k.w || l.y + l.h === k.y + k.h;
        lots.sort((a, c) => onStreet(c) - onStreet(a)).forEach(l => {
            if (l.w < 3 || l.h < 3 || rnd() < .12) return;   // a yard
            _placeBuilding(b, rnd, nextId, l.x, l.y, l.w, l.h, [1, 2]);
        });
    });
    _townTrees(b, rnd, .02);
    return b;
}

// Walls of an outdoor board: every edge between two cells of different labels, minus the
// doors, merged into straight runs; the map's own edge is open. Segments in cells.
function labelWalls(b) {
    const { w: W, h: H } = b, L = (x, y) => b.label[y * W + x];
    const doorAt = new Set(b.doors.map(d => d.side + d.x + ',' + d.y));
    const out = [];
    for (let y = 1; y < H; y++) {
        let start = null;
        for (let x = 0; x <= W; x++) {
            const edge = x < W && L(x, y - 1) !== L(x, y) && !doorAt.has('h' + x + ',' + y);
            if (edge && start === null) start = x;
            if (!edge && start !== null) { out.push([[start, y], [x, y]]); start = null; }
        }
    }
    for (let x = 1; x < W; x++) {
        let start = null;
        for (let y = 0; y <= H; y++) {
            const edge = y < H && L(x - 1, y) !== L(x, y) && !doorAt.has('v' + x + ',' + y);
            if (edge && start === null) start = y;
            if (!edge && start !== null) { out.push([[x, start], [x, y]]); start = null; }
        }
    }
    return out;
}

function townGeometry(b, px) {
    const P = ([x, y]) => [x * px, y * px];
    return {
        size: { w: b.w * px, h: b.h * px }, grid: { cell: px, ox: 0, oy: 0 },
        walls: labelWalls(b).map(s => s.map(P)), seeThrough: [],
        doors: b.doors.map(d => ({ a: P([d.x, d.y]), b: P(d.side === 'h' ? [d.x + 1, d.y] : [d.x, d.y + 1]), closed: true })),
        lights: _boardLights(b, px),
    };
}

// Small deterministic noise for drawing details (tufts, cobbles) without a seed.
function _cellHash(x, y, k = 0) {
    let h = Math.imul(x * 374761393 + y * 668265263 + k * 2147483647, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ── Drawing, « Cartographe » style ──
// Sepia ink on dark wood, as an engraved surveyor's plan. The palette comes from the GM
// page (mapColors), read from the charter's variables:
//   bg paper, speck grain, stain paper blots, clear transparent, shade / shadeSoft shadows,
//   ink main line, inkSoft secondary line, hatch hatching, wall walls, block building
//   fill, plank floor lines, door wood, stone masonry, cobble paving, road a street,
//   yard trodden earth, fire / fireCore / glow a hearth, blanket bedding, rug, water, grid.
// Everything is drawn from hashes of positions: the same board always looks the same.

// The palette of every drawn map (« Cartographe »: sepia ink on dark wood), read from the charter's variables (a canvas cannot use
// var()), on the GM panel and the Atelier. Fallbacks are the same tokens' values in css/aria-tokens.css.
function mapColors() {
    const v = (name, def) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || def;
    // A token's hex at an alpha, for the washes the charter has no variable for.
    const a = (name, def, k) => {
        const h = v(name, def).replace('#', '');
        return /^[0-9a-f]{6}$/i.test(h) ? `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4), 16)},${k})` : def;
    };
    return { bg: v('--wood-0', '#0b0806'), floor: v('--wood-1', '#120a05'), grid: v('--line-1', 'rgba(150,168,200,.10)'),
             wall: v('--warm', '#f3ede1'), hatch: a('--parch-dim', '#8a7a62', .55),
             ink: v('--parch-num', '#bfae8e'), inkSoft: v('--parch-dim', '#8a7a62'), speck: a('--parch-num', '#bfae8e', .1),
             block: v('--wood-1', '#120a05'), plank: a('--parch-dim', '#8a7a62', .28), door: v('--wood-3', '#34200f'),
             stone: v('--wood-2', '#22150c'), fire: v('--ember-mid', '#a8471a'), fireCore: v('--ember2', '#f6c07e'),
             blanket: v('--ember-deep', '#5a1e0c'), road: a('--wood-3', '#34200f', .55), water: a('--dim', '#868f9f', .22),
             stain: a('--parch-num', '#bfae8e', .05), clear: 'rgba(0,0,0,0)',
             shade: a('--ink-0', '#030405', .5), shadeSoft: a('--ink-0', '#030405', .3),
             cobble: v('--wood-3', '#34200f'), yard: a('--wood-2', '#22150c', .5),
             glow: a('--ember', '#eca456', .3), rug: a('--ember-deep', '#5a1e0c', .75) };
}

// Deterministic noise in [-1, 1).
function _jit(i, j, k) { return _cellHash(i, j, k) * 2 - 1; }

function _offscreen(w, h) {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    const o = document.createElement('canvas'); o.width = w; o.height = h; return o;
}

// Paper grain: a few deterministic specks every `step` px.
function _specks(g, w, h, step, c) {
    g.fillStyle = c.speck;
    const s = Math.max(1, step / 16);
    for (let y = 0, j = 0; y < h; y += step, j++) for (let x = 0, i = 0; x < w; x += step, i++) {
        if (_cellHash(i, j, 3) < .45) continue;
        g.fillRect(x + _cellHash(i, j, 4) * step, y + _cellHash(i, j, 5) * step, s, s);
    }
}

// The sheet: dark wood paper, broad faint blots, grain, fibres. `unit` sets the grain.
function _paper(g, w, h, c, unit) {
    g.fillStyle = c.bg; g.fillRect(0, 0, w, h);
    const big = Math.max(w, h);
    for (let k = 0; k < 7; k++) {
        const x = _cellHash(k, 1, 41) * w, y = _cellHash(k, 2, 41) * h, r = (.08 + _cellHash(k, 3, 41) * .2) * big;
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, c.stain); gr.addColorStop(1, c.clear);
        g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    _specks(g, w, h, unit, c);
    g.strokeStyle = c.speck; g.lineWidth = Math.max(1, unit / 14); g.beginPath();
    for (let k = 0, n = Math.min(12000, Math.round(w * h / (unit * unit * 7))); k < n; k++) {
        const x = _cellHash(k, 5, 43) * w, y = _cellHash(k, 6, 43) * h, a = _cellHash(k, 7, 43) * Math.PI;
        const l = unit * (.5 + _cellHash(k, 8, 43)), bend = _jit(k, 9, 43) * unit * .2;
        g.moveTo(x, y);
        g.quadraticCurveTo(x + Math.cos(a) * l / 2 - Math.sin(a) * bend, y + Math.sin(a) * l / 2 + Math.cos(a) * bend, x + Math.cos(a) * l, y + Math.sin(a) * l);
    }
    g.stroke();
}

// Darkened edges, as an old sheet under a lamp.
function _vignette(g, w, h, c) {
    const r = Math.hypot(w, h) / 2, gr = g.createRadialGradient(w / 2, h / 2, r * .6, w / 2, h / 2, r);
    gr.addColorStop(0, c.clear); gr.addColorStop(1, c.shade);
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
}

// Where two segments cross, or null.
function _segHit([ax, ay], [bx, by], [cx, cy], [dx, dy]) {
    const rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy, den = rx * sy - ry * sx;
    if (!den) return null;
    const t = ((cx - ax) * sy - (cy - ay) * sx) / den, u = ((cx - ax) * ry - (cy - ay) * rx) / den;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [ax + t * rx, ay + t * ry] : null;
}

// A tree crown in ink: scalloped outline, a shadow cast to the south-east, hatching on
// its shaded half, a light ring on the other.
function _crown(g, x, y, r, c, unit, seed) {
    const lw = Math.max(1, unit);
    const outline = () => {
        g.beginPath();
        const n = 7 + Math.floor(_cellHash(seed, 1, 51) * 3);
        for (let k = 0; k < n; k++) {
            const a = (k + .5) / n * 2 * Math.PI + _cellHash(seed, 2, 51);
            const rr = r * (.74 + .1 * _cellHash(seed, k, 52));
            g.arc(x + Math.cos(a) * rr, y + Math.sin(a) * rr, r * .36, a - 1.45, a + 1.45);
        }
        g.closePath();
    };
    g.beginPath(); g.arc(x + r * .38, y + r * .38, r * 1.02, 0, 2 * Math.PI); g.fillStyle = c.shadeSoft; g.fill();
    outline(); g.fillStyle = c.block; g.fill();
    g.save(); outline(); g.clip();
    g.strokeStyle = c.hatch; g.lineWidth = lw; g.beginPath();
    for (let s = r * .1; s < 2.2 * r; s += Math.max(2.5, r / 6)) { g.moveTo(x + s + r * 1.2, y - r * 1.2); g.lineTo(x + s - r * 1.2, y + r * 1.2); }
    g.stroke(); g.restore();
    outline(); g.strokeStyle = c.inkSoft; g.lineWidth = lw * 1.4; g.stroke();
    g.beginPath(); g.arc(x - r * .22, y - r * .22, r * .42, Math.PI * .9, Math.PI * 1.9);
    g.strokeStyle = c.ink; g.lineWidth = lw; g.stroke();
}

// A piece of furniture against a wall: the canvas is turned so that local y runs from
// the wall (y = 0) into the room, x along the wall, one cell = 1.
function _againstWall(g, px, x, y, dx, dy, draw) {
    g.save();
    g.translate((x + .5 + dx * .5) * px, (y + .5 + dy * .5) * px);
    g.rotate(Math.atan2(-dy, -dx) - Math.PI / 2);
    g.scale(px, px);
    draw();
    g.restore();
}

// Furniture of every room, chosen from the room's size and a hash of its id: a hall
// (hearth on an outer wall, a rug, a table with stools and a candle), a bedroom (beds, a
// chest) or a store (shelves, barrels, crates). The cells by a door stay clear. Then a few
// things outside against the houses: barrels, crates, woodpiles. Pure: the same board
// gives the same plan, so the drawing and the lights (_furnishLights) agree.
//   { halls: [{ t: [x, y] | null, wide, hearth: { x, y, dx, dy } | null }],
//     pieces: [{ k, x, y, dx, dy }],   k a _furniturePen shape, against the wall at dx, dy
//     lamps: [{ x, y, dx, dy }] }      street lamps: a lantern on the wall at dx, dy, or a post (0, 0)
function _furnishPlan(b) {
    const { w: W, h: H } = b;
    const L = (x, y) => x < 0 || y < 0 || x >= W || y >= H ? 0 : b.label[y * W + x];
    const clear = new Set();
    b.doors.forEach(d => (d.side === 'h' ? [[d.x, d.y - 1], [d.x, d.y]] : [[d.x - 1, d.y], [d.x, d.y]]).forEach(([x, y]) =>
        [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([i, j]) => clear.add((x + i) + ',' + (y + j)))));
    const rooms = new Map();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const l = L(x, y);
        if (l > 0) { if (!rooms.has(l)) rooms.set(l, []); rooms.get(l).push([x, y]); }
    }
    const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    const halls = [], pieces = [];

    rooms.forEach((cells, id) => {
        const used = new Set(), key = (x, y) => x + ',' + y;
        const free = (x, y) => L(x, y) === id && !clear.has(key(x, y)) && !used.has(key(x, y));
        const slots = () => cells.flatMap(([x, y]) => DIRS.filter(([dx, dy]) => L(x + dx, y + dy) !== id && free(x, y))
            .map(([dx, dy]) => ({ x, y, dx, dy, out: L(x + dx, y + dy) })));
        let salt = 0;
        const pick = list => list.length ? list[Math.floor(_cellHash(id, ++salt, 9) * list.length)] : null;
        const put = (k, s) => { used.add(key(s.x, s.y)); pieces.push({ k, x: s.x, y: s.y, dx: s.dx, dy: s.dy }); };
        const n = cells.length;
        const role = n < 10 ? 'store' : _cellHash(id, 1, 2) < .5 ? 'hall' : 'bed';
        const xs = cells.map(([x]) => x), ys = cells.map(([, y]) => y);

        if (role === 'hall') {
            const wide = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys);
            const mx = xs.reduce((s, v) => s + v, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
            const t = cells.filter(([x, y]) => free(x, y) && DIRS.every(([dx, dy]) => L(x + dx, y + dy) === id))
                .sort((p, q) => Math.hypot(p[0] - mx, p[1] - my) - Math.hypot(q[0] - mx, q[1] - my))[0] || null;
            const h = pick(slots().filter(s => s.out === 0));
            if (h) used.add(key(h.x, h.y));
            if (t) used.add(key(t[0], t[1]));
            halls.push({ cells, t, wide, hearth: h ? { x: h.x, y: h.y, dx: h.dx, dy: h.dy } : null });
            const s = pick(slots());
            if (s) put('barrel', s);
        } else if (role === 'bed') {
            for (let k = 0; k < 2; k++) {
                const s = pick(slots().filter(s => free(s.x - s.dx, s.y - s.dy)));
                if (!s) break;
                used.add(key(s.x - s.dx, s.y - s.dy));
                put('bed', s);
            }
            const s = pick(slots());
            if (s) put('chest', s);
        } else {
            const s0 = pick(slots());
            if (s0) put('shelf', s0);
            for (let k = 0, m = 1 + Math.floor(_cellHash(id, 3, 2) * 3); k < m; k++) {
                const s = pick(slots());
                if (!s) break;
                put(k % 2 ? 'crate' : 'barrel', s);
            }
        }
    });

    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (L(x, y) !== 0 || b.ground[y * W + x] === 2 || b.ground[y * W + x] === 4 || clear.has(x + ',' + y) || _cellHash(x, y, 21) > .07) continue;
        const d = DIRS.find(([dx, dy]) => L(x + dx, y + dy) > 0);
        const r = _cellHash(x, y, 22);
        if (d) pieces.push({ k: r < .45 ? 'barrel' : r < .75 ? 'crate' : 'woodpile', x, y, dx: d[0], dy: d[1] });
    }
    // Street lamps: lanterns on brackets against the house walls along the streets and the
    // square, else posts at the road's edge, taken in a hashed order (lanterns first) and kept
    // at least LAMP_GAP cells apart.
    const taken = new Set(pieces.map(p => p.x + ',' + p.y));
    (b.trees || []).concat(b.wells || []).forEach(([x, y]) => taken.add(Math.floor(x) + ',' + Math.floor(y)));
    const spots = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const gr = b.ground[y * W + x];
        if (L(x, y) !== 0 || (gr !== 1 && gr !== 2) || clear.has(x + ',' + y) || taken.has(x + ',' + y)) continue;
        const d = DIRS.find(([dx, dy]) => L(x + dx, y + dy) > 0);
        if (d) { spots.push({ x, y, dx: d[0], dy: d[1], o: _cellHash(x, y, 41) }); continue; }
        // No house on the street (a village): a post at the road's edge, after every lantern.
        const edge = DIRS.some(([dx, dy]) => {
            const X = x + dx, Y = y + dy, g2 = X < 0 || Y < 0 || X >= W || Y >= H ? 1 : b.ground[Y * W + X];
            return L(X, Y) === 0 && g2 !== 1 && g2 !== 2 && g2 !== 4;
        });
        if (edge) spots.push({ x, y, dx: 0, dy: 0, o: 1 + _cellHash(x, y, 41) });
    }
    const lamps = [], gap = W * H > 3000 ? LAMP_GAP + 2 : LAMP_GAP;
    spots.sort((p, q) => p.o - q.o).forEach(s => {
        if (lamps.length >= LAMP_MAX || lamps.some(l => Math.hypot(l.x - s.x, l.y - s.y) < gap)) return;
        lamps.push({ x: s.x, y: s.y, dx: s.dx, dy: s.dy });
        if (s.dx || s.dy) pieces.push({ k: 'lantern', x: s.x, y: s.y, dx: s.dx, dy: s.dy });
    });
    return { halls, pieces, lamps };
}

// The lights of a furnished town: its street lamps, each hall's hearth and the candle on its table. In
// cells, like a board's own lights.
const HEARTH_LIGHT = { r: 5, color: '#ffb760', intensity: 1 }, CANDLE_LIGHT = { r: 2, color: '#ffd9a0', intensity: .7 };
const LAMP_LIGHT = { r: 4, color: '#ffd9a0', intensity: .9 }, LAMP_GAP = 7, LAMP_MAX = 28;
function _furnishLights(b) {
    if (!b.outdoor || b.auto === false) return [];
    const plan = _furnishPlan(b);
    // The table lights 64 at most (LIGHT_MAX_LAMPS in aria-supabase.js): the street lamps
    // (LAMP_MAX at most), then the hearths, then the candles. A lantern hangs .32 of a cell out from its wall.
    // shortcut: in a large city some halls stay dark (no light for their hearth or candle).
    const lamps = plan.lamps.map(l => ({ x: l.x + .5 + l.dx * .18, y: l.y + .5 + l.dy * .18, ...LAMP_LIGHT }));
    const hearths = plan.halls.flatMap(h => h.hearth ? [{ x: h.hearth.x + .5 - h.hearth.dx * .2, y: h.hearth.y + .5 - h.hearth.dy * .2, ...HEARTH_LIGHT }] : []);
    const candles = plan.halls.flatMap(h => h.t ? [{ x: h.t[0] + .5, y: h.t[1] + .5, ...CANDLE_LIGHT }] : []);
    return lamps.concat(hearths, candles).slice(0, 64);
}

function _furnish(g, b, px, c) {
    const P = _furniturePen(g, c), { glow } = P, plan = _furnishPlan(b);
    plan.halls.forEach(({ cells, t, wide, hearth: h }) => {
        g.save(); g.beginPath(); cells.forEach(([x, y]) => g.rect(x * px, y * px, px, px)); g.clip();
        if (t) {   // the rug, under everything
            g.save();
            g.translate((t[0] + .5) * px, (t[1] + .5) * px);
            if (!wide) g.rotate(Math.PI / 2);
            g.scale(px, px);
            P.rug();
            g.restore();
        }
        if (h) {
            glow((h.x + .5 - h.dx * .2) * px, (h.y + .5 - h.dy * .2) * px, px * 2.6);
            _againstWall(g, px, h.x, h.y, h.dx, h.dy, P.hearth);
        }
        g.restore();
        if (t) {
            g.save();
            g.translate((t[0] + .5) * px, (t[1] + .5) * px);
            if (!wide) g.rotate(Math.PI / 2);
            g.scale(px, px);
            P.table();
            g.restore();
            glow((t[0] + .5) * px, (t[1] + .5) * px, px * .9);
            g.save(); g.translate((t[0] + .5) * px, (t[1] + .5) * px); g.scale(px, px);
            P.candle(.22, 0);
            g.restore();
        }
    });
    plan.lamps.forEach(l => glow((l.x + .5 + l.dx * .18) * px, (l.y + .5 + l.dy * .18) * px, px * 1.4));
    plan.pieces.forEach(p => _againstWall(g, px, p.x, p.y, p.dx, p.dy, P[p.k]));
    plan.lamps.forEach(l => {
        if (l.dx || l.dy) return;
        g.save(); g.translate((l.x + .5) * px, (l.y + .5) * px); g.scale(px, px); P.lamppost(); g.restore();
    });
}

// The furniture pen: shapes in cell units (the caller has scaled the canvas so a cell is 1),
// shared by the furnished houses and the pieces placed in the Atelier. A wall piece has its
// back on y = 0 and reaches into the room (+y), centred on x = 0; a free piece (table, rug,
// statue) is centred on 0, 0. glow() alone takes pixels, on an unscaled canvas.
function _furniturePen(g, c) {
    const thin = 1 / 26;
    const ink = (fill, stroke = c.ink) => { g.fillStyle = fill; g.fill(); g.strokeStyle = stroke; g.lineWidth = thin; g.stroke(); };
    const box = (x, y, w, h, fill) => { g.beginPath(); g.rect(x, y, w, h); ink(fill); };
    const disc = (x, y, r, fill) => { g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI); ink(fill); };
    const strokes = (fn, color = c.hatch) => { g.beginPath(); fn(); g.strokeStyle = color; g.lineWidth = thin; g.stroke(); };
    return {
        ink, box, disc, strokes,
        glow: (x, y, r) => {
            const gr = g.createRadialGradient(x, y, 0, x, y, r);
            gr.addColorStop(0, c.glow); gr.addColorStop(1, c.clear);
            g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r);
        },
        barrel: () => {
            disc(0, .42, .3, c.door);
            strokes(() => { g.arc(0, .42, .2, 0, 2 * Math.PI); g.moveTo(.1, .42); g.arc(0, .42, .1, 0, 2 * Math.PI); });
        },
        crate: () => {
            box(-.3, .1, .6, .6, c.door);
            strokes(() => { g.rect(-.24, .16, .48, .48); g.moveTo(-.24, .16); g.lineTo(.24, .64); });
        },
        woodpile: () => {
            box(-.45, .05, .9, .42, c.stone);
            for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) disc(-.33 + i * .22, .16 + j * .2, .09, c.door);
        },
        shelf: () => {
            box(-.47, .04, .94, .28, c.door);
            for (let i = 0; i < 4; i++) disc(-.33 + i * .22, .18, .06, i % 2 ? c.stone : c.cobble);
        },
        hearth: () => {
            box(-.5, 0, 1, .48, c.stone);
            strokes(() => { for (let k = -.5; k < .5; k += .25) { g.moveTo(k, 0); g.lineTo(k, .1); } g.moveTo(-.5, .1); g.lineTo(.5, .1); });
            box(-.3, .1, .6, .28, c.fire);
            g.beginPath(); g.ellipse(0, .22, .16, .08, 0, 0, 2 * Math.PI); g.fillStyle = c.fireCore; g.fill();
            strokes(() => { g.moveTo(-.18, .3); g.lineTo(.14, .16); g.moveTo(-.12, .16); g.lineTo(.18, .3); }, c.ink);
        },
        bed: () => {   // two cells deep
            box(-.4, .04, .8, 1.84, c.door);
            box(-.35, .52, .7, 1.3, c.blanket);
            strokes(() => { for (let q = .7; q < 1.8; q += .16) { g.moveTo(-.35, q); g.lineTo(.35, q - .1); } }, c.shadeSoft);
            box(-.35, .52, .7, .16, c.ink);
            g.beginPath(); g.roundRect(-.28, .1, .56, .3, .08); ink(c.ink, c.door);
        },
        chest: () => {
            box(-.36, .06, .72, .42, c.door);
            strokes(() => { g.moveTo(-.36, .27); g.lineTo(.36, .27); g.moveTo(-.2, .06); g.lineTo(-.2, .48); g.moveTo(.2, .06); g.lineTo(.2, .48); }, c.ink);
            disc(0, .27, .04, c.fireCore);
        },
        table: () => {   // two cells long, its stools around
            [[-.45, -.62], [.45, -.62], [-.45, .62], [.45, .62], [-1.02, 0], [1.02, 0]].forEach(([x, y]) => disc(x, y, .15, c.door));
            box(-.8, -.38, 1.6, .76, c.door);
            strokes(() => { g.moveTo(-.8, -.13); g.lineTo(.8, -.13); g.moveTo(-.8, .13); g.lineTo(.8, .13); });
        },
        candle: (x, y) => { disc(x, y, .07, c.ink); disc(x, y, .03, c.fireCore); },
        rug: () => {
            box(-1.25, -.85, 2.5, 1.7, c.rug);
            strokes(() => { g.rect(-1.1, -.7, 2.2, 1.4); g.rect(-.95, -.55, 1.9, 1.1); }, c.ink);
            strokes(() => { for (let k = -.8; k <= .8; k += .16) { g.moveTo(-1.25, k); g.lineTo(-1.38, k); g.moveTo(1.25, k); g.lineTo(1.38, k); } }, c.ink);
        },
        statue: () => {
            box(-.38, -.38, .76, .76, c.stone);
            strokes(() => { g.rect(-.3, -.3, .6, .6); });
            disc(0, -.04, .2, c.stone);
            disc(0, -.04, .09, c.wall);
        },
        lantern: () => {   // a street lamp: an iron bracket out of the wall, the lantern at its end
            strokes(() => { g.moveTo(0, 0); g.lineTo(0, .22); g.moveTo(-.08, 0); g.lineTo(0, .1); }, c.ink);
            disc(0, .32, .1, c.stone);
            disc(0, .32, .05, c.fireCore);
        },
        lamppost: () => {   // a street lamp on its own post, seen from above
            disc(0, 0, .17, c.stone);
            strokes(() => { g.moveTo(-.12, 0); g.lineTo(.12, 0); g.moveTo(0, -.12); g.lineTo(0, .12); }, c.ink);
            disc(0, 0, .06, c.fireCore);
        },
        brazier: () => {   // a lamp or a brazier, free standing
            disc(0, 0, .24, c.stone);
            disc(0, 0, .15, c.fire);
            disc(0, 0, .07, c.fireCore);
        },
    };
}

// ── Atelier additions, read by drawBoard() and boardGeometry() on either kind of board ──
//   props:  [{ k, x, y, r }]   a piece of furniture on cell (x, y), r quarter turns (0 = its
//                               back against the wall above), k one of BOARD_PROPS
//   lights: [{ x, y, r, color, intensity, k?, d? }]   in cells (r too), color '#rrggbb'; k / d: drawLamps
//   water:  Uint8Array          cells of water in a dungeon's floor (a town has ground 4)
const BOARD_PROPS = {
    table: 'Table', lit: 'Lit', coffre: 'Coffre', tonneau: 'Tonneau', caisse: 'Caisse',
    etagere: 'Étagère', foyer: 'Foyer', tapis: 'Tapis', statue: 'Statue', bois: 'Bois',
};
const BOARD_MAX = 200, BOARD_MAX_PROPS = 2000, BOARD_MAX_LIGHTS = 64;
const BOARD_DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];   // a piece turned r quarter turns has its wall at BOARD_DIRS[r]

function drawProps(g, b, px, c) {
    const P = _furniturePen(g, c);
    const shape = { lit: P.bed, coffre: P.chest, tonneau: P.barrel, caisse: P.crate, etagere: P.shelf, foyer: P.hearth,
                    bois: P.woodpile, table: P.table, tapis: P.rug, statue: P.statue };
    const wallPiece = new Set(['lit', 'coffre', 'tonneau', 'caisse', 'etagere', 'foyer', 'bois']);
    // Rugs first, under everything; a hearth's glow under its stones.
    const list = (b.props || []).slice().sort((p, q) => (q.k === 'tapis') - (p.k === 'tapis'));
    list.forEach(p => {
        if (!shape[p.k]) return;
        if (p.k === 'foyer') {
            const [dx, dy] = [[0, -1], [1, 0], [0, 1], [-1, 0]][p.r & 3];
            P.glow((p.x + .5 - dx * .2) * px, (p.y + .5 - dy * .2) * px, px * 2.6);   // the wall is at DIRS[r]
        }
        g.save();
        g.translate((p.x + .5) * px, (p.y + .5) * px);
        g.rotate((p.r & 3) * Math.PI / 2);
        g.scale(px, px);
        if (wallPiece.has(p.k)) g.translate(0, -.5);
        shape[p.k]();
        g.restore();
    });
}

// Each light as the thing that gives it: a soft glow, and a lamp at its centre.
// A light's `k` says what gives it: 'brasero' (the default), 'reverbere' a lamp post, or
// 'lanterne' a lantern on a bracket out of the wall at BOARD_DIRS[d], hanging .32 of a cell out.
function drawLamps(g, b, px, c) {
    const P = _furniturePen(g, c);
    (b.lights || []).forEach(l => {
        P.glow(l.x * px, l.y * px, px * Math.min(2.5, Math.max(.8, l.r * .5)));
        g.save();
        if (l.k === 'lanterne') {
            const [dx, dy] = BOARD_DIRS[l.d & 3];
            // From the lantern back to the wall, then turned the way _againstWall turns a piece.
            g.translate((l.x + dx * .32) * px, (l.y + dy * .32) * px);
            g.rotate(Math.atan2(-dy, -dx) - Math.PI / 2);
            g.scale(px, px);
            P.lantern();
        } else {
            g.translate(l.x * px, l.y * px); g.scale(px, px);
            (l.k === 'reverbere' ? P.lamppost : P.brazier)();
        }
        g.restore();
    });
}

// Ripples over water cells, drawn on a canvas already holding their wash.
function _ripples(g, isWater, W, H, px, c) {
    g.strokeStyle = c.hatch; g.lineWidth = Math.max(1, px / 40); g.beginPath();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (!isWater(x, y)) continue;
        for (let k = 0; k < 2; k++) {
            if (_cellHash(x, y, k + 80) > .55) continue;
            const sx = (x + .15 + .5 * _cellHash(x, y, k + 82)) * px, sy = (y + .25 + .5 * _cellHash(x, y, k + 84)) * px, l = px * .35;
            g.moveTo(sx, sy); g.quadraticCurveTo(sx + l / 4, sy - px * .07, sx + l / 2, sy); g.quadraticCurveTo(sx + l * .75, sy + px * .07, sx + l, sy);
        }
    }
    g.stroke();
}

// The edge between water and dry ground (`dry` = walkable cells), inked.
function _bank(g, isWater, dry, W, H, px, c) {
    g.strokeStyle = c.ink; g.lineWidth = Math.max(1, px / 30); g.beginPath();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (!isWater(x, y)) continue;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([i, j]) => {
            if (isWater(x + i, y + j) || !dry(x + i, y + j)) return;
            const ax = (x + (i > 0 ? 1 : 0)) * px, ay = (y + (j > 0 ? 1 : 0)) * px;
            g.moveTo(ax, ay); g.lineTo(ax + (j ? px : 0), ay + (i ? px : 0));
        });
    }
    g.stroke();
}

function _boardLights(b, px) {
    return [...(b.lights || []), ..._furnishLights(b)].map(l => ({ x: l.x * px, y: l.y * px, r: l.r * px, color: l.color, intensity: l.intensity }));
}

// ── A board as a file (the Atelier's source, kept beside the geometry) ──
// Cell arrays are run-length encoded: [value, count, value, count, …].
function _rle(a) {
    const out = [];
    for (let i = 0; i < a.length;) {
        let j = i + 1;
        while (j < a.length && a[j] === a[i]) j++;
        out.push(a[i], j - i);
        i = j;
    }
    return out;
}
function _unrle(r, n, Type, ok) {
    const a = new Type(n);
    if (!Array.isArray(r)) return a;
    let at = 0;
    for (let i = 0; i + 1 < r.length && at < n; i += 2) {
        const v = Math.trunc(+r[i]), c = Math.trunc(+r[i + 1]);
        if (!(c > 0)) continue;
        a.fill(ok(v) ? v : 0, at, Math.min(n, at + c));
        at += c;
    }
    return a;
}

function boardToJSON(b) {
    const o = { v: 1, kind: b.outdoor ? 'exterieur' : 'interieur', w: b.w, h: b.h, title: b.title || '',
                doors: b.doors, notes: b.notes || [], props: b.props || [], lights: b.lights || [] };
    if (b.outdoor) Object.assign(o, { label: _rle(b.label), ground: _rle(b.ground), trees: b.trees, wells: b.wells, auto: b.auto !== false });
    else Object.assign(o, { floor: _rle(b.floor), water: _rle(b.water || new Uint8Array(b.w * b.h)),
                            columns: b.columns || [], cave: !!b.cave });
    return o;
}

// A board file read back, every field checked and bounded (it comes off storage). Throws a
// French message on what is not a board.
function boardFromJSON(o) {
    if (!o || typeof o !== 'object' || (o.kind !== 'interieur' && o.kind !== 'exterieur')) throw new Error('pas un plan de l’Atelier');
    const w = Math.trunc(+o.w), h = Math.trunc(+o.h);
    if (!(w >= 4 && h >= 4 && w <= BOARD_MAX && h <= BOARD_MAX)) throw new Error('taille de plan invalide');
    const n = w * h, num = v => Number.isFinite(+v) ? +v : null;
    const inside = (x, y) => x !== null && y !== null && x >= 0 && y >= 0 && x <= w && y <= h;
    const list = (a, max) => (Array.isArray(a) ? a : []).slice(0, max);
    const props = list(o.props, BOARD_MAX_PROPS).flatMap(p => {
        const x = num(p?.x), y = num(p?.y);
        return BOARD_PROPS[p?.k] && inside(x, y) ? [{ k: p.k, x: Math.trunc(x), y: Math.trunc(y), r: Math.trunc(+p.r) & 3 }] : [];
    });
    const lights = list(o.lights, BOARD_MAX_LIGHTS).flatMap(l => {
        const x = num(l?.x), y = num(l?.y), r = num(l?.r);
        return inside(x, y) && r > 0 ? [{ x, y, r: Math.min(r, 40),
            color: /^#[0-9a-f]{6}$/i.test(l.color) ? l.color.toLowerCase() : '#ffd9a0',
            intensity: Math.min(1, Math.max(.1, num(l.intensity) ?? 1)),
            ...(l.k === 'reverbere' ? { k: 'reverbere' } : l.k === 'lanterne' ? { k: 'lanterne', d: Math.trunc(+l.d) & 3 } : {}) }] : [];
    });
    const notes = list(o.notes, 200).flatMap(t => {
        const x = num(t?.x), y = num(t?.y), text = String(t?.text ?? '').slice(0, 2000);
        return inside(x, y) && text ? [{ x, y, ref: String(t.ref ?? '').slice(0, 8), text }] : [];
    });
    const base = { title: String(o.title ?? '').slice(0, 120), story: '', w, h, notes, props, lights };
    if (o.kind === 'exterieur') {
        return { ...base, outdoor: true, floor: null, columns: [], auto: o.auto !== false,
            label: _unrle(o.label, n, Int16Array, v => v >= -1 && v <= 30000),
            ground: _unrle(o.ground, n, Uint8Array, v => v >= 0 && v <= 4),
            doors: list(o.doors, 4000).flatMap(d => {
                const x = num(d?.x), y = num(d?.y);
                return (d?.side === 'h' || d?.side === 'v') && inside(x, y) ? [{ x: Math.trunc(x), y: Math.trunc(y), side: d.side }] : [];
            }),
            trees: list(o.trees, 4000).flatMap(t => Array.isArray(t) && inside(num(t[0]), num(t[1])) && num(t[2]) > 0
                ? [[+t[0], +t[1], Math.min(3, +t[2])]] : []),
            wells: list(o.wells, 200).flatMap(t => Array.isArray(t) && inside(num(t[0]), num(t[1])) ? [[+t[0], +t[1]]] : []) };
    }
    return { ...base, cave: !!o.cave,
        floor: _unrle(o.floor, n, Uint8Array, v => v === 0 || v === 1),
        water: _unrle(o.water, n, Uint8Array, v => v === 0 || v === 1),
        doors: list(o.doors, 4000).flatMap(d => {
            const x = num(d?.x), y = num(d?.y), type = Math.trunc(+d?.type);
            return inside(x, y) && type >= 1 && type <= 8
                ? [{ x: Math.trunc(x), y: Math.trunc(y), dx: d.dx ? 1 : 0, dy: d.dx ? 0 : 1, type }] : [];
        }),
        columns: list(o.columns, 4000).flatMap(p => Array.isArray(p) && inside(num(p[0]), num(p[1])) ? [[+p[0], +p[1]]] : []) };
}

// An empty board for the Atelier: a dungeon of rock, or open grass.
function blankBoard(kind, w, h) {
    w = Math.max(4, Math.min(BOARD_MAX, Math.trunc(w) || 30));
    h = Math.max(4, Math.min(BOARD_MAX, Math.trunc(h) || 22));
    if (kind === 'exterieur') return { ..._townBoard(w, h), props: [], lights: [], auto: false };
    return { title: '', story: '', w, h, floor: new Uint8Array(w * h), water: new Uint8Array(w * h),
             doors: [], notes: [], columns: [], props: [], lights: [], cave: false };
}

// Draw an outdoor board, « Cartographe » style.
function drawTown(canvas, b, px, c) {
    const { w: W, h: H } = b, CW = W * px, CH = H * px;
    canvas.width = CW; canvas.height = CH;
    const g = canvas.getContext('2d');
    const G = (x, y) => b.ground[y * W + x], L = (x, y) => b.label[y * W + x];
    const lw = k => Math.max(1, px * k);
    const cells = test => { g.beginPath(); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (test(x, y)) g.rect(x * px, y * px, px, px); };
    // A ground drawn off-screen, then laid down blurred: soft, worn edges instead of steps.
    const soft = (test, fill, blur) => {
        const o = _offscreen(CW, CH), og = o.getContext('2d');
        og.fillStyle = fill;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (test(x, y)) og.fillRect(x * px, y * px, px, px);
        g.save(); g.filter = `blur(${blur}px)`; g.drawImage(o, 0, 0); g.restore();
    };
    const open = (x, y) => L(x, y) === 0;
    _paper(g, CW, CH, c, px / 3);

    soft((x, y) => open(x, y) && G(x, y) === 3, c.yard, px * .25);
    // Streets as round-capped strokes from cell to cell, diagonals included: a track that
    // bends instead of a staircase, kept off the houses' cells.
    const street = (x, y) => x >= 0 && y >= 0 && x < W && y < H && open(x, y) && G(x, y) === 1;
    const track = (fill, blur, k) => {
        const o = _offscreen(CW, CH), og = o.getContext('2d');
        og.strokeStyle = fill; og.lineWidth = px * k; og.lineCap = 'round'; og.beginPath();
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            if (!street(x, y)) continue;
            const X = (x + .5) * px, Y = (y + .5) * px;
            og.moveTo(X, Y); og.lineTo(X + .01, Y);
            [[1, 0], [0, 1], [1, 1], [-1, 1]].forEach(([i, j]) => {
                if (!street(x + i, y + j)) return;
                if (i && j && (street(x + i, y) || street(x, y + j))) return;   // the square path covers it
                og.moveTo(X, Y); og.lineTo(X + i * px, Y + j * px);
            });
        }
        og.stroke();
        // An open cell with street on two sides is an inner step: half of it, cut on the
        // diagonal, joins the street, so a staircase reads as a slope.
        og.fillStyle = fill; og.beginPath();
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            if (!open(x, y) || street(x, y)) continue;
            [[1, 1], [1, -1], [-1, 1], [-1, -1]].forEach(([i, j]) => {
                if (!street(x + i, y) || !street(x, y + j)) return;
                const cx = (x + (i > 0 ? 1 : 0)) * px, cy = (y + (j > 0 ? 1 : 0)) * px;
                og.moveTo(cx, cy); og.lineTo(cx - i * px, cy); og.lineTo(cx, cy - j * px); og.closePath();
            });
        }
        og.fill();
        g.save(); g.filter = `blur(${blur}px)`; g.drawImage(o, 0, 0); g.restore();
    };
    track(c.road, px * .3, 1.15);
    track(c.road, px * .06, .85);

    // Grass: tufts, a few stones, flower specks. Streets and yards: pebbles, ruts.
    g.lineWidth = lw(1 / 45); g.strokeStyle = c.hatch; g.beginPath();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (!open(x, y)) continue;
        const gr = G(x, y), X = x * px, Y = y * px;
        if (gr === 0) for (let k = 0; k < 3; k++) {
            if (_cellHash(x, y, k) > .45) continue;
            const tx = X + (.12 + .76 * _cellHash(x, y, k + 7)) * px, ty = Y + (.2 + .7 * _cellHash(x, y, k + 13)) * px;
            g.moveTo(tx - px * .1, ty); g.quadraticCurveTo(tx - px * .07, ty - px * .06, tx - px * .04, ty - px * .13);
            g.moveTo(tx, ty); g.lineTo(tx + px * .01, ty - px * .17);
            g.moveTo(tx + px * .1, ty); g.quadraticCurveTo(tx + px * .07, ty - px * .06, tx + px * .04, ty - px * .13);
        } else if (gr === 1 || gr === 3) for (let k = 0; k < 2; k++) {
            if (_cellHash(x, y, k + 30) > .3) continue;
            const tx = X + (.15 + .7 * _cellHash(x, y, k + 8)) * px, ty = Y + (.15 + .7 * _cellHash(x, y, k + 9)) * px, r = px * (.03 + .04 * _cellHash(x, y, k + 10));
            g.moveTo(tx + r, ty); g.ellipse(tx, ty, r, r * .75, _cellHash(x, y, 11) * 3, 0, 2 * Math.PI);
        }
    }
    g.stroke();
    g.fillStyle = c.ink;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (!open(x, y) || G(x, y) !== 0 || _cellHash(x, y, 60) > .025) continue;
        for (let k = 0; k < 5; k++) g.fillRect((x + .3 + .4 * _cellHash(x, y, 61 + k)) * px, (y + .3 + .4 * _cellHash(x, y, 71 + k)) * px, lw(1 / 28), lw(1 / 28));
    }
    // Wheel ruts along the streets: two faint dashed lines in each street cell's run.
    g.strokeStyle = c.shadeSoft; g.lineWidth = lw(1 / 20); g.setLineDash([px * .3, px * .2]); g.beginPath();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (!open(x, y) || G(x, y) !== 1) continue;
        const across = x + 1 < W && G(x + 1, y) === 1 && open(x + 1, y), down = y + 1 < H && G(x, y + 1) === 1 && open(x, y + 1);
        if (across && !(y > 0 && G(x, y - 1) === 1) !== !(y + 1 < H && G(x, y + 1) === 1)) {
            const o = y > 0 && G(x, y - 1) === 1 ? .3 : .7;
            g.moveTo(x * px, (y + o) * px); g.lineTo((x + 1) * px, (y + o) * px);
        }
        if (down && !(x > 0 && G(x - 1, y) === 1) !== !(x + 1 < W && G(x + 1, y) === 1)) {
            const o = x > 0 && G(x - 1, y) === 1 ? .3 : .7;
            g.moveTo((x + o) * px, y * px); g.lineTo((x + o) * px, (y + 1) * px);
        }
    }
    g.stroke(); g.setLineDash([]);

    // Squares: cobbles of varied size in staggered rows, an inked kerb.
    cells((x, y) => open(x, y) && G(x, y) === 2);
    g.save(); g.clip();
    g.fillStyle = c.cobble; g.fill();
    g.strokeStyle = c.hatch; g.lineWidth = lw(1 / 40);
    const cob = px / 3;
    for (let j = 0, y = 0; y < CH; y += cob, j++) {
        let x = -(j % 2) * cob / 2;
        for (let i = 0; x < CW; i++) {
            const w = cob * (.75 + .5 * _cellHash(i, j, 31));
            g.beginPath(); g.roundRect(x + cob * .08, y + cob * .1, w - cob * .16, cob * .8, cob * .28);
            g.fillStyle = _cellHash(i, j, 32) < .5 ? c.stone : c.cobble; g.fill(); g.stroke();
            x += w;
        }
    }
    g.restore();
    g.strokeStyle = c.ink; g.lineWidth = lw(1 / 22); g.beginPath();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (!open(x, y)) continue;
        const p = G(x, y) === 2;
        if (x + 1 < W && open(x + 1, y) && p !== (G(x + 1, y) === 2)) { g.moveTo((x + 1) * px, y * px); g.lineTo((x + 1) * px, (y + 1) * px); }
        if (y + 1 < H && open(x, y + 1) && p !== (G(x, y + 1) === 2)) { g.moveTo(x * px, (y + 1) * px); g.lineTo((x + 1) * px, (y + 1) * px); }
    }
    g.stroke();

    // Water: a soft wash twice, ripples, an inked bank.
    const wet = (x, y) => x >= 0 && y >= 0 && x < W && y < H && open(x, y) && G(x, y) === 4;
    soft(wet, c.water, px * .15); soft(wet, c.water, px * .08);
    _ripples(g, wet, W, H, px, c);
    _bank(g, wet, (x, y) => x >= 0 && y >= 0 && x < W && y < H && open(x, y), W, H, px, c);

    // Buildings cast a shadow to the south-east, then their floors.
    g.fillStyle = c.shade;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (L(x, y) !== 0) g.fillRect((x + .22) * px, (y + .22) * px, px, px);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const l = L(x, y), X = x * px, Y = y * px;
        if (l > 0) {
            g.fillStyle = c.block; g.fillRect(X, Y, px + .5, px + .5);
            g.strokeStyle = c.plank; g.lineWidth = lw(1 / 50); g.beginPath();
            const across = l % 2;
            for (let k = 1; k < 4; k++) {
                if (across) { g.moveTo(X, Y + k * px / 4); g.lineTo(X + px, Y + k * px / 4); }
                else { g.moveTo(X + k * px / 4, Y); g.lineTo(X + k * px / 4, Y + px); }
            }
            for (let k = 0; k < 4; k++) {
                const s = (_cellHash(x, y, 17 + k) * px);
                if (across) { g.moveTo(X + s, Y + k * px / 4); g.lineTo(X + s, Y + (k + 1) * px / 4); }
                else { g.moveTo(X + k * px / 4, Y + s); g.lineTo(X + (k + 1) * px / 4, Y + s); }
            }
            g.stroke();
            if (_cellHash(x, y, 26) < .2) {   // a knot in the wood
                g.beginPath(); g.ellipse(X + _cellHash(x, y, 27) * px, Y + _cellHash(x, y, 28) * px, px * .05, px * .025, across ? 0 : Math.PI / 2, 0, 2 * Math.PI);
                g.stroke();
            }
        } else if (l === -1) {
            g.fillStyle = c.stone; g.fillRect(X, Y, px + .5, px + .5);
            g.strokeStyle = c.hatch; g.lineWidth = lw(1 / 40); g.beginPath();
            for (let r = 0; r < 3; r++) {
                g.moveTo(X, Y + r * px / 3); g.lineTo(X + px, Y + r * px / 3);
                const o = ((x * 3 + r + y * 3) % 2) * px / 4;
                for (let q = o; q < px; q += px / 2) { g.moveTo(X + q, Y + r * px / 3); g.lineTo(X + q, Y + (r + 1) * px / 3); }
            }
            g.stroke();
        }
    }
    g.strokeStyle = c.grid; g.lineWidth = 1; g.beginPath();
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++)
        if (L(x, y) > 0 || G(x, y) === 2) g.rect(x * px + .5, y * px + .5, px - 1, px - 1);
    g.stroke();

    // Inside, a shadow along the walls; then the furniture.
    const walls = labelWalls(b);
    const wallPath = () => { g.beginPath(); walls.forEach(([[ax, ay], [bx, by]]) => { g.moveTo(ax * px, ay * px); g.lineTo(bx * px, by * px); }); };
    g.save(); cells((x, y) => L(x, y) > 0); g.clip();
    wallPath(); g.strokeStyle = c.shadeSoft; g.lineWidth = px * .55; g.lineCap = 'square'; g.stroke();
    wallPath(); g.strokeStyle = c.shadeSoft; g.lineWidth = px * .25; g.stroke();
    g.restore();
    if (b.auto !== false) _furnish(g, b, px, c);   // the generators' furniture; an Atelier board places its own

    // Walls: a drafted double line (light edges, dark core); then the doors.
    g.lineCap = 'square';
    wallPath(); g.strokeStyle = c.wall; g.lineWidth = lw(1 / 5); g.stroke();
    wallPath(); g.strokeStyle = c.stone; g.lineWidth = lw(1 / 13); g.stroke();
    g.lineCap = 'butt';
    b.doors.forEach(d => {
        g.save();
        g.translate((d.side === 'h' ? d.x + .5 : d.x) * px, (d.side === 'h' ? d.y : d.y + .5) * px);
        if (d.side === 'v') g.rotate(Math.PI / 2);
        g.fillStyle = c.block; g.fillRect(-px * .5, -px * .12, px, px * .24);   // the opening
        g.fillStyle = c.wall; g.fillRect(-px * .56, -px * .12, px * .1, px * .24); g.fillRect(px * .46, -px * .12, px * .1, px * .24);
        g.fillStyle = c.door; g.strokeStyle = c.ink; g.lineWidth = lw(1 / 30);
        g.fillRect(-px * .44, -px * .07, px * .88, px * .14);
        g.strokeRect(-px * .44, -px * .07, px * .88, px * .14);
        g.beginPath(); g.moveTo(-px * .15, -px * .07); g.lineTo(-px * .15, px * .07); g.moveTo(px * .15, -px * .07); g.lineTo(px * .15, px * .07); g.stroke();
        g.strokeStyle = c.hatch; g.setLineDash([px * .05, px * .06]);
        g.beginPath(); g.arc(-px * .44, 0, px * .88, 0, Math.PI / 2); g.stroke();
        g.setLineDash([]);
        g.restore();
    });

    b.wells.forEach(([x, y]) => {
        const X = x * px, Y = y * px;
        g.beginPath(); g.arc(X + px * .2, Y + px * .2, px * .82, 0, 2 * Math.PI); g.fillStyle = c.shade; g.fill();
        g.beginPath(); g.arc(X, Y, px * .8, 0, 2 * Math.PI);
        g.fillStyle = c.stone; g.fill(); g.strokeStyle = c.ink; g.lineWidth = lw(1 / 20); g.stroke();
        g.lineWidth = lw(1 / 40); g.beginPath();
        for (let k = 0; k < 14; k++) { const a = k / 14 * 2 * Math.PI; g.moveTo(X + Math.cos(a) * px * .5, Y + Math.sin(a) * px * .5); g.lineTo(X + Math.cos(a) * px * .8, Y + Math.sin(a) * px * .8); }
        g.stroke();
        g.beginPath(); g.arc(X, Y, px * .5, 0, 2 * Math.PI);
        g.fillStyle = c.water; g.fill(); g.lineWidth = lw(1 / 26); g.stroke();
        g.strokeStyle = c.hatch; g.beginPath(); g.arc(X, Y, px * .32, .4, 2.4); g.moveTo(X + px * .16, Y); g.arc(X, Y, px * .16, 0, 2); g.stroke();
        g.fillStyle = c.door; g.strokeStyle = c.ink; g.lineWidth = lw(1 / 30);
        g.fillRect(X - px, Y - px * .07, px * 2, px * .14); g.strokeRect(X - px, Y - px * .07, px * 2, px * .14);
        g.fillRect(X - px * 1.08, Y - px * .16, px * .14, px * .32); g.strokeRect(X - px * 1.08, Y - px * .16, px * .14, px * .32);
        g.fillRect(X + px * .94, Y - px * .16, px * .14, px * .32); g.strokeRect(X + px * .94, Y - px * .16, px * .14, px * .32);
    });
    drawProps(g, b, px, c);
    drawLamps(g, b, px, c);
    b.trees.forEach(([x, y, r], i) => _crown(g, x * px, y * px, r * px, c, px / 40, i * 7 + 1));
    _vignette(g, CW, CH, c);
}

// Either kind of board.
function boardGeometry(b, px) { return b.outdoor ? townGeometry(b, px) : dungeonGeometry(b, px); }
function drawBoard(canvas, b, px, colors) { return b.outdoor ? drawTown(canvas, b, px, colors) : drawDungeon(canvas, b, px, colors); }

// ── Settlements, whole town (world map) ──
// A plan of the whole place for a « Monde » map: roads, buildings, a wall with gates for
// a town, fields around a village, a river sometimes; the notable places come back as
// points in percent, to become places of the map. Plan in pixels, PLAN_W × PLAN_H.

const PLAN_W = 2400, PLAN_H = 1800;

function _segDist(px, py, [ax, ay], [bx, by]) {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
function _lineDist(x, y, line) {
    let d = Infinity;
    for (let i = 1; i < line.length; i++) d = Math.min(d, _segDist(x, y, line[i - 1], line[i]));
    return d;
}
function _ptInPoly(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i], [xj, yj] = poly[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}
// A line from a to b, bent by midpoint displacement.
function _wobble(rnd, a, b, rough, depth = 4) {
    if (depth === 0) return [a, b];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const m = [(a[0] + b[0]) / 2 + (rnd() - .5) * len * rough, (a[1] + b[1]) / 2 + (rnd() - .5) * len * rough];
    return [..._wobble(rnd, a, m, rough, depth - 1).slice(0, -1), ..._wobble(rnd, m, b, rough, depth - 1)];
}

// type 'village' | 'ville'. Returns { w, h, type, roads: [{ line, width }], river, wall,
// gates, plaza, buildings: [[pts]], fields: [{ pts, angle }], trees, pois: [{ name, note, x, y }] }
// with pois in percent.
function genTownPlan(seed, type = 'ville', size = 'm') {
    const rnd = mapRng(seed), W = PLAN_W, H = PLAN_H;
    const city = type === 'ville';
    const R = Math.min(W, H) * ({ s: .24, m: .32, l: .4 }[size] || .32);
    const C = [W / 2 + (rnd() - .5) * W * .08, H / 2 + (rnd() - .5) * H * .08];
    const plan = { w: W, h: H, type, roads: [], river: null, wall: null, gates: [], plaza: null,
                   buildings: [], fields: [], trees: [], pois: [] };

    // River: across the map, passing near the centre, half the time.
    if (rnd() < .5) {
        const vertical = rnd() < .5, off = (rnd() - .5) * R * .9;
        const a = vertical ? [C[0] + off + (rnd() - .5) * 300, -40] : [-40, C[1] + off + (rnd() - .5) * 300];
        const b = vertical ? [C[0] + off + (rnd() - .5) * 300, H + 40] : [W + 40, C[1] + off + (rnd() - .5) * 300];
        plan.river = _wobble(rnd, a, b, .25, 5);
    }
    // Wall and gates (town), with a road leaving by each gate.
    const nGates = city ? 3 + Math.floor(rnd() * 2) : 3;
    const a0 = rnd() * Math.PI * 2;
    const exits = Array.from({ length: nGates }, (_, i) => a0 + i * 2 * Math.PI / nGates + (rnd() - .5) * .5);
    if (city) {
        const n = 12 + Math.floor(rnd() * 4);
        plan.wall = Array.from({ length: n }, (_, i) => {
            const a = i / n * 2 * Math.PI, r = R * (.92 + rnd() * .16);
            return [C[0] + Math.cos(a) * r, C[1] + Math.sin(a) * r * .9];
        });
    }
    const edgePoint = a => {
        const dx = Math.cos(a), dy = Math.sin(a);
        const t = Math.min(dx ? ((dx > 0 ? W + 40 : -40) - C[0]) / dx : Infinity, dy ? ((dy > 0 ? H + 40 : -40) - C[1]) / dy : Infinity);
        return [C[0] + dx * t, C[1] + dy * t];
    };
    exits.forEach(a => {
        const line = _wobble(rnd, C, edgePoint(a), .18, 5);
        plan.roads.push({ line, width: city ? 34 : 26 });
        if (city) {   // the gate: exactly where the road crosses the wall
            const ring = [...plan.wall, plan.wall[0]];
            for (let i = 1, done = false; i < line.length && !done; i++) {
                const [px, py] = line[i - 1], [qx, qy] = line[i];
                for (let j = 1; j < ring.length && !done; j++) {
                    const [ax, ay] = ring[j - 1], [bx, by] = ring[j];
                    const den = (qx - px) * (by - ay) - (qy - py) * (bx - ax);
                    if (!den) continue;
                    const t = ((ax - px) * (by - ay) - (ay - py) * (bx - ax)) / den;
                    const u = ((ax - px) * (qy - py) - (ay - py) * (qx - px)) / den;
                    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) { plan.gates.push([px + t * (qx - px), py + t * (qy - py)]); done = true; }
                }
            }
        }
    });
    // Ring street and alleys (town); a lane or two (village).
    if (city) {
        const n = 10;
        const ring = Array.from({ length: n + 1 }, (_, i) => {
            const a = i / n * 2 * Math.PI, r = R * (.5 + rnd() * .1);
            return [C[0] + Math.cos(a) * r, C[1] + Math.sin(a) * r * .9];
        });
        ring[n] = ring[0];
        plan.roads.push({ line: ring, width: 24 });
        for (let k = 0; k < 22 + Math.floor(rnd() * 10); k++) {
            const road = plan.roads[Math.floor(rnd() * plan.roads.length)].line;
            const p = road[Math.floor(rnd() * road.length)];
            if (!_ptInPoly(p[0], p[1], plan.wall)) continue;
            const a = rnd() * Math.PI * 2, len = R * (.15 + rnd() * .25);
            const q = [p[0] + Math.cos(a) * len, p[1] + Math.sin(a) * len];
            if (_ptInPoly(q[0], q[1], plan.wall)) plan.roads.push({ line: _wobble(rnd, p, q, .15, 3), width: 16 });
        }
    } else {
        for (let k = 0; k < 4; k++) {
            const p = plan.roads[k % plan.roads.length].line[4 + Math.floor(rnd() * 8)] || C;
            const a = rnd() * Math.PI * 2, len = R * (.4 + rnd() * .4);
            plan.roads.push({ line: _wobble(rnd, p, [p[0] + Math.cos(a) * len, p[1] + Math.sin(a) * len], .2, 4), width: 16 });
        }
    }
    // The square.
    const pr = city ? R * .12 : R * .09;
    plan.plaza = Array.from({ length: 8 }, (_, i) => {
        const a = i / 8 * 2 * Math.PI + .2, r = pr * (.8 + rnd() * .4);
        return [C[0] + Math.cos(a) * r, C[1] + Math.sin(a) * r];
    });

    // Buildings: rectangles along every road, both sides, set back from it, kept off the
    // square, the river, other roads and each other (a coarse spatial hash).
    const hash = new Map(), HC = 40;
    const key = (x, y) => Math.floor(x / HC) + ',' + Math.floor(y / HC);
    const clashes = (x, y, r) => {
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
            const list = hash.get((Math.floor(x / HC) + i) + ',' + (Math.floor(y / HC) + j));
            if (list && list.some(([X, Y, rr]) => Math.hypot(X - x, Y - y) < r + rr)) return true;
        }
        return false;
    };
    const limit = city ? R * 1.25 : R;
    const roadClear = (x, y, r) => plan.roads.every(rd => _lineDist(x, y, rd.line) > rd.width / 2 + r * .8)
        && (!plan.river || _lineDist(x, y, plan.river) > 34 + r)
        && (!plan.wall || Math.abs(_lineDist(x, y, [...plan.wall, plan.wall[0]])) > 12 + r)
        && !_ptInPoly(x, y, plan.plaza) && Math.hypot(x - C[0], y - C[1]) > pr + r;
    plan.roads.forEach(rd => {
        const L = rd.line;
        for (let i = 1; i < L.length; i++) {
            const [ax, ay] = L[i - 1], [bx, by] = L[i], len = Math.hypot(bx - ax, by - ay);
            if (!len) continue;
            const ux = (bx - ax) / len, uy = (by - ay) / len;
            for (let t = 0; t < len; t += city ? 26 : 34) {
                for (const side of [-1, 1]) {
                    const inTown = plan.wall ? _ptInPoly(ax + ux * t, ay + uy * t, plan.wall) : true;
                    const d = Math.hypot(ax + ux * t - C[0], ay + uy * t - C[1]);
                    const p = city ? (inTown ? .92 : d < limit ? .35 : 0) : (d < limit ? .8 * (1 - d / limit) + .25 : 0);
                    if (rnd() > p) continue;
                    const along = (city ? 22 : 26) + rnd() * 16, depth = (city ? 26 : 24) + rnd() * 22;
                    const off = rd.width / 2 + 4 + depth / 2;
                    const cx = ax + ux * t - uy * off * side, cy = ay + uy * t + ux * off * side;
                    const r = Math.max(along, depth) / 2;
                    if (cx < 10 || cy < 10 || cx > W - 10 || cy > H - 10 || clashes(cx, cy, r * .85) || !roadClear(cx, cy, r)) continue;
                    const hx = ux * along / 2, hy = uy * along / 2, vx = -uy * depth / 2, vy = ux * depth / 2;
                    plan.buildings.push([[cx - hx - vx, cy - hy - vy], [cx + hx - vx, cy + hy - vy], [cx + hx + vx, cy + hy + vy], [cx - hx + vx, cy - hy + vy]]);
                    const k = key(cx, cy);
                    if (!hash.has(k)) hash.set(k, []);
                    hash.get(k).push([cx, cy, r * .85]);
                }
            }
        }
    });

    // A town is dense: fill what is left inside the wall, each house turned like the
    // nearest street, a little apart from the others (yards and lanes between).
    if (city) {
        const nearestDir = (x, y) => {
            let best = Infinity, u = [1, 0];
            plan.roads.forEach(rd => { for (let i = 1; i < rd.line.length; i++) {
                const d = _segDist(x, y, rd.line[i - 1], rd.line[i]);
                if (d < best) { best = d; const [ax, ay] = rd.line[i - 1], [bx, by] = rd.line[i], l = Math.hypot(bx - ax, by - ay) || 1; u = [(bx - ax) / l, (by - ay) / l]; }
            } });
            return u;
        };
        for (let t = 0; t < 2500; t++) {
            const a = rnd() * 2 * Math.PI, d = Math.sqrt(rnd()) * R;
            const cx = C[0] + Math.cos(a) * d, cy = C[1] + Math.sin(a) * d;
            const along = 22 + rnd() * 16, depth = 22 + rnd() * 18, r = Math.max(along, depth) / 2;
            if (!_ptInPoly(cx, cy, plan.wall) || clashes(cx, cy, r * 1.05) || !roadClear(cx, cy, r)) continue;
            const [ux, uy] = nearestDir(cx, cy);
            const hx = ux * along / 2, hy = uy * along / 2, vx = -uy * depth / 2, vy = ux * depth / 2;
            plan.buildings.push([[cx - hx - vx, cy - hy - vy], [cx + hx - vx, cy + hy - vy], [cx + hx + vx, cy + hy + vy], [cx - hx + vx, cy - hy + vy]]);
            const k = key(cx, cy);
            if (!hash.has(k)) hash.set(k, []);
            hash.get(k).push([cx, cy, r * .85]);
        }
    }

    // Fields around a village, a few outside a town: quadrilaterals along the roads, out
    // past the houses.
    const nFields = city ? 8 : 22, fieldAt = [];
    for (let t = 0; t < 400 && plan.fields.length < nFields; t++) {
        const a = rnd() * Math.PI * 2, d = limit * (1.1 + rnd() * .7);
        const cx = C[0] + Math.cos(a) * d, cy = C[1] + Math.sin(a) * d * .9;
        const fw = 120 + rnd() * 160, fh = 80 + rnd() * 120, ang = rnd() * Math.PI;
        const r = Math.max(fw, fh) / 2;
        if (cx < r * .5 || cy < r * .5 || cx > W - r * .5 || cy > H - r * .5 || clashes(cx, cy, r * .7) || !roadClear(cx, cy, r * .6)
            || fieldAt.some(([x, y, q]) => Math.hypot(x - cx, y - cy) < (q + r) * .85)) continue;
        fieldAt.push([cx, cy, r]);
        const ux = Math.cos(ang), uy = Math.sin(ang);
        plan.fields.push({ angle: ang, pts: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) =>
            [cx + ux * fw / 2 * i - uy * fh / 2 * j + (rnd() - .5) * 20, cy + uy * fw / 2 * i + ux * fh / 2 * j + (rnd() - .5) * 20]) });
        const k = key(cx, cy);
        if (!hash.has(k)) hash.set(k, []);
        hash.get(k).push([cx, cy, r * .7]);
    }
    for (let t = 0; t < (city ? 160 : 260); t++) {
        const x = rnd() * W, y = rnd() * H, r = 10 + rnd() * 12;
        if (Math.hypot(x - C[0], y - C[1]) < limit * .9 || clashes(x, y, r) || !roadClear(x, y, r)
            || plan.fields.some(f => _ptInPoly(x, y, f.pts))) continue;
        plan.trees.push([x, y, r]);
    }

    // Notable places: the square, then buildings picked by where they stand.
    const centre = p => [(p[0][0] + p[2][0]) / 2, (p[0][1] + p[2][1]) / 2];
    const taken = new Set();
    const pick = (score) => {
        let best = -1, bs = -Infinity;
        plan.buildings.forEach((bd, i) => { if (!taken.has(i)) { const s = score(centre(bd)); if (s > bs) { bs = s; best = i; } } });
        if (best < 0) return null;
        taken.add(best);
        return centre(plan.buildings[best]);
    };
    const pct = ([x, y]) => ({ x: Math.max(0, Math.min(100, x / W * 100)), y: Math.max(0, Math.min(100, y / H * 100)) });
    const poi = (name, note, p) => { if (p) plan.pois.push({ name, note, ...pct(p) }); };
    const dC = ([x, y]) => Math.hypot(x - C[0], y - C[1]);
    poi(city ? 'Place du marché' : 'Place du puits', city ? 'Le cœur de la ville, jours de marché.' : 'Le puits, où l’on se croise.', C);
    poi(city ? 'Temple' : 'Chapelle', 'Lieu de culte.', pick(p => -Math.abs(dC(p) - pr * 1.6)));
    poi('Auberge', 'On y mange, on y dort, on y parle.', pick(p => -Math.abs(dC(p) - (city ? R * .7 : pr * 2.5)) + rnd() * 30));
    poi('Forge', 'Le forgeron et son enclume.', pick(p => -Math.abs(dC(p) - (city ? R * .8 : R * .5)) + rnd() * 60));
    if (city) {
        poi('Garnison', 'La garde de la ville.', plan.gates[0] && pick(p => -Math.hypot(p[0] - plan.gates[0][0], p[1] - plan.gates[0][1])));
        poi('Maison du bourgmestre', 'Le pouvoir local.', pick(p => -Math.abs(dC(p) - pr * 2)));
        const dirName = ([x, y]) => {
            const a = Math.atan2(y - C[1], x - C[0]) * 180 / Math.PI;
            return a > -135 && a <= -45 ? 'nord' : a > -45 && a <= 45 ? 'est' : a > 45 && a <= 135 ? 'sud' : 'ouest';
        };
        const named = new Set();
        plan.gates.forEach(g => { const n = dirName(g); if (!named.has(n)) { named.add(n); poi('Porte ' + n, 'Une porte de la ville.', g); } });
    }
    if (plan.river) {
        const nearRiver = pick(p => -_lineDist(p[0], p[1], plan.river) - (dC(p) > limit ? 1e4 : 0));
        poi('Moulin', 'Le moulin sur la rivière.', nearRiver);
    }
    const nm = townName(seed, type, !!plan.river);
    plan.name = nm.name; plan.riverName = nm.river;
    return plan;
}

// A settlement's name and its river's, from the seed alone (its own generator, so the
// plan does not change with it).
const TOWN_NAME_A = ['Aub', 'Bel', 'Cor', 'Fon', 'Gra', 'Lan', 'Mar', 'Mor', 'Ros', 'Ver', 'Bru', 'Char', 'Hau', 'Sau', 'Vil', 'Pré'];
const TOWN_NAME_B = ['reuil', 'mont', 'court', 'val', 'bois', 'lieu', 'mard', 'enne', 'ac', 'ières', 'oux', 'ency', 'igny', 'ard'];
const TOWN_RIVERS = ['Lys', 'Aune', 'Sèvre', 'Brenne', 'Orme', 'Vire', 'Aisne', 'Loue'];
function townName(seed, type, hasRiver) {
    const r = mapRng((seed ^ 0x5bd1e995) >>> 0), pick = l => l[Math.floor(r() * l.length)];
    const base = pick(TOWN_NAME_A) + pick(TOWN_NAME_B), river = hasRiver ? pick(TOWN_RIVERS) : null, k = r();
    const name = river && k < .45 ? `${base}-sur-${river}` : k < .6 ? `Saint-${base}`
        : type === 'ville' && k < .75 ? `${base}-le-Haut` : base;
    return { name, river };
}

// Draw a town plan, « Cartographe » style: colors as drawTown(). Landmarks get a symbol
// (cross, mill wheel), never a name: the names are the map's places, shown once found.
// shortcut: the scale bar assumes half a metre a pixel, the generator's rough intent.
function drawTownPlan(canvas, plan, c) {
    const W = plan.w, H = plan.h;
    canvas.width = W; canvas.height = H;
    const g = canvas.getContext('2d');
    const path = (pts, close) => { g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); if (close) g.closePath(); };
    const serif = (size, italic = true, weight = 600) => `${italic ? 'italic ' : ''}${weight} ${size}px "Cormorant Garamond", Georgia, serif`;
    const area = p => p.reduce((s, [x, y], i) => { const [X, Y] = p[(i + 1) % p.length]; return s + x * Y - X * y; }, 0) / 2;
    const centre = p => [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];
    g.lineJoin = 'round'; g.lineCap = 'round';
    _paper(g, W, H, c, 22);

    // Fields: furrows, cross-ploughing or meadow, behind a hedge of little bushes.
    plan.fields.forEach((f, fi) => {
        const kind = _cellHash(fi, 1, 81);
        path(f.pts, true); g.save(); g.clip();
        g.fillStyle = c.yard; g.fill();
        g.strokeStyle = c.hatch; g.lineWidth = 1.8; g.beginPath();
        const [cx, cy] = f.pts[0];
        const furrows = (a, gap) => {
            const ux = Math.cos(a), uy = Math.sin(a);
            for (let k = -45; k < 45; k++) {
                const ox = cx - uy * k * gap, oy = cy + ux * k * gap;
                g.moveTo(ox - ux * 700, oy - uy * 700); g.lineTo(ox + ux * 700, oy + uy * 700);
            }
        };
        if (kind < .55) furrows(f.angle, 12);
        else if (kind < .8) { furrows(f.angle, 18); furrows(f.angle + Math.PI / 2, 18); }
        else {
            for (let k = 0; k < 160; k++) {
                const x = cx + _jit(fi, k, 82) * 320, y = cy + _jit(fi, k, 83) * 320;
                g.moveTo(x - 4, y); g.lineTo(x - 1, y - 6); g.moveTo(x + 4, y); g.lineTo(x + 1, y - 6);
            }
        }
        g.stroke(); g.restore();
        g.strokeStyle = c.inkSoft; g.lineWidth = 2;
        const P = [...f.pts, f.pts[0]];
        for (let i = 1; i < P.length; i++) {
            const [ax, ay] = P[i - 1], [bx, by] = P[i], n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 13));
            for (let k = 0; k < n; k++) {
                const t = k / n, r = 4.5 + 2 * _cellHash(fi * 50 + i, k, 84);
                g.beginPath(); g.arc(ax + (bx - ax) * t, ay + (by - ay) * t, r, 0, 2 * Math.PI);
                g.fillStyle = c.block; g.fill(); g.stroke();
            }
        }
    });

    // River: water-lining (rings along the banks, fading outwards), then the water.
    if (plan.river) {
        const rv = plan.river;
        for (let k = 5; k >= 1; k--) {
            path(rv); g.strokeStyle = c.inkSoft; g.globalAlpha = .55 / k; g.lineWidth = 70 + k * 20; g.stroke();
            g.globalAlpha = 1;
            path(rv); g.strokeStyle = c.bg; g.lineWidth = 70 + k * 20 - 3; g.stroke();
        }
        path(rv); g.strokeStyle = c.ink; g.lineWidth = 72; g.stroke();
        path(rv); g.strokeStyle = c.block; g.lineWidth = 67; g.stroke();
        path(rv); g.strokeStyle = c.water; g.lineWidth = 67; g.stroke();
        const a = rv[0], z = rv[rv.length - 1];
        const len = Math.hypot(z[0] - a[0], z[1] - a[1]) || 1, nx = -(z[1] - a[1]) / len, ny = (z[0] - a[0]) / len;
        g.strokeStyle = c.hatch; g.lineWidth = 1.8;
        [[-20, [30, 46], 0], [-7, [52, 30], 20], [7, [24, 52], 40], [20, [40, 36], 10]].forEach(([o, dash, off]) => {
            g.save(); g.translate(nx * o, ny * o); g.setLineDash(dash); g.lineDashOffset = off; path(rv); g.stroke(); g.restore();
        });
        g.setLineDash([]);
        if (plan.riverName) {
            const i = Math.max(1, Math.floor(rv.length * .16)), [px, py] = rv[i - 1], [qx, qy] = rv[i];
            let ang = Math.atan2(qy - py, qx - px);
            if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI;
            g.save(); g.translate(px, py); g.rotate(ang);
            g.font = serif(42); g.textAlign = 'center'; g.letterSpacing = '14px';
            g.lineWidth = 8; g.strokeStyle = c.bg; g.strokeText(plan.riverName, 0, 92);
            g.fillStyle = c.inkSoft; g.fillText(plan.riverName, 0, 92);
            g.restore(); g.letterSpacing = '0px';
        }
    }

    // Roads: inked edges, worn earth between them, then bridges where they cross the river.
    plan.roads.forEach(r => { path(r.line); g.strokeStyle = c.inkSoft; g.lineWidth = r.width + 8; g.stroke(); });
    plan.roads.forEach(r => { path(r.line); g.strokeStyle = c.bg; g.lineWidth = r.width; g.stroke(); });
    plan.roads.forEach(r => { path(r.line); g.strokeStyle = c.road; g.lineWidth = r.width; g.stroke(); });
    plan.roads.forEach((r, ri) => {
        if (r.width < 20) return;
        path(r.line); g.strokeStyle = c.shadeSoft; g.lineWidth = 1.6; g.setLineDash([22, 30]); g.lineDashOffset = ri * 13; g.stroke(); g.setLineDash([]);
    });
    if (plan.river) plan.roads.forEach(r => {
        for (let i = 1; i < r.line.length; i++) for (let j = 1; j < plan.river.length; j++) {
            const hit = _segHit(r.line[i - 1], r.line[i], plan.river[j - 1], plan.river[j]);
            if (!hit) continue;
            const [ax, ay] = r.line[i - 1], [bx, by] = r.line[i], half = r.width / 2 + 9;
            g.save(); g.translate(hit[0], hit[1]); g.rotate(Math.atan2(by - ay, bx - ax));
            g.fillStyle = c.shade; g.fillRect(-50, -half + 8, 108, half * 2);
            g.fillStyle = c.stone; g.fillRect(-56, -half, 112, half * 2);
            g.strokeStyle = c.hatch; g.lineWidth = 1.4; g.beginPath();
            for (let k = -48; k < 56; k += 14) { g.moveTo(k, -half + 4); g.lineTo(k, half - 4); }
            g.stroke();
            g.strokeStyle = c.ink; g.lineWidth = 4; g.lineCap = 'butt'; g.beginPath();
            g.moveTo(-56, -half); g.lineTo(56, -half); g.moveTo(-56, half); g.lineTo(56, half);
            [[-56, -1], [56, 1]].forEach(([x, s]) => { g.moveTo(x, -half); g.lineTo(x + s * 12, -half - 12); g.moveTo(x, half); g.lineTo(x + s * 12, half + 12); });
            g.stroke(); g.restore(); g.lineCap = 'round';
        }
    });

    // The square: paving stipple, a kerb, a fountain or a well in the middle.
    if (plan.plaza) {
        path(plan.plaza, true); g.fillStyle = c.cobble; g.fill();
        g.save(); g.clip(); g.fillStyle = c.hatch;
        const [px0, py0] = centre(plan.plaza);
        for (let k = 0; k < 900; k++) g.fillRect(px0 + _jit(k, 1, 85) * 260, py0 + _jit(k, 2, 85) * 260, 2.2, 2.2);
        g.restore();
        path(plan.plaza, true); g.strokeStyle = c.ink; g.lineWidth = 3.5; g.stroke();
        g.beginPath(); g.arc(px0 + 5, py0 + 5, 26, 0, 2 * Math.PI); g.fillStyle = c.shade; g.fill();
        g.beginPath(); g.arc(px0, py0, 26, 0, 2 * Math.PI); g.fillStyle = c.stone; g.fill(); g.strokeStyle = c.ink; g.lineWidth = 3; g.stroke();
        g.beginPath(); g.arc(px0, py0, 15, 0, 2 * Math.PI); g.fillStyle = c.water; g.fill(); g.lineWidth = 2; g.stroke();
    }

    // Buildings: a cast shadow, hatching along each one's long side, an outline heavier on
    // its shadowed edges, as an engraver does.
    g.fillStyle = c.shade;
    plan.buildings.forEach(p => { path(p.map(([x, y]) => [x + 6, y + 6]), true); g.fill(); });
    plan.buildings.forEach((p, bi) => {
        path(p, true); g.fillStyle = c.block; g.fill();
        let best = 0, ang = 0;
        p.forEach(([x, y], i) => { const [X, Y] = p[(i + 1) % p.length], l = Math.hypot(X - x, Y - y); if (l > best) { best = l; ang = Math.atan2(Y - y, X - x); } });
        const [cx, cy] = centre(p), R = Math.max(...p.map(([x, y]) => Math.hypot(x - cx, y - cy))) + 2;
        const ux = Math.cos(ang), uy = Math.sin(ang);
        g.save(); g.clip();
        g.strokeStyle = c.hatch; g.lineWidth = 1.5; g.beginPath();
        for (let o = -R + (bi % 3) * 2; o <= R; o += 6) { g.moveTo(cx - uy * o - ux * R, cy + ux * o - uy * R); g.lineTo(cx - uy * o + ux * R, cy + ux * o + uy * R); }
        g.stroke(); g.restore();
        path(p, true); g.strokeStyle = c.ink; g.lineWidth = 1.8; g.stroke();
        const s = area(p) > 0 ? 1 : -1;
        g.beginPath();
        p.forEach(([x, y], i) => {
            const [X, Y] = p[(i + 1) % p.length], nx = s * (Y - y), ny = -s * (X - x);
            if (nx + ny > 0) { g.moveTo(x, y); g.lineTo(X, Y); }
        });
        g.lineWidth = 4.2; g.stroke();
    });

    plan.trees.forEach(([x, y, r], i) => _crown(g, x, y, r, c, 1.4, i * 3 + 5));

    if (plan.wall) {
        // The wall: a drafted double line with crenels outside, broken at the gates; a
        // round tower at every corner, two square ones flanking each gate.
        const ring = [...plan.wall, plan.wall[0]], [wx, wy] = centre(plan.wall);
        const gateTowers = [], runs = [];
        for (let i = 1; i < ring.length; i++) {
            const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
            const len = Math.hypot(bx - ax, by - ay), gapT = 34 / len, ux = (bx - ax) / len, uy = (by - ay) / len;
            const gaps = plan.gates.filter(gt => _segDist(gt[0], gt[1], ring[i - 1], ring[i]) < 1)
                .map(gt => Math.hypot(gt[0] - ax, gt[1] - ay) / len).sort((p, q) => p - q);
            gaps.forEach(t => [-1, 1].forEach(s => gateTowers.push([ax + (bx - ax) * t + ux * s * 48, ay + (by - ay) * t + uy * s * 48, Math.atan2(uy, ux)])));
            let t0 = 0;
            [...gaps, 1 + gapT].forEach(tg => {
                const t1 = Math.min(1, tg - gapT);
                if (t1 > t0) runs.push([[ax + (bx - ax) * t0, ay + (by - ay) * t0], [ax + (bx - ax) * t1, ay + (by - ay) * t1]]);
                t0 = tg + gapT;
            });
        }
        const strokeRuns = () => { g.beginPath(); runs.forEach(([a, b]) => { g.moveTo(...a); g.lineTo(...b); }); };
        g.lineCap = 'butt';
        g.save(); g.translate(7, 7); strokeRuns(); g.strokeStyle = c.shade; g.lineWidth = 18; g.stroke(); g.restore();
        strokeRuns(); g.strokeStyle = c.wall; g.lineWidth = 18; g.stroke();
        strokeRuns(); g.strokeStyle = c.stone; g.lineWidth = 9; g.stroke();
        g.strokeStyle = c.wall; g.lineWidth = 3; g.beginPath();
        runs.forEach(([[ax, ay], [bx, by]]) => {
            const len = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / len, uy = (by - ay) / len;
            let nx = -uy, ny = ux;
            if ((ax - wx) * nx + (ay - wy) * ny < 0) { nx = -nx; ny = -ny; }
            for (let d = 10; d < len - 6; d += 16) { const x = ax + ux * d + nx * 9, y = ay + uy * d + ny * 9; g.moveTo(x, y); g.lineTo(x + nx * 7, y + ny * 7); }
        });
        g.stroke();
        plan.wall.forEach(([x, y]) => {
            g.beginPath(); g.arc(x + 6, y + 6, 22, 0, 2 * Math.PI); g.fillStyle = c.shade; g.fill();
            g.beginPath(); g.arc(x, y, 22, 0, 2 * Math.PI); g.fillStyle = c.stone; g.fill(); g.strokeStyle = c.wall; g.lineWidth = 4; g.stroke();
            g.beginPath(); g.arc(x, y, 13, 0, 2 * Math.PI); g.strokeStyle = c.hatch; g.lineWidth = 2; g.stroke();
        });
        gateTowers.forEach(([x, y, a]) => {
            g.save(); g.translate(x, y); g.rotate(a);
            g.fillStyle = c.shade; g.fillRect(-11, -11, 30, 30);
            g.fillStyle = c.stone; g.fillRect(-15, -15, 30, 30); g.strokeStyle = c.wall; g.lineWidth = 4; g.strokeRect(-15, -15, 30, 30);
            g.strokeStyle = c.hatch; g.lineWidth = 2; g.strokeRect(-8, -8, 16, 16);
            g.restore();
        });
        g.lineCap = 'round';
    }

    // Landmark symbols.
    plan.pois.forEach(p => {
        const x = p.x / 100 * W, y = p.y / 100 * H;
        if (/Chapelle|Temple/.test(p.name)) {
            g.beginPath(); g.arc(x, y, 30, 0, 2 * Math.PI); g.fillStyle = c.bg; g.fill(); g.strokeStyle = c.ink; g.lineWidth = 2; g.stroke();
            g.strokeStyle = c.wall; g.lineWidth = 5; g.beginPath();
            g.moveTo(x, y - 20); g.lineTo(x, y + 20); g.moveTo(x - 12, y - 6); g.lineTo(x + 12, y - 6); g.stroke();
        } else if (/Moulin/.test(p.name)) {
            g.beginPath(); g.arc(x, y, 30, 0, 2 * Math.PI); g.fillStyle = c.bg; g.fill(); g.strokeStyle = c.ink; g.lineWidth = 2; g.stroke();
            g.beginPath(); g.arc(x, y, 18, 0, 2 * Math.PI); g.fillStyle = c.stone; g.fill(); g.strokeStyle = c.wall; g.lineWidth = 3; g.stroke();
            g.beginPath();
            for (let k = 0; k < 4; k++) { const a = k * Math.PI / 4; g.moveTo(x - Math.cos(a) * 26, y - Math.sin(a) * 26); g.lineTo(x + Math.cos(a) * 26, y + Math.sin(a) * 26); }
            g.lineWidth = 2.5; g.stroke();
        }
    });

    _vignette(g, W, H, c);

    // Compass rose, bottom left: rings with degree ticks, sixteen points, the four main
    // ones split light and dark.
    g.save(); g.translate(190, H - 190);
    g.beginPath(); g.arc(0, 0, 112, 0, 2 * Math.PI); g.fillStyle = c.bg; g.fill();
    g.strokeStyle = c.ink; g.lineWidth = 2.4; g.stroke();
    g.beginPath(); g.arc(0, 0, 100, 0, 2 * Math.PI); g.lineWidth = 1.2; g.stroke();
    g.beginPath();
    for (let k = 0; k < 72; k++) {
        const a = k / 72 * 2 * Math.PI, r0 = k % 18 === 0 ? 86 : k % 2 ? 95 : 91;
        g.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); g.lineTo(Math.cos(a) * 100, Math.sin(a) * 100);
    }
    g.stroke();
    g.setLineDash([3, 6]); g.beginPath(); g.arc(0, 0, 62, 0, 2 * Math.PI); g.strokeStyle = c.inkSoft; g.stroke(); g.setLineDash([]);
    const point = (a, len, w, light, dark) => {
        g.save(); g.rotate(a);
        g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -len); g.lineTo(-w, -w * 1.1); g.closePath(); g.fillStyle = light; g.fill();
        g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -len); g.lineTo(w, -w * 1.1); g.closePath(); g.fillStyle = dark; g.fill();
        g.beginPath(); g.moveTo(-w, -w * 1.1); g.lineTo(0, -len); g.lineTo(w, -w * 1.1); g.lineTo(0, 0); g.closePath();
        g.strokeStyle = c.ink; g.lineWidth = 1.2; g.stroke();
        g.restore();
    };
    for (let k = 0; k < 8; k++) point(Math.PI / 8 + k * Math.PI / 4, 58, 6, c.inkSoft, c.stone);
    for (let k = 0; k < 4; k++) point(Math.PI / 4 + k * Math.PI / 2, 76, 11, c.ink, c.stone);
    for (let k = 0; k < 4; k++) point(k * Math.PI / 2, k ? 104 : 124, 16, k ? c.ink : c.wall, c.stone);
    g.beginPath(); g.arc(0, 0, 9, 0, 2 * Math.PI); g.fillStyle = c.bg; g.fill(); g.strokeStyle = c.ink; g.lineWidth = 2; g.stroke();
    g.font = serif(44, false, 700); g.fillStyle = c.wall; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 8; g.strokeStyle = c.bg;
    g.strokeText('N', 0, -146); g.fillText('N', 0, -146);
    g.font = serif(30, false, 600); g.fillStyle = c.inkSoft;
    [['E', 134, 0], ['S', 0, 134], ['O', -134, 0]].forEach(([t, x, y]) => { g.strokeText(t, x, y); g.fillText(t, x, y); });
    g.textBaseline = 'alphabetic';
    g.restore();

    // Cartouche: notched double frame, scroll ends, the name letter-spaced, a rule with a
    // lozenge; the scale bar above it.
    if (plan.name) {
        g.font = serif(64, false, 600); g.letterSpacing = '6px';
        const tw = Math.max(440, g.measureText(plan.name).width + 150), ch = 150, bx = W - 90 - tw, by = H - 80 - ch;
        g.letterSpacing = '0px';
        const notched = (x, y, w, h, r) => {
            g.beginPath();
            g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.arc(x + w, y, r, Math.PI, Math.PI / 2, true);
            g.lineTo(x + w, y + h - r); g.arc(x + w, y + h, r, -Math.PI / 2, Math.PI, true);
            g.lineTo(x + r, y + h); g.arc(x, y + h, r, 0, -Math.PI / 2, true);
            g.lineTo(x, y + r); g.arc(x, y, r, Math.PI / 2, 0, true); g.closePath();
        };
        const scroll = (x, y, s) => {
            g.beginPath(); g.moveTo(x, y - 34);
            g.bezierCurveTo(x + s * 46, y - 40, x + s * 54, y + 10, x + s * 26, y + 14);
            g.bezierCurveTo(x + s * 8, y + 16, x + s * 10, y - 6, x + s * 24, y - 4);
            g.strokeStyle = c.ink; g.lineWidth = 3; g.stroke();
            g.beginPath(); g.moveTo(x, y + 34);
            g.bezierCurveTo(x + s * 40, y + 44, x + s * 50, y + 22, x + s * 34, y + 20);
            g.strokeStyle = c.inkSoft; g.lineWidth = 2; g.stroke();
        };
        g.fillStyle = c.shade; g.fillRect(bx + 10, by + 10, tw, ch);
        notched(bx, by, tw, ch, 18); g.fillStyle = c.bg; g.fill(); g.strokeStyle = c.ink; g.lineWidth = 3; g.stroke();
        notched(bx + 12, by + 12, tw - 24, ch - 24, 12); g.strokeStyle = c.inkSoft; g.lineWidth = 1.4; g.stroke();
        scroll(bx, by + ch / 2, -1); scroll(bx + tw, by + ch / 2, 1);
        g.textAlign = 'center';
        g.font = serif(26, true, 500); g.fillStyle = c.inkSoft; g.letterSpacing = '3px';
        g.fillText(plan.type === 'ville' ? 'plan de la ville franche de' : 'plan du village de', bx + tw / 2, by + 46);
        g.font = serif(64, false, 600); g.fillStyle = c.wall; g.letterSpacing = '6px';
        g.fillText(plan.name, bx + tw / 2, by + 106);
        g.letterSpacing = '0px';
        const ry = by + 124, rx = bx + tw / 2;
        g.strokeStyle = c.inkSoft; g.lineWidth = 1.4; g.beginPath(); g.moveTo(rx - 120, ry); g.lineTo(rx - 12, ry); g.moveTo(rx + 12, ry); g.lineTo(rx + 120, ry); g.stroke();
        g.beginPath(); g.moveTo(rx, ry - 7); g.lineTo(rx + 8, ry); g.lineTo(rx, ry + 7); g.lineTo(rx - 8, ry); g.closePath(); g.fillStyle = c.ink; g.fill();

        const sx = bx + 20, sy = by - 40;
        g.lineCap = 'butt';
        for (let k = 0; k < 4; k++) { g.fillStyle = k % 2 ? c.bg : c.ink; g.fillRect(sx + k * 50, sy - 6, 50, 12); }
        g.strokeStyle = c.ink; g.lineWidth = 2; g.strokeRect(sx, sy - 6, 200, 12);
        g.font = serif(26, true, 500); g.fillStyle = c.inkSoft; g.textAlign = 'center';
        [[0, '0'], [100, '50'], [200, '100 m']].forEach(([o, t]) => g.fillText(t, sx + o + (o === 200 ? 22 : 0), sy - 16));
        g.lineCap = 'round';
    }

    // Neatline: a double frame, a band of alternate bars between, squares at the corners.
    const m1 = 20, m2 = 40, seg = 100;
    g.fillStyle = c.bg;
    g.fillRect(0, 0, W, m2); g.fillRect(0, H - m2, W, m2); g.fillRect(0, 0, m2, H); g.fillRect(W - m2, 0, m2, H);
    g.fillStyle = c.inkSoft;
    for (let x = m2, k = 0; x < W - m2; x += seg, k++) if (k % 2 === 0) {
        const w = Math.min(seg, W - m2 - x);
        g.fillRect(x, m1 + 4, w, m2 - m1 - 8); g.fillRect(x, H - m2 + 4, w, m2 - m1 - 8);
    }
    for (let y = m2, k = 0; y < H - m2; y += seg, k++) if (k % 2 === 0) {
        const h = Math.min(seg, H - m2 - y);
        g.fillRect(m1 + 4, y, m2 - m1 - 8, h); g.fillRect(W - m2 + 4, y, m2 - m1 - 8, h);
    }
    g.strokeStyle = c.ink; g.lineWidth = 3; g.strokeRect(m1, m1, W - 2 * m1, H - 2 * m1);
    g.lineWidth = 1.6; g.strokeRect(m2, m2, W - 2 * m2, H - 2 * m2);
    g.fillStyle = c.stone;
    [[m1, m1], [W - m2, m1], [m1, H - m2], [W - m2, H - m2]].forEach(([x, y]) => { g.fillRect(x, y, m2 - m1, m2 - m1); g.strokeRect(x, y, m2 - m1, m2 - m1); });
}
