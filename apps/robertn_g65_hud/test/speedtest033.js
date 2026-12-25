// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// "Hide BMW speed (test)": off by default and never saved. While on, the
// car stands and our HUD is shown, an opaque black box covers KOMBI's speed
// and limit sign (x 157-397, y 286-377, 6 px margin) with a 2 px dim white
// outline and a TEST label outside it; the app flags the test to the
// renderer (hud_test). Moving switches it off at once. All of it is logged.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Cover = require('../package/javascript/cover030');
const { ClusterRender } = require('../package/javascript/cluster_render_client');
const { harness } = require('./harness');
const spec = require('../package/javascript/kit/app-spec.json');

const item = spec.settings.find((s) => s.key === 'hideSpeedTest');
assert.deepStrictEqual([item.type, item.default, item.transient], ['bool', false, true]);
const desc = require('../package/rhmiData/uiDescriptions/ID7/uiDescription.json');
assert.strictEqual(desc.containers['1'].components['40'].name, 'SET_HIDESPEEDTEST');

// Not saved, not loaded.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g65-test-'));
const cwd = process.cwd();
process.chdir(dir);
const quiet = () => {};
const sdk = { logging: { getSDKLogger: () => ({ info: quiet, warn: quiet, error: quiet }) }, OnlineApp: class {} };
const { Settings, SPEC } = require('../package/javascript/kit/mgu')(sdk);
process.removeAllListeners('uncaughtException');   // the app's FATAL handler hides assertions
fs.writeFileSync('settings.json', JSON.stringify({ hideSpeedTest: true }));
const s = new Settings(SPEC.settings);
assert.strictEqual(s.get('hideSpeedTest'), false, 'starts off whatever was saved');
s.set('hideSpeedTest', true);
assert.strictEqual(s.get('hideSpeedTest'), true);
assert(!('hideSpeedTest' in JSON.parse(fs.readFileSync('settings.json'))), 'never saved');
process.chdir(cwd);
fs.rmSync(dir, { force: true, recursive: true });

// The picture: the opaque box, its outline, the label outside it.
const px = Cover.picture(), W = Cover.COVER.w, H = Cover.COVER.h;
const at = (x, y) => { const i = ((y - Cover.COVER.y) * W + x - Cover.COVER.x) * 4; return [px[i], px[i + 1], px[i + 2], px[i + 3]]; };
for (const [x, y] of [[151, 280], [403, 383], [157, 286], [397, 377], [277, 331]])
    assert.deepStrictEqual(at(x, y), [0, 0, 0, 255], 'opaque black at ' + x + ',' + y);
for (const [x, y] of [[149, 300], [150, 300], [404, 300], [405, 300], [250, 278], [250, 279], [250, 384], [250, 385]]) {
    const p = at(x, y);
    assert(p[0] === 255 && p[3] > 60 && p[3] < 200, 'dim white outline at ' + x + ',' + y + ': ' + p);
}
for (let y = 0; y < H; ++y) for (let x = 0; x < W; ++x) {
    const edge = x === 0 || y === 0 || x === W - 1 || y === H - 1;
    if (edge) assert.strictEqual(px[(y * W + x) * 4 + 3], 0, 'clear border');
}
let label = 0;
for (let y = 0; y < H; ++y) for (let x = 406 - Cover.COVER.x + 1; x < W; ++x) if (px[(y * W + x) * 4 + 3]) label++;
assert(label > 100, 'the TEST label right of the box: ' + label);
assert.strictEqual(Cover.picture(), px, 'drawn once');

// The client flags the test in its hello and heartbeats only while it runs.
const c = new ClusterRender('robertn_g65_hud', '/nonexistent');
assert.deepStrictEqual(c._over(), {});
c.hudTest = true; c.overStock = true;
assert.deepStrictEqual(c._over(), { over_stock: 1, hud_test: 1 });

// Fresh, valid, not negative, below 0.3 m/s: standing. Anything else no.
const { Traffic030 } = require('../package/javascript/traffic030');
const { direction, Sources030 } = require('../package/javascript/sources030');
const { scene } = require('./events030');
{
    let now = 1000;
    const t = new Traffic030(() => now);
    t.enable(true);
    const feed = (source, at, v) => {
        now = at;
        const obj = scene(source);
        obj.egoVehicle.absoluteVelocityX = v === undefined ? 0 : v;
        t.push(obj);
    };
    feed(0, 1000);
    assert(t.standing());
    for (const v of [-2, -.01, .3, 2, NaN]) { feed(100, 1100, v); assert(!t.standing(), 'not standing at ' + v); feed(0, 1000); t.clear('down'); feed(0, 1000); }
    now += 300;
    assert(!t.standing(), 'stale arrival');
    t.ego = null;
    assert(!t.standing(), 'unknown');
    // Source times 0/100/200 arriving at 0/100/750: the last zero speed
    // came recently but is 550 ms old on the source clock. Not standing,
    // whatever the playout buffer would do with it.
    const late = new Traffic030(() => now);
    late.enable(true);
    for (const [source, at] of [[0, 5000], [100, 5100]]) {
        now = at; const obj = scene(source); obj.egoVehicle.absoluteVelocityX = 0; late.push(obj);
        assert(late.standing(), 'on time at ' + at);
    }
    now = 5750; const obj = scene(200); obj.egoVehicle.absoluteVelocityX = 0; late.push(obj);
    assert(late.ego && late.ego.at === 5750, 'the late sample was accepted');
    assert(!late.standing(), 'a sample 550 ms late is no standstill');
    assert.deepStrictEqual([0, 'FAHRZEUG_STEHT', 1, 'FAHRZEUG_FAEHRT_RUECKWAERTS', 3, 14, 15, 'SIGNAL_UNBEFUELLT', undefined].map(direction),
        ['standing', 'standing', 'moving', 'moving', 'moving', null, null, null, null]);
}
const manifest = require('../package/manifest.json');
assert.deepStrictEqual(manifest.proxies['de.bmw.chassis.SpeedAcceleration'], { instances: '1', attributes: { drivingDirection: 'rs', vehicleSpeed: 'rs', YawSpeedVehicle: 's' } });

// The gating, end to end.
(async () => {
    const flush = () => new Promise((ok) => setImmediate(ok));
    const h = harness({ roadView: false, hideSpeedTest: true });
    const lines = [];
    h.hud.log = Object.assign(Object.create(h.hud.log), { info: (l) => lines.push(l) });
    const traffic = h.hud.sources.traffic;
    let speed = 0, fresh = true;
    traffic.speed = () => speed;
    traffic.standing = () => fresh && speed != null && speed >= 0 && speed < .3;
    const dir = (d) => h.ctx.emit('drivingDirection', { drivingDirectionConfirmed: d }, 'SpeedAcceleration');
    const cover = () => h.hud.pictures.has('cover');
    h.tick();
    await flush(); await flush();
    assert(h.ctx.calls.some((c) => c.iface === 'de.bmw.chassis.SpeedAcceleration' && c.fields.drivingDirection), 'watched while on');
    assert(!cover() && lines.includes('speed test: on'));
    assert.strictEqual(h.client.hudTest, false);
    h.nav.show = { kind: 'turn', dir: 'RIGHT', dist: '300', unit: 'm', road: 'A', routeEpoch: 1, src: 'events', uid: 2 };
    for (let i = 0; i < 4; ++i) h.tick();
    assert(!cover() && h.client.hudTest === false, 'no confirmed standstill: no box, no flag');
    assert(lines.includes('speed test: cover hidden (standstill not confirmed)'), lines.join('|'));
    dir('FAHRZEUG_STEHT');
    h.tick(); h.tick();
    assert(cover() && h.client.hudTest === true, 'both say standing, the turn visible: the box');
    const opts = h.images.get(h.hud.pictures.get('cover').ref);
    assert.deepStrictEqual([opts.x, opts.y, opts.w, opts.h, opts.hud_instruction, opts.opacity], [148, 277, 322, 110, 1, 1]);
    assert(h.last('cover').equals(px) && lines.includes('speed test: cover shown'));
    // Fail closed: unknown, stale, negative, rolling, an unknown direction.
    for (const [name, set, reset] of [
        ['unknown', () => { speed = null; }, () => { speed = 0; }],
        ['stale', () => { fresh = false; }, () => { fresh = true; }],
        ['direction unfilled', () => dir(15), () => dir(0)],
        ['direction error', () => dir(14), () => dir(0)]]) {
        set(); h.tick();
        assert(!cover() && h.client.hudTest === false, name + ': no box, no flag');
        reset(); h.tick(); h.tick();
        assert(cover(), name + ': back');
    }
    // The turn held (a give-way gap): no box although our layers are "shown".
    h.nav.view = () => ({ show: null, giveWay: true });
    h.tick();
    assert(!cover() && h.client.hudTest === false, 'held turn: no box');
    h.nav.view = () => ({ show: h.nav.show, giveWay: false });
    h.tick(); h.tick(); h.tick();
    assert(cover(), 'the turn back: the box');
    // Moving: negative (reversing) or above 0.3 m/s or a moving direction: off at once.
    for (const [name, set] of [['reverse', () => { speed = -2; }], ['rolling', () => { speed = .4; }], ['direction', () => dir(1)]]) {
        lines.length = 0;
        speed = 0;
        h.ctx.settings.set('hideSpeedTest', true);
        h.tick(); await flush(); await flush();
        dir(0); h.tick(); h.tick();
        assert(cover(), name + ': on again');
        set(); h.tick();
        assert(!cover() && h.client.hudTest === false, name + ': gone in the same tick');
        assert(lines.some((l) => /^speed test: the car moves/.test(l)), lines.join('|'));
        await flush();
        assert.strictEqual(h.ctx.settings.get('hideSpeedTest'), false, name + ': the setting is off');
        speed = 0; dir(0); h.tick();
        assert(!cover(), name + ': stays off when the car stops again');
    }
    // Motion latches: even when switching the setting off does not take,
    // the car standing again never brings the box back on its own.
    {
        speed = 0;
        h.ctx.settings.set('hideSpeedTest', true);
        h.tick(); await flush(); await flush();
        dir(0); h.tick(); h.tick();
        assert(cover(), 'latch: on again');
        const set = h.ctx.settings.set;
        h.ctx.settings.set = (k, v) => { if (k !== 'hideSpeedTest') set(k, v); };
        speed = .5; h.tick();
        assert(!cover(), 'latch: moving');
        await flush();
        assert.strictEqual(h.ctx.settings.get('hideSpeedTest'), true, 'latch: the write did not take');
        speed = 0; dir(0); h.tick(); h.tick(); h.tick();
        assert(!cover() && h.client.hudTest === false, 'latch: motion holds the test off until it is turned on again');
        h.ctx.settings.set = set;
        set('hideSpeedTest', false); h.tick();
    }
    // +0.2 m/s with a fresh sample and a confirmed standstill: standing.
    h.ctx.settings.set('hideSpeedTest', true);
    h.tick(); await flush(); await flush();
    dir(0); speed = .2; h.tick(); h.tick();
    assert(cover(), 'creeping below 0.3 m/s with the car confirming standstill');
    // BMW reduces its road view when the car crawls or stands, and the
    // view's speed goes with it: the car's own standstill flag does then.
    {
        const VALID = 'SIGNALWERT_IST_GUELTIG_UND_ABGESICHERT_UND_PLAUSIBILISIERT';
        let alive = 0;
        // The car's message, counting on: near a standstill, 0, valid.
        const near = (o) => h.ctx.emit('vehicleSpeed', Object.assign({ aliveSpeedVehicle: alive = (alive + 1) % 15,
            statusSpeedVehicleNearStandstill: 'FAHRZEUG_IM_STILLSTANDSNAHEN_BEREICH', speedVehicleCentreOfGravity: 0,
            qualifierSpeedVehicleCentreOfGravity: VALID }, o), 'SpeedAcceleration');
        h.hud.sources.now = () => h.clock.now;
        const events = [];
        h.hud.log.event = (e) => events.push(e);
        speed = null;
        h.tick(); h.tick();
        assert(!cover(), 'no road view, no word from the car: no box');
        assert.strictEqual(h.hud.statusText(), 'Speed test: no fresh standstill speed', 'the page says why');
        near(); h.tick(); h.tick();
        assert(!cover(), 'one message is no counting signal yet');
        for (let i = 0; i < 14; ++i) near();
        h.tick(); h.tick();
        assert(!cover(), 'nor is less than a round');
        near(); h.tick(); h.tick();
        assert(cover(), 'a whole round is');
        // A step back is an old message; two of them in turn go on for ever.
        near({ aliveSpeedVehicle: alive - 1 });
        assert(!cover(), 'a step back: gone with it');
        for (let i = 0; i < 12; ++i) { near({ aliveSpeedVehicle: i % 2 ? 1 : 2 }); h.tick(500); assert(!cover(), 'the same two again and again'); }
        // Nor any other few: 9, 14, 4 are three steps of five for ever.
        for (const loop of [[9, 14, 4], [0, 1, 2, 3, 4, 5, 6, 7], Array.from({ length: 14 }, (x, i) => i)])
            for (let i = 0; i < 60; ++i) { near({ aliveSpeedVehicle: loop[i % loop.length] }); h.tick(50); assert(!cover(), loop.length + ' old ones in turn'); }
        alive = 1;
        near(); for (let i = 0; i < 14; ++i) { near(); h.tick(); }
        assert(!cover(), 'after that not before a whole round');
        near(); h.tick(); h.tick();
        assert(cover(), 'a whole round on, past 14 to 0');
        // One lost: a round again.
        alive = (alive + 1) % 15; near(); h.tick();
        assert(!cover(), 'one missing');
        const stand = () => { for (let i = 0; i < 17; ++i) near(); h.tick(); h.tick(); assert(cover(), 'the car says it stands'); };
        stand();
        assert.strictEqual(h.hud.statusText(), 'Speed test: shown');
        h.tick(1001);
        assert(!cover(), 'a second without a repeat: unknown');
        stand();
        for (let i = 0, n = alive; i < 4; ++i) { near({ aliveSpeedVehicle: n }); h.tick(300); }
        assert(!cover(), 'the same counter again and again is no news');
        // Near a standstill is not one, and an unqualified 0 is none.
        for (const [o, why] of [[{ speedVehicleCentreOfGravity: 1 }, 'not 0'], [{ speedVehicleCentreOfGravity: 65535 }, 'unfilled'],
            [{ qualifierSpeedVehicleCentreOfGravity: 15 }, 'invalid'], [{ qualifierSpeedVehicleCentreOfGravity: 11 }, 'limited']]) {
            stand();
            near(o);
            assert(!cover(), why + ': gone with the signal');
            assert.strictEqual(h.hud.statusText(), 'Speed test: standstill speed not valid');
        }
        stand();
        near({ statusSpeedVehicleNearStandstill: 15 });
        assert(!cover(), 'an unknown state is no standstill');
        // The road view's speed against it: rolling back below the limit.
        stand();
        traffic.unrestAt = h.clock.now;
        near(); h.tick();
        assert(!cover(), 'the road view says otherwise');
        h.tick(1000);
        stand();
        near({ statusSpeedVehicleNearStandstill: 13 });
        assert(!cover(), 'not near a standstill any more: gone with the signal');
        await flush();
        assert.strictEqual(h.ctx.settings.get('hideSpeedTest'), false);
        assert.deepStrictEqual(events.filter((e) => /^cover\.(allowed|no-)/.test(e)).slice(0, 5),
            ['cover.no-speed', 'cover.allowed', 'cover.no-speed', 'cover.allowed', 'cover.no-speed']);
        for (const e of ['cover.moving', 'cover.shown', 'cover.removed', 'cover.no-valid']) assert(events.includes(e), e);
        const { valid } = require('../package/javascript/hud_log');
        for (const e of events) assert(valid(e), e + ' reaches the exported log');
        h.tick();
        h.ctx.settings.set('hideSpeedTest', true);
        h.tick(); await flush(); await flush();
        speed = 0; dir(0); h.tick(); h.tick();
        assert(cover());
    }
    // Off by hand, logged; the watch closes.
    lines.length = 0;
    h.ctx.settings.set('hideSpeedTest', false);
    h.tick();
    assert(!cover() && lines.includes('speed test: off'));
    await flush();
    assert(h.ctx.calls.filter((c) => c.iface === 'de.bmw.chassis.SpeedAcceleration').every((c) => c.closed), 'unwatched when off');
    h.ctx.cleanup();

    // Event-driven revocation: a moving or unavailable driving direction,
    // and a road sample that ends the standstill, tick the HUD at once.
    {
        const { context } = require('./fixture');
        const ctx = context();
        let now = 20000, ticks = 0;
        const src = new Sources030(ctx, () => { ticks++; }, () => now);
        src.start();
        src.roadView(true);
        src.standstill(true);
        await flush(); await flush();
        const edir = (d) => ctx.emit('drivingDirection', { drivingDirectionConfirmed: d }, 'SpeedAcceleration');
        edir(0);
        let before = ticks;
        edir(1);
        assert.strictEqual(src.direction, 'moving');
        assert(ticks > before, 'a moving direction ticks at once');
        edir(0); before = ticks;
        const sub = ctx.calls.find((c) => c.iface === 'de.bmw.chassis.SpeedAcceleration');
        sub.opts.availability(false);
        assert(src.direction === null && ticks > before, 'the direction going ticks at once');
        const road = (source, at, v) => {
            now = at; const obj = scene(source); obj.egoVehicle.absoluteVelocityX = v; ctx.emit('cyclicSceneUpdate', obj);
        };
        road(0, 20000, 0); road(100, 20100, 0);
        assert(src.traffic.standing());
        before = ticks;
        road(200, 20200, 0);
        assert.strictEqual(ticks, before, 'standing samples stay on the regular tick');
        road(300, 20300, 2);
        assert(!src.traffic.standing() && ticks > before, 'a moving road sample ticks at once');
        src.stop();
        ctx.cleanup();
    }
    // Motion between two reduced frames: the reduced one clears the speed
    // before the next tick, the motion stays known.
    {
        const g = harness({ roadView: false, hideSpeedTest: true }), src = g.hud.sources, t = src.traffic;
        src.now = t.now = () => g.clock.now;
        g.tick(); await flush(); await flush();
        g.nav.show = { kind: 'turn', dir: 'RIGHT', dist: '300', unit: 'm', road: 'A', routeEpoch: 1, src: 'events', uid: 2 };
        for (let i = 0; i < 4; ++i) g.tick();
        const say = (n) => g.ctx.emit('vehicleSpeed', { aliveSpeedVehicle: n, statusSpeedVehicleNearStandstill: 12,
            speedVehicleCentreOfGravity: 0, qualifierSpeedVehicleCentreOfGravity: 1 }, 'SpeedAcceleration');
        const reduced = () => g.ctx.emit('cyclicSceneUpdate', { displayState: 2 });
        const push = (at, v) => { const o = scene(at); o.egoVehicle.absoluteVelocityX = v; g.ctx.emit('cyclicSceneUpdate', o); };
        const up = () => g.hud.pictures.has('cover') || g.client.hudTest;
        g.ctx.emit('drivingDirection', { drivingDirectionConfirmed: 0 }, 'SpeedAcceleration');
        for (let i = 0; i < 16; ++i) say((i + 4) % 15); reduced(); g.tick(); g.tick();
        assert(g.hud.pictures.has('cover'), 'the road reduced, the car standing');
        push(0, -.2);
        assert(!up(), '-0.2 m/s: gone on receipt');
        reduced(); say(5); g.tick();
        assert(!up(), 'and not back at once');
        g.tick(1000); for (let i = 6; i < 22; ++i) say(i % 15); g.tick(); g.tick();
        assert(g.hud.pictures.has('cover'));
        push(2000, 2);
        assert(!up(), '2 m/s: gone on receipt');
        reduced(); say(7); say(8); g.tick(); g.tick();
        assert(!up() && g.hud.coverGate === 'moving', 'the motion is kept through the reduced frame');
        g.ctx.cleanup();
    }
    // The speed in a frame that has no road to draw counts against the
    // standstill as well, and never for one.
    for (const [name, spoil] of [['reduced', (o) => { o.displayState = 2; }], ['no lanes', (o) => { o.lanes = []; }],
        ['hidden', (o) => { o.displayState = 0; }], ['invalid', (o) => { o.sourceTimeStamp = null; }]]) {
        const g = harness({ roadView: false, hideSpeedTest: true }), src = g.hud.sources, t = src.traffic;
        src.now = t.now = () => g.clock.now;
        g.tick(); await flush(); await flush();
        g.nav.show = { kind: 'turn', dir: 'RIGHT', dist: '300', unit: 'm', road: 'A', routeEpoch: 1, src: 'events', uid: 2 };
        for (let i = 0; i < 4; ++i) g.tick();
        const up = () => g.hud.pictures.has('cover') || g.client.hudTest;
        const push = (at, v) => { const o = scene(at); spoil(o); o.egoVehicle.absoluteVelocityX = v; g.ctx.emit('cyclicSceneUpdate', o); };
        g.ctx.emit('drivingDirection', { drivingDirectionConfirmed: 0 }, 'SpeedAcceleration');
        push(0, 0); g.tick(); g.tick();
        assert(!up(), name + ': its 0 allows nothing');
        for (let n = 0; n < 16; ++n) g.ctx.emit('vehicleSpeed', { aliveSpeedVehicle: n % 15, statusSpeedVehicleNearStandstill: 12,
            speedVehicleCentreOfGravity: 0, qualifierSpeedVehicleCentreOfGravity: 1 }, 'SpeedAcceleration');
        g.tick(); g.tick();
        assert(g.hud.pictures.has('cover'), name);
        push(100, 2);
        assert(!up(), name + ': 2 m/s, gone on receipt');
        g.tick(); g.tick();
        assert(!up() && g.hud.coverGate === 'moving', name + ': and stays away');
        g.ctx.cleanup();
    }
    // A new renderer connection starts without the test flag.
    {
        const client = new ClusterRender('robertn_g65_hud', '/nonexistent');
        client.hudTest = true;
        client._reset();
        assert.strictEqual(client.hudTest, false, 'reset drops hud_test');
        assert.deepStrictEqual(client._over(), {});
    }
    console.log('PASS speed-cover test: off by default, not saved, fails closed (fresh valid standstill AND the car\'s confirmed standstill, a visible turn), off on any motion, logged');
})().catch((e) => { console.error(e); process.exitCode = 1; });
