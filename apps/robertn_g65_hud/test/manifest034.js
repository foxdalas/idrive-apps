// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The app manager generates SOME/IP bindings for every proxy attribute in
// the manifest and refuses the whole install (UPDATE_FAILED:
// generateSomeipInterfaces) when one cannot be generated. 0.2.8 asked to
// read navigation.ADAS profiles that are setter-only on 030 (getter id 0).
// fields030.json is extracted from the 030 interface catalogue
// (tools/fields030.py): what each member of the interfaces we use offers.
// 'r' needs a getter, 's' a notifier, a broadcast an event, a method a
// method. An interface missing from the extract fails: nothing is taken
// on trust.
const assert = require('assert');
const manifest = require('../package/manifest.json');
const fields = require('./fields030.json');

function check(m) {
    let n = 0;
    Object.keys(m.proxies || {}).forEach((iface) => {
        const grant = m.proxies[iface];
        assert.ok(fields[iface], iface + ' is in fields030.json (extend it with tools/fields030.py)');
        if (grant === '*') return;
        const attrs = grant.attributes || {};
        Object.keys(attrs).forEach((name) => {
            const f = fields[iface][name];
            assert.ok(f && f.event === undefined && f.method === undefined, iface + '.' + name + ' is a field on 030');
            assert.ok(/^r?s?$/.test(attrs[name]) && attrs[name], iface + '.' + name + ' asks r and/or s: ' + attrs[name]);
            if (attrs[name].indexOf('r') >= 0) assert.ok(f.get, iface + '.' + name + ' has a getter (manifest asks r)');
            if (attrs[name].indexOf('s') >= 0) assert.ok(f.notify, iface + '.' + name + ' has a notifier (manifest asks s)');
            n++;
        });
        for (const name of grant.broadcasts || []) {
            const f = fields[iface][name];
            assert.ok(f && f.event === true, iface + '.' + name + ' is an event on 030');
            n++;
        }
        for (const name of grant.methods || []) {
            const f = fields[iface][name];
            assert.ok(f && f.method === true, iface + '.' + name + ' is a method on 030');
            n++;
        }
    });
    return n;
}
const n = check(manifest);
assert.ok(n > 10, 'members checked: ' + n);
// The regression itself: the setter-only ADAS profile fails this check.
assert.strictEqual(fields['de.bmw.infotainment.navigation.ADAS'].curveProfileNavGraph2.get, false);
const broken = (proxies) => assert.throws(() => check({ proxies }));
broken({ 'de.bmw.infotainment.navigation.ADAS': { instances: '1', attributes: { curveProfileNavGraph2: 'r' } } });
// Fail closed: an interface the extract does not know, even as '*'.
broken({ 'de.bmw.example.NotExtracted': { instances: '1', attributes: { anything: 's' } } });
broken({ 'de.bmw.example.NotExtracted': '*' });
// A notifier-only field cannot be read; an event is no attribute; a
// broadcast or method must exist as one.
const COORD = 'de.bmw.dass.driverassistanceapplications.DisplayDriverAssistanceLateralCoordinated';
broken({ [COORD]: { instances: '1', attributes: { displayArrows: 'rs' } } });
broken({ [COORD]: { instances: '1', broadcasts: ['displayArrows'] } });
const LAT = 'de.bmw.dass.pad.communication.AssistedDrivingViewLateralFunctionInput';
broken({ [LAT]: { instances: '1', attributes: { lateralFunctionInputAssistedDrivingView: 's' } } });
broken({ [LAT]: { instances: '1', broadcasts: ['noSuchEvent'] } });
broken({ [LAT]: { instances: '1', methods: ['noSuchMethod'] } });
// The assistance state of the 3D scene: events and notifiers only, never
// a getter it does not have, a setter or a method.
for (const iface of [LAT, COORD, 'de.bmw.dass.driverassistanceapplications.AssistedDrivingViewLateralCollisionAvoidance']) {
    const g = manifest.proxies[iface];
    assert.ok(g && !g.methods, iface + ': no methods');
    for (const k of Object.keys(g.attributes || {})) assert.strictEqual(g.attributes[k], 's', iface + '.' + k);
}
console.log('PASS manifest: every interface is in the 030 extract, every read has a getter, every subscription a notifier, ' +
    'every broadcast an event and every method a method (' + n + ' checked)');
