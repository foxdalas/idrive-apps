// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The ACC distance carpet (scene-spec Part F §2.2–2.5, Part D R337) and
// the go request over it (§2.7, R340),
// our own logic and GLSL.
//
// The carpet runs along the ego lane's centre line from the ego to its
// length L. Its geometry is the centre line up to the longest length it
// may take; L itself is u_Distance, which the renderer grows at 14 ms a
// metre (no restart within 3 m), and the opacity fades over 500 ms.
const glsl = require('./glsl');
const anim = require('./anim');
const spline = require('./spline');
const tokens = require('./tokens');
const { lsaActive } = require('./state030');

const CFG = { width: 2.3, brightness: 1, visibleOpacity: 0.5, fadeMs: 500, growMsPerM: 14, tolerance: 3,
    defaultLength: 20, maxDistance: 70, fadeMin: 5, fadeMax: 10, lsaActive: 70, lsaActiveReduced: 30,
    lsaStandby: 20, lsaStandbyReduced: 15, warningLength: 20, defaultTarget: 20, ramp: 2, aa: 0.1,
    goWidth: 4.4, goFade: 0.05, goMs: 1500 };
const GEOMETRY = 160;   // longest carpet geometry (m): beyond the 70 m cap only for an ego-lane target
const SHOWN = ['HOO', 'ACTIVE', 'GO_REQUEST'];
const HIDDEN = ['UNKNOWN', 'OFF', 'STANDBY'];

function visible(kd) { return SHOWN.indexOf(kd) >= 0 || HIDDEN.indexOf(kd) < 0; }
// (colorizeActive, colorizeWarning) per KeepDistanceState (§2.3).
function colour(kd) {
    if (SHOWN.indexOf(kd) >= 0) return [1, 0];
    if (kd === 'TAKE_OVER_REQUEST' || kd === 'CP60_TAKE_OVER_REQUEST') return [0, 1];
    if (kd === 'CP60' || kd === 'CP60_TRACK_END') return [0, -1];
    return [0, 0];
}
// LSA length per side (§2.4 step 1).
function lsaLength(state, reduced) {
    switch (state) {
    case 'ACTIVE': case 'LANE_CHANGE_ACTIVE': case 'WARNING': return reduced ? CFG.lsaActiveReduced : CFG.lsaActive;
    case 'MISUSE': case 'STANDBY': return reduced ? CFG.lsaStandbyReduced : CFG.lsaStandby;
    default: return 0;
    }
}
// calculateAccLength (§2.4) on a straight centre line, so the heading
// limits never cut. i: { lateral, scene, mask, target: { x, egoLane } | null,
// stopLine: x | null }.
function length(i) {
    const reduced = i.scene === 'STATIC' || i.mask === 'REDUCED_MASK';
    const lat = i.lateral;
    const side = (cur, next, other) => {
        const own = Math.max(lsaLength(cur, reduced), lsaLength(next, reduced));
        const warn = next === 'WARNING' || (cur === 'WARNING' && next === 'INACTIVE');
        return warn && other > 0 ? other : own;
    };
    const rawL = Math.max(lsaLength(lat.left, reduced), lsaLength(lat.nextLeft, reduced));
    const rawR = Math.max(lsaLength(lat.right, reduced), lsaLength(lat.nextRight, reduced));
    let left = side(lat.left, lat.nextLeft, rawR), right = side(lat.right, lat.nextRight, rawL);
    let carpet, source = 'DEFAULT';
    if (lsaActive(lat)) {
        carpet = Math.max(left, right, CFG.defaultLength);
        left = Math.max(left, reduced ? CFG.lsaStandbyReduced : CFG.lsaStandby);
        right = Math.max(right, reduced ? CFG.lsaStandbyReduced : CFG.lsaStandby);
    } else carpet = CFG.defaultLength;
    const target = i.target || { x: CFG.defaultTarget, egoLane: false };
    const onEgo = target.egoLane && (i.scene === 'STATIC' || i.scene === 'DYNAMIC');
    if (onEgo || (left === 0 && right === 0)) carpet = target.x;
    else carpet = Math.min(carpet, target.x);
    if (i.scene === 'EMPTY') return { carpet: 0, left: 0, right: 0, source };
    if (i.scene === 'BASIC') { carpet = Math.min(carpet, CFG.warningLength); left = Math.min(left, CFG.warningLength); right = Math.min(right, CFG.warningLength); }
    if (i.stopLine !== null && i.stopLine !== undefined && i.stopLine < carpet) { carpet = i.stopLine; source = 'STOPLINE'; }
    if (!onEgo) carpet = Math.min(carpet, CFG.maxDistance);
    return { carpet: Math.max(0, carpet), left, right, source };
}
// Length-based fades (§2.5) as fractions of L.
function fades(L, source) {
    if (!(L > 0)) return [1, 1];
    const fadeIn = Math.min(1, Math.max(0, 10 / L));
    const out = source === 'STOPLINE' ? 0.01 : (CFG.fadeMin + (CFG.fadeMax - CFG.fadeMin) * Math.min(1, Math.max(0, (L - 15) / 5))) / L;
    return [fadeIn, out];
}

const CARPET_VS = glsl.CAMERA + glsl.POSE + glsl.BEZIER + glsl.CULL + `
uniform vec4 u_i0[50];
uniform vec4 u_i1[50];
uniform vec4 u_i2[50];   // segment length, accumulated length
uniform float u_TotalLength;
uniform float u_Width;
out float v_u;
out float v_v;
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    int i = gl_InstanceID;
    float t = A_POS.x + 0.5;
    vec3 a = vec3(u_i0[i].xy, 0.0).xzy, b = vec3(u_i0[i].zw, 0.0).xzy, c = vec3(u_i1[i].xy, 0.0).xzy, d = vec3(u_i1[i].zw, 0.0).xzy;
    vec3 p = bez(a, b, c, d, t);
    vec3 tg = dbez(a, b, c, d, t);
    vec2 n = side2(tg.xz);
    p.xz += n * A_POS.z * u_Width;
    v_u = (t * u_i2[i].x + u_i2[i].y) / max(u_TotalLength, 0.0001);
    v_v = A_POS.z + 0.5;
    gl_Position = g65Clip(roadToScene(p));
}
`;
const CARPET_FS = `
uniform float u_GlobalOpacity;
uniform vec4 u_ColorDefault;
uniform vec4 u_ColorActive;
uniform vec4 u_ColorWarning;
uniform vec3 u_colorize;   // active, warning
uniform float u_Ramp;
uniform float u_AA;
uniform float u_Brightness;
uniform float u_Distance;
uniform float u_Width;
uniform float u_TotalLength;
uniform float u_FadeIn;
uniform float u_FadeOut;
in float v_u;
in float v_v;
out vec4 o_color;
void main() {
    if (u_GlobalOpacity <= 0.01) discard;
    float aa = max(u_AA, 0.001) / max(u_Width / 2.0, 0.01);
    float border = smoothstep(1.0, 1.0 - aa / 2.0, abs(v_v)) * smoothstep(1.0, 1.0 - aa / 2.0, abs(1.0 - v_v));
    float fadeIn = clamp(v_u / max(u_FadeIn, 0.0001), 0.0, 1.0);
    float d = u_Distance / max(0.0001, max(u_Distance, u_TotalLength));
    float fade = (1.0 - smoothstep(d - max(u_FadeOut, 0.001), d, v_u)) * (1.0 - pow(1.0 - fadeIn, clamp(u_Ramp, 1.0, 10.0)));
    vec4 c = mix(mix(u_ColorDefault, u_ColorActive, u_colorize.x), u_ColorWarning, u_colorize.y);
    o_color = vec4(c.rgb * u_Brightness, c.a * u_GlobalOpacity * border * fade);
}
`;

// R340 (Part D): a wave running out along the carpet, one after another.
const GO_FS = `
uniform vec4 u_Color;
uniform float u_Brightness;
uniform float u_Distance;
uniform float u_TotalLength;
uniform float u_Width;
uniform float u_FadeIn;
uniform float u_Progress;
in float v_u;
in float v_v;
out vec4 o_color;
void main() {
    // Our geometry runs on past the length; the G65's ends there.
    float d = u_Distance / max(0.0001, max(u_Distance, u_TotalLength));
    if (v_u > d) discard;
    float p = fract(v_u * 0.5 / max(d, 0.00001) - clamp(0.7 * u_Progress, 0.0, 1.0));
    float wave = pow(p, 32.0) * (1.0 - smoothstep(0.995, 1.0, p));
    float inner = 0.35 * p;
    float side = u_Width / 3.5 * (1.0 - (abs(2.0 * v_v - 1.0) - inner) / (1.0 - inner));
    side = pow(clamp(side + 0.5, 0.0, 1.0), 1.85);
    float fadeIn = clamp(v_u / max(u_FadeIn, 0.0001), 0.0, 1.0);
    o_color = vec4(u_Color.rgb * u_Brightness, u_Color.a * wave * side * fadeIn);
}
`;

class Carpet {
    constructor(scene) {
        this.s = scene;
        this.dist = null;     // { to, start, ms, keys }
        this.opacity = null;  // { to, start, ms, keys }
        this.target = { on: false, L: 0, colour: [0, 0] };
        this.geometryKey = null;
    }
    build() {
        const s = this.s, a = s.adapter, el = s.pack.element('pivot_AccCarpet/carpet');
        this.layer = a.mesh({ canvas: s.canvasD, class: 'content', z: 220 });
        a.part(this.layer, 1, { vs: CARPET_VS, fs: CARPET_FS, state: el.state, instances: 50, use: { Position: 'xyz' } });
        a.link(this.layer, 1, 'u_cam', s.camVal);
        a.link(this.layer, 1, 'u_pose', s.poseVal);
        const tok = (p) => tokens.token(s.pack, p);
        const u = { u_ColorDefault: tok('Surface.Scene.ADASInactive.main'), u_ColorActive: tok('Surface.Scene.ADAS.main'),
            u_ColorWarning: tok('Surface.Scene.ADASWarningAcute.main'), u_Ramp: [CFG.ramp], u_AA: [CFG.aa],
            u_Brightness: [CFG.brightness], u_Width: [CFG.width] };
        for (const n of Object.keys(u)) a.uniform(this.layer, 1, n, u[n].length === 4 ? 'vec4' : null, u[n]);
        a.geometry(this.layer, 1, s.pack.mesh(el.mesh));
        // The go request (§2.7), under the carpet and on its geometry.
        const ge = s.pack.element('pivot_AccGoRequest/subPlan');
        this.goLayer = a.mesh({ canvas: s.canvasD, class: 'content', z: 210 });
        a.part(this.goLayer, 1, { vs: CARPET_VS, fs: GO_FS, state: ge.state, instances: 50, use: { Position: 'xyz' } });
        a.link(this.goLayer, 1, 'u_cam', s.camVal);
        a.link(this.goLayer, 1, 'u_pose', s.poseVal);
        a.uniform(this.goLayer, 1, 'u_Color', 'vec4', tok('Surface.Scene.goRequest'));
        a.uniform(this.goLayer, 1, 'u_Brightness', null, CFG.brightness);
        a.uniform(this.goLayer, 1, 'u_Width', null, CFG.goWidth);
        a.geometry(this.goLayer, 1, s.pack.mesh(ge.mesh));
        this.goOn = false;
        this.goL = null;
        this.pieces = 0;
        a.count(this.goLayer, 1, 0);
        this.geometryKey = null;
        this.dist = this.opacity = this.colourAnim = null;
        this.sent = {};
        this._geometry(this.s.state.centrePath || null);
        this._apply(0, true);
    }
    // The centre line (SAND [[x, y], …] from the ego) or straight ahead.
    _geometry(path) {
        const pts = path && path.length > 1 ? path : [[0, 0], [GEOMETRY, 0]];
        const key = JSON.stringify(pts);
        if (key === this.geometryKey || !this.layer) return;
        this.geometryKey = key;
        const pieces = pts.length === 2 ? [spline.straight(pts[0], pts[1])] : spline.chain(pts);
        const i0 = [], i1 = [], i2 = [];
        let acc = 0;
        for (const p of pieces.slice(0, 50)) {
            const q = p.map((v) => [-v[0], v[1]]);
            i0.push(q[0][0], q[0][1], q[1][0], q[1][1]);
            i1.push(q[2][0], q[2][1], q[3][0], q[3][1]);
            const l = spline.chord(p);
            i2.push(l, acc, 0, 0);
            acc += l;
        }
        const a = this.s.adapter;
        for (const l of [this.layer, this.goLayer]) {
            a.uniform(l, 1, 'u_i0', 'vec4', i0);
            a.uniform(l, 1, 'u_i1', 'vec4', i1);
            a.uniform(l, 1, 'u_i2', 'vec4', i2);
            a.uniform(l, 1, 'u_TotalLength', null, acc);
        }
        this.total = acc;
        this.pieces = Math.min(50, pieces.length);
        this.goL = null;
        a.count(this.layer, 1, this.pieces);
        if (this.goOn) a.count(this.goLayer, 1, this.pieces);
    }
    _at(x, now) {
        return x ? anim.sample(x.keys, now - x.start)[0] : null;
    }
    _apply(now, force, cut) {
        if (!this.layer) return;
        const a = this.s.adapter, t = this.target;
        // Opacity 0.5 / 0 over 500 ms; once out, the length starts at 0.
        // An expired cue (cut) goes at once.
        const op = t.on ? CFG.visibleOpacity : 0;
        if (force || !this.opacity || this.opacity.to !== op) {
            const from = force ? 0 : this._at(this.opacity, now) || 0;
            const ms = force || (cut && !op) ? 0 : CFG.fadeMs;
            this.opacity = { to: op, start: now, ms, keys: anim.eased([from], [op], ms) };
            a.animateUniform(this.layer, 1, 'u_GlobalOpacity', this.opacity.keys);
        }
        // Distance: 14 ms a metre, no restart within 3 m of its end.
        const L = t.on ? t.L : this._at(this.dist, now) || 0;
        const cur = this._at(this.dist, now) || 0;
        const running = this.dist && now < this.dist.start + this.dist.ms;
        if (force || !this.dist || (Math.abs(L - this.dist.to) > (running ? CFG.tolerance : 0.01))) {
            const ms = Math.abs(L - cur) * CFG.growMsPerM;
            this.dist = { to: L, start: now, ms, keys: anim.eased([cur], [L], ms) };
            a.animateUniform(this.layer, 1, 'u_Distance', this.dist.keys);
        }
        // Written with every length, the one the tolerance leaves out too.
        const fk = L + ' ' + t.source + ' ' + this.total;
        if (force || this.sent.fades !== fk) {
            this.sent.fades = fk;
            // The G65 trims its geometry to L, so its fades are fractions
            // of L; ours runs longer, so they are rescaled to its length.
            const f = fades(L, t.source), k = L > 0 ? L / this.total : 1;
            a.uniform(this.layer, 1, 'u_FadeIn', null, f[0] * k);
            a.uniform(this.layer, 1, 'u_FadeOut', null, f[1] * k);
        }
        const ck = t.colour.join(' ');
        if (force || this.sent.colour !== ck) {
            const from = this.colourAnim ? anim.sample(this.colourAnim.keys, now - this.colourAnim.start) : [0, 0, 0];
            this.sent.colour = ck;
            this.colourAnim = { keys: anim.eased(from, t.colour.concat([0]), force ? 0 : CFG.fadeMs), start: now };
            a.animateUniform(this.layer, 1, 'u_colorize', this.colourAnim.keys);
        }
    }
    // The go request, on and off at once (§2.7): waves over the carpet's
    // length, 1500 ms each, eased, from the start.
    _go(on, L) {
        const a = this.s.adapter;
        if (!this.goLayer) return;
        if (on && this.goL !== L) {
            this.goL = L;
            a.uniform(this.goLayer, 1, 'u_Distance', null, L);
            a.uniform(this.goLayer, 1, 'u_FadeIn', null, CFG.goFade * Math.min(1, L / this.total));
        }
        if (on === this.goOn) return;
        this.goOn = on;
        a.animateUniform(this.goLayer, 1, 'u_Progress', on ? anim.eased([0], [1], CFG.goMs) : [[0, 0]], 'linear', on);
        a.count(this.goLayer, 1, on ? this.pieces : 0);
    }
    // i: { keepDistance, lateral, scene, mask, target, stopLine, path }.
    update(i, now) {
        const kd = i.keepDistance, len = length(i);
        const on = visible(kd) && len.carpet > 0 && i.scene !== 'EMPTY';
        this.target = { on, L: Math.round(len.carpet * 10) / 10, colour: colour(kd), source: len.source };
        this._geometry(i.path || null);
        this._apply(now, false, !!i.cut);
        this._go(kd === 'GO_REQUEST' && on, this.target.L);
        return len;
    }
    tick(now) {
        // Hidden and faded out: Distance back to 0 so it grows out again.
        const o = this.opacity, d = this.dist;
        if (o && o.to === 0 && now >= o.start + o.ms && d && d.to !== 0) {
            this.dist = { to: 0, start: now, ms: 0, keys: [[0, 0]] };
            this.s.adapter.animateUniform(this.layer, 1, 'u_Distance', [[0, 0]]);
        }
    }
}
module.exports = { Carpet, CFG, visible, colour, length, fades, lsaLength };
