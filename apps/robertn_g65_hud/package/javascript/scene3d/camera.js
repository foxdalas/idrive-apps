// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 camera crane (scene-spec Part A §2). A state's inputs (C, T,
// f, τ) give the crane's (L, d + τ, β, η), which the app interpolates
// (§3.5) and the shaders turn into the pose and frustum (glsl.js
// CAMERA): a transition is one animated vec4 and nothing per frame.
const STATES = {
    DEFAULT: [48, 270, 100, -13],
    MANEUVER: [90, 100, 64, -14],
    PREVIEW: [70, 500, 85, -20],
    HIGHWAY: [200, 800, 160, -48]
};
const HALF_SENSOR = 18, APP_ASPECT = 3.1083, ASPECT = 800 / 240, NEAR = 0.1, FAR = 16000;
const rad = Math.PI / 180;

// Crane values from (C, T, f, τ), as the app sends them.
function crane(p) {
    const C = p[0], T = p[1], f = p[2], tau = p[3];
    const eta = Math.atan(HALF_SENSOR / f);
    const a = Math.atan(Math.tan(eta) / APP_ASPECT);
    const b = a + Math.asin(Math.max(-1, Math.min(1, C * Math.sin(2 * a) / T)));
    const d = C * Math.sin(a) / Math.sin(b);
    const L = d * Math.sin(a + b) / Math.sin(a);
    const originX = -(d + tau);
    return { hfov: 2 * eta / rad, pitch: b / rad, distance: L, originX,
        position: [originX + L * Math.cos(b), L * Math.sin(b), 0],
        vfov: 2 * Math.atan(Math.tan(eta) / ASPECT) / rad };
}
// What the scene interpolates (Part A §3.5): (L, d + τ, β, η), the
// crane distance, origin offset, pitch and half FOV (radians).
function params(p) {
    const c = crane(p);
    return [c.distance, -c.originX, c.pitch * rad, c.hfov * rad / 2];
}
// Scene point to clip space for a crane (the shader does the same).
function project(cr, p) {
    const b = cr.pitch * rad, c = cr.position;
    const q = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    const v = [-q[2], q[1] * Math.cos(b) - q[0] * Math.sin(b), q[1] * Math.sin(b) + q[0] * Math.cos(b)];
    const tx = Math.tan(cr.hfov * rad / 2), ty = tx / ASPECT;
    return [v[0] / tx, v[1] / ty, ((FAR + NEAR) * v[2] + 2 * FAR * NEAR) / (NEAR - FAR), -v[2]];
}
// Window pixel (x right, y down, 800×240) of a scene point, or null
// behind the camera.
function pixel(cr, p) {
    const c = project(cr, p);
    if (c[3] <= 0) return null;
    return [(c[0] / c[3] + 1) * 400, (1 - c[1] / c[3]) * 120];
}
// Forward distance (metres along −X) where a window row meets the road.
function roadAt(cr, row) {
    const b = cr.pitch * rad, ty = Math.tan(cr.hfov * rad / 2) / ASPECT;
    const ndc = 1 - row / 120, ang = b - Math.atan(ndc * ty);
    return cr.position[0] - cr.position[1] / Math.tan(ang);
}
module.exports = { STATES, crane, params, project, pixel, roadAt, ASPECT, NEAR, FAR, APP_ASPECT };
