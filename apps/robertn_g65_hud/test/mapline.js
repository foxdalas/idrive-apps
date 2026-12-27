// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The 3D road along the car's map (scene3d/mapline.js): the shader's own maths
// puts it where the map has it, the car moves along it evenly whatever the
// places it is given do, a new line, a lost one and a phone's manoeuvre change
// nothing at once near the car, little is sent, and every part of the road has
// the points.
const assert = require('assert');
const { MapLine, leaves, POINTS, STEP, MORPH_MS, SNAP } = require('../package/javascript/scene3d/mapline');
const { Line, rounded } = require('../package/javascript/roadahead030');
const { Drive3D } = require('../package/javascript/scene3d/drive');
const { vectors } = require('../package/javascript/scene3d/adapter');
const anim = require('../package/javascript/scene3d/anim');
const glsl = require('../package/javascript/scene3d/glsl');
const preview = require('../tools/preview3d');

const RAD = Math.PI / 180, near = (a, b, e, what) => assert.ok(Math.abs(a - b) <= e, (what || '') + ' ' + a + ' vs ' + b);
const line = (points, base) => new Line(rounded(points), base);
// North 150 m, right at a corner, 250 m east; and one that goes straight on.
const right = line([[0, 0], [0, 150], [250, 150]]), ahead = line([[0, 0], [0, 400]]);
// A roundabout north at 150 m, taken straight over, round its right side.
const ring = [];
for (let a = 250; a <= 470; a += 20) ring.push([15 * Math.cos(a * RAD), 165 + 15 * Math.sin(a * RAD)]);
const over = line([[0, 0], [0, 148]].concat(ring, [[0, 182], [0, 400]]));

// The shader's maths in JS (glsl.js g65Line, roadToScene): where the road's
// point d metres ahead and n to the left is, from the car: [ahead, left].
function shown(m, d, n) {
    const at = (s) => {
        const P = m.points, e = Math.max(0, Math.min(m.v[1], s)), i = Math.min(Math.floor(e / STEP), POINTS - 2), f = e / STEP - i;
        const a = P[i], b = P[i + 1], out = [0, 0], t = [0, 0];
        for (const k of [0, 1]) {
            const p = i > 0 ? 0.5 * (b[k] - P[i - 1][k]) : b[k] - a[k], q = i < POINTS - 2 ? 0.5 * (P[i + 2][k] - a[k]) : b[k] - a[k];
            const c = 3 * (b[k] - a[k]) - 2 * p - q, g = 2 * (a[k] - b[k]) + p + q;
            out[k] = a[k] + f * (p + f * (c + f * g));
            t[k] = p + f * (2 * c + 3 * f * g);
        }
        const l = Math.hypot(t[0], t[1]);
        return [out[0] + (s - e) * t[0] / l, out[1] + (s - e) * t[1] / l, t[0] / l, t[1] / l];
    };
    const a = at(m.v[0]), b = at(m.v[0] + d), x = b[0] - a[0] - n * b[3], y = b[1] - a[1] + n * b[2];
    return [x * a[2] + y * a[3], a[2] * y - a[3] * x];
}
assert.ok(/3\.0 \* \(b - a\) - 2\.0 \* m - n, d = 2\.0 \* \(a - b\) \+ m \+ n;/.test(glsl.POSE), 'the curve the test draws is the shader\'s');
// What the renderer has: the last points, and the value played.
class Screen {
    constructor() { this.sends = this.windows = 0; }
    take(u, now) {
        if (!u) return;
        this.sends++;
        if (u.points) { this.windows++; this.points = u.points; }
        this.keys = u.keys;
        this.start = now;
    }
    at(now) { return { points: this.points, v: anim.sample(this.keys, now - this.start) }; }
}

// 1. The road is where the map has it, ahead, beside and behind. ------------
for (const [name, l] of [['corner', right], ['roundabout', over]]) for (const s of [60, 120, 140, 150, 165, 200]) {
    const m = new MapLine(), scr = new Screen(), p = { line: l, s };
    for (let now = 0; now <= 1000; now += 50) scr.take(m.update(p, 0, null, null, now), now);
    const v = scr.at(1000), at = [-30, -15, 0, 5, 12, 20, 40, 80, 120], got = at.map((d) => shown(v, d, 0));
    assert.strictEqual(v.v[2], 1);
    // The same shape: every two of its places as far apart as on the map.
    at.forEach((a, i) => at.forEach((b, k) => near(Math.hypot(got[i][0] - got[k][0], got[i][1] - got[k][1]),
        Math.hypot(...l.point(s + a).map((c, n) => c - l.point(s + b)[n])), 0.5, name + ' at ' + s + ', ' + a + ' to ' + b + ' m')));
    // And the same way round, along the road at the car to within 6 degrees.
    const h = l.heading(s), q = l.point(s + 40), o = l.point(s), want = Math.atan2(q[0] - o[0], q[1] - o[1]) - h, is = -Math.atan2(got[6][1], got[6][0]);
    near(Math.abs(((want - is) / RAD + 540) % 360 - 180), 0, 6, name + ' at ' + s + ', its direction');
    // A lane keeps its width in the bend.
    for (const d of [0, 15, 30]) near(Math.hypot(...shown(v, d, 1.75).map((c, i) => c - shown(v, d, -1.75)[i])), 3.5, 1e-6);
}

// 2. Even: a noisy place, a corner, a longer line on the way. ----------------
{
    const m = new MapLine(), scr = new Screen(), short = line([[0, 0], [0, 150], [60, 150]]);
    let s = 60, last = null, seed = 5, windows = 0;
    const rnd = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647 - 0.5; };
    for (let now = 0; now < 12000; now += 50) {
        s += 0.5;
        scr.take(m.update({ line: now < 4000 ? short : right, s: s + rnd() * 3 }, 10, null, null, now), now);
        for (let t = 0; t < 50; t += 10) {
            const v = scr.at(now + t), far = shown(v, 20, 0);
            const place = v.v[0] + (scr.windows === windows && last ? 0 : NaN);
            // 10 m/s, and never more than 30 % off it; the picture 20 m on moves as evenly.
            if (last && !Number.isNaN(place)) {
                const by = v.v[0] - last.s;
                assert.ok(by > 0.1 * 0.65 && by < 0.1 * 1.35, 'moved ' + by + ' at ' + now);
            }
            if (last && now > MORPH_MS) near(Math.hypot(far[0] - last.far[0], far[1] - last.far[1]), 0, 0.45, 'the road jumps at ' + now);
            windows = scr.windows;
            last = { s: v.v[0], far };
        }
    }
    near(m.s, s, 3);
    assert.ok(scr.sends <= 12000 / 200 + 10 && scr.windows <= 7, scr.sends + ' sends, ' + scr.windows + ' windows');
    // Standing, nothing is sent.
    const n = scr.sends;
    for (let now = 12000; now < 20000; now += 50) scr.take(m.update({ line: right, s: m.s }, 0, null, null, now), now);
    assert.ok(scr.sends - n <= 2, 'standing: ' + (scr.sends - n));
}

// 3. Another road. ------------------------------------------------------------
{
    const run = (from, l1, l2, s, ms) => {
        const m = new MapLine(), scr = new Screen(), out = [];
        for (let now = 0; now <= ms; now += 50) {
            const l = now < from ? l1 : l2;
            scr.take(m.update(l ? { line: l, s } : null, 0, null, null, now), now);
            out.push(scr.keys ? scr.at(now).v : null);
        }
        return { m, scr, out };
    };
    // It parts ahead: straight on from there first, then the new way; the
    // line is drawn all the while.
    let r = run(1000, right, ahead, 60, 3000);
    assert.ok(r.out.slice(20).every((v) => v[2] === 1), 'never the camera\'s');
    assert.strictEqual(r.m.line, ahead);
    near(shown(r.scr.at(3000), 100, 0)[1], 0, 1e-6);
    r = run(1000, ahead, right, 60, 3000);
    near(shown(r.scr.at(3000), 150, 0)[1], -62, 4, 'turns right');
    // It parts at the car, or there is none: over to the camera, never at once.
    for (const other of [line([[0, 0], [100, 100], [300, 300]]), null]) {
        r = run(1000, ahead, other, 60, 1900);
        const w = r.out.map((v) => v[2]);
        for (let i = 14; i < w.length; i++) assert.ok(Math.abs(w[i] - w[i - 1]) <= 50 / MORPH_MS + 1e-9, 'share ' + w[i - 1] + ' ' + w[i]);
        assert.ok(Math.min(...w.slice(20)) < 0.01);
    }
    // Somewhere else on the same line: the same way.
    const m = new MapLine();
    for (let now = 0; now <= 1000; now += 50) m.update({ line: right, s: 60 }, 0, null, null, now);
    m.update({ line: right, s: 60 + SNAP + 5 }, 0, null, null, 1050);
    assert.strictEqual(m.share.to, 0);
    for (let now = 1100; now <= 3000; now += 50) m.update({ line: right, s: 60 + SNAP + 5 }, 0, null, null, now);
    assert.deepStrictEqual([m.share.to, m.s], [1, 60 + SNAP + 5]);
}

// 4. A phone's manoeuvre against the map's likely path. ------------------------
{
    const turn = (dir, kind, o) => Object.assign({ dir, kind: kind || 'turn', projected: true }, o);
    const cut = (l, t, metres) => { const c = leaves(l, 60, t, metres === undefined ? 90 : metres); return c === null ? null : Math.round(c); };
    assert.strictEqual(cut(right, turn('RIGHT')), null, 'the map turns the same way');
    assert.strictEqual(cut(right, turn('LEFT')), 135);
    assert.strictEqual(cut(ahead, turn('RIGHT')), 135, 'the map goes straight on');
    assert.strictEqual(cut(ahead, turn('STRAIGHT_ON')), null);
    assert.strictEqual(cut(right, turn('STRAIGHT_ON')), 135);
    assert.strictEqual(cut(right, turn('NONE')), 135);
    assert.strictEqual(cut(right, turn('LEFT', 'turn', { projected: false })), null, 'BMW\'s own route is the map\'s');
    assert.strictEqual(cut(right, turn('LEFT'), 200), null, 'far off');
    assert.strictEqual(cut(right, null), null);
    // An exit parts gently.
    const exit = line([[0, 0], [0, 150], [1, 175], [6, 200], [19, 235], [90, 430]]);
    assert.strictEqual(cut(exit, turn('HIGHWAY_OUT_RIGHT', 'branch')), null);
    assert.strictEqual(cut(exit, turn('HIGHWAY_OUT_LEFT', 'branch')), 135);
    // A roundabout by the angle of the exit, clockwise from straight on.
    const round = (exitAngle) => turn(undefined, 'roundabout', { exitAngle, side: 'right' });
    assert.strictEqual(cut(over, round(0)), null, 'straight over');
    assert.strictEqual(cut(over, round(350)), null);
    for (const a of [90, 180, 270]) assert.strictEqual(cut(over, round(a)), 135, 'the exit at ' + a);
    assert.strictEqual(cut(over, round(null)), 135, 'no angle: not known');
    assert.strictEqual(cut(right, round(90)), null, 'the first exit');
    assert.strictEqual(cut(ahead, round(0)), 135, 'no roundabout on the map');
    // A phone's distance comes in steps while the car goes on: the cut comes
    // within a second all the same, in its place, and stays there.
    for (const [every, by] of [[1000, 1], [1000, 10], [2000, 1], [3000, 50]]) for (const v of [5, 10, 16, 20, 25, 30]) {
        const m = new MapLine(), far = 150, moves = [];
        let given = null, first = null;
        for (let now = 0, s = 0; s < far - 5; now += 50, s = v * now / 1000) {
            const metres = Math.round((far - s) / by) * by;
            if (now % every === 0 && metres < far) given = metres;
            m.update({ line: right, s }, v, given === null ? null : turn('LEFT'), given, now);
            if (first === null && given !== null) first = now;
            if (first !== null && now >= first + 600 && s > 10) {
                assert.ok(m.cut.to < far + 15, 'the wrong road still drawn at ' + s + ' m, ' + v + ' m/s, every ' + every);
                if (moves[moves.length - 1] !== m.cut.to) moves.push(m.cut.to);
            }
        }
        for (const c of moves) near(c, 135, 1 + by / 2, v + ' m/s, every ' + every);
    }
    // A manoeuvre that says otherwise for a moment changes nothing.
    const m = new MapLine(), p = { line: right, s: 60 };
    for (let now = 0; now < 3000; now += 50) {
        m.update(p, 0, now === 1500 ? turn('LEFT') : turn('RIGHT'), 90, now);
        assert.strictEqual(m.cut.to, right.end);
    }
    for (let now = 3000; now < 4500; now += 50) m.update(p, 0, turn('LEFT'), 90, now);
    near(m.cut.at(4500), 135, 1);
}

// 5. In the scene: one frame's points for every part on the road, the ones
// made later too; nothing of it without a map. --------------------------------
{
    const road = { width: 3.5, offset: 0, sign: 1, sides: [], cars: [], lane: 1 };
    const base = { active: true, on: true, road, turn: null, metres: null, routing: true, projected: false, final: null, warning: null, bendRoad: true, speed: 10 };
    const drive = (at) => {
        let now = 0;
        const c = preview.recorder(() => now), warn = [], d = new Drive3D(c, { info() {}, warn: (m) => warn.push(m) });
        d.ready();
        for (; now <= 3000; now += 50) d.frame(Object.assign({}, base, { stamp: now, ahead: at ? { line: right, s: at + now / 100 } : null }), now);
        assert.deepStrictEqual(warn, []);
        return { c, d, end: now, ops: c.ops.filter((e) => e.o).map((e) => e.o) };
    };
    const on = drive(105), off = drive(null), whole = on.c.ops.slice();
    const links = (r) => r.ops.filter((o) => o.op === 'link' && o.name === 'u_along').map((o) => o.ref + '/' + o.part);
    const sent = (r) => r.ops.filter((o) => o.op === 'uniform' && o.name === 'u_line').map((o) => o.ref + '/' + o.part);
    assert.ok(links(on).length > 20);
    assert.deepStrictEqual(Array.from(new Set(sent(on))).sort(), links(on).sort(), 'every part on the road');
    assert.deepStrictEqual([sent(off).length, off.ops.filter((o) => o.op === 'animate' && o.ref === off.d.scene.roadVal.ref).length], [0, 0]);
    for (const o of on.ops.filter((x) => x.op === 'part')) assert.ok(vectors(o.vs) <= 256, 'part ' + o.ref + '/' + o.part + ': ' + vectors(o.vs));
    // The renderer gone and back: the road, and its points, are there again.
    {
        const { d, c } = drive(60);
        let now = 4000;
        d.disconnected();
        d.ready();
        const from = c.ops.length;
        for (; now <= 6000; now += 50) d.frame(Object.assign({}, base, { stamp: now, ahead: { line: right, s: 60 + now / 100 } }), now);
        const ops = c.ops.slice(from).filter((e) => e.o).map((e) => e.o), of = (op, name) => ops.filter((o) => o.op === op && o.name === name).map((o) => o.ref + '/' + o.part);
        assert.deepStrictEqual([d.type, d.map.share.at(now)], ['DYNAMIC', 1]);
        assert.deepStrictEqual(Array.from(new Set(of('uniform', 'u_line'))).sort(), of('link', 'u_along').sort(), 'every part of the new scene');
    }
    // The road withdrawn and back, or drawing switched off: straight at once.
    const { d, c } = on;
    let now = on.end;
    d.frame(Object.assign({}, base, { stamp: now, ahead: { line: right, s: 135 }, bendRoad: false }), now);
    // Its animation stopped, the value is what it was made with: no line.
    const mine = c.ops.filter((e) => e.o && e.o.ref === d.scene.roadVal.ref).map((e) => e.o);
    assert.deepStrictEqual([mine[0].v, mine.filter((o) => o.op === 'value').length, mine[mine.length - 1].op], ['0 0 0', 1, 'stop']);
    if (preview.chrome()) {
        const r = preview.render(whole, on.end), row = (y) => { let a = 0, n = 0; for (let x = 0; x < 800; x++) { const o = (y * 800 + x) * 4; if (r.rgba[o] + r.rgba[o + 1] + r.rgba[o + 2] > 60) { a += x; n++; } } return n ? a / n : null; };
        assert.deepStrictEqual(r.errors, []);
        let far = null;
        for (let y = 60; far === null; y++) far = row(y);
        assert.ok(far > 480, 'the road goes off to the right: ' + far);
    }
}
console.log('mapline ok');
