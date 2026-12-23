// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A Projection with a recording client and a scripted navigation source,
// driven by a manual clock. No renderer process is involved.
const Nav = require('../package/javascript/nav');
const Projection = require('../package/javascript/projection');
const { context } = require('./fixture');

function harness(settings) {
    const clock = { now: 10000 };
    Nav.mono = () => clock.now;
    const ctx = context();
    for (const key of Object.keys(settings || {})) ctx.settings.set(key, settings[key]);
    const hud = new Projection(ctx);
    const ops = [], images = new Map();
    let next = 1;
    const c = hud.client;
    Object.assign(c, { ready: true, g65: true, g65Frame: true,
        image: (opts) => { const r = next++; images.set(r, opts); ops.push(['image', r, opts]); return r; },
        pixels: (r, px) => { ops.push(['pixels', r, px]); return true; }, queued: () => false,
        drop: (r) => ops.push(['drop', r]), opacity: (r, v) => ops.push(['opacity', r, v]),
        animate: (r, track) => ops.push(['animate', r, track]), stopAnimations: (r) => ops.push(['stop', r]),
        heartbeat() {}, close() {}, connect() {} });
    const nav = { show: null, recalc: null, camera: null, curve: null, passive: null,
        routing: () => !!nav.show, view: () => ({ show: nav.show, giveWay: false }),
        recalculating: () => nav.recalc, laneStatus: () => ({}), cameraStatus: () => 'empty', stop() {} };
    hud.directions = { routing: () => nav.routing(), view: (m) => nav.view(m), recalculating: () => nav.recalc,
        camera: () => nav.camera, curve: () => nav.curve, passive: () => nav.passive,
        laneStatus: () => ({}), cameraStatus: () => 'empty', stop() {} };
    Object.assign(hud.sources, { mode: 'normal', brake: 0, emergency: 0 });
    hud.started = true;
    hud.nextClaim = Infinity;
    const tick = (ms) => {
        clock.now += ms == null ? 50 : ms;
        hud._tick();
        for (const p of hud.pictures.values()) if (!p.shown) c.emit('layer', p.ref, 'shown');
    };
    const last = (name) => {
        const pic = hud.pictures.get(name);
        if (!pic) return null;
        for (let i = ops.length - 1; i >= 0; --i) if (ops[i][0] === 'pixels' && ops[i][1] === pic.ref) return ops[i][2];
        return null;
    };
    return { hud, ctx, nav, ops, images, clock, tick, last, client: c };
}
module.exports = { harness };
