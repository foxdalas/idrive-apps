// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 sHUD's 2D overlays in motion: manoeuvre panels, lane row with
// its own-lane arrow, bend chevrons and their distance. Each is a layer
// the renderer places, scales and fades by itself from keys sent once; no
// picture is drawn or sent for a frame. They sample one sheet of pixels.
//
// They are effect layers, not images: an image of ours that is no
// instruction part would cost us the hand-off, an effect layer does not
// (PROTOCOL.md "3D composites and the hand-off"). The turn image stays the
// instruction, empty, for as long as these draw (projection.js).
//
// Timing, as the G65's (all linear unless said):
//   a new manoeuvre's panel: 500 ms, in from 21 px left and 43 px up, from
//     0.75 of its size, about its top left corner;
//   the first panel leaves in place, 500 ms; the second, moving 28 px right
//     and 57 px down and growing to 4/3 of its size: it lands on the first
//     panel's place as the new first panel fades in there;
//   a new distance or street under the same manoeuvre: at once;
//   lane row: in 1000 ms, out 500 ms, changes at once;
//   own-lane arrow: slides up 20 px in 1000 ms after 500 ms, glides to
//     another lane in 2500 ms; under it a copy at 0.75 runs to the lane to
//     take, over and over, 1500 ms, fading at the end;
//   chevrons and their distance: in and out 500 ms, changes at once.
const { Canvas } = require('./kit/canvas');
const G65 = require('./g65030');
const { target: ccpTarget } = require('./ccp030');

const PANEL_MS = 500, ROW_IN = 1000, ROW_OUT = 500, BEND_MS = 500;
const SLIDE_MS = 1000, SLIDE_DELAY = 500, GLIDE_MS = 2500, GHOST_MS = 1500;
const FROM = { x: -21, y: -43, scale: .75 }, TO = { x: 28, y: 57, scale: 4 / 3 };
// A panel's layer that is not on the display this long after it was asked
// for: the renderer cannot show it, the turn is drawn as an image.
const LATE_MS = 1000;
// After a failure the images stand in for this long; the third in a row
// stays until the renderer connects again. A minute without one starts over.
const AGAIN_MS = 5000, FAIL_TRIES = 3, HEALTHY_MS = 60000;
// The app did not run for this long: what the renderer said meanwhile is
// not read yet.
const GAP_MS = 250;
// Pixels wait while the socket is full, commands do not. So nothing is
// shown from a cell of the sheet whose pixels still wait, and what is up is
// kept for this long only: then the old picture goes, not to stand there
// for the new one.
const STALL_MS = 150;
// An animation is replaced by its last value this long after its end: one
// already over when the display first draws it is never applied.
const REST_MS = 300;

// FastOutSlowIn: the cubic Bézier (0.4, 0, 0.2, 1).
function ease(x) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0, hi = 1;
    for (let i = 0; i < 24; ++i) {
        const t = (lo + hi) / 2, u = 1 - t;
        if (3 * u * u * t * .4 + 3 * u * t * t * .2 + t * t * t < x) lo = t; else hi = t;
    }
    const t = (lo + hi) / 2, u = 1 - t;
    return 3 * u * t * t + t * t * t;
}
// Linear keys along f(0..1) over ms, after delay.
const STEPS = 24;
function along(ms, f, delay) {
    const keys = delay ? [[0].concat(f(0))] : [];
    for (let i = 0; i <= STEPS; ++i) keys.push([(delay || 0) + Math.round(ms * i / STEPS)].concat(f(i / STEPS)));
    return keys;
}
const between = (a, b, ms, delay) => along(ms, (p) => [a + (b - a) * ease(p)], delay);
function valueAt(keys, t) {
    if (t <= keys[0][0]) return keys[0].slice(1);
    for (let i = 1; i < keys.length; ++i) if (t < keys[i][0]) {
        const a = keys[i - 1], b = keys[i], u = (t - a[0]) / (b[0] - a[0]);
        return a.slice(1).map((v, k) => v + (b[k + 1] - v) * u);
    }
    return keys[keys.length - 1].slice(1);
}
// The running copy at phase p (0..1): its place and opacity.
const GO = .75, FADE = .85, GHOST = .75;
function ghostAt(p, from, to) {
    return [p <= GO ? from + p / GO * (to - from) : to, p <= FADE ? GHOST : GHOST * (1 - (p - FADE) / (1 - FADE))];
}
// One cycle's keys starting at phase t0 (ms), so a new lane to take does
// not start the cycle again.
function ghostKeys(from, to, t0) {
    const at = (t) => ghostAt(ease(t / GHOST_MS), from, to), keys = [], N = 32;
    const add = (when, t) => { const k = Math.round(when); if (!keys.length || k > keys[keys.length - 1][0]) keys.push([k].concat(at(t))); };
    for (let i = 0; i <= N; ++i) { const t = i * GHOST_MS / N; if (t >= t0) add(t - t0, t); }
    if (t0 > 0) for (let i = 0; i <= N; ++i) { const t = i * GHOST_MS / N; if (t <= t0) add(GHOST_MS - t0 + t + (i ? 0 : 1), t); }
    return keys;
}

// The sheet: where each picture is (a clear pixel between them).
const SHEET = { w: 608, h: 184 };
const P1 = { w: 302, h: 81 }, P2 = { w: 227, h: 61 };
const CHEVRON = { w: 87, h: 37 }, DISTANCE = { w: 106, h: 37 }, ARROW = { w: G65.LANE.ccp[0] + 2, h: G65.LANE.ccp[1] + 2 };
const at = (x, y, r) => ({ x, y, w: r.w, h: r.h });
const CELL = {
    first0: at(0, 0, P1), first1: at(304, 0, P1), second0: at(0, 82, P2), second1: at(229, 82, P2),
    left: at(458, 82, CHEVRON), right: at(458, 121, CHEVRON),
    row: at(0, 145, G65.LANES), distance: at(289, 145, DISTANCE), arrow: at(397, 145, ARROW)
};
const F = G65.G65_FRAME, S = G65.SECONDARY_AT.scale;
const past = (size) => G65.overshoot(size);
const PAST = past(G65.BLUR.panel), BEND = past(G65.BLUR.chevrons);
// Each layer's place in the slot; px, py: the panel's corner, about which it scales.
const FIRST = Object.assign({ x: F.x + 487 - PAST, y: F.y + 115 - PAST, px: PAST, py: PAST }, P1);
const SECOND = Object.assign({ x: F.x + 466 - PAST * S, y: F.y + 72 - PAST * S, px: PAST * S, py: PAST * S }, P2);
// The 85 px chevrons centred on 400, 92 px to their side; whole pixels.
const LEFT = Object.assign({ x: F.x + 266 - BEND, y: F.y + 4 - BEND }, CHEVRON);
const RIGHT = Object.assign({ x: F.x + 450 - BEND, y: F.y + 4 - BEND }, CHEVRON);
const DIST = Object.assign({ x: F.x + 400 - DISTANCE.w / 2, y: F.y + 4 - BEND }, DISTANCE);

const FS = `#version 100
precision highp float;
uniform sampler2D u_sheet;
uniform vec4 u_src;
uniform float u_alpha;
varying vec2 v_uv;
void main() {
    vec4 c = texture2D(u_sheet, u_src.xy + v_uv * u_src.zw);
    gl_FragColor = vec4(c.rgb, c.a * u_alpha);
}`;
// The row: its picture, the running copy, then the arrow, cut at the row's
// edges as the G65's.
const ROW_FS = `#version 100
precision highp float;
uniform sampler2D u_sheet;
uniform vec4 u_src;
uniform vec4 u_dart;
uniform float u_alpha;
uniform float u_x;
uniform float u_y;
uniform float u_on;
uniform float u_gx;
uniform float u_ga;
varying vec2 v_uv;
vec4 dart(vec2 p) {
    vec2 q = (v_uv * vec2(${G65.LANES.w}.0, ${G65.LANES.h}.0) - p + 1.0) / vec2(${ARROW.w}.0, ${ARROW.h}.0);
    if (q.x <= 0.0 || q.y <= 0.0 || q.x >= 1.0 || q.y >= 1.0) return vec4(0.0);
    return texture2D(u_sheet, u_dart.xy + q * u_dart.zw);
}
vec4 over(vec4 a, vec4 b) {
    float o = a.a + b.a * (1.0 - a.a);
    return o <= 0.0 ? vec4(0.0) : vec4((a.rgb * a.a + b.rgb * b.a * (1.0 - a.a)) / o, o);
}
void main() {
    vec4 c = texture2D(u_sheet, u_src.xy + v_uv * u_src.zw);
    vec4 g = dart(vec2(u_gx, ${G65.LANE.ccpTop}.0));
    c = over(vec4(g.rgb, g.a * u_ga), c);
    vec4 d = dart(vec2(u_x, u_y));
    c = over(vec4(d.rgb, d.a * u_on), c);
    gl_FragColor = vec4(c.rgb, c.a * u_alpha);
}`;
const uv = (c) => [c.x / SHEET.w, c.y / SHEET.h, c.w / SHEET.w, c.h / SHEET.h];

// One layer: what it shows, and what moves in it. Animation numbers are
// fixed by property, so a new one takes the old one's place.
const TRACKS = ['u_alpha', 'translate', 'scale', 'u_x', 'u_y', 'ghost_x', 'ghost_a'];
const PLAIN = { translate: [0, 0, 0], scale: [1, 1, 1] };
const NAME = { ghost_x: 'u_gx', ghost_a: 'u_ga' };
class Sprite {
    constructor(client, sheet, name, rect, cell, z, row) {
        this.client = client;
        this.name = name;
        this.cell = cell;
        this.z = z;
        this.shown = this.on = false;
        this.staleAt = null;   // its cell's pixels wait since then
        this.blank = false;    // transparent until they are sent
        this.atOnce = false;   // then shown without its fade
        this.picture = null;   // what its cell holds
        this.tracks = new Map();
        this.own = {};
        this.ref = client.sprite(Object.assign({ target: 'hud', klass: 'content', class: 'content', z, visible: 0, fs: row ? ROW_FS : FS }, rect));
        client.bindSheet(this.ref, 'u_sheet', sheet);
        client.uniform(this.ref, 'u_src', 'vec4', uv(cell));
        if (row) client.uniform(this.ref, 'u_dart', 'vec4', uv(CELL.arrow));
        this.set('u_alpha', 0);
    }
    // told: the renderer's last word; a layer hidden and shown again within
    // one of its passes changes no state, and nothing is said again.
    show(on) {
        if (this.on === on) return;
        this.on = on;
        this.shown = on && this.told === 'shown';
        this.client.setSprite(this.ref, { visible: on ? 1 : 0 });
    }
    order(z) { if (this.z !== z) this.client.setSprite(this.ref, { z: this.z = z }); }
    // A value at rest: whatever moved it stops.
    set(what, v) {
        if (this.own[what] !== v) {
            this.own[what] = v;
            this.client.uniform(this.ref, NAME[what] || what, null, [v]);
        }
        this._stop(what);
    }
    _stop(what) {
        if (this.tracks.delete(what)) this.client.stopTrack(this.ref, TRACKS.indexOf(what) + 1);
    }
    play(what, keys, now, loop) {
        const move = PLAIN[what];
        this.client.track(this.ref, TRACKS.indexOf(what) + 1, Object.assign({ keys, loop: loop ? 1 : 0 },
            move ? { property: what } : { property: 'uniform', name: NAME[what] || what }));
        this.tracks.set(what, { keys, at: now, loop: !!loop });
    }
    value(what, now) {
        const t = this.tracks.get(what);
        if (!t) return PLAIN[what] || [this.own[what] || 0];
        const ms = t.keys[t.keys.length - 1][0];
        return valueAt(t.keys, t.loop ? (now - t.at) % ms : now - t.at);
    }
    fade(to, ms, now) { this.play('u_alpha', [[0, this.value('u_alpha', now)[0]], [ms, to]], now); }
    // Come to rest at once, where everything was going.
    rest() {
        for (const [what, t] of Array.from(this.tracks)) {
            if (t.loop) continue;
            if (PLAIN[what]) this._stop(what);
            else this.set(what, t.keys[t.keys.length - 1][1]);
        }
    }
    hide() {
        this.blank = this.atOnce = false;
        this.set('u_alpha', 0);
        for (const what of Array.from(this.tracks.keys())) this._stop(what);
        this.show(false);
    }
    // Ends what is over. True while something still moves by itself.
    tick(now) {
        let moving = false;
        for (const [what, t] of Array.from(this.tracks)) {
            if (t.loop) continue;
            if (now - t.at < t.keys[t.keys.length - 1][0] + REST_MS) { moving = true; continue; }
            if (!PLAIN[what]) this.set(what, t.keys[t.keys.length - 1][1]);
            else if (this.leaving) continue;
            else this._stop(what);
        }
        if (this.leaving && !this.tracks.has('u_alpha')) { this.leaving = false; this.hide(); }
        return moving;
    }
}

// A panel's two layers, taking turns: a new manoeuvre comes in on one
// while the old one leaves on the other, its pixels where they were.
class Pair {
    constructor(make, scale, moves) {
        this.slots = [make(0), make(1)];
        this.scale = scale;
        this.moves = moves;
        this.cur = -1;
        this.key = null;
        this.next = null;
    }
    get now() { return this.cur < 0 ? null : this.slots[this.cur]; }
}

class Overlay {
    constructor(client, log) {
        this.client = client;
        this.log = log;
        this.failed = null;
        this.layers = [];
        this.reset();
    }
    // A new connection has none of our layers.
    reset() {
        this.layers = [];
        this.sheet = 0;
        this.failed = this.failedAt = null;
        this.fails = 0;
        this.lateAt = null;
        this.held = false;
        this.first = this.second = this.row = this.left = this.right = this.distance = null;
        this._forget();
    }
    _forget() {
        this.rowNow = null;
        this.rowOn = false;
        this.dart = null;
        this.job = null;         // a lane row whose pixels wait
        this.resuming = false;   // back from hold(), once they are sent
        this.bend = null;
        this.bendKey = this.distKey = null;
    }
    // Whether the renderer can draw them: one that keeps the hand-off
    // beside effect layers (its hello has the 3D lease since the same
    // version), and that has refused none of them.
    get able() { return !!(this.client.sprite && this.client.lease > 0 && this.client.g65Frame && !this.failed); }
    _make() {
        if (this.sheet) return;
        const c = this.client;
        this.sheet = c.sheet(SHEET);
        const make = (name, rect, cell, z, row) => {
            const s = new Sprite(c, this.sheet, name, rect, cell, z, row);
            this.layers.push(s);
            return s;
        };
        this.first = new Pair((i) => make('first' + i, FIRST, CELL['first' + i], 3 + i), 1, null);
        this.second = new Pair((i) => make('second' + i, SECOND, CELL['second' + i], 1 + i), S, TO);
        this.row = make('row', G65.LANES, CELL.row, 5, true);
        this.left = make('left', LEFT, CELL.left, 6);
        this.right = make('right', RIGHT, CELL.right, 6);
        this.distance = make('distance', DIST, CELL.distance, 7);
        const dart = G65.ccpArrow();
        c.patch(this.sheet, CELL.arrow, G65.bytes(dart));
    }
    owns(ref) { return ref === this.sheet || this.layers.some((s) => s.ref === ref); }
    // The renderer's word on a layer. Off the display (a BMW pop-up, a
    // lost slot) an animation may run out unseen: back, all is at rest.
    layer(ref, state, reason, now) {
        const s = this.layers.find((l) => l.ref === ref);
        if (!s) return false;
        if (state === 'error') { this.fail(s.name + ': ' + (reason || 'error')); return true; }
        const shown = state === 'shown';
        s.told = state;
        if (s.on && s.shown && !shown) this.settle();
        s.shown = s.on && shown;
        if (s.shown) this._start(now);
        return true;
    }
    fail(reason) {
        if (this.failed) return;
        this.failed = reason;
        this.failedAt = null;
        this.fails++;
        this.log.warn('2D overlays drawn as images, without their animations: ' + reason);
        this.clear();
    }
    // Everything of ours off the glass now: a warning, another mode. The
    // layers go altogether, not only hidden: the renderer then holds
    // nothing of the HUD's that could come back by itself.
    clear() {
        for (const s of this.layers) this.client.drop(s.ref);
        if (this.sheet) this.client.drop(this.sheet);
        this.layers = [];
        this.sheet = 0;
        this.first = this.second = this.row = this.left = this.right = this.distance = null;
        this._forget();
        this.held = this.granted = false;
    }
    // No turn any more: its panels and row at once, as the G65's view goes.
    endTurn() {
        this.held = this.resuming = false;
        this.job = null;
        for (const p of [this.first, this.second]) if (p) {
            for (const s of p.slots) { s.leaving = false; s.hide(); }
            p.cur = -1;
            p.key = p.next = null;
        }
        if (this.row) { this.row.leaving = this.row.waiting = false; this.row.hide(); }
        this.rowNow = this.dart = null;
        this.rowOn = false;
    }
    // The turn image is on the display, or not any more.
    grant(on, now) {
        if (this.granted && !on) this.settle();
        this.granted = on;
        if (on) this._start(now);
    }
    // The panels and the row transparent, kept for the same step's return.
    hold() {
        if (!this.sheet) return;
        this.held = true;
        this.resuming = false;
        this.job = null;
        this.settle();
        for (const s of [this.first.now, this.second.now, this.rowOn ? this.row : null]) if (s) s.set('u_alpha', 0);
    }
    // Whatever was moving is where it was going; what was leaving is gone.
    settle() {
        for (const p of [this.first, this.second]) if (p) {
            const into = p.next && p.next.to >= 0 ? p.slots[p.next.to] : null;
            if (p.next && !(into && this._stale(into))) this._swap(p, true, 0);
            else if (p.next) { p.next.still = true; this._outdated(p); }
            const to = p.next ? p.next.to : -1;
            p.slots.forEach((s, i) => { if (i === to) return; if (s.leaving || i !== p.cur) { s.leaving = false; s.hide(); } else s.rest(); });
        }
        for (const s of [this.row, this.left, this.right, this.distance]) if (s) {
            s.rest();
            if (s.leaving) { s.leaving = false; s.hide(); }
        }
        if (this.dart) this.dart.sliding = false;
    }
    // The turn as it is now. t: { key, first, then, second, row, lanes }:
    // first, second: pictures or null; key, then: their manoeuvres; row:
    // G65.lanePicture, or null. on: the turn is granted. still: no motion.
    turn(t, now, on, still) {
        this._make();
        const back = this.held || this.resuming;
        this.held = false;
        this.granted = on;
        if (back) this.resuming = true;
        this._panel(this.first, t.key, t.first, now, still || back);
        this._panel(this.second, t.second ? t.then : null, t.second, now, still || back);
        this._row(t.row, t.lanes, now, still || back, still);
        this._start(now);
        this._late(now);
    }
    // A picture into its layer's cell. The very same one, as on nearly every
    // tick, is there already and is not compared again. pic: a canvas, never
    // drawn on again, or G65.lanePicture's row.
    _put(s, pic) {
        if (s.picture === pic) return;
        if (this.client.patch(this.sheet, s.cell, pic.px || G65.bytes(pic))) s.picture = pic;
    }
    _panel(p, key, cv, now, still) {
        if (p.next && p.next.key === key) {
            if (key !== null) this._put(p.slots[p.next.to], cv);
            if (still) p.next.still = true;
            return;
        }
        if (!p.next && p.key === key) {
            if (key !== null) this._put(p.slots[p.cur], cv);
            if (still && p.cur >= 0) p.slots[p.cur].rest();
            return;
        }
        // A step replaced before it was ever shown gives its place up.
        const to = key === null ? -1 : p.next && p.next.to >= 0 ? p.next.to : p.cur === 0 ? 1 : 0;
        if (key === null && p.next && p.next.to >= 0) p.slots[p.next.to].hide();
        if (to >= 0) {
            const s = p.slots[to];
            if (s.leaving) { s.leaving = false; s.hide(); }
            this._put(s, cv);
            s.show(true);
        }
        p.next = p.cur < 0 && to < 0 ? null : { key, to, at: now, still };
    }
    // The new panel in, the old one out, together.
    _swap(p, still, now) {
        const { key, to } = p.next, out = p.now, into = to < 0 ? null : p.slots[to];
        p.next = null;
        p.key = key;
        p.cur = to;
        const base = p === this.first ? 3 : 1;
        if (into) into.order(base + 1);
        if (out) out.order(base);
        if (still) {
            if (out) { out.leaving = false; out.hide(); }
            if (into) into.set('u_alpha', this.held || this.resuming ? 0 : 1);
            return;
        }
        if (into) {
            into.play('u_alpha', [[0, 0], [PANEL_MS, 1]], now);
            into.play('translate', [[0, FROM.x * p.scale, FROM.y * p.scale, 0], [PANEL_MS, 0, 0, 0]], now);
            into.play('scale', [[0, FROM.scale, FROM.scale, 1], [PANEL_MS, 1, 1, 1]], now);
        }
        if (out) {
            out.leaving = true;
            const m = p.moves;
            if (m) {
                out.play('translate', [[0].concat(out.value('translate', now)), [PANEL_MS, m.x * p.scale, m.y * p.scale, 0]], now);
                out.play('scale', [[0].concat(out.value('scale', now)), [PANEL_MS, m.scale, m.scale, 1]], now);
            }
            out.fade(0, PANEL_MS, now);
        }
    }
    // What waited for its layer to be on the display. Both panels go
    // together: the old second one lands where the new first one comes in.
    _start(now) {
        if (!this.sheet || this.held) return;
        const pairs = [this.first, this.second].filter((p) => p.next);
        const ready = (p) => { const n = p.next, s = n.to < 0 ? null : p.slots[n.to];
            return !(s && this._stale(s)) && (n.still || this.granted && (!s || s.shown)); };
        if (pairs.length && pairs.every(ready)) for (const p of pairs) this._swap(p, p.next.still, now);
        const job = this.job;
        if (job && !this._stale(this.row)) {
            this.job = null;
            this._lanes(job.row, job.lanes, now, job.still, job.motionless);
        }
        if (this.resuming && !this.job && !pairs.some((p) => p.next)) {
            const up = [this.first.now, this.second.now, this.rowOn && !this.row.waiting ? this.row : null].filter(Boolean);
            if (!up.some((s) => this._stale(s))) {
                this.resuming = false;
                for (const s of up) { s.blank = false; s.set('u_alpha', 1); }
            }
        }
        if (this.granted) {
            if (this.rowOn && this.row.waiting && this.row.shown) {
                this.row.waiting = false;
                this.row.fade(1, ROW_IN, now);
                if (this.dart) this._slide(now);
            }
        }
        for (const s of [this.left, this.right, this.distance]) if (s.waiting && (s.shown || s.atOnce) && !this._stale(s)) {
            s.waiting = false;
            if (s.atOnce) s.set('u_alpha', 1); else s.fade(1, BEND_MS, now);
            s.atOnce = false;
        }
        this._stall(now);
    }
    // Whether the pixels of a layer's cell still wait to be sent.
    _stale(s) { return !!this.client.queued && this.client.queued(this.sheet, s.cell); }
    // A panel of an older step: off, its place free, the new one to come.
    _outdated(p) {
        const s = p.now;
        if (!s || !p.next) return;
        s.leaving = false;
        s.hide();
        p.cur = -1;
        p.key = null;
    }
    // Whatever waited too long for its pixels shows nothing until they are
    // sent; then it is back at once.
    _stall(now) {
        for (const s of this.layers) {
            if (!this._stale(s)) {
                s.staleAt = null;
                if (!s.blank) continue;
                s.blank = false;
                const current = s === this.row ? this.rowOn && !this.job && !this.resuming :
                    s === this.first.now || s === this.second.now ? !this.resuming : s === this.left || s === this.right || s === this.distance;
                if (current && s.on && !s.leaving && !s.waiting) s.set('u_alpha', 1);
            } else if (s.staleAt === null) s.staleAt = now;
            else if (now - s.staleAt > STALL_MS && !s.blank) {
                s.blank = true;
                s.rest();
                s.set('u_alpha', 0);
            }
        }
        // Both panels change together, so both old ones go.
        const pairs = [this.first, this.second];
        if (pairs.some((p) => p.next && p.next.to >= 0 && p.slots[p.next.to].blank)) for (const p of pairs) this._outdated(p);
    }
    // The socket has room again: what waited for its pixels goes on.
    drained(now) { this._start(now); }
    _late(now) {
        // The app stood still: the display's word may be waiting unread.
        const gap = this.lateAt !== null && now - this.lateAt >= GAP_MS;
        this.lateAt = now;
        for (const p of [this.first, this.second])
            if (p.next && p.next.to >= 0) {
                // Counted from the grant: before it nothing is on the display.
                if (gap || !this.granted || this._stale(p.slots[p.next.to])) p.next.at = now;
                else if (now - p.next.at > LATE_MS) return this.fail('a panel was not shown in ' + LATE_MS + ' ms');
            }
    }
    // The row's one cell: its new pixels first, then what goes with them
    // (the arrow's place, the fade), or none of it yet.
    _row(row, lanes, now, still, motionless) {
        const waited = this.job;
        this.job = null;
        if (row) {
            this._put(this.row, row);
            if (this._stale(this.row)) {
                this.job = { row, lanes, still: still || !!waited && waited.still, motionless };
                return;
            }
        } else if (waited && this.row.on) { this.row.leaving = false; still = true; }
        this._lanes(row, lanes, now, still || !!waited && waited.still, motionless);
    }
    _lanes(row, lanes, now, still, motionless) {
        const s = this.row;
        if (!row) {
            if (!this.rowOn) return;
            this.rowOn = false;
            this.rowNow = null;
            this.dart = null;
            if (still || s.waiting) { s.waiting = false; return s.hide(); }
            s.leaving = true;
            s.fade(0, ROW_OUT, now);
            return;
        }
        const first = !this.rowOn, before = this.rowNow;
        this.rowOn = true;
        this.rowNow = row;
        if (first) {
            // Back while it fades out: from where it is.
            const again = s.leaving && s.shown;
            s.leaving = false;
            s.show(true);
            if (still) { s.waiting = false; s.set('u_alpha', this.resuming ? 0 : 1); } else if (again) s.fade(1, ROW_IN, now);
            else s.waiting = true;
        } else if (still) { s.waiting = false; s.set('u_alpha', this.held || this.resuming ? 0 : 1); }
        this._arrow(row, lanes, before, now, still, motionless);
    }
    // The own-lane arrow, and the copy that runs to the lane to take.
    _arrow(row, lanes, before, now, still, motionless) {
        const s = this.row, own = lanes && Number.isInteger(lanes.ccp) ? G65.ccpAt(row, lanes.ccp) : null;
        if (own === null) {
            this.dart = null;
            s.set('u_on', 0);
            s.set('ghost_a', 0);
            s._stop('ghost_x');
            return;
        }
        const x = Math.trunc(own), aim = ccpTarget(lanes), goal = aim === null || aim === lanes.ccp ? null : G65.ccpAt(row, aim);
        const d = this.dart, y = G65.LANE.ccpTop;
        if (!d) {
            this.dart = { x, goal: undefined, sliding: false };
            s.set('u_x', x);
            s.set('u_on', 1);
            if (still) s.set('u_y', y);
            else {
                s.set('u_y', y + G65.LANE.ccp[1]);
                if (!s.waiting) this._slide(now);
            }
        } else if (d.x !== x) {
            const same = before && before.count === row.count && before.x0 === row.x0 && before.from === row.from;
            if (still || !same) s.set('u_x', x);
            else s.play('u_x', between(s.value('u_x', now)[0], x, GLIDE_MS), now);
            d.x = x;
        } else if (still) { s.rest(); s.set('u_y', y); }
        const key = goal === null || motionless ? null : own + '>' + goal;
        if (this.dart.goal === key) return;
        this.dart.goal = key;
        if (key === null) { s.set('ghost_a', 0); s._stop('ghost_x'); return; }
        const t = s.tracks.get('ghost_a'), keys = ghostKeys(own, goal, t ? (now - t.at + t.phase) % GHOST_MS : 0);
        const phase = t ? (now - t.at + t.phase) % GHOST_MS : 0;
        s.play('ghost_x', keys.map((k) => [k[0], k[1]]), now, true);
        s.play('ghost_a', keys.map((k) => [k[0], k[2]]), now, true);
        s.tracks.get('ghost_a').phase = phase;
    }
    _slide(now) {
        const y = G65.LANE.ccpTop, s = this.row;
        s.play('u_y', between(y + G65.LANE.ccp[1], y, SLIDE_MS, SLIDE_DELAY), now);
    }
    // The bend ahead: { side, raster (85 x 35 RGBA), key, number, unit },
    // or null. text(cv, number, unit): draws the distance.
    chevrons(bend, now, still, text) {
        if (!this.sheet) { if (!bend) return; this._make(); }
        for (const s of [this.left, this.right]) {
            const mine = !!bend && bend.side === s.name;
            if (mine && this.bendKey !== bend.key) {
                this.bendKey = bend.key;
                const cv = new Canvas(CHEVRON.w, CHEVRON.h);
                G65.blur(cv, BEND, BEND, 85, 35, G65.BLUR.chevrons, 1, G65.BLACK_STOPS);
                cv.blit({ w: 85, h: 35, d: bend.raster }, BEND, BEND);
                this.client.patch(this.sheet, s.cell, G65.bytes(cv));
            }
            this._presence(s, mine, now, still);
        }
        const label = bend && bend.number && bend.unit ? bend.number + ' ' + bend.unit : null;
        if (label !== null && label !== this.distKey) {
            const cv = new Canvas(DISTANCE.w, DISTANCE.h);
            text(cv, bend.number, bend.unit);
            this.client.patch(this.sheet, CELL.distance, G65.bytes(cv));
            this.distKey = label;
        }
        this._presence(this.distance, label !== null, now, still);
        if (!bend) this.bendKey = null;
        this._start(now);
    }
    _presence(s, on, now, still) {
        const is = s.on && !s.leaving;
        const stale = on && this._stale(s);
        if (on === is) { if (still && on && !s.blank) { if (stale && s.waiting) s.atOnce = true; else { s.waiting = false; s.set('u_alpha', 1); } } return; }
        if (on) {
            const again = s.leaving && s.shown;
            s.leaving = false;
            s.show(true);
            if (stale) { s.waiting = true; s.atOnce = still; } else if (still) s.set('u_alpha', 1); else if (again) s.fade(1, BEND_MS, now); else s.waiting = true;
        } else if (still || s.waiting) { s.waiting = false; s.hide(); }
        else { s.leaving = true; s.fade(0, BEND_MS, now); }
    }
    tick(now) {
        this._healthy(now);
        for (const s of this.layers) s.tick(now);
        this._start(now);
    }
    // When it failed, and a minute made again without another: starts over.
    _healthy(now) {
        if (!this.fails) return;
        if (this.failedAt === null) this.failedAt = now;
        if (!this.failed && now - this.failedAt >= HEALTHY_MS) this.fails = 0;
    }
    // Failed: able again after a while. Asked only where the picture
    // changes anyway (a new step, or none shown), so that the image on the
    // display never blinks for it.
    again(now) {
        if (!this.failed || this.failedAt === null || this.fails >= FAIL_TRIES || now - this.failedAt < AGAIN_MS * this.fails) return;
        this.failed = null;
        this.failedAt = now;
        this.log.warn('2D overlays made again (' + this.fails + ' of ' + FAIL_TRIES + ')');
    }
    // The first panel is on the display and not transparent.
    get visible() { const s = this.first && this.first.now; return !!(s && !this.held && !this.resuming && !s.blank && s.shown); }
    get lanesShown() { return this.rowOn && !this.held && !this.resuming && !this.row.blank && this.row.shown; }
    // Something is up or still leaving.
    get active() { return this.layers.some((s) => s.on); }
}
module.exports = { Overlay, SHEET, CELL, FIRST, SECOND, LEFT, RIGHT, DIST, FS, ROW_FS, ease, ghostAt, ghostKeys, valueAt,
    PANEL_MS, ROW_IN, ROW_OUT, BEND_MS, SLIDE_MS, SLIDE_DELAY, GLIDE_MS, GHOST_MS, LATE_MS, REST_MS };
