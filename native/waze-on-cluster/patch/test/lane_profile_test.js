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
