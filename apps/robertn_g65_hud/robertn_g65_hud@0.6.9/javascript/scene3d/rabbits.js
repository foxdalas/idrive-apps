// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Rabbits, sHUD mode (scene-spec Part F §1; donor algo rabbits.md): four
// roles (ACC main, ACC auxiliary, lane-guiding object ahead, lane-change
// warning object), each a slot with the G65 model of its class, its
// ground shadow and the ACC target bracket. Visibility jumps (no fade);
// TAKE_OVER_REQUEST and BRAKE_ONLY blink at 1 s. Our logic and GLSL.
//
// Placement without lane-layer geometry (RabbitsSHUDObjectPositionAdjuster):
// on the ego centre line at the object's straight distance (≥ 11.75 m for
// ego-like objects; 95 m cap in the STATIC scene), shifted by whole 3.5 m
// lanes for LEFT/RIGHT, facing along the line. The centre line here is
// the road model's (lane frame), so slots follow the road pose.
const glsl = require('./glsl');
const bake = require('./bake');
const tokens = require('./tokens');
const anim = require('./anim');

// Vehicle_ID → scene model, brightness, marker size (Part F §1.4).
const MODELS = { 1: 'Car', 2: 'Van', 3: 'Truck', 4: 'Motorbike', 5: 'Pedestrian', 9: 'KeiCar', 11: 'TukTuk', 12: 'Trailer', 14: 'Biker' };
const BRIGHT2 = new Set([4, 5, 14]);
// SichtAbsicht ObjectClassification → Vehicle_ID (rabbits.md table; MOPED
// counts as a motorcycle, CYCLIST as a bicycle, a car with a trailer as a
// car and a truck with one as a truck: 030 has no separate trailer).
const CLASS030 = { MOTORBIKE: 4, MOPED: 4, CYCLIST: 14, CAR_WITHOUT_TRAILER: 1, CAR_WITH_TRAILER: 1, VAN: 2,
    TRUCK: 3, TRUCK_WITH_TRAILER: 3, BUS: 3 };
const ORDINAL = ['MOTORBIKE', 'MOPED', 'CYCLIST', 'CAR_WITHOUT_TRAILER', 'CAR_WITH_TRAILER', 'VAN', 'TRUCK', 'TRUCK_WITH_TRAILER', 'BUS'];
function vehicleId(classification) {
    const name = typeof classification === 'number' ? ORDINAL[classification] : classification;
    return CLASS030[name] || 1;
}
// The ACC target bracket's size and glow are the profile's (profile.js).
const MK = require('./profile').value('accTarget');
const CFG = { laneWidth: 3.5, minDistance: 11.75, maxDistance: 95, markerLength: MK.length, markerWidth: MK.width,
    thickness: MK.thickness, hover: MK.hover, scaleRange: [0.25, 1], glowFade: MK.glowFade, glowIntensity: MK.glowIntensity,
    blinkMs: 500 };
// MarkedState → marker colour, body colour, blinking (§1.5).
function marker(state) {
    switch (state) {
    case 'ACTIVE': case 'GO_REQUEST': return { marker: 'GREEN', body: 'NONE', blink: false };
    case 'OVERRIDE': return { marker: 'WHITE', body: 'NONE', blink: false };
    case 'TAKE_OVER_REQUEST': return { marker: 'RED', body: 'RED', blink: true };
    case 'BRAKE_ONLY': return { marker: 'WHITE', body: 'NONE', blink: true };
    default: return { marker: 'NONE', body: 'NONE', blink: false };
    }
}
// Where a slot's object sits in the lane frame (SAND x, y, heading°).
// o: { x, y, lane: 'EGO'|'LEFT'|'RIGHT'|null }, main: bool, scene.
function place(o, main, scene) {
    const off = o.lane === 'LEFT' ? CFG.laneWidth : o.lane === 'RIGHT' ? -CFG.laneWidth : o.lane === 'EGO' ? 0 : null;
    const egoLike = main || off === null || off === 0;
    const limited = scene === 'STATIC';
    let x = o.x, y = o.y;
    if (x < 0 && !egoLike) return { x, y: off || 0, heading: 0 };
    if (x < 0) { x = 0; }
    const d = Math.hypot(x, y);
    let s = egoLike ? Math.max(d, CFG.minDistance) : d;
    if (limited) s = Math.min(s, CFG.maxDistance);
    return { x: s, y: off || 0, heading: 0 };
}

// R350 CarPaint (body) and R339 (tyres) share most of the code: IS_TIRE.
function paintVs(tire) {
    return glsl.CAMERA + glsl.EYE + glsl.POSE + glsl.CULL + `
uniform vec4 u_place;    // x, z (scene, road frame), heading°, scale
out vec3 v_cn;
out float v_basic;
out float v_rim;
out float v_top;
out float v_bottom;
out vec4 v_col;
out vec2 v_camXZ;
vec3 rotY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    float h = radians(u_place.z);
    vec3 local = A_POS * u_place.w;
    vec3 world = roadToScene(rotY(local, h) + vec3(u_place.x, 0.0, u_place.y));
    vec3 n = normalize(rotY(A_NRM, h + radians(u_pose.z) + g65BendTurn(u_place.x)));
    vec4 eye = g65Eye();
    vec3 nv = g65ViewDir(n, eye.w);
    // The view axis (0, 0, 1) reflected about the normal, back in the
    // scene, then in the reflection map's axes (−x, z, −y).
    vec3 r = reflect(vec3(0.0, 0.0, 1.0), nv);
    float cb = cos(eye.w), sb = sin(eye.w);
    vec3 rw = vec3(r.y * -sb + r.z * cb, r.y * cb + r.z * sb, -r.x);
    v_cn = normalize(vec3(-rw.x, rw.z, -rw.y));
    nv.z = -nv.z;
    vec3 vv = normalize(g65ViewDir(eye.xyz - world, eye.w));
    vv.xy = -vv.xy;
    float a = (1.0 + dot(nv, vv)); a *= a;
    v_basic = clamp(a - a * a * a, 0.0, 1.0);
    ${tire ? 'v_basic *= 0.3 + 0.7 * (1.0 - n.y);' : ''}
    float rr = pow(1.0 + nv.z, 4.0);
    v_rim = clamp(rr - rr * rr * rr, 0.0, 1.0);
    v_top = A_NRM.y;
    v_bottom = world.y * 2.2;
    v_col = A_COL0;
    v_camXZ = eye.xz - world.xz;
    gl_Position = g65Clip(world);
}
`;
}
function paintFs(tire) {
    return `
uniform sampler2D u_Tex_Projection;
uniform float u_SpecularVerticalMin;
uniform float u_SpecularVerticalMax;
uniform float u_ShadingSpecular;
uniform float u_ShadingRim;
uniform float u_LightingRangeStart;
uniform vec4 u_body;        // brightness, opacity, highlight red, highlight yellow
uniform vec4 u_Simple[2];   // Base, Shadow
uniform vec4 u_Paint[12];   // Base, SpecLow, SpecHigh, Highlight × (default, warning, acute)
in vec3 v_cn;
in float v_basic;
in float v_rim;
in float v_top;
in float v_bottom;
in vec4 v_col;
in vec2 v_camXZ;
out vec4 o_color;
vec4 paint(int k) { return mix(mix(u_Paint[k], u_Paint[4 + k], u_body.w), u_Paint[8 + k], u_body.z); }
void main() {
    if (v_col.r > 0.5) { o_color = vec4(1.0, 0.0, 0.0, 1.0); return; }
    if (v_col.b > 0.5) { o_color = vec4(1.0); return; }
    vec2 c = normalize(v_camXZ + vec2(1e-6, 0.0));
    float phi = acos(clamp(c.x, -1.0, 1.0)) * sign(c.y);
    float u = (atan(v_cn.y, v_cn.x) + phi) / 6.2831853;
    float v = mix(u_SpecularVerticalMin, u_SpecularVerticalMax, clamp(acos(clamp(-v_cn.z, -1.0, 1.0)) / 3.1415927, 0.0, 1.0));
    float proj = texture(u_Tex_Projection, vec2(u * 2.0, 1.0 - v)).r;
    ${tire ? 'float s = 0.5 * proj;' : 'float s = mix(proj * proj, proj, u_ShadingSpecular);\n    s = clamp(s + v_rim * u_ShadingRim, 0.0, 1.0) + 0.1 * v_top;'}
    s = clamp(mix(0.3, 1.0, s), 0.0, 1.0);
    float f = mix(u_LightingRangeStart, 1.0, s);
    vec3 spec = mix(paint(1).rgb, paint(2).rgb, sqrt(s)) * f;
    vec3 base = mix(spec, paint(3).rgb * s, s * s * s);
    vec3 carpaint = paint(0).rgb * f + base;
    vec3 simple = u_Simple[0].rgb * v_basic + u_Simple[1].rgb * v_bottom;
    vec3 col = mix(carpaint, simple, clamp(length(v_col.rgb), 0.0, 1.0));
    o_color = vec4(col * u_body.x, u_body.y);
}
`;
}
// R336 GroundShadow: black, alpha from the class texture.
const SHADOW_VS = glsl.CAMERA + glsl.POSE + glsl.CULL + `
uniform vec4 u_place;
out vec2 v_uv;
vec3 rotY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    v_uv = A_UV0;
    vec3 world = roadToScene(rotY(A_POS * u_place.w, radians(u_place.z)) + vec3(u_place.x, 0.0, u_place.y));
    gl_Position = g65Clip(world);
}
`;
const SHADOW_FS = `
uniform sampler2D u_textureShadow;
uniform vec4 u_body;
in vec2 v_uv;
out vec4 o_color;
void main() { o_color = vec4(0.0, 0.0, 0.0, texture(u_textureShadow, v_uv).r * u_body.y); }
`;
// R356 ACC target bracket, rear (instance 0) and front (instance 1).
const MARKER_VS = glsl.CAMERA + glsl.EYE + glsl.POSE + glsl.CULL + `
uniform vec4 u_place;
uniform vec4 u_mk;       // length, width, thickness, hover
uniform vec4 u_mk2;      // id (0 front only, 1 rear only, 2 both), scale range x, y, 0
out vec2 v_uv;
out float v_shadow;
vec3 rotY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    vec3 p = A_POS;
    v_shadow = p.y <= 0.05 ? 1.0 : 0.0;
    vec4 eye = g65Eye();
    vec3 pivot = roadToScene(vec3(u_place.x, 0.0, u_place.y));
    vec3 dc = eye.xyz - pivot;
    float rot = radians(u_place.z + u_pose.z) + g65BendTurn(u_place.x);
    float hz = clamp(-1.0 + 1.5 * abs(cos(atan(dc.z, dc.x) - rot)), 0.0, 1.0);
    float vt = clamp(abs(cos(atan(eye.y))), 0.0, 1.0);
    float w = mix(u_mk2.y, u_mk2.z, min(hz, vt));
    p.x = p.x * w + (1.0 - w);
    if (p.y >= 0.15) p.y += u_mk.z - 0.1;
    if (p.y >= 0.05) p.y += u_mk.w - 0.1;
    p.x += 0.5 * u_mk.x - 1.075;
    p.z += 0.5 * (u_mk.y - 1.95) * sign(p.z);
    bool turned = (u_mk2.x < 0.5) || (u_mk2.x > 1.5 && gl_InstanceID == 1);
    if (turned) p = rotY(p, 3.1415927);
    v_uv = A_UV0;
    vec3 world = roadToScene(rotY(p * u_place.w, radians(u_place.z)) + vec3(u_place.x, 0.0, u_place.y));
    gl_Position = g65Clip(world);
}
`;
const MARKER_FS = `
uniform vec4 u_mkColor[8];   // surface, edge × (inactive, active, warning, acute)
uniform vec4 u_mkMix;        // green, yellow, red, opacity
uniform vec4 u_mkGlow;       // glow fade, glow opacity, secondary shadow on, brightness
uniform vec4 u_SecondaryShadowColor;
in vec2 v_uv;
in float v_shadow;
out vec4 o_color;
vec4 pick(int k) {
    vec4 c = mix(u_mkColor[k], u_mkColor[2 + k], u_mkMix.x);
    c = mix(c, u_mkColor[4 + k], u_mkMix.y);
    return mix(c, u_mkColor[6 + k], u_mkMix.z);
}
void main() {
    vec4 surf = mix(pick(0), u_SecondaryShadowColor, v_shadow * u_mkGlow.z);
    if (v_shadow > 0.5) {
        float g = max(u_mkGlow.x, 0.001);
        float fade = smoothstep(0.9, 0.9 - g, abs(2.0 * v_uv.x - 1.0)) * smoothstep(0.9, 0.9 - g, abs(2.0 * v_uv.y - 1.0));
        o_color = vec4(surf.rgb * u_mkGlow.w, surf.a * fade * u_mkGlow.y);
        return;
    }
    vec4 c = v_uv.y <= 0.5 ? pick(1) : surf;
    o_color = vec4(c.rgb * u_mkGlow.w, c.a * u_mkMix.w);
}
`;

const SLOTS = 4;   // ACC main, ACC auxiliary, ALG ahead, LCW
const ROLE = ['main', 'aux', 'alg', 'lcw'];

class Rabbits {
    constructor(scene) {
        this.s = scene;
        this.models = new Map();
    }
    // The baked model of a Vehicle_ID: { body, wheels, shadow, texture }.
    model(id) {
        if (this.models.has(id)) return this.models.get(id);
        const pack = this.s.pack, d = pack.used(), name = MODELS[id];
        const prefix = 'Rabbits/Rabbit_1/Pivot/Scale/' + name + '/';
        const body = [], wheels = [];
        let shadow = null, texture = null;
        for (const e of d.elements) {
            if (e.path.indexOf(prefix) < 0 || !e.mesh) continue;
            const x = bake.toAncestor(d.nodes, e.node, name);
            if (!x) continue;
            const r = e.effectResource;
            if (r === 350 || r === 338) body.push({ mesh: pack.mesh(e.mesh), x });
            else if (r === 339) wheels.push({ mesh: pack.mesh(e.mesh), x });
            else if (r === 336 && !shadow) {
                const m = pack.mesh(e.mesh);
                // A quad: bake its node transform into the positions.
                const P = m.attrs.Position.data, out = new Float32Array(P.length);
                for (let i = 0; i < m.vertices; ++i) out.set(bake.apply(x, [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]), i * 3);
                shadow = { vertices: m.vertices, indices: m.indices, attrs: { Position: { comps: 3, data: out }, TextureCoordinate: m.attrs.TextureCoordinate } };
                texture = e.samplers.u_textureShadow;
            }
        }
        const out = { body: body.length ? bake.merge(body) : null, wheels: wheels.length ? bake.merge(wheels) : null, shadow, texture };
        this.models.set(id, out);
        return out;
    }
    // The models of what most often drives ahead, baked before they are
    // needed, one a step: a car first seen does not hold the app up.
    * baking() {
        for (const id of [1, 3, 2, 4]) {
            if (this.models.has(id)) continue;
            this.model(id);
            yield;
        }
    }
    build() {
        const s = this.s, a = s.adapter, pack = s.pack;
        const body = pack.element('Rabbit_1/Pivot/Scale/Car/pos/bodycomplete/bodyShape');
        const wheel = pack.element('Rabbit_1/Pivot/Scale/Car/pos/wheels_front/pivot/wheels_left');
        const shadow = pack.element('Rabbit_1/Pivot/Scale/Car/pos/groundshadow/groundshadowShape');
        const mk = pack.element('Rabbit_1/Pivot/ACC_Target/ACC_targetShape');
        const proj = s.texture('T_Rabbit_Projection');
        const tok = (p) => tokens.token(pack, p);
        const paintSet = [];
        for (const suffix of ['', 'Warning', 'WarningAcute']) for (const k of ['Base', 'SpecLow', 'SpecHigh', 'Highlight']) paintSet.push.apply(paintSet, tok('Surface.Scene.Rabbit.' + k + suffix));
        const mkColors = [];
        for (const k of ['ADASInactive', 'ADAS', 'ADASWarning', 'ADASWarningAcute']) mkColors.push.apply(mkColors, tok('Surface.Scene.' + k + '.surface').concat(tok('Surface.Scene.' + k + '.edge')));
        this.slots = [];
        for (let i = 0; i < SLOTS; ++i) {
            // One layer a slot: parts in G65 order (shadow 290, bracket
            // 310, body 350, tyres 360) sharing the layer's depth.
            const l = a.mesh({ canvas: s.canvasD, class: 'content', z: 290 + i });
            a.part(l, 1, { vs: SHADOW_VS, fs: SHADOW_FS, state: shadow.state, use: { Position: 'xyz', TextureCoordinate: 'xy' }, counted: true });
            a.part(l, 2, { vs: MARKER_VS, fs: MARKER_FS, state: mk.state, instances: 2, use: { Position: 'xyz', TextureCoordinate: 'xy' } });
            a.part(l, 3, { vs: paintVs(false), fs: paintFs(false), state: body.state, use: { Position: 'xyz', Normal: 'xyz', Color: 'xyzw' }, counted: true });
            a.part(l, 4, { vs: paintVs(true), fs: paintFs(true), state: wheel.state, use: { Position: 'xyz', Normal: 'xyz', Color: 'xyzw' }, counted: true });
            // The slot's placement: one shared value its four parts
            // follow, so a move is one message, not one a part.
            const place = a.value('vec4', [0, 0, 0, 0]);
            for (let p = 1; p <= 4; ++p) {
                a.link(l, p, 'u_cam', s.camVal);
                a.link(l, p, 'u_pose', s.poseVal);
                a.link(l, p, 'u_place', place);
            }
            for (const p of [3, 4]) {
                const el = p === 3 ? body : wheel, u = el.uniforms;
                a.bind(l.ref, p, 'u_Tex_Projection', proj);
                for (const n of ['u_SpecularVerticalMin', 'u_SpecularVerticalMax', 'u_ShadingRim', 'u_LightingRangeStart']) a.uniform(l, p, n, null, u[n].value);
                a.uniform(l, p, 'u_ShadingSpecular', null, (u.u_ShadingSpecular || { value: 0.5 }).value);
                a.uniform(l, p, 'u_Simple', 'vec4', u['u_Colors_Simple.Base'].value.concat(u['u_Colors_Simple.Shadow'].value));
                a.uniform(l, p, 'u_Paint', 'vec4', paintSet);
            }
            a.uniform(l, 2, 'u_mkColor', 'vec4', mkColors);
            a.uniform(l, 2, 'u_SecondaryShadowColor', 'vec4', [0, 0, 0, 1]);
            this.slots.push({ layer: l, place, id: null, sent: {}, shown: false, blink: false });
        }
        this.state = [];
    }
    _send(slot, no, name, v) {
        const k = no + name, key = v.map((x) => x.toFixed(3)).join(' ');
        if (slot.sent[k] === key) return;
        slot.sent[k] = key;
        this.s.adapter.uniform(slot.layer, no, name, 'vec4', v);
    }
    // The placement value, set when it changes (to the same precision
    // as the uniforms).
    _place(slot, v) {
        const key = v.map((x) => x.toFixed(3)).join(' ');
        if (slot.sent.place === key) return;
        slot.sent.place = key;
        this.s.adapter.set(slot.place, v);
    }
    // Body opacity, brightness and tint: through the adapter's animations
    // (one key, or the 1 s blink looping), so they never fight.
    _body(slot, v, blink) {
        const key = v.join(' ') + (blink ? ' blink' : '');
        if (slot.bodyKey === key) return;
        slot.bodyKey = key;
        const on = v.slice(), off = [v[0], 0, v[2], v[3]];
        const keys = blink ? anim.eased(on, off, CFG.blinkMs, 8).concat(anim.eased(off, on, CFG.blinkMs, 8).slice(1)
            .map((k) => [k[0] + CFG.blinkMs].concat(k.slice(1)))) : [[0].concat(v)];
        for (const no of [1, 3, 4]) if (slot.parts.indexOf(no) >= 0) this.s.adapter.animateUniform(slot.layer, no, 'u_body', keys, 'linear', blink);
    }
    _marker(slot, v, blink) {
        const key = v.join(' ') + (blink ? ' blink' : '');
        if (slot.markerKey === key) return;
        slot.markerKey = key;
        const off = [v[0], v[1], v[2], 0];
        const keys = blink ? anim.eased(v, off, CFG.blinkMs, 8).concat(anim.eased(off, v, CFG.blinkMs, 8).slice(1)
            .map((k) => [k[0] + CFG.blinkMs].concat(k.slice(1)))) : [[0].concat(v)];
        this.s.adapter.animateUniform(slot.layer, 2, 'u_mkMix', keys, 'linear', blink);
    }
    // roles: [main, aux, alg, lcw], each null or { x, y, lane, classification,
    // state (MarkedState), secondaryShadow }; scene: the scene type.
    update(roles, scene, now) {
        const a = this.s.adapter;
        if (!this.slots) return;
        for (const g of ['rabbit.roles', 'rabbit.target', 'rabbit.heading', 'rabbit.class', 'rabbit.height']) this.s.gaps.hit(g);
        roles.forEach((o, i) => {
            const slot = this.slots[i];
            if (!o) {
                if (slot.shown) {
                    slot.shown = false;
                    for (let p = 1; p <= 4; ++p) a.count(slot.layer, p, 0);
                }
                return;
            }
            const id = vehicleId(o.classification);
            if (id !== slot.id) {
                slot.id = id;
                const m = this.model(id);
                this.s.adapter.geometry(slot.layer, 1, m.shadow);
                this.s.adapter.bind(slot.layer.ref, 1, 'u_textureShadow', this.s.texture(m.texture));
                this.s.adapter.geometry(slot.layer, 2, this.s.pack.mesh('ACC_Target'));
                if (m.body) this.s.adapter.geometry(slot.layer, 3, m.body);
                if (m.wheels) this.s.adapter.geometry(slot.layer, 4, m.wheels);
                slot.parts = [1, 2, m.body ? 3 : 0, m.wheels ? 4 : 0].filter(Boolean);
            }
            const p = place(o, ROLE[i] === 'main', scene);
            const st = ROLE[i] === 'lcw' ? { marker: 'YELLOW', body: 'NONE', blink: false } : marker(o.state);
            const scale = 1;   // AppSettingsModel rabbits.scaling: all 1
            const placeV = [-p.x, p.y, p.heading, scale];
            const bright = BRIGHT2.has(id) ? 2 : 1;
            const bodyV = [bright, 1, st.body === 'RED' ? 1 : 0, st.body === 'YELLOW' ? 1 : 0];
            this._place(slot, placeV);
            this._body(slot, bodyV, st.blink);
            // Bracket ends (0 front, 1 rear, 2 both): the app's table, or
            // o.ends as given (the scene's interface default is both).
            const ends = o.ends !== undefined ? o.ends : ROLE[i] === 'main' ? 1 : 2;
            const markerOn = st.marker !== 'NONE';
            this._send(slot, 2, 'u_mk', [CFG.markerLength * scale, CFG.markerWidth * scale, CFG.thickness, CFG.hover]);
            this._send(slot, 2, 'u_mk2', [ends, CFG.scaleRange[0], CFG.scaleRange[1], 0]);
            this._marker(slot, [st.marker === 'GREEN' ? 1 : 0, st.marker === 'YELLOW' ? 1 : 0, st.marker === 'RED' ? 1 : 0, markerOn ? 1 : 0], st.blink);
            this._send(slot, 2, 'u_mkGlow', [CFG.glowFade, CFG.glowIntensity, o.secondaryShadow ? 1 : 0, 1]);
            if (!slot.shown) {
                slot.shown = true;
                for (const no of slot.parts) a.count(slot.layer, no, no === 2 ? (markerOn ? Math.min(2, ends) : 0) : 1);
            } else a.count(slot.layer, 2, markerOn ? Math.min(2, ends) : 0);
        });
    }
}
module.exports = { Rabbits, MODELS, CLASS030, vehicleId, marker, place, CFG };
