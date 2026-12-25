// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Camera query diagnostics, drawing nothing new: the raw element count of
// each event list reply (logged when it changes), and once per route a
// camera query that also asks for unreliable events (ENABLE_UNRELIABLE,
// flag 4) and alerts (INCLUDE_ALERTS, 16). Cameras are still filtered on
// our side.
const assert = require('assert');
const Nav = require('../package/javascript/nav');

const cam = (unreliable, distance) => ({ speedCamera: { unreliable, isInsideEvent: false, formattedDistance: { distance, unit: 4 } } });
const reply = (events) => ({ GuidanceEventListError: 'NO_ERROR', viewContent: [{ eventsInView: events }] });

// The query.
{
    const q = Nav.probeQuery(true).viewConfigs[0];
    assert.deepStrictEqual(q.options, ['ENABLE_UNRELIABLE']);
    assert.deepStrictEqual(q.viewport.includedTypes, ['INCLUDE_SPEED_CAMERA', 'INCLUDE_ALERTS']);
    assert.deepStrictEqual(Nav.probeQuery(false).viewConfigs[0].viewport.includedTypes, ['INCLUDE_SPEED_CAMERA']);
    assert.deepStrictEqual(Nav.cameraQuery().viewConfigs[0].options, [], 'the regular query is unchanged');
}
// The description: counts and kinds, our filter applied.
assert.strictEqual(Nav.describeProbe(reply([cam(true, '300'), cam(false, '500'), { alert: { id: 1 } }, {}])),
    '4 elements: alert 1, speedCamera 2, unknown 1; unreliable 1; camera panel single');
assert.strictEqual(Nav.describeProbe(reply([cam(true, '300')])), '1 elements: speedCamera 1; unreliable 1; camera panel none');
assert.strictEqual(Nav.describeProbe({ GuidanceEventListError: 'INVALID_VIEW_PARAMS' }), 'error INVALID_VIEW_PARAMS');
assert.strictEqual(Nav.describeProbe(null), 'error no reply');
// Counts: only changes.
{
    const c = new Nav.ReplyCounts();
    assert.strictEqual(c.see('cameras', reply([])), 'event list cameras: 0 elements');
    assert.strictEqual(c.see('cameras', reply([])), null);
    assert.strictEqual(c.see('manoeuvres', reply([])), 'event list manoeuvres: 0 elements', 'per query');
    assert.strictEqual(c.see('cameras', reply([cam(false, '400'), cam(true, '100')])), 'event list cameras: 2 elements');
    assert.strictEqual(c.see('cameras', null), 'event list cameras: error no reply');
}

// In the probe loop.
async function drive(firstProbe, probeReply) {
    const cameras = new Nav.Cameras030(() => true, () => 'route');
    cameras.permission(true);
    const calls = [], notes = [];
    let time = 0, ask;
    const signals = {
        watch: async () => ({ shutdown() {} }),
        proxy: async () => ({}),
        async call(p, method, query, ms) {
            calls.push({ ms, query: query.viewConfigs[0] });
            time += 40;
            if (ms === 900) return reply([]);
            if (query.viewConfigs[0].options.length && firstProbe && calls.filter((c) => c.query.options.length).length === 1)
                return firstProbe;
            if (query.viewConfigs[0].options.length && probeReply) return probeReply();
            return reply([cam(true, '200')].concat(query.viewConfigs[0].options.length ? [cam(true, '300')] : []));
        },
    };
    const timer = global.setInterval, clock = process.hrtime;
    let probe;
    try {
        global.setInterval = (fn) => { ask = fn; return {}; };
        probe = Nav.probe({ signals }, (s) => notes.push(s), () => {}, { routing: () => true, cameras });
        global.setInterval = timer;
        process.hrtime = () => [Math.floor(time / 1000), (time % 1000) * 1e6];
        for (let t = 0; t < (probeReply ? 30000 : 5000); t += 1000) {
            time = t;
            ask();
            for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
            assert.strictEqual(cameras.view(time), null, 'an unreliable camera is never drawn');
        }
    } finally {
        process.hrtime = clock;
        global.setInterval = timer;
        if (probe) probe.stop();
    }
    return { calls: calls.filter((c) => c.ms === 350), notes };
}
// A BMW pop-up on the HUD: the car warns of the camera itself, so one it
// calls unreliable is drawn while the pop-up stands, and only then. The
// first query of each pop-up asks for more, for the log.
async function popups(refuse) {
    const cameras = new Nav.Cameras030(() => true, () => 'route');
    cameras.permission(true);
    const calls = [], found = [], shown = [];
    let time = 0, ask, up = 0;
    const signals = { watch: async () => ({ shutdown() {} }), proxy: async () => ({}),
        async call(p, method, query, ms) {
            time += 40;
            if (ms === 900) return reply([]);
            const v = query.viewConfigs[0];
            calls.push(v);
            if (refuse && v.viewport.includedTypes.length > 2) return { GuidanceEventListError: 'INVALID_VIEW_PARAMS' };
            return reply(v.options.length ? [cam(true, '400'), { trafficEvent: {} }, { speedLimitAssist: {} }] : []);
        } };
    const timer = global.setInterval, clock = process.hrtime;
    let probe;
    try {
        global.setInterval = (fn) => { ask = fn; return {}; };
        probe = Nav.probe({ signals }, () => {}, () => {}, { routing: () => true, cameras, popup: () => up, found: (n) => found.push(n) });
        global.setInterval = timer;
        process.hrtime = () => [Math.floor(time / 1000), (time % 1000) * 1e6];
        for (let t = 0; t < 12000; t += 1000) {
            time = t;
            up = t >= 3000 && t < 6000 ? 1 : t >= 9000 ? 2 : 0;
            ask();
            for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
            const c = cameras.view(time);
            shown.push(c ? c.dist : '-');
        }
    } finally {
        process.hrtime = clock;
        global.setInterval = timer;
        if (probe) probe.stop();
    }
    return { calls, found, shown: shown.join(' ') };
}
async function run() {
    const p = await popups(false);
    assert.strictEqual(p.shown, '- - - 400 400 400 - - - 400 400 400', 'with the pop-up, gone with it');
    assert.deepStrictEqual(p.found, [[0, 3, 1, 0, 1, 1, 1, 0, 400], [0, 3, 1, 0, 1, 1, 1, 0, 400]], 'one line a pop-up');
    assert.deepStrictEqual(p.calls.slice(3, 6).map((v) => [v.options.join(), v.viewport.includedTypes.length]),
        [['ENABLE_UNRELIABLE', 4], ['ENABLE_UNRELIABLE', 1], ['ENABLE_UNRELIABLE', 1]]);
    const no = await popups(true);
    assert.strictEqual(no.shown, '- - - - 400 400 - - - - 400 400', 'refused the wide one: the next asks for cameras alone');
    assert.deepStrictEqual(no.found[0], [2, 0, 0, 0, 0, 0, 0, 0, -1]);
    assert.deepStrictEqual(Nav.popupFound(null), [1, 0, 0, 0, 0, 0, 0, 0, -1]);
    const plain = await drive(null);
    assert.strictEqual(plain.calls.length, 5);
    assert.deepStrictEqual(plain.calls.map((c) => c.query.options.length), [1, 0, 0, 0, 0], 'once per route');
    assert(plain.calls[0].query.viewport.includedTypes.includes('INCLUDE_ALERTS'));
    assert.deepStrictEqual(plain.notes.filter((n) => /probe|event list/.test(n)), [
        'event list manoeuvres: 0 elements',
        'camera probe (unreliable, alerts): 2 elements: speedCamera 2; unreliable 2; camera panel none',
        'event list cameras: 1 elements'
    ]);
    // A rejected view: once more without alerts, then the regular query.
    const rejected = await drive({ GuidanceEventListError: 'INVALID_VIEW_PARAMS' });
    assert.deepStrictEqual(rejected.calls.map((c) => [c.query.options.length, c.query.viewport.includedTypes.length]),
        [[1, 2], [1, 1], [0, 1], [0, 1], [0, 1]]);
    assert(rejected.notes.includes('camera probe (unreliable, alerts): error INVALID_VIEW_PARAMS'));
    assert(rejected.notes.includes('camera probe (unreliable): 2 elements: speedCamera 2; unreliable 2; camera panel none'));
    // A timed-out probe is latched: normal queries resume at once.
    const timeout = await drive(null, () => { throw new Error('timeout'); });
    assert.strictEqual(timeout.calls.length, 30);
    assert.deepStrictEqual(timeout.calls.filter((c) => c.query.options.length).length, 1, 'one probe in 30 s');
    assert(timeout.notes.includes('camera probe (unreliable, alerts): error no reply'));
    // Its reply never reaches the panel, even with a reliable camera.
    const reliable = await drive(null, () => reply([cam(false, '300')]));
    assert(reliable.notes.includes('camera probe (unreliable, alerts): 1 elements: speedCamera 1; unreliable 0; camera panel single'));
    console.log('PASS camera probe once per route with unreliable events and alerts, reply counts on change, nothing drawn');
}
run().catch((e) => { console.error(e); process.exitCode = 1; });
