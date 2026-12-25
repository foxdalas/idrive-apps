// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const Projection = require('./projection');
const tokens = require('./tokens030');

function startHud(ctx) {
    let hud;
    try {
        hud = new Projection(ctx);
        hud.start();
        process.once('exit', () => hud.stop());
        return hud;
    } catch (e) {
        if (hud) hud.stop();
        ctx.log.event('app.failed');
        ctx.log.error('HUD failed to start: ' + (e && e.stack || e));
        return null;
    }
}

module.exports = (sdk) => require('./kit/mgu')(sdk).run({
    background(ctx) {
        tokens.follow(ctx.settings);
        if (ctx.settings.get('autoStart') === false) return null;
        return startHud(ctx);
    },
    start(ctx) {
        let hud = ctx.background;
        const logReady = require('./hud_log').install(ctx);
        const screen = ctx.ui.comp('MAIN');
        let visible = false, writing = false, latest = '', rendered = null, page = null;
        // Status is informational only. A slow HMI must never build up
        // an unbounded update queue or hold up a navigation frame.
        const update = () => {
            if (writing || !visible || rendered === latest) return;
            rendered = latest;
            writing = true;
            ctx.ui.text('STATUS', latest).catch((e) => ctx.log.warn('status: ' + e))
                .then(() => { writing = false; update(); });
        };
        const listen = () => hud.onStatus((text) => {
            latest = text;
            const context = hud.pictures.get('context');
            if (context && context.shown && hud.drawn()) {
                if (hud.programme.panel) latest += ' / ' + hud.cameraStatus();
                else if (hud.programme.road) latest += ' / ' + hud.roadStatus();
            }
            if (page) page.status(latest);
            update();
        });
        if (hud) listen();
        // Some background launches have a full RHMI object. With
        // automatic start disabled, wait for an actual page opening.
        const ensure = () => {
            if (hud) return;
            hud = startHud(ctx);
            if (hud) listen();
            else latest = 'Drawing stopped';
        };
        ctx.refresh = () => {
            visible = true;
            ensure();
            rendered = null;
            update();
            ctx.refreshSettings().catch((e) => ctx.log.warn('settings: ' + e));
        };
        if (screen) screen.on('visible', (ev) => {
            visible = !!(ev && ev.visible);
            if (visible) ctx.refresh();
        });
        // The drawn settings page (mgu-render), the list's alternative.
        page = require('./settings/install').install(ctx, () => hud, ensure);
        if (page && latest) page.status(latest);
        return logReady;
    }
});
