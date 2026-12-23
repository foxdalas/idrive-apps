'use strict';
const G65 = require('../package/javascript/g65030');
// Pixel-level reference for the headless G65 viewport. Data in this file
// never ships in the application and never goes to the display socket.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { viewport, present, load, EMERGENCY, ASSIST } = require('../tools/glass');
const { Art030, palette } = require('../package/javascript/art030');
const { decodeLanes } = require('../package/javascript/nav');
const { LANES } = require('./fixture');

function cases(art) {
    const standard = { verified: true, fresh: true, marker: true, showSpeed: true, indicated: 48, sign: 'PrimaryECE', signValue: 50 };
    const alt = { marker: false, indicated: 65, miles: true, signValue: 55 };
    const cruise = { sign: 'SecondaryECE', target: 50, assist: 'CruiseSpeed' };
    const maneuvers = {
        straight: { kind: 'turn', dir: 'STRAIGHT_ON', dist: '1.0', unit: 'km' },
        approach: { kind: 'turn', dir: 'STRAIGHT_ON', dist: '600' },
        right: { kind: 'turn', dir: 'RIGHT' }, left: { kind: 'turn', dir: 'LEFT' },
        lanes: { kind: 'turn', dir: 'RIGHT', lanes: decodeLanes(LANES) },
        seven: { kind: 'turn', dir: 'RIGHT', lanes: decodeLanes({ rows: [{
            lanes: Array.from({ length: 7 }, (_, i) => i === 6 ? { directionToFollow: 'RIGHT', isHighlighted: true } :
                { otherDirections: ['STRAIGHT_ON'] }) }] }) },
        round: { kind: 'roundabout', exit: 2, exitAngle: 125, side: 'right' },
        exit: { kind: 'branch', dir: 'HIGHWAY_OUT_RIGHT' }, uturn: { kind: 'turn', dir: 'UTURN_LEFT' },
        finish: { kind: 'destination', flag: true, road: 'Destination' }
    };
    const result = {}, emit = (key, changes) => { result[key] = Object.assign({}, standard, changes); };
    const nav = {};
    for (const k of Object.keys(maneuvers)) {
        const m = Object.assign({ road: 'First Street', dist: '150', unit: 'm' }, maneuvers[k]);
        nav[k] = Buffer.concat([art.turn(m), art.lanes(m.lanes) || Buffer.alloc(G65.ROW.w * G65.ROW.h * 4)]);
        emit(k, { maneuver: nav[k] });
    }
    emit('unknown', { verified: false });
    emit('glass');
    EMERGENCY.forEach((severity, i) => emit('emergency-' + i, { severity }));
    emit('emergency-turn', { severity: 'PreWarning2', maneuver: nav.right });
    emit('cleared', { maneuver: nav.right });
    emit('parked', { marker: false, indicated: 0 });
    emit('single', { marker: false, indicated: 9 });
    emit('three', { marker: false, indicated: 124, signValue: 120 });
    emit('miles', alt);
    emit('secondary', Object.assign({}, alt, { sign: 'SecondaryECE' }));
    emit('no-limit', Object.assign({}, alt, { sign: 'None' }));
    emit('stale', { fresh: false });
    emit('navigation', { marker: false, showSpeed: false, sign: 'None', maneuver: nav.approach });
    for (const accent of Object.keys(palette)) emit('theme-' + accent, { accent });
    emit('pedal', { coach: 'Active' });
    emit('confirm', { coach: 'Confirmed' });
    for (const assist of Object.keys(ASSIST)) {
        const n = { Cruise: 'cruise', Dynamic: 'dynamic', Limit: 'limiter', CruiseSpeed: 'cruise-speed', CruiseChina: 'cruise-china' }[assist];
        emit(n, Object.assign({}, cruise, { assist }));
    }
    emit('cruise-turn', Object.assign({}, cruise, { maneuver: nav.right }));
    emit('cruise-alert', Object.assign({}, cruise, { maneuver: nav.right, severity: 'PreWarning1' }));
    emit('cruise-three', Object.assign({}, cruise, { maneuver: nav.right, target: 120, indicated: 108, signValue: 120 }));
    return { result, nav };
}

function check() {
    const { result, nav } = cases(new Art030());
    if (process.argv[2] === '--export-navigation') {
        for (const key of Object.keys(nav)) fs.writeFileSync(path.join(process.argv[3], key + '.rgba'), nav[key]);
        return;
    }
    const compare = process.argv[2] === '--compare';
    const hashes = compare ? {} : require('./reference.json');
    assert.strictEqual(Object.keys(result).length, 63);
    for (const key of Object.keys(result)) {
        const frame = viewport(result[key]);
        if (key === 'unknown' || key === 'stale') assert.strictEqual(frame, null);
        else assert.strictEqual(frame.length, 800 * 240 * 4);
        const pixels = frame || Buffer.alloc(800 * 240 * 4);
        const hash = crypto.createHash('sha256').update(pixels).digest('hex');
        if (compare) {
            const reference = fs.readFileSync(path.join(process.argv[3], key + '.rgba'));
            assert.ok(pixels.equals(reference), key + ' differs from the native reference');
            hashes[key] = hash;
        } else assert.strictEqual(hash, hashes[key], key);
    }
    if (compare) fs.writeFileSync(process.argv[4], JSON.stringify(hashes, null, 2) + '\n');
    const base = Buffer.alloc(800 * 480 * 4, 97), live = Object.assign({ stamp: 10 }, result['cruise-turn']);
    for (const bad of [{ verified: false }, { fresh: false }, { stamp: 2511 }, { stamp: NaN }, { withdraw: true },
        { assist: 'unknown' }, { indicated: 1000 }, { target: -1 }, { sign: 'PrimaryECE' }, { signValue: 0 },
        { severity: 'unknown' }, { maneuver: Buffer.alloc(4) }]) {
        assert.strictEqual(present(Object.assign({}, live, bad), 2509, base), base);
    }
    assert.strictEqual(present(live, 2510, base), base);
    assert.notStrictEqual(present(live, 2509, base), base);
    const alert = Buffer.alloc(base.length, 14);
    assert.strictEqual(present(live, 120, alert, (n, count) => {
        if (n === 'acc-speed') throw new Error('incomplete');
        return load(n, count);
    }), alert);
    assert.strictEqual(present(null, 120, alert), alert);
    console.log('PASS 63 native viewport cases, whole-frame fallback, missing artwork and freshness');
}
if (require.main === module) check();
module.exports = { cases };
