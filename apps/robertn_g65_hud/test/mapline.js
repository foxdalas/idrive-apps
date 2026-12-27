// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The 3D road along the car's map (scene3d/mapline.js): the shader's own maths
// puts it where the map has it, seen from where and which way the G65 looks at
// it, the car moves along it evenly whatever the places it is given do, a new
// line and a lost one change nothing at once near the car, little is sent, and
// every part of the road has the points. And the G65's choice of scene: the road
// while the map's likely path is on the route, on a motorway its lanes, else the
// plain lane (scene3d/onroute.js).
const assert = require('assert');
const { MapLine, ON, POINTS, STEP, MORPH_MS, SNAP, LOOK } = require('../package/javascript/scene3d/mapline');
const { OnRoute, takes } = require('../package/javascript/scene3d/onroute');
const { Line, rounded } = require('../package/javascript/roadahead030');
const { Drive3D } = require('../package/javascript/scene3d/drive');
const { vectors } = require('../package/javascript/scene3d/adapter');
const anim = require('../package/javascript/scene3d/anim');
const glsl = require('../package/javascript/scene3d/glsl');
const ribbon = require('../package/javascript/scene3d/ribbon');
const preview = require('../tools/preview3d');

const RAD = Math.PI / 180, near = (a, b, e, what) => assert.ok(Math.abs(a - b) <= e, (what || '') + ' ' + a + ' vs ' + b);
const line = (points, base) => new Line(rounded(points), base);
// North 150 m, right at a corner, 250 m east; and one that goes straight on.
const right = line([[0, 0], [0, 150], [250, 150]]), ahead = line([[0, 0], [0, 400]]);
// A roundabout north at 150 m, taken straight over, round its right side.
const ring = [];
for (let a = 290; a <= 430; a += 20) ring.push([15 * Math.cos(a * RAD), 165 + 15 * Math.sin(a * RAD)]);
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
    const a = at(m.v[0]), b = at(m.v[0] + d), x = b[0] - a[0] - n * b[3], y = b[1] - a[1] + n * b[2], c = Math.cos(m.v[3]), e = Math.sin(m.v[3]);
    return [x * c + y * e, c * y - e * x];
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
    for (let now = 0; now <= 1000; now += 50) scr.take(m.update(p, 0, now), now);
    const v = scr.at(1000), at = [-30, -15, 0, 5, 12, 20, 40, 80, 120], got = at.map((d) => shown(v, d, 0));
    assert.strictEqual(v.v[2], 1);
    // The same shape: every two of its places as far apart as on the map.
    at.forEach((a, i) => at.forEach((b, k) => near(Math.hypot(got[i][0] - got[k][0], got[i][1] - got[k][1]),
        Math.hypot(...l.point(s + LOOK + a).map((c, n) => c - l.point(s + LOOK + b)[n])), 0.6, name + ' at ' + s + ', ' + a + ' to ' + b + ' m')));
    // Seen 3 m ahead of the car standing there, along the chord from 10 m
    // behind that to 10 m ahead.
    const o = l.point(s + LOOK), q = l.point(s + LOOK + 40), e = l.point(s + LOOK - 10), f = l.point(s + LOOK + 10);
    const want = Math.atan2(q[0] - o[0], q[1] - o[1]) - Math.atan2(f[0] - e[0], f[1] - e[1]), is = -Math.atan2(got[6][1], got[6][0]);
    near(Math.abs(((want - is) / RAD + 540) % 360 - 180), 0, 1.5, name + ' at ' + s + ', its direction');
    // A lane keeps its width in the bend.
    for (const d of [0, 15, 30]) near(Math.hypot(...shown(v, d, 1.75).map((c, i) => c - shown(v, d, -1.75)[i])), 3.5, 1e-6);
}

// The G65's rule at speed: 3 m and 0.7 s ahead of the car, along the chord over
// the metres it goes in a second either way, no less than 10 and no more than
// 30. So a corner turns the road well before the car is there.
for (const kmh of [20, 30, 50, 80, 130]) for (const left of [60, 30, 20, 10, 0, -10]) {
    const v = kmh / 3.6, s = 150 - left, m = new MapLine(), scr = new Screen(), at = s + 3 + 0.7 * v, half = Math.max(10, Math.min(30, v));
    scr.take(m.update({ line: right, s }, v, 0), 0);
    const got = scr.at(0), a = right.point(at - half), b = right.point(at + half);
    near(got.v[0] + m.first, at, 1e-9, kmh + ' km/h, its place');
    near(got.v[3], Math.atan2(b[1] - a[1], b[0] - a[0]), 1e-9, kmh + ' km/h ' + left + ' m before, the way it looks');
    if (kmh === 30 && left === 10) assert.ok(90 - got.v[3] / RAD > 25, 'turned by ' + (90 - got.v[3] / RAD) + ' already');
}

// 2. Even: a noisy place, a corner, a longer line on the way. ----------------
{
    const m = new MapLine(), scr = new Screen(), short = line([[0, 0], [0, 150], [60, 150]]);
    let s = 60, last = null, seed = 5, windows = 0;
    const rnd = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647 - 0.5; };
    for (let now = 0; now < 12000; now += 50) {
        s += 0.5;
        scr.take(m.update({ line: now < 4000 ? short : right, s: s + rnd() * 3 }, 10, now), now);
        for (let t = 0; t < 50; t += 10) {
            const v = scr.at(now + t), far = shown(v, 20, 0);
            const place = v.v[0] + (scr.windows === windows && last ? 0 : NaN);
            // 10 m/s, and never more than 30 % off it; the picture 20 m on moves as evenly.
            if (last && !Number.isNaN(place)) {
                const by = v.v[0] - last.s;
                assert.ok(by > 0.1 * 0.65 && by < 0.1 * 1.35, 'moved ' + by + ' at ' + now);
            }
            if (last && now > MORPH_MS) near(Math.hypot(far[0] - last.far[0], far[1] - last.far[1]), 0, 0.6, 'the road jumps at ' + now);
            windows = scr.windows;
            last = { s: v.v[0], far };
        }
    }
    near(m.s, s, 3);
    assert.ok(scr.sends <= 12000 / 200 + 10 && scr.windows <= 7, scr.sends + ' sends, ' + scr.windows + ' windows');
    // Standing, nothing is sent.
    const n = scr.sends;
    for (let now = 12000; now < 20000; now += 50) scr.take(m.update({ line: right, s: m.s }, 0, now), now);
    assert.ok(scr.sends - n <= 2, 'standing: ' + (scr.sends - n));
}

// 3. Another road. ------------------------------------------------------------
{
    const run = (from, l1, l2, s, ms) => {
        const m = new MapLine(), scr = new Screen(), out = [];
        for (let now = 0; now <= ms; now += 50) {
            const l = now < from ? l1 : l2;
            scr.take(m.update(l ? { line: l, s } : null, 0, now), now);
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
    // A scene that begins with a line has it at once.
    assert.strictEqual(r.out[0][2], 1);
    r = run(1000, ahead, right, 60, 3000);
    near(shown(r.scr.at(3000), 150, 0)[1], -66, 3, 'turns right');
    // It parts right at the car: in the old one's place at once, as the G65's.
    const other = line([[0, 0], [100, 100], [300, 300]]);
    r = run(1000, ahead, other, 60, 1900);
    assert.ok(r.out.every((v) => v[2] === 1), 'never the camera\'s');
    assert.strictEqual(r.m.line, other);
    // There is none: over to the camera, never at once.
    r = run(1000, ahead, null, 60, 1900);
    const w = r.out.map((v) => v[2]);
    for (let i = 14; i < w.length; i++) assert.ok(Math.abs(w[i] - w[i - 1]) <= Math.PI / 2 * 50 / MORPH_MS + 1e-9, 'share ' + w[i - 1] + ' ' + w[i]);
    assert.ok(Math.min(...w.slice(20)) < 0.01);
    // More of the same road: there within the G65's 100 ms, the ribbon told once
    // where it ended before, and not of what is out of sight.
    const short = line([[0, 0], [0, 110]]);
    r = run(1000, short, ahead, 60, 1000);
    near(r.m.grown(), 110 - 60 - LOOK, 1e-6, 'grown from');
    assert.strictEqual(r.m.grown(), null, 'once');
    r = run(1000, short, ahead, 60, 1150);
    near(r.scr.at(1150).v[1], (POINTS - 1) * STEP, 1e-6, 'as far as the points go');
    r = run(1000, line([[0, 0], [0, 300]]), ahead, 60, 1200);
    assert.strictEqual(r.m.grown(), null, 'out of sight');
    // Somewhere else on the same line: the same way.
    const m = new MapLine();
    for (let now = 0; now <= 1000; now += 50) m.update({ line: right, s: 60 }, 0, now);
    m.update({ line: right, s: 60 + SNAP + 5 }, 0, 1050);
    assert.strictEqual(m.share.to, 0);
    for (let now = 1100; now <= 3000; now += 50) m.update({ line: right, s: 60 + SNAP + 5 }, 0, now);
    assert.deepStrictEqual([m.share.to, m.s], [1, 60 + SNAP + 5]);
}

// 3a. The road's two ends (glsl.js roadToScene): none of it past the end of what
// the map gives nor behind the first of its points; what stands on the road is
// not moved by them. The ribbon ends with the road, and grows on with it.
{
    const body = glsl.POSE.slice(glsl.POSE.indexOf('float g65End()'));
    assert.ok(body.includes('max(u_along.y - u_along.x, ' + ON.toFixed(1) + ')'), 'no nearer than ON metres');
    assert.ok(/v\.x = max\(v\.x, -u_pose\.x - g65End\(\)\);/.test(body), 'ahead');
    assert.ok(/v\.x = min\(v\.x, u_along\.x \/ .* - u_pose\.x\);/.test(body), 'behind');
    for (const [file, n] of [['rabbits', 4], ['stopline', 2]]) {
        const src = require('fs').readFileSync(require.resolve('../package/javascript/scene3d/' + file), 'utf8');
        assert.deepStrictEqual([src.split('g65Place(').length - 1, src.includes('roadToScene(')], [n, false], file);
    }
    const sent = [], r = Object.create((ribbon.GuidingLine || ribbon.Ribbon).prototype);
    Object.assign(r, { visible: true, layer: 1, s: { adapter: { animateUniform: (l, no, name, keys) => sent.push([name, keys[0][1], keys[keys.length - 1][1], keys[keys.length - 1][0]]) } } });
    r.dist = { from: 150, to: 150, start: 0, ms: 0 };
    r.grow(30, 1000);
    assert.ok(sent.length && sent.every((x) => x[0] === 'u_Distance'));
    near(sent[0][1], 30, 1e-6); near(sent[0][2], 150, 1e-6); near(sent[0][3], 800, 1, '150 m/s');
    const n = sent.length;
    r.grow(149.5, 5000);
    r.visible = false;
    r.grow(30, 5000);
    assert.strictEqual(sent.length, n, 'nothing to grow');
}

// 4. A phone's manoeuvre against the map's likely path. ------------------------
const turn = (dir, kind, o) => Object.assign({ dir, kind: kind || 'turn', projected: true }, o);
{
    const is = (l, t, at) => takes(l, at || 150, t);
    assert.strictEqual(is(right, turn('RIGHT')), true, 'the map turns the same way');
    assert.strictEqual(is(right, turn('LEFT')), false);
    assert.strictEqual(is(ahead, turn('RIGHT')), false, 'the map goes straight on');
    assert.strictEqual(is(ahead, turn('STRAIGHT_ON')), true);
    assert.strictEqual(is(right, turn('STRAIGHT_ON')), false);
    assert.strictEqual(is(right, turn('NONE')), false, 'no way named: not known to be the same');
    assert.strictEqual(is(right, turn('LEFT', 'turn', { projected: false })), true, 'BMW\'s own route is the map\'s');
    assert.strictEqual(is(right, null), true);
    assert.strictEqual(is(line([[0, 0], [0, 160]]), turn('LEFT')), null, 'not enough of the line');
    // Not what leads off a road.
    for (const kind of ['destination', 'keep', 'lanechange', 'transport']) assert.strictEqual(is(ahead, turn('LEFT', kind)), true, kind);
    // An exit parts gently.
    const exit = line([[0, 0], [0, 150], [1, 175], [6, 200], [19, 235], [90, 430]]);
    assert.strictEqual(is(exit, turn('HIGHWAY_OUT_RIGHT', 'branch')), true);
    assert.strictEqual(is(exit, turn('HIGHWAY_OUT_LEFT', 'branch')), false);
    // A roundabout by the angle of the exit, clockwise from straight on.
    const round = (exitAngle) => turn(undefined, 'roundabout', { exitAngle, side: 'right' });
    for (const a of [0, 350]) assert.strictEqual(is(over, round(a)), true, 'straight over');
    for (const a of [90, 180, 270, null]) assert.strictEqual(is(over, round(a)), false, 'the exit at ' + a);
    assert.strictEqual(is(right, round(90)), true, 'the first exit');
    assert.strictEqual(is(ahead, round(90)), false, 'the map goes straight on');
    // Rings of every size, the road out bending on at once, either side of the
    // road: the exit the phone names is on the route, the next one is not. A
    // path that ends inside is not known yet.
    const way = (R, exit, bend, left) => {
        const out = [[0, 0], [0, 150]], t = exit * RAD, c = [0, 150 + R + 4], from = 250, to = 270 + 180 - exit - 20;
        for (let a = from + 30; a <= to; a += 10) out.push([c[0] + R * Math.cos(a * RAD), c[1] + R * Math.sin(a * RAD)]);
        let p = [c[0] + (R + 4) * Math.sin(t), c[1] + (R + 4) * Math.cos(t)], h = t;
        out.push(p);
        for (let i = 0; i < 40; i++) { p = [p[0] + 5 * Math.sin(h), p[1] + 5 * Math.cos(h)]; out.push(p); if (i > 4) h += bend * RAD * 5; }
        return line(left ? out.map((q) => [-q[0], q[1]]) : out);
    };
    for (const R of [12, 18, 25]) for (const exit of [0, 90, -90]) for (const bend of [0, 0.8, -0.8]) for (const left of [false, true]) {
        const l = way(R, exit, bend, left), say = (a) => is(l, turn(undefined, 'roundabout', { exitAngle: ((left ? -a : a) + 360) % 360, side: left ? 'left' : 'right' })), what = [R, exit, bend, left].join();
        assert.strictEqual(say(exit), true, what);
        assert.strictEqual(say(exit + 90), false, what + ' the one before');
        assert.strictEqual(say(exit - 90), false, what + ' the next');
    }
    const whole = way(18, 0, 0, false), inside = line(whole.points.filter((q) => q[1] < 170));
    assert.strictEqual(is(inside, round(0)), null, 'it ends inside');
}
{
    // A phone's distance comes in steps while the car goes on: said once,
    // within a second of 150 m, and it stays so up to the turn.
    for (const [every, by] of [[1000, 1], [1000, 10], [2000, 1], [3000, 50]]) for (const v of [5, 10, 16, 20, 25, 30]) for (const [dir, on] of [['LEFT', false], ['RIGHT', true]]) {
        const o = new OnRoute(), long = line([[0, 0], [0, 300], [250, 300]]), said = [];
        let given = 300;
        for (let now = 0, s = 0; s < 295; now += 50, s = v * now / 1000) {
            if (now % every === 0) given = Math.round((300 - s) / by) * by;
            const is = o.update({ line: long, s }, turn(dir), given, now);
            if (said[said.length - 1] !== is) said.push(is);
            if (s > 150 + v + by) assert.strictEqual(is, on, dir + ' at ' + s + ' m, ' + v + ' m/s, every ' + every);
            if (s < 150 - by) assert.strictEqual(is, true, 'too soon at ' + s);
        }
        assert.strictEqual(said.length, on ? 1 : 2);
    }
    // One that says otherwise for a moment changes nothing.
    const p = { line: right, s: 60 }, o = new OnRoute();
    for (let now = 0; now < 3000; now += 50) assert.strictEqual(o.update(p, now === 1500 ? turn('LEFT') : turn('RIGHT'), 90, now), true);
    // From the start it counts at once.
    const first = new OnRoute();
    assert.strictEqual(first.update(p, turn('LEFT'), 90, 0), false);
    // The phone's route changes while the turn is still ahead: asked anew.
    for (let now = 50; now < 800; now += 50) first.update(p, turn('RIGHT'), 90, now);
    assert.strictEqual(first.on, true, 'the route is another');
    // The wrong way, and the car turns off it: nothing is right again when the
    // phone goes over to its next manoeuvre, nor while the car has no place,
    // but once the map's path is where the car went.
    const drive = (then) => {
        const q = new OnRoute(), out = [];
        let now = 0;
        const step = (r, t, metres, n) => { for (let i = 0; i < n; i++, now += 50) out.push(q.update(r(i), t, metres, now)); return q.on; };
        assert.strictEqual(step((i) => ({ line: ahead, s: 60 + i / 2 }), turn('LEFT'), null, 40), true);
        for (let s = 80; s < 145; s += 5) step(() => ({ line: ahead, s }), turn('LEFT'), 150 - s, 10);
        assert.strictEqual(q.on, false);
        return then(step, q);
    };
    const west = new Line(line([[0, 60], [0, 150], [-250, 150]]).points, 5000);
    drive((step, q) => {
        assert.strictEqual(step((i) => ({ line: ahead, s: 145 + i / 4 }), turn('RIGHT'), 400, 40), false, 'the next manoeuvre');
        assert.strictEqual(step(() => null, turn('RIGHT'), 380, 40), false, 'no place in the turn');
        assert.strictEqual(q.update({ line: west, s: 5100 }, turn('RIGHT'), 370, 1e5), true, 'where the car went');
    });
    // It goes on along it all the same: right again past the manoeuvre.
    drive((step) => {
        assert.strictEqual(step((i) => ({ line: ahead, s: 145 + i / 2 }), turn('STRAIGHT_ON'), 900, 60), false);
        assert.strictEqual(step((i) => ({ line: ahead, s: 175 + i / 2 }), turn('STRAIGHT_ON'), 870, 40), true);
    });
    // The new path is wrong as well: no moment in between.
    drive((step) => {
        assert.strictEqual(step((i) => ({ line: west, s: 5080 + i / 10 }), turn('RIGHT'), 60, 40), false);
    });
    // No line for long: not known, so as without a map, but not for the one
    // the path misses as long as no other is named.
    drive((step) => {
        assert.strictEqual(step(() => null, turn('LEFT'), 5, 200), false);
        assert.strictEqual(step(() => null, null, null, 200), false);
        assert.strictEqual(step(() => null, turn('RIGHT'), 400, 90), false);
        assert.strictEqual(step(() => null, turn('RIGHT'), 400, 20), true);
    });
    // Its distance or the step itself missing changes nothing, however long,
    // standing or not; nor does what comes back.
    for (const left of [100, 25]) for (const [t, m] of [[turn('LEFT'), null], [turn('LEFT'), NaN], [null, null]]) for (const v of [0, 0.1]) {
        const q = new OnRoute();
        for (let now = 0, s = 150 - left; now < 9000; now += 50, s += v)
            assert.strictEqual(q.update({ line: ahead, s }, now >= 1000 && now < 6000 ? t : turn('LEFT'), now >= 1000 && now < 6000 ? m : 150 - s, now), false, left + ' m, ' + m + ' at ' + now);
    }
    // The first evidence after none, and a route that is another's: BMW's own at
    // once, a phone's by its own manoeuvre.
    {
        const q = new OnRoute(), at = { line: ahead, s: 125 }, own = (o) => turn('LEFT', 'turn', o);
        for (let now = 0; now < 2000; now += 50) assert.strictEqual(q.update(at, null, null, now), true, 'nothing known');
        for (let now = 2000; now < 3000; now += 50) q.update(at, own({ routeEpoch: 1 }), 25, now);
        assert.strictEqual(q.on, false);
        assert.strictEqual(q.update(at, own({ projected: false, routeEpoch: 2 }), 25, 3000), true, 'BMW\'s');
        assert.strictEqual(q.update(at, own({ routeEpoch: 3 }), 25, 3050), false, 'the phone\'s again');
        assert.strictEqual(q.update(at, turn('STRAIGHT_ON', 'turn', { routeEpoch: 4 }), 25, 3100), true, 'another route of the phone\'s');
    }
}

// 5. In the scene: one frame's points for every part on the road, the ones
// made later too; nothing of it without a map. --------------------------------
{
    const road = { width: 3.5, offset: 0, sign: 1, sides: [{ id: 2, center: 3.5, width: 3.5 }], cars: [], lane: 1 };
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
    assert.deepStrictEqual([mine[0].v, mine.filter((o) => o.op === 'value').length, mine[mine.length - 1].op], ['0 0 0 0', 1, 'stop']);
    if (preview.chrome()) {
        const r = preview.render(whole, on.end), row = (y) => { let a = 0, n = 0; for (let x = 0; x < 800; x++) { const o = (y * 800 + x) * 4; if (r.rgba[o] + r.rgba[o + 1] + r.rgba[o + 2] > 60) { a += x; n++; } } return n ? a / n : null; };
        assert.deepStrictEqual(r.errors, []);
        let far = null;
        for (let y = 60; far === null; y++) far = row(y);
        assert.ok(far > 480, 'the road goes off to the right: ' + far);
    }
}

// 6. Which road the scene shows, and the route's ribbon on it. ------------------
{
    const road = { width: 3.5, offset: 0, sign: 1, sides: [{ id: 2, center: 3.5, width: 3.5 }], cars: [], lane: 1 };
    const base = { active: true, on: true, road, turn: null, metres: null, routing: false, projected: false, final: null, warning: null, bendRoad: true, speed: 10, street: null };
    const kind = (n) => ({ current: n, next: null, distance: null });
    let now = 0;
    const said = [], d = new Drive3D(preview.recorder(() => now), { info() {}, warn(m) { assert.fail(m); }, event(e) { if (/road-/.test(e)) said.push(e.slice(11)); } });
    d.ready();
    const go = (o, ms) => { const seen = []; for (const to = now + ms; now < to; now += 50) { d.frame(Object.assign({}, base, { stamp: now, ahead: { line: ahead, s: 60 } }, o), now); if (seen[seen.length - 1] !== d.type) seen.push(d.type); }
        return seen.join() + (d.ribKey.startsWith('true') ? ' ribbon' : '') + (d.laneLayer ? ' lanes' : ''); };
    assert.strictEqual(go({}, 1000), 'STATIC', 'no route: the plain lane');
    assert.strictEqual(go({ routing: true }, 2000), 'STATIC,TRANSIENT,DYNAMIC ribbon'.slice(7), 'guided');
    assert.strictEqual(go({ routing: true, turn: turn('RIGHT'), metres: 300 }, 1000), 'DYNAMIC ribbon', 'a turn far off');
    assert.strictEqual(go({ routing: true, turn: turn('RIGHT'), metres: 90 }, 2500), 'DYNAMIC,TRANSIENT,STATIC', 'the route turns off, the map goes on');
    for (const o of [{ turn: turn('RIGHT') }, {}]) assert.strictEqual(go(Object.assign({ routing: true }, o), 3000), 'STATIC', 'a step or distance missing');
    assert.strictEqual(go({ routing: true, turn: turn('STRAIGHT_ON'), metres: 90 }, 2500), 'STATIC,TRANSIENT,DYNAMIC ribbon');
    assert.strictEqual(go({}, 2000), 'TRANSIENT,STATIC', 'the route is over');
    assert.strictEqual(go({ street: kind(17) }, 2000), 'TRANSIENT,DYNAMIC lanes', 'a motorway without a route');
    assert.strictEqual(go({ street: kind(17), routing: true, turn: turn('RIGHT'), metres: 90 }, 2000), 'DYNAMIC lanes', 'off the route: no ribbon');
    assert.strictEqual(go({ street: kind(19) }, 1000), 'DYNAMIC lanes', 'its exit');
    assert.strictEqual(go({ street: kind(12) }, 2000), 'TRANSIENT,STATIC', 'and off it');
    assert.deepStrictEqual(said, ['plain', 'map', 'plain', 'map', 'plain', 'map', 'plain'], 'what the exported log says of it');
}
console.log('mapline ok');
