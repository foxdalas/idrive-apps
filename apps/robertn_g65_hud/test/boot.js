// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Run the installed app's main entry in an isolated unit-like directory.
// The test doubles expose only components declared in our real ID7 resources.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const cp = require('child_process');
const EventEmitter = require('events');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(predicate, what) {
    for (let i = 0; i < 100; ++i) {
        if (predicate()) return;
        await wait(35);
    }
    throw new Error('Did not observe ' + what);
}

async function run(root) {
    const data = path.join(root, 'data'), pkg = path.join(root, 'app');
    process.chdir(data);
    process.env.HUD_CLUSTER_SOCKET = path.join(data, 'offline.sock');
    process.env.SCREEN_DIR = process.env.MGU_HUD_CLAIMS = data;
    process.env.MGU_RENDER_SOCKET = path.join(data, 'no-mgu-render.sock');
    const desc = require(path.join(pkg, 'rhmiData/uiDescriptions/ID7/uiDescription.json'));
    const controls = {}, rhmi = new EventEmitter(), states = [], errors = [];
    let initialized = false, mapped = null, pictures = 0, latest, retired = 0;
    function component(name) {
        const c = controls[name] = new EventEmitter();
        c.name = name;
        c.setValue = (...args) => { c.last = args; return Promise.resolve(); };
        c.updateResources = c.setProperty = c.setRowCount = () => Promise.resolve();
        c.getStringBundle = () => ({ setStrings: () => Promise.resolve() });
    }
    Object.keys(desc.containers).forEach((id) => {
        const s = desc.containers[id];
        component(s.name);
        Object.keys(s.components).forEach((k) => component(s.components[k].name));
    });
    rhmi.getByName = (name) => controls[name];
    // The raw ID7 openState proxy changes the state ID only. It never
    // prepares a state's rows or properties on the application's behalf.
    let prepared = false, logFlushed = false, rejectQr = false, holdQr = false, proceed;
    controls.HUD_LOG.updateResources = () => Promise.resolve().then(() => { prepared = true; });
    rhmi.flush = () => {
        if (prepared && controls.LOG_LINE_0.last) logFlushed = true;
        return Promise.resolve();
    };
    rhmi.openState = (name) => {
        assert(controls[name]);
        assert(prepared, 'load HUD_LOG resources before opening the state');
        assert(logFlushed, 'log rows arrive independently of the QR preview');
        states.push(name);
        return Promise.resolve();
    };
    rhmi.closeState = (name) => { assert.strictEqual(states.pop(), name); return Promise.resolve(); };
    rhmi.mapEntryState = (uuid, state) => { mapped = state.name; return Promise.resolve(); };
    rhmi.getResourceBundle = () => ({
        createResourceHandles(files) {
            if (rejectQr) return Promise.reject(new Error('preview unavailable'));
            if (holdQr) return new Promise((resolve) => { proceed = resolve; });
            latest = fs.readFileSync(files[0]);
            assert.strictEqual(latest.toString('hex', 0, 8), '89504e470d0a1a0a');
            pictures++;
            return Promise.resolve();
        },
        getResourceHandle() { return pictures; },
        destroyResourceHandles() { retired++; return Promise.resolve(); }
    });
    let ready = false, enabled = false;
    const descApp = require(path.join(pkg, 'rhmiData/application.json'));
    const ep = {
        getDescription: () => descApp.application.entryPoints[0],
        async init() { ready = true; },
        async setAvailability(v) { assert(ready && mapped === 'MAIN'); enabled = v === 'ENABLED'; }
    };
    class App extends EventEmitter {
        constructor() {
            super(); this.rhmiApplication = rhmi;
            if (!process.env.HUD_PACKAGE_ENTRY) this.appDescription = descApp;
        }
        getEntryPoints() { return [ep]; }
        start() { return Promise.resolve(); }
        registerActive() { return Promise.resolve(); }
        initialized() {
            assert(prepared, 'the log state must be loaded at initialization');
            initialized = true;
            return Promise.resolve();
        }
    }
    const sdkLog = { debug() {}, info() {}, warn(...args) {
        const msg = args.join(' ');
        if (/no RHMI component|no rhmiData|image MAIN_GFX|no answer from HMI|not a function/.test(msg)) errors.push(msg);
    }, error(...args) { errors.push(args.join(' ')); } };
    const manual = !!process.env.TEST_MANUAL_START;
    if (manual) {
        fs.writeFileSync(path.join(data, 'settings.json'), '{"autoStart":false}');
        process.env.MGU_HUD_CLAIMS = path.join(data, 'manual-boot');
    }
    const main = require(path.join(pkg, 'javascript/main'));
    const ctx = await main({ OnlineApp: App, logging: { getSDKLogger: () => sdkLog } });
    if (manual) {
        assert(initialized && !ctx.background, 'RHMI creation alone does not start HUD');
        const claim = path.join(process.env.MGU_HUD_CLAIMS, ctx.spec.id + '.standing');
        assert(!fs.existsSync(claim));
        controls.MAIN.emit('visible', { visible: true });
        await until(() => controls.STATUS.last, 'manual HUD start');
        await until(() => fs.existsSync(claim), 'claim on first opening only');
        assert.strictEqual(controls.STATUS.last[2], 'Waiting for Cluster renderer');
        assert.deepStrictEqual(errors, []);
        console.log('PASS disabled startup with a ready screen, manual opening');
        return;
    }
    assert(initialized && ctx.background);
    assert.strictEqual(mapped, 'MAIN');
    assert(enabled);
    assert(!ctx.background.client.ready);
    assert.deepStrictEqual(Object.keys(desc.containers), ['1', '16', '86']);
    // No mgu-render here: the tile keeps opening the list.
    assert.strictEqual(ctx.entryState(), null);
    assert.strictEqual(ctx.settings.get('hudLayout'), undefined);
    assert.strictEqual(ctx.settings.get('engineData'), undefined);
    controls.MAIN.emit('visible', { visible: true });
    await until(() => controls.STATUS.last, 'current guidance status');
    assert.strictEqual(controls.STATUS.last[2], 'Waiting for Cluster renderer');
    assert.strictEqual(pictures, 0, 'no dynamic images');
    assert.strictEqual(controls.SET_PROJECTION.last[2], true);
    controls.SET_PROJECTION.emit('action', {});
    await until(() => ctx.settings.get('projection') === false, 'native checkbox');
    await until(() => controls.STATUS.last[2] === 'Off', 'disabled status');
    controls.SET_NAVDIRECTIONS.emit('action', { row: 1 });
    await until(() => ctx.settings.get('navDirections') === 'near', 'native choice');
    assert.strictEqual(controls.SET_NAVDIRECTIONS.last[1], 1);
    controls.SET_NAVDIRECTIONS.emit('action', { row: 5 });
    await wait(60);
    assert.strictEqual(ctx.settings.get('navDirections'), 'near');
    // The G65 theme from the classic list: in use at once.
    const themes = require(path.join(pkg, 'javascript/tokens030'));
    assert.strictEqual(themes.theme(), 'efficient');
    controls.SET_THEMECOLOUR.emit('action', { row: 5 });
    await until(() => ctx.settings.get('themeColour') === 'personal06', 'native colour choice');
    assert.strictEqual(themes.theme(), 'efficient');
    controls.SET_THEME.emit('action', { row: 3 });
    await until(() => themes.theme() === 'personal06', 'the personal theme');
    const saved = JSON.parse(fs.readFileSync(path.join(data, 'settings.json')));
    assert.strictEqual(saved.recordRoad,false);
    controls.SET_RECORDROAD.emit('action', {});
    await until(() => ctx.settings.get('recordRoad') === true, 'opt-in recording');
    assert.strictEqual(saved.overStock, true, 'stand over BMW HUD content by default');
    assert.strictEqual(controls.SET_OVERSTOCK.last[2], true);
    controls.SET_OVERSTOCK.emit('action', {});
    await until(() => ctx.settings.get('overStock') === false, 'yield to BMW HUD content again');
    assert.strictEqual(saved.projection, false);
    assert.strictEqual(saved.navDirections, 'near');
    assert.strictEqual(Object.keys(saved).length, 20);
    controls.MAIN.emit('visible', { visible: false });
    controls.SET_PROJECTION.last = controls.SET_NAVDIRECTIONS.last = null;
    controls.MAIN.emit('visible', { visible: true });
    await until(() => controls.SET_PROJECTION.last && controls.SET_NAVDIRECTIONS.last, 'reopened controls');
    assert.strictEqual(controls.SET_PROJECTION.last[2], false);
    assert.strictEqual(controls.SET_NAVDIRECTIONS.last[1], 1);
    assert.strictEqual(controls.SET_PROJECTION.listenerCount('action'), 1);
    controls.MAIN.emit('visible', { visible: false });
    controls.OPEN_LOG.emit('action', {});
    controls.OPEN_LOG.emit('action', {});
    await until(() => pictures === 1 && controls.LOG_PREVIEW.last, 'local log QR');
    assert.strictEqual(states[0], 'HUD_LOG');
    assert(/mode off/.test(controls.LOG_LINE_0.last[2]));
    assert.strictEqual(controls.SET_PROJECTION.last[2], false);
    ctx.log.event('renderer.disconnected');
    controls.LOG_REFRESH.emit('action', {});
    await until(() => pictures === 2, 'refreshed log QR');
    assert.strictEqual(retired, 1, 'release the old preview');
    assert(/renderer disconnected/.test(controls.LOG_LINE_0.last[2]));
    assert.strictEqual(states.length, 1, 'refresh keeps the page');
    rejectQr = true;
    ctx.log.event('wait.popup');
    controls.HUD_LOG.emit('visible', { visible: true });
    await until(() => /QR unavailable/.test(controls.LOG_PREVIEW.last[2]), 'QR fallback');
    assert(/wait popup/.test(controls.LOG_LINE_0.last[2]), 'fresh text survives QR rejection');
    assert.strictEqual(states.length, 1);
    rejectQr = false;
    prepared = logFlushed = false;
    controls.LOG_LINE_0.last = null;
    ctx.log.event('slot.shown');
    rhmi.emit('restoreHmi');
    await until(() => prepared && logFlushed && pictures === 3, 'restore visible log page');
    assert(/slot shown/.test(controls.LOG_LINE_0.last[2]));
    assert.strictEqual(states.length, 1, 'restore does not push a duplicate page');
    holdQr = true;
    controls.LOG_REFRESH.emit('action', {});
    await until(() => proceed, 'slow preview');
    controls.HUD_LOG.emit('visible', { visible: false });
    rhmi.closeState('HUD_LOG');
    ctx.log.event('turn.shown');
    controls.OPEN_LOG.emit('action', {});
    controls.OPEN_LOG.emit('action', {});
    await wait(10);
    holdQr = false;
    proceed();
    await until(() => pictures === 4 && states.length === 1, 'reopen after a slow preview');
    assert(/turn shown/.test(controls.LOG_LINE_0.last[2]));
    controls.HUD_LOG.emit('visible', { visible: false });
    rhmi.closeState('HUD_LOG');
    ctx.background.stop();
    assert.deepStrictEqual(errors, []);
    console.log('PASS ' + process.version + ' · boot, entry point, settings, log preview, refresh and shutdown');
}

if (process.argv[2]) {
    run(process.argv[2]).then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
} else {
    const root = fs.mkdtempSync(path.join(require('os').tmpdir(), 'g65-boot-'));
    try {
        fs.mkdirSync(path.join(root, 'data'));
        fs.mkdirSync(path.join(root, 'rhmiData/resources'), { recursive: true });
        fs.cpSync(path.resolve(__dirname, '../package'), path.join(root, 'app'), { recursive: true });
        cp.execFileSync(process.execPath, [__filename, root], { stdio: 'inherit', timeout: 20000 });
        cp.execFileSync(process.execPath, [__filename, root], { stdio: 'inherit', timeout: 20000,
            env: Object.assign({}, process.env, { TEST_MANUAL_START: '1' }) });
    } finally { fs.rmSync(root, { force: true, recursive: true }); }
}
