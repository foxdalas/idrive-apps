// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The app manager generates SOME/IP bindings for every proxy attribute in
// the manifest and refuses the whole install (UPDATE_FAILED:
// generateSomeipInterfaces) when one cannot be generated. 0.2.8 asked to
// read navigation.ADAS profiles that are setter-only on 030 (getter id 0).
// fields030.json is extracted from the 030 interface catalogue
// (tools/fields030.py): what each member of the interfaces we use offers.
// 'r' needs a getter, 's' a notifier, a broadcast an event, a method a
// method; a notifier or event needs a SOME/IP event ID (0x8000-0xFFFE)
// and an eventgroup to subscribe to; each instance the manifest names
// must exist for its interface ('*' and a ${placeholder} need one). An
// interface missing from the extract fails: nothing is taken on trust.
const assert = require('assert');
const manifest = require('../package/manifest.json');
const fields = require('./fields030.json');

const eventOk = (f) => Number.isInteger(f.id) && f.id >= 0x8000 && f.id <= 0xfffe && Array.isArray(f.groups) &&
    f.groups.length > 0 && f.groups.every((g) => Number.isInteger(g) && g > 0 && g <= 0xffff);
function instancesOk(iface, grant, known) {
    const asked = typeof grant === 'string' ? grant : grant.instances;
    assert.ok(asked !== undefined, iface + ' names its instances');
    for (const key of [].concat(asked)) {
        assert.ok(typeof key === 'string' && key, iface + ': instance ' + JSON.stringify(key));
        if (key === '*' || /^\$\{\w+\}$/.test(key)) assert.ok(known.length > 0, iface + ' has instances on 030 (' + key + ')');
        else assert.ok(known.includes(key), iface + ' instance ' + key + ' exists on 030');
    }
}
function check(m) {
    let n = 0;
    Object.keys(m.proxies || {}).forEach((iface) => {
        const grant = m.proxies[iface];
        const entry = fields[iface];
        assert.ok(entry && entry.members && Array.isArray(entry.instances),
            iface + ' is in fields030.json (extend it with tools/fields030.py)');
        instancesOk(iface, grant, entry.instances);
        if (grant === '*') return;
        const members = entry.members;
        const attrs = grant.attributes || {};
        Object.keys(attrs).forEach((name) => {
            const f = members[name];
            assert.ok(f && f.event === undefined && f.method === undefined, iface + '.' + name + ' is a field on 030');
            assert.ok(/^r?s?$/.test(attrs[name]) && attrs[name], iface + '.' + name + ' asks r and/or s: ' + attrs[name]);
            if (attrs[name].indexOf('r') >= 0) assert.ok(f.get, iface + '.' + name + ' has a getter (manifest asks r)');
            if (attrs[name].indexOf('s') >= 0) assert.ok(f.notify && eventOk(f),
                iface + '.' + name + ' has a notifier with an event ID and eventgroup (manifest asks s)');
            n++;
        });
        for (const name of grant.broadcasts || []) {
            const f = members[name];
            assert.ok(f && f.event === true && eventOk(f), iface + '.' + name + ' is an event on 030 with an ID and eventgroup');
            n++;
        }
        for (const name of grant.methods || []) {
            const f = members[name];
            assert.ok(f && f.method === true, iface + '.' + name + ' is a method on 030');
            n++;
        }
    });
    return n;
}
const n = check(manifest);
assert.ok(n > 10, 'members checked: ' + n);
// The regression itself: the setter-only ADAS profile fails this check.
assert.strictEqual(fields['de.bmw.infotainment.navigation.ADAS'].members.curveProfileNavGraph2.get, false);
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
// Instances (review 1abdcaa): one the interface does not have fails.
broken({ [LAT]: { instances: '2', broadcasts: ['lateralFunctionInputAssistedDrivingView'] } });
broken({ [LAT]: { instances: ['1', 'Main_Instance'], broadcasts: ['lateralFunctionInputAssistedDrivingView'] } });
broken({ [LAT]: { broadcasts: ['lateralFunctionInputAssistedDrivingView'] } });
broken({ 'de.bmw.infotainment.navigation.sichtabsicht.SichtAbsicht': { instances: '1', attributes: { cyclicSceneUpdate: 's' } } });
assert.strictEqual(check({ proxies: { [LAT]: { instances: '1', broadcasts: ['lateralFunctionInputAssistedDrivingView'] } } }), 1);
// A notifier or event without an ID or eventgroup cannot be subscribed.
{
    const saved = JSON.stringify(fields[LAT]);
    const ev = fields[LAT].members.lateralFunctionInputAssistedDrivingView;
    for (const bad of [{ id: 0 }, { id: null }, { id: 0x7fff }, { groups: [] }, { groups: null }, { groups: [0] }]) {
        Object.assign(ev, { id: 32769, groups: [1] }, bad);
        broken({ [LAT]: { instances: '1', broadcasts: ['lateralFunctionInputAssistedDrivingView'] } });
    }
    const wheel = fields[COORD].members.displaySteeringWheel;
    wheel.id = 0;
    broken({ [COORD]: { instances: '1', attributes: { displaySteeringWheel: 's' } } });
    fields[LAT] = JSON.parse(saved);
    wheel.id = 32773;
}
// The assistance state of the 3D scene: events and notifiers only, never
// a getter it does not have, a setter or a method.
for (const iface of [LAT, COORD, 'de.bmw.dass.driverassistanceapplications.AssistedDrivingViewLateralCollisionAvoidance']) {
    const g = manifest.proxies[iface];
    assert.ok(g && !g.methods, iface + ': no methods');
    for (const k of Object.keys(g.attributes || {})) assert.strictEqual(g.attributes[k], 's', iface + '.' + k);
}
console.log('PASS manifest: every interface is in the 030 extract, every read has a getter, every subscription a notifier, ' +
    'every broadcast and notifier an event ID and eventgroup, every method a method and every instance exists (' + n + ' checked)');
