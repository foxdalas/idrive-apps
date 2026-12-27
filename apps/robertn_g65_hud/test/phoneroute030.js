// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// What the phone itself says of its next manoeuvre (phoneroute030.js): taken only
// for the turn BMW's service names, from the socket of Maps on cluster, which may
// be missing, come later, leave or talk nonsense.
const assert = require('assert'), net = require('net'), os = require('os'), path = require('path'), fs = require('fs');
const { PhoneRoute, matches, stepsOf } = require('../package/javascript/phoneroute030');

const ring = { id: 4, type: 29, side: 0, junction: 1, exit_angle: -85, between: 900, angles: [90, 5] };
const line = (metres, steps, more) => Object.assign({ ev: 'route', age_ms: 0, source: 'carplay', metres, steps }, more);
const turn = (more) => Object.assign({ kind: 'roundabout', dir: 'NONE', exit: 2, exitAngle: 270, side: 'right', projected: true, uid: 9, routeEpoch: 1 }, more);
{
    const step = (type, angle) => ({ type, angle: angle === undefined ? null : angle });
    for (const [t, s, is] of [[turn(), step(29, 275), true], [turn(), step(30, 275), false], [turn(), step(29, 90), false], [turn({ exit: null }), step(29, 275), true], [turn(), step(2), false],
        [turn(), step(19), true], [{ kind: 'turn', dir: 'RIGHT' }, step(2), true], [{ kind: 'turn', dir: 'SLIGHT_RIGHT' }, step(2), true], [{ kind: 'turn', dir: 'LEFT' }, step(2), false],
        [{ kind: 'branch', dir: null }, step(14), true], [{ kind: 'branch', dir: 'SLIGHT_LEFT' }, step(14), false], [{ kind: 'turn', dir: null }, step(2), false], [{ kind: 'turn', dir: 'STRAIGHT_ON' }, step(5), true],
        [{ kind: 'destination' }, step(12), false], [{ kind: 'turn', dir: 'RIGHT' }, step(200), false]])
        assert.strictEqual(matches(t, s), is, JSON.stringify([t, s]));
    assert.deepStrictEqual(stepsOf(line(1, [ring, { id: 5, type: 2, exit_angle: 5000, angles: ['x', 7, 1e9] }, { id: 'x' }, ring])),
        [{ id: 4, type: 29, angle: 275, between: 900, arms: [90, 5] }, { id: 5, type: 2, angle: null, between: null, arms: [7] }]);
    for (const x of [null, {}, 'x', [null], [[]], [{ id: 1 }]]) assert.deepStrictEqual(stepsOf({ steps: x }), []);
}
{
    const p = new PhoneRoute({ now: () => 0 }), t = turn();
    assert.deepStrictEqual(p.view(t, 300), { turn: t, metres: 300 }, 'nothing said');
    p.take(line(312, [ring, { id: 5, type: 2, between: 120, angles: [] }]));
    const v = p.view(t, 300);
    assert.deepStrictEqual([v.metres, v.turn.exact, v.turn.exitAngle, v.turn.angle, v.turn.arms, v.turn.step, v.turn.next, v.turn.steps, t.exitAngle], [312, true, 275, 275, [90, 5], 4, 120, 2, 270]);
    assert.strictEqual(p.view(t, 300).turn, v.turn, 'made once');
    assert.strictEqual(p.view(null, null).turn, null);
    const bmw = turn({ projected: false });
    assert.deepStrictEqual(p.view(bmw, 300), { turn: bmw, metres: 300 }, "BMW's own route");
    // The phone is at its next step, BMW's service still at this one: its angles hold, not its metres.
    p.take(line(900, [{ id: 5, type: 2, angles: [] }]));
    const w = p.view(turn(), 0);
    assert.deepStrictEqual([w.metres, w.turn.exact, w.turn.step, w.turn.arms], [0, false, 4, [90, 5]]);
    // The same kind of turn far away is another one.
    p.take(line(900, [Object.assign({}, ring, { id: 6 })]));
    assert.deepStrictEqual([p.view(turn(), 10).metres, p.view(turn(), 10).turn.step], [10, 4]);
    assert.deepStrictEqual([p.view(turn({ uid: 10 }), 900).metres, p.view(turn({ uid: 10 }), 900).turn.step], [900, 6]);
    p.take(line(undefined, [ring]));
    assert.strictEqual(p.view(turn({ uid: 11 }), 300).metres, 300, 'no metres said');
    p.take(line(310, [ring], { age_ms: 9000 }));
    assert.strictEqual(p.view(turn({ uid: 12 }), 300).metres, 300, 'old metres');
    p.take(line(310, [ring], { source: 'other' }));
    assert.strictEqual(p.view(turn({ uid: 13 }), 300).turn.step, undefined, 'a source not known');
}
(async () => {
    const at = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'route')), 's'), wait = (f) => new Promise((ok, no) => {
        const end = Date.now() + 5000, go = () => (f() ? ok() : Date.now() > end ? no(new Error('waited for ' + f)) : setTimeout(go, 5));
        go();
    });
    const said = [], real = global.setTimeout, p = new PhoneRoute({ now: () => 0, path: at, log: { info: (x) => said.push(x) } });
    let socks = [];
    const serve = () => new Promise((ok) => { const s = net.createServer((c) => { socks.push(c); c.on('error', () => {}); }).listen(at, () => ok(s)); });
    // Its waits shortened, for this test only.
    global.setTimeout = (f, ms) => real(f, ms === 15000 ? 20 : ms);
    p.enable(true);
    await new Promise((f) => real(f, 60));
    assert.deepStrictEqual(said, [], 'Maps on cluster is not there: not a word');
    const server = await serve();
    await wait(() => socks.length === 1);
    const text = JSON.stringify({ ev: 'hello', version: 1 }) + '\n' + JSON.stringify(line(312, [ring])) + '\n';
    socks[0].write(text.slice(0, 70));
    await new Promise((f) => real(f, 20));
    socks[0].write(text.slice(70) + JSON.stringify({ ev: 'later', x: 1 }) + '\n');
    await wait(() => p.metres === 312);
    // Left: nothing is known, and it asks again.
    socks[0].destroy();
    await wait(() => p.metres === null && socks.length === 2);
    socks[1].write('{"ev":nonsense\n');
    await wait(() => socks.length === 3);
    socks[2].write('x'.repeat(9000));
    await wait(() => socks.length === 4);
    socks[3].write(text);
    await wait(() => p.metres === 312);
    p.enable(false);
    assert.deepStrictEqual([p.metres, p.steps, p.socket], [null, [], null]);
    await new Promise((f) => real(f, 80));
    assert.strictEqual(socks.length, 4, 'off: it does not come back');
    socks.forEach((s) => s.destroy());
    server.close();
    console.log('phoneroute030 ok');
})().catch((e) => { console.error(e); process.exit(1); });
