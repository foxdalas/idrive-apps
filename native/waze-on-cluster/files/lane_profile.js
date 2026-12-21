// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

// Read the installed interface catalogue. The firmware version alone is
// insufficient: Guidance 7 has shipped with different notifier numbers.
function profile(catalogue, order) {
    const key = 'de.bmw.infotainment.navigation.guiding.Guidance';
    const g = catalogue.interfaces[key];
    const types = 'de.bmw.infotainment.navigation.GuidingTypes.';
    if (!g || g.serviceId !== 0xFB1A || g.version.major !== 7 ||
        catalogue.instanceIDs[key].Main_Instance !== 128 ||
        ['observe', 'ltr', 'rtl'].indexOf(order) < 0)
        throw new Error('unsupported Guidance service or order');
    function group(name, type) {
        const f = g.fields[name];
        const n = f && f.notifier;
        if (!n || f.dataRef !== types + type || n.eventgroups.length !== 1 ||
            !Number.isInteger(n.eventgroups[0]) || n.eventgroups[0] < 1 || n.eventgroups[0] > 255 ||
            n.id !== 0x8000 + n.eventgroups[0])
            throw new Error('unsupported ' + name);
        return n.eventgroups[0];
    }
    const ids = [group('guidanceState', 'GuidanceState'), group('guidingProvider', 'ProjectedModeGuidingProvider'),
        group('finalDestinationInfo', 'DestinationInfo'), group('currentLaneGuiding', 'CurrentLaneGuiding')];
    if (new Set(ids).size !== 4 || ids[0] !== 2 ||
        !((ids[1] === 21 && ids[2] === 5) || (ids[1] === 23 && ids[2] === 7 && ids[3] === 21)))
        throw new Error('unsupported field combination');
    return order + ':' + ids.slice(1).join(',');
}

// Only choose a decoder for a known lane layout on this particular unit.
function detect(catalogue) {
    const prefix = 'de.bmw.infotainment.navigation.GuidingTypes.';
    const types = catalogue.datatypes;
    const type = name => types[prefix + name];
    function layout(name) {
        return type(name).members.map(m => m.name + (m.dimension === 1 ? '[]' : '')).join(',');
    }
    const lane = layout('Lane');
    const base = 'directionToFollow,otherDirections[],isHighlighted,additionalLaneInfo';
    const direction = type('TurnDirection').items;
    if ((lane !== base && lane !== base + ',directionsToFollow[]') ||
        layout('CurrentLaneGuiding') !== 'rows[],carPositionLaneIndex' ||
        layout('LaneGuiding') !== 'lanes[],laneMarkers[],recommendedCarPositionLaneIndex,bargraphProgress' ||
        layout('GuidanceEvent') !== 'uid,distanceToDestination,unreliable,sourceId' ||
        layout('GuidanceRangedEvent') !== 'length' || type('GuidanceEventID').dataRef !== 'UInt64' ||
        type('BargraphProgress').dataRef !== 'UInt8' || type('AdditionalLaneInfo').items.NONE !== 0 ||
        direction.NONE !== 0 || direction.STRAIGHT_ON !== 1 || direction.LEFT !== 2 ||
        direction.SLIGHT_LEFT !== 3 || direction.HARD_LEFT !== 4 || direction.RIGHT !== 5 ||
        direction.SLIGHT_RIGHT !== 6 || direction.HARD_RIGHT !== 7 ||
        direction.UTURN_RIGHT !== 8 || direction.UTURN_LEFT !== 9)
        throw new Error('unsupported lane layout');
    return (lane === base ? 'single' : 'checked') + profile(catalogue, 'observe').slice('observe'.length);
}

module.exports = profile;
module.exports.detect = detect;
if (require.main === module) {
    try {
        const auto = process.argv[2] === '--detect';
        const file = auto || !process.argv[2] ? '/etc/oap/someip/someip-interfaces.json' : process.argv[2];
        const fs = require('fs');
        if (auto && fs.statSync(file).size > 12 * 1024 * 1024) throw new Error('catalogue too large');
        const catalogue = JSON.parse(fs.readFileSync(file, 'utf8'));
        console.log(auto ? detect(catalogue) : 'lane_profile=' + profile(catalogue, process.argv[3] || 'observe'));
    } catch (e) {
        console.error('Lane guidance disabled: ' + e.message);
        process.exitCode = 1;
    }
}
