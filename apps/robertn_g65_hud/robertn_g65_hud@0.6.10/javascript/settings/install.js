// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The drawn settings page in the app: its RHMI state (SETTINGS, the wide
// embed template), the tile opening it while it is available, and the
// way back to the classic list (MAIN) on any trouble.
const { SettingsPage } = require('./page');

const shownOf = (ev) => !!ev && (ev.visible === true || ev.visible === 1 || ev.visible === 'true');

// hud(): the running Projection or null; ensureHud(): start it as opening MAIN would.
function install(ctx, hud, ensureHud) {
    const { ui, log } = ctx;
    const rhmi = ui.rhmi, state = rhmi && rhmi.getByName('SETTINGS');
    if (!state || process.env.G65_SETTINGS_PAGE === '0') return null;
    const page = new SettingsPage({ settings: ctx.settings, spec: ctx.spec, log, hud });
    let listing = null;
    const openList = () => {
        if (listing) return listing;
        listing = Promise.resolve().then(() => rhmi.openState('MAIN'))
            .then(() => { if (ctx.refresh) return ctx.refresh(); })
            .catch((e) => log.warn('settings page: open the list: ' + (e && e.message || e)))
            .then(() => { listing = null; });
        return listing;
    };
    page.on('fallback', () => { if (page.shown) openList(); });
    page.on('action', (id) => {
        if (id === 'log' && ctx.openLog) ctx.openLog();
        else if (id === 'list') openList();
    });
    state.on('visible', (ev) => {
        const on = shownOf(ev);
        if (on && ensureHud) { try { ensureHud(); } catch (e) { log.warn('settings page: HUD start: ' + e); } }
        page.visible(on);
    });
    ctx.entryState = () => (page.available ? 'SETTINGS' : null);
    ctx.settingsPage = page;
    page.start();
    process.once('exit', () => page.stop());
    return page;
}

module.exports = { install };
