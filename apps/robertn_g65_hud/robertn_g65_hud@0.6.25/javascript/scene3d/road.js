// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 road (scene-spec Part C §3–6, Part D §2): lane surfaces,
// boundary backgrounds, markings, own-lane highlight, lane cover and
// ramps, as instanced cubic pieces bent on the GPU. This module turns a
// road model into instance arrays and defines the parts that draw them;
// scene.js owns the layers.
//
// A road model, all in the SAND map frame (x forward, y left, metres):
//   lanes:      [{ left: [piece], right: [piece] }]   (pieces paired)
//   boundaries: [{ pieces: [piece], type: SAND type, outer: bool }]
//   highlight:  [{ cp: [[X,Y,Z] x4] scene, width, tor: [r0,r1,w0,w1] }]
//   ramps:      [{ left, right: piece, widths: [L,R,F,Rear], fading, sides }]
// A piece is four [x, y] control points (spline.js).
const spline = require('./spline');
const glsl = require('./glsl');
const profile = require('./profile');

// SHUD road configuration (Part C §3.5, ShudHigh: the lane-level road the
// slope filter serves; the app's lane-marking settings default to it). The
// dash pattern is the profile's (profile.js: the scene's 9 m period or
// ShudHigh's 12.5 m dash and 25 m gap).
const CONFIG = {
    markingWidth: 0.275, backgroundWidth: 1.0, doubleScale: 2.75, outerScale: 1.0, innerScale: 1.0,
    solidHeight: 0.10, dashedHeight: 0.0, dashLength: profile.value('dash').length, dashSpacing: profile.value('dash').spacing, dashGradient: 0,
    dashedType: 'Dashed', separatorType: 'Solid', showBackground: true, laneWidth: 3.5
};
// SAND boundary type → marking type (RamsesLaneMarkingType values).
const MARK = { Unknown: 0, Dashed: 1, Solid: 2, Dotted: 3, DoubleLinesUnknown: 4, DoubleLinesSolidDashed: 5,
    DoubleLinesDashedSolid: 6, DoubleLinesSolidSolid: 7, DoubleLinesDashedDashed: 8, Invalid: 18 };
function markType(sand) {
    switch (sand) {
    case 'NO_BOUNDARY': return MARK.Invalid;
    case 'CURB': case 'ROAD_EDGE': case 'SOLID': return MARK.Solid;
    case 'DASHED': return MARK[CONFIG.dashedType];
    case 'DOUBLE_LINE_SOLID_SOLID': return MARK.DoubleLinesSolidSolid;
    case 'DOUBLE_LINE_SOLID_DASHED': return MARK.DoubleLinesSolidDashed;
    case 'DOUBLE_LINE_DASHED_SOLID': return MARK.DoubleLinesDashedSolid;
    case 'TRAFFIC_SEPARATOR': return MARK[CONFIG.separatorType];
    default: return MARK.Unknown;
    }
}
const DASHED = new Set([MARK.Dashed, MARK.Dotted, MARK.DoubleLinesSolidDashed, MARK.DoubleLinesDashedSolid,
    MARK.DoubleLinesDashedDashed]);
// Width scale: double and separator types (switch keys 6–9) take the
// double scale, outer boundaries the outer one.
function widthScale(sand, outer) {
    if (/^DOUBLE_LINE|^TRAFFIC_SEPARATOR/.test(sand)) return CONFIG.doubleScale;
    return outer ? CONFIG.outerScale : CONFIG.innerScale;
}
// Dash stretch so a boundary holds whole periods (calculateMarkingScale).
function dashScale(sand, length) {
    if (sand === 'UNKNOWN' || sand === 'SOLID' || sand === 'NO_BOUNDARY' || length <= 1) return 1;
    const T = CONFIG.dashLength + CONFIG.dashSpacing;
    let n = length - length % T;
    if (length % T > T / 2) n += T;
    return Math.max(n, 1) / length;
}

// Caps (Part B §B.1). A part holds as many instances as its vec4 arrays
// fit in 200 of the display's 256 vertex uniform vectors (the rest for
// the shader's other uniforms; PROTOCOL.md "Instance data") and in the
// part's 4096 numbers.
const CAPS = { lanes: 1600, background: 1600, markings: 1600, markingsFade: 800, highlight: 200, ramps: 200 };
const PER_PART = 240;
const perPart = (arrays) => Math.min(PER_PART, Math.floor(200 / arrays), Math.floor(3968 / (arrays * 4)));
const scene = (p) => [-p[0], p[1]]; // SAND (x, y) → scene plane (X, Z)

function build(model) {
    const lanes = [], bg = [], marks = [], hl = [], ramps = [];
    // Metres of road to a dash and its gap, null without a dashed line.
    let dashPeriod = null;
    for (const l of model.lanes || []) {
        const n = Math.min(l.left.length, l.right.length);
        for (let i = 0; i < n; ++i) {
            if (spline.degraded(l.left[i]) && spline.degraded(l.right[i])) continue;
            const L = l.left[i].map(scene), R = l.right[i].map(scene);
            lanes.push([L[0][0], L[0][1], L[1][0], L[1][1], L[2][0], L[2][1], L[3][0], L[3][1],
                R[0][0], R[0][1], R[1][0], R[1][1], R[2][0], R[2][1], R[3][0], R[3][1]]);
        }
    }
    for (const b of model.boundaries || []) {
        const type = markType(b.type);
        if (type === MARK.Invalid) continue;
        const pieces = b.pieces.filter((p) => !spline.degraded(p));
        const total = pieces.reduce((s, p) => s + spline.chord(p), 0);
        const s = dashScale(b.type, total);
        if (DASHED.has(type)) dashPeriod = (CONFIG.dashLength + CONFIG.dashSpacing) / s;
        // A row may carry its own width and dash offset (as the scene's
        // marking rows do); else the configuration's.
        const width = b.width !== undefined ? b.width : CONFIG.markingWidth * widthScale(b.type, b.outer);
        const height = DASHED.has(type) ? CONFIG.dashedHeight : CONFIG.solidHeight;
        let offset = b.offset !== undefined ? b.offset : -(CONFIG.dashSpacing / 2) * ((CONFIG.dashLength + CONFIG.dashSpacing) / 18) * s;
        for (const p of pieces) {
            const q = p.map(scene), cp = [q[0][0], q[0][1], q[1][0], q[1][1], q[2][0], q[2][1], q[3][0], q[3][1]];
            if (CONFIG.showBackground) bg.push(cp);
            const length = spline.chord(p) * s;
            // Outer boundaries carry +100 in the type: the camera's outer
            // lane scale applies to them (u_wscale), the inner to others.
            marks.push(cp.concat([height, type + (b.outer ? 100 : 0), length, width, offset, CONFIG.doubleScale * width, 0, 0]));
            offset += length;
        }
    }
    for (const h of model.highlight || []) {
        const c = h.cp;
        hl.push([c[0][0], c[0][2], c[1][0], c[1][2], c[2][0], c[2][2], c[3][0], c[3][2], h.width, 0, 0, 0]
            .concat(h.tor || [0, 0, 0, 0]));
    }
    for (const r of model.ramps || []) {
        const L = r.left.map(scene), R = r.right.map(scene);
        ramps.push([L[0][0], L[0][1], L[1][0], L[1][1], L[2][0], L[2][1], L[3][0], L[3][1],
            R[0][0], R[0][1], R[1][0], R[1][1], R[2][0], R[2][1], R[3][0], R[3][1]]
            .concat(r.widths, r.fading, r.sides));
    }
    const cap = (a, n) => a.slice(0, n);
    return { dashPeriod, lanes: cap(lanes, CAPS.lanes), background: cap(bg, CAPS.background), markings: cap(marks, CAPS.markings),
        markingsFade: [], highlight: cap(hl, CAPS.highlight), ramps: cap(ramps, CAPS.ramps) };
}

// The generic road (Part C §6.4): a straight centre line from 200 m
// behind to `length` ahead, one lane of 3.5 m with SOLID boundaries,
// and the static fading (§5.2).
function staticModel(length) {
    if (!(length > 0)) return { lanes: [], boundaries: [], highlight: [] };
    const centre = [spline.straight([-200, 0], [0, 0]), spline.straight([0, 0], [length, 0])];
    const half = CONFIG.laneWidth / 2;
    const left = centre.map((p) => spline.offset(p, half)), right = centre.map((p) => spline.offset(p, -half));
    return {
        centre,
        lanes: [{ left, right }],
        boundaries: [{ pieces: left, type: 'SOLID', outer: true }, { pieces: right, type: 'SOLID', outer: true }],
        highlight: [{ cp: [[50, 0, 0], [0, 0, 0], [-50, 0, 0], [-1000, 0, 0]], width: 0, tor: [0, 0, 0, 0] }],
        fading: 'static'
    };
}
// Highlight and lane cover settings for the two fadings (§5.2).
function fading(kind) {
    return kind === 'static' ? { highlightOpacity: 0, cover: { position: 2, smoothness: 0.05, width: 100 }, coverOpacity: 1 } :
        { highlightOpacity: 1, cover: null, coverOpacity: 0 };
}

// Shaders ------------------------------------------------------------
// Array sizes are filled in per element (@N@: its instances a part).
const instanceArrays = (k) => Array.from({ length: k }, (_, i) => 'uniform vec4 u_i' + i + '[@N@];').join('\n');
const VS_HEAD = glsl.CAMERA + glsl.POSE + glsl.BEZIER + glsl.CULL;
// A point of the road kept between its edges while a lane comes or goes
// (lanesweep.js). The scene's +Z is left, −X ahead.
const IN_LANES = `
uniform vec4 u_edge;
uniform vec3 u_front;
vec3 inLanes(vec3 p) {
    vec2 e = mix(u_edge.xz, u_edge.yw, smoothstep(u_front.xy, u_front.xy + u_front.z, vec2(-p.x)));
    return vec3(p.x, p.y, clamp(p.z, -e.y, e.x));
}
`;
const at3 = (a, sw, y) => 'vec3(' + a + '.' + sw[0] + ', ' + (y || '0.0') + ', ' + a + '.' + sw[1] + ')';

// R342 RoadSurface (plain): the strip between two edge curves.
const LANE_VS = VS_HEAD + instanceArrays(4) + IN_LANES + `
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    int i = gl_InstanceID;
    float t = A_POS.x + 0.5;
    vec3 l = bez(${at3('u_i0[i]', 'xy')}, ${at3('u_i0[i]', 'zw')}, ${at3('u_i1[i]', 'xy')}, ${at3('u_i1[i]', 'zw')}, t);
    vec3 r = bez(${at3('u_i2[i]', 'xy')}, ${at3('u_i2[i]', 'zw')}, ${at3('u_i3[i]', 'xy')}, ${at3('u_i3[i]', 'zw')}, t);
    gl_Position = g65Clip(roadToScene(mix(inLanes(l), inLanes(r), A_POS.z + 0.5)));
}
`;
const SURFACE_FS = `
uniform vec4 u_Color_Lane;
uniform float u_Brightness;
uniform float u_Opacity;
out vec4 o_color;
void main() {
    o_color = vec4(u_Color_Lane.rgb * u_Brightness, u_Color_Lane.a * u_Opacity);
}
`;
// R331 RoadSurface IS_BOUNDARY: a band of u_Width (+ u_AddWidth) under
// one boundary piece.
const BG_VS = VS_HEAD + instanceArrays(2) + IN_LANES + `
uniform float u_Width;
uniform float u_AddWidth;
out float v_g;
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    int i = gl_InstanceID;
    float t = A_POS.x + 0.5;
    vec3 a = ${at3('u_i0[i]', 'xy')}, b = ${at3('u_i0[i]', 'zw')}, c = ${at3('u_i1[i]', 'xy')}, d = ${at3('u_i1[i]', 'zw')};
    vec3 p = inLanes(bez(a, b, c, d, t)) + side3(dbez(a, b, c, d, t)) * A_POS.z * (-u_Width - max(u_AddWidth, 0.0));
    v_g = A_POS.z;
    gl_Position = g65Clip(roadToScene(p));
}
`;
const BG_FS = `
uniform vec4 u_Color_Lane;
uniform float u_Brightness;
uniform float u_Opacity;
uniform float u_Width;
uniform float u_AddWidth;
uniform float u_EdgeGradient;
in float v_g;
out vec4 o_color;
void main() {
    float a = u_Color_Lane.a;
    if (u_AddWidth > 0.0) {
        float f = 1.0 / (u_Width + u_AddWidth);
        float start = 1.0 - mix(u_AddWidth * f, 0.0, step(0.0, u_EdgeGradient) * min(1.0, u_EdgeGradient));
        if (u_EdgeGradient <= 0.0) start += u_EdgeGradient * u_Width * f;
        a *= smoothstep(1.0, min(start, 0.9999), abs(2.0 * v_g));
    }
    o_color = vec4(u_Color_Lane.rgb * u_Brightness, a * u_Opacity);
}
`;
// R329 / R343 BoundaryMarkings (and the fading copy): a tent-shaped
// ribbon whose paint pattern the fragment stage draws.
function markingsVs(fade) {
    return VS_HEAD + instanceArrays(fade ? 5 : 4) + IN_LANES + `
uniform float u_Dash_TotalLength;
uniform float u_DashShift;   // the road driven, in dash periods
uniform vec3 u_wscale;   // camera inner, outer lane boundary width scale
out vec3 v_world;
out vec2 v_uv;
out float v_type;
out float v_width;
out float v_gap;
out float v_colorize;
${fade ? 'out vec4 v_fade;\nout float v_t;' : ''}
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    int i = gl_InstanceID;
    vec4 m = u_i2[i], k = u_i3[i];
    float t = A_POS.x + 0.5, z = A_POS.z;
    float outer = step(50.0, m.y), mt = m.y - 100.0 * outer;
    // Double lines and separators keep their own scale.
    float cam = mt > 3.5 && mt < 8.5 ? 1.0 : mix(u_wscale.x, u_wscale.y, outer);
    float h = m.x, len = m.z, w = m.w * cam;
    vec3 a = ${at3('u_i0[i]', 'xy', 'h')}, b = ${at3('u_i0[i]', 'zw', 'h')}, c = ${at3('u_i1[i]', 'xy', 'h')}, d = ${at3('u_i1[i]', 'zw', 'h')};
    vec3 p = inLanes(bez(a, b, c, d, t));
    p.y *= 1.0 - abs(2.0 * z);
    vec3 fa = vec3(a.x, 0.0, a.z), fb = vec3(b.x, 0.0, b.z), fc = vec3(c.x, 0.0, c.z), fd = vec3(d.x, 0.0, d.z);
    vec3 tg = dbez(fa, fb, fc, fd, t);
    p += side3(tg) * z * (-w);
    float ang = radians(clamp(k.w, -80.0, 80.0));
    p -= tg * z * tan(ang) * w / max(len, 1e-4);
    vec3 world = roadToScene(p);
    v_world = world;
    v_uv = vec2(z + 0.5, (t * len + k.x) / u_Dash_TotalLength + u_DashShift);
    v_type = mt;
    v_width = w;
    v_gap = k.y * w / max(m.w, 1e-4);
    v_colorize = k.z;
    ${fade ? 'v_fade = u_i4[i];\n    v_t = t;' : ''}
    gl_Position = g65Clip(world);
}
`;
}
function markingsFs(fade) {
    return (fade ? glsl.FADE : '') + `
uniform float u_Dash_Limit;
uniform float u_DashGradient;
uniform float u_Opacity;
uniform float u_Brightness;
uniform vec4 u_Color_BoundaryMarkings;
uniform vec4 u_Color_BoundaryMarkingsTwo;
uniform vec4 u_Color_BoundaryMarkings_Construction;
uniform vec4 u_Color_BoundaryMarkings_ConstructionTwo;
uniform vec2 u_MaskPosition;
uniform vec2 u_MaskScale;
uniform vec2 u_MaskFade;
uniform float u_ColorGradientOffsetY;
uniform float u_EnableColorGradient;
uniform float u_EnableColorGradient2;
uniform vec2 u_ColorGradient;
uniform vec2 u_Resolution;
in vec3 v_world;
in vec2 v_uv;
in float v_type;
in float v_width;
in float v_gap;
in float v_colorize;
${fade ? 'in vec4 v_fade;\nin float v_t;' : ''}
out vec4 o_color;
// 1 in a gap, 0 on paint; paint covers [0, L] of each period.
float gapAt(float v) {
    float l = u_Dash_Limit, g = clamp(u_DashGradient, 0.0001, 1.0);
    float tri = 1.0 - abs(2.0 * fract(v - l * 0.5) - 1.0);
    return smoothstep(l * (1.0 - g), l, tri);
}
float pick(float k) { return 1.0 - min(1.0, abs(v_type - k)); }
void main() {
    float u = v_uv.x, v = v_uv.y, w = max(v_width, 1e-4);
    float dash = gapAt(v), left = u < 0.5 ? 1.0 : 0.0;
    float gap = pick(0.0) + pick(1.0) * dash + pick(3.0) * gapAt(2.0 * v)
        + pick(5.0) * (1.0 - left) * dash + pick(6.0) * left * dash + pick(8.0) * dash;
    float paint = 1.0 - gap;
    float side = abs(2.0 * u - 1.0);
    if (v_type > 3.5) paint *= smoothstep(-0.1 / w, 0.0, side - clamp(v_gap / w, 0.0, 1.0));
    float edge = smoothstep(1.0 - 0.1 / w, 1.0, side);
    if (u_MaskScale.x > 0.0 && u_MaskScale.y > 0.0) {
        float r = u_MaskFade.x, f = u_MaskFade.y;
        float ellipse = smoothstep(r + f, r + 0.001, length((-v_world.xz - u_MaskPosition) / max(vec2(0.001), u_MaskScale)));
        paint -= edge * ellipse;
    }
    paint = clamp(paint, 0.0, 1.0);
    vec4 c = mix(u_Color_BoundaryMarkings, u_Color_BoundaryMarkings_Construction, v_colorize);
    if (u_ColorGradient.x > 0.0 || u_ColorGradient.y > 0.0) {
        vec4 c2 = mix(u_Color_BoundaryMarkingsTwo, u_Color_BoundaryMarkings_ConstructionTwo, v_colorize);
        float s = clamp(((gl_FragCoord.y + u_ColorGradientOffsetY) / u_Resolution.y - u_ColorGradient.x) /
            (u_ColorGradient.y - u_ColorGradient.x), 0.0, 1.0);
        c = mix(c, c2, s * clamp(max(u_EnableColorGradient, u_EnableColorGradient2), 0.0, 1.0));
    }
    float a = c.a * paint;
    ${fade ? 'a *= endFade(v_fade.xy, v_fade.zw, v_t);' : ''}
    o_color = vec4(c.rgb * u_Brightness, a * u_Opacity);
}
`;
}
// R359 Highlight and R328 LaneCover share the highlight instances:
// u_i0/u_i1 the four control points (X, Z), u_i2.x the width, u_i3 the
// take-over fading.
const HL_VS = VS_HEAD + instanceArrays(4) + `
out vec2 v_uv;
out float v_x;
out vec2 v_ends;
out vec4 v_tor;
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    int i = gl_InstanceID;
    float t = A_POS.x + 0.5;
    vec3 a = ${at3('u_i0[i]', 'xy')}, b = ${at3('u_i0[i]', 'zw')}, c = ${at3('u_i1[i]', 'xy')}, d = ${at3('u_i1[i]', 'zw')};
    vec3 p = bez(a, b, c, d, t) + side3(dbez(a, b, c, d, t)) * A_POS.z * (-u_i2[i].x);
    v_uv = vec2(A_POS.z + 0.5, t);
    v_x = p.x;
    v_ends = vec2(a.x, d.x);
    v_tor = u_i3[i];
    gl_Position = g65Clip(roadToScene(p));
}
`;
const HL_FS = `
uniform float u_LSA_Thickness;
uniform float u_TOR_Type;
uniform float u_TOR_Thickness;
uniform vec4 u_Color_HAF;
uniform vec4 u_Color_TOR;
uniform float u_Opacity;
uniform float u_Brightness;
in vec2 v_uv;
in float v_x;
in vec2 v_ends;
in vec4 v_tor;
out vec4 o_color;
float lin(float x, float x0, float x1, float y0, float y1) {
    return mix(y0, y1, clamp((x - x0) / max(x1 - x0, 1e-6), 0.0, 1.0));
}
void main() {
    vec2 uv = abs(v_uv - 0.5) * 2.0;
    uv.x += 0.175;
    float th = mix(0.125, 0.975, 1.0 - u_LSA_Thickness);
    float line = (smoothstep(1.0, 0.975, uv.x) - smoothstep(th + 0.025, th, uv.x)) * 1.25;
    float ground = 0.5 * smoothstep(th + 0.2, th - 0.2, uv.x);
    float y = abs(v_x - v_ends.x) / max(abs(v_ends.y - v_ends.x), 1e-6);
    float r0 = v_tor.x, r1 = v_tor.y, w0 = v_tor.z, w1 = v_tor.w;
    float mid = (r0 + r1) * 0.5, wm = (w0 + w1) * 0.5;
    float span = abs(r1 - r0);
    float gap = clamp(clamp(u_TOR_Thickness, 0.0, 1.0) * span, 1e-6, max(span - 1e-6, 1e-6)) * 0.5;
    float f = y < mid ? lin(y, r0, mid - gap, w0, wm) : lin(y, mid + gap, r1, wm, w1);
    float fA = 1.0 - 2.0 * clamp(f - 0.5, 0.0, 0.5);
    float fT = 2.0 * clamp(abs(f), 0.0, 0.5);
    int type = int(u_TOR_Type + 0.5);
    vec3 rgb = u_Color_HAF.rgb;
    float a;
    if (type == 1) { ground *= fA; a = ground + line; }
    else if (type == 2) { a = (ground + line) * fA; }
    else if (type == 3 || type == 4 || type == 5) {
        if (type >= 4) line *= clamp(pow(1.0 - fT, 4.0), 0.0, 1.0);
        float weight = type >= 4 ? fT * ground * u_Color_TOR.a : fT * clamp(ground - line, 0.0, 1.0) * u_Color_TOR.a;
        if (type == 5) ground = mix(ground * (fT + 1.0 - line), smoothstep(1.025, 0.975, uv.x), fT);
        else ground *= fT + 1.0;
        rgb = mix(u_Color_HAF.rgb, u_Color_TOR.rgb, weight);
        a = (ground + line) * fA * u_Color_HAF.a;
    } else if (type == 6) {
        ground *= (fT + 1.0) * fA;
        rgb = mix(u_Color_HAF.rgb, u_Color_TOR.rgb, fT * clamp(ground - line, 0.0, 1.0) * u_Color_TOR.a);
        a = (ground + line) * u_Color_HAF.a;
    } else { a = ground + line; }
    if (type < 3) a *= u_Color_HAF.a;
    o_color = vec4(rgb * u_Brightness, a * u_Opacity);
}
`;
const COVER_VS = VS_HEAD + instanceArrays(2) + `
uniform float u_Width_Left;
uniform float u_Width_Right;
out vec2 v_uv;
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    int i = gl_InstanceID;
    float t = A_POS.x + 0.5, z = A_POS.z;
    vec3 a = ${at3('u_i0[i]', 'xy')}, b = ${at3('u_i0[i]', 'zw')}, c = ${at3('u_i1[i]', 'xy')}, d = ${at3('u_i1[i]', 'zw')};
    float width = z <= 0.0 ? 2.0 * u_Width_Right : 2.0 * u_Width_Left;
    vec3 p = bez(a, b, c, d, t) + side3(dbez(a, b, c, d, t)) * z * width;
    v_uv = vec2(z + 0.5, t);
    gl_Position = g65Clip(roadToScene(p));
}
`;
const COVER_FS = `
uniform float u_Width_Left;
uniform float u_Width_Right;
uniform float u_Gradient_Position_Left;
uniform float u_Gradient_Position_Right;
uniform float u_Gradient_Smoothness_Left;
uniform float u_Gradient_Smoothness_Right;
uniform float u_Opacity;
in vec2 v_uv;
out vec4 o_color;
void main() {
    float pl = 0.5 + u_Gradient_Position_Left / u_Width_Left, pr = 0.5 - u_Gradient_Position_Right / u_Width_Right;
    float sl = max(0.1 * u_Gradient_Smoothness_Left, 1e-5), sr = max(0.1 * u_Gradient_Smoothness_Right, 1e-5);
    float cover = smoothstep(pl - sl, pl + sl, v_uv.x) + smoothstep(pr + sr, pr - sr, v_uv.x);
    o_color = vec4(vec3(cover), cover * u_Opacity);
}
`;
// R358 Ramps: a black occluder at the start or end of a lane, extended
// past its piece and to the sides, its four corners faded.
const RAMP_VS = VS_HEAD + instanceArrays(7) + `
uniform float u_Depth;
out vec2 v_uv;
out vec4 v_fading;
out vec4 v_sides;
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    int i = gl_InstanceID;
    vec4 w = u_i4[i];
    float x = A_POS.x, z = A_POS.z;
    float t = x + 0.5 + (x <= 0.0 ? w.z * x : w.w * x);
    vec3 la = ${at3('u_i0[i]', 'xy')}, lb = ${at3('u_i0[i]', 'zw')}, lc = ${at3('u_i1[i]', 'xy')}, ld = ${at3('u_i1[i]', 'zw')};
    vec3 ra = ${at3('u_i2[i]', 'xy')}, rb = ${at3('u_i2[i]', 'zw')}, rc = ${at3('u_i3[i]', 'xy')}, rd = ${at3('u_i3[i]', 'zw')};
    vec3 p = mix(bez(la, lb, lc, ld, t), bez(ra, rb, rc, rd, t), z + 0.5);
    p += side3(dbez(la, lb, lc, ld, t)) * (0.5 - z) * abs(w.x);
    p -= side3(dbez(ra, rb, rc, rd, t)) * (z + 0.5) * abs(w.y);
    p.y = A_POS.y * u_Depth;
    vec2 uv = A_UV0;
    v_uv = vec2(t, z + 0.5);
    v_fading = u_i5[i];
    vec4 mask = vec4(uv.y <= 0.25 ? 1.0 : 0.0, uv.y >= 0.75 ? 1.0 : 0.0, uv.x <= 0.25 ? 1.0 : 0.0, uv.x >= 0.75 ? 1.0 : 0.0);
    v_sides = mix(1.0 - mask, vec4(1.0), u_i6[i]);
    gl_Position = g65Clip(roadToScene(p));
}
`;
const RAMP_FS = `
uniform float u_Opacity;
in vec2 v_uv;
in vec4 v_fading;
in vec4 v_sides;
out vec4 o_color;
void main() {
    float a = mix(mix(v_fading.x, v_fading.y, v_uv.x), mix(v_fading.z, v_fading.w, v_uv.x), v_uv.y);
    o_color = vec4(0.0, 0.0, 0.0, a * v_sides.x * v_sides.y * v_sides.z * v_sides.w * u_Opacity);
}
`;

// The parts of the road, in G65 draw order: element name in the scene,
// its template mesh, instance arrays, cap and shaders.
const ELEMENT_LIST = [
    { key: 'background', element: 'Mesh_BoundaryBG', order: 100, arrays: 2, cap: CAPS.background, vs: BG_VS, fs: BG_FS },
    { key: 'lanes', element: 'Mesh_LaneSegments', order: 150, arrays: 4, cap: CAPS.lanes, vs: LANE_VS, fs: SURFACE_FS },
    { key: 'markings', element: 'Mesh_BoundaryMarkings', order: 200, arrays: 4, cap: CAPS.markings, vs: markingsVs(false), fs: markingsFs(false) },
    { key: 'markingsFade', element: 'Mesh_BoundaryMarkingsFade', order: 200, arrays: 5, cap: CAPS.markingsFade, vs: markingsVs(true), fs: markingsFs(true) },
    { key: 'highlight', element: 'Mesh_Highlight', order: 300, arrays: 4, cap: CAPS.highlight, vs: HL_VS, fs: HL_FS, group: 'top' },
    { key: 'cover', element: 'Mesh_Cover', order: 350, arrays: 2, cap: CAPS.highlight, vs: COVER_VS, fs: COVER_FS, source: 'highlight', group: 'top' },
    { key: 'ramps', element: 'Mesh_Ramps', order: 500, arrays: 7, cap: CAPS.ramps, vs: RAMP_VS, fs: RAMP_FS, group: 'top',
        use: { Position: 'xyz', TextureCoordinate: 'xy' } }
];
const ELEMENTS = ELEMENT_LIST.map((e) => {
    const per = perPart(e.arrays);
    return Object.assign({}, e, { per, parts: Math.ceil(e.cap / per), vs: e.vs.replace(/@N@/g, per),
        use: e.use || { Position: 'xyz' } });
});
// Instance rows → per-part vec4 arrays (zero padded to PER_PART).
function chunks(rows, arrays, per) {
    const parts = [];
    for (let s = 0; s < rows.length; s += per) {
        const slice = rows.slice(s, s + per), out = [];
        for (let a = 0; a < arrays; ++a) {
            const v = new Array(per * 4).fill(0);
            slice.forEach((r, i) => { for (let c = 0; c < 4; ++c) v[i * 4 + c] = r[a * 4 + c] || 0; });
            out.push(v);
        }
        parts.push({ count: slice.length, arrays: out });
    }
    return parts;
}
module.exports = { CONFIG, CAPS, PER_PART, MARK, ELEMENTS, build, staticModel, fading, chunks, markType, dashScale };
