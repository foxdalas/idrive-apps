// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The iconic element: the floating ego icon and its shadow (scene-spec
// Part F §3, Part D R351/R353; donor algo "Icon motion and curve
// warning"). Logic and GLSL are our own.
//
// The scene graph places it at the scene origin (the ego), 0.5 m up; the
// app turns it (roll = turn, yaw = 0.2 turn, pitch −2°), scales it per
// camera and tints it. The node transforms are built in the vertex
// shader from three vec4s, so a camera change is the renderer animating
// u_icon1/u_icon2, a colour change the renderer animating u_colorize.
const glsl = require('./glsl');
const anim = require('./anim');
const tokens = require('./tokens');

const CFG = { yawScale: 0.2, steerScale: 0.1, turnLimit: 15, rollOnYaw: 0.2, exponent: 3, offset: 1,
    tilt: -2, tiltMin: -20, tiltMax: 60, enableTurnAngleMovement: true, maxWarning: 70, upscale: 0.30,
    shadowOpacity: 0.5, colorMs: 500 };
// Width (ScaleZ), height (ScaleX), shadow offset X, shadow scale.
const CAMERA = { DEFAULT: [0.55, 0.70, -1.0, 1], MANEUVER: [0.85, 0.67, 0.5, 1], PREVIEW: [0.80, 1.00, -0.3, 1],
    HIGHWAY: [0.80, 1.00, -1.0, 1] };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// getOutputTurn: yaw first, steering second.
function outputTurn(a, b) {
    if (a === 0) return b;
    if (b === 0) return a;
    if (Math.sign(a) !== Math.sign(b)) return b;
    return Math.sign(a) * Math.max(Math.abs(a), Math.abs(b));
}
function degression(u, c) {
    const m = Math.pow(Math.abs(u), c.exponent);
    return Math.sign(u) * m / (m + c.offset);
}
// Turn in degrees from yaw rate and steering angle (units as delivered).
function turn(yawRate, steering, accActive, c) {
    c = c || CFG;
    if (accActive && !c.enableTurnAngleMovement) return 0;
    const u = outputTurn(c.yawScale * (yawRate || 0), c.steerScale * (steering || 0));
    return clamp(degression(u, c) * c.turnLimit, -c.turnLimit, c.turnLimit);
}
// Warning tint (green 0, yellow, red) and the JRB upscale from level w.
function warning(w) {
    w = w || 0;
    return { yellow: clamp((w - 30) / 30, 0, 1), red: clamp((w - 60) / 40, 0, 1),
        up: w > 0 ? CFG.upscale * Math.min(1, w / CFG.maxWarning) : 0 };
}
// (green, yellow, red) per KeepDistanceState and LSA sides (§3.5).
function colorize(keepDistance, lateral, w) {
    const warn = warning(w), warnColor = [0, warn.yellow, warn.red];
    switch (keepDistance) {
    case 'BRAKE_ONLY': return [0, 0, 0];
    case 'TAKE_OVER_REQUEST': case 'CP60_TAKE_OVER_REQUEST': return [0, 0, 1];
    case 'HOO': case 'ACTIVE': case 'CP60': case 'CP60_TRACK_END': case 'GO_REQUEST':
        return lateral && (lateral.left === 'STANDBY' || lateral.right === 'STANDBY') ? warnColor : [1, 0, 0];
    default: return warnColor;
    }
}

const ICON_VS = glsl.CAMERA + `
uniform vec4 u_icon0;   // roll, curve (yaw), pitch (degrees), 0
uniform vec4 u_icon1;   // ScaleZ (width), ScaleX (height), shadow offset X, offset Z
uniform vec4 u_icon2;   // shadow scale X, Z, opacity, shadow opacity
out vec2 v_uv;
out vec2 v_uv1;
vec3 rotX(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
vec3 rotY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
vec3 rotZ(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }
void main() {
    vec3 p = A_POS + vec3(0.0, 0.5, 0.0);
    p *= vec3(u_icon1.y, 1.0, u_icon1.x);
    p = rotX(p, radians(u_icon0.x));
    p = rotZ(p, radians(u_icon0.z));
    p = rotY(p, radians(u_icon0.y));
    v_uv = A_UV0;
    v_uv1 = A_UV1;
    gl_Position = g65Clip(p);
}
`;
const ICON_FS = `
uniform vec3 u_sets[32];
uniform vec3 u_colorize;   // green, yellow, red
uniform vec4 u_icon0;
uniform vec4 u_icon2;
uniform sampler2D u_NoiseTexture;
in vec2 v_uv;
in vec2 v_uv1;
out vec4 o_color;
float circle(vec2 p, float f) { return 1.0 - smoothstep(1.0 - f, 1.0, length(p)); }
vec3 slot(int k) {
    vec3 c = mix(u_sets[k], u_sets[8 + k], u_colorize.x);
    c = mix(c, u_sets[16 + k], u_colorize.y);
    return mix(c, u_sets[24 + k], u_colorize.z);
}
void main() {
    vec2 uv = v_uv, c = 2.0 * uv - 1.0;
    float adas = max(u_colorize.x, max(u_colorize.y, u_colorize.z));
    float roll = clamp(u_icon0.x, 0.0, 1.0);
    float lL = 0.4 * roll, lR = 0.3 * roll;
    float sph = circle(vec2(0.25 * c.x - 0.6 * lL, 0.5 * c.y - 0.45), 1.35);
    float gL = smoothstep(0.0, 0.25, uv.y + uv.x * lL - lL) * sph;
    float gR = circle(vec2(0.35 * c.x - lR, 0.3 * c.y - 0.3), 1.5);
    float gE = circle(vec2(0.4 * c.x, 0.2 * c.y - 0.3), 1.35);
    gL = mix(gL, circle(0.4 * vec2(0.9 * c.x, 0.6 * c.y - 0.5), 1.35), adas);
    gR = mix(gR, circle(vec2(0.4 * c.x, 0.2 * c.y - 0.3), 1.3), adas);
    vec3 L = mix(slot(0), slot(1), gL), R = mix(slot(2), slot(3), gR), E = mix(slot(4), slot(5), gE);
    vec3 B0 = slot(6), B1 = slot(7);
    vec3 back = mix(B0, B1, smoothstep(0.0, 0.5, uv.x));
    back = mix(back, B0, smoothstep(0.5, 1.0, uv.x));
    back = mix(back, mix(B0, B1, smoothstep(-1.0, 2.0, uv.x)), adas);
    vec3 col = mix(L, R, uv.x >= 0.5 ? 1.0 : 0.0);
    col = mix(col, E, smoothstep(0.93, 0.98, uv.y));
    col = mix(col, back, v_uv1.y >= 0.9 ? 1.0 : 0.0);
    col += texture(u_NoiseTexture, uv).r * mix(0.2, 0.4, adas);
    o_color = vec4(clamp(col, 0.0, 1.0), u_icon2.z);
}
`;
const SHADOW_VS = glsl.CAMERA + `
uniform vec4 u_icon0;
uniform vec4 u_icon1;
uniform vec4 u_icon2;
out vec2 v_uv;
vec3 rotY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
vec3 rotZ(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }
void main() {
    // Shadow node: scale (4, 0, 9), turned 90° about Y, at (−1.3, 0.25, 0),
    // under SCALE_Shadow (Shadow.Scale times the icon's scale) and
    // OFFSET_Shadow (Shadow.Offset), both under PITCH and YAW.
    vec3 p = rotY(A_POS * vec3(4.0, 0.0, 9.0), radians(90.0)) + vec3(-1.3, 0.25, 0.0);
    p *= vec3(u_icon2.x * u_icon1.y, 1.0, u_icon2.y * u_icon1.x);
    p += vec3(u_icon1.z, 0.0, u_icon1.w);
    p = rotZ(p, radians(u_icon0.z));
    p = rotY(p, radians(u_icon0.y));
    v_uv = A_UV0;
    gl_Position = g65Clip(p);
}
`;
const SHADOW_FS = `
uniform vec4 u_icon0;
uniform vec4 u_icon2;
uniform vec3 u_BaseColor;
uniform sampler2D u_AlphaMap;
in vec2 v_uv;
out vec4 o_color;
void main() {
    // UV.x on [-1, 1] for the map too: its mirrored wrap makes the
    // shadow symmetric about the icon's axis.
    float x = 2.0 * v_uv.x - 1.0;
    float a = texture(u_AlphaMap, vec2(x, v_uv.y)).r * (1.0 - smoothstep(0.2, 1.0, abs(0.5 * x + clamp(u_icon0.x / 40.0, -0.5, 0.5))));
    o_color = vec4(u_BaseColor, a * u_icon2.z * u_icon2.w);
}
`;
const ICON_USE = { Position: 'xyz', TextureCoordinate: 'xy', TextureCoordinate1: 'xy' };
const Z = { shadow: 410, icon: 430 };

class Icon {
    constructor(scene) {
        this.s = scene;
        this.state = { turn: 0, camera: 'DEFAULT', w: 0, colorize: [0, 0, 0], opacity: 1 };
        this.colorAnim = null;
    }
    build() {
        const s = this.s, a = s.adapter, pack = s.pack;
        const el = pack.element('SCALE_IconicElement/IconicElement'), sh = pack.element('SCALE_Shadow/Shadow');
        this.noise = s.texture('T_Noise');
        this.alpha = s.texture('T_Shadow_Alpha');
        this.shadowLayer = a.mesh({ canvas: s.canvasD, class: 'content', z: Z.shadow, long: true });
        a.part(this.shadowLayer, 1, { vs: SHADOW_VS, fs: SHADOW_FS, state: sh.state, use: { Position: 'xyz', TextureCoordinate: 'xy' } });
        a.link(this.shadowLayer, 1, 'u_cam', s.camVal);
        a.bind(this.shadowLayer.ref, 1, 'u_AlphaMap', this.alpha);
        a.uniform(this.shadowLayer, 1, 'u_BaseColor', 'vec3', [0, 0, 0]);
        a.geometry(this.shadowLayer, 1, pack.mesh(sh.mesh));
        this.layer = a.mesh({ canvas: s.canvasD, class: 'content', z: Z.icon, long: true });
        a.part(this.layer, 1, { vs: ICON_VS, fs: ICON_FS, state: el.state, use: ICON_USE });
        a.link(this.layer, 1, 'u_cam', s.camVal);
        a.bind(this.layer.ref, 1, 'u_NoiseTexture', this.noise);
        a.uniform(this.layer, 1, 'u_sets', 'vec3', tokens.iconSets());
        a.geometry(this.layer, 1, pack.mesh(el.mesh));
        this.sent = {};
        this._apply(0, 0);
    }
    _vecs() {
        const st = this.state, up = 1 + warning(st.w).up;
        const r = this.camRange || { from: CAMERA[st.camera], to: CAMERA[st.camera] };
        const cam = r.from.map((f, j) => f + (r.to[j] - f) * (st.camX === undefined ? 1 : st.camX));
        return {
            u_icon0: [st.turn, CFG.rollOnYaw * st.turn, clamp(st.pitch === undefined ? CFG.tilt : st.pitch, CFG.tiltMin, CFG.tiltMax), 0],
            u_icon1: [cam[0] * up, cam[1] * up, cam[2], 0],
            u_icon2: [cam[3], cam[3], st.opacity, CFG.shadowOpacity]
        };
    }
    // Send what changed; u_icon1 moves over ms with the camera.
    _apply(ms, now) {
        if (!this.layer) return;
        const a = this.s.adapter, v = this._vecs();
        for (const n of Object.keys(v)) {
            const key = v[n].map((x) => x.toFixed(3)).join(' ');
            if (this.sent[n] === key) continue;
            const from = this.sent[n] && this.sent[n].split(' ').map(Number);
            this.sent[n] = key;
            for (const l of [this.layer, this.shadowLayer]) {
                // u_icon1/2 go through the adapter's animations, so a later
                // set never fights a running one; they follow the camera's
                // progress keys.
                if (n === 'u_icon0') a.uniform(l, 1, n, 'vec4', v[n]);
                else a.animateUniform(l, 1, n, this._camKeys(n, v[n]));
            }
        }
        const c = this.state.colorize, ck = c.join(' ');
        if (this.sent.colorize !== ck) {
            // From where the tint is now, over 500 ms (the first one at once).
            const first = this.sent.colorize === undefined;
            const from = this.colorAnim ? anim.sample(this.colorAnim.keys, now - this.colorAnim.start) : c;
            this.sent.colorize = ck;
            this.colorAnim = { keys: anim.eased(from, c, first ? 0 : CFG.colorMs), start: now };
            a.animateUniform(this.layer, 1, 'u_colorize', this.colorAnim.keys);
        }
    }
    // Keys for a camera-linked vector: its value at each progress key.
    _camKeys(n, last) {
        const xs = this.xs;
        this.xs = null;
        if (!xs || xs.length < 2) return [[0].concat(last)];
        const st = this.state, keep = st.camX;
        const out = xs.map(([t, x]) => { st.camX = x; return [t].concat(this._vecs()[n]); });
        st.camX = keep;
        if (n === 'u_icon1') this.xs = xs;   // u_icon2 is next
        return out;
    }
    // The turn as sent: a tenth of a degree is less than a pixel.
    tilt(yawRate, steering, accActive) { return Math.round(turn(yawRate, steering, accActive) * 10) / 10 || 0; }
    // in: { yawRate, steering, accActive, keepDistance, lateral,
    // warningLevel, takeover }; camera: { state, ms }.
    update(i, now) {
        const st = this.state;
        st.turn = this.tilt(i.yawRate, i.steering, i.accActive);
        st.w = i.warningLevel || 0;
        st.colorize = colorize(i.keepDistance, i.lateral, st.w);
        st.opacity = i.takeover ? 0 : 1;
        // i.pitch: the icon's PitchAngle as given (degrees); else the
        // app's tilt.
        st.pitch = i.pitch;
        this._apply(0, now);
    }
    // A camera step (camstate.js result): the per-camera scales follow
    // its progress keys; a fresh range starts from where they are now.
    camera(r, now) {
        const st = this.state;
        if (r.fresh || !this.camRange) {
            const r0 = this.camRange, x = r.was === undefined ? 1 : r.was;
            const from = r0 ? r0.from.map((f, j) => f + (r0.to[j] - f) * x) : CAMERA[st.camera];
            this.camRange = { from, to: CAMERA[r.state] };
        }
        st.camera = r.state;
        st.camX = r.xs[r.xs.length - 1][1];
        this.xs = r.xs;
        this._apply(r.ms, now);
        this.xs = null;
    }
}
module.exports = { Icon, CFG, CAMERA, turn, outputTurn, degression, warning, colorize };
