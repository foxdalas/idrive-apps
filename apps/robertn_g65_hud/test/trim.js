// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// What the binding is not asked to read (kit/signals.js trim): members at
// the end only, never one with something after it, and nothing at all of a
// description that looks otherwise.
const assert = require('assert');
const { trim } = require('../package/javascript/kit/signals');
const LINES = 'de.bmw.environmentalmodel.LaneBoundaries', VIEW = 'de.bmw.infotainment.navigation.sichtabsicht.SichtAbsicht';
const struct = (...names) => ({ t: 'Struct', e: names.map((n) => (typeof n === 'string' ? { n, t: 'UInt8' } : n)) });
const config = (event, schema) => ({ events: { [event]: { id: 1, schema }, other: { id: 2, schema: struct('laneBoundaryRear') } } });
const names = (s) => s.e.map((x) => x.n);

const REAR = ['laneBoundaryRear', 'laneBoundaryDeviationsFront', 'laneBoundaryDeviationsRear'];
const lines = (...n) => names(trim(LINES, config('LaneBoundaries', struct(...n))).events.LaneBoundaries.schema);
assert.deepStrictEqual(lines('counter', 'laneBoundaryFront', ...REAR), ['counter', 'laneBoundaryFront']);
assert.deepStrictEqual(lines('counter', ...REAR, 'laneBoundaryFront'), ['counter', ...REAR, 'laneBoundaryFront'], 'something read comes after');
assert.deepStrictEqual(lines('counter', 'laneBoundaryRear', 'new', 'laneBoundaryDeviationsRear'), ['counter', 'laneBoundaryRear', 'new']);
assert.deepStrictEqual(lines(...REAR), ['laneBoundaryRear'], 'never an empty one');

const view = (inner, ...after) => trim(VIEW, config('cyclicSceneUpdate', struct('head', Object.assign({ n: 'scene' }, inner), ...after))).events.cyclicSceneUpdate.schema;
assert.deepStrictEqual(names(view(struct('lanes', 'extensions')).e[1]), ['lanes']);
assert.deepStrictEqual(names(view(struct('lanes', 'extensions'), 'tail').e[1]), ['lanes', 'extensions'], 'the scene is not the last');
assert.deepStrictEqual(view({ t: 'Union', e: [{ n: 'extensions' }] }).e[1].e.length, 1);

// Another event, another interface, no schema, no events: as they are.
for (const [iface, cfg] of [[LINES, config('Else', struct('a', ...REAR))], ['de.bmw.x.Y', config('LaneBoundaries', struct('a', ...REAR))],
    [LINES, { events: { LaneBoundaries: { id: 3 } } }], [VIEW, {}], [VIEW, config('cyclicSceneUpdate', 'text')]]) {
    const before = JSON.stringify(cfg);
    assert.strictEqual(JSON.stringify(trim(iface, cfg)), before);
}
console.log('PASS trimmed descriptions: from the end only, and only what nothing reads');
