// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// GuidancePanel.guidingStep drives the manoeuvre phase, as SlopeHud's
// navigation-supplied ManeuverPhase does. The step can move the phase at
// most one rank away from the displayed distance. HIGH_GUIDING_DETAIL and
// PASSED hide the chevrons.
const assert = require('assert');
const { phase, hidesBends, PASSED_MS } = require('../package/javascript/motion030');
const { harness } = require('./harness');

const cue = { kind: 'turn', dir: 'RIGHT', road: 'A-2', uid: 7, routeEpoch: 0, src: 'events', projected: false, dist: '500', unit: 'm' };
const at = (gs, d) => phase(null, Object.assign({}, cue, { guidingStep: gs }), d);
// The step decides when it agrees with the distance within one rank.
assert.strictEqual(at('GS31', 500).name, 'HIGH_GUIDING', 'GS31 is high guiding before 300 m');
assert.strictEqual(at('GS32', 200).name, 'HIGH_GUIDING_DETAIL', 'GS32 is the detail phase');
assert.strictEqual(at('GS2', 3500).name, 'ANNOUNCEMENT');
assert.strictEqual(at('GS0', 2000).name, 'PREANNOUNCEMENT');
assert.strictEqual(at('GS1', 2000).name, 'PREANNOUNCEMENT');
// A wrong mapping cannot make a close turn far, or a far turn close.
assert.strictEqual(at('GS0', 50).name, 'HIGH_GUIDING');
assert.strictEqual(at('GS32', 5000).name, 'ANNOUNCEMENT');
// Without a distance the step alone decides.
assert.strictEqual(at('GS32', null).name, 'HIGH_GUIDING_DETAIL');
// The raw step and the agreement are reported for the log.
assert.deepStrictEqual(at('GS31', 250), { name: 'HIGH_GUIDING', passed: false, raw: 'GS31', agree: true });
assert.strictEqual(at('GS2', 250).agree, false);
// Unreliable steps, "follow" and unknown values keep the distance phase.
assert.strictEqual(phase(null, Object.assign({}, cue, { guidingStep: 'GS32', unreliable: true }), 500).name, 'NONE');
assert.strictEqual(at('GS9', 500).name, 'ANNOUNCEMENT');
assert.deepStrictEqual(phase(null, cue, 500), { name: 'ANNOUNCEMENT', passed: false });

assert(hidesBends(cue, 'HIGH_GUIDING_DETAIL', false));
assert(hidesBends(cue, 'HIGH_GUIDING', true));
assert(!hidesBends(cue, 'HIGH_GUIDING', false));
assert(!hidesBends({ kind: 'recalc' }, 'HIGH_GUIDING_DETAIL', true));

// On the HUD: the chevrons of a bend before the turn go in the detail
// phase, the raw step is logged once per change.
{
    const h = harness({ roadView: false });
    const bend = { kind: 'curve', side: 'left', range: 40, dist: '40', unit: 'm' };
    h.nav.curve = bend;
    h.nav.show = Object.assign({}, cue, { dist: '150', guidingStep: 'GS31' });
    h.tick();
    assert.strictEqual(h.hud.programme.panel, bend, 'high guiding keeps the chevrons');
    h.nav.show = Object.assign({}, cue, { dist: '150', guidingStep: 'GS32' });
    h.tick();
    assert.strictEqual(h.hud.programme.turn.phase, 'HIGH_GUIDING_DETAIL', 'GS32 at 150 m is the detail phase');
    assert.strictEqual(h.hud.programme.panel, null, 'no chevrons in the detail phase');
    h.tick();
    const lines = h.ctx.notes.filter((l) => l.indexOf('phase: GS') === 0);
    assert.deepStrictEqual(lines, ['phase: GS31 at 150 m -> HIGH_GUIDING', 'phase: GS32 at 150 m -> HIGH_GUIDING_DETAIL (distance disagrees)']);
    h.ctx.cleanup();
}
// PASSED: the promoted successor's bend waits PASSED_MS.
{
    const h = harness({ roadView: false });
    const first = Object.assign({}, cue, { dist: '120', successor: { uid: 8, kind: 'turn', dir: 'LEFT' } });
    const second = Object.assign({}, cue, { uid: 8, dir: 'LEFT', dist: '900' });
    h.nav.show = first;
    h.tick();
    h.nav.curve = { kind: 'curve', side: 'right', range: 150, dist: '150', unit: 'm' };
    h.nav.show = second;
    h.tick();
    assert.strictEqual(h.hud.programme.panel, null, 'PASSED hides the chevrons');
    h.tick(PASSED_MS - 100);
    assert.strictEqual(h.hud.programme.panel, null);
    h.tick(200);
    assert.strictEqual(h.hud.programme.panel, h.nav.curve, 'after PASSED they return');
    h.ctx.cleanup();
}
console.log('PASS guiding steps drive the phase within one rank of the distance, detail and passed hide the chevrons');
