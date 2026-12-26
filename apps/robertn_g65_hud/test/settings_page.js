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
const { setup, wait, until, toFront } = require('./settings_harness');
const { CAPS } = require('./settings_fake');
const View = require('../package/javascript/settings/view');
const { TILT, PIX } = require('../package/javascript/settings/page');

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
    await toFront(h);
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
    await toFront(h);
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
    // Colours: a disc is picked by its line as well as its column.
    await h.still();
    await tap(h, ...center(h.page.hits.find((x) => x.kind === 'group' && x.group === 5)));
    for (const value of ['personal06', 'personal16', 'personal20']) {
        await h.still();
        const disc = rowHit(h, 1).segments.find((s) => s.value === value);
        await tap(h, disc.x + disc.w / 2, disc.y + disc.h / 2);
        assert.strictEqual(h.settings.get('themeColour'), value);
        assert.deepStrictEqual(['x', 'y'].map((k) => h.page.anim.target('seg:themeColour:' + k)),
            [disc.x, disc.y - rowHit(h, 1).y], 'the ring goes to it');
    }
    // About: the actions the app handles.
    await h.still();
    await tap(h, ...center(h.page.hits.find((x) => x.kind === 'group' && x.group === 6)));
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
    await toFront(h);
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
    // Held press plus a tilt on a choice row: the tilt picks the next
    // option, and the release does not cycle it again.
    {
        const saved = knob;
        await ev(knob = 200, 0, 0);                // resync, no turn
        h.page._focus(1, 0);                       // Navigation, Turn guidance
        const was = h.settings.get('navDirections');
        await ev(knob, 1, 0); await ev(knob, 1, 4); await ev(knob, 1, 0); await ev(knob, 0, 0);
        assert.notStrictEqual(h.settings.get('navDirections'), was, 'the tilt picked an option');
        const once = h.settings.get('navDirections');
        await ev(knob, 0, 10); await ev(knob, 0, 0);
        assert.strictEqual(h.settings.get('navDirections'), was, 'exactly one option step, the release added none');
        assert.notStrictEqual(once, undefined);
        // Press and tilt starting in the same event: only the tilt acts.
        {
            const m = h.settings.changes.length;
            await ev(knob, 1, 4); await ev(knob, 1, 0); await ev(knob, 0, 0);
            assert.strictEqual(h.settings.changes.length, m + 1, 'press starting with a tilt: one write');
            await ev(knob, 0, 10); await ev(knob, 0, 0);
        }
        // Release and tilt in the same event: only the tilt acts.
        const n = h.settings.changes.length;
        await ev(knob, 1, 0); await ev(knob, 0, 4); await ev(knob, 0, 0);
        assert.strictEqual(h.settings.changes.length, n + 1, 'tilt with the release: one write');
        assert.deepStrictEqual(h.settings.changes[n], ['navDirections', once], 'the write is the tilt step');
        await ev(knob, 0, 10); await ev(knob, 0, 0);
        knob = saved;
        await ev(knob, 0, 0);                      // resync back
        h.page._focus(0, 3);
    }
    // A short push turning long (right 4 then 5) acts once. Move the
    // counter away from 0xffff first (a jump that large is a resync).
    await ev(knob = 100, 0, 0);
    assert.deepStrictEqual([h.page.focus.group, h.page.focus.row], [0, 3], 'a resync jump is no turn');
    await ev(knob += 1, 0, 0);                 // Navigation, Turn guidance ('route')
    assert.deepStrictEqual([h.page.focus.group, h.page.focus.row], [1, 0]);
    await ev(knob, 0, 4); await ev(knob, 0, 5); await ev(knob, 0, 0);
    assert.strictEqual(h.settings.get('navDirections'), 'near', 'short then long push: one step');
    await ev(knob, 0, 10); await ev(knob, 0, 11); await ev(knob, 0, 0);
    assert.strictEqual(h.settings.get('navDirections'), 'route');
    // Several directions at once (15) do nothing and are not logged.
    await ev(knob, 0, 15); await ev(knob, 0, 0);
    assert.strictEqual(h.settings.get('navDirections'), 'route');
    // An invalid knob position (0xffff) and a jump past 64 steps are no turns.
    await ev(0xffff, 0, 0); await ev(knob, 0, 0);
    await ev(knob += 500, 0, 0);
    assert.deepStrictEqual([h.page.focus.group, h.page.focus.row], [1, 0], 'no turn from 0xffff or a resync jump');
    await ev(knob -= 1, 0, 0);                 // back to Display, Start with the car
    assert.deepStrictEqual([h.page.focus.group, h.page.focus.row], [0, 3]);
    // Press codes act only from a clean neutral: 3 (ineffective) and 15
    // (invalid) are no press, cancel one under way, and block until 0.
    {
        const n = h.settings.changes.length;
        await ev(knob, 3, 0); await ev(knob, 0, 0);
        await ev(knob, 15, 15); await ev(knob, 0, 0);
        assert.strictEqual(h.settings.changes.length, n, '0-3-0 and 0-15-0 change nothing');
        await ev(knob, 1, 0); await ev(knob, 15, 0); await ev(knob, 0, 0);
        assert.strictEqual(h.settings.changes.length, n, '0-1-15-0: the invalid value cancels the press');
        await ev(knob, 15, 0); await ev(knob, 1, 0); await ev(knob, 0, 0);
        assert.strictEqual(h.settings.changes.length, n, 'invalid-1-0: no press without a neutral first');
        await ev(knob, 1, 0); await ev(knob, 2, 0); await ev(knob, 0, 0);
        assert.strictEqual(h.settings.changes.length, n + 1, '0-1-2-0: short turning long is one press');
        await ev(knob, 1, 0); await ev(knob, 0, 0);
        assert.strictEqual(h.settings.changes.length, n + 2, 'a plain press after neutral works');
    }
    // A press held while the focus moves (a turn) is cancelled: the
    // release does not change the row the focus moved to.
    {
        const n = h.settings.changes.length;
        await ev(knob, 1, 0); await ev(knob += 1, 1, 0); await ev(knob, 0, 0);
        assert.strictEqual(h.settings.changes.length, n, 'turn while held: no change');
        await ev(knob, 1, 0); await ev(knob += 1, 15, 0); await ev(knob, 0, 0);
        assert.strictEqual(h.settings.changes.length, n, 'turn and invalid while held: no change');
        await ev(knob -= 2, 0, 0);
    }
    // A press starting in the same event as a turn is a move, not a click.
    {
        const n = h.settings.changes.length;
        await ev(knob += 1, 1, 0); await ev(knob, 0, 0);
        assert.strictEqual(h.settings.changes.length, n, 'turn and press together: no change');
        await ev(knob -= 1, 0, 0);
    }
    // A turn in the same event as the release is a move, not a click.
    {
        const n = h.settings.changes.length;
        await ev(knob, 1, 0); await ev(knob += 1, 0, 0);
        assert.strictEqual(h.settings.changes.length, n, 'turn and release together: no change');
        await ev(knob -= 1, 0, 0);
    }
    // A tilt held through ineffective or invalid values acts once.
    {
        await ev(knob, 0, 0);
        const pos = () => [h.page.focus.group, h.page.focus.row];
        const at = pos();
        await ev(knob, 0, 7); await ev(knob, 0, 15); await ev(knob, 0, 8); await ev(knob, 0, 0);
        assert.notDeepStrictEqual(pos(), at, 'down moved');
        await ev(knob, 0, 1); await ev(knob, 0, 0);
        assert.deepStrictEqual(pos(), at, 'down 7-15-8-0 moved exactly one step (one up undoes it)');
    }
    // An invalid deflection blocks tilts until centre.
    {
        const before = h.settings.get('navDirections');
        const at = [h.page.focus.group, h.page.focus.row];
        await ev(knob, 0, 15); await ev(knob, 0, 4); await ev(knob, 0, 0);
        assert.deepStrictEqual([h.page.focus.group, h.page.focus.row], at, '15 then right: no tilt without centre');
        assert.strictEqual(h.settings.get('navDirections'), before);
    }
    // Ineffective deflections (3, 6, 9, 12) do nothing and are not logged.
    await ev(knob, 0, 6); await ev(knob, 0, 9); await ev(knob, 0, 12); await ev(knob, 0, 0);
    assert(!h.notes.some((n) => /tilt (6|9|12) ignored/.test(n)));
    // An unknown tilt value is logged once and ignored.
    await ev(knob, 0, 13); await ev(knob, 0, 0); await ev(knob, 0, 13); await ev(knob, 0, 0);
    assert.strictEqual(h.notes.filter((n) => /tilt 13 ignored/.test(n)).length, 1);
    assert(!h.notes.some((n) => /tilt 15 ignored/.test(n)));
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
    await toFront(h);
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

// Review fixes (Codex): an ERROR after the grant, a stale "in front"
// across a hide, and silence taken for a grant.
async function errors() {
    const { PIX } = require('../package/javascript/settings/page');
    // An ERROR with the page shown and in front: the list, once, and the
    // page offered again later.
    {
        const h = await setup({ retry: [40] });
        const c = h.server.client;
        h.page.visible(true);
        await toFront(h);
        await until(() => c.frames > 0 && c.grab && c.grab[0] === 1, 'shown and held');
        h.server._send(c, 103, Buffer.from('atlas full'));
        await until(() => h.events.fallback.length === 1, 'fallback on a late error');
        assert(!h.page.available && !h.page.grabbed && !h.page.front);
        assert.deepStrictEqual(h.events.available, [true, false]);
        await until(() => h.server.connections === 2 && h.page.available, 'offered again');
        await wait(30);
        assert.strictEqual(h.events.fallback.length, 1, 'the list opened once');
        await h.close();
    }
    // An upload the renderer has no room for: the atlas, a pixmap, the preview.
    for (const errorOn of [{ type: 'ATLAS' }, { type: 'X_PIXMAP', id: PIX.BG }, { type: 'X_PIXELS', id: PIX.GLOW },
        { type: 'X_PIXELS', id: PIX.PREVIEW[0] }]) {
        const h = await setup({ server: { errorOn }, retry: [60000] });
        h.page.visible(true);
        await until(() => h.events.fallback.length === 1, 'fallback on ' + JSON.stringify(errorOn));
        assert(!h.page.available && !h.page.grabbed, JSON.stringify(errorOn));
        await wait(30);
        assert.strictEqual(h.events.fallback.length, 1);
        await h.close();
    }
    console.log('PASS settings page: an ERROR after the grant (a late one, or an upload: atlas, pixmap, preview) opens the list once and drops the page until it is offered again');
}

// The first showing in steps, so that what waits (the HUD's heartbeat) gets
// in between; hidden, or the renderer gone, in the midst of it: no more of it.
async function inSteps() {
    const { stalls, PAGE } = require('../package/javascript/stall030');
    const run = stalls.run;
    let steps = 0, between = 0;
    stalls.run = function (where, fn) { if (where === PAGE) { steps++; setImmediate(() => { between++; }); } return run.call(this, where, fn); };
    try {
        for (const stop of [null, 'hidden', 'gone']) {
            const h = await setup({ retry: [60000] });
            const c = h.server.client;
            steps = between = 0;
            h.page.visible(true);
            assert(!steps && !c.shown, 'nothing at once');
            await until(() => steps >= 3, 'three steps');
            if (stop === 'hidden') h.page.visible(false);
            else if (stop === 'gone') h.server.drop();
            if (stop) {
                await until(() => !h.page.building, 'stopped');
                const n = steps;
                await wait(60);
                assert(steps === n && steps < 8 && !c.shown && !c.frames, stop + ': ' + steps);
                assert.strictEqual(h.events.fallback.length, stop === 'gone' ? 1 : 0);
                if (stop === 'hidden') {
                    h.page.visible(true);
                    await until(() => c.frames === 1 && c.shown, 'shown the next time');
                }
            } else {
                await until(() => c.frames === 1 && c.shown, 'first frame');
                assert(steps === 9 && between >= 7, steps + ' steps, ' + between + ' turns of the loop between');
            }
            await h.close();
        }
        // In front, says a renderer before our SHOW: it does not count, and
        // no controller is taken that a covered page would then keep.
        const h = await setup({ server: { silentShow: true }, confirmMs: 60000 }), c = h.server.client;
        steps = 0;
        h.page.visible(true);
        for (let i = 0; !c.shown; i++) { h.server.state(null, { onScreen: 1, front: 1 }); await new Promise((ok) => setImmediate(ok)); }
        await wait(30);
        const early = c.sent.slice(0, c.sent.lastIndexOf('SHOW'));
        assert(!early.includes('X_GRAB'), 'no controller before SHOW');
        h.server.state(null, { onScreen: 1, front: 0 });
        await until(() => h.page.confirmed && !h.page.front, 'covered');
        await until(() => !c.grab || c.grab[0] === 0, 'no controller while covered');
        assert(!h.page.grabbed);
        await h.close();
    } finally { stalls.run = run; }
    console.log('PASS settings page: made in steps that leave the event loop free, stopped when hidden or cut off');
}

async function staleFront() {
    const h = await setup();
    const c = h.server.client;
    h.page.visible(true);
    await toFront(h);
    await until(() => c.grab && c.grab[0] === 1, 'held');
    h.page.visible(false);
    await until(() => c.grab[0] === 0 && !c.shown, 'released on hide');
    assert(!h.page.front, 'front forgotten on hide');
    // A state while hidden (the list in front) is stale.
    h.server.state(null, { front: 1 });
    await wait(30);
    assert(!h.page.front && c.grab[0] === 0, 'no front while hidden');
    // Shown again: the renderer says on screen, not yet in front.
    const knob = 100;
    h.page.visible(true);
    await until(() => c.shown, 'shown again');
    await wait(40);
    assert.strictEqual(c.grab[0], 0, 'no grab before a fresh front');
    h.server.ccu(knob, 0, 0); h.server.ccu(knob + 1, 0, 0);
    h.server.touch(1, 800, 300); h.server.touch(3, 800, 300);
    await wait(30);
    assert.deepStrictEqual([h.page.focus.group, h.page.focus.row, h.settings.changes.length], [0, 0, 0], 'no input before a fresh front');
    await toFront(h);
    await until(() => c.grab[0] === 1, 'held after a fresh front');
    // Hidden with the renderer silent on SHOW: a remembered front must not
    // bring the grab back.
    h.page.visible(false);
    await until(() => c.grab[0] === 0, 'released');
    h.server.opts.silentShow = true;
    h.page.visible(true);
    await wait(60);
    assert.strictEqual(c.grab[0], 0);
    await h.close();
    console.log('PASS settings page: a hide forgets "in front"; no grab or input until a fresh X_STATE while shown');
}

async function confirmation() {
    // No X_STATE after X_MODE: never offered.
    {
        const h = await setup({ server: { grant: false }, unavailable: true, grantMs: 100, retry: [60000] });
        await until(() => h.notes.some((n) => /no wide layout confirmed/.test(n)), 'grant timeout');
        assert(!h.page.available);
        h.page.visible(true);
        assert.strictEqual(h.events.fallback.length, 1);
        await h.close();
    }
    // Granted, but nothing after SHOW: the list after the window.
    {
        const h = await setup({ confirmMs: 150 });
        h.server.opts.silentShow = true;
        h.page.visible(true);
        await until(() => h.server.clients[0].shown, 'shown');  // the first connection: a late poll may find the page reconnected
        assert.strictEqual(h.events.fallback.length, 0);
        await until(() => h.events.fallback.length === 1, 'confirmation timeout', 1000);
        assert(!h.page.available && !h.page.shown, 'the tile opens the list until offered again');
        await h.close();
    }
    // Confirmed but covered (on screen, not in front): no timeout.
    {
        // A window long enough that a loaded host still answers within it.
        const h = await setup({ confirmMs: 600 });
        h.server.opts.silentShow = true;
        h.page.visible(true);
        await until(() => h.server.clients[0].shown, 'shown');
        h.server.state(null, { onScreen: 1, front: 0 });
        await wait(900);
        assert.strictEqual(h.events.fallback.length, 0, 'covered is no timeout');
        assert(h.page.available && h.page.shown && !h.page.grabbed);
        await h.close();
    }
    // Rapid reopen: the answer to the hide (off screen) comes after the
    // new SHOW, which itself is never answered. That stale answer must not
    // count as the new showing's confirmation: the list opens.
    {
        const h = await setup({ confirmMs: 150 });
        const c = h.server.client;
        h.page.visible(true);
        await until(() => c.frames > 0, 'frame');
        h.server.state(null, { front: 1 });
        await until(() => c.grab && c.grab[0], 'grab');
        const orig = h.server._message.bind(h.server);
        h.server._message = (conn, t, b) => { if (t === 3) h.server.opts.silentShow = !!b.readUInt32LE(0); orig(conn, t, b); };
        h.page.visible(false);
        h.page.visible(true);
        await until(() => h.events.fallback.length === 1, 'rapid reopen falls back', 1000);
        assert(!h.page.confirmed && !h.page.grabbed, 'an off-screen answer confirms nothing');
        await h.close();
    }
    console.log('PASS settings page: offered only after X_STATE confirms the wide layout; a showing the renderer never confirms falls back, a covered one does not');
}

// The preview is uploaded in parts: a pixmap's first picture whole, then
// only the rectangles whose content changed, and nothing when the pixmap
// already holds the picture. Whatever was sent, the pixmap shown holds
// exactly the whole picture drawn afresh.
async function previewParts() {
    const Preview = require('../package/javascript/settings/preview');
    const { Art030 } = require('../package/javascript/art030');
    const art = new Art030();
    const h = await setup();
    const c = h.server.client, page = h.page, whole = Preview.W * Preview.H * 4;
    page.visible(true);
    await toFront(h);
    await until(() => c.frames > 0 && page.front, 'shown');
    const check = async (what) => {
        await h.still();
        const slot = page.previewState.slot;
        const want = Preview.render(art, Preview.model((k) => h.settings.get(k), null, page.demoCall));
        assert(Buffer.from(c.res.pixmaps.get(PIX.PREVIEW[slot]).d).equals(Buffer.from(want.buffer)), what + ': the shown pixmap is the whole picture');
        return slot;
    };
    const step = async (what, change) => {
        const n = c.pixels.length;
        change();
        const slot = await check(what);
        return c.pixels.slice(n).map((s) => { assert.strictEqual(s.id, PIX.PREVIEW[slot], what + ': sent to the incoming pixmap'); return s; });
    };
    assert.strictEqual(await check('first'), 0);
    const first = c.pixels.filter((s) => s.id === PIX.PREVIEW[0]);
    assert.deepStrictEqual(first.map((s) => s.rects), [[[0, 0, Preview.W, Preview.H]]], 'the first picture goes whole');
    let sent = await step('lanes off', () => h.settings.set('lanes', false));
    assert.deepStrictEqual(sent.map((s) => s.rects), [[[0, 0, Preview.W, Preview.H]]], 'the second pixmap\'s first picture goes whole');
    sent = await step('lanes on', () => h.settings.set('lanes', true));
    assert.deepStrictEqual(sent, [], 'a picture the pixmap already holds is not sent again');
    const R = Preview.RECT, rect = (r) => [r.x, r.y, r.w, r.h];
    sent = await step('no street name', () => h.settings.set('street', false));
    assert.deepStrictEqual(sent.map((s) => s.rects), [[rect(R.turn), rect(R.row)]], 'only the turn card and the lane row differ from the lanes-off picture');
    sent = await step('no bar', () => h.settings.set('laneBargraph', false));
    assert.deepStrictEqual(sent.map((s) => s.rects), [[rect(R.turn), rect(R.row)]]);
    sent = await step('no own lane', () => h.settings.set('laneCcp', false));
    assert.deepStrictEqual(sent.map((s) => s.rects), [[rect(R.row)]], 'lane settings alone: the lane row alone');
    assert(sent[0].bytes < whole / 10, 'a lane row is a tenth of the picture: ' + sent[0].bytes);
    sent = await step('road view', () => h.settings.set('roadView', true));
    assert.deepStrictEqual(sent.map((s) => s.rects), [[rect(R.context), rect(R.row)]], 'the road, and the lane row over the picture from two changes ago');
    // The HUD off empties every part; on again, the other pixmap still holds the picture.
    sent = await step('off', () => h.settings.set('projection', false));
    assert.deepStrictEqual(sent.map((s) => s.rects), [[rect(R.dock), rect(R.turn), rect(R.context), rect(R.row)]], 'off clears the parts');
    sent = await step('on', () => h.settings.set('projection', true));
    assert.deepStrictEqual(sent, []);
    // A new connection starts with new pixmaps: whole pictures again.
    h.server.drop();
    await until(() => h.server.connections === 2 && page.available, 'reconnected');
    page.visible(true);
    const c2 = h.server.client;
    await until(() => c2.pixels.some((s) => s.id === PIX.PREVIEW[0]), 'preview sent anew');
    assert.deepStrictEqual(c2.pixels.filter((s) => s.id === PIX.PREVIEW[0])[0].rects, [[0, 0, Preview.W, Preview.H]]);
    await h.close();
    console.log('PASS settings page: the preview is sent in parts, each only when the pixmap does not hold it, and always adds up to the whole picture');
}

(async () => {
    await previewParts();
    await errors();
    await inSteps();
    await staleFront();
    await confirmation();
    await fallbacks();
    await handshake();
    await roundTrip();
    await controller();
    await reconnect();
    await idle();
})().catch((e) => { console.error(e); process.exit(1); });
