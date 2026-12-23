// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The ego speed for the bend profile comes only from accepted, fresh,
// new Road view samples, and every withdrawal, outage or invalid frame
// drops it.
const assert = require('assert');
const { Traffic030 } = require('../package/javascript/traffic030');
const { scene } = require('./events030');

let now = 0;
const t = new Traffic030(() => now);
t.enable(true);
const frame = scene(100);
frame.egoVehicle.absoluteVelocityX = 20;
t.push(frame);
assert.strictEqual(t.speed(), 20, 'an accepted sample');
now = 5000;
assert.strictEqual(t.speed(), null, 'older than a second');
t.push(frame);
assert.strictEqual(t.speed(), null, 'the same source timestamp replayed renews nothing');
const fresh = scene(5100);
fresh.egoVehicle.absoluteVelocityX = 21;
t.push(fresh);
assert.strictEqual(t.speed(), 21);
t.clear('down');
assert.strictEqual(t.speed(), null, 'down drops it');
now += 5000;
t.push({ egoVehicle: { absoluteVelocityX: 25 } });
assert.strictEqual(t.status, 'invalid');
assert.strictEqual(t.speed(), null, 'a malformed ego-only frame gives nothing');
const next = scene(10200);
next.egoVehicle.absoluteVelocityX = 22;
t.push(next);
assert.strictEqual(t.speed(), 22);
t.enable(false);
assert.strictEqual(t.speed(), null, 'disabled drops it');
console.log('PASS ego speed only from accepted fresh samples, dropped on every clear');
