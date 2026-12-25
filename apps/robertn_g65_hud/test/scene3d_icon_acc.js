// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// G65 iconic element and ACC carpet: their logic, the messages they send
// (renderer animations, nothing repeated) and, with a headless Chromium,
// an approximate render.
const assert = require('assert');
const icon = require('../package/javascript/scene3d/icon');
const acc = require('../package/javascript/scene3d/acc');
const state = require('../package/javascript/scene3d/state030');
const { Scene3D } = require('../package/javascript/scene3d/scene');
const camera = require('../package/javascript/scene3d/camera');
const preview = require('../tools/preview3d');
const scenes = require('../tools/preview3d-scenes');

const near = (a, b, e) => assert.ok(Math.abs(a - b) < (e || 1e-6), a + ' vs ' + b);

// Turn: yaw × 0.2 first, steering × 0.1 second, degression, ±15°.
near(icon.turn(10, 0, false), 15 * 8 / 9);
near(icon.turn(0, -10, false), -15 * 0.5);
near(icon.turn(10, -10, false), -15 * 0.5);          // opposite signs: steering
near(icon.turn(5, 30, false), 15 * 27 / 28);          // same sign: the larger
near(icon.turn(10, 0, true), 15 * 8 / 9);   // enableTurnAngleMovement true
// Warning tint and upscale (donor figures: 60 → 1, 0, 1.25714; 70 → red .25, 1.3).
let w = icon.warning(60);
assert.deepStrictEqual([w.yellow, w.red], [1, 0]); near(1 + w.up, 1.25714, 1e-5);
w = icon.warning(70); near(w.red, 0.25); near(1 + w.up, 1.3);
assert.deepStrictEqual(icon.colorize('ACTIVE', { left: 'ACTIVE', right: 'ACTIVE' }, 0), [1, 0, 0]);
assert.deepStrictEqual(icon.colorize('ACTIVE', { left: 'STANDBY', right: 'ACTIVE' }, 45), [0, 0.5, 0]);
assert.deepStrictEqual(icon.colorize('TAKE_OVER_REQUEST', null, 0), [0, 0, 1]);
assert.deepStrictEqual(icon.colorize('BRAKE_ONLY', null, 90), [0, 0, 0]);

// 030 states.
assert.strictEqual(state.keepDistance({ acc: 1, follow: 1 }), 'ACTIVE');
assert.strictEqual(state.keepDistance({ acc: 1, follow: 2 }), 'GO_REQUEST');
assert.strictEqual(state.keepDistance({ acc: 2, follow: 0 }), 'OVERRIDE');
assert.strictEqual(state.keepDistance({ acc: 4, follow: 0 }), 'STANDBY');
assert.deepStrictEqual(state.lateral({ left: 1, right: 2, change: 0 }).right, 'STANDBY');
assert.deepStrictEqual(state.lateral({ left: 1, right: 1, change: 1 }).left, 'LANE_CHANGE_ACTIVE');

// Carpet visibility, colour, length (§2.2–2.4) and fades (§2.5).
assert.ok(acc.visible('ACTIVE') && acc.visible('OVERRIDE') && !acc.visible('STANDBY') && !acc.visible('OFF'));
assert.deepStrictEqual(acc.colour('CP60'), [0, -1]);
const lsaOn = { left: 'ACTIVE', right: 'ACTIVE', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' };
const lsaOff = { left: 'INACTIVE', right: 'INACTIVE', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' };
const L = (o) => acc.length(Object.assign({ lateral: lsaOn, scene: 'DYNAMIC', mask: 'NO_MASK', target: null, stopLine: null }, o));
assert.strictEqual(L({ target: { x: 95, egoLane: true } }).carpet, 95);      // ego lane: to the car, no cap
assert.strictEqual(L({ target: { x: 95, egoLane: false } }).carpet, 70);
assert.strictEqual(L({ scene: 'STATIC', target: { x: 95, egoLane: false } }).carpet, 30);
assert.strictEqual(L({ lateral: lsaOff }).carpet, 20);                       // default object 20 m
assert.deepStrictEqual(L({ stopLine: 12, target: { x: 50, egoLane: true } }), { carpet: 12, left: 70, right: 70, source: 'STOPLINE' });
assert.strictEqual(L({ scene: 'BASIC', target: { x: 50, egoLane: false } }).carpet, 20);
assert.strictEqual(L({ scene: 'EMPTY' }).carpet, 0);
assert.deepStrictEqual(acc.fades(30, 'DEFAULT'), [1 / 3, 10 / 30]);
assert.deepStrictEqual(acc.fades(12, 'DEFAULT'), [10 / 12, 5 / 12]);
near(acc.fades(17.5, 'DEFAULT')[1], 7.5 / 17.5);
assert.strictEqual(acc.fades(40, 'STOPLINE')[1], 0.01);

// Messages: growth at 14 ms a metre, no restart within 3 m, a 500 ms
// fade, the length reset once faded out; the icon's tint over 500 ms;
// nothing sent for an unchanged input.
let now = 0;
const c = preview.recorder(() => now);
const sc = new Scene3D(c, { info() {}, warn() {} });
sc.camera([[0].concat(camera.params(camera.STATES.DEFAULT))]);
sc.build();
const ops = () => c.ops.filter((e) => e.o && e.o.op === 'animate').map((e) => e.o);
const carpetIn = { keepDistance: 'ACTIVE', lateral: lsaOn, scene: 'DYNAMIC', mask: 'NO_MASK', target: { x: 40, egoLane: true }, stopLine: null };
let before = c.ops.length;
sc.carpet.update(carpetIn, 0);
let sent = c.ops.slice(before).filter((e) => e.o).map((e) => e.o);
const dist = sent.find((o) => o.name === 'u_Distance');
assert.ok(/^0:0 .* 560:40$/.test(dist.keys) && / 264:18\.15/.test(dist.keys), '14 ms a metre, eased: ' + dist.keys);
assert.ok(sent.find((o) => o.name === 'u_GlobalOpacity' && /500:0\.5$/.test(o.keys)));
now = 200;
before = c.ops.length;
sc.carpet.update(Object.assign({}, carpetIn, { target: { x: 42, egoLane: true } }), now);
assert.deepStrictEqual(c.ops.slice(before).map((e) => e.o.name), ['u_FadeIn', 'u_FadeOut'], 'within 3 m of a running growth: only the fades');
sc.carpet.update(Object.assign({}, carpetIn, { target: { x: 50, egoLane: true } }), now);
assert.ok(c.ops.slice(before).some((e) => e.o && e.o.name === 'u_Distance'));
sc.carpet.update(Object.assign({}, carpetIn, { keepDistance: 'STANDBY' }), 1000);
before = c.ops.length;
sc.carpet.tick(1400);
assert.strictEqual(c.ops.length, before);
sc.carpet.tick(1500);
assert.ok(c.ops.slice(before).some((e) => e.o && e.o.op === 'stop' && e.o.ref === sc.carpet.layer.ref), 'back to its own length, 0');
before = c.ops.length;
const iconIn = { keepDistance: 'ACTIVE', lateral: lsaOn, accActive: true, yawRate: 0, steering: 0, warningLevel: 0 };
sc.icon.update(iconIn, 2000);
const tint = c.ops.slice(before).find((e) => e.o && e.o.name === 'u_colorize');
assert.ok(tint && /^0:0,0,0 .* 500:1,0,0$/.test(tint.o.keys), 'tint eased over 500 ms');
before = c.ops.length;
sc.icon.update(iconIn, 2100);
assert.strictEqual(c.ops.length, before, 'same icon input: nothing sent');
sc.icon.camera({ state: 'MANEUVER', ms: 3000, xs: [[0, 0], [1500, 0.5], [3000, 1]], fresh: true }, 2200);
const grow = c.ops.slice(before).filter((e) => e.o && e.o.name === 'u_icon1');
assert.strictEqual(grow.length, 2);   // icon and shadow
const keys = grow[0].o.keys.split(' ').map((k) => k.split(/[:,]/).map(Number));
[[0, 0.55, 0.7, -1, 0], [1500, 0.7, 0.685, -0.25, 0], [3000, 0.85, 0.67, 0.5, 0]].forEach((k, i) => k.forEach((v, j) => near(keys[i][j], v, 1e-6)));
assert.ok(ops().length > 0);

if (preview.chrome()) {
    const r = scenes.run(scenes.SCENES.find((s) => s.name === 'acc'));
    assert.deepStrictEqual(r.errors, []);
    const px = (x, y) => Array.from(r.rgba.slice((y * 800 + x) * 4, (y * 800 + x) * 4 + 3));
    const g = px(390, 170);
    assert.ok(g[1] > g[0] + 30 && g[1] > g[2] + 30, 'green carpet ahead of the icon: ' + g);
} else console.log('scene3d_icon_acc: no headless Chromium, render check skipped');
console.log('scene3d_icon_acc ok');
