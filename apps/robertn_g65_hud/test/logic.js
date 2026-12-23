// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Values and intervals from the 030 catalogue and the 22 Dec drive. No
// location, road name, capture file or live vehicle access is required.
const assert = require('assert');
const { context, wait, FIX, NORMAL, turn } = require('./fixture');
const { Sources030, hudMode, validFix } = require('../package/javascript/sources030');
const { Art030 } = require('../package/javascript/art030');
const nav = require('../package/javascript/nav');
const fields = require('../package/javascript/hud/fields030.json');

async function sensors(ctx) {
    let now = 0, events = 0;
    const source = new Sources030(ctx, () => { ++events; }, () => now);
    source.start();
    await wait(10);
    assert.strictEqual(source.block(), 'waiting-hud');
    const brake = (x) => ctx.emit('requestWarnBrakeCoordinatorDisplay', { requestDisplaySymbol: x });
    const ems = (x) => ctx.emit('statusRequestEMS', { requestDisplayCentralEmergencyStop: x });
    const clear = () => brake('KEIN_WARNSYMBOL_ANZEIGEN');
    const end = () => ems('KEINE_ANZEIGE');
    ctx.emit('statusHUDSelection', Object.assign({}, NORMAL, { statusAdditionalDisplayHUD: 3 }));
    assert.strictEqual(source.block(), 'waiting-alerts');
    clear(); assert.strictEqual(source.block(), 'waiting-alerts');
    end(); assert.strictEqual(source.block(), '');
    for (const k of Object.keys(fields.requestDisplaySymbol)) {
        const n = fields.requestDisplaySymbol[k];
        if (!n || n > 18) continue;
        brake(k);
        assert.strictEqual(source.brake, n, k);
        assert.strictEqual(source.block(), 'warning');
        brake(255); brake(-1); brake(undefined);
        assert.strictEqual(source.block(), 'warning');
        clear();
        assert.strictEqual(source.block(), '');
    }
    ems('NOTHALT_ANZEIGE_INITIAL'); brake(18);
    ems('NOTHALT_ANZEIGE_TIMER_NOTRUF'); clear();
    assert.strictEqual(source.block(), 'warning');
    ctx.handlers.statusRequestEMS[0].opts.availability(false);
    assert.strictEqual(source.block(), 'warning');
    end(); assert.strictEqual(source.block(), 'waiting-alerts');
    brake('RESERVIERT'); assert.strictEqual(source.block(), 'waiting-alerts');
    clear(); assert.strictEqual(source.block(), '');
    for (const k of Object.keys(NORMAL)) {
        assert.notStrictEqual(hudMode(Object.assign({}, NORMAL, { [k]: 255 })), 'normal', k);
    }
    assert.strictEqual(hudMode(Object.assign({}, NORMAL, { statusBacklightHUD3: 1 })), 'hud-off');
    assert.strictEqual(hudMode(Object.assign({}, NORMAL, { statusSelectionRadiobuttonHUD: 0 })), 'hud-mode');
    assert.strictEqual(hudMode(Object.assign({}, NORMAL, { statusSportDisplayHUD: 2 })), 'hud-mode');
    assert.strictEqual(hudMode(Object.assign({}, NORMAL, { statusStandscreenHUD: 2 })), 'hud-mode');
    ctx.emit('rawPositionData', FIX);
    now = 2499; assert(source.positionReady());
    now = 2500; assert(!source.positionReady());
    now = -1; assert(!source.positionReady());
    assert(!validFix({ fixType: 3, position: { coordinatesValid: true, latitude: 0, longitude: 181 } }));
    assert(!validFix({ fixType: 2, position: { coordinatesValid: false, latitude: 0, longitude: 0 } }));
    assert(!validFix({ fixType: 1, position: FIX.position }));
    now = 5000; ctx.emit('rawPositionData', FIX);
    ctx.handlers.rawPositionData[0].opts.availability(false);
    assert(!source.positionReady());
    ctx.handlers.statusHUDSelection[0].opts.availability(false);
    assert.strictEqual(source.block(), 'waiting-hud');
    source.stop();
    const before = events;
    ctx.clear();
    assert.strictEqual(events, before);
    assert(ctx.calls.every((sub) => sub.closed));
}

function guidance() {
    const t = nav.Tracker(), art = new Art030();
    const row = (lanes, extra) => ({ rows: [Object.assign({ lanes }, extra || {})] });
    const approach = row([{ otherDirections: [2] }, { isHighlighted: true, directionToFollow: 3 }]);
    const depart = row([0, 1].map(() => ({ isHighlighted: true, directionsToFollow: [6] })));
    const lanes = (v, now) => t.field('guidance', 'currentLaneGuiding', v, now);
    const step = (uid, now, asked, m) => t.events({ viewContent: [{ eventsInView: [
        { maneuver: m || { roundabout: { uid, exitNumber: 3, exitAngle: 90, driveDirection: 2 } } }
    ] }] }, now, asked);
    const show = (now) => t.view('route', now).show;
    const carplay = (active, now) => t.field('carplay', 'projectedGuidanceActive', active, now);
    t.field('guidance', 'guidingProvider', 1, 0);
    t.field('guidance', 'guidanceState', 'ACTIVE', 5);
    t.field('guidance', 'conclusiveDart', { maneuver: turn('LEFT') }, 10);
    assert(!show(10), 'no BMW arrow on the phone route while waiting for the list');
    carplay(true, 12);
    step(4, 20, 15);
    lanes(approach, 100);
    assert.strictEqual(show(100).kind, 'roundabout');
    const a = art.lanes(show(100).lanes);
    assert(a && a.some((x) => x));
    step(4, 39099, 39050);
    assert(a.equals(art.lanes(show(39100).lanes)));
    lanes(depart, 39151);
    const b = art.lanes(show(39151).lanes);
    assert(b && !a.equals(b));
    step(4, 80000, 79980); assert(b.equals(art.lanes(show(81000).lanes)));
    step(5, 82000, 81950); assert(!show(82000).lanes, 'new UID at an identical junction');
    lanes(depart, 82001); lanes({ rows: [] }, 82002);
    assert(!show(82003).lanes);
    assert(!nav.decodeLanes(row(depart.rows[0].lanes, { unreliable: true })));
    assert(!nav.decodeLanes(row([{ otherDirections: [1] }, { isHighlighted: true, directionToFollow: 5, additionalLaneInfo: 'BLOCKED' }])));
    assert(!nav.decodeLanes(row([{ otherDirections: [1] }, { isHighlighted: true, directionToFollow: 888 }])));
    assert(!nav.decodeLanes(row([{ otherDirections: [1] }, { otherDirections: [5] }], { recommendedCarPositionLaneIndex: 1 })));
    t.field('guidance', 'conclusiveDart', { maneuver: turn('LEFT') }, 84500);
    assert(!show(85001), 'late phone list cannot fall back to another source');
    step(6, 85020, 85010);
    t.field('androidauto', 'projectedGuidanceActive', true, 85100);
    assert(!show(85100));
    t.field('androidauto', 'projectedGuidanceActive', false, 85200);
    assert(!show(85201), 'old turn is not resurrected when the second phone leaves');
    assert(step(6, 85202, 85030).stale);
    step(7, 85205, 85204); assert(show(85206));
    carplay(false, 85207);
    assert(!show(85208));
    t.field('guidance', 'conclusiveDart', { maneuver: turn('LEFT') }, 85209);
    assert.strictEqual(show(85210).dir, 'LEFT');
    t.field('guidance', 'guidanceState', 'OFF', 85211);
    assert(!t.routing() && !show(85212));
    assert(step(8, 85213, 85210).stale);
}

function lateBMW() {
    const t = nav.Tracker();
    t.field('guidance', 'guidanceState', 'ACTIVE', 1);
    for (let now = 1; now <= 15001; now += 1000) {
        const v = t.view('route', now);
        assert(!v.show);
        assert.strictEqual(v.giveWay, now === 15001);
    }
    // Empty replies keep arriving even when no manoeuvre is readable.
    t.events({ viewContent: [{ eventsInView: [] }] }, 15700, 15600);
    assert(t.view('route', 15700).giveWay);
    t.field('guidance', 'conclusiveDart', { maneuver: turn('LEFT') }, 16000);
    const v = t.view('route', 16001);
    assert(!v.giveWay && v.show && v.show.dir === 'LEFT', 'late BMW step resumes the current route');
    t.field('guidance', 'guidanceState', 'OFF', 16002);
    assert(!t.view('route', 16003).show);
}

function projectedLanes(provider, phone) {
    const t = nav.Tracker();
    const row = (dir, progress) => ({ rows: [{ bargraphProgress: progress,
        lanes: [{ otherDirections: ['STRAIGHT_ON'] }, { isHighlighted: true, directionsToFollow: [dir] }] }],
        carPositionLaneIndex: 1 });
    const read = () => t.view('route', 200).show;
    const send = (src, v, now) => t.field(src, 'currentLaneGuiding', v, now);
    const step = (uid, now) => {
        const maneuver = turn('RIGHT');
        maneuver.intersection.uid = uid;
        return t.events({ viewContent: [{ eventsInView: [{ maneuver }] }] }, now, now - 1);
    };
    t.field('guidance', 'guidingProvider', provider, 0);
    t.field(phone, 'projectedGuidanceActive', true, 1);
    step(1, 3);
    send('guidance', row('LEFT', 10), 4);
    assert(!read().lanes, 'opposing fallback');
    send('guidance', row('RIGHT', 10), 5);
    assert(read().lanes, 'legacy service without projected rows');
    send('phone', row('RIGHT', 40), 6);
    const expected = read().lanes;
    assert(expected);
    send('guidance', { rows: [] }, 7);
    assert.deepStrictEqual(read().lanes, expected);
    send('guidance', row('LEFT', 90), 8);
    assert.deepStrictEqual(read().lanes, expected);
    const two = row('RIGHT', 62);
    two.rows.push(row('LEFT', 50).rows[0]);
    send('phone', two, 9);
    // A valid second row rides along; a phone row never carries a bar or a lane position.
    assert.deepStrictEqual(read().lanes, Object.assign({}, expected, { next: nav.decodeLanes({ rows: [two.rows[1]] }) }),
        'uncalibrated phone fields never change pixels');
    assert.deepStrictEqual(t.laneStatus(), { lane_src: 'phone', mirror_diff: 1, trend: 'up',
        bar_min: 40, bar_max: 62, lane_rows: 2, lane_pos: 'within', lane_idx: 1, lane_n: 2 });
    send('phone', { rows: [] }, 10);
    send('guidance', row('RIGHT', 30), 11);
    assert(!read().lanes, 'explicit phone withdrawal wins');
    send('phone', row('RIGHT', 80), 12);
    step(1, 13);    // the 1 Hz poll still names the old junction after that row
    step(2, 14);
    assert(!read().lanes, 'a new step cannot inherit a lane');
    send('phone', row('RIGHT', 255), 15);
    t.field('phone', 'available', false, 16);
    assert(!read());
    assert(t.events({}, 18, 15).stale);
    step(2, 19);
    assert(!read().lanes);
    t.field(phone, 'projectedGuidanceActive', false, 20);
    t.field('guidance', 'guidanceState', 'ACTIVE', 21);
    t.field('guidance', 'conclusiveDart', { maneuver: turn('LEFT') }, 22);
    send('guidance', row('LEFT', 20), 23);
    send('phone', row('RIGHT', 32), 24);
    assert.strictEqual(read().lanes.lanes[1].follow, 'LEFT');
    assert.strictEqual(t.laneStatus().lane_src, 'guidance');
}

const ctx = context();
sensors(ctx).then(() => {
    guidance();
    lateBMW();
    projectedLanes(1, 'carplay');
    projectedLanes(2, 'androidauto');
    assert.deepStrictEqual(ctx.errors, []);
    console.log('PASS 030 status, 18 warning symbols, EMS, GNSS, lane lifecycle and provider changes');
}).catch((e) => { console.error(e); process.exitCode = 1; }).then(() => ctx.cleanup());
