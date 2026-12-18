'use strict';

const assert = require('assert');
const {Dashboard} = require('../apps/foxdalas_dashboard/src/controller');
const {DisplaySession} = require('../apps/foxdalas_dashboard/src/session');
const state = Object.assign({png:require('fs').readFileSync('build/map.png')}, require('./fixtures/exit.json'));
let now = 100, current, timer;
const clock = {
  now: () => now,
  schedule: (fire, delay) => (timer = {fire, delay}),
  cancel: handle => { assert.strictEqual(timer, handle); timer = null; }
};
const session = new DisplaySession(new Dashboard(), frame => { current = frame; }, clock, 200);
const first = session.connect();
session.update(first, 50, state);
assert(current.guidance && timer.delay === 150);
const old = timer;
session.update(first, 90, Object.assign({}, state, {sourceCue:true}));
old.fire();
assert(current && !current.guidance && timer.delay === 190);
timer.fire();
assert.strictEqual(current, null);
now = 300;
session.update(first, 100, state);
assert.strictEqual(current, null);
session.update(first, 299, state);
assert(current.guidance);
session.update(first, 300, Object.assign({}, state, {assistView:true}));
session.update(first, 299, state);
session.update(first, 300, state);
assert(current === null && timer === null);
const second = session.connect();
session.update(first, 300, state);
assert.strictEqual(current, null);
session.update(second, 300, state);
session.disconnect(first);
assert(current.guidance);
session.disconnect(second);
assert(current === null && timer === null);
const third = session.connect();
session.update(third, 301, state);
session.update(third, 300, state);
assert.strictEqual(current, null);
console.log('Frame expiry, assistance takeover and connection isolation passed');

const initial = session.connect();
session.update(initial, now, state);
const previousTimer = timer;
const narrow = session.changeView(initial);
assert(current === null && timer === null);
const wide = session.changeView(narrow);
session.confirmView(narrow);
session.update(wide, now, state);
assert.strictEqual(current, null);
now += 10;
session.confirmView(wide);
session.update(wide, now - 1, state);
assert.strictEqual(current, null);
session.update(wide, now, state);
previousTimer.fire();
session.update(initial, now, Object.assign({}, state, {assistView:true}));
assert(current.guidance);
assert.strictEqual(session.changeView(initial), null);
const cropped = session.changeView(wide);
session.confirmView(cropped);
session.update(cropped, now, Object.assign({}, state, {
  safeArea:{x:330, y:40, width:428, height:440}
}));
assert(current && !current.guidance);
session.disconnect(cropped);
assert.strictEqual(current, null);
console.log('Rapid layout changes, delayed confirmation, old frames and clipped cues passed');
