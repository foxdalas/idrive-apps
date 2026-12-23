// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// One late frame, clock drift and lease renewal behind a texture.
const assert = require('assert');
const { Traffic030, HOLD_MS } = require('../package/javascript/traffic030');
const { ClusterRender } = require('../package/javascript/cluster_render_client');
const { scene } = require('./events030');

function stream(showHeld) {
    Traffic030.SHOW_HELD = showHeld;
    let now = 0;
    const t = new Traffic030(() => now);
    t.enable(true);
    const at = (stamp, arrival, view = true) => {
        now = arrival;
        if (stamp !== null) t.push(scene(stamp));
        return view ? t.view(true, true) : undefined;
    };
    return { t, at, set: (n) => { now = n; } };
}
for (const showHeld of [false, true]) {
    const { t, at, set } = stream(showHeld);
    for (let s = 0; s <= 2000; s += 80) at(s, s);
    const before = t.view(true, true);
    assert(before && before.alpha === 1 && before.cars.length === 1);
    // A JS stall: the next frame lands 400 ms late, then the stream is live.
    set(2380);
    const held = t.view(true, true);
    assert.strictEqual(t.status, 'stale');
    if (!showHeld) assert.strictEqual(held, null, 'nothing past its lease is drawn');
    else assert(held && held.cars.length === 0 && held.alpha === 1, 'only the lane picture survives');
    const late = at(2080, 2480);
    assert(!late || late.cars.length === 0, 'a frame past its lease never draws a vehicle');
    const back = at(2480, 2481);
    assert(back && back.alpha === 1, 'a contiguous fresh frame resumes without a second fade-in');
    assert(back.cars.every((o) => o.alpha < .5), 'its vehicles start a new history');
    // A long silence still clears: the hold never outlives HOLD_MS.
    set(2481 + 300 + HOLD_MS);
    assert.strictEqual(t.view(true, true), null);
    assert.strictEqual(t.road, null);
    // Stale backlog never extends the hold.
    const b = stream(showHeld);
    for (let s = 0; s <= 1000; s += 80) b.at(s, s);
    for (let k = 1; k <= 20; k++) {
        const v = b.at(960 + 80 * k, 1300 + 80 * k);
        assert(!v || v.cars.length === 0);
    }
    assert.strictEqual(b.t.view(true, true), null, 'a backlog past its lease ends in a clear');
    assert.strictEqual(b.t.road, null);
}
Traffic030.SHOW_HELD = false;

// Clock drift of +300 ppm for 30 min stays displayable; a +250 ms step
// leaves 50 ms of lease (late, still drawn); a +600 ms step stays hidden
// until the 1 ms/s rise brings it inside the lease (about 300 s).
{
    const { t, at } = stream(false);
    let hidden = 0;
    for (let s = 0; s <= 1800000; s += 80) if (!at(s, Math.round(s * 1.0003))) hidden++;
    assert(hidden < 5, 'drift hid ' + hidden + ' frames');
    const step = stream(false);
    for (let s = 0; s <= 60000; s += 80) step.at(s, s);
    let shownEarly = 0, shownLate = 0;
    for (let s = 60080; s <= 600000; s += 80) {
        const v = step.at(s, s + 600);
        if (v && s < 60000 + 250000) shownEarly++;
        if (v && s > 60000 + 420000) shownLate++;
    }
    assert.strictEqual(shownEarly, 0, 'a lasting latency step is not absorbed quickly');
    assert(shownLate > 1000, 'a lasting step is absorbed eventually');
    assert(step.t.counts.holds > 0 || step.t.counts.gaps > 0);
}

// hud_alive is never skipped behind a blocked texture write.
{
    const c = new ClusterRender('/nonexistent');
    const writes = [];
    c.g65 = true;
    c.sock = { destroyed: false, writableLength: 70000, write: (m) => { writes.push(m); return false; } };
    c.blocked = true;
    assert.strictEqual(c.heartbeat(true, 'context', true, 'vehicles', 'empty', {}), true);
    assert.strictEqual(writes.length, 1);
    assert(writes[0].toString('utf8', 5).includes('"op":"hud_alive"'));
    c.sock.writableLength = 2 * 1024 * 1024;
    assert.strictEqual(c.heartbeat(true, 'context', true, 'vehicles', 'empty', {}), false, 'a reader that stopped is not flooded');
    c.sock = null;
}
console.log('PASS late frame hold, no stale vehicles, drift and steps, heartbeat behind textures');
