// Adapted from the MGU App Kit (MIT), see package/NOTICE.
'use strict';
// Single native RHMI menu. The windshield renderer has a separate
// lifecycle and can run when MainApp starts us without an RHMI state.
const fs = require('fs');
const path = require('path');
const { FileLog } = require('./file_log');
module.exports = function createKit(sdk) {
const { OnlineApp, logging } = sdk;
const sdkLog = logging.getSDKLogger();
const SPEC = JSON.parse(fs.readFileSync(path.join(__dirname, 'app-spec.json'), 'utf8'));

SPEC.version = require('../../package.json').version;

/* ---------------- paths ---------------- */
// cwd of an OAP app is oap_<uid>/data; source is oap_<uid>/source
const APP_ROOT = path.resolve(__dirname, '..', '..', '..');
const DATA_DIR = fs.existsSync(path.join(APP_ROOT, 'data')) ? path.join(APP_ROOT, 'data') : process.cwd();
/* ---------------- logging: SDK logger (DLT) + small rotating file ---------------- */
const LOG_FILE = path.join(DATA_DIR, SPEC.id + '.log');
const fileLogs = new FileLog(LOG_FILE);
function fileLog(level, msg) { fileLogs.write(new Date().toISOString() + ' ' + level + ' ' + msg + '\n'); }
// The SDK can swallow the first RHMI resource error and fail later with a misleading
// null entry-point factory. Preserve the original warnings/errors in the app log.
['warn', 'error'].forEach((level) => {
    const original = sdkLog[level];
    sdkLog[level] = (...args) => {
        const message = args.map((x) => x && x.stack || String(x)).join(' ');
        if (message.indexOf(SPEC.id + ': ') !== 0) fileLog('SDK_' + level.toUpperCase(), message);
        return original.apply(sdkLog, args);
    };
});
// ...and the SDK's info lines that say why it did not create the app's screens (a CONFIG_STATE start, a
// resource error, or a newer SDK's "conditionalLoading rhmiLoadingEnabled skipping loading": issue #39)
{
    const original = sdkLog.info;
    sdkLog.info = (...args) => {
        const message = args.map((x) => x && x.stack || String(x)).join(' ');
        if (/conditionalLoading|_createRhmiApplication/.test(message) && message.indexOf(SPEC.id + ': ') !== 0) fileLog('SDK_INFO', message);
        return original.apply(sdkLog, args);
    };
}
const log = {};
const { valid } = require('../hud_log');
log.unwritten = () => fileLogs.unwritten();
log.trouble = () => fileLogs.trouble();
// Never record a raw string from the navigation provider as a HUD event.
// The ordinary log is private and can include unrelated SDK messages.
log.event = (event) => {
    if (valid(event)) fileLog('HUD', SPEC.version + ' ' + event);
};
['error', 'warn', 'info', 'debug'].forEach((lvl) => {
    log[lvl] = (...a) => {
        const msg = a.map((x) => (x && x.stack) ? x.stack : (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(' ');
        try { sdkLog[lvl](SPEC.id + ': ' + msg); } catch (e) {}
        if (lvl !== 'debug' || process.env.MGU_DEBUG) fileLog(lvl.toUpperCase(), msg);
    };
});

// crashes otherwise only reach DLT; keep the reason next to the app's log
process.on('uncaughtException', (e) => { fileLogs.finish(); fileLog('FATAL', 'uncaught: ' + (e && e.stack || e)); process.exit(1); });
process.on('exit', (code) => {
    fileLogs.finish();     // from here each line is written at once
    log.event(code ? 'app.failed' : 'app.stop');
    fileLog(code ? 'FATAL' : 'INFO', 'exit code ' + code + ' rss=' + Math.round(process.memoryUsage().rss / 1048576) + 'MB');
});

/* ---------------- settings (persisted in data/settings.json) ---------------- */
class Settings {
    constructor(schema) {
        this.schema = schema || [];
        this.file = path.join(DATA_DIR, 'settings.json');
        this.values = {};
        this.listeners = [];
        for (const s of this.schema) this.values[s.key] = s.default;
        let saved = {};
        try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')) || {}; } catch (e) {}
        for (const s of this.schema) {
            // A transient setting (a test) starts at its default each run.
            if (s.transient) continue;
            const v = saved[s.key];
            if (s.type === 'bool' ? typeof v === 'boolean' : s.options.some((o) => o[0] === v))
                this.values[s.key] = v;
        }
        // Keep a deliberate Off from the previous layout picker. Never
        // copy old instrument, diagnostic or theme settings into a new save.
        if (saved.hudLayout === 'off' || (saved.byMode &&
            ['inComfort', 'inSport', 'inEco', 'inElectric', 'inHybrid'].some((k) => saved[k] === 'off')))
            this.values.projection = false;
    }
    get(key) { return this.values[key]; }
    set(key, value) {
        this.values[key] = value;
        const kept = {};
        for (const k of Object.keys(this.values)) { const s = this.item(k); if (!s || !s.transient) kept[k] = this.values[k]; }
        try { fs.writeFileSync(this.file, JSON.stringify(kept, null, 1)); } catch (e) { log.warn('settings save: ' + e); }
        this.listeners.forEach((fn) => { try { fn(key, value); } catch (e) { log.error(e); } });
    }
    onChange(fn) { this.listeners.push(fn); }
    item(key) { return this.schema.find((s) => s.key === key); }
}

class Ui {
    constructor(app) { this.rhmi = app.rhmiApplication; }
    comp(name) {
        const c = this.rhmi && this.rhmi.getByName(name);
        if (!c) log.warn('no RHMI component named ' + name);
        return c;
    }
    _try(what, p) {
        let timer;
        const slow = new Promise((res) => { timer = setTimeout(() => { log.warn(what + ': no answer from HMI after 4 s'); res(); }, 4000); });
        return Promise.race([Promise.resolve(p), slow]).catch((e) => log.warn(what + ': ' + e)).then((v) => { clearTimeout(timer); return v; });
    }

    text(name, text) {
        const c = this.comp(name);
        return c ? this._try('text ' + name, c.setValue(0, 'Text', text, 'Text')) : Promise.resolve();
    }
    selected(name, row) {
        const c = this.comp(name);
        return c ? this._try('selected ' + name, c.setValue('SelectedItem', row, 'UInt')) : Promise.resolve();
    }
    checked(name, on, row) {
        const c = this.comp(name);
        if (!c) return Promise.resolve();
        // setValue creates the row if needed (setRowSelected only checks and fails)
        const p = c.setValue(row || 0, 'eParam_RowSelected', !!on, 'Bool');
        return this._try('checked ' + name, p);
    }
    /** Click handler; fn({ row, value }) */
    onClick(name, fn) {
        const c = this.comp(name);
        if (c) c.on('action', (ev) => { log.info('click ' + name); Promise.resolve().then(() => fn(ev || {})).catch((e) => log.error('click ' + name, e)); });
    }
}

function wireSettings(ctx) {
    const { ui, settings } = ctx;
    const rows = settings.schema.map((s) => {
        const name = 'SET_' + s.key.toUpperCase();
        const value = () => settings.get(s.key);
        const refresh = () => s.type === 'bool' ? ui.checked(name, value()) :
            ui.selected(name, s.options.findIndex((o) => o[0] === value()));
        ui.onClick(name, (ev) => {
            if (s.type === 'bool') settings.set(s.key, !value());
            else if (Number.isInteger(ev.row) && s.options[ev.row]) settings.set(s.key, s.options[ev.row][0]);
            return refresh();
        });
        return refresh;
    });
    // A transient setting (a test) can be switched off by the app itself:
    // show that on its row.
    settings.onChange((key) => {
        const i = settings.schema.findIndex((s) => s.key === key);
        if (i >= 0 && settings.schema[i].transient) rows[i]();
    });
    // MainApp reloads the resource defaults when the tile is reopened.
    // Only reapply the values. Registering another action would toggle twice.
    ctx.refreshSettings = () => Promise.all(rows.map((refresh) => refresh()));
    return ctx.refreshSettings();
}

async function run(impl) {
    try { return await runInner(impl); } catch (e) {
        // log only: no process.exit here. On the car an unexpected exit makes CorruptAppsHandler
        // wipe the app's data, and a second one uninstalls a custom app.
        fileLog('FATAL', 'start failed: ' + (e && e.stack || e));
        throw e;
    }
}
async function runInner(impl) {
    const app = new OnlineApp();
    log.info('starting ' + SPEC.id + ' ' + SPEC.version);
    log.event('app.start');
    // interfaces this unit lacks, which the installer left out (app.json "_optional")
    try {
        const missing = JSON.parse(fs.readFileSync(path.join(__dirname, 'missing-interfaces.json'), 'utf8'));
        Object.keys(missing).forEach((i) => log.warn('this unit has no ' + i + ' - running without it: ' + missing[i]));
    } catch (e) { /* none missing */ }
    // lifecycle as BMW's M Laptimer does it: report ACTIVE as soon as the app
    // status channel is up (otherwise MainApp stops the app right after start),
    // report HMI visibility, and exit when MainApp asks us to shut down
    const active = () => Promise.resolve().then(() => app.registerActive())
        .then(() => log.info('registered active')).catch((e) => log.warn('registerActive: ' + e));
    app.on('appStatusProxyReady', active);
    app.on('shutdown', () => { log.info('shutdown requested by MainApp'); setTimeout(() => process.exit(0), 200); });
    await app.start();
    active();
    const settings = new Settings(SPEC.settings);
    // impl.background(bg): what the app does with or without its screens (app.json "autostart": true, an app the
    // platform starts by itself); bg = { app, log, settings, signals, spec, dataDir }. What it returns is
    // ctx.background for impl.start. From the upstream MGU App Kit (issue #16).
    let background = null;
    if (impl && impl.background) {
        try {
            background = await impl.background({ app, log, settings, signals: require('./signals'), spec: SPEC, dataDir: DATA_DIR });
        } catch (e) { log.error('background start: ' + (e && e.stack || e)); }
        if (!app.rhmiApplication) { log.info('no screens for this start: running in the background'); return; }
    }
    if (!app.rhmiApplication) {
        // The SDK did not create the app's screens: nothing can be shown. Stay up (idle) rather than throw: a
        // crash makes CorruptAppsHandler wipe the app's data, and a second one uninstalls it (issue #39).
        log.error('the SDK created no RHMI application, so the app has no screens and does not start. ' +
            'Causes: the SDK config has rhmiLoadingEnabled off (an SDK extracted from a newer donor app; build.py ' +
            'turns it on - rebuild the app), a CONFIG_STATE start, or the HMI could not load the app\'s resources ' +
            '(see the SDK_ lines above). Idle until MainApp stops it.');
        return;
    }
    const ui = new Ui(app);
    const ctx = { app, ui, log, settings, background, spec: SPEC, dataDir: DATA_DIR, signals: require('./signals') };
    ui.rhmi.on('applicationStackChanged', (stack) => {
        const shown = stack && Object.keys(stack).length > 0 && ('ROOT_APP' in stack);
        Promise.resolve().then(() => (shown ? app.registerHmiVisible() : app.unregisterHmiVisible()))
            .catch((e) => log.warn('hmi visible: ' + e));
    });
    // entry points (tiles): map them to the main screen once, up front, like
    // BMW's own apps do; a tap then only opens the mapped state
    const mainName = (SPEC.screens && SPEC.screens[0] && SPEC.screens[0].name) || 'MAIN';
    // MainApp hands us the public entry and its description on iDrive 7.
    // A unit may keep the resource directory outside the package.
    let appDesc = app.appDescription;
    if (!appDesc || !appDesc.application) {
        for (const dir of [APP_ROOT, path.resolve(__dirname, '../..')]) {
            try {
                appDesc = JSON.parse(fs.readFileSync(path.join(dir, 'rhmiData', 'application.json'), 'utf8'));
                if (appDesc.application) break;
            } catch (e) { /* try the other layout */ }
        }
    }
    const entries = appDesc && appDesc.application && appDesc.application.entryPoints || [];
    const entryUuids = entries.map((e) => e.uuid);
    const supplied = typeof app.getEntryPoints === 'function' ? app.getEntryPoints() || [] : [];
    const mainState = ui.comp(mainName);
    const mapped = {};
    if (!entryUuids.length) log.warn('No entry point description');
    await Promise.all(entryUuids.map(async (uuid) => {
        try {
            const ep = supplied.find((e) => e.getDescription && e.getDescription().uuid === uuid);
            if (ep && ep.init) await ep.init();
            await ui.rhmi.mapEntryState(uuid, mainState);
            mapped[uuid] = mainName;
            if (ep && ep.setAvailability) await ep.setAvailability('ENABLED');
            log.info('mapped entry ' + uuid + ' -> ' + mainName);
        } catch (e) { log.error('map entry state', e); }
    }));
    let opening = null;
    // tries: right after a tap started the app the HMI can still refuse the state (INVALID_UUID /
    // INVALID_COMPONENTID) - then it is asked again, 0.8 s apart, instead of needing a second tap.
    // ctx.entryState(): the state a tap opens (the app's own drawn page
    // while it is available, impl.start sets it); MAIN otherwise, and when
    // opening that page failed (main).
    const openEntry = (uuid, tries, main) => {
        if (opening) return opening;   // MainApp can send the same tap twice
        let again = false, list = false;
        const wanted = !main && ctx.entryState && ctx.entryState();
        const name = wanted && ui.rhmi.getByName(wanted) ? wanted : mainName;
        const state = name === mainName ? mainState : ui.comp(name);
        const map = mapped[uuid] === name ? Promise.resolve() : ui.rhmi.mapEntryState(uuid, state).then(() => { mapped[uuid] = name; });
        opening = map
            .then(() => (state && state.updateResources ? state.updateResources().catch(() => {}) : null))
            .then(() => ui.rhmi.openEntryState(uuid))
            .then(() => { if (ctx.refresh && name === mainName) return ctx.refresh(); })
            .catch((e) => {
                if ((tries || 1) > 1 && /INVALID/.test(String(e && e.message ? e.message : e) + ' ' + JSON.stringify(e || {}))) again = true;
                else if (name !== mainName) { log.warn('open ' + name + ' failed, opening ' + mainName + ': ' + (e && e.message || e)); list = true; }
                else log.error('open entry state', e);
            })
            .then(() => {
                opening = null;
                if (again) setTimeout(() => openEntry(uuid, tries - 1, main), 800);
                else if (list) openEntry(uuid, tries, true);
            });
        return opening;
    };
    app.on('entryPointExecute', (uuid, reason, name) => {
        log.info('entry point ' + name + ' (' + reason + ')');
        openEntry(uuid);
    });

    // never let a UI call that the HMI does not answer block the app start:
    // MainApp shows "loading app" until initialized() is called
    const step = (what, p, ms) => {
        let timer;
        return Promise.race([
            Promise.resolve(p).then(() => log.info(what + ' done')),
            new Promise((res) => { timer = setTimeout(() => { log.warn(what + ' still pending after ' + ms + ' ms, continuing'); res(); }, ms); }),
        ]).catch((e) => log.error(what, e)).then(() => clearTimeout(timer));
    };
    if (mainState && mainState.updateResources) await step('screen resources', mainState.updateResources(), 4000);
    await step('settings screen', wireSettings(ctx), 3000);
    if (impl && impl.start) await step('app start', Promise.resolve().then(() => impl.start(ctx)), 5000);
    await app.initialized();
    log.event('app.ready');
    log.info('initialized (start reason ' + app.startReason + ')');
    // launched by a tile tap / bookmark: the execute event came before we
    // listened, so open the screen ourselves (M Laptimer does the same)
    const lastEntry = app.getLastExecutedEntryPointUuid && app.getLastExecutedEntryPointUuid();
    if (lastEntry && ['ENTRY_POINT', 'BOOKMARK', 'LUM'].indexOf(String(app.startReason)) >= 0) openEntry(lastEntry, 6);
    process.on('unhandledRejection', (e) => log.error('unhandled', e));
    return ctx;
}

return { run, log, Settings, SPEC };
};
