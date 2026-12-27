// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 dock row: the speed with its unit, the set speed with its
// function's icon, the speed limit, in the G65's dock band (G65 y 190..240,
// slot y 236..286), right above KOMBI's own speed, which it neither covers
// nor touches. Off by default (setting dockRow).
//
// One mesh layer with a part for each element, all from one coverage atlas
// (hud/dock030.bin, tools/bake-dock.py). A new value is a uniform or two,
// and everything that moves is a renderer animation: nothing is sent per
// frame. A mesh layer of ours is under the renderer's 3D lease, so if the
// app stalls the numbers are gone within 1200 ms; without that lease in the
// renderer the row is not drawn at all.
//
// Fades follow the G65 only where the car says that something ends. A value
// that is unknown or old is cut at once, whatever is playing.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { Adapter } = require('./scene3d/adapter');
const { sample } = require('./scene3d/anim');
const { token } = require('./tokens030');
const { G65_FRAME } = require('./frame030');

const FILE = path.join(__dirname, 'hud/dock030.bin');
const DIGEST = 'cdacd70fa71a6ae0727b5b840267ca0319e8bb321c2afe6b70e72ec01e8aa4b5';
const DP = 390 / 160;
// The layer: the part of the band the row can reach (sign to unit).
const ROW = { x: G65_FRAME.x + 180, y: G65_FRAME.y + 190, w: 340, h: 50 };
const X = (g65) => g65 - 180, MID = 25;
// G65 x: the speed's centre, the unit's start, the right edge of the set
// speed's box, and of the sign without and with that box.
const AT = { speed: X(400), unit: X(458), set: X(341), sign: X(335), signBeside: X(236) };
const SIGN = 46, ICON = 32, RETRY_MS = 5000, FAIL_TRIES = 3;
// In dp: a leading and a trailing 1, and the gap between digits.
const DIGITS = { speed: [1.3, -0.4, 0.7], set: [1.8, -0.4, 0.325], sign: [0.5, 0, 0.5] };
const PART = { speed: 1, unit: 2, icon: 3, gauge: 4, set: 5, disc: 6, sign: 7 };
const COLOUR = { content: token('textcolors_content'), unit: token('textcolors_unit'), active: token('global_fn_green'),
    standby: token('global_sli_grey'), black: [0, 0, 0, 255] };

// CSS-like cubic Bezier y(x).
function bezier(x1, y1, x2, y2) {
    const at = (a, b, t) => 3 * a * t * (1 - t) * (1 - t) + 3 * b * t * t * (1 - t) + t * t * t;
    return (x) => {
        if (x <= 0) return 0;
        if (x >= 1) return 1;
        let lo = 0, hi = 1;
        for (let i = 0; i < 24; ++i) {
            const m = (lo + hi) / 2;
            if (at(x1, x2, m) < x) lo = m; else hi = m;
        }
        return at(y1, y2, (lo + hi) / 2);
    };
}
const EASY = bezier(0.3, 0, 0.5, 1);
// Out in `out` ms, `rest` ms there, back in `back` ms: u_move (x, y, scale).
function nudge(to, out, rest, back) {
    const home = [0, 0, 1, 0], keys = [], mix = (a, b, e) => a.map((v, i) => v + (b[i] - v) * e);
    for (let i = 0; i <= 5; ++i) keys.push([out * i / 5].concat(mix(home, to, EASY(i / 5))));
    for (let i = 0; i <= 12; ++i) keys.push([out + rest + back * i / 12].concat(mix(to, home, EASY(i / 12))));
    return keys;
}
const MOVES = { increase: nudge([0, -6, 1, 0], 50, 50, 300), decrease: nudge([0, 6, 1, 0], 50, 50, 300),
    change: nudge([0, 0, 0.9, 0], 100, 100, 250) };
// The gauge: u_gauge (arc's start, its length, needle, needle's opacity),
// degrees clockwise. GAUGE_AT after ACC became active, 36 frames.
const GAUGE_AT = 633, FRAME = 1000 / 60, GAUGE_END = GAUGE_AT + 36 * FRAME;
const GAUGE = (() => {
    const arc = bezier(0.068, 0.445, 0.21, 0.999), needle = bezier(0.094, 0.677, 0.403, 1.011), keys = [[0, -275, 0, -135, 0]];
    for (let f = 0; f <= 36; f += 2)
        keys.push([GAUGE_AT + f * FRAME, -90 - 185 + 50 * Math.min(1, f / 30), 270 * arc(f / 36), -135 + 135 * needle(f / 38), Math.min(1, f / 10)]);
    keys.push([GAUGE_END + 1, -225, 270, 0, 0]);
    return keys;
})();
const FADE = { out: (a) => [[0, a], [500, 0]], sign: (a) => [[0, a], [500, 1]], acc: (a) => [[0, a], [467, a], [1066, 1]] };

const HEAD = 'const vec2 SIZE = vec2(' + ROW.w + '.0, ' + ROW.h + '.0);\n';
const PLACE = '    gl_Position = vec4(p.x / SIZE.x * 2.0 - 1.0, 1.0 - p.y / SIZE.y * 2.0, 0.0, 1.0);\n';
// Up to three cells of the atlas: u_cell (x, atlas x, width) each, u_row
// (y, height, atlas y), moved and scaled about u_pivot by u_move.
const TEXT_VS = HEAD + `uniform vec4 u_cell[3];
uniform vec4 u_row;
uniform vec4 u_move;
uniform vec2 u_pivot;
uniform vec2 u_atlasSize;
out vec2 v_uv;
void main() {
    vec4 d = u_cell[int(A_POS.z + 0.5)];
    vec2 p = vec2(d.x + A_POS.x * d.z, u_row.x + A_POS.y * u_row.y);
    p = u_pivot + (p - u_pivot) * u_move.z + u_move.xy;
    v_uv = (vec2(d.y, u_row.z) + A_POS.xy * vec2(d.z, u_row.y)) / u_atlasSize;
` + PLACE + '}\n';
const TEXT_FS = `uniform sampler2D u_atlas;
uniform vec4 u_colour;
uniform float u_alpha;
uniform float u_show;
in vec2 v_uv;
out vec4 o_colour;
void main() {
    float a = texture(u_atlas, v_uv).r * u_colour.a * u_alpha * u_show;
    o_colour = vec4(u_colour.rgb * a, a);
}
`;
const BOX_VS = HEAD + `uniform vec4 u_box;
out vec2 v_uv;
void main() {
    v_uv = A_POS.xy;
    vec2 p = u_box.xy + A_POS.xy * u_box.zw;
` + PLACE + '}\n';
// In the icon's own 72 units: an arc of radius 22.57 and width 2.8 about
// (35.87, 40.03), a needle turning about (36, 36).
const GAUGE_FS = `uniform vec4 u_gauge;
uniform vec4 u_colour;
uniform float u_alpha;
in vec2 v_uv;
out vec4 o_colour;
const float PX = 72.0 / ${ICON}.0;
float cover(float d) { return clamp(d / PX + 0.5, 0.0, 1.0); }
void main() {
    vec2 p = v_uv * 72.0, q = p - vec2(35.87, 40.03);
    float r = length(q);
    float a = mod(degrees(atan(q.y, q.x)) - u_gauge.x, 360.0);
    float arc = u_gauge.y <= 0.0 ? 0.0 : cover(1.4 - abs(r - 22.57)) * cover(radians(min(a, u_gauge.y - a)) * r);
    float t = radians(u_gauge.z), c = cos(t), s = sin(t);
    vec2 n = p - vec2(36.0);
    n = vec2(c * n.x + s * n.y, c * n.y - s * n.x) + vec2(36.0);
    vec2 from = vec2(24.69, 28.69), along = vec2(36.0, 40.0) - from;
    float needle = cover(1.42 - distance(n, from + along * clamp(dot(n - from, along) / dot(along, along), 0.0, 1.0)));
    float k = max(arc, needle * u_gauge.w) * u_colour.a * u_alpha;
    o_colour = vec4(u_colour.rgb * k, k);
}
`;
// In the sign's own 78 units: white to 39, red from 31 to 36.
const DISC_FS = `uniform float u_alpha;
in vec2 v_uv;
out vec4 o_colour;
const float PX = 78.0 / ${SIGN}.0;
float cover(float d) { return clamp(d / PX + 0.5, 0.0, 1.0); }
void main() {
    float r = length(v_uv * 78.0 - vec2(39.0));
    vec3 c = mix(vec3(1.0), vec3(1.0, 0.0, 0.0), cover(r - 31.0) * cover(36.0 - r));
    float a = cover(39.0 - r) * u_alpha;
    o_colour = vec4(c * a, a);
}
`;
// Premultiplied, no depth.
const STATE = { depthFunc: 'Disabled', cull: 'Disabled', blending: { srcColor: 'One', dstColor: 'OneMinusSrcAlpha', srcAlpha: 'One',
    dstAlpha: 'OneMinusSrcAlpha', opColor: 'Add', opAlpha: 'Add' } };

function quads(n) {
    const data = new Float32Array(n * 12), indices = new Uint16Array(n * 6);
    for (let i = 0; i < n; ++i) {
        data.set([0, 0, i, 1, 0, i, 1, 1, i, 0, 1, i], i * 12);
        indices.set([0, 1, 2, 0, 2, 3].map((k) => i * 4 + k), i * 6);
    }
    return { vertices: n * 4, indices, attrs: { Position: { comps: 3, data } } };
}
let pack = null;
function load() {
    if (pack) return pack;
    const buf = fs.readFileSync(FILE);
    if (crypto.createHash('sha256').update(buf).digest('hex') !== DIGEST) throw new Error('Invalid dock row artwork');
    const n = buf.readUInt32LE(8), head = JSON.parse(buf.toString('utf8', 12, 12 + n));
    return (pack = Object.assign(head, { pixels: zlib.inflateSync(buf.slice(12 + n)) }));
}
// A number set in a face: its width, and cells from x 0.
function digits(name, value) {
    const f = load().faces[name], s = String(value), [first, last, gap] = DIGITS[name].map((v) => v * DP), cells = [];
    for (let i = 0; i < s.length; ++i) {
        const c = f.cells[+s[i]], one = s.length > 1 && s[i] === '1';
        const move = !one ? 0 : i === 0 ? first : i === s.length - 1 ? last : 0;
        cells.push([i * (f.advance + gap) + move + c[2], c[0], c[1]]);
    }
    return { width: s.length * f.advance + (s.length - 1) * gap, cells };
}
// How a set speed changes on the G65: by the driver up or down, or by the
// car. The car's own trigger is not on 030, so it is taken from the number
// and from whether the limit assistant sets it.
function moveOf(from, to) {
    if (!from || from.value === to.value || from.icon !== to.icon) return null;
    return to.auto ? 'change' : to.value > from.value ? 'increase' : 'decrease';
}

class DockRow {
    constructor(client, log, event) {
        this.client = client;
        this.log = log;
        this.event = event || (() => {});
        this.adapter = new Adapter(client, log, 'dock');
        this.off = null;
        this.fails = 0;
        this.retryAt = 0;
        this.lapsed = false;
        this._reset();
        if (typeof client.on !== 'function') return;
        client.on('dock_layer', (ref, state) => {
            if (!this.layer || ref !== this.layer.ref) return;
            const was = this.accepted;
            this.accepted = state === 'shown';
            if (this.accepted && !was) this.event('shown');
        });
        client.on('dock_refused', (op, ref, reason) => this.fail('the renderer refused ' + op + ': ' + reason, 'refused'));
        client.on('scene_expired', () => { if (this.layer && !client.keep) this.lapsed = true; });
    }
    _reset() {
        this.layer = null;
        this.accepted = false;
        this.sent = Object.create(null);
        this.fades = Object.create(null);
        this.speed = this.set = this.sign = null;
        this.position = 'none';
    }
    ready() {
        this.off = null;
        this.fails = 0;
        this.retryAt = 0;
        this.lapsed = false;
    }
    disconnected() {
        this.lapsed = false;
        this.adapter.reset();
        this._reset();
    }
    // Only the row stops: made again after a while, and after FAIL_TRIES
    // failures not until the renderer connects again.
    fail(why, name) {
        if (this.off) return;
        this.off = why;
        this.offAt = null;
        this.fails++;
        this.log.warn('dock row off: ' + why);
        this.event(name || 'error');
        this.drop();
    }
    drop() {
        if (!this.layer) return;
        this.adapter.dropAll();
        this._reset();
    }
    // Before the 3D scene answers a lapsed lease: an older renderer shows
    // again what it hid, and an old speed must not come back. One that takes
    // updates through the lapse (client.keep) keeps the row: the answer
    // follows this tick's speed.
    settle() {
        if (!this.lapsed) return;
        this.lapsed = false;
        this.event('lapsed');
        this.drop();
    }
    // What the renderer lacks for the row, or ''.
    unable() {
        if (this.off) return 'left out by the renderer';
        return this.client.g65Frame && this.client.lease > 0 && !this.adapter.missing().length ? '' : 'not with this renderer';
    }
    // i: { active (the projection draws, and the row is wanted), view
    // (dockdata030.js), motion }.
    frame(i, now) {
        try {
            this._frame(i, now);
        } catch (e) {
            this.fail('error: ' + (e && e.message || e));
        }
    }
    _frame(i, now) {
        if (this.off && this.fails < FAIL_TRIES) {
            if (this.offAt === null) this.offAt = now;
            else if (now - this.offAt >= RETRY_MS * this.fails) this.off = null;
        }
        if (this.adapter.lost) {
            this.log.warn('dock row dropped: the renderer is not taking writes');
            this.retryAt = now + RETRY_MS;
            this.drop();
        }
        if (!i.active || this.unable()) return this.drop();
        // A lapsed lease not yet answered: every update would be refused.
        if (!this.client.keep && this.client.expiredEpoch !== null && this.client.expiredEpoch !== undefined) return;
        const v = i.view, shows = !!(v.speed || (v.cruise && v.cruise.state !== 'none') || (v.limit && !v.limit.none));
        if (!this.layer) {
            if (!shows || now < this.retryAt) return;
            this._build();
        }
        this._speed(v.speed);
        this._cruise(v.cruise, i.motion, now);
        this._limit(v.limit, i.motion, now);
        this.adapter.tick(now);
        const drawn = shows || Object.keys(this.fades).some((k) => this._alpha(k, now) > 0);
        this._send('visible', drawn ? 1 : 0, () => this.adapter.setLayer(this.layer.ref, { visible: drawn ? 1 : 0 }));
    }
    _build() {
        const a = this.adapter, art = load();
        a.reset();
        const atlas = a.asset({ format: 'r8', w: art.atlas[0], h: art.atlas[1], sampling: 'bilinear' }, art.pixels);
        const l = this.layer = a.mesh(Object.assign({ class: 'content', z: 10, visible: 0 }, ROW));
        this.alpha = { set: a.value('float', [0]), sign: a.value('float', [0]) };
        for (const name of ['speed', 'unit', 'icon', 'gauge', 'set', 'disc', 'sign']) {
            const no = PART[name], box = name === 'gauge' || name === 'disc';
            a.part(l, no, { vs: box ? BOX_VS : TEXT_VS, fs: name === 'gauge' ? GAUGE_FS : name === 'disc' ? DISC_FS : TEXT_FS, state: STATE });
            if (box) a.uniform(l, no, 'u_box', null, [0, 0, 0, 0]);
            else {
                a.uniform(l, no, 'u_atlasSize', null, art.atlas);
                a.uniform(l, no, 'u_cell', 'vec4', [0]);
                a.uniform(l, no, 'u_move', null, [0, 0, 1, 0]);
                a.uniform(l, no, 'u_pivot', null, [0, 0]);
                a.uniform(l, no, 'u_show', null, 1);
                a.bind(l.ref, no, 'u_atlas', atlas);
            }
            if (name === 'gauge') a.uniform(l, no, 'u_gauge', null, [0, 0, 0, 0]);
            if (name === 'speed' || name === 'unit') a.uniform(l, no, 'u_alpha', null, 1);
            else a.link(l, no, 'u_alpha', this.alpha[name === 'disc' || name === 'sign' ? 'sign' : 'set']);
            a.geometry(l, no, quads(box || name === 'unit' || name === 'icon' ? 1 : 3));
        }
        this.event('built');
    }
    // Sent only when it differs from what the renderer has.
    _send(key, value, send) {
        const text = JSON.stringify(value);
        if (this.sent[key] === text) return;
        this.sent[key] = text;
        send();
    }
    _uniform(part, name, type, v) {
        this._send(part + '.' + name, v, () => this.adapter.uniform(this.layer, PART[part], name, type, v));
    }
    // A number: its cells from x, on the baseline of a line centred on mid.
    // null: no cells, so nothing.
    _digits(part, value, x, mid) {
        const f = load().faces[part], d = value === null ? { cells: [] } : digits(part, value), cells = [];
        for (const c of d.cells) cells.push(Math.round(x + c[0]), c[1], c[2], 0);
        while (cells.length < 12) cells.push(0);
        this._uniform(part, 'u_row', null, [Math.round(mid + f.mid) - f.up, f.h, f.y, 0]);
        this._uniform(part, 'u_cell', 'vec4', cells);
    }
    _cell(part, cell) {
        this._uniform(part, 'u_row', null, cell ? [cell[1], cell[4], cell[2], 0] : [0, 0, 0, 0]);
        this._uniform(part, 'u_cell', 'vec4', cell ? [cell[0], cell[3], cell[5], 0, 0, 0, 0, 0, 0, 0, 0, 0] : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    }
    _colour(part, c) { this._uniform(part, 'u_colour', null, c.map((x) => +(x / 255).toFixed(4))); }
    // The opacity a group has now, and its next keys.
    _alpha(group, now) { const f = this.fades[group]; return f ? sample(f.keys, now - f.at)[0] : 0; }
    _fade(group, keys, now) {
        this.fades[group] = { keys, at: now };
        this.adapter.animate(this.alpha[group], 1, keys);
    }
    _speed(s) {
        this._colour('speed', COLOUR.content);
        this._colour('unit', COLOUR.unit);
        const y = MID - DP;
        if (!s) this._digits('speed', null, 0, y);
        else this._digits('speed', s.value, AT.speed - digits('speed', s.value).width / 2, y);
        const w = s && load().words[s.unit];
        // Its box has 3 px of padding on top: half of it down.
        this._cell('unit', w ? [AT.unit + w[4], Math.round(MID + 1.5 + w[6]) - w[5], w[1], w[0], w[3], w[2]] : null);
        this.speed = s;
    }
    _cruise(c, moving, now) {
        const position = !c || c.state === 'none' ? 'none' : c.state, was = this.position;
        if (position === 'none') {
            const a = this._alpha('set', now);
            if (!c || !moving) { if (a > 0 || was !== 'none') this._cut('set', now); }
            else if (was !== 'none') this._fade('set', FADE.out(a), now);
            this.position = position;
            // An old number is no start for the next one's move.
            this.set = null;
            return;
        }
        const width = digits('set', c.value).width, x = AT.set - width, icon = x - ICON, colour = COLOUR[c.state];
        this._digits('set', c.value, x, MID);
        this._uniform('set', 'u_pivot', null, [Math.round(x + width / 2), MID]);
        const from = load().icons[c.icon], ix = Math.round(icon), iy = MID - ICON / 2 + 1;
        this._cell('icon', [ix, iy, from[1], from[0], ICON, ICON]);
        for (const part of ['set', 'icon', 'gauge']) this._colour(part, colour);
        this._uniform('gauge', 'u_box', null, c.icon === 'acc' ? [ix, iy, ICON, ICON] : [0, 0, 0, 0]);
        const starts = position === 'active' && was !== 'active', a = this._alpha('set', now);
        if (starts && was === 'none' && moving) this._fade('set', FADE.acc(a), now);
        else if (was === 'none' || (!moving && a < 1)) this._fade('set', [[0, 1]], now);
        // The gauge plays as ACC becomes active; the still one stays until
        // it starts if it was there, and is back when it has played.
        if (starts && c.icon === 'acc' && moving) {
            this._gauge(GAUGE, [[0, was === 'none' ? 0 : 1], [GAUGE_AT, was === 'none' ? 0 : 1], [GAUGE_AT + 1, 0], [GAUGE_END, 0], [GAUGE_END + 1, 1]]);
        } else if (position !== was || c.icon !== (this.set && this.set.icon) || !moving) this._still();
        const move = moving && was !== 'none' ? moveOf(this.set, c) : null;
        if (move) this.adapter.animateUniform(this.layer, PART.set, 'u_move', MOVES[move]);
        this.position = position;
        this.set = c;
    }
    _gauge(gauge, still) {
        this.adapter.animateUniform(this.layer, PART.gauge, 'u_gauge', gauge);
        this.adapter.animateUniform(this.layer, PART.icon, 'u_show', still);
    }
    _still() { this._gauge([[0, 0, 0, 0, 0]], [[0, 1]]); }
    _limit(s, moving, now) {
        const a = this._alpha('sign', now), on = s && !s.none;
        const right = this.position === 'none' ? AT.sign : AT.signBeside;
        if (on) this.shown = s.value;
        if (on || a > 0) {
            const w = digits('sign', this.shown).width, x = right - SIGN, y = ROW.h - SIGN;
            this._uniform('disc', 'u_box', null, [x, y, SIGN, SIGN]);
            this._colour('sign', COLOUR.black);
            // The G65 sets a number that starts with a 1 one dp to the left.
            this._digits('sign', this.shown, x + (SIGN - w) / 2 - (String(this.shown)[0] === '1' ? DP : 0), y + SIGN / 2);
        }
        if (on && !this.sign) this._fade('sign', moving ? FADE.sign(a) : [[0, 1]], now);
        else if (!s || (!on && !moving)) { if (a > 0 || this.sign) this._cut('sign', now); }
        else if (!on && this.sign) this._fade('sign', FADE.out(a), now);
        this.sign = on ? s : null;
    }
    // Gone at once: the opacity, and the number itself.
    _cut(group, now) {
        this._fade(group, [[0, 0]], now);
        this._digits(group, null, 0, MID);
        if (group === 'set') this._still();
    }
}
module.exports = { DockRow, ROW, AT, PART, MOVES, GAUGE, GAUGE_AT, GAUGE_END, FADE, digits, moveOf, bezier };
