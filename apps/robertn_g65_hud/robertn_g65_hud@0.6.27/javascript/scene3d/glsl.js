// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Shader pieces shared by the scene's elements, GLSL ES 3.00. Our own
// code, written from the maths in scene-spec Parts A and D.
//
// Scene axes are the G65 rig's: Y up, −X forward, +Z left. Every vertex
// shader ends in g65Clip(scene position), which builds the crane camera
// from u_cam = (L, d + τ, β, η) (camera.js params) the way the scene's
// rig does, so a camera transition is the renderer animating u_cam.

const CAMERA = `
uniform vec4 u_cam;   // L, d + τ, β, η (camera.js params)
const float G65_NEAR = 0.1;
const float G65_FAR = 16000.0;
vec4 g65Clip(vec3 p) {
    float l = u_cam.x, b = u_cam.z, eta = u_cam.w;
    vec3 q = p - vec3(-u_cam.y + l * cos(b), l * sin(b), 0.0);
    float cb = cos(b), sb = sin(b);
    vec3 v = vec3(-q.z, q.y * cb - q.x * sb, q.y * sb + q.x * cb);
    float tx = tan(eta), ty = tx / (800.0 / 240.0);
    return vec4(v.x / tx, v.y / ty, ((G65_FAR + G65_NEAR) * v.z + 2.0 * G65_FAR * G65_NEAR) / (G65_NEAR - G65_FAR), -v.z);
}
`;
// The crane's eye (xyz) and pitch β (w), and a scene direction turned
// into the camera's view space (no translation), as g65Clip uses them.
const EYE = `
vec4 g65Eye() {
    return vec4(-u_cam.y + u_cam.x * cos(u_cam.z), u_cam.x * sin(u_cam.z), 0.0, u_cam.z);
}
vec3 g65ViewDir(vec3 q, float b) {
    float cb = cos(b), sb = sin(b);
    return vec3(-q.z, q.y * cb - q.x * sb, q.y * sb + q.x * cb);
}
`;
// The road's place: u_pose = (ego x, −ego y, −heading°, bend) in the scene
// plane; the road is moved by the ego point, bent ahead of it, then turned
// about it. The bend (bend.js; 1/m, left positive, 0: none) takes the road
// frame as arc length and offset along a line of arcs from the ego on: one
// curvature each up to EDGES, u_pose.w the first and u_bend the others, and
// straight on past the last. A point d metres ahead and n to the left goes to
// the line's point at d, n along its normal. bend.js keeps the whole turn
// within a radian, so the road never curls back. Behind the ego nothing bends.
//
// Where the car's map is sure of the road (mapline.js), u_along.z of 1 takes the
// map's line instead: u_line its points, STEP metres apart, two a vector, with
// a curve through them; u_along.x the car's metres along it, u_along.y where the
// road is straight on from, u_along.w the way the car looks, in place of
// u_pose.z. Ahead of the ego and behind it. The road ends where the map's does, as
// the G65's (scene-spec Part C 3.2: it is as long as its data), but no nearer than
// ON metres, and starts at the first of the points; while the camera's bend takes
// over, both ends move out of sight.
const { EDGES } = require('./bend');
const { POINTS, STEP, ON } = require('./mapline');
const F = (x) => x.toFixed(1);
// The four sections past the first, as code: step(i, from, length).
const past = (step) => ['x', 'y', 'z', 'w'].map((c, i) => step(c, F(EDGES[i + 1]), F(EDGES[i + 2] - EDGES[i + 1]))).join('');
const POSE = `
uniform vec4 u_pose;
uniform vec4 u_bend;
uniform vec4 u_along;
uniform vec4 u_line[${POINTS / 2}];
vec2 g65Point(int i) {
    vec4 v = u_line[i >> 1];
    return (i & 1) == 0 ? v.xy : v.zw;
}
// The line s metres on: the point, and its direction.
vec4 g65Line(float s) {
    float e = clamp(s, 0.0, u_along.y);
    int i = min(int(e / ${F(STEP)}), ${POINTS - 2});
    float f = e / ${F(STEP)} - float(i);
    vec2 a = g65Point(i), b = g65Point(i + 1);
    vec2 m = i > 0 ? 0.5 * (b - g65Point(i - 1)) : b - a, n = i < ${POINTS - 2} ? 0.5 * (g65Point(i + 2) - a) : b - a;
    vec2 c = 3.0 * (b - a) - 2.0 * m - n, d = 2.0 * (a - b) + m + n;
    vec2 t = normalize(m + f * (2.0 * c + 3.0 * f * d));
    return vec4(a + f * (m + f * (c + f * d)) + (s - e) * t, t);
}
// How far the road at road-frame x is turned from the way the car looks
// (radians, as u_pose.z turns it).
float g65RoadTurn(float x) {
    float d = max(0.0, -(x + u_pose.x)), l = 0.0;
    if (u_along.z > 0.0) {
        vec2 a = vec2(cos(u_along.w), sin(u_along.w)), b = g65Line(u_along.x - x - u_pose.x).zw;
        l = atan(a.x * b.y - a.y * b.x, dot(a, b));
    }
    return u_along.z * l + (1.0 - u_along.z) * (radians(u_pose.z) + u_pose.w * min(d, ${F(EDGES[1])})${past((c, from, l) => ` + u_bend.${c} * clamp(d - ${from}, 0.0, ${l})`)});
}
// One arc of s metres and curvature k on from f, turned by a: its chord.
void g65Arc(inout vec2 f, inout float a, float k, float s) {
    float t = k * s, m = a + 0.5 * t, u = t * t / 24.0;
    f += s * (1.0 - u + 0.3 * u * u) * vec2(cos(m), sin(m));
    a += t;
}
vec3 g65Place(vec3 v) {
    vec2 q = v.xz + u_pose.xy, w = q;
    float d = -q.x;
    if (u_along.z < 1.0 && d > 0.0 && (u_pose.w != 0.0 || u_bend != vec4(0.0))) {
        vec2 f = vec2(0.0);
        float a = 0.0;
        g65Arc(f, a, u_pose.w, min(d, ${F(EDGES[1])}));${past((c, from, l) => `
        if (d > ${from}) g65Arc(f, a, u_bend.${c}, min(d - ${from}, ${l}));`)}
        f += max(0.0, d - ${F(EDGES[EDGES.length - 1])}) * vec2(cos(a), sin(a)) + q.y * vec2(-sin(a), cos(a));
        q = vec2(-f.x, f.y);
    }
    if (u_along.z > 0.0) {
        vec4 b = g65Line(u_along.x + d);
        vec2 p = b.xy - g65Line(u_along.x).xy + w.y * vec2(-b.w, b.z), a = vec2(cos(u_along.w), sin(u_along.w));
        w = vec2(-dot(p, a), a.x * p.y - a.y * p.x);
    }
    float r = radians(u_pose.z), c = cos(r), s = sin(r);
    q = mix(vec2(q.x * c + q.y * s, -q.x * s + q.y * c), w, u_along.z);
    return vec3(q.x, v.y, q.y);
}
// Metres ahead of the car the road ends at.
float g65End() {
    return u_along.z > 0.0 && u_along.y < ${F((POINTS - 1) * STEP - 0.5)} ? max(u_along.y - u_along.x, ${F(ON)}) / max(u_along.z * u_along.z, 0.0001) : 100000.0;
}
// Of the road itself: nothing past its end, nor behind the first of the points.
// What stands on it is g65Place's.
vec3 roadToScene(vec3 v) {
    v.x = max(v.x, -u_pose.x - g65End());
    if (u_along.z > 0.0) v.x = min(v.x, u_along.x / max(u_along.z * u_along.z, 0.0001) - u_pose.x);
    return g65Place(v);
}
`;
const BEZIER = `
vec3 bez(vec3 a, vec3 b, vec3 c, vec3 d, float t) {
    float u = 1.0 - t;
    return u * u * u * a + 3.0 * t * u * u * b + 3.0 * t * t * u * c + t * t * t * d;
}
vec3 dbez(vec3 a, vec3 b, vec3 c, vec3 d, float t) {
    float u = 1.0 - t;
    return 3.0 * (u * u * (b - a) + 2.0 * t * u * (c - b) + t * t * (d - c));
}
// Side vectors: 3D convention (Tz, Ty, −Tx)/|T| (unit x for a zero
// tangent), and the 2D one (−Tz, Tx)/|T| in the ground plane.
vec3 side3(vec3 t) {
    float l = length(t);
    vec3 n = l > 0.0 ? t / l : vec3(1.0, 0.0, 0.0);
    return vec3(n.z, n.y, -n.x);
}
vec2 side2(vec2 t) {
    float l = max(length(t), 1e-6);
    return vec2(-t.y, t.x) / l;
}
`;
// Unused instances (gl_InstanceID ≥ u_count) are moved off screen.
const CULL = `
bool g65Unused() {
#ifdef U_COUNT
    return float(gl_InstanceID) >= u_count;
#else
    return false;
#endif
}
const vec4 G65_GONE = vec4(2.0, 2.0, 2.0, 1.0);
`;
// The linear fade both ends use: from (s.x, s.y) at parameter s.x to
// (1 − e.x, e.y), clamped to the two alphas.
const FADE = `
float endFade(vec2 s, vec2 e, float t) {
    float a = s.x, b = 1.0 - e.x;
    float va = s.y, vb = e.y;
    if (a > b) { float k = a; a = b; b = k; k = va; va = vb; vb = k; }
    float f = clamp((t - a) / max(b - a, 0.0001), 0.0, 1.0);
    return clamp(mix(va, vb, f), min(va, vb), max(va, vb));
}
`;
module.exports = { CAMERA, EYE, POSE, BEZIER, CULL, FADE };
