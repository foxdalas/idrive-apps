// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The bend speed warning: SlopeHud's JoyRoadbook warningLevel tints the
// symbol yellow from 30 and red from 60 and enlarges it by up to 30 %.
// On 030 the level compares the ADAS estimated bend speed with the car.
// Uncalibrated, so telemetry only: the HUD logs the level and draws
// nothing. The drawing is kept for when it is calibrated on a car.
const assert = require('assert');
const A = require('../package/javascript/adas030');
const { Art030 } = require('../package/javascript/art030');
const { context, layout, warningTint } = require('../package/javascript/context030');
const { harness } = require('./harness');
const assert0 = require('assert');
const A030 = require('../package/javascript/adas030').Adas030;
assert0.strictEqual(A030.READABLE, false, 'navigation.ADAS is not read on 030');
A030.READABLE = true; // exercise the dormant path
const manifest = require('../package/manifest.json');
assert.strictEqual(manifest.proxies[A.IFACE], undefined);

assert.deepStrictEqual([0, 1, 2, 9, 49, 50, 62, 63, 'LESSTHAN_6_KM_S_H', '_46_MINUS_50_KM_S_H', 'X'].map(A.band),
    [5, 10, 15, 50, 250, null, null, null, 5, 50, null]);
const est = (b1, l1, b2, l2) => ({ estimatedSpeed1NavGraph2: b1, estimatedSpeed1LengthNavGraph2: l1,
    estimatedSpeed2NavGraph2: b2, estimatedSpeed2LengthNavGraph2: l2, estimatedSpeed3NavGraph2: 63,
    estimatedSpeed3LengthNavGraph2: 0, counterNavGraph2SpeedEstimatedProfile: 3 });
assert.deepStrictEqual(A.speeds(est(15, 120, 9, 200)), [{ value: 80, from: 0, to: 120 }, { value: 50, from: 120, to: 320 }]);
assert.strictEqual(A.radiusAt(A.speeds(est(15, 120, 9, 200)), 50), 50, 'the slowest segment that reaches the bend');
// The level: 15 % too fast is 30, 30 % is 60, 50 % and more is 100.
assert.deepStrictEqual([50, 57, 57.5, 65, 75, 90, 30].map((v) => A.warningLevel(v, 50)), [0, 25, 30, 60, 100, 100, 0]);
assert.strictEqual(A.warningLevel(60, null), null);
assert.strictEqual(A.warningLevel(NaN, 50), null);
// The tint and the scale, as SlopeHud computes them.
assert.deepStrictEqual(warningTint(30), { yellow: 0, red: 0, scale: 1 });
assert.deepStrictEqual(warningTint(45), { yellow: .5, red: 0, scale: 1 + .3 * 15 / 40 });
assert.deepStrictEqual(warningTint(70), { yellow: 1, red: .25, scale: 1.3 });
assert.deepStrictEqual(warningTint(100), { yellow: 1, red: 1, scale: 1.3 });

const art = new Art030();
const bend = { kind: 'curve', side: 'right', range: 120, dist: '120', unit: 'm' };
const draw = (w) => context(art, layout(null, Object.assign({}, bend, w ? { warning: w } : {}), true));
assert(draw(25).equals(draw(0)), 'below 30 nothing changes');
const ink = (px) => { let r = 0, g = 0, b = 0; for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 200 && px[i] > px[i + 2] + 80) { r++; if (px[i + 1] < px[i] * .35) g++; } return { warm: r, red: g }; };
assert(ink(draw(60)).warm > 300 && ink(draw(60)).red === 0, 'yellow at 60');
assert(ink(draw(100)).red > 300, 'red at 100');
const extent = (px) => { let n = 0; for (let y = 0; y < 50; ++y) for (let x = 0; x < 112; ++x) if (px[(y * 224 + x) * 4 + 3] > 160) n++; return n; };
assert(extent(draw(70)) > extent(draw(0)) * 1.4, 'enlarged by 30 %');

(async () => {
    const flush = () => new Promise((ok) => setImmediate(ok));
    // Motion off: no 500 ms fade-in redraws the bend on its own.
    const h = harness({ roadView: false, motion: false });
    let reply = est(9, 300, 63, 0);
    h.ctx.signals.proxy = () => Promise.resolve({ getValue: (f) => Promise.resolve(f === 'estimatedSpeedProfileNavGraph2' ? reply : null) });
    h.nav.show = { kind: 'turn', dir: 'RIGHT', dist: '800', unit: 'm', road: 'A', routeEpoch: 1, src: 'events', uid: 4 };
    h.nav.curve = bend;
    let speed = null;
    h.hud.sources.traffic.speed = () => speed;
    const lines = [];
    h.hud.log = Object.assign(Object.create(h.hud.log), { info: (l) => lines.push(l) });
    const plain = () => { const p = h.hud.programme.panel; assert.strictEqual(p.warning, undefined, 'never drawn'); };
    h.tick();
    await flush(); await flush();
    h.tick();
    plain();
    assert.deepStrictEqual(lines.filter((l) => /bend warning/.test(l)), ['bend warning (not drawn): none']);
    speed = 70 / 3.6;
    const writes = h.ops.filter((o) => o[0] === 'pixels').length;
    h.tick();
    plain();
    h.tick();
    assert.strictEqual(h.ops.filter((o) => o[0] === 'pixels').length, writes, 'nothing redrawn');
    speed = 50 / 3.6;
    h.tick();
    plain();
    reply = null;
    speed = 80 / 3.6;
    h.tick(1000);
    await flush(); await flush();
    h.tick();
    plain();
    assert.deepStrictEqual(lines.filter((l) => /bend warning/.test(l)), ['bend warning (not drawn): none',
        'bend warning (not drawn): red level 80 at 70 km/h, estimate 50 km/h, 120 m',
        'bend warning (not drawn): below level 0 at 50 km/h, estimate 50 km/h, 120 m',
        // The last estimate is still fresh until the empty reply lands.
        'bend warning (not drawn): red level 100 at 80 km/h, estimate 50 km/h, 120 m',
        'bend warning (not drawn): none'], 'logged when its band changes');
    h.ctx.cleanup();
    console.log('PASS bend speed warning: 5 km/h bands, level from the overshoot, logged on band changes, never drawn');
})().catch((e) => { console.error(e); process.exit(1); });
