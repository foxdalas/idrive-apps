// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65's stop line (scene-spec Part C §8, Part D R362 and R344): a low
// bar across the ego lane with a glow on the ground and a wall of light
// over it, for a red light alone (lights030.js), in one colour, there and
// gone at once. Our own GLSL from the spec's maths; the road's bend turns
// it with the lane. The ACC carpet ends at it (acc.js).
//
// Its place runs on in the renderer at the car's speed, STRETCH_MS at a
// time, and is sent again when that is off by more than OFF metres, or
// SHARE of the way far ahead, where a metre is a pixel. It glides there.
const glsl = require('./glsl');
const anim = require('./anim');
const tokens = require('./tokens');

// StopLineConfig$SHUD; the length is the base configuration's.
const CFG = { offset: 4, nearest: 11.75, width: 2.75, length: 0.3, thickness: 0.07, hover: 0.075, glowFade: 3,
    glowIntensity: 0.35, emerge: 1.5, brightness: 1, opacity: 1, farthest: 150 };
const STRETCH_MS = 1000, GLIDE_MS = 300, OFF = 0.3, SHARE = 0.02, JUMP = 10, LIFT = 0.01;
// Where the G65 puts a line `metres` ahead, or null past the road.
const place = (metres) => {
    const d = Math.max(metres + CFG.offset, CFG.nearest);
    return d <= CFG.farthest ? d : null;
};

const HEAD = glsl.CAMERA + glsl.POSE + `
uniform float u_Place;   // metres ahead of the ego
uniform float u_Width;
uniform float u_Thickness;
uniform float u_HoverHeight;
`;
const LINE_VS = HEAD + `
uniform float u_Length;
out vec2 v_uv;
out float v_shadow;
void main() {
    vec3 p = vec3((A_POS.x - 0.5) * u_Length, A_POS.y, A_POS.z * u_Width);
    v_shadow = A_POS.y <= 0.05 ? 1.0 : 0.0;
    if (A_POS.y >= 0.15) p.y += u_Thickness - 0.1;
    if (A_POS.y >= 0.05) p.y += u_HoverHeight - 0.1;
    p.x -= u_Place;
    p.y += ${LIFT};
    v_uv = A_UV0;
    gl_Position = g65Clip(roadToScene(p));
}
`;
const LINE_FS = `
uniform vec4 u_Surface;
uniform vec4 u_Edge;
uniform float u_Opacity;
uniform float u_GlowFade;
uniform float u_Brightness;
uniform float u_GlowOpacity;
uniform float u_Width;
uniform float u_Length;
uniform float u_HoverHeight;
in vec2 v_uv;
in float v_shadow;
out vec4 o_color;
float soft(float x, float f) {
    float t = clamp((1.0 - abs(2.0 * x - 1.0)) / max(f * u_HoverHeight, 1e-5), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
}
void main() {
    vec4 c = v_shadow > 0.5 || v_uv.y <= 0.5 ? u_Surface : u_Edge;
    if (v_shadow > 0.5) {
        float g = max(u_GlowFade, 0.001);
        c.a = max(u_Surface.a, u_Edge.a) * soft(v_uv.y, g / max(2.0 * u_Width, 0.01)) * soft(v_uv.x, g / max(u_Length, 0.01)) * u_GlowOpacity;
    }
    o_color = vec4(c.rgb * u_Brightness, c.a * u_Opacity);
}
`;
// The wall: its top row is the bottom one's place on the ground raised
// towards the top of the screen.
const GLOW_VS = HEAD + `
uniform float u_Taper;
uniform float u_Emerge;
out vec2 v_uv;
void main() {
    float v = A_UV0.y;
    vec3 p = vec3(A_POS.x - u_Place, A_POS.y, A_POS.z * u_Width * mix(1.0, clamp(1.0 - u_Taper, 0.0, 1.0), v));
    p.y = (p.y + u_HoverHeight + max(u_Thickness, 0.0) - 0.1) * (1.0 - v) + ${LIFT};
    vec3 up = vec3(-sin(u_cam.z), cos(u_cam.z), 0.0);
    v_uv = A_UV0;
    gl_Position = g65Clip(roadToScene(p) + v * up * up.y * u_Emerge);
}
`;
const GLOW_FS = `
uniform vec4 u_Color_1;
uniform vec4 u_Color_2;
uniform float u_Brightness;
uniform float u_FadeStart;
uniform float u_FadeEnd;
uniform float u_Opacity;
uniform float u_GlobalOpacity;
in vec2 v_uv;
out vec4 o_color;
void main() {
    float e0 = min(1.0, u_FadeEnd), e1 = clamp(u_FadeEnd - 0.01, 0.0, u_FadeStart);
    float t = clamp((v_uv.y - e0) / min(e1 - e0, -1e-5), 0.0, 1.0), fade = t * t * (3.0 - 2.0 * t);
    float aa = smoothstep(0.0, 0.03, 1.0 - abs(2.0 * v_uv.x - 1.0));
    vec4 c = mix(u_Color_2, u_Color_1, v_uv.y) * 0.5;
    o_color = vec4(c.rgb * u_Brightness, c.a * u_GlobalOpacity * u_Opacity * fade * aa);
}
`;

class StopLine {
    constructor(scene) {
        this.s = scene;
        this.at = null;   // while it shows: the keys sent and when, the place, speed and end they are for
    }
    build() {
        const s = this.s, a = s.adapter, tok = (p) => tokens.token(s.pack, 'Surface.Scene.ADASInactive.' + p);
        const line = s.pack.element('TRANSFORM/UCC_Line'), glow = s.pack.element('TRANSFORM/UCC_Glow'), g = glow.uniforms;
        this.placeVal = a.value('float', [CFG.nearest]);
        const layer = (z, el, vs, fs, u) => {
            const l = a.mesh({ canvas: s.canvasD, class: 'content', z });
            a.part(l, 1, { vs, fs, state: el.state, counted: true, use: { Position: 'xyz', TextureCoordinate: 'xy' } });
            a.link(l, 1, 'u_cam', s.camVal);
            a.link(l, 1, 'u_pose', s.poseVal);
            a.link(l, 1, 'u_Place', this.placeVal);
            u = Object.assign({ u_Width: CFG.width, u_Thickness: CFG.thickness, u_HoverHeight: CFG.hover, u_Brightness: CFG.brightness }, u);
            for (const n of Object.keys(u)) a.uniform(l, 1, n, Array.isArray(u[n]) ? 'vec4' : null, u[n]);
            a.geometry(l, 1, s.pack.mesh(el.mesh));
            a.count(l, 1, 0);
            return l;
        };
        this.layers = [
            layer(380, line, LINE_VS, LINE_FS, { u_Length: CFG.length, u_Surface: tok('surface'), u_Edge: tok('edge'),
                u_GlowFade: CFG.glowFade, u_GlowOpacity: CFG.glowIntensity, u_Opacity: CFG.opacity }),
            layer(390, glow, GLOW_VS, GLOW_FS, { u_Taper: g.u_Taper.value, u_Emerge: CFG.emerge, u_Color_1: tok('main'), u_Color_2: tok('main'),
                u_FadeStart: g.u_FadeStart.value, u_FadeEnd: g.u_FadeEnd.value, u_Opacity: g.u_Opacity.value, u_GlobalOpacity: CFG.opacity })
        ];
        this.at = null;
    }
    // metres: to the stop line of a red light, or null; speed: m/s or null.
    // Returns the line's place, or null while it does not show.
    update(metres, speed, now) {
        const d = metres === null || metres === undefined ? null : place(metres), a = this.s.adapter;
        if (!this.layers) return d;
        if (d === null) {
            if (this.at) for (const l of this.layers) a.count(l, 1, 0);
            this.at = null;
            return null;
        }
        const v = speed > 0 ? speed : 0, was = this.at, t = was ? now - was.start : 0;
        const off = was ? Math.abs(Math.max(CFG.nearest, was.from - was.speed * t / 1000) - d) : 0, end = Math.max(CFG.nearest, d - v * STRETCH_MS / 1000);
        if (was && off <= Math.max(OFF, d * SHARE) && (t < STRETCH_MS - 100 || Math.abs(was.end - end) < 0.01)) return d;
        // From where it is drawn, unless this is another line.
        const drawn = was && off <= JUMP ? anim.sample(was.keys, t)[0] : d;
        const ms = Math.round(Math.min(STRETCH_MS, Math.max(v ? (d - end) / v * 1000 : 0, drawn === d ? 0 : GLIDE_MS)));
        const keys = anim.linear([drawn], [end], ms);
        if (ms > 0 && ms < STRETCH_MS) keys.push([STRETCH_MS, end]);
        a.animate(this.placeVal, 1, keys);
        if (!was) for (const l of this.layers) a.count(l, 1, 1);
        this.at = { keys, start: now, from: d, speed: v, end };
        return d;
    }
}
module.exports = { StopLine, CFG, place, STRETCH_MS, OFF };
