// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// What the first turn needs is there before it, an unchanged picture is
// neither compared nor sent again, and the recording's two own records:
// the turn shown and what the app costs.
const assert = require('assert');
const { harness } = require('./harness');
const { LANES } = require('./fixture');
const G65 = require('../package/javascript/g65030');
const Bake = require('../tools/bake-ccp');
const R = require('../package/javascript/roadrecord030');
const { Load030, MINUTE_MS } = require('../package/javascript/load030');
const { ClusterRender } = require('../package/javascript/cluster_render_client');
const { Overlay } = require('../package/javascript/overlay030');
const { geoSummary } = require('../tools/replay-road');

const formed = (r) => { assert.ok(r.length <= R.GEO_BYTES && /^[1-9](,(0|-?[1-9]\d{0,5})){1,23}$/.test(r), r); return r; };

// The baked own-lane arrow is what the outline gives.
{
    const { Canvas } = require('../package/javascript/kit/canvas');
    const counts = Bake.coverage(), n = Bake.W * Bake.H, cv = new Canvas(Bake.W, Bake.H);
    for (let i = 0; i < n; i++) {
        if (counts[i]) cv._blend(i % Bake.W, Math.floor(i / Bake.W), G65.C.ccpFill, counts[i] / 64);
        if (counts[n + i]) cv._blend(i % Bake.W, Math.floor(i / Bake.W), G65.C.ccpOutline, counts[n + i] / 64);
    }
    assert.ok(G65.bytes(cv).equals(G65.bytes(G65.ccpArrow())), 'tools/bake-ccp.js and DART in g65030.js');
}

// A picture goes into its cell once, a new one at once; a new connection
// starts over.
{
    const c = new ClusterRender('t', '/nowhere');
    Object.assign(c, { lease: 1, _write() {}, blocked: false, g65: true, g65Frame: true, _send() {} });
    let patches = 0;
    const patch = c.patch;
    c.patch = function () { patches++; return patch.apply(this, arguments); };
    const over = new Overlay(c, { warn(m) { throw new Error(m); } });
    const art = new (require('../package/javascript/art030').Art030)();
    const m = { kind: 'turn', dir: 'RIGHT', dist: '300', unit: 'm', road: 'A' }, picture = (dist) => art.panels(Object.assign({}, m, { dist }), true, null).first;
    const row = G65.lanePicture(art, { lanes: [{ hi: true, follow: 'RIGHT', follows: ['RIGHT'], others: [] }], rec: 0 });
    const show = (first, now) => over.turn({ key: 'a', first, then: null, second: null, row, lanes: null }, now, true, false);
    const a = picture('300'), b = picture('290');
    show(a, 0);
    const made = patches;
    for (let i = 1; i < 10; i++) show(a, i * 50);
    assert.strictEqual(patches, made, 'the same pictures are not compared again');
    show(b, 500);
    assert.strictEqual(patches, made + 1, 'a new distance is');
    const cell = over.first.slots[over.first.next ? over.first.next.to : over.first.cur].cell, sheet = c.layers.get(over.sheet), px = G65.bytes(b);
    for (let y = 0; y < cell.h; y++) {
        const at = ((cell.y + y) * sheet.opts.w + cell.x) * 4;
        assert.ok(sheet.image.slice(at, at + cell.w * 4).equals(px.slice(y * cell.w * 4, (y + 1) * cell.w * 4)), 'row ' + y);
    }
    show(a, 550);
    assert.strictEqual(patches, made + 2, 'and one from before');
    over.reset();
    show(a, 600);
    assert.ok(patches > made + 2, 'a new connection has none of them');
}

// The load: means, the longest, the parts, and a reset each minute.
{
    let now = 0, sent = 0, cpu = 0;
    const came = { 'de.bmw.infotainment.navigation.sichtabsicht.SichtAbsicht': 70, 'de.bmw.x.Unlisted': 4 };
    const host = { cpuUsage: (from) => (from ? { user: cpu - from.user, system: 0 } : { user: cpu, system: 0 }), memoryUsage: () => ({ rss: 70 * 1048576, heapUsed: 20 * 1048576 }) };
    const l = new Load030(() => now, () => sent, host, () => came), tick = (a, b, c, d, road) => {
        l.begin(); cpu += 1000;
        for (const ms of [a, b, c]) { now += ms; l.mark(); }
        now += d;
        l.end(road);
        now += 50 - a - b - c - d;
    };
    for (let i = 0; i < 1199; i++) tick(1, .5, .25, .25, true);
    tick(1, 30, 5, 2, false);
    l.late(10); l.late(40);
    sent += 600000; cpu += 18e5;
    came['de.bmw.infotainment.navigation.sichtabsicht.SichtAbsicht'] += 1000; came['de.bmw.x.Unlisted'] += 5; came['de.bmw.environmentalmodel.Lanes'] = 7;
    now = MINUTE_MS;
    const v = R.decodeGeo(formed(l.take(now))).values;
    assert.deepStrictEqual(v, { source: 5, seconds: 60, ticks: 1200, road: 1199, cpu: 50, mean: 2030, over5: 1, over20: 1, over50: 0, worst: 380,
        decide: 1000, turn: 525, scene: 254, rest: 251, decideWorst: 10, turnWorst: 300, sceneWorst: 50, restWorst: 20,
        late: 40, lates: 1, sent: 10000, rss: 70, heap: 20 });
    // The messages of that minute, by where they came from, after it.
    const m = R.decodeGeo((assert.strictEqual(l.take(now + 199), null, 'not within the renderer\'s 140 ms'), formed(l.take(now + 200))));
    assert.strictEqual(m.name, 'messages');
    assert.deepStrictEqual(Object.keys(m.values).filter((k) => m.values[k]).map((k) => [k, m.values[k]]),
        [['source', 13], ['seconds', 60], ['all', 1012], ['tickCpu', 20], ['scene', 1000], ['seen', 7]]);
    assert.strictEqual(l.take(now + 300), null, 'the next in a minute');
    l.mark(); l.end(true);
    assert.strictEqual(l.ticks, 0, 'a tick whose start it did not see does not count');
    // Whatever happens, the renderer takes the record.
    now += 100; l.begin(); now += 1e7; l.end(true); l.late(1e9); sent += 1e12; cpu += 1e15;
    host.memoryUsage = () => ({ rss: 1e15, heapUsed: 1e15 });
    for (const k of ['sums', 'peaks']) l[k].fill(1e12);
    came['de.bmw.environmentalmodel.Lanes'] = 1e12; l.inTicks = 1e15;
    l.over.fill(1e9); l.ticks = 1e5; l.road = 1e9; l.total = 1e15;
    formed(l.take(now)); formed(l.take(now + 200));
}

// The turn as shown.
{
    let now = 0, p = null;
    const t = new R.ShownTurn(() => now, () => p), at = (ms) => { now = ms; const r = t.next(now); return r && R.decodeGeo(formed(r)).values; };
    assert.strictEqual(at(0), null);
    p = { turn: null, metres: null };
    assert.deepStrictEqual([at(0).state, at(1000)], [0, null]);
    p = { calculating: true, turn: { kind: 'calculating', beat: 0 }, metres: null };
    assert.strictEqual(at(1500).state, 2);
    p.turn = { kind: 'calculating', beat: 1 };
    assert.strictEqual(at(2000), null, 'the dots do not count');
    p = { metres: 320.4, turn: { kind: 'turn', dir: 'RIGHT', uid: 7, phase: 'ANNOUNCEMENT', road: 'Secret Street', side: null, exit: null, exitAngle: null,
        then: { kind: 'roundabout', dir: null, gap: 150.2, road: 'Hidden Way' },
        lanes: { rec: 1, ccp: 0, bar: .5, lanes: [{ follow: 'STRAIGHT_ON', follows: ['STRAIGHT_ON'], others: ['LEFT'] },
            { hi: true, follow: 'RIGHT', follows: ['RIGHT'], others: ['STRAIGHT_ON'] }, { follow: 'NONE', others: [], info: 'BLOCKED' }] } } };
    const first = at(2500);
    assert.deepStrictEqual(first, { source: 4, state: 1, step: 2, kind: 0, dir: 6, metres: 320, phase: 2, exit: -1, exitAngle: 999, side: -1,
        thenKind: 4, thenDir: -1, gap: 150, lanes: 3, recommended: 1, own: 0, bar: 50, lane1: 2, lane2: 160, lane3: 299, lane4: -1, lane5: -1, lane6: -1 });
    p.metres = 300;
    assert.strictEqual(at(3500), null, 'the distance alone waits');
    assert.deepStrictEqual([at(4500).metres, at(4600)], [300, null]);
    p.turn = Object.assign({}, p.turn, { uid: 8, dir: 'LEFT' });
    const next = at(5000);
    assert.deepStrictEqual([next.step, next.dir], [3, 2], 'a new one at once');
    p.turn = Object.assign({}, p.turn, { kind: 'roundabout', exit: 99, exitAngle: -1e9, side: 'right', dir: 'HARD_RIGHT', then: { kind: 'transport', dir: 'CAR_TRAIN', gap: 1e9 },
        lanes: { rec: 98, ccp: 97, bar: 7, lanes: Array(120).fill({ hi: true, info: 'BLOCKED', follow: 'UTURN_RIGHT', others: ['HARD_RIGHT'] }) } });
    p.metres = 1e12;
    t.step = 998;
    assert.strictEqual(at(6000).step, 999, 'the longest still fits');
    const s = geoSummary(['9,4,1,1,0,6,300,2,-1,999,-1,-1,-1,-1,0,-1,-1,-1,-1,-1,-1,-1,-1,-1', '9,4,1,1,0,6,200,2,-1,999,-1,-1,-1,-1,0,-1,-1,-1,-1,-1,-1,-1,-1,-1',
        '9,4,1,2,4,0,200,2,2,999,1,-1,-1,-1,0,-1,-1,-1,-1,-1,-1,-1,-1,-1', '9,5,60,1200,1199,50,2030,1,1,0,380,1000,525,254,251,10,300,50,20,40,1,10000,70,20']);
    assert.deepStrictEqual([s.malformed, s.records, s.route], [0, 4, { records: 3, turns: 2, kinds: { 0: 1, 4: 1 } }]);
    assert.deepStrictEqual(s.load, { minutes: 1, cpu: 50, mean: 2030, worst: 38, part: 'turn', over50: 0, late: 40, sent: 10000, rss: 70 });
}

// The whole HUD: the first turn finds its pictures made, a step a turn of
// the event loop; the turn's records only while the road is recorded, the
// app's cost always.
// The processor group, as the unit's kernel says it (cgroup v1).
{
    const { group } = require('../package/javascript/load030');
    const files = { '/proc/self/cgroup': '7:memory:/x\n4:cpuacct,cpu:/oap.slice/oap-normal.slice/app\n1:name=systemd:/y\n', '/sys/fs/cgroup/cpu/oap.slice/oap-normal.slice/app/cpu.shares': '1024\n' };
    const read = (f) => { if (!(f in files)) throw new Error('ENOENT'); return files[f]; };
    assert.strictEqual(group(read), '/oap.slice/oap-normal.slice/app, cpu.shares 1024');
    assert.strictEqual(group((f) => (f[1] === 'p' ? files['/proc/self/cgroup'] : read('none'))), '/oap.slice/oap-normal.slice/app, cpu.shares ?');
    assert.strictEqual(group(() => { throw new Error('no'); }), 'not known');
}
(async () => {
    const h = harness({ projection: true, navDirections: 'route', roadView: true, recordRoad: true, lanes: true }), hud = h.hud;
    hud.sources.now = hud.sources.traffic.now = hud.sources.view030.now = () => h.clock.now;
    const made = [], own = { panelCanvas: G65.panelCanvas, ccpArrow: G65.ccpArrow };
    G65.panelCanvas = (k) => { made.push(k); return own.panelCanvas(k); };
    G65.ccpArrow = () => { made.push('arrow'); return own.ccpArrow(); };
    h.tick();
    assert.deepStrictEqual(made, [], 'not within the tick');
    const loop = () => new Promise((ok) => setImmediate(ok)), counts = [];
    for (let i = 0; i < 8; i++) { await loop(); counts.push(made.length); }
    assert.deepStrictEqual(made, [1, .75, 'arrow']);
    assert.ok(counts.every((n, i) => n - (i ? counts[i - 1] : 0) <= 1), 'one a turn: ' + counts);
    h.tick();
    await loop();
    assert.strictEqual(made.length, 3, 'once');
    Object.assign(G65, own);
    // Both need a renderer that takes them.
    assert.strictEqual(hud.load, null);
    hud.client.geo16 = true;
    h.nav.show = { kind: 'turn', dir: 'RIGHT', uid: 5, routeEpoch: 1, src: 'events', dist: '300', unit: 'm', road: 'Secret' };
    const seen = [];
    let logged = -Infinity;
    hud.client.heartbeat = (q, s, m, r, c, fields) => {
        // As the renderer: one within 140 ms of the last is dropped (server.cpp kGeoMs).
        if (!fields.geo16 || h.clock.now - logged < 140) return;
        logged = h.clock.now;
        seen.push(fields.geo16);
    };
    for (let i = 0; i < 1300; i++) h.tick();
    const got = seen.map((r) => R.decodeGeo(formed(r)));
    assert.ok(got.every(Boolean));
    const turns = got.filter((d) => d.name === 'turn shown'), load = got.filter((d) => d.name === 'load');
    assert.ok(turns.length >= 25 && turns.length <= 40, String(turns.length));
    assert.deepStrictEqual([turns[0].values.state, turns[0].values.dir, turns[0].values.metres], [1, 6, 300]);
    assert.strictEqual(load.length, 1);
    assert.ok(load[0].values.ticks > 1100, JSON.stringify(load[0].values));
    h.ctx.settings.set('recordRoad', false);
    h.tick();
    seen.length = 0;
    for (let i = 0; i < 2600; i++) h.tick();
    // The app's cost alone, a record a minute.
    const quiet = seen.map((r) => R.decodeGeo(formed(r)).name);
    assert.ok(quiet.length >= 2 && quiet.length <= 6 && quiet.length % 2 === 0 && quiet.every((n, i) => n === ['load', 'messages'][i % 2]), quiet.join());
    hud.stop();
    h.ctx.cleanup();
    console.log('PASS warm-up, pictures sent once, the turn and load records');
})().catch((e) => { console.error(e); process.exit(1); });
