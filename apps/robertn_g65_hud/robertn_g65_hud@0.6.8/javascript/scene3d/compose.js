// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65's two composites onto the HUD (scene-spec Part A0, Part D
// R354, R335): the road canvas through the masking path (the screen mask
// at the top of the frame, and the own-lane path mask when one is
// shown), then the driving canvas over it. G65 resolves 4 samples here;
// we read the canvas once (it is resolved already where the renderer
// has multisampled canvases).
const glsl = require('./glsl');

// The G65 caps the path mask at 100 pieces; three vec4 arrays of 100 pass
// the display's 256 vertex uniform vectors, so one part holds 66 (our
// straight 030 centre line needs a few).
const MASK_CAP = 66;
// Frame placement on the 800×480 HUD target: the app's one G65 frame.
const FRAME = require('../frame030').G65_FRAME;

// R354: path masking draws a ribbon per instance (u_i0/u_i1 the four
// control points (X, Z), u_i2 = (StartFade, EndFade), u_i3.x the edge
// fade); width and edge fading are the animated mask (u_mask = (width,
// fading)). Without it one quad covers the frame.
const MASK_VS = glsl.CAMERA + glsl.POSE + glsl.BEZIER + glsl.CULL + `
uniform vec4 u_i0[${MASK_CAP}];
uniform vec4 u_i1[${MASK_CAP}];
uniform vec4 u_i2[${MASK_CAP}];
uniform float u_IsPathMasking;
uniform vec3 u_mask;
out vec3 v_clip;
out vec2 v_uv;
out vec4 v_fade;
out float v_edges;
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    int i = gl_InstanceID;
    vec4 clip;
    if (u_IsPathMasking > 0.5) {
        float t = A_POS.x + 0.5;
        vec2 a = u_i0[i].xy, b = u_i0[i].zw, c = u_i1[i].xy, d = u_i1[i].zw;
        vec3 p = bez(vec3(a.x, 0.0, a.y), vec3(b.x, 0.0, b.y), vec3(c.x, 0.0, c.y), vec3(d.x, 0.0, d.y), t);
        vec3 tg = dbez(vec3(a.x, 0.0, a.y), vec3(b.x, 0.0, b.y), vec3(c.x, 0.0, c.y), vec3(d.x, 0.0, d.y), t);
        vec2 n = side2(tg.xz);
        p.xz += n * A_POS.z * u_mask.x;
        clip = g65Clip(roadToScene(p));
        v_uv = vec2(A_POS.z + 0.5, t);
        v_fade = u_i2[i];
        v_edges = max(0.0, u_mask.y);
    } else {
        clip = 2.0 * vec4(-A_POS.x, A_POS.z, A_POS.y, 0.5);
        v_uv = vec2(0.0);
        v_fade = vec4(0.0);
        v_edges = 0.0;
    }
    v_clip = clip.xyw;
    gl_Position = clip;
}
`;
const MASK_FS = glsl.FADE + `
uniform sampler2D u_road;
uniform float u_IsPathMasking;
uniform float u_IsSceneMask;
uniform float u_GradientLength;
uniform float u_MaskPositionY;
uniform float u_SceneMaskOpacity;
in vec3 v_clip;
in vec2 v_uv;
in vec4 v_fade;
in float v_edges;
out vec4 o_color;
void main() {
    vec2 ndc = v_clip.xy / v_clip.z;
    ivec2 px = ivec2(clamp(floor((ndc * 0.5 + 0.5) * vec2(${FRAME.w}.0, ${FRAME.h}.0)), vec2(0.0), vec2(${FRAME.w - 1}.0, ${FRAME.h - 1}.0)));
    // The canvas copy holds its top row first.
    vec4 c = texelFetch(u_road, ivec2(px.x, ${FRAME.h - 1} - px.y), 0);
    float y = float(px.y) + 0.5, res = ${FRAME.h}.0;
    if (u_IsSceneMask > 0.5) {
        float lo = res - max(u_GradientLength + u_MaskPositionY, 0.001), hi = res - max(u_MaskPositionY, 0.0);
        c.a *= 1.0 - u_SceneMaskOpacity * clamp((y - lo) / (hi - lo), 0.0, 1.0);
    }
    if (u_IsPathMasking > 0.5) {
        c.a *= smoothstep(1.001, 1.0 - v_edges, abs(2.0 * v_uv.x - 1.0));
        c.a *= endFade(v_fade.xy, v_fade.zw, v_uv.y);
    }
    o_color = c;
}
`;
// R335: the driving canvas, already premultiplied by its blends.
const DRIVE_FS = `#version 300 es
precision highp float;
uniform sampler2D u_drive;
in vec2 v_uv;
out vec4 o_color;
void main() { o_color = texture(u_drive, v_uv); }
`;
const DRIVE_VS = `#version 300 es
in vec2 a_position;
uniform mat4 u_mvp;
out vec2 v_uv;
void main() {
    v_uv = vec2(a_position.x, 1.0 - a_position.y);
    gl_Position = u_mvp * vec4(a_position, 0.0, 1.0);
}
`;
// R352 Vignette (scene-spec Part D): a full-frame quad drawn black over
// the elements (order 420, before the iconic element) with alpha from the
// scene's vignette mask texture (T_Vignette_sHUD_Mask01, 400x240, its
// right half mirrored onto the left), everything outside the texture
// opaque, and the scene mask (Interface_Vignette MaskAll) over all of it.
// Black emits no light on the HUD: it cuts the road away towards the
// frame's top and bottom.
const VIGNETTE_VS = `
uniform vec2 u_Scale;
uniform vec2 u_Offset;
uniform float u_IsMirrored;
out vec2 v_uv;
void main() {
    vec2 p = A_POS.xy;
    float u = u_IsMirrored > 0.5 ? u_Scale.x * p.x : u_Scale.x * p.x * 0.5 + 0.5;
    v_uv = vec2(u, 1.0 - (u_Scale.y * p.y * 0.5 + 0.5)) + vec2(-2.0 * u_Offset.x, u_Offset.y);
    gl_Position = vec4(p, 0.0, 1.0);
}
`;
const VIGNETTE_FS = `
uniform sampler2D u_VignetteTexture;
uniform float u_Opacity;
uniform float u_SceneMask;
in vec2 v_uv;
out vec4 o_color;
void main() {
    vec2 out1 = step(vec2(1.0), v_uv) + step(v_uv, vec2(-1.0, 0.0));
    float a = clamp(texture(u_VignetteTexture, v_uv).r + length(out1) + clamp(u_SceneMask, 0.0, 1.0), 0.0, 1.0);
    o_color = vec4(0.0, 0.0, 0.0, a * u_Opacity);
}
`;
// The quad as two front-facing triangles over clip space.
const VIGNETTE_QUAD = { vertices: 4, indices: new Uint16Array([0, 1, 2, 2, 1, 3]),
    attrs: { Position: { comps: 3, data: new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]) } } };
// A mask model: pieces in the SAND frame (x, y) with fades.
// REDUCED: the centre line, extended 40 m back along its start tangent
// (Part C §5.6). COMBINED is built by the dynamic road.
function reduced(centre) {
    if (!centre || !centre.length) return [];
    const p = centre[0], t = [p[1][0] - p[0][0], p[1][1] - p[0][1]], l = Math.hypot(t[0], t[1]) || 1;
    const back = [p[0][0] - t[0] / l * 40, p[0][1] - t[1] / l * 40];
    const ext = [back, [back[0] + (p[0][0] - back[0]) * 0.333, back[1] + (p[0][1] - back[1]) * 0.333],
        [back[0] + (p[0][0] - back[0]) * 0.666, back[1] + (p[0][1] - back[1]) * 0.666], p[0]];
    return [ext].concat(centre).slice(0, MASK_CAP);
}
function maskRows(pieces) {
    return pieces.map((p) => [-p[0][0], p[0][1], -p[1][0], p[1][1], -p[2][0], p[2][1], -p[3][0], p[3][1], 1, 1, 1, 1]);
}
// Mask type → width and edge fading (RoadMaskSettings).
const MASK = { NO_MASK: null, REDUCED_MASK: [13, 0.7, 0], COMBINED_MASK: [90, 0.9, 0], ANIMATION_MS: 1000 };
module.exports = { FRAME, MASK_CAP, MASK_VS, MASK_FS, DRIVE_VS, DRIVE_FS, VIGNETTE_VS, VIGNETTE_FS, VIGNETTE_QUAD, reduced, maskRows, MASK };
