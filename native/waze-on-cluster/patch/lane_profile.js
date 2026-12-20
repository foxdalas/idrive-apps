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

module.exports = profile;
if (require.main === module) {
    try {
        const file = process.argv[2] || '/etc/oap/someip/someip-interfaces.json';
        console.log('lane_profile=' + profile(JSON.parse(require('fs').readFileSync(file, 'utf8')), process.argv[3] || 'observe'));
    } catch (e) {
        console.error('Lane guidance disabled: ' + e.message);
        process.exitCode = 1;
    }
}
