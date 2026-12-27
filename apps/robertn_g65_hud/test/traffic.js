// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// 030 contract fixtures. Vehicle archives contain state transitions only,
// so none of these poses is presented as a recorded trajectory.
const assert = require('assert');
const { Traffic030, sceneFrame } = require('../package/javascript/traffic030');
const { Art030 } = require('../package/javascript/art030');
const { context, layout, SOLO } = require('../package/javascript/context030');
const { ClusterRender } = require('../package/javascript/cluster_render_client');
const { scene } = require('./events030');

let now = 0;
const t = new Traffic030(() => now, { playout: 100 });
const obj = (objectId, positionX, highlighting = 0, classification = 3) =>
    Object.assign(scene(0).detectedObjects[0], { objectId, positionX, highlighting, classification });
function send(ms, received, ...cars) {
    now = received;
    const s = scene(ms);
    s.detectedObjects = cars;
    t.push(s);
    return t.view(true);
}
function sendNow(ms, received, ...cars) {
    send(ms, received, ...cars);
    return t.view(false);
}

t.enable(true);
assert(!send(0, 0, obj(0, 30)));
assert(send(50, 50, obj(0, 29)).cars.length === 1);
assert.strictEqual(send(100, 100, obj(0, 28)).cars[0].x, 30);
now = 125;
assert.strictEqual(t.view(true).cars[0].x, 29.5);
assert.strictEqual(t.view(false).cars[0].x, 28);
now = 220;
const paused = t.view(true).cars[0];
assert(Math.abs(paused.x - 27.6) < 1e-9 && paused.alpha < .91, 'a pause continues the last velocity, fading');
assert(send(150, 320, obj(0, 27)), '170 ms arrival jitter does not blank fresh geometry');
assert(send(200, 322, obj(0, 26)));
assert(send(250, 323, obj(0, 25)));
assert(send(300, 324, obj(0, 24)));
assert(t.counts.late > 0 && t.counts.gaps === 1, 'only the pause ran the buffer dry');
// Identity rules on the newest sample; positions are covered above.
const a = sendNow(350, 350, obj(0, 23), obj(1, 22.8));
assert.strictEqual(t.view(false).cars[0].id, 0, 'near tie keeps the observed track');
assert.strictEqual(a.cars[0].x, 23);
assert.strictEqual(sendNow(400, 400, obj(1, 23), obj(0, 24)).cars.length, 0, 'new target needs confirmation');
assert.strictEqual(sendNow(450, 450, obj(1, 22)).cars[0].x, 22, 'new ID has no trajectory from the old ID');
assert.strictEqual(sendNow(500, 500, obj(1, 21), obj(22, 38, 'FOLLOWING')).cars.length, 0);
assert.strictEqual(sendNow(550, 550, obj(22, 37, 1), obj(1, 20)).cars[0].x, 37, 'explicit target wins');
assert.strictEqual(t.view(false).cars[0].id, 22);
assert.strictEqual(sendNow(600, 600, obj(1, 20, 1), obj(22, 36, 1)).cars.length, 0, 'ambiguous target');
assert.strictEqual(sendNow(650, 650, obj(22, 33)).cars.length, 0);
assert.strictEqual(sendNow(700, 700, obj(22, 32)).cars.length, 1);
assert.strictEqual(sendNow(750, 750, obj(22, 31, 0, 5)).cars.length, 0, 'changed class needs confirmation');
assert.strictEqual(sendNow(800, 800, obj(22, 30, 0, 5)).cars[0].kind, 'van');
assert.strictEqual(sendNow(850, 850).cars.length, 0, 'gone means gone, including during fade-in');
assert.strictEqual(t.counts.losses, 2);
assert.strictEqual(t.counts.switches, 3);
assert.strictEqual(sendNow(900, 900, obj(5, 23)).cars.length, 0);
assert.strictEqual(sendNow(950, 950).cars.length, 0);
// The car warns: the road stays, as the G65's, and says which. The car a
// takeover is asked for is the marked one; without the ACC it is any other.
assert.strictEqual(sendNow(1000, 1000, obj(18, 30, 'WARNING')).cars.length, 0);
assert.strictEqual(sendNow(1050, 1050, obj(18, 29, 'WARNING')).cars[0].following, false);
for (const [state, want] of [
    [{ lsaState: { laneMarkingDisplayLeft: 3, laneMarkingDisplayRight: 1, lsaManeuver: 0 } }, ['left', 3]],
    [{ lsaState: { laneMarkingDisplayLeft: 1, laneMarkingDisplayRight: 'VISIBLE_WARNING_LANE_DEPARTURE', lsaManeuver: 0 } }, ['right', 4]],
    [{ accState: { accState: 3, followingState: 0 } }, ['assist', 'takeover']], [{ accState: { accState: 1, followingState: 'TAKE_OVER_REQUEST' } }, ['assist', 'takeover']]
]) {
    now += 50;
    const warning = scene(now);
    warning.detectedObjects = [obj(18, 28, 'WARNING')];
    Object.assign(warning.egoVehicle, state);
    t.push(warning);
    assert(t.view(true));
    assert.strictEqual(t.road[want[0]], want[1]);
    assert.strictEqual(t.road.cars[0].following, want[0] === 'assist');
}
assert.strictEqual(t.counts.cautions, 1, 'count warning episodes, not repeated broadcasts');
now += 1000;
t.enable(false); t.enable(true);
sendNow(1050, 1050, obj(5, 23)); assert(sendNow(1100, 1100, obj(5, 22)));
// Two objects under one ID, or one without a place: that object goes, the
// road stays. A marking we do not know leaves none.
for (const bad of [[obj(5, 20), obj(5, 30)], [Object.assign(obj(5, 20), { positionY: NaN })]]) {
    const seen = (...cars) => sceneFrame(Object.assign(scene(1150), { detectedObjects: cars })), f = seen(...bad);
    assert.deepStrictEqual([f.why, f.status, f.road.cars.length], [5, 'objects', 0]);
    assert.strictEqual(seen(...bad, obj(6, 25)).road.cars[0].id, 6);
}
assert(!sendNow(1150, 1150, obj(5, 20, 3)));
assert.strictEqual(t.status, 'invalid');
assert.strictEqual(t.why, 4);
assert.strictEqual(t.counts.rejected, 1);
assert(!sendNow(1200, 1200, obj(5, 20)));
assert(sendNow(1250, 1250, obj(5, 20)));
const otherLane = scene(1300);
otherLane.lanes[0].laneId = otherLane.egoVehicle.laneId = otherLane.detectedObjects[0].laneId = 8;
now = 1300;
t.push(otherLane);
assert(!t.view(true), 'a new lane cannot interpolate from the previous one');
assert(!send(1350, 1350, obj(5, 20)));
t.enable(false);
t.enable(true);
assert(!send(1700, 1701, obj(5, 22)));
assert(send(1750, 1751, obj(5, 21)));
const before = send(50, 1800, obj(5, 28));
assert(before.cars[0].x < 22.1 && t.counts.jumps === 0, 'a frame from before is not drawn');
t.clear('down');
assert(!send(50, 1800, obj(5, 28)));
assert(send(100, 1850, obj(5, 27)));
const kept = send(100, 2100, obj(5, 9)).cars[0];
assert(Math.abs(kept.x - 24) < 1e-9 && kept.alpha < .3, 'a duplicate cannot change or renew a pose');
assert.strictEqual(send(100, 2150, obj(5, 8)).cars.length, 0, 'past DRY_MS only the lanes remain');
assert(!send(1150, 2200), "past HOLD_MS a new history starts");
for (let i = 1; i <= 21; i++) {
    const road = send(1150 + 50 * i, 2200 + 50 * i, obj(25, 24));
    // The fade-in runs on the render clock, one playout (100 ms) behind.
    assert(Math.abs(road.alpha - Math.min(1, Math.max(0, (i - 2) / 20))) < 1e-9);
    if (i > 3) assert(Math.abs(road.cars[0].alpha - Math.min(1, (i - 3) / 10)) < 1e-9);
}
for (const state of [0, 2, 'DO_NOT_DISPLAY', 'DISPLAY_REDUCED']) {
    t.push({ displayState: state });
    assert(!t.view(true));
}
// A reduced view is one, a warning in it or not.
for (const [s, want] of [[{ displayState: 2 }, 'reduced'], [{ displayState: 2, egoVehicle: {} }, 'reduced'],
    [{ displayState: 2, egoVehicle: { lsaState: { laneMarkingDisplayLeft: 4 } } }, 'reduced'],
    [{ displayState: 'DISPLAY_REDUCED', egoVehicle: { accState: { accState: 'TAKE_OVER_REQUEST' } } }, 'reduced'],
    [{ displayState: 2, detectedObjects: [null, { highlighting: 2 }] }, 'reduced']])
    assert.strictEqual(sceneFrame(s).status, want);
t.enable(false);
assert(!send(3000, 4000, obj(25, 20)));
console.log('PASS advancing clocks, delayed bursts, timing limits, slew, IDs, confirmed targets, immediate withdrawals');

const art = new Art030(), panel = { kind: 'single', dist: '300', unit: 'm' };
assert(art.vehicles, 'the shipped atlas must match its digest');
for (const file of [__filename, __filename + '.missing']) {
    const partial = new Art030(null, file);
    assert.strictEqual(partial.vehicles, null);
    assert(context(partial, layout(null, panel, true)).equals(context(art, layout(null, panel, true))));
}
const road = sceneFrame(scene(0)).road;
const plan = layout(road, panel, true);
const cut = layout(null, panel, true);
const off = layout(null, panel, false);
assert(plan.cameraX === 0 && plan.cameraX === cut.cameraX && off.cameraX === 112);
const pixels = context(art, plan), empty = context(art, cut);
for (let p = 0; p < pixels.length; p += SOLO.w * 4) {
    assert(pixels.slice(p, p + 448).equals(empty.slice(p, p + 448)));
    assert(!empty.slice(p + 448, p + 896).some(Boolean));
}
// Reusing the road must not retain a vehicle or mutate a frame still
// pending on the socket. Panel fade must never change the master mask.
const saved = Buffer.from(pixels);
const noCars = Object.assign({}, plan, { road: Object.assign({}, plan.road, { cars: [] }) });
const cleared = context(art, noCars);
assert(!cleared.equals(saved));
const changed = Object.assign({}, noCars, { road: Object.assign({}, noCars.road, { shift: .35 }) });
assert(!context(art, changed).equals(cleared));
assert(context(art, noCars).equals(cleared));
assert(context(art, plan).equals(saved));
assert(pixels.equals(saved));
const bend = layout(null, {kind:'curve', side:'left', dist:'90', unit:'m'}, true);
const fullBend = context(art, bend);
assert(!context(art, Object.assign({}, bend, { bendAlpha:.25 })).equals(fullBend));
assert(context(art, bend).equals(fullBend));
assert(context(art, cut).equals(empty));
const shapes = new Set();
for (const [kind, classification] of [['car', 3], ['van', 5], ['large', 6], ['bus', 8]]) {
    const input = scene(0);
    input.detectedObjects = [obj(1, 20, 0, classification)];
    const frame = sceneFrame(input);
    assert.strictEqual(frame.road.cars[0].kind, kind);
    shapes.add(context(art, layout(frame.road, null)).toString('base64'));
    for (const width of [2, 3.6, 6]) for (const x of [1, 28, 79, 160]) {
        const pose = layout({ width, cars: [{ kind, x, width: 1.8 }] }, null).road.cars[0];
        assert(pose && pose.y - pose.height > 0 && pose.y <= 51 && pose.width <= 40);
    }
}
assert.strictEqual(shapes.size, 4);
console.log('PASS stationary camera across road dropout, four rear views, road and cursor clearance');

// Reconstruct the receiver buffer byte for byte including an overwritten
// pending frame, an unchanged frame, transparency and image edges.
const c = new ClusterRender('test');
const packets = [];
c.sock = { write(m) { packets.push(m); return true; } };
c.g65 = true;
const ref = c.image(Object.assign({target:'hud'}, SOLO));
packets.length = 0;
const received = Buffer.alloc(pixels.length);
function receive(expected) {
    assert.strictEqual(packets.length, 1);
    const m = packets.pop();
    assert.strictEqual(m[4], 0x46);
    assert.strictEqual(m.readUInt32LE(5), ref);
    assert.strictEqual(m.readUInt32LE(0), m.length - 4);
    if (!m.readUInt16LE(17)) m.copy(received, 0, 19);
    else {
        const [x, y, w, h] = [19, 21, 23, 25].map((p) => m.readUInt16LE(p));
        assert(w > 0 && h > 0 && x + w <= SOLO.w && y + h <= SOLO.h);
        assert.strictEqual(m.length, 27 + w * h * 4);
        for (let r = 0; r < h; ++r)
            m.copy(received, 4 * (x + SOLO.w * (y + r)), 27 + r * w * 4, 27 + (r + 1) * w * 4);
    }
    assert(received.equals(expected));
    return m.length;
}
assert(c.pixels(ref, pixels));
assert.strictEqual(receive(pixels), pixels.length + 19);
assert(c.pixels(ref, Buffer.from(pixels)));
assert.strictEqual(packets.length, 0);
c.blocked = true;
c.pixels(ref, empty);
const moved = context(art, layout({ width: road.width, cars: [{ kind: 'car', x: 20, width: 1.8 }] }, panel, true));
c.pixels(ref, moved);
assert.strictEqual(packets.length, 0);
c.blocked = false;
c._pump();
const sent = receive(moved);
assert(sent < moved.length / 4);
for (const pos of [0, 3, 80, 895, 896, pixels.length - 1, pixels.length - 4]) {
    // Include unaligned subarrays in both the current and previous image.
    const next = Buffer.alloc(received.length + pos % 4).slice(pos % 4);
    received.copy(next);
    next[pos] ^= 0xff;
    c.pixels(ref, next);
    assert.strictEqual(receive(next), 31);
}
c.pixels(ref, empty);
receive(empty);
console.log('PASS changed rectangles and backpressure, single pose ' + sent + ' vs ' + (pixels.length + 19) + ' bytes');

// A stall inside the playout buffer never blanks the road; a burst
// after it resumes without a gate. A real outage still clears and gates.
const live = new Traffic030(() => now);
live.enable(true);
function show(stamp, arrival) {
    now = arrival;
    live.push(scene(stamp));
    return live.view(false,true);
}
assert(!show(0,0));
assert(show(80,80));
for (let s=160;s<=1040;s+=80) assert(show(s,s));
for (now=1040; now<=1520; now+=20) assert(live.view(true,true), 'a 480 ms stall stays inside the buffer');
assert(show(1120,1521) && show(1200,1522) && show(1280,1523), 'the burst resumes at once');
assert.strictEqual(live.recovering, false);
for (let s=1360;s<=2000;s+=80) assert(show(s,s+170));
// 2.5 s without data: lanes fade out after DRY_MS + LANE_HOLD_MS, then clear.
now=2000+400+1250; assert(!live.view(true,true));
assert(live.recovering, 'after an outage the continuity check applies');
assert(!show(4600,4600));
for (let s=4680;s<=5040;s+=80) assert(!show(s,s));
assert(show(5120,5120));
live.push({displayState:2});
assert(!live.view(false,true));
const Projection = require('../package/javascript/projection');
const bareRoad = {left:0,right:0,cars:[],sides:[]};
const bare = {client:{ready:true,g65:true},setting:k=>k!=='positionMarker',
    sources:{block:()=>null,traffic:{view:()=>bareRoad}},
    directions:{routing:()=>false,camera:()=>null}};
assert.strictEqual(Projection.decision(bare).state,'no-marker');
bare.directions.camera=()=>({kind:'inside'});
assert.strictEqual(Projection.decision(bare).state,'context');

// A road width update must not zoom a stationary vehicle.
function observed(width,kind,x) {
    return layout({width,cars:[{kind,x,width:kind==='motorbike'?.65:1.9}]},null,true).road;
}
for(const kind of ['car','motorbike']){
    const series=[2.37,3,3.6,4.2,5.28].map(w=>observed(w,kind,32));
    for(let i=1;i<series.length;i++){
        assert(series[i].half>series[i-1].half);
        assert.strictEqual(series[i].cars[0].width,series[0].cars[0].width);
        assert.strictEqual(series[i].cars[0].x,0);
    }
    const near=observed(3.2,kind,12).cars[0], far=observed(3.2,kind,74).cars[0];
    assert(near.width>far.width && near.y>far.y);
}
