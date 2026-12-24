// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The settings page against the fake mgu-render, with a manual clock and
// recorded settings, for the tests and tools/settings-shots.js.
const { FakeRender } = require('./settings_fake');
const { rasterise } = require('./settings_raster');
const { SettingsPage } = require('../package/javascript/settings/page');
const SPEC = require('../package/javascript/kit/app-spec.json');

const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function until(test, what, ms) {
    const end = Date.now() + (ms || 3000);
    while (!test()) {
        if (Date.now() > end) throw new Error('Timed out: ' + what);
        await wait(5);
    }
}

function fakeSettings(spec) {
    const values = {}, listeners = [], changes = [];
    for (const s of spec.settings) values[s.key] = s.default;
    return { schema: spec.settings, values, changes, get: (k) => values[k], item: (k) => spec.settings.find((s) => s.key === k),
        set(k, v) { values[k] = v; changes.push([k, v]); listeners.forEach((fn) => fn(k, v)); }, onChange: (fn) => listeners.push(fn) };
}

async function setup(opts) {
    opts = opts || {};
    const server = new FakeRender(opts.server);
    await server.listen();
    const clock = { now: 1e6 };
    const spec = Object.assign({}, SPEC, { version: '0.4.0' });
    const settings = opts.settings || fakeSettings(spec);
    const notes = [];
    const log = { info: (m) => notes.push(m), warn: (m) => notes.push(m), error: (m) => notes.push(m) };
    const page = new SettingsPage({ settings, spec, log, hud: opts.hud || (() => null), clock: () => clock.now,
        path: opts.path || server.path, retry: opts.retry, grantMs: opts.grantMs, confirmMs: opts.confirmMs });
    const events = { fallback: [], available: [], action: [] };
    page.on('fallback', (w) => events.fallback.push(w));
    page.on('available', (v) => events.available.push(v));
    page.on('action', (a) => events.action.push(a));
    const h = { server, page, settings, clock, notes, events, wait, until,
        // let every animation finish
        settle() { clock.now += 10000; },
        async frame() {
            const c = server.client, n = c.frames;
            server.tick(c);
            await until(() => c.frames > n || (!page.dirty && page.settled && !page.inflight), 'a frame');
            return c.frame;
        },
        // the next frame after the current animations settle
        async still() {
            h.settle();
            page._invalidate();
            const c = server.client;
            if (page.inflight) server.tick(c);
            const n = c.frames;
            await until(() => c.frames > n, 'a still frame');
            return c.frame;
        },
        shot(frame) { return rasterise(frame || server.client.frame, 1920, 632, server.client.res); },
        async close() { page.stop(); await server.close(); }
    };
    if (opts.start !== false) {
        page.start();
        await until(() => page.available || opts.unavailable, 'available');
    }
    return h;
}

// Bring a shown page to the front, once the renderer has answered its SHOW
// (on screen, not yet in front): a state sent before that would be
// overtaken by the answer.
async function toFront(h, extra) {
    await until(() => h.page.confirmed, 'the renderer confirms the page');
    h.server.state(null, Object.assign({ front: 1 }, extra || {}));
}

module.exports = { setup, fakeSettings, wait, until, toFront };
