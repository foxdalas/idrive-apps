// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Hand-built values of the types in the 030 catalogue. These fixtures never
// ship with the application and are not an observation of a BMW event.
const assert = require('assert');
const { Cameras030, cameraQuery, cameraPanel, Tracker } = require('../package/javascript/nav');
const { Traffic030, sceneFrame } = require('../package/javascript/traffic030');
const { Canvas } = require('../package/javascript/kit/canvas');
const { Art030, bytes } = require('../package/javascript/art030');
const { context, layout } = require('../package/javascript/context030');

function camera(kind, dist, unit, extra) {
    return { [kind]: Object.assign({ unreliable: false, uid: 51, isInsideEvent: false,
        formattedDistance: { distance: dist, unit }, distanceToDestination: 7500 }, extra) };
}
function reply(...events) { return { GuidanceEventListError: 0, viewContent: [{ eventsInView: events }] }; }
function scene(ms) {
    return { sourceTimeStamp: { seconds: 17 + Math.floor(ms / 1000), nanoSeconds: (ms % 1000) * 1e6 }, displayState: 1,
        egoVehicle: { laneId: 7, positionY: .1 }, lanes: [{ laneId: 7, available: true, centerY: 0, width: 3.6 }],
        detectedObjects: [{ objectId: 25, classification: 'CAR_WITHOUT_TRAILER', laneId: 7,
            positionX: 24, positionY: .2, length: 4.5, width: 1.8, height: 1.5, highlighting: 'NONE' }] };
}
function cameras() {
    const view = cameraQuery().viewConfigs[0].viewport;
    assert.deepStrictEqual(view.includedTypes, ['INCLUDE_SPEED_CAMERA']);
    assert.strictEqual(view.startPoint.anchorPoint.standardReferencePoint, 'CCP');
    const one = camera('speedCamera', '400', 'METER'), sec = camera('speedSectionCamera', '0,2', 'KM');
    const inside = camera('speedSectionCamera', '', 'NONE', { isInsideEvent: true, averageSpeed: 123 });
    assert.deepStrictEqual(cameraPanel(reply(one)).panel, { kind: 'single', dist: '400', unit: 'm' });
    assert.deepStrictEqual(cameraPanel(reply(one, sec)).panel, { kind: 'section', dist: '0,2', unit: 'km' });
    assert.deepStrictEqual(cameraPanel(reply(sec, one, inside)).panel, { kind: 'inside' });
    assert.strictEqual(cameraPanel(reply(camera('speedCamera', '½', 3))).panel.unit, 'mi');
    assert.strictEqual(cameraPanel(reply(camera('speedCamera', '1 000', 4))).status, 'single');
    assert.strictEqual(cameraPanel(reply(camera('speedCamera', '1', 1))).status, 'single');
    assert.strictEqual(cameraPanel(reply(camera('speedCamera', '900', 5))).status, 'single');
    for (const bad of [camera('speedLimitAssist', '90', 'KM'), camera('speedLimit', '30', 4),
        camera('schoolZone', '40', 4), camera('speedCamera', '50', 0), camera('speedCamera', '5 km', 4),
        camera('speedCamera', '1001', 4), camera('speedCamera', '-5', 4), camera('speedCamera', '1', 3),
        camera('speedCamera', '123x', 4), camera('speedCamera', '100', 4, { unreliable: true }),
        camera('speedCamera', '100', 4, { unreliable: null }), camera('speedCamera', '', 4, { distanceToDestination: 50 }),
        camera('speedSectionCamera', '500', 4, { isInsideEvent: 0 }), Object.assign({}, one, sec), null, []])
        assert(!cameraPanel(reply(bad)).panel);
    for (const bad of [null, 0, {}, { viewContent: [{}] }, Object.assign(reply(one), { GuidanceEventListError: 2 })])
        assert.strictEqual(cameraPanel(bad).status, 'error');
    const t = Tracker();
    let enabled = false;
    const c = new Cameras030(() => enabled, t.session);
    assert(!c.request(0)); enabled = true; assert(!c.request(0)); c.permission(false); assert(!c.request(0));
    c.permission(true); c.accept(c.request(100), reply(one), 120);
    assert(c.view(2599)); assert(!c.view(2600)); assert.strictEqual(c.status, 'stale');
    let ticket = c.request(1900);
    t.field('guidance', 'guidanceState', 'ACTIVE', 1901);
    c.accept(ticket, reply(one), 1902); assert(!c.view(1903));
    c.accept(c.request(2000), reply(one), 2001); assert(c.view(2001));
    t.field('guidance', 'guidingProvider', 'CAR_PLAY', 2002); assert(!c.view(2003));
    ticket = c.request(2100); enabled = false; c.view(2120); enabled = true;
    c.accept(ticket, reply(one), 2150); assert(!c.view(2150));
    c.accept(c.request(2200), reply(one), 2202); c.permission(false); assert(!c.view(2203));
    c.permission(true); c.accept(c.request(2300), reply(one), 2299); assert(!c.view(2300));
    c.accept(c.request(2400), reply(one), 4900); assert(!c.view(4900));
    c.accept(c.request(5400), reply(inside), 5410); assert(c.view(5420));
    c.accept(c.request(6400), reply(), 6410); assert(!c.view(6411));
    // Failed queries: retry on the next poll, then after 2 s, then every 5 s.
    c.accept(c.request(7400), null, 7430); assert.strictEqual(c.status, 'error'); assert(c.request(7430));
    c.accept(c.request(7500), {}, 7550); assert(!c.request(9549)); assert(c.request(9550));
    c.accept(c.request(9600), null, 9650); assert(!c.request(14649)); assert(c.request(14650));
    c.accept(c.request(14700), null, 14750); assert(!c.request(19749));
    c.accept(c.request(19800), reply(one), 19810); assert(c.view(19810)); assert(c.request(19811));
    // A timeout keeps the confirmed panel until its own expiry, without restarting it.
    c.accept(c.request(20800), null, 21150); assert(c.view(21150)); assert.strictEqual(c.status, 'single');
    assert(c.request(21150)); assert(c.view(22299)); assert(!c.view(22300)); assert.strictEqual(c.status, 'stale');
    // An explicit empty reply clears the panel at once, even within its TTL.
    c.accept(c.request(23000), reply(one), 23010); c.accept(c.request(24000), reply(), 24010); assert(!c.view(24010));
    assert.strictEqual(c.status, 'empty');
    console.log('PASS BMW events: separate view, camera, section, inside, units, invalid panels, resets, hold through a timeout and retry');
}
function roads() {
    const first = scene(0);
    for (const v of [null, { displayState: undefined }, { displayState: 2 }, { displayState: 'DISPLAY_REDUCED' }, { displayState: 0 },
        { displayState: 'DO_NOT_DISPLAY' }, { displayState: 3 }, { sourceTimeStamp: {} }, { lanes: {} },
        { lanes: first.lanes.concat(first.lanes) }, { detectedObjects: [{}] }, { detectedObjects: Array(257).fill(null) }])
        assert(!sceneFrame(v && Object.assign(scene(0), v)).road);
    for (const changed of [{ available: false }, { laneId: 8 }, { width: 0 }, { width: NaN }]) {
        const s = scene(100); Object.assign(s.lanes[0], changed); assert(!sceneFrame(s).road);
    }
    for (const positionY of [.6, -.6, NaN, undefined]) {
        const s = scene(100); s.egoVehicle.positionY = positionY; assert(!sceneFrame(s).road);
    }
    for (const changed of [{ highlighting: 2 }, { highlighting: 'WARNING' }, { highlighting: 3 }]) {
        const s = scene(100); Object.assign(s.detectedObjects[0], changed); assert(!sceneFrame(s).road);
    }
    for (const changed of [{ laneId: 4 }, { positionX: -4 }, { positionX: 200 }, { positionY: 3 }, { length: 0 }, { positionY: NaN }, { positionX: Infinity },
        { classification: 'UNKNOWN' }, { classification: 'CYCLIST' }, { classification: 255 }, { classification: 200 }]) {
        const s = scene(100); Object.assign(s.detectedObjects[0], changed);
        assert.strictEqual(sceneFrame(s).road.cars.length, 0);
    }
    const s = scene(100);
    s.detectedObjects.push(Object.assign({}, s.detectedObjects[0], { objectId: 47, positionX: 12, classification: 6 }));
    assert.deepStrictEqual(sceneFrame(s).road.cars.map((o) => o.kind), ['large', 'car']);
    let now = 0;
    const t = new Traffic030(() => now, { playout: 100 });
    t.push(first); assert(!t.view()); t.enable(true); t.push(first); assert(!t.view());
    now = 70; t.push({ scene: scene(70) }); assert(t.view());
    now = 360; t.push(scene(70)); assert(t.view());
    // Dry past DRY_MS: the vehicles are gone, the last lanes stay.
    now = 380; assert.strictEqual(t.view().cars.length, 0); assert.strictEqual(t.status, 'stale');
    // A frame continuing the stamps within the hold resumes without a gap.
    now = 390; t.push(scene(380)); assert(t.view());
    now = 450; t.push(scene(450)); assert(t.view());
    now = 460; t.push(scene(30)); assert(!t.view());
    now = 500; t.push(scene(9999)); assert(!t.view());
    now = 550; t.push(scene(10049)); assert(t.view());
    t.push({ displayState: 2 }); assert(!t.view());
    t.enable(false); assert.strictEqual(t.status, 'off');
    console.log('PASS traffic: display state, matching lane, confirmed classes, warnings, duplicate/stale/restarted stream');
}
function ink() {
    const art = new Art030();
    const line = (txt) => {
        const cv = new Canvas(190, 45);
        art.line(cv, txt, 2, 30, 185);
        return bytes(cv);
    };
    const levels = (text) => {
        const p = line(text), y = [];
        for (let i = 3; i < p.length; i += 4) if (p[i]) y.push(Math.floor(i / (190 * 4)));
        return [Math.min(...y), Math.max(...y)];
    };
    assert.deepStrictEqual(levels('F'), [12, 29]);
    assert.deepStrictEqual(levels('m'), [17, 29]);
    assert.deepStrictEqual(levels('g'), [17, 34]);
    assert.deepStrictEqual(levels('.'), [26, 29]);
    assert(line('Via Júlia').equals(line('Via Ju\u0301lia')));
    assert(line('Москва').some(Boolean));
    const blank = new Canvas(80, 45);
    assert.strictEqual(art.distance(blank, '123456789', 'km', 2, 30, 78), 0);
    assert(!blank.d.some(Boolean));
    const road = sceneFrame(scene(0)).road;
    const images = ['single', 'section', 'inside'].map((kind) =>
        context(art, layout(road, { kind, dist: '350', unit: 'm' })));
    assert(images.every((p) => p.length === 224 * 80 * 4 && p.some(Boolean)));
    assert(!images[0].equals(images[1]) && !images[1].equals(images[2]));
    console.log('PASS native glyph baselines, accents, Cyrillic, complete distances and three distinct camera graphics');
}
if (require.main === module) { cameras(); roads(); ink(); }
module.exports = { camera, reply, scene };
