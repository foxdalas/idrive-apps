// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The dock row's numbers: shown only while the car says them now, in a unit
// it names; anything missing, old, repeated, invalid or contradicting is
// nothing. And no number of them in a log.
const assert = require('assert');
const { DockData030, LEASE, STALL_MS, SETTLE_MS } = require('../package/javascript/dockdata030');

const speed = (counter, value, unit) => ({ length: 1, counter, dataID: 1, cRC: 0, displayedValueSpeed: value, unitSpeed: unit === undefined ? 0 : unit });
const cruise = (counter, over, x, r) => Object.assign({ counter, invalidFlag: 0, activeFuncLongitudinal: 1, valueRequestedSpeed: 120,
    dispXCC: Object.assign({ dispXCCStatus: 1, driverTakeOverRequest: false }, x), dispSLD: { dispLIMStatus: 0, dispSLDStatus: 0 },
    dispRequestedSpeed: Object.assign({ dispRequestedSpeedStatus: 2, triggerVariableDisplayOfRequestedSpeed: false, unitOfRequestedSpeedValue: false }, r),
    StatusSLA: 0, DispHDC: 0 }, over);
const limit = (value, over) => Object.assign({ invalidFlag: 0, displaySymbolStyle: 0, displayNoPassingRestriction: 0,
    displaySpeedLimitSupplemental: 0, displaySpeedLimitUnit: 0, displaySpeedLimit: value, displaySpeedLimitWarning: 0 }, over);

function rig() {
    const lines = [], r = { now: 1000, n: 0, lines };
    r.d = new DockData030(() => r.now, { info: (l) => lines.push(l) });
    r.d.enable(true);
    r.h = r.d.handlers();
    // A round of messages every 50 ms, and what shows after it.
    r.run = (ms, s, c, l) => {
        let v = r.d.view();
        for (let t = 0; t < ms; t += 50) {
            r.now += 50;
            r.n++;
            if (s) r.h.speed(speed.apply(null, [r.n].concat(s)));
            if (c) r.h.cruise(cruise.apply(null, [r.n].concat(c)));
            if (l && !t) r.h.limit(l);
            v = r.d.view();
        }
        return v;
    };
    return r;
}
// All three, and what the row draws of them.
{
    const r = rig(), v = r.run(200, [87.4], [], limit(100));
    assert.deepStrictEqual([v.speed.value, v.speed.unit, v.cruise.state, v.cruise.value, v.cruise.icon, v.limit.value], [87, 'km/h', 'active', 120, 'acc', 100]);
    assert.deepStrictEqual(v.why, { speed: '', cruise: '', limit: '' });
    // The limit came once: it stands while its service's counter moves, and
    // no longer.
    assert.strictEqual(r.run(5000, [87], []).limit.value, 100);
    const w = r.run(LEASE.cruise, [87]);
    assert.deepStrictEqual([w.limit, w.cruise, w.why.limit, w.why.cruise], [null, null, 'no signal', 'no signal']);
    // Names in place of numbers.
    r.now += 50;
    r.h.speed(speed(++r.n, 50, 'UNIT_KMH'));
    assert.strictEqual(r.d.view().speed.value, 50);
}
// The first message is not trusted, a repeated counter renews nothing.
{
    const r = rig();
    r.h.speed(speed(5, 50));
    assert.strictEqual(r.d.view().speed, null);
    r.h.speed(speed(6, 51));
    assert.strictEqual(r.d.view().speed.value, 51);
    let v;
    for (let t = 0; t < LEASE.speed; t += 50) { r.now += 50; r.h.speed(speed(6, 99)); v = r.d.view(); }
    assert.deepStrictEqual([v.speed, v.why.speed], [null, 'no signal']);
}
// Not a speed, not a unit: at once.
for (const bad of [[NaN], [-1], [400], ['50'], [50, 2], [50, null], [undefined], [210, 1]]) {
    const r = rig();
    assert(r.run(200, [50]).speed);
    r.n++;
    r.h.speed(speed.apply(null, [r.n].concat(bad)));
    assert.deepStrictEqual([r.d.view().speed, r.d.view().why.speed], [null, 'not valid'], String(bad));
}
for (const bad of [null, undefined, 7, {}, { counter: -1, displayedValueSpeed: 5, unitSpeed: 0 }]) {
    const r = rig();
    r.run(200, [50]);
    r.h.speed(bad);
    assert.strictEqual(r.d.view().speed, null);
}
// The set speed: only of a function that is certain, and in a unit the
// displayed speed confirms.
{
    const of = (over, x, q) => rig().run(200, [50], [over, x, q]).cruise;
    assert.strictEqual(of({}, {}, { dispRequestedSpeedStatus: 0 }).state, 'none');
    assert.deepStrictEqual([of({ activeFuncLongitudinal: 0 }, {}, { dispRequestedSpeedStatus: 1 })].map((c) => [c.state, c.icon])[0], ['standby', 'acc']);
    const sld = of({ activeFuncLongitudinal: 3, dispSLD: { dispSLDStatus: 2 } }, { dispXCCStatus: 0 });
    assert.strictEqual(sld.icon, 'sld');
    assert.strictEqual(of({ StatusSLA: 2 }).auto, true);
    for (const [name, args] of [['invalid', [{ invalidFlag: 1 }]], ['an unknown function', [{}, { dispXCCStatus: 2 }]],
        ['hill descent', [{ activeFuncLongitudinal: 2 }]], ['active without a function', [{ activeFuncLongitudinal: 0 }]],
        ['ACC active but not shown', [{}, { dispXCCStatus: 0 }]], ['no number', [{ valueRequestedSpeed: 0 }]], ['too much', [{ valueRequestedSpeed: 1200 }]],
        ['mph beside km/h', [{}, {}, { unitOfRequestedSpeedValue: true }]], ['no unit', [{}, {}, { unitOfRequestedSpeedValue: 0 }]],
        ['a new state', [{}, {}, { dispRequestedSpeedStatus: 3 }]], ['nothing in it', [{ dispXCC: null }]]])
        assert.strictEqual(of.apply(null, args), null, name);
    const alone = rig().run(200, null, []);
    assert.deepStrictEqual([alone.cruise, alone.why.cruise], [null, 'unit not confirmed']);
}
// The limit: a plain sign of this road, in the speed's unit.
{
    const of = (value, over) => rig().run(200, [50], [], limit(value, over));
    assert.strictEqual(of(30).limit.value, 30);
    assert.strictEqual(of(50, { displaySpeedLimitSupplemental: 'ZONE' }).limit.value, 50);
    for (const none of [of(0), of(255), of(50, { displaySpeedLimitUnit: 2 })]) assert.deepStrictEqual([none.limit.none, none.why.limit], [true, '']);
    for (const [name, v] of [['in the rain', of(80, { displaySpeedLimitSupplemental: 2 })], ['at the exit', of(80, { displaySpeedLimitSupplemental: 6 })],
        ['unsure', of(80, { displaySymbolStyle: 1 })], ['a US sign', of(55, { displaySymbolStyle: 2 })], ['invalid', of(80, { invalidFlag: 1 })],
        ['other unit', of(30, { displaySpeedLimitUnit: 1 })], ['unknown unit', of(80, { displaySpeedLimitUnit: 9 })], ['no number', of('80')]])
        assert(v.limit === null && v.why.limit, name);
    // Its own unit is enough while there is no speed beside it.
    assert.strictEqual(rig().run(200, null, [], limit(80)).limit.value, 80);
}
// The number or an index of 5 km/h steps: 20 could be 100.
{
    const r = rig();
    assert.strictEqual(r.run(200, [50], [], limit(20)).limit, null);
    assert.strictEqual(r.run(200, [50], [], limit(50)).limit.value, 50);
    assert.strictEqual(r.run(200, [50], [], limit(20)).limit.value, 20, 'a real 50 has been seen');
    assert.strictEqual(r.run(200, [50], [], limit(16)).limit, null);
    assert.strictEqual(r.run(200, [50], [], limit(50)).limit, null, 'an index: none counts any more');
}
// A provider that goes, a subscription that ends, a stall of the app.
{
    const r = rig();
    r.run(200, [50], [], limit(50));
    r.d.clear('speed');
    assert.strictEqual(r.d.view().speed, null);
    r.d.clear(['cruise', 'limit']);
    assert.deepStrictEqual([r.d.view().cruise, r.d.view().limit], [null, null]);
    r.run(200, [50], [], limit(50));
    const old = r.h;
    r.d.enable(false);
    r.d.enable(true);
    old.speed(speed(900, 50));
    old.speed(speed(901, 50));
    assert.deepStrictEqual([r.d.view().speed, r.d.view().limit], [null, null]);
    r.h = r.d.handlers();
    assert(r.run(200, [50]).speed);
    r.now += STALL_MS + 50;
    for (let i = 0; i < 5; ++i) r.h.speed(speed(++r.n, 140));
    assert.deepStrictEqual([r.d.view().speed, r.d.view().why.speed], [null, 'checking'], 'a queue read after a stall is no news');
    assert(r.run(SETTLE_MS, [60]).speed);
}
// A few old messages said over and over: nothing of them stays.
for (const k of [2, 3, 4, 7]) {
    const r = rig();
    r.h.limit(limit(80));
    let v;
    for (let i = 0; i < 400; ++i) { r.now += 50; r.h.speed(speed(1 + i % k, 94)); r.h.cruise(cruise(1 + i % k)); v = r.d.view(); }
    assert.deepStrictEqual([v.speed, v.cruise, v.limit], [null, null, null], k + ' in turn');
}
// Nor with a silence between them: once they were new, never again.
{
    const r = rig();
    for (let i = 0; i < 8; ++i) {
        for (let j = 0; j < 22; ++j) { r.now += 50; r.d.view(); }
        for (const c of [1, 2]) { r.now += 50; r.h.speed(speed(c, 94)); r.h.cruise(cruise(c)); }
        const v = r.d.view();
        assert.deepStrictEqual([!!v.speed, !!v.cruise], [!i, !i], 'round ' + i);
    }
    // One that goes on after a silence is taken at its second message.
    r.now += 1100; r.h.speed(speed(30, 60)); r.now += 50; r.h.speed(speed(31, 61));
    assert.strictEqual(r.d.values.speed.value, 61);
}
// The car asks the driver to take over: the numbers stay as it says them.
{
    const r = rig(), v = r.run(200, [50], [{}, { driverTakeOverRequest: true }]);
    assert.deepStrictEqual([v.speed.value, v.cruise.value, v.cruise.state], [50, 120, 'active']);
}
// After a silence the sign is not lost, but it waits for its service.
{
    const r = rig();
    assert.strictEqual(r.run(300, [50], [], limit(80)).limit.value, 80);
    let v = r.run(LEASE.cruise, [60]);
    assert.deepStrictEqual([v.speed.value, v.cruise, v.limit], [60, null, null], 'no word of the service yet');
    let c = r.d.counters.cruise.c;
    for (const bad of [(n) => ({ counter: n }), (n) => cruise(n, { invalidFlag: 1 }), (n) => cruise(n, { StatusSLA: 255 }), () => null]) {
        r.h.cruise(bad(++c));
        assert.strictEqual(r.d.view().limit, null, 'not by a message that is not whole and valid');
    }
    for (let i = 0; i < 2; ++i) r.h.cruise(cruise(++c));
    assert.strictEqual(r.d.view().limit.value, 80);
    v = r.run(700, [60], []);
    assert.deepStrictEqual([v.cruise.value, v.limit.value], [120, 80]);
}
// The counter itself: as fast as time allows, all in all.
{
    const { sequence } = require('../package/javascript/drivingview030');
    const feed = (list) => { const w = {}; return list.map(([c, t]) => sequence(w, 'x', c & 65535, t, true)); };
    const news = (list) => feed(list).filter((x) => x === 'new').length, range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
    // Frozen after a jump: no step on, no proof.
    assert.strictEqual(news([[99, 0], [100, 50], [5000, 100], [5001, 150], [5002, 200], [5002, 700], [5002, 1100], [5002, 1900]]), 1);
    // Nor does time make the same one new, past 65535 either.
    for (const c of [100, 65530])
        assert.deepStrictEqual(feed([[c - 1, 0], [c, 50], [c + 20, 100], [c + 20, 150], [c + 20, 200], [c + 20, 900], [c + 21, 950]]),
            ['learn', 'new', 'old', 'old', 'old', 'old', 'new']);
    // Two of them in turn neither; the real one goes on past them.
    assert.deepStrictEqual(feed([[99, 0], [100, 50], [120, 100], [121, 150], [120, 200], [121, 250], [120, 300], [101, 350], [120, 600], [121, 650], [102, 700]]),
        ['learn', 'new', 'old', 'old', 'old', 'old', 'old', 'new', 'old', 'old', 'new']);
    const on = feed([[99, 0], [100, 50], [120, 60], [121, 61]].concat(range(60, (i) => [101 + i, 100 + i * 50]))).slice(4);
    assert.deepStrictEqual(range(60, (i) => i).filter((i) => on[i] !== 'new'), [19, 20], 'only those two are lost');
    // Small jumps, over and over, at once and drop by drop.
    assert(news(range(100, (i) => [i * 8, i])) <= 3);
    let last = 0;
    const drip = range(200, (i) => [i * 9, i * 10]), took = feed(drip);
    drip.forEach(([c, t], i) => { if (took[i] === 'new') { last = c; assert(c <= 16 + t / 10 + 9, c + ' at ' + t); } });
    assert(last > 0);
    // The head unit stalls, then reads its queue: every message counts.
    for (const every of [20, 50]) {
        const q = [];
        for (let i = 0, t = 0; i < 400; ++i) { t = 600 + i * every; q.push([65400 + i, t % 3000 < 500 ? t - t % 3000 + 500 : t]); }
        assert.strictEqual(news(q), 399, 'every ' + every + ' ms');
    }
    // Some lost on the way, in a row too.
    assert.strictEqual(news(range(300, (i) => [i, i * 20]).filter(([c]) => c % 50 > 20 || c % 7 === 0 || c < 2)),
        range(300, (i) => i).filter((c) => c % 50 > 20 || c % 7 === 0 || c < 2).length - 1);
}
// Codes for the developers, never a speed.
{
    const r = rig();
    r.run(300, [87.25], [{ valueRequestedSpeed: 113 }], limit(70));
    assert(r.lines.length >= 3 && !/87|113|70/.test(r.lines.join('\n')), r.lines.join('\n'));
}
console.log('PASS the dock row\'s numbers fail closed');
