// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Polylines to cubic Bézier chains as the G65 road filter makes them
// (scene-spec Part C §3.2). Points are [x, y] in the SAND frame (x
// forward, y left); a piece is [P0, P1, P2, P3]. The scene plane is
// (X, Z) = (−x, y).
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const len = (a) => Math.hypot(a[0], a[1]);
const near = (a, b) => Math.abs(a[0] - b[0]) < 0.0001 && Math.abs(a[1] - b[1]) < 0.0001;

function limit(t, d) {
    const l = len(t);
    return l > d ? mul(t, d / l) : t;
}
// One piece from B to C of the window (A, B, C, D).
function piece(A, B, C, D) {
    const d = 0.33 * len(sub(C, B));
    const tB = near(A, C) ? sub(C, B) : sub(C, A);
    const tC = near(D, B) ? sub(B, C) : sub(B, D);
    return [B, add(B, limit(mul(tB, 0.33), d)), add(C, limit(mul(tC, 0.33), d)), C];
}
// n points give n−1 pieces; fewer than 2 give none.
function chain(points) {
    if (!points || points.length < 2) return [];
    const n = points.length;
    const ext = [sub(mul(points[0], 2), points[1])].concat(points, [sub(mul(points[n - 1], 2), points[n - 2])]);
    const out = [];
    for (let i = 0; i + 3 < ext.length; ++i) out.push(piece(ext[i], ext[i + 1], ext[i + 2], ext[i + 3]));
    return out;
}
function straight(A, B) {
    return [A, add(A, mul(sub(B, A), 0.333)), add(A, mul(sub(B, A), 0.666)), B];
}
// A straight line of two points as pieces that end at CUTS metres from its
// start, for the shaders to bend (a piece has a few segments): short where the
// road is large in the picture, so a corner is round there.
const CUTS = [6, 12, 18, 24, 32, 40, 50, 60, 75, 90, 110, 130];
function along(A, B) {
    const l = len(sub(B, A)), at = [0].concat(CUTS.filter((c) => c < l - 1), l);
    const p = at.map((c) => add(A, mul(sub(B, A), l > 0 ? c / l : 0)));
    return p.slice(1).map((q, i) => straight(p[i], q));
}
function quadratic(P0, P1, P2) {
    return [P0, add(P0, mul(sub(P1, P0), 0.66)), add(P2, mul(sub(P1, P2), 0.66)), P2];
}
function at(p, t) {
    const u = 1 - t, a = u * u * u, b = 3 * t * u * u, c = 3 * t * t * u, d = t * t * t;
    return [a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0], a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1]];
}
function tangent(p, t) {
    const u = 1 - t;
    const k = (i) => 3 * (u * u * (p[1][i] - p[0][i]) + 2 * t * u * (p[2][i] - p[1][i]) + t * t * (p[3][i] - p[2][i]));
    return [k(0), k(1)];
}
// Straight-line length of a piece (the filter's Euclidean length).
function chord(p) { return len(sub(p[3], p[0])); }
function degraded(p) { return near(p[0], p[3]) && near(p[0], p[1]) && near(p[0], p[2]) || len(sub(p[3], p[0])) < 0.001 && len(sub(p[1], p[0])) < 0.001 && len(sub(p[2], p[0])) < 0.001; }
// The piece offset sideways by o metres (left positive): each control
// point moves along the chain's normal at its end. For the straight
// pieces of the generic road this is exact.
function offset(p, o) {
    const n0 = normal(tangent(p, 0)), n1 = normal(tangent(p, 1));
    return [add(p[0], mul(n0, o)), add(p[1], mul(n0, o)), add(p[2], mul(n1, o)), add(p[3], mul(n1, o))];
}
function normal(t) {
    const l = len(t) || 1;
    return [-t[1] / l, t[0] / l];
}
module.exports = { chain, piece, straight, along, CUTS, quadratic, at, tangent, chord, degraded, offset };
