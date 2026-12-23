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
const t = new Traffic030(() => now);
const obj = (objectId, positionX, highlighting = 0, classification = 3) =>
    Object.assign(scene(0).detectedObjects[0], { objectId, positionX, highlighting, classification });
function send(ms, received, ...cars) {
    now = received;
    const s = scene(ms);
    s.detectedObjects = cars;
    t.push(s);
    return t.view(true);
}

t.enable(true);
assert(!send(0, 0, obj(0, 30)));
assert(send(50, 50, obj(0, 29)).cars.length === 1);
assert.strictEqual(send(100, 100, obj(0, 28)).cars[0].x, 30);
now = 125;
assert.strictEqual(t.view(true).cars[0].x, 29.5);
assert.strictEqual(t.view(false).cars[0].x, 28);
now = 220;
assert.strictEqual(t.view(true).cars[0].x, 28, 'no extrapolation during a pause');
assert(send(150, 320, obj(0, 27)), '170 ms arrival jitter does not blank fresh geometry');
assert(send(200, 322, obj(0, 26)));
assert(send(250, 323, obj(0, 25)));
assert(send(300, 324, obj(0, 24)));
assert(t.counts.late > 0 && !t.counts.gaps);
const a = send(350, 350, obj(0, 23), obj(1, 22.8));
assert.strictEqual(t.view(false).cars[0].id, 0, 'near tie keeps the observed track');
assert.strictEqual(a.cars[0].x, 25);
assert.strictEqual(send(400, 400, obj(1, 23), obj(0, 24)).cars.length, 0, 'new target needs confirmation');
assert.strictEqual(send(450, 450, obj(1, 22)).cars[0].x, 23, 'new ID has no trajectory from the old ID');
assert.strictEqual(send(500, 500, obj(1, 21), obj(22, 38, 'FOLLOWING')).cars.length, 0);
assert.strictEqual(send(550, 550, obj(22, 37, 1), obj(1, 20)).cars[0].x, 38, 'explicit target wins');
assert.strictEqual(t.view(false).cars[0].id, 22);
assert.strictEqual(send(600, 600, obj(1, 20, 1), obj(22, 36, 1)).cars.length, 0, 'ambiguous target');
assert.strictEqual(send(650, 650, obj(22, 33)).cars.length, 0);
assert.strictEqual(send(700, 700, obj(22, 32)).cars.length, 1);
assert.strictEqual(send(750, 750, obj(22, 31, 0, 5)).cars.length, 0, 'changed class needs confirmation');
assert.strictEqual(send(800, 800, obj(22, 30, 0, 5)).cars[0].kind, 'van');
assert.strictEqual(send(850, 850).cars.length, 0, 'gone means gone, including during fade-in');
assert.strictEqual(t.counts.losses, 2);
assert.strictEqual(t.counts.switches, 3);
assert.strictEqual(send(900, 900, obj(5, 23)).cars.length, 0);
assert.strictEqual(send(950, 950).cars.length, 0);
assert(!send(1000, 1000, obj(18, 30, 'WARNING')));
assert.strictEqual(t.status, 'warning');
for (const state of [
    { lsaState: { laneMarkingDisplayLeft: 3 } },
    { lsaState: { laneMarkingDisplayRight: 'VISIBLE_WARNING_LANE_DEPARTURE' } },
    { accState: { accState: 3 } }, { accState: { followingState: 'TAKE_OVER_REQUEST' } }
]) {
    const warning = scene(1010);
    Object.assign(warning.egoVehicle, state);
    t.push(warning);
    assert.strictEqual(t.status, 'warning');
    assert(!t.view(true));
}
assert.strictEqual(t.counts.cautions, 1, 'count warning episodes, not repeated broadcasts');
assert(!send(1050, 1050, obj(5, 23)));
assert(send(1100, 1100, obj(5, 22)));
assert(!send(1150, 1150, obj(5, 20), obj(5, 30)));
assert.strictEqual(t.status, 'invalid');
assert.strictEqual(t.counts.rejected, 1);
assert(!send(1200, 1200, obj(5, 20)));
assert(send(1250, 1250, obj(5, 20)));
const otherLane = scene(1300);
otherLane.lanes[0].laneId = otherLane.egoVehicle.laneId = otherLane.detectedObjects[0].laneId = 8;
now = 1300;
t.push(otherLane);
assert(!t.view(true), 'a new lane cannot interpolate from the previous one');
assert(!send(1350, 1350, obj(5, 20)));
assert(send(1400, 1599, obj(5, 18)));
now = 1699;
assert(t.view(true));
now = 1700;
assert(!t.view(true), '199 ms of transport delay consumed 199 ms of the 300 ms lease');
assert(!send(1450, 1753, obj(5, 23)));
assert(!send(1500, 1801, obj(5, 22)), 'an expired backlog cannot requalify itself by arriving in a burst');
// A fresh frame continuing the stamps resumes the held road at once;
// its vehicle starts a new history and fades in from zero.
const resumed = send(1850, 1851, obj(5, 22));
assert(resumed && resumed.cars.length && resumed.cars.every((o) => o.alpha < .01));
assert(send(1900, 1901, obj(5, 21)));
now = 2201;
assert(!t.view(true));
assert(!send(1900, 2202, obj(5, 20)), 'duplicate is still stale after timeout');
assert(send(2250, 2251, obj(5, 23)).cars.every((o) => o.alpha < .01));
assert(send(2300, 2301, obj(5, 22)));
t.enable(false);
t.enable(true);
assert(!send(1700, 1701, obj(5, 22)));
assert(send(1750, 1751, obj(5, 21)));
assert(!send(50, 1800, obj(5, 28)));
assert(t.counts.jumps === 1);
assert(send(100, 1850, obj(5, 27)));
assert.strictEqual(send(100, 2100, obj(5, 9)).cars[0].x, 27, 'duplicate cannot change or renew a pose');
assert(!send(100, 2150, obj(5, 8)));
assert(!send(1150, 2200), "past HOLD_MS a new history starts");
for (let i = 1; i <= 21; i++) {
    const road = send(1150 + 50 * i, 2200 + 50 * i, obj(25, 24));
    assert.strictEqual(road.alpha, Math.min(1, i / 20));
    if (i > 1) assert.strictEqual(road.cars[0].alpha, Math.min(1, (i - 1) / 10));
}
for (const state of [0, 2, 'DO_NOT_DISPLAY', 'DISPLAY_REDUCED']) {
    t.push({ displayState: state });
    assert(!t.view(true));
}
t.enable(false);
assert(!send(3000, 4000, obj(25, 20)));
console.log('PASS advancing clocks, delayed bursts, timing limits, slew, IDs, confirmed targets, immediate withdrawals');

const art = new Art030(), panel = { kind: 'single', dist: '300', unit: 'm' };
assert(art.vehicles, 'the shipped atlas must match its digest');
for (const file of [__filename, __filename + '.missing']) {
    const partial = new Art030(null, file);
    assert.strictEqual(partial.vehicles, null);
    assert(partial.marker().equals(art.marker()));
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

// A burst of queued samples after expiry must not flash the road.
const live = new Traffic030(() => now);
live.enable(true);
function show(stamp, arrival) {
    now = arrival;
    live.push(scene(stamp));
    return live.view(false,true);
}
assert(!show(0,0));
assert(show(80,80));
now=380;
assert(!live.view(true,true));
// Within HOLD_MS a burst that is still inside its lease resumes the same
// road; a backlog past its lease never draws, and its vehicles restart.
const back = show(400,600);
assert(back && live.view(true,true).cars.every((o) => o.alpha <= .4), "the vehicle restarts its fade");
assert(show(480,601) && show(560,602));
for (let s=640;s<=1040;s+=80) assert(show(s,s));
now=1340; assert(!live.view(true,true), 'lease still applies after a resume');
// Past HOLD_MS the old clear and the continuity gate apply unchanged.
assert(!show(2400,2400));
for (let s=2480;s<=2880;s+=80) assert(!show(s,s));
assert(show(2960,2960));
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
