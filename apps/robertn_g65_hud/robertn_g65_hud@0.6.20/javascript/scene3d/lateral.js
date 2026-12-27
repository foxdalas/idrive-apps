// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 lateral-assistance elements (scene-spec Part F §4–6, Part D
// R341/R330/R325/R327/R332/R364): lane-keeping (LSA) lines with their
// hands-off walls, lane-change warning (LCW) bands, the emergency-corridor
// (RGA) band and the automatic lane-change (ALC) arrow. Our own logic and
// GLSL from the spec maths.
//
// Geometry is the ego lane's centre line in the road frame, offset to the
// lane edges and rebuilt only when a length or state changes; lengths
// grow, opacities fade and the arrow moves by renderer animations.
const glsl = require('./glsl');
const anim = require('./anim');
const spline = require('./spline');
const tokens = require('./tokens');
const mix = require('./mix');
const acc = require('./acc');
const { Linked } = require('./camstate');
const { trim } = require('./ribbon');

const LANE = 3.5, CAP = 50, GEOMETRY = 200;
// Shape values marked P are the profile's (profile.js).
const P = require('./profile');
const PL = P.value('lsa'), PA = P.value('alc');
const LSA = { maxOpacity: 1, hover: 0.075, thickness: PL.thickness, glowIntensity: 0.35, brightness: 1, edgeWidth: PL.edgeWidth,
    width: 0.25, glowFade: PL.glowFade, fadeMax: PL.fadeMax, fadeMin: 0, hooOpacity: 1, hooEmerge: 2, hooOffsetZ: 0.1,
    hooOffsetZTop: 0.75, emerge: 1, fadeMs: 500, growMsPerM: 14, tolerance: 3, emergencyOffset: 0.25 };
// camera.lsaLine width factors (AppSettingsModel).
const LSA_WIDTH = { DEFAULT: [1], MANEUVER: [2.1], PREVIEW: [1.8], HIGHWAY: [1.8] };
const LCW = { offsetX: 0.05, scaleX: 1, width: 3, length: 30, fadeMs: 200 };
const RGA = { hatchScale: 0.8, hatchAngle: 28, width: 2, lateral: 0.4857, fadeMs: 500, defaultLength: 200 };
const ALC = { tipLength: PA.tipLength, tipWidth: PA.tipWidth, tailWidth: PA.tailWidth, opacity: 1, tailX: -2,
    hover: PA.hover, thickness: PA.thickness, glowFade: PA.glowFade, glowIntensity: PA.glowIntensity, small: { curvature: 0.65, angle: 12.5, x: -9, z: 0.55 },
    big: { x: -20 }, maxAngle: 20, ms: 500, bigMs: 100 };

// Local smoothstep that also takes a falling edge (e0 > e1).
const SSTEP = `
float g65ss(float e0, float e1, float x) {
    float t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
}
`;
// One instance per cubic piece: CP0..3 (X, Z), piece and accumulated
// length; t along the piece, U along the whole line.
const STRIP = glsl.CAMERA + glsl.POSE + glsl.BEZIER + glsl.CULL + SSTEP + `
uniform vec4 u_i0[${CAP}];
uniform vec4 u_i1[${CAP}];
uniform vec4 u_i2[${CAP}];
uniform float u_TotalLength;
vec3 g65a, g65b, g65c, g65d;
void g65Piece() {
    int i = gl_InstanceID;
    g65a = vec3(u_i0[i].x, 0.0, u_i0[i].y); g65b = vec3(u_i0[i].z, 0.0, u_i0[i].w);
    g65c = vec3(u_i1[i].x, 0.0, u_i1[i].y); g65d = vec3(u_i1[i].z, 0.0, u_i1[i].w);
}
float g65U(float t) { return (t * u_i2[gl_InstanceID].x + u_i2[gl_InstanceID].y) / max(u_TotalLength, 0.0001); }
`;
// R337-style distance fade shared by R330/R341.
const DFADE = `
float g65DistanceFade(float u, float fadeIn, bool noFadeIn) {
    float d = u_Distance / max(0.0001, max(u_Distance, u_TotalLength));
    float fi = noFadeIn ? 1.0 : clamp(u / max(fadeIn, 0.0001), 0.0, 1.0);
    return (1.0 - smoothstep(d - max(u_FadeMax, 0.001), d, u)) * (1.0 - pow(1.0 - fi, clamp(u_FadeRamp, 1.0, 10.0)));
}
`;

// R341 LSA line.
const LINE_VS = STRIP + `
uniform float u_TotalCount;
uniform float u_OffsetX;
uniform float u_OffsetZ;
uniform float u_Width;
uniform float u_GlowWidth;
uniform float u_Edge_Width;
uniform float u_Thickness;
uniform float u_HoverHeight;
out vec2 v_uv;
out float v_u;
out float v_glow;
out float v_cap;
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    g65Piece();
    float idx = float(gl_InstanceID);
    bool first = idx < 0.5, last = idx > u_TotalCount - 1.5;
    float t = A_POS.x + 0.5;
    if (last) t -= t * u_OffsetX;
    if (first) t -= (1.0 - t) * u_OffsetX;
    vec3 p = bez(g65a, g65b, g65c, g65d, t);
    vec3 tg = dbez(g65a, g65b, g65c, g65d, t);
    vec2 n = side2(tg.xz);
    vec2 th = normalize(tg.xz + vec2(1e-6, 0.0));
    float G = A_POS.y <= 0.05 ? 1.0 : 0.0;
    float front = A_UV0.x <= 0.5 ? 1.0 : 0.0;
    float capRow = A_UV0.y >= 1.5 ? 1.0 : 0.0;
    float frontCap = capRow * (1.0 - front), rearCap = capRow * front;
    v_cap = rearCap * (first ? 0.0 : 1.0) + frontCap * (last ? 0.0 : 1.0);
    p.xz += n * A_POS.z * (u_Width + G * (u_GlowWidth + 2.0 * u_Edge_Width));
    p.xz -= n * u_OffsetZ;
    if (first) p.xz -= th * G * u_GlowWidth * front * 0.5;
    float y = A_POS.y;
    if (A_POS.y >= 0.15) y += u_Thickness - 0.1;
    p.xz -= n * A_UV1 * (u_Edge_Width - 0.1 * u_Width);
    y += (1.0 - G) * (max(u_HoverHeight, 0.001) - 0.1);
    p.y = y;
    v_uv = A_UV0;
    v_u = g65U(t);
    v_glow = G;
    gl_Position = g65Clip(roadToScene(p));
}
`;
const LINE_FS = SSTEP + `
uniform vec4 u_ColorSurface;
uniform vec4 u_ColorEdge;
uniform float u_Opacity;
uniform float u_Brightness;
uniform float u_GlowFade;
uniform float u_GlowIntensity;
uniform float u_GlowWidth;
uniform float u_Width;
uniform float u_Emerge;
uniform float u_FadeMin;
uniform float u_FadeMax;
uniform float u_FadeRamp;
uniform float u_Distance;
uniform float u_TotalLength;
in vec2 v_uv;
in float v_u;
in float v_glow;
in float v_cap;
out vec4 o_color;
` + DFADE + `
void main() {
    if (u_Opacity <= 0.01 || v_cap > 0.01) discard;
    vec4 c = v_uv.y <= 0.5 ? u_ColorSurface : u_ColorEdge;
    float a = c.a * u_Opacity;
    if (v_glow > 0.5) {
        c = vec4(u_ColorSurface.rgb, max(u_ColorEdge.a, u_ColorSurface.a));
        float gf = max(u_GlowFade, 0.001);
        a = c.a * u_Opacity * g65ss(1.0, 1.0 - gf / max(u_Width + u_GlowWidth, 0.01), abs(2.0 * v_uv.y - 1.0))
            * g65ss(1.0, 1.0 - gf / max(u_TotalLength, 0.01), abs(2.0 * v_u - 1.0)) * u_GlowIntensity;
    }
    a *= smoothstep(-0.1, 0.0, v_u + 1.1 * (u_Emerge - 1.0));
    a *= g65DistanceFade(v_u, u_FadeMin, u_FadeMin == 0.0);
    o_color = vec4(c.rgb * u_Brightness, a);
}
`;
// R330 hands-off wall.
const HOO_VS = STRIP + `
uniform float u_isRight;
uniform float u_HOO_OffsetZ;
uniform float u_HOO_OffsetZ_Top;
uniform float u_OffsetZ;
uniform float u_Edge_Width;
uniform float u_Width;
uniform float u_Emerge;
uniform float u_HoverHeight;
out vec2 v_uv;
out float v_u;
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    g65Piece();
    float t = A_POS.x + 0.5;
    vec3 p = bez(g65a, g65b, g65c, g65d, t);
    vec2 n = side2(dbez(g65a, g65b, g65c, g65d, t).xz);
    float dir = u_isRight > 0.5 ? -1.0 : 1.0;
    p.xz += n * A_POS.z;
    p.xz -= n * (u_HOO_OffsetZ + u_OffsetZ + (u_Edge_Width + u_Width / 2.0) * dir);
    p.z += A_UV0.y * u_HOO_OffsetZ_Top * dir;
    float y = A_POS.y;
    if (A_POS.y >= 0.15) y += mix(-0.9, 0.1, u_Emerge) - 0.1;
    if (A_POS.y >= 0.05) y += max(u_HoverHeight, 0.001) - 0.1;
    p.y = y;
    v_uv = A_UV0;
    v_u = g65U(t);
    gl_Position = g65Clip(roadToScene(p));
}
`;
const HOO_FS = `
uniform vec4 u_ColorMain;
uniform float u_Opacity;
uniform float u_Opacity_Global;
uniform float u_Brightness;
uniform float u_FadeMin;
uniform float u_FadeMax;
uniform float u_FadeRamp;
uniform float u_Distance;
uniform float u_TotalLength;
in vec2 v_uv;
in float v_u;
out vec4 o_color;
` + DFADE + `
void main() {
    if (u_Opacity <= 0.01) discard;
    float radial = 1.0 - smoothstep(-0.5, 1.0, length(v_uv * vec2(0.9, 1.0)));
    float a = u_ColorMain.a * smoothstep(-0.3, 0.0, v_u + 1.3 * (u_TotalLength - 1.0));
    a *= g65DistanceFade(v_u, u_FadeMin, false) * u_Opacity * u_Opacity_Global * radial;
    o_color = vec4(u_ColorMain.rgb * u_Brightness, a);
}
`;
// R325 LCW band.
const LCW_VS = STRIP + `
uniform float u_OffsetX;
uniform float u_OffsetZ;
uniform float u_ScaleX;
uniform float u_Width;
uniform float u_Offset_Dir;
out vec2 v_uv;
out vec2 v_uv2;
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    g65Piece();
    float t = A_POS.x + 0.5;
    float u = g65U(t);
    u *= u_ScaleX > 0.0 ? 1.0 / u_ScaleX : 0.0;
    u += u_OffsetX;
    vec3 p = bez(g65a, g65b, g65c, g65d, t);
    vec2 n = side2(dbez(g65a, g65b, g65c, g65d, t).xz);
    float z = A_POS.z * u_Offset_Dir;
    n.x *= u_Offset_Dir;
    p.xz += n * (z + 0.5) * u_Width;
    p.xz -= n * u_Offset_Dir * u_OffsetZ;
    v_uv = vec2(u, A_UV0.y);
    v_uv2 = (1.0 - v_uv) * vec2(1.78, 0.85) + vec2(-0.75, -0.5);
    gl_Position = g65Clip(roadToScene(p));
}
`;
const LCW_FS = `
uniform vec4 u_InnerColor;
uniform vec4 u_OuterColor;
uniform float u_Opacity;
uniform float u_Brightness;
in vec2 v_uv;
in vec2 v_uv2;
out vec4 o_color;
void main() {
    if (u_Opacity <= 0.01) discard;
    float shape = 1.0 - smoothstep(0.37, 1.0, length(v_uv));
    float cut = 1.0 - smoothstep(0.8, 1.0, length(v_uv2));
    float m = clamp(shape * cut, 0.0, 1.0);
    vec4 c = mix(u_OuterColor, u_InnerColor, m);
    o_color = vec4(c.rgb * u_Brightness, c.a * m * smoothstep(0.0, 0.1, abs(v_uv.x)) * smoothstep(0.0, 0.1, abs(v_uv.y)) * u_Opacity);
}
`;
// R327 RGA band and R332 its shadow.
function rgaVs(shadow) {
    return STRIP + `
uniform float u_OffsetX;
uniform float u_OffsetZ;
uniform float u_ScaleX;
uniform float u_Width;
uniform float u_direction;
uniform float u_HatchAngle;
uniform float u_HatchScale;
out vec2 v_uv;
out vec2 v_hatch;
out vec2 v_s1;
out vec2 v_s2;
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    g65Piece();
    float t = A_POS.x + 0.5;
    float u = g65U(t);
    u *= u_ScaleX > 0.0 ? 1.0 / u_ScaleX : 0.0;
    u = 1.0 - (u + u_OffsetX);
    vec3 p = bez(g65a, g65b, g65c, g65d, t);
    vec2 n = side2(dbez(g65a, g65b, g65c, g65d, t).xz);
    p.xz += n * (A_POS.z - 0.5) * u_Width * u_direction;
    p.xz -= n * u_OffsetZ;
    ${shadow ? 'p.xz -= 0.2 * u_direction * n;' : ''}
    float ang = u_direction < 0.0 ? radians(u_HatchAngle) : radians(45.0 - u_HatchAngle);
    float c = cos(ang), s = sin(ang);
    v_hatch = vec2(c * p.x - s * p.z, s * p.x + c * p.z) / max(u_HatchScale, 0.001);
    v_uv = vec2(u, A_UV0.y);
    v_s1 = (v_uv + vec2(-0.55, -1.0)) * vec2(1.2, 1.1);
    v_s2 = v_uv * vec2(1.85, 0.85) + vec2(-0.75, -0.7);
    p.y = A_POS.y;
    gl_Position = g65Clip(roadToScene(p));
}
`;
}
const BORDER_AA = SSTEP + `
float g65Border(vec4 aa, vec2 b) {
    return smoothstep(0.0, max(aa.x / 2.0, 0.01), abs(b.x)) * g65ss(1.0, 1.0 - max(aa.y / 2.0, 0.01), abs(b.x))
        * g65ss(1.0, 1.0 - max(aa.z / 2.0, 0.01), abs(b.y)) * smoothstep(0.0, max(aa.w / 2.0, 0.01), abs(b.y));
}
`;
const RGA_SHADOW_FS = BORDER_AA + `
uniform vec4 u_Color_Shadow;
uniform vec4 u_AA_Shadow;
uniform float u_Opacity;
in vec2 v_uv;
in vec2 v_hatch;
in vec2 v_s1;
in vec2 v_s2;
out vec4 o_color;
void main() {
    if (u_Opacity <= 0.01) discard;
    vec2 uv = clamp(v_uv, 0.0, 1.0);
    o_color = vec4(u_Color_Shadow.rgb, u_Color_Shadow.a * g65Border(u_AA_Shadow, uv) * u_Opacity);
}
`;
const RGA_FS = BORDER_AA + `
uniform vec4 u_Color_Glow;
uniform vec4 u_Color_Fadeout;
uniform vec4 u_Color_Glow_SPV;
uniform vec4 u_Color_Fadeout_SPV;
uniform float u_SPV_mode;
uniform vec4 u_AA_Stripes;
uniform float u_Brightness;
uniform float u_Opacity;
in vec2 v_uv;
in vec2 v_hatch;
in vec2 v_s1;
in vec2 v_s2;
out vec4 o_color;
void main() {
    if (u_Opacity <= 0.01) discard;
    vec2 uv = clamp(v_uv, 0.0, 1.0);
    float diag = 0.5 * v_hatch.x - 1.2 * v_hatch.y;
    float s = mod(1.3 * diag, 1.7) - 0.85;
    float fw = fwidth(1.3 * diag);
    float stripes = mix(smoothstep(0.35, 0.55, abs(s)), 0.2, smoothstep(0.5, 1.0, fw));
    float g = clamp((1.0 - smoothstep(0.0, 1.0, length(v_s1))) * (1.0 - smoothstep(0.85, 1.0, length(v_s2))), 0.0, 1.0);
    vec4 normal = vec4(mix(u_Color_Fadeout, u_Color_Glow, g).rgb, u_Color_Glow.a + u_Color_Fadeout.a);
    vec4 spv = vec4(mix(u_Color_Fadeout_SPV, u_Color_Glow_SPV, g).rgb, u_Color_Glow_SPV.a + u_Color_Fadeout_SPV.a);
    vec4 c = mix(normal, spv, u_SPV_mode);
    o_color = vec4(c.rgb * u_Brightness, min(c.a, 1.0) * g65Border(u_AA_Stripes, uv - 1.0) * stripes * u_Opacity);
}
`;
// R364 ALC arrow. u_tip = (tip x, tip z, angle°, curved), u_shape =
// (tip length, tip width, tail width, emerge), u_start = tail (x, z).
const ALC_VS = glsl.CAMERA + glsl.POSE + glsl.BEZIER + glsl.CULL + `
uniform vec4 u_tip;
uniform vec4 u_shape;
uniform vec2 u_start;
uniform float u_MinTangentLength;
uniform float u_EdgeThickness;
uniform float u_GlowWidth;
uniform float u_Thickness;
uniform float u_Hover;
uniform float u_TailLength;
out vec2 v_uv;
out float v_sel;
out float v_x;
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    float ax = u_tip.x, az = u_tip.y, ang = radians(u_tip.z), curved = clamp(u_tip.w, 0.0, 1.0);
    float t = clamp(A_POS.x + 0.5, 0.0, 1.0);
    float gap = ax + max(abs(ax) / 2.0, u_MinTangentLength);
    vec2 c1 = u_start;
    vec2 c4 = vec2(ax, az);
    vec2 c2 = vec2(gap, sin(smoothstep(-4.0, 4.0, ax - u_start.x)) * sign(az));
    vec2 r = vec2(gap, az) - c4;
    vec2 c3 = c4 + vec2(r.x * cos(ang) - r.y * sin(ang), r.x * sin(ang) + r.y * cos(ang));
    c2 = mix(mix(c1, c4, 0.666), c2, curved);
    c3 = mix(mix(c1, c4, 0.333), c3, curved);
    vec3 a = vec3(c1.x, 0.0, c1.y), b = vec3(c2.x, 0.0, c2.y), c = vec3(c3.x, 0.0, c3.y), d = vec3(c4.x, 0.0, c4.y);
    vec3 p = bez(a, b, c, d, t);
    vec3 tg = dbez(a, b, c, d, t);
    vec2 T = normalize(tg.xz + vec2(1e-6, 0.0));
    vec2 n = side2(tg.xz);
    float G = A_POS.y <= 0.05 ? 1.0 : 0.0;
    float rr = A_COL0.r, gg = A_COL0.g, bb = A_COL0.b;
    float tipLength = u_shape.x, tipWidth = u_shape.y, width = u_shape.z;
    p.xz += T * (tipLength + G * (1.5 + 5.0 * u_GlowWidth + 1.5 * u_EdgeThickness)) * rr;
    p.xz -= T * G * gg * 0.75;
    p.xz -= T * (max(0.0, u_TailLength) + G * u_GlowWidth / 2.0) * bb;
    float e = max(0.0, u_EdgeThickness) - 0.0235;
    p.xz += n * A_UV2.x * e * A_POS.z + T * A_UV2.x * rr * e - T * (1.0 - A_UV2.y) * e;
    float w = width + G * (u_GlowWidth + u_EdgeThickness) + gg * tipWidth + G * tipWidth * gg * u_GlowWidth;
    p.xz += n * A_POS.z * w;
    float y = A_POS.y;
    if (A_POS.y >= 0.15) y += u_Thickness - 0.1;
    y += (1.0 - G) * (u_Hover - 0.1);
    p.y = y;
    v_uv = A_UV0;
    v_sel = A_UV1;
    v_x = A_POS.x;
    gl_Position = g65Clip(roadToScene(p));
}
`;
const ALC_FS = SSTEP + `
uniform vec4 u_Surface;
uniform vec4 u_Edge;
uniform vec4 u_shape;
uniform float u_GlowFade;
uniform float u_GlowOpacity;
uniform float u_TailLength;
uniform float u_TailFade;
uniform float u_InvertEmerge;
uniform float u_Brightness;
uniform float u_Opacity;
in vec2 v_uv;
in float v_sel;
in float v_x;
out vec4 o_color;
void main() {
    float E = u_shape.w;
    float glow = g65ss(0.95, min(0.9499, 1.0 - u_GlowFade), v_uv.y) * u_GlowOpacity
        * smoothstep(-0.0001, 0.05 * (1.0 - clamp(u_TailLength / 2.0, 0.0, 0.75)), v_uv.x);
    vec4 glass = v_sel < 0.75 ? u_Surface : u_Edge;
    vec4 c = v_sel < 0.25 ? vec4(u_Surface.rgb, max(u_Surface.a, u_Edge.a) * glow) : glass;
    float a = c.a * smoothstep(-0.0001, max(0.0, u_TailFade), v_uv.x);
    float q = mix(v_x + 0.6, 0.8 - v_x, u_InvertEmerge);
    a *= g65ss(1.9 * E, 1.4 * E - 0.5 * (1.0 - E), q);
    o_color = vec4(c.rgb * u_Brightness, a * u_Opacity);
}
`;

// LsaElementColor for one side (§4.5).
function lsaColour(state, next, style, rga) {
    const eff = next && next !== 'INACTIVE' ? next : state;
    switch (eff) {
    case 'ACTIVE':
        if (rga) return 'RGA';
        if (style === 'HOO' || style === 'HOO_AVAILABLE') return 'HOO';
        return style === 'CP60' ? 'CP60' : 'ACTIVE';
    case 'WARNING':
        if (rga) return 'RGA';
        return style === 'CP60' ? 'WARNING_ACUTE' : 'WARNING';
    case 'STANDBY': case 'LANE_CHANGE_ACTIVE': case 'MISUSE': return 'INACTIVE';
    default: return 'OFF';
    }
}
// (active, turquoise, warning, acute, rga) per colour.
const FACTORS = { INACTIVE: [0, 0, 0, 0, 0], ACTIVE: [1, 0, 0, 0, 0], HOO: [1, 0, 0, 0, 0], CP60: [0, 1, 0, 0, 0],
    WARNING: [0, 0, 1, 0, 0], WARNING_ACUTE: [0, 0, 0, 1, 0], RGA: [0, 0, 0, 0, 1] };
// The LSA mixer chain (Part B §B.2), SPV off.
function lsaMix(pack, colour, which) {
    const f = FACTORS[colour] || FACTORS.INACTIVE;
    const c = (set) => mix.input(pack, 'LSA_Lines.Logic_LSA_Line_Left', 'Colors.' + set + '.' + which);
    let v = c('Inactive');
    v = mix.lerp(v, c('Active'), f[0]);
    v = mix.lerp(v, c('AutonomousDriving'), f[1]);
    v = mix.lerp(v, c('Warning'), f[2]);
    v = mix.lerp(v, c('WarningAcute'), f[3]);
    return mix.lerp(v, c('RGA'), f[4]);
}
// G65 LaneChangeState from SichtAbsicht lsaManeuver (data-map §4.2): the
// lane change itself → ACTIVE, the search → SEARCH.
function laneChange030(m) {
    return ['OFF', 'ACTIVE_LEFT', 'ACTIVE_RIGHT', 'SEARCH_LEFT', 'SEARCH_RIGHT'][m] || 'OFF';
}
// The arrow (§6.2): { visible, colour GREEN/GREY, dir ±1, size }.
function arrow(laneChange, alg) {
    alg = alg || 'OFF';
    let colour;
    if (alg !== 'OFF' && laneChange === 'OFF') colour = 'GREY';
    else if (/^(SEARCH|BLOCKED)_/.test(laneChange)) colour = 'GREY';
    else if (/^ACTIVE_/.test(laneChange)) colour = 'GREEN';
    else colour = 'TRANSPARENT';
    let dir = 0;
    if (/_LEFT$/.test(laneChange)) dir = 1;
    else if (/_RIGHT$/.test(laneChange)) dir = -1;
    else if (laneChange === 'OFF' && /_L(EFT)?$/.test(alg)) dir = 1;
    else if (laneChange === 'OFF' && /_R(IGHT)?$/.test(alg)) dir = -1;
    let size = 'BIG';
    if (/^(BLOCKED|SEARCH)_/.test(laneChange) || (laneChange === 'OFF' && /^UPCOMING/.test(alg))) size = 'SMALL';
    return { visible: colour !== 'TRANSPARENT' && dir !== 0, colour, dir, size };
}
// Path (SAND [[x, y], …]) cut to L and moved sideways by o (left +):
// instance arrays in scene axes.
function strip(path, o, L) {
    const pts = trim(path && path.length > 1 ? path : [[0, 0], [GEOMETRY, 0]], Math.max(L, 0.1));
    let pieces = pts.length === 2 ? [spline.straight(pts[0], pts[1])] : spline.chain(pts);
    pieces = pieces.slice(0, CAP).map((p) => spline.offset(p, o));
    const i0 = [], i1 = [], i2 = [];
    let acc = 0;
    for (const p of pieces) {
        const q = p.map((v) => [-v[0], v[1]]);
        i0.push(q[0][0], q[0][1], q[1][0], q[1][1]);
        i1.push(q[2][0], q[2][1], q[3][0], q[3][1]);
        const l = spline.chord(p);
        i2.push(l, acc, 0, 0);
        acc += l;
    }
    return { i0, i1, i2, total: acc, count: pieces.length };
}

class Lateral {
    constructor(scene) {
        this.s = scene;
        this.width = new Linked(LSA_WIDTH);
    }
    build() {
        const s = this.s, a = s.adapter, pack = s.pack;
        const el = (p) => pack.element(p);
        const link = (l, no) => { a.link(l, no, 'u_cam', s.camVal); a.link(l, no, 'u_pose', s.poseVal); };
        const set = (l, no, u) => { for (const n of Object.keys(u)) a.uniform(l, no, n, Array.isArray(u[n]) && u[n].length === 4 ? 'vec4' : Array.isArray(u[n]) && u[n].length === 2 ? 'vec2' : null, u[n]); };
        const use = { Position: 'xyz', TextureCoordinate: 'xy' };
        // RGA: shadow then band (225/230).
        this.rga = a.mesh({ canvas: s.canvasD, class: 'content', z: 225 });
        const rs = el('RGA/TRANSFORM_1/RGA_Shadow'), rb = el('RGA/TRANSFORM_1/RGA');
        a.part(this.rga, 1, { vs: rgaVs(true), fs: RGA_SHADOW_FS, state: rs.state, instances: CAP, use });
        a.part(this.rga, 2, { vs: rgaVs(false), fs: RGA_FS, state: rb.state, instances: CAP, use });
        for (const no of [1, 2]) {
            link(this.rga, no);
            set(this.rga, no, { u_ScaleX: 1, u_OffsetX: 0, u_OffsetZ: 0, u_Width: RGA.width, u_HatchAngle: RGA.hatchAngle,
                u_HatchScale: RGA.hatchScale });
            a.geometry(this.rga, no, pack.mesh(rb.mesh));
        }
        set(this.rga, 1, { u_Color_Shadow: rs.uniforms.u_Color_Shadow.value, u_AA_Shadow: rs.uniforms.u_AA_Shadow.value });
        const tok = (p) => tokens.token(pack, p);
        set(this.rga, 2, { u_Color_Glow: tok('Surface.Scene.LCW.RGA.outerColor'), u_Color_Fadeout: tok('Surface.Scene.LCW.RGA.innerColor'),
            u_Color_Glow_SPV: tok('Surface.Scene.LCW.RGA.outerSPV'), u_Color_Fadeout_SPV: tok('Surface.Scene.LCW.RGA.innerSPV'),
            u_SPV_mode: 0, u_AA_Stripes: rb.uniforms.u_AA_Stripes.value, u_Brightness: 1 });
        // LCW bands, left part 1, right part 2 (240).
        this.lcw = a.mesh({ canvas: s.canvasD, class: 'content', z: 240 });
        ['Left', 'Right'].forEach((side, k) => {
            const e = el('LCW/TRANSFORM_LCW_' + side + '/LCW_' + side), no = k + 1;
            a.part(this.lcw, no, { vs: LCW_VS, fs: LCW_FS, state: e.state, instances: CAP, use });
            link(this.lcw, no);
            set(this.lcw, no, { u_OffsetX: LCW.offsetX, u_OffsetZ: 0, u_ScaleX: LCW.scaleX, u_Width: LCW.width,
                u_Offset_Dir: e.uniforms.u_Offset_Dir.value, u_Brightness: 1 });
            a.geometry(this.lcw, no, pack.mesh(e.mesh));
        });
        // LSA lines (250) and HOO walls (370).
        this.lsa = a.mesh({ canvas: s.canvasD, class: 'content', z: 250 });
        this.hoo = a.mesh({ canvas: s.canvasD, class: 'content', z: 370 });
        ['Left', 'Right'].forEach((side, k) => {
            const no = k + 1, line = el('TRANSFORM_LSA_' + side + '/Line_' + side), hoo = el('TRANSFORM_LSA_' + side + '/HOO_' + side);
            a.part(this.lsa, no, { vs: LINE_VS, fs: LINE_FS, state: line.state, instances: CAP,
                use: { Position: 'xyz', TextureCoordinate: 'xy', TextureCoordinate1: 'x' } });
            link(this.lsa, no);
            set(this.lsa, no, { u_HoverHeight: LSA.hover, u_Thickness: LSA.thickness, u_Edge_Width: LSA.edgeWidth,
                u_OffsetX: 0, u_GlowIntensity: LSA.glowIntensity, u_GlowFade: LSA.glowFade, u_GlowWidth: 0,
                u_Brightness: LSA.brightness, u_Emerge: LSA.emerge, u_FadeMin: LSA.fadeMin, u_FadeMax: LSA.fadeMax,
                u_FadeRamp: line.uniforms.u_FadeRamp.value });
            a.geometry(this.lsa, no, pack.mesh(line.mesh));
            a.part(this.hoo, no, { vs: HOO_VS, fs: HOO_FS, state: hoo.state, instances: CAP, use });
            link(this.hoo, no);
            set(this.hoo, no, { u_HoverHeight: LSA.hover, u_Emerge: LSA.hooEmerge, u_OffsetX: 0,
                u_HOO_OffsetZ: LSA.hooOffsetZ * (k ? -1 : 1), u_HOO_OffsetZ_Top: LSA.hooOffsetZTop, u_isRight: k,
                u_Edge_Width: LSA.edgeWidth, u_ColorMain: tok('Surface.Scene.ADAS.main'), u_Brightness: 1,
                u_FadeMin: LSA.fadeMin, u_FadeMax: LSA.fadeMax, u_FadeRamp: hoo.uniforms.u_FadeRamp.value });
            a.geometry(this.hoo, no, pack.mesh(hoo.mesh));
        });
        this._width([[0].concat(this.width.cur)]);
        // ALC arrow (300).
        this.alc = a.mesh({ canvas: s.canvasD, class: 'content', z: 300 });
        const ae = el('ALC_Arrow/TRANSFORM_ALC_Arrow/ALC_Arrow');
        a.part(this.alc, 1, { vs: ALC_VS, fs: ALC_FS, state: ae.state, counted: true,
            use: { Position: 'xyz', TextureCoordinate: 'xy', TextureCoordinate1: 'x', TextureCoordinate2: 'xy', Color: 'xyz' } });
        link(this.alc, 1);
        set(this.alc, 1, { u_start: [ALC.tailX, 0], u_MinTangentLength: ae.uniforms.u_MinTangentLength.value,
            u_EdgeThickness: ae.uniforms.u_EdgeThickness.value, u_GlowWidth: ae.uniforms.u_GlowWidth.value,
            u_Thickness: ALC.thickness, u_Hover: ALC.hover, u_TailLength: ae.uniforms.u_TailLength.value,
            u_GlowFade: ALC.glowFade, u_GlowOpacity: ALC.glowIntensity, u_TailFade: 0, u_InvertEmerge: 0,
            u_Brightness: 1, u_Opacity: ALC.opacity });
        a.geometry(this.alc, 1, pack.mesh(ae.mesh));
        this.st = { side: [{}, {}], lcw: [{}, {}], rga: {}, alc: {} };
        this.factor = { to: 0, start: 0, keys: [[0, 0]] };
        for (const no of [1, 2]) {
            a.count(this.lsa, no, 0); a.count(this.hoo, no, 0); a.count(this.lcw, no, 0); a.count(this.rga, no, 0);
        }
        a.count(this.alc, 1, 0);
    }
    _width(keys) {
        const k = keys.map((x) => [x[0], x[1] * LSA.width]);
        for (const no of [1, 2]) {
            this.s.adapter.animateUniform(this.lsa, no, 'u_Width', k);
            this.s.adapter.animateUniform(this.hoo, no, 'u_Width', k);
        }
    }
    // A camera step: the LSA width follows the camera progress (§4.2).
    camera(r) {
        if (this.lsa) this._width(this.width.step(r));
    }
    // Opacity to `to` over ms from where it is (hidden at first).
    _fade(layer, no, name, rec, to, ms, now) {
        if (rec.op ? rec.op.to === to : to === 0) return;
        const from = rec.op ? anim.sample(rec.op.keys, now - rec.op.start)[0] : 0;
        rec.op = { to, keys: anim.eased([from], [to], ms), start: now };
        this.s.adapter.animateUniform(layer, no, name, rec.op.keys);
    }
    _geometry(layer, no, rec, g) {
        const key = g.i0.map((v) => v.toFixed(2)).join() + '|' + g.total.toFixed(2);
        if (rec.geo === key) return false;
        rec.geo = key;
        const a = this.s.adapter;
        a.uniform(layer, no, 'u_i0', 'vec4', g.i0);
        a.uniform(layer, no, 'u_i1', 'vec4', g.i1);
        a.uniform(layer, no, 'u_i2', 'vec4', g.i2);
        a.uniform(layer, no, 'u_TotalLength', null, g.total);
        a.count(layer, no, g.count);
        return true;
    }
    // Emergency offset factor −1 (left), +1 (right), 0 (§5.2): its
    // current value, and (when the target moves) a new 500 ms run.
    _emergency(state, now) {
        const to = state === 'LEFT' ? -1 : state === 'RIGHT' ? 1 : 0, f = this.factor;
        if (f.to === to) return f;
        const from = anim.sample(f.keys, now - f.start);
        this.factor = { to, start: now, keys: anim.eased(from, [to], RGA.fadeMs) };
        // It moves the road and what lies on it out of the corridor, not
        // the band itself (u_OffsetZ takes the shift back, left positive).
        this.s.shift(-to * LSA.emergencyOffset, RGA.fadeMs, now);
        const back = this.factor.keys.map(([t, v]) => [t, v * LSA.emergencyOffset]);
        for (const no of [1, 2]) this.s.adapter.animateUniform(this.rga, no, 'u_OffsetZ', back);
        return this.factor;
    }
    // i: { lateral {left, right, nextLeft, nextRight}, style, lcw
    // ('LEFT'/'RIGHT'/'NONE'), emergency ('LEFT'/'RIGHT'/'NONE'),
    // laneChange (G65 LaneChangeState), alg, scene, mask, path, lsa?,
    // tip?, tail?, arrow? }.
    update(i, now) {
        if (!this.lsa) return;
        const a = this.s.adapter, pack = this.s.pack;
        const len = acc.length({ lateral: i.lateral, scene: i.scene, mask: i.mask, target: null, stopLine: null });
        const f = this._emergency(i.emergency, now);
        // LSA lines and HOO walls.
        const sides = [['left', 'nextLeft', 1, 'LEFT'], ['right', 'nextRight', -1, 'RIGHT']];
        sides.forEach(([own, next, dir, name], k) => {
            const no = k + 1, rec = this.st.side[k];
            const colour = lsaColour(i.lateral[own], i.lateral[next], i.style, i.emergency === name);
            // i.lsa (optional) gives the lines as the scene's interface
            // does: { length, offset (|Position.z|, metres) }.
            const L = colour === 'OFF' || i.scene === 'EMPTY' ? 0 : i.lsa ? i.lsa.length : (k ? len.right : len.left);
            const show = L > 0;
            if (show) {
                const half = i.lsa ? i.lsa.offset : LANE / 2;
                const g = strip(i.path, dir * half, L);
                if (this._geometry(this.lsa, no, rec, g)) a.uniform(this.lsa, no, 'u_TotalCount', null, g.count);
                const hr = rec.hoo || (rec.hoo = {});
                if (this._geometry(this.hoo, no, hr, g)) a.uniform(this.hoo, no, 'u_TotalCount', null, g.count);
                if (hr.d !== L) { hr.d = L; a.uniform(this.hoo, no, 'u_Distance', null, L); }
            }
            if (show && rec.colour !== colour) {
                rec.colour = colour;
                a.uniform(this.lsa, no, 'u_ColorSurface', 'vec4', lsaMix(pack, colour, 'surface'));
                a.uniform(this.lsa, no, 'u_ColorEdge', 'vec4', lsaMix(pack, colour, 'edge'));
            }
            this._fade(this.lsa, no, 'u_Opacity', rec, show ? LSA.maxOpacity : 0, LSA.fadeMs, now);
            const hooRec = rec.hooFade || (rec.hooFade = {}), wall = show && i.style === 'HOO' && i.lcw !== name;
            this._fade(this.hoo, no, 'u_Opacity', hooRec, wall ? LSA.hooOpacity : 0, LSA.fadeMs, now);
            if (rec.op && rec.glob !== (show ? 1 : 0)) {
                rec.glob = show ? 1 : 0;
                a.animateUniform(this.hoo, no, 'u_Opacity_Global', rec.op.keys);
            }
            // Distance grows at 14 ms/m, no restart within 3 m.
            const d = rec.dist, target = show ? L : (d ? d.to : 0);
            const cur = d ? anim.sample(d.keys, now - d.start)[0] : 0;
            const running = d && now < d.start + d.ms;
            if (!d || Math.abs(target - d.to) > (running ? LSA.tolerance : 0.01)) {
                const ms = Math.abs(target - cur) * LSA.growMsPerM;
                rec.dist = { to: target, keys: anim.eased([cur], [target], ms), start: now, ms };
                a.animateUniform(this.lsa, no, 'u_Distance', rec.dist.keys);
            }
        });
        // LCW bands (§5.1).
        sides.forEach(([, , dir, name], k) => {
            const no = k + 1, rec = this.st.lcw[k], on = i.lcw === name;
            if (on) {
                this._geometry(this.lcw, no, rec, strip(i.path, dir * LANE / 2, LCW.length));
                const rgaSet = i.emergency === 'LEFT' || i.emergency === 'RIGHT';
                const key = rgaSet ? 'rga' : 'warn';
                if (rec.colour !== key) {
                    rec.colour = key;
                    const t = (p) => tokens.token(pack, 'Surface.Scene.LCW.' + (rgaSet ? 'RGA.' : '') + p);
                    a.uniform(this.lcw, no, 'u_InnerColor', 'vec4', t('innerColor'));
                    a.uniform(this.lcw, no, 'u_OuterColor', 'vec4', t('outerColor'));
                }
            }
            this._fade(this.lcw, no, 'u_Opacity', rec, on ? 1 : 0, LCW.fadeMs, now);
        });
        // RGA band (§5.2): RGA_1 on the corridor side unless its LCW shows.
        const side = i.emergency === 'LEFT' ? 0 : i.emergency === 'RIGHT' ? 1 : -1;
        const rgaOn = side >= 0 && i.lcw !== i.emergency;
        const r = this.st.rga;
        if (rgaOn) {
            const L = (side ? len.right : len.left) || RGA.defaultLength;
            const g = strip(i.path, (side ? -1 : 1) * RGA.lateral * LANE, L);
            for (const no of [1, 2]) {
                this._geometry(this.rga, no, r['g' + no] || (r['g' + no] = {}), g);
                a.uniform(this.rga, no, 'u_direction', null, side ? -1 : 1);
            }
        }
        // Opacity = |factor| · 0.5 along the factor's 500 ms run.
        const rkey = (rgaOn ? 1 : 0) + ':' + f.to + ':' + f.start;
        if (r.key !== rkey) {
            r.key = rkey;
            // Shown while the factor runs, or once it has: from where it is.
            const gone = now - f.start, keys = [[0, Math.abs(anim.sample(f.keys, gone)[0]) * 0.5]];
            for (const [t, v] of f.keys) if (t > gone) keys.push([t - gone, Math.abs(v) * 0.5]);
            for (const no of [1, 2]) a.animateUniform(this.rga, no, 'u_Opacity', rgaOn ? keys : [[0, 0]]);
        }
        this._arrow(i, now);
    }
    _arrow(i, now) {
        // i.arrow: the arrow as given ({ visible, colour, dir, size }),
        // else the G65 rule from the lane change and lane-guiding states.
        const a = this.s.adapter, ar = i.arrow || arrow(i.laneChange, i.alg), st = this.st.alc;
        // i.tip / i.tail: a lane-change target as the G65 inputs give it
        // (Arrow.Tip / Arrow.Tail PositionX, PositionZ in scene axes);
        // 030 has none, so the arrow takes its defaults.
        // The road steps back behind the big arrow.
        this.s.bigArrow(!!ar.visible && ar.size !== 'SMALL', now);
        const key = ar.visible ? ar.colour + ar.dir + ar.size + JSON.stringify([i.tip, i.tail]) : 'off';
        if (st.key === key) return;
        const was = st.key;
        st.key = key;
        if (!ar.visible) {
            a.count(this.alc, 1, 0);
            st.anim = null;
            st.tip = [0, 0, 0, 0]; st.shape = [ALC.tipLength, ALC.tipWidth, ALC.tailWidth, 0];
            a.animateUniform(this.alc, 1, 'u_tip', [[0].concat(st.tip)]);
            a.animateUniform(this.alc, 1, 'u_shape', [[0].concat(st.shape)]);
            return;
        }
        const pack = this.s.pack, act = ar.colour === 'GREEN' ? 1 : 0;
        const c = (set, w) => mix.input(pack, 'ALC_Arrow.Logic_ALC_Arrow', 'Colors.' + set + '.' + w);
        a.uniform(this.alc, 1, 'u_Surface', 'vec4', mix.lerp(c('Inactive', 'surface'), c('Active', 'surface'), act));
        a.uniform(this.alc, 1, 'u_Edge', 'vec4', mix.lerp(c('Inactive', 'edge'), c('Active', 'edge'), act));
        if (!was || was === 'off') {
            st.tip = [0, 0, 0, 0]; st.shape = [ALC.tipLength, ALC.tipWidth, ALC.tailWidth, 0]; st.start = now;
        }
        const from = st.anim ? anim.sample(st.anim.tip, now - st.anim.start) : st.tip;
        const sFrom = st.anim ? anim.sample(st.anim.shape, now - st.anim.start) : st.shape;
        // No lane-change target or progression on 030: the big tip sits
        // 20 m ahead on the next lane centre, heading along the lane.
        const tip = i.tip ? [i.tip[0], i.tip[1], 0, 1] : ar.size === 'SMALL' ?
            [ALC.small.x, ALC.small.z * ar.dir, -ALC.small.angle * ar.dir, ALC.small.curvature] : [ALC.big.x, LANE * ar.dir, 0, 1];
        const tail = i.tail || [ALC.tailX, 0];
        if (JSON.stringify(tail) !== JSON.stringify(st.tail)) {
            st.tail = tail;
            a.uniform(this.alc, 1, 'u_start', 'vec2', tail);
        }
        const shape = [ALC.tipLength, ALC.tipWidth, ALC.tailWidth, 1];
        // The big arrow's own orientation comes over 100 ms.
        const tipKeys = anim.eased(from, tip, ALC.ms);
        if (ar.size !== 'SMALL') for (const k of tipKeys) k[3] = from[2] + (tip[2] - from[2]) * anim.ease(k[0] / ALC.bigMs);
        st.anim = { tip: tipKeys, shape: anim.eased(sFrom, shape, ALC.ms), start: now };
        a.animateUniform(this.alc, 1, 'u_tip', st.anim.tip);
        a.animateUniform(this.alc, 1, 'u_shape', st.anim.shape);
        a.count(this.alc, 1, 1);
    }
    tick(now) {
        if (!this.lsa) return;
        // Faded out: Distance back to 0, so the next show grows again.
        this.st.side.forEach((rec, k) => {
            if (rec.op && rec.op.to === 0 && now >= rec.op.start + LSA.fadeMs && rec.dist && rec.dist.to !== 0) {
                rec.dist = { to: 0, keys: [[0, 0]], start: now, ms: 0 };
                this.s.adapter.animateUniform(this.lsa, k + 1, 'u_Distance', [[0, 0]]);
            }
        });
    }
}
module.exports = { Lateral, LSA, LCW, RGA, ALC, lsaColour, lsaMix, arrow, laneChange030, strip, FACTORS };
