// Animated layer of the maps (specs/2026-12-02-atelier-v2-design.md): one WebGL2 canvas over
// the picture and under the darkness. Loaded by both panels and the overlay after
// aria-supabase.js. Today it makes the lamps of a lit map flicker; no WebGL2, or a lost
// context, and the map is simply still.

// What each level runs; auto starts at high and goes down by itself, for the session, when
// the page stops keeping up. Effects will leave in this order: weather, mist, water, flicker.
const MAP_ANIM = {
    high:   { fps: 60, px: 768, name: 'élevées' },
    medium: { fps: 30, px: 512, name: 'moyennes' },
    low:    { fps: 20, px: 384, name: 'basses' },
    none:   { fps: 0,  px: 0,   name: 'aucune' },
};
const MAP_ANIM_LEVELS = Object.keys(MAP_ANIM);
let _mapAnimAuto = 'high';
const _mapAnims = new Set();

// The switch of the Configuration window, per browser. The overlay is always on auto.
function mapAnimChoice() {
    if (typeof window !== 'undefined' && window.ARIA_ANON_ONLY) return 'auto';
    try { const c = localStorage.getItem('aria-map-fx'); return MAP_ANIM[c] ? c : 'auto'; } catch { return 'auto'; }
}
function mapAnimLevel() {
    const c = mapAnimChoice();
    if (c !== 'auto') return c;
    return matchMedia('(prefers-reduced-motion: reduce)').matches ? 'none' : _mapAnimAuto;
}
function mapAnimLabel() {
    const c = mapAnimChoice();
    return 'Animations des cartes : ' + (c === 'auto' ? 'automatiques' : MAP_ANIM[c].name);
}
// auto → élevées → moyennes → basses → aucune → auto
function mapAnimCycle(btn) {
    const all = ['auto', ...MAP_ANIM_LEVELS], next = all[(all.indexOf(mapAnimChoice()) + 1) % all.length];
    try { if (next === 'auto') localStorage.removeItem('aria-map-fx'); else localStorage.setItem('aria-map-fx', next); } catch {}
    if (btn) btn.textContent = mapAnimLabel();
    _mapAnims.forEach(_mapAnimWake);
}

const _MAP_ANIM_VS = `#version 300 es
in vec2 p; uniform vec2 vb; out vec2 w;
void main() { w = p; gl_Position = vec4(p.x / vb.x * 2. - 1., 1. - p.y / vb.y * 2., 0., 1.); }`;
// A warm pool, brightest at the lamp, its strength and its reach moving with the noise.
// Alpha 0 with a premultiplied colour: the page adds it to the picture.
const _MAP_ANIM_FS = `#version 300 es
precision highp float;
in vec2 w; uniform vec3 lamp; uniform vec3 color; uniform float t; uniform float seed; out vec4 o;
float h(float n) { return fract(sin(n * 127.1 + seed * 311.7) * 43758.5453); }
float noise(float x) { float i = floor(x), f = fract(x); return mix(h(i), h(i + 1.), f * f * (3. - 2. * f)); }
void main() {
    float f = noise(t * 2.3) * .6 + noise(t * 7.1 + 40.) * .4;
    float d = length(w - lamp.xy) / (lamp.z * (.88 + .12 * f));
    float a = max(0., 1. - d);
    o = vec4(color * a * a * (.18 + .26 * f), 0.);
}`;

function _mapAnimGL(cv) {
    const gl = cv.getContext('webgl2', { alpha: true, antialias: false, stencil: true, depth: false, powerPreference: 'low-power' });
    if (!gl) return null;
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, _MAP_ANIM_VS], [gl.FRAGMENT_SHADER, _MAP_ANIM_FS]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn('[MAPFX]', gl.getProgramInfoLog(prog)); return null; }
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    const p = gl.getAttribLocation(prog, 'p'), u = {};
    gl.enableVertexAttribArray(p);
    gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    for (const n of ['vb', 'lamp', 'color', 't', 'seed']) u[n] = gl.getUniformLocation(prog, n);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.enable(gl.STENCIL_TEST);
    return { gl, u };
}

// Draw `view` (lightView()) on this canvas from now on; null, or a map with no lamp lit,
// stops it. Cheap when nothing changed. Only what the viewers see is lit, so explored ground
// out of sight stays still and tells nothing about a door.
function mapAnim(cv, view, vb) {
    const on = !!view?.night && view.lamps.length > 0 && view.viewers.some(v => v.poly.length > 2);
    let a = cv._anim;
    if (!a) {
        if (!on) { cv.style.display = 'none'; return; }
        a = cv._anim = { cv, visible: false, raf: 0, last: 0, drawn: 0, slow: 0, gap: 16 };
        _mapAnimObserve(a);
        // shortcut: a lost context is not rebuilt; the map is still until the page reloads.
        cv.addEventListener('webglcontextlost', () => { a.dead = true; _mapAnimWake(a); });
        _mapAnims.add(a);
    }
    if (a.view !== view || a.vw !== vb.w || a.vh !== vb.h) { a.view = view; a.vw = vb.w; a.vh = vb.h; a.fresh = true; }
    a.on = on;
    _mapAnimWake(a);
}

// Watch the frame around the canvas from the window it is in: a map can sit in a pop-out
// window (popOutPane in aria-shared.js), where this page's observer and animation frames
// see nothing. Rebuilt when the canvas has changed window ('aria-pane-moved').
function _mapAnimObserve(a) {
    const cv = a.cv, win = cv.ownerDocument?.defaultView || window;
    if (a.win === win) return;
    if (a.raf) { try { a.win.cancelAnimationFrame(a.raf); } catch {} a.raf = 0; }   // a.win may be a closed popup
    a.io?.disconnect();
    a.win = win;
    a.visible = false;
    a.io = new win.IntersectionObserver(es => {
        a.visible = es[es.length - 1].isIntersecting;
        // Gone from the page for good: the context is given back.
        if (!cv.isConnected) {
            a.dead = true;
            a.io.disconnect();
            _mapAnims.delete(a);
            a.gpu?.gl.getExtension('WEBGL_lose_context')?.loseContext();
        }
        _mapAnimWake(a);
    });
    // The frame around it, which keeps its size when the canvas is hidden.
    a.io.observe(cv.parentNode || cv);
    if (win !== window && !win._ariaMapVis) {
        win._ariaMapVis = true;
        win.document.addEventListener('visibilitychange', () => _mapAnims.forEach(_mapAnimWake));
    }
}

function _mapAnimWake(a) {
    if (!a.dead && a.cv.isConnected) _mapAnimObserve(a);
    const run = a.on && !a.dead && mapAnimLevel() !== 'none';
    a.cv.style.display = run ? '' : 'none';
    if (run && a.visible && !a.win.document.hidden) {
        if (!a.raf) { a.last = 0; a.raf = a.win.requestAnimationFrame(t => _mapAnimFrame(a, t)); }
    } else if (a.raf) { a.win.cancelAnimationFrame(a.raf); a.raf = 0; }
}
if (typeof document !== 'undefined') {
    document.addEventListener?.('visibilitychange', () => _mapAnims.forEach(_mapAnimWake));
    window.addEventListener?.('aria-pane-moved', () => _mapAnims.forEach(_mapAnimWake));
}

function _mapAnimFrame(a, t) {
    a.raf = a.win.requestAnimationFrame(n => _mapAnimFrame(a, n));
    const gap = a.last ? t - a.last : 16;
    a.last = t;
    // Two seconds under 45 images a second: one level down. A long stall is something else.
    if (gap < 250) {
        a.gap += (gap - a.gap) * .1;
        a.slow = a.gap > 22 ? a.slow + gap : 0;
        if (a.slow > 2000) {
            a.slow = 0; a.gap = 16;
            if (mapAnimChoice() === 'auto') {
                _mapAnimAuto = MAP_ANIM_LEVELS[Math.min(MAP_ANIM_LEVELS.length - 1, MAP_ANIM_LEVELS.indexOf(_mapAnimAuto) + 1)];
                _mapAnims.forEach(_mapAnimWake);
            }
        }
    }
    const q = MAP_ANIM[mapAnimLevel()];
    if (!q.fps || t - a.drawn < 1000 / q.fps - 4) return;
    a.drawn = t;
    if (!a.gpu) {
        a.gpu = _mapAnimGL(a.cv);
        if (!a.gpu) { a.dead = true; _mapAnimWake(a); return; }
        a.fresh = true;
    }
    _mapAnimDraw(a, t / 1000, q);
}

function _mapAnimDraw(a, t, q) {
    const { gl, u } = a.gpu, cv = a.cv, k = q.px / Math.max(a.vw, a.vh);
    const w = Math.max(1, Math.round(a.vw * k)), h = Math.max(1, Math.round(a.vh * k));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    if (a.fresh) {
        a.fresh = false;
        // Every polygon is seen whole from its own point: a fan around it.
        const pts = [], fan = p => {
            const at = pts.length / 2;
            pts.push(p.x, p.y);
            for (const c of p.poly) pts.push(c[0], c[1]);
            pts.push(p.poly[0][0], p.poly[0][1]);
            return { at, n: p.poly.length + 2 };
        };
        a.sight = a.view.viewers.filter(p => p.poly.length > 2).map(fan);
        a.lamps = a.view.lamps.filter(p => p.poly.length > 2).map(p => ({ ...fan(p), p, seed: (p.x * .013 + p.y * .0071) % 1,
            rgb: [1, 3, 5].map(i => parseInt(p.color.slice(i, i + 2), 16) / 255) }));
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.STATIC_DRAW);
    }
    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.uniform2f(u.vb, a.vw, a.vh);
    gl.colorMask(false, false, false, false);
    gl.stencilFunc(gl.ALWAYS, 1, 1);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    for (const s of a.sight) gl.drawArrays(gl.TRIANGLE_FAN, s.at, s.n);
    gl.colorMask(true, true, true, true);
    gl.stencilFunc(gl.EQUAL, 1, 1);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    gl.uniform1f(u.t, t % 1000);
    for (const l of a.lamps) {
        gl.uniform3f(u.lamp, l.p.x, l.p.y, l.p.r);
        gl.uniform3f(u.color, l.rgb[0], l.rgb[1], l.rgb[2]);
        gl.uniform1f(u.seed, l.seed);
        gl.drawArrays(gl.TRIANGLE_FAN, l.at, l.n);
    }
}
