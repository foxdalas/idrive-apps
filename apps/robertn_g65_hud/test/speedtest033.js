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
const { direction } = require('../package/javascript/sources030');
{
    let now = 1000;
    const t = new Traffic030(() => now);
    t.ego = { v: 0, at: now };
    assert(t.standing());
    for (const v of [-2, -.01, .3, 2, NaN]) { t.ego = { v, at: now }; assert(!t.standing(), 'not standing at ' + v); }
    t.ego = { v: 0, at: now - 300 };
    assert(!t.standing(), 'stale');
    t.ego = null;
    assert(!t.standing(), 'unknown');
    assert.deepStrictEqual([0, 'FAHRZEUG_STEHT', 1, 'FAHRZEUG_FAEHRT_RUECKWAERTS', 3, 14, 15, 'SIGNAL_UNBEFUELLT', undefined].map(direction),
        ['standing', 'standing', 'moving', 'moving', 'moving', null, null, null, null]);
}
const manifest = require('../package/manifest.json');
assert.deepStrictEqual(manifest.proxies['de.bmw.chassis.SpeedAcceleration'], { instances: '1', attributes: { drivingDirection: 'rs' } });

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
        h.ctx.settings.set('hideSpeedTest', true);
        speed = 0; h.tick(); await flush(); await flush();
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
    // +0.2 m/s with a fresh sample and a confirmed standstill: standing.
    h.ctx.settings.set('hideSpeedTest', true);
    h.tick(); await flush(); await flush();
    dir(0); speed = .2; h.tick(); h.tick();
    assert(cover(), 'creeping below 0.3 m/s with the car confirming standstill');
    // Off by hand, logged; the watch closes.
    lines.length = 0;
    h.ctx.settings.set('hideSpeedTest', false);
    h.tick();
    assert(!cover() && lines.includes('speed test: off'));
    await flush();
    assert(h.ctx.calls.filter((c) => c.iface === 'de.bmw.chassis.SpeedAcceleration').every((c) => c.closed), 'unwatched when off');
    h.ctx.cleanup();
    console.log('PASS speed-cover test: off by default, not saved, fails closed (fresh valid standstill AND the car\'s confirmed standstill, a visible turn), off on any motion, logged');
})().catch((e) => { console.error(e); process.exitCode = 1; });
