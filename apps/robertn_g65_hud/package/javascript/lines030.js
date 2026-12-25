// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The painted lines the car's camera sees, from LaneBoundaries (sid 53284):
// four front entries, each a clothoid (laneBoundaryFront) with its
// properties (laneBoundaryPropertiesFront, the same index): where it runs
// and what it is (dashed, solid, a kerb ...). SichtAbsicht, which gives the
// lanes, has no line type.
//
// The masks. A ...InvalidFlags UInt8 has one bit for each Float member of
// its struct, in their order, set when that member is invalid; the bits
// beyond them are all set. The drives of 24 and 25 Dec 2026 show it for
// every struct read here: 252 for two Floats (clothoid base, clothoid
// parameters, point, RoadModel's lane), 240 for four (RoadModel's segment),
// 254 for LaneBoundary's three with only the first (existence) given, 255
// for an entry not filled. The numbers under such masks are real: the
// start points lie within centimetres of LaneBoundariesLegacy's own and a
// lane's width apart. A mask of all zeros is taken as well.
//
// The angle is in degrees (RoadModel's is in radians: beside it the two
// differ by 58); the curvature in 1/m, y in metres; left positive.
function valid(mask, members, need) {
    if (!Number.isInteger(mask) || mask < 0 || mask > 255) return false;
    const spare = mask >> members;
    return (spare === 0 || spare === 255 >> members) && (mask & need) === 0;
}
const LINE = [3, 1], PAIR = [2, 3], SEGMENT = [4, 15];
const flags = { line: (m) => valid(m, LINE[0], LINE[1]), pair: (m) => valid(m, PAIR[0], PAIR[1]),
    segment: (m) => valid(m, SEGMENT[0], SEGMENT[1]) };

// LaneBoundaryType → the G65's (SAND) boundary type. A double line that
// may be crossed is dashed on the ego's side; the G65 has no type of its
// own for a snow edge or a structure, both are where the road ends.
const TYPES = ['UNKNOWN', 'DASHED', 'SOLID', 'DOTTED', 'ROAD_EDGE', 'DOUBLE_LINE_CROSSABLE', 'DOUBLE_LINE_UNCROSSABLE',
    'MULTIPLE_LINES_CROSSABLE', 'MULTIPLE_LINES_UNCROSSABLE', 'CURB', 'SNOW_EDGE', 'STRUCTURED'];
function typeCode(v) {
    const n = typeof v === 'string' ? TYPES.indexOf(v) : v;
    return Number.isInteger(n) && n >= 0 && n < TYPES.length ? n : -1;
}
// left: the line is on the ego's left. null: the car does not say.
function sandType(v, left) {
    switch (typeCode(v)) {
    case 1: case 3: return 'DASHED';
    case 2: return 'SOLID';
    case 4: case 10: case 11: return 'ROAD_EDGE';
    case 5: case 7: return left ? 'DOUBLE_LINE_SOLID_DASHED' : 'DOUBLE_LINE_DASHED_SOLID';
    case 6: case 8: return 'DOUBLE_LINE_SOLID_SOLID';
    case 9: return 'CURB';
    default: return null;
    }
}
const RAD = Math.PI / 180;
// A line may start ahead of the car (up to REACH metres): where it would
// run beside the car, back along its own bend.
const REACH = 20;
function beside(x, y, angle, k) {
    return { y: y - Math.tan(angle) * x + k * x * x / 2, heading: angle - k * x };
}
// The lines of a message by their place: { left, right, nextLeft,
// nextRight }, each { type, y, length } or null. edges: the valid entries
// (geometry030.js), [{ i, y, length }].
function linesOf(v, edges) {
    const props = Array.isArray(v.laneBoundaryPropertiesFront) ? v.laneBoundaryPropertiesFront : [];
    const side = (left) => edges.filter((e) => (left ? e.y > 0 : e.y < 0)).sort((a, b) => Math.abs(a.y) - Math.abs(b.y))
        .slice(0, 2).map((e) => {
            const p = props[e.i], info = p && typeof p === 'object' ? p.typeInfo : null;
            return { type: sandType(info && info.type, left), y: e.y, length: e.length };
        });
    const l = side(true), r = side(false);
    return { left: l[0] || null, right: r[0] || null, nextLeft: l[1] || null, nextRight: r[1] || null };
}
module.exports = { flags, valid, TYPES, typeCode, sandType, linesOf, beside, RAD, REACH };
