// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// SlopeHud's JoyRoadbook gates: bends within 200 m only, the chevrons
// held 3 s after the last one, nothing while ACC regulates.
const assert = require('assert');
const Nav = require('../package/javascript/nav');
const Projection = require('../package/javascript/projection');

const bend = (dist, extra) => ({ GuidanceEventListError: 'NO_ERROR', viewContent: [{ eventsInView: [{ dangerousCurve: Object.assign({
    dangerousCurveDirection: 'LEFT', unreliable: false, isInsideEvent: false,
    formattedDistance: { distance: dist, unit: 'METER' } }, extra) }] }] });
assert.strictEqual(Nav.curvePanel(bend('200')).status, 'curve');
assert.strictEqual(Nav.curvePanel(bend('210')).status, 'empty', 'beyond 200 m there is no bend');
assert.strictEqual(Nav.curvePanel(bend('450')).status, 'empty');
assert.strictEqual(Nav.BEND_M, 200);

// The hold: the last bend stays, without its distance, for 3 s.
{
    const hold = new Nav.BendHold();
    const panel = Nav.curvePanel(bend('120')).panel;
    assert.strictEqual(hold.see(panel, '1/true', true, 1000), panel);
    const held = hold.see(null, '1/true', true, 2000);
    assert(held && held.held && held.inside && held.dist === null && held.range === 0 && held.side === 'left',
        'held, without a distance');
    assert(hold.see(null, '1/true', true, 3999));
    assert.strictEqual(hold.see(null, '1/true', true, 4000), null, 'gone 3 s after the last bend');
    assert.strictEqual(hold.see(null, '1/true', true, 4100), null);
    hold.see(panel, '1/true', true, 5000);
    assert.strictEqual(hold.see(null, '2/true', true, 5100), null, 'a new route drops it');
    hold.see(panel, '2/true', true, 6000);
    assert.strictEqual(hold.see(null, '2/true', false, 6100), null, 'so does a disabled bend query');
}

// ACC: no chevrons while it regulates, also with the ACC cues switched off.
{
    const curve = { kind: 'curve', side: 'left', range: 90, dist: '90', unit: 'm' };
    const turn = { kind: 'turn', dir: 'RIGHT', dist: '400', unit: 'm', road: 'A', routeEpoch: 1, src: 'events', uid: 3 };
    let road = null;
    const settings = { roadView: true, accStatus: true, navDirections: 'route', projection: true, motion: true };
    const hud = { setting: (k) => settings[k], client: { ready: true, g65: true },
        sources: { block: () => null, traffic: { view: () => road } },
        directions: { routing: () => true, camera: () => null, curve: () => curve, passive: () => null,
            view: () => ({ show: turn }), recalculating: () => null } };
    const base = { width: 3.6, cars: [], sides: [], left: 1, right: 1, acc: false, gap: 0, assist: null, assistGap: 0 };
    assert.strictEqual(Projection.decision(hud).panel, curve);
    for (const assist of ['active', 'override']) {
        road = Object.assign({}, base, { assist });
        assert.strictEqual(Projection.decision(hud).panel, null, assist + ' hides the chevrons');
    }
    road = Object.assign({}, base, { acc: true, gap: 2 });
    assert.strictEqual(Projection.decision(hud).panel, null, 'following hides them');
    settings.accStatus = false;
    assert.strictEqual(Projection.decision(hud).panel, null, 'also without the ACC cues');
    road = Object.assign({}, base, { assist: 'standby' });
    assert.strictEqual(Projection.decision(hud).panel, curve, 'standby keeps them');
}
console.log('PASS bends within 200 m, held 3 s without a distance, hidden while ACC regulates');
