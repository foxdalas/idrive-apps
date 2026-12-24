// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Flattens a scene subtree (a rabbit class) into one mesh per material:
// every visible mesh under the node, moved by its node transforms into
// the subtree's space. Done once per class and kept.
const EULER = (r) => {
    // RAMSES Euler XYZ in degrees: x first, then y, then z.
    const [x, y, z] = r.map((v) => v * Math.PI / 180);
    const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
    // Rz · Ry · Rx, row-major 3×3.
    return [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx,
        sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx,
        -sy, cy * sx, cy * cx];
};
// Node transform as { m: 3×3 (rotation·scale), t }.
function local(l) {
    const R = EULER(l.r || [0, 0, 0]), s = l.s || [1, 1, 1];
    return { m: [R[0] * s[0], R[1] * s[1], R[2] * s[2], R[3] * s[0], R[4] * s[1], R[5] * s[2], R[6] * s[0], R[7] * s[1], R[8] * s[2]],
        t: (l.t || [0, 0, 0]).slice() };
}
function compose(a, b) {   // a · b
    const m = [];
    for (let i = 0; i < 3; ++i) for (let j = 0; j < 3; ++j) m.push(a.m[i * 3] * b.m[j] + a.m[i * 3 + 1] * b.m[3 + j] + a.m[i * 3 + 2] * b.m[6 + j]);
    const t = [0, 1, 2].map((i) => a.m[i * 3] * b.t[0] + a.m[i * 3 + 1] * b.t[1] + a.m[i * 3 + 2] * b.t[2] + a.t[i]);
    return { m, t };
}
const apply = (x, p) => [0, 1, 2].map((i) => x.m[i * 3] * p[0] + x.m[i * 3 + 1] * p[1] + x.m[i * 3 + 2] * p[2] + x.t[i]);
const turn = (x, n) => {
    const v = [0, 1, 2].map((i) => x.m[i * 3] * n[0] + x.m[i * 3 + 1] * n[1] + x.m[i * 3 + 2] * n[2]);
    const l = Math.hypot(v[0], v[1], v[2]) || 1;
    return v.map((c) => c / l);
};
// Transform of node n relative to the ancestor named `stop` (exclusive),
// or null when a node on the way is off.
function toAncestor(nodes, n, stop) {
    let x = { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };
    for (let i = n; i !== null && i !== undefined; i = nodes[i].parent) {
        const N = nodes[i];
        if (N.name === stop) return x;
        if (N.visibility === 'Off' || N.visibility === 'Invisible') return null;
        x = compose(local(N.local), x);
    }
    return null;
}
// Merge meshes: [{ mesh, x }] → mesh with Position, Normal, Color (rgba).
function merge(items) {
    let nv = 0, ni = 0;
    for (const it of items) { nv += it.mesh.vertices; ni += it.mesh.indices.length; }
    if (nv > 65535) throw new Error('baked mesh too large: ' + nv);
    const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), col = new Float32Array(nv * 4), idx = new Uint16Array(ni);
    let v = 0, k = 0;
    for (const it of items) {
        const m = it.mesh, P = m.attrs.Position.data, N = m.attrs.Normal && m.attrs.Normal.data, C = m.attrs.Color;
        for (let i = 0; i < m.vertices; ++i) {
            const p = apply(it.x, [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
            pos.set(p, (v + i) * 3);
            if (N) nrm.set(turn(it.x, [N[i * 3], N[i * 3 + 1], N[i * 3 + 2]]), (v + i) * 3);
            if (C) for (let c = 0; c < 4; ++c) col[(v + i) * 4 + c] = c < C.comps ? C.data[i * C.comps + c] : 1;
            else col[(v + i) * 4 + 3] = 1;
        }
        for (let i = 0; i < m.indices.length; ++i) idx[k + i] = m.indices[i] + v;
        v += m.vertices;
        k += m.indices.length;
    }
    return { vertices: nv, indices: idx, attrs: { Position: { comps: 3, data: pos }, Normal: { comps: 3, data: nrm }, Color: { comps: 4, data: col } } };
}
module.exports = { toAncestor, merge, local, compose, apply, EULER };
