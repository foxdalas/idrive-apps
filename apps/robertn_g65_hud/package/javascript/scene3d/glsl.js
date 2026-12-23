// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Shader pieces shared by the scene's elements, GLSL ES 3.00. Our own
// code, written from the maths in scene-spec Parts A and D.
//
// Scene axes are the G65 rig's: Y up, −X forward, +Z left. Every vertex
// shader ends in g65Clip(scene position), which builds the crane camera
// from u_cam = (C, T, f, τ) (camera.js) the way the app and the scene's
// rig do, so a camera transition is the renderer animating u_cam.

const CAMERA = `
uniform vec4 u_cam;
const float G65_NEAR = 0.1;
const float G65_FAR = 16000.0;
vec4 g65Clip(vec3 p) {
    float eta = atan(18.0 / u_cam.z);
    float a = atan(tan(eta) / 3.1083);
    float b = a + asin(clamp(u_cam.x * sin(2.0 * a) / u_cam.y, -1.0, 1.0));
    float d = u_cam.x * sin(a) / sin(b);
    float l = d * sin(a + b) / sin(a);
    vec3 q = p - vec3(-(d + u_cam.w) + l * cos(b), l * sin(b), 0.0);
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
    float eta = atan(18.0 / u_cam.z);
    float a = atan(tan(eta) / 3.1083);
    float b = a + asin(clamp(u_cam.x * sin(2.0 * a) / u_cam.y, -1.0, 1.0));
    float d = u_cam.x * sin(a) / sin(b);
    float l = d * sin(a + b) / sin(a);
    return vec4(-(d + u_cam.w) + l * cos(b), l * sin(b), 0.0, b);
}
vec3 g65ViewDir(vec3 q, float b) {
    float cb = cos(b), sb = sin(b);
    return vec3(-q.z, q.y * cb - q.x * sb, q.y * sb + q.x * cb);
}
`;
// The road's place: u_pose = (ego x, −ego y, −heading°, 0) in the scene
// plane; the road is moved by the ego point, then turned about it.
const POSE = `
uniform vec4 u_pose;
vec3 roadToScene(vec3 v) {
    vec2 q = v.xz + u_pose.xy;
    float r = radians(u_pose.z), c = cos(r), s = sin(r);
    return vec3(q.x * c + q.y * s, v.y, -q.x * s + q.y * c);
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
