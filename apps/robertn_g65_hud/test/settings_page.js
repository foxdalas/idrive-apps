// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The drawn settings page against a fake mgu-render (settings_fake.js):
// when it is offered and when the classic list stays, the handshake it
// sends, touch and controller input, the controller let go while the HMI
// covers the page, a renderer that goes away and comes back, and that a
// page at rest sends no frames.
const assert = require('assert');
const path = require('path');
const os = require('os');
const { setup, wait, until } = require('./settings_harness');
const { CAPS } = require('./settings_fake');
const View = require('../package/javascript/settings/view');
const { TILT } = require('../package/javascript/settings/page');

const center = (hit) => [hit.x + hit.w / 2, hit.y + hit.h / 2];
const tap = async (h, x, y) => {
    h.server.touch(1, x, y); h.server.touch(3, x, y);
    await until(() => !h.page.press, 'tap handled');
    await wait(20);
};
const rowHit = (h, row) => h.page.hits.find((x) => x.kind === 'row' && x.row === row);

async function unavailable(server, why, extra) {
    const h = await setup(Object.assign({ server, unavailable: true, retry: [60000] }, extra));
    await until(() => h.notes.some((n) => /classic list only/.test(n)) || h.server.connections > 0 && extra && extra.wait, 'refusal of ' + why, 3000);
    await wait(30);
    assert.strictEqual(h.page.available, false, why);
    h.page.visible(true);
    assert.deepStrictEqual(h.events.fallback.length, 1, why + ': a shown page falls back');
    assert(!h.server.client || h.server.client.frames === 0, why + ': nothing drawn');
    await h.close();
}

async function fallbacks() {
    // No renderer at all: the socket is not there.
    {
        const h = await setup({ path: path.join(os.tmpdir(), 'no-such-mgu-render.sock'), unavailable: true, retry: [60000] });
        await wait(30);
        assert(!h.page.available && h.server.connections === 0);
        h.page.visible(true);
        assert.strictEqual(h.events.fallback.length, 1);
        await h.close();
    }
    await unavailable({ legacy: true }, 'an older renderer');
    await unavailable({ layouts: 0b01 }, 'no wide layout');
    await unavailable({ caps: CAPS.pixmap | CAPS.controller }, 'no touch routing');
    await unavailable({ refuse: true }, 'X_MODE refused');
    console.log('PASS settings page: the classic list without mgu-render, with an older one, without the wide layout or touch, and on a refusal');
}

async function handshake() {
    const h = await setup();
    const c = h.server.client;
    assert(/^robertn_g65_hud\0proto=mgu-render\/1/.test(c.hello));
    assert.deepStrictEqual(c.mode, [2, 1], 'embed, wide');
    assert.deepStrictEqual(c.place.slice(0, 4), [0, 88, 1920, 632]);
    assert.deepStrictEqual(c.claims, [[104, 0, 1816, 632]], 'the HMI keeps its back arrow');
    assert.strictEqual(c.fps, 60);
    assert.deepStrictEqual(h.events.available, [true]);
    assert.strictEqual(c.frames, 0, 'nothing drawn before the page is shown');
    assert.strictEqual(c.res.atlases.size, 0, 'nothing uploaded before the page is shown');
    h.page.visible(true);
    await until(() => c.frames === 1 && c.shown, 'first frame');
    assert(c.res.atlases.get(View.ID.ATLAS) && c.res.pixmaps.size === 4 && c.res.ramps.size === 2);
    assert.strictEqual(c.grab, null, 'no controller before the HMI shows the page');
    h.server.state(null, { front: 1 });
    await until(() => c.grab && c.grab[0] === 1, 'controller held');
    // The frame draws: rasterise it and check the selected group's title is lit.
    const frame = await h.still();
    const cv = h.shot(frame);
    const lit = (x0, y0, x1, y1) => { let n = 0; for (let y = y0; y < y1; ++y) for (let x = x0; x < x1; ++x) if (cv.d[(y * cv.w + x) * 4] > 200) n++; return n; };
    assert(lit(View.ROWS.x, 40, View.ROWS.x + 300, 80) > 200, 'the group title');
    assert(lit(0, 0, 100, 632) === 0, 'nothing white under the HMI back arrow');
    // Hidden: SHOW 0 and the controller back.
    h.page.visible(false);
    await until(() => !c.shown && c.grab[0] === 0, 'hidden');
    await h.close();
    console.log('PASS settings page: mgu-render/1 HELLO, embed wide at 0,88 1920x632, claims right of the back arrow, uploads on first show, controller only in front');
}

async function roundTrip() {
    const h = await setup();
    const c = h.server.client;
    h.page.visible(true);
    h.server.state(null, { front: 1 });
    await until(() => c.frames > 0 && h.page.front, 'shown');
    await h.still();
    // Touch the second row (Show over BMW content): toggles it.
    await tap(h, ...center(rowHit(h, 1)));
    assert.deepStrictEqual(h.settings.changes, [['overStock', false]]);
    assert.strictEqual(h.page.focus.row, 1);
    // A group, then the segmented control of Turn guidance.
    await h.still();
    await tap(h, ...center(h.page.hits.find((x) => x.kind === 'group' && x.group === 1)));
    assert.strictEqual(h.page.focus.group, 1);
    await h.still();
    const seg = rowHit(h, 0).segments.find((s) => s.value === 'off');
    await tap(h, seg.x + seg.w / 2, rowHit(h, 0).y + 50);
    assert.strictEqual(h.settings.get('navDirections'), 'off');
    // A drag away from the row is no tap.
    await h.still();
    const [x, y] = center(rowHit(h, 1));
    h.server.touch(1, x, y); h.server.touch(2, x, y + 60); h.server.touch(3, x, y + 60);
    await wait(40);
    assert.strictEqual(h.settings.get('street'), true);
    // A change from elsewhere (the list, or the app) moves the switch.
    h.settings.set('street', false);
    assert.strictEqual(h.page.anim.target('switch:street'), 0);
    // Touch under the HMI's back arrow is never ours (not claimed) and the
    // help column is no control.
    await tap(h, 1500, 500);
    assert.strictEqual(h.settings.changes.length, 3);
    // About: the actions the app handles.
    await h.still();
    await tap(h, ...center(h.page.hits.find((x) => x.kind === 'group' && x.group === 5)));
    await h.still();
    await tap(h, ...center(rowHit(h, 2)));
    await h.still();
    await tap(h, ...center(rowHit(h, 3)));
    assert.deepStrictEqual(h.events.action, ['log', 'list']);
    await h.close();
    console.log('PASS settings page: touch toggles, picks a group and an option, ignores drags, follows outside changes and runs the log and list actions');
}

async function controller() {
    const h = await setup();
    const c = h.server.client;
    h.page.visible(true);
    h.server.state(null, { front: 1 });
    await until(() => c.grab && c.grab[0] === 1, 'held');
    let knob = 65530;
    const ev = async (k, press, tilt) => { h.server.ccu(k, press, tilt); await wait(15); };
    await ev(knob, 0, 0);                      // the first event only sets the reference
    assert.strictEqual(h.page.focus.row, 0);
    await ev(knob += 1, 0, 0);
    assert.deepStrictEqual([h.page.focus.group, h.page.focus.row], [0, 1]);
    await ev(knob += 3, 0, 0);                 // wraps the u16 counter, runs on into Navigation
    assert.deepStrictEqual([h.page.focus.group, h.page.focus.row], [1, 0]);
    await ev(knob -= 1, 0, 0);
    assert.deepStrictEqual([h.page.focus.group, h.page.focus.row], [0, 3]);
    // Press and release: Start with the car.
    await ev(knob, 1, 0);
    assert(h.page.press && h.page.press.controller);
    await ev(knob, 0, 0);
    assert.deepStrictEqual(h.settings.changes, [['autoStart', false]]);
    // Tilt right: the next group; on Turn guidance, the next option.
    const right = +Object.keys(TILT).find((k) => TILT[k] === 'right'), left = +Object.keys(TILT).find((k) => TILT[k] === 'left');
    await ev(knob, 0, right); await ev(knob, 0, 0);
    assert.deepStrictEqual([h.page.focus.group, h.page.focus.row], [1, 0]);
    await ev(knob, 0, right); await ev(knob, 0, 0);
    assert.strictEqual(h.settings.get('navDirections'), 'near');
    await ev(knob, 0, left); await ev(knob, 0, 0);
    await ev(knob, 0, left); await ev(knob, 0, 0);
    assert.strictEqual(h.settings.get('navDirections'), 'route', 'stops at the first option');
    await ev(knob += 1, 0, 0);
    await ev(knob, 0, left); await ev(knob, 0, 0);
    assert.deepStrictEqual([h.page.focus.group, h.page.focus.row], [0, 3], 'back to the remembered row');
    // An unknown tilt value is logged once and ignored.
    await ev(knob, 0, 2); await ev(knob, 0, 0); await ev(knob, 0, 2); await ev(knob, 0, 0);
    assert.strictEqual(h.notes.filter((n) => /tilt 2 ignored/.test(n)).length, 1);
    // Covered by the HMI (a popup, its menu): the controller goes back at
    // once and input is ignored until the page is in front again.
    h.server.state(null, { front: 0 });
    await until(() => c.grab[0] === 0, 'released when covered');
    const before = h.settings.changes.length;
    await ev(knob += 1, 1, 0); await ev(knob, 0, 0);
    h.server.touch(1, 800, 300); h.server.touch(3, 800, 300);
    await wait(30);
    assert.strictEqual(h.settings.changes.length, before);
    h.server.state(null, { front: 1 });
    await until(() => c.grab[0] === 1, 'held again in front');
    // Off screen altogether also lets go.
    h.server.state(null, { onScreen: 0, front: 0 });
    await until(() => c.grab[0] === 0, 'released off screen');
    await h.close();
    console.log('PASS settings page: controller turns walk the rows across groups, press changes, tilt switches group or option, and the controller is let go while covered');
}

async function reconnect() {
    const h = await setup({ retry: [40] });
    h.page.visible(true);
    await until(() => h.server.client.frames > 0, 'shown');
    // The renderer goes: back to the list at once, then offered again.
    h.server.drop();
    await until(() => h.events.fallback.length === 1, 'fallback');
    assert.strictEqual(h.page.available, false);
    await until(() => h.server.connections === 2 && h.page.available, 'reconnected');
    assert.deepStrictEqual(h.events.available, [true, false, true]);
    // A fresh showing uploads everything anew on the new connection.
    h.page.visible(false);
    h.page.visible(true);
    await until(() => h.server.client.frames > 0 && h.server.client.res.atlases.size === 1, 'drawn again');
    // A renderer that moves us out of the wide layout later: the list.
    h.server.state(null, { mode: 1, layout: 0 });
    await until(() => h.events.fallback.length === 2, 'moved out of the layout');
    await h.close();
    console.log('PASS settings page: a lost renderer falls back to the list, reconnects and draws again; leaving the wide layout falls back');
}

async function idle() {
    const h = await setup();
    const c = h.server.client;
    h.page.visible(true);
    h.server.state(null, { front: 1 });
    await h.still();
    // At rest: TICKs bring no frames, only the keep-alive once a second.
    const frames = c.frames, sent = c.sent.length;
    for (let i = 0; i < 5; ++i) { h.server.tick(); await wait(20); }
    h.clock.now += 1000;
    await wait(1100);
    assert.strictEqual(c.frames, frames, 'no frame at rest');
    const extra = c.sent.slice(sent);
    assert(extra.length >= 1 && extra.every((m) => m === 'X_GRAB'), 'keep-alive only: ' + extra.join(','));
    // A change animates for a bounded number of frames, then stops.
    h.settings.set('motion', false);
    let n = 0;
    while (h.page.dirty || !h.page.settled || h.page.inflight) {
        h.clock.now += 16;
        h.server.tick();
        await wait(8);
        if (++n > 200) break;
    }
    const used = c.frames - frames;
    assert(used >= 5 && used <= 30, 'frames for a toggle: ' + used);
    const after = c.frames;
    for (let i = 0; i < 5; ++i) { h.server.tick(); await wait(15); }
    assert.strictEqual(c.frames, after, 'at rest again');
    // Hidden: nothing at all.
    h.page.visible(false);
    await until(() => !c.shown && c.grab[0] === 0, 'hidden');
    await wait(30);
    const quiet = c.sent.length;
    h.clock.now += 5000;
    await wait(1100);
    assert.strictEqual(c.sent.length, quiet, 'silent while hidden');
    await h.close();
    console.log('PASS settings page: no frames at rest (keep-alive only), ' + used + ' frames for a toggle, silent while hidden');
}

(async () => {
    await fallbacks();
    await handshake();
    await roundTrip();
    await controller();
    await reconnect();
    await idle();
})().catch((e) => { console.error(e); process.exit(1); });
