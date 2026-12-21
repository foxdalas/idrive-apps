// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const assert = require('assert');
const profile = require('../lane_profile.js');
const key = 'de.bmw.infotainment.navigation.guiding.Guidance';

function field(type, id) {
    return {dataRef: 'de.bmw.infotainment.navigation.GuidingTypes.' + type,
        notifier: {id: 0x8000 + id, eventgroups: [id]}};
}

const fields = {
    guidanceState: field('GuidanceState', 2),
    guidingProvider: field('ProjectedModeGuidingProvider', 23),
    finalDestinationInfo: field('DestinationInfo', 7),
    currentLaneGuiding: field('CurrentLaneGuiding', 21)
};
const service = {serviceId: 0xFB1A, version: {major: 7}, fields};
const catalogue = {interfaces: {[key]: service}, instanceIDs: {[key]: {Main_Instance: 128}}};
const rejected = () => assert.throws(() => profile(catalogue, 'observe'));

assert.strictEqual(profile(catalogue, 'observe'), 'observe:23,7,21');
assert.throws(() => profile(catalogue, 'auto'));
service.version.major = 8;
rejected();
service.version.major = 7;
fields.guidingProvider = field('ProjectedModeGuidingProvider', 21);
fields.finalDestinationInfo = field('DestinationInfo', 5);
rejected(); // Same notifier for lanes and provider.
// Synthetic older layout. Never assume a lane number from the version.
fields.currentLaneGuiding = field('CurrentLaneGuiding', 19);
assert.strictEqual(profile(catalogue, 'ltr'), 'ltr:21,5,19');
assert.strictEqual(profile(catalogue, 'rtl'), 'rtl:21,5,19');
fields.currentLaneGuiding.notifier.id++;
rejected();
fields.currentLaneGuiding = field('GuidanceState', 19);
rejected();
delete fields.currentLaneGuiding;
rejected();

// Exercise both lane layouts with synthetic metadata only.
const prefix = 'de.bmw.infotainment.navigation.GuidingTypes.';
const types = catalogue.datatypes = {};
function layout(name, members) {
    types[prefix + name] = {members: members.split(',').map(s =>
        ({name: s.replace('[]', ''), dimension: s.endsWith('[]') ? 1 : 0}))};
}
layout('Lane', 'directionToFollow,otherDirections[],isHighlighted,additionalLaneInfo,directionsToFollow[]');
layout('CurrentLaneGuiding', 'rows[],carPositionLaneIndex');
layout('LaneGuiding', 'lanes[],laneMarkers[],recommendedCarPositionLaneIndex,bargraphProgress');
layout('GuidanceEvent', 'uid,distanceToDestination,unreliable,sourceId');
layout('GuidanceRangedEvent', 'length');
types[prefix + 'GuidanceEventID'] = {dataRef: 'UInt64'};
types[prefix + 'BargraphProgress'] = {dataRef: 'UInt8'};
types[prefix + 'TurnDirection'] = {items: {NONE: 0, STRAIGHT_ON: 1, LEFT: 2, SLIGHT_LEFT: 3, HARD_LEFT: 4,
    RIGHT: 5, SLIGHT_RIGHT: 6, HARD_RIGHT: 7, UTURN_RIGHT: 8, UTURN_LEFT: 9}};
types[prefix + 'AdditionalLaneInfo'] = {items: {NONE: 0}};
fields.currentLaneGuiding = field('CurrentLaneGuiding', 19);
assert.strictEqual(profile.detect(catalogue), 'checked:21,5,19');
for (const name of ['NONE', 'HARD_LEFT', 'HARD_RIGHT', 'UTURN_RIGHT', 'UTURN_LEFT']) {
    const items = types[prefix + 'TurnDirection'].items;
    const old = items[name];
    items[name] = 15;
    assert.throws(() => profile.detect(catalogue));
    items[name] = old;
}
types[prefix + 'Lane'].members.pop();
assert.strictEqual(profile.detect(catalogue), 'single:21,5,19');
types[prefix + 'Lane'].members.pop();
assert.throws(() => profile.detect(catalogue));
