// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The icon's tilt from signals of unknown unit, offset and sign
// (turning030.js): nothing until the drive has proven them, the G65's
// degrees with left positive then, nothing again once they stop fitting.
const assert = require('assert');
const T = require('../package/javascript/turning030');
const R = require('../package/javascript/roadrecord030');
const icon = require('../package/javascript/scene3d/icon');
const { RAD } = T;
const near = (a, b, e, m) => assert(Math.abs(a - b) < e, (m || '') + ' ' + a + ' vs ' + b);

// A car: yaw rate w(t) deg/s left positive, speed v, wheelbase 3 m, ratio 15.
function car(o) {
    o = Object.assign({ v: 14, slope: 0.005, zero: 32768, steer: 1, laneSign: 1, noise: 0, compass: -1, lane: true, gnss: true,
        yawSource: 'speed', still: false, q: 1, sq: 1, w: (t) => 12 * Math.sin(t / 4000) }, o);
    let now = 5000, alive = 0, heading = 90, seed = 7, shape = null;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
    const subs = {}, stopped = [], log = [], events = [];
    const t = new T.Turning030({ now: () => now, speed: () => o.v, standing: () => o.v === 0, shape: () => shape,
        log: { info: (m) => log.push(m), event: (e) => events.push(e) },
        watch: (iface, handlers, reset) => { subs[iface] = { handlers, reset }; return () => { delete subs[iface]; stopped.push(iface); }; } });
    t.enable(true);
    let out = null, w = 0, n = 0;
    const send = (iface, event, m) => { if (subs[iface]) subs[iface].handlers[event](m); };
    const run = (ms, peak) => {
        for (const to = now + ms; now < to;) {
            now += 20;
            w = o.v === 0 ? 0 : o.w(now);
            heading += o.compass * w * 0.02;
            if (!o.frozen) alive = (alive + 1) % 15;
            n = (n + 1) & 65535;
            send(T.IFACE.speed, 'YawSpeedVehicle', { yawVelocityVehicle: o.yawSource === 'speed' ? Math.round(o.zero + w / o.slope) : 65535,
                qualifierYawVelocityVehicle: o.yawSource === 'speed' ? o.q : 15, aliveYawVelocityVehicle: alive });
            if (o.yawSource === 'yaw') send(T.IFACE.yaw, 'yawRate', { counter: n, yawRate: { yawRate: w * RAD, invalidFlag: false },
                qualifierYawRate: 'SIGNALWERT_PLAUSIBEL', eventDataQualifier: 0 });
            const k = o.v ? w * RAD / o.v : 0;
            send(T.IFACE.steer, 'steeringAngleDriver', { counter: n, qualifierSteeringAngleDriver: o.sq, evenDataQualifier: 0,
                steeringAngleDriver: { steeringAngleDriver: o.steer * k * 45 / RAD, invalidFlag: false } });
            if (now % 100 === 0) {
                shape = o.lane && o.v ? { k: o.laneSign * k + o.noise * rnd(), c: 0, at: now, source: 2 } : null;
                out = t.view(now);
                if (peak && Math.abs(out.yawRate) > Math.abs(peak.yawRate || 0)) Object.assign(peak, out, { w });
            }
            if (now % 1000 === 0 && o.gnss) t.heading(((heading % 360) + 360) % 360);
        }
        return out;
    };
    return { o, t, run, log, events, subs, stopped, w: () => w, now: () => now };
}

// The line and its three groups.
{
    const f = new T.Fit(1);
    for (let i = 0; i < 59; i++) f.add(1000 + i, (i - 30) * 0.5);
    assert.strictEqual(f.line(), null, 'too few');
    for (let i = 0; i < 60; i++) f.add(1000 + i, (i - 30) * 0.5);
    near(f.line().slope, 0.5, 1e-9); near(f.line().zero, 1030, 1e-6); near(f.line().r2, 1, 1e-9);
    for (let i = 0; i < 5000; i++) f.add(1030, 0);
    near(f.line().slope, 0.5, 1e-6, 'an hour straight on changes nothing');
    const one = new T.Fit(1);
    for (let i = 0; i < 500; i++) one.add(1000 + i, i * 0.5);
    assert.strictEqual(one.line(), null, 'left turns only');
}
// A raw UInt16 by the lane's curvature, and the steering angle's unit.
for (const [slope, zero, steer] of [[0.005, 32768, 1], [-0.005, 32768, -1], [0.0625, 2047, RAD]]) {
    const c = car({ slope, zero, steer, gnss: false });
    let o = c.run(9000);
    assert.deepStrictEqual([o.yawRate, o.steering], [0, 0], 'nothing while unproven');
    c.run(60000);
    assert(c.events.includes('tilt.yaw') && c.events.includes('tilt.steering'), c.log.join('\n'));
    const peak = {};
    c.run(26000, peak);
    near(Math.abs(peak.yawRate), 12, 0.5, 'deg/s');
    assert.strictEqual(Math.sign(peak.yawRate), Math.sign(peak.w), 'left positive');
    near(peak.steering, peak.w * RAD / 14 * 45 / RAD, 3, 'degrees at the wheel');
    assert.strictEqual(Math.sign(icon.turn(peak.yawRate, peak.steering)), Math.sign(peak.w));
}
// By GNSS alone (no lines on the road), a compass's heading.
{
    const c = car({ lane: false });
    c.run(120000);
    assert.strictEqual(c.t.yaw && c.t.yaw.by, 2);
    near(c.t.yaw.slope, 0.005, 0.0003);
}
// The PT1 of 180 ms: 63 % of a step after 180 ms.
{
    const c = car({});
    c.run(80000);
    c.o.w = () => 0; c.run(3000);
    c.o.w = () => 10;
    near(c.run(200).yawRate, 10 * (1 - Math.pow(180 / 280, 2)), 0.8);
    near(c.run(2000).yawRate, 10, 0.1);
}
// Refused: noise, one direction only, evidence that disagrees, a gain no
// car has, a zero that is not where the car stands.
{
    const silent = (o, ms) => { const c = car(o); c.run(ms || 120000); const v = c.t.view(c.now()); return [v.yawRate, v.steering, c]; };
    let [y] = silent({ noise: 0.1, gnss: false });
    assert.strictEqual(y, 0, 'scatter');
    [y] = silent({ w: (t) => 6 + 5 * Math.sin(t / 4000) });
    assert.strictEqual(y, 0, 'left turns only');
    let c = silent({ compass: 1 })[2];
    assert.strictEqual(c.t.yaw, null, 'lane and GNSS disagree');
    assert.strictEqual(silent({ steer: 8 })[1], 0, 'in between radians and degrees');
    for (const o of [{ q: 15 }, { q: 11 }, { frozen: true }]) assert.strictEqual(silent(o)[0], 0, JSON.stringify(o));
    c = car({ v: 0 });
    c.run(10000);
    assert(c.t.still.n >= 10);
    c.o.v = 14; c.o.zero += 1000;
    c.run(90000);
    assert.strictEqual(c.t.yaw, null, 'standing it said something else');
}
// Proven, then the raw value means something else: withdrawn.
{
    const c = car({});
    c.run(80000);
    assert(c.t.yaw);
    c.o.slope = -0.005;
    c.run(200000);
    assert(c.events.includes('tilt.yaw-lost'), c.events.join());
    // Stale: nothing within FRESH_MS.
    const d = car({});
    d.run(80000);
    d.o.q = 15;
    assert.deepStrictEqual(d.run(100).yawRate, 0, 'an invalid message takes it back at once');
}
// YawSpeedVehicle gives nothing: YawRateProvision, one of them at a time.
{
    const c = car({ yawSource: 'yaw' });
    assert(!c.subs[T.IFACE.yaw]);
    c.run(T.SWITCH_MS + 1000);
    assert(c.subs[T.IFACE.yaw] && !c.subs[T.IFACE.speed] && c.stopped.includes(T.IFACE.speed));
    c.run(100000);
    near(c.t.yaw.slope, 1 / RAD, 3, 'radians a second');
    // Off: nothing subscribed, what was learnt stays.
    c.t.enable(false);
    assert.deepStrictEqual(Object.keys(c.subs), []);
    assert.strictEqual(c.t.view(c.now()), null);
    c.t.enable(true);
    assert(c.t.yaw);
}
// A few old messages said over and over are no news, whichever counter; a
// lost one now and then does not matter.
{
    const c = car({ gnss: false });
    c.run(60000);
    assert(c.t.yaw && c.t.steer);
    assert(Math.abs(c.t.view(c.now()).yawRate) > 0);
    for (const loop of [[3, 4], [9, 14, 4], [1, 2, 3, 4, 5, 6]]) {
        const s = new T.Signal('x', T.readSpeed), good = { yawVelocityVehicle: 34000, qualifierYawVelocityVehicle: 1 };
        let at = 0, n = 0;
        for (let i = 0; i < 12; ++i) s.take(Object.assign({ aliveYawVelocityVehicle: n++ % 15 }, good), at += 20);
        assert.strictEqual(s.value(at), 34000);
        n++;
        s.take(Object.assign({ aliveYawVelocityVehicle: n++ % 15 }, good), at += 20);
        assert.strictEqual(s.value(at), 34000, 'one lost');
        for (let i = 0; i < 60; ++i) s.take(Object.assign({ aliveYawVelocityVehicle: loop[i % loop.length] }, good), at += 20);
        assert.strictEqual(s.value(at), null, loop + ' in turn');
    }
}
// Too fast to be worth it: dropped for the run.
{
    const c = car({});
    for (let i = 0; i < T.INTERVALS; i++) c.subs[T.IFACE.speed].handlers.YawSpeedVehicle({ yawVelocityVehicle: 1, aliveYawVelocityVehicle: i % 15, qualifierYawVelocityVehicle: 1 });
    assert(!c.subs[T.IFACE.speed]);
}
// The recording: type 1 and type 8 carry the raw values and the fits,
// within the renderer's limits.
{
    const c = car({});
    const rec = new R.RoadRecord({ now: c.now, speed: () => 14, turning: c.t });
    const first = R.decodeGeo(rec.next());
    assert.deepStrictEqual([first.type, first.values.version, first.values.proven, first.values.steering], [8, R.VERSION, 0, 0]);
    c.run(80000);
    const take = (type) => { for (;;) { const r = rec.next(); c.run(200); if (r && R.decodeGeo(r).type === type) return r; } };
    const line = take(8), d = R.decodeGeo(line);
    assert(d && line.length <= R.GEO_BYTES, line);
    assert.deepStrictEqual([d.values.source, d.values.steering], [1, 1]);
    near(d.values.laneSlope, 5000, 60); near(d.values.laneZero, 32768, 20);
    while (rec.next()) c.run(200);
    c.run(200);
    const side = (e) => ({ ['aliveLaneMarking' + e]: 3 });
    rec.pairs.take(0, side('EGOLeftHandGeometry')); rec.pairs.take(1, side('EGORightHandGeometry'));
    const pair = R.decodeGeo(rec.next()).values;
    near(pair.yawRaw, 32768 + c.w() / 0.005, 60); assert.strictEqual(pair.yawQualifier, 1);
    near(pair.steering, c.w() * RAD / 14 * 45 / RAD * 100, 60);
    assert.strictEqual(R.decodeGeo('1' + ',1'.repeat(20)).values.yawQualifier, -1, 'a record of version 4');
}
// The whole way: BMW's messages, the sources, the projection's tick, the
// scene's icon. Written at once, with no animation, and no more than it moves.
{
    const { harness } = require('./harness');
    const h = harness({ roadView: true }), hud = h.hud, s = hud.sources, watches = {}, seen = [];
    s.now = s.traffic.now = () => h.clock.now;
    s.watch = (name, instance, handlers, reset, periodic) => { watches[name] = { handlers, periodic }; return () => { delete watches[name]; }; };
    hud.drive3d.frame = (i) => seen.push(i.turning);
    h.nav.show = { items: [], distance: 300, unit: 'm' };
    s.vehicle.hold = () => false;
    s.fixed = h.clock.now;
    h.tick();
    assert(watches[T.IFACE.speed].handlers.YawSpeedVehicle && watches[T.IFACE.speed].periodic && watches[T.IFACE.steer].periodic, 'cyclic: no HUD tick of their own');
    assert(!watches[T.IFACE.yaw]);
    s.turning.yaw = { slope: 0.005, zero: 32768, r2: 1, by: 1 };
    const say = (raw, alive) => watches[T.IFACE.speed].handlers.YawSpeedVehicle({ yawVelocityVehicle: raw, aliveYawVelocityVehicle: alive, qualifierYawVelocityVehicle: 1 });
    for (let i = 0; i < 9; ++i) say(34768, i);
    h.tick();
    near(seen[seen.length - 1].yawRate, 10, 1e-9);
    h.ctx.settings.set('roadView', false); h.ctx.settings.set('positionMarker', false);
    h.tick();
    assert(!watches[T.IFACE.speed] && !watches[T.IFACE.steer], 'no icon: nothing subscribed');
    s.stop();
    const preview = require('../tools/preview3d');
    const { Drive3D } = require('../package/javascript/scene3d/drive');
    let now = 0;
    const c = preview.recorder(() => now), d = new Drive3D(c, { info() {}, warn() {} });
    d.ready();
    const frame = (turning) => { now += 50; const n = c.ops.length; d.frame({ active: true, on: false, icon: true, road: null, stamp: null, turn: null,
        metres: null, routing: false, projected: false, final: null, warning: null, turning }, now);
    return c.ops.slice(n).filter((e) => e.o && e.o.name === 'u_icon0'); };
    frame(null); frame(null);
    const sent = frame({ yawRate: 10, steering: 0 });
    assert.strictEqual(sent.length, 2, 'the icon and its shadow');
    assert(sent.every((e) => e.o.op === 'uniform'), 'unanimated');
    assert.deepStrictEqual([d.scene.icon.state.turn, d.scene.icon.sent.u_icon0], [13.3, '13.300 2.660 ' + icon.CFG.tilt.toFixed(3) + ' 0.000'], 'roll, 0.2 of it as yaw');
    assert.strictEqual(frame({ yawRate: 10.01, steering: 0 }).length, 0);
    assert.strictEqual(frame({ yawRate: 0, steering: 0 }).length, 2);
}
console.log('030 turning: proven by the lane or GNSS, unit and sign found, refused when it does not fit');
