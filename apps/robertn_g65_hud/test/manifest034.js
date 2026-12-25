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
// The road recording's sources: subscriptions only. No method, no getter
// the catalogue does not have (the sign display's fields are
// notifier-only), and only the events the recorder reads.
{
    const SIGN = 'de.bmw.dass.driverassistanceapplications.TrafficSignDisplayControl';
    const MAPS = ['de.bmw.infotainment.navigation.foresight.MapApiLinksSD', 'de.bmw.infotainment.navigation.foresight.MapApiLinksSDLow'];
    const RECORDED = MAPS.concat(SIGN, 'de.bmw.dass.pad.communication.RoadOutputAssistedDrivingView', 'de.bmw.environmentalmodel.DAADataServer',
        'de.bmw.environmentalmodel.LaneBoundaries', 'de.bmw.environmentalmodel.LaneBoundariesLegacy',
        'de.bmw.environmentalmodel.LaneBoundariesLegacy2');
    for (const iface of RECORDED) {
        const g = manifest.proxies[iface];
        assert.ok(g && typeof g === 'object' && g.instances === '1' && !g.methods, iface + ': instance 1, no methods');
        for (const k of Object.keys(g.attributes || {})) assert.strictEqual(g.attributes[k], 's', iface + '.' + k);
    }
    // The dock row reads two notifiers more (dockdata030.js).
    const DOCK = require('../package/javascript/dockdata030');
    assert.deepStrictEqual(manifest.proxies[SIGN], { instances: '1', attributes: { [DOCK.FIELD.cruise]: 's', [DOCK.FIELD.limit]: 's' } });
    assert.deepStrictEqual(manifest.proxies[DOCK.IFACE.speed], { instances: '1', attributes: { [DOCK.FIELD.speed]: 's' } });
    assert.strictEqual(DOCK.IFACE.signs, SIGN);
    for (const iface of MAPS) assert.deepStrictEqual(manifest.proxies[iface], { instances: '1', broadcasts: ['linksFrame'] });
    assert.deepStrictEqual(manifest.proxies['de.bmw.environmentalmodel.LaneBoundariesLegacy'].broadcasts,
        ['LaneMarkingEGOLeftHandGeometry', 'LaneMarkingEGORightHandGeometry', 'LaneMarkingEGOLeftHandProperty', 'LaneMarkingEGORightHandProperty']);
    // What the recorder subscribes is what the manifest grants.
    const R = require('../package/javascript/roadrecord030');
    assert.deepStrictEqual([R.IFACE.sign, R.IFACE.maps, R.IFACE.legacy], [SIGN, MAPS, 'de.bmw.environmentalmodel.LaneBoundariesLegacy']);
    assert.ok(manifest.proxies[SIGN].attributes[R.EVENT.sign] && manifest.proxies[MAPS[0]].broadcasts.includes(R.EVENT.map));
    for (const e of R.EVENT.legacy) assert.ok(manifest.proxies[R.IFACE.legacy].broadcasts.includes(e), e);
    for (const e of R.EVENT.road) assert.ok(manifest.proxies[R.IFACE.road].broadcasts.includes(e), e);
    // Reading the sign display would fail the install: it has no getter.
    assert.strictEqual(fields[SIGN].members.displaySpeedLimitAndNoPassingRestriction.get, false);
    broken({ [SIGN]: { instances: '1', attributes: { displaySpeedLimitAndNoPassingRestriction: 'rs' } } });
    broken({ [SIGN]: { instances: '1', broadcasts: ['displaySpeedLimitAndNoPassingRestriction'] } });
    broken({ [MAPS[0]]: { instances: '1', attributes: { linksFrame: 's' } } });
    broken({ [MAPS[1]]: { instances: 'Main_Instance', broadcasts: ['linksFrame'] } });
    // The map's and the camera's other sources (maproad030.js): what it
    // watches is granted, and of MapData the one query, never configureMpp.
    const M = require('../package/javascript/maproad030');
    for (const what of Object.keys(M.IFACE)) for (const e of [].concat(M.EVENT[what])) {
        const g = manifest.proxies[M.IFACE[what]];
        assert.ok((g.broadcasts || []).includes(e) || (g.attributes || {})[e] === 'rs', what + '.' + e);
    }
    assert.deepStrictEqual(manifest.proxies[M.IFACE.path], { instances: 'Main_Instance', attributes: { mpp: 'rs' }, methods: [M.METHOD] });
    // Nowhere in the manifest a setter: the grammar has none.
    const methods = Object.keys(manifest.proxies).filter((k) => manifest.proxies[k].methods).sort();
    assert.deepStrictEqual(methods, ['de.bmw.infotainment.dataprivacy.privacysettings.PrivacySettings',
        'de.bmw.infotainment.hmi.usecasemanagement.UseCaseRegistry', 'de.bmw.infotainment.navigation.guiding.GuidanceEventList', 'de.bmw.infotainment.navigation.mapdata.MapData',
        'de.bmw.infotainment.navigation.navigationutils.NavigationUtils',
        'de.bmw.infotainment.telematic.oap.AppBookmarks', 'de.bmw.infotainment.telematic.oap.PrivateEntryPoint',
        'de.bmw.infotainment.telematic.oap.WakeUpOnDemand', 'de.bmw.infotainment.telematic.oap.WodControl',
        'de.bmw.infotainment.telematic.provisioning.Provisioning', 'org.genivi.nodestatemanager.Consumer']);
}
console.log('PASS manifest: every interface is in the 030 extract, every read has a getter, every subscription a notifier, ' +
    'every broadcast and notifier an event ID and eventgroup, every method a method and every instance exists (' + n + ' checked)');
