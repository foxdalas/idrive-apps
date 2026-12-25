'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const SPEC = require('../package/javascript/kit/app-spec.json');
const { spawn } = require('child_process');
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function until(test, name, timeout) {
    const end = Date.now() + (timeout || 3500);
    while (!test()) {
        if (Date.now() > end) throw new Error('Timed out: ' + name);
        await wait(20);
    }
}
const NORMAL = { statusBacklightHUD3: 'HUD_ANZEIGEBEREIT', statusSelectionRadiobuttonHUD: 1, statusStandscreenHUD: 0,
    statusSportDisplayHUD: 1, statusAdditionalDisplayHUD: 1 };
const FIX = { fixType: 'FIX_3D', position: { coordinatesValid: true, latitude: 0, longitude: 0 } };
const LANES = { rows: [{ recommendedCarPositionLaneIndex: 2, lanes: [
    { otherDirections: ['STRAIGHT_ON'] }, { otherDirections: ['STRAIGHT_ON'] },
    { isHighlighted: true, directionsToFollow: ['RIGHT'], otherDirections: ['STRAIGHT_ON'] }
] }] };
function turn(direction, distance, road) {
    return { intersection: { direction: direction || 'RIGHT', formattedDistance: { distance: distance || '150', unit: 'METER' },
        description: { elements: [{ text: road || 'First Street' }] } } };
}
function context() {
    const dataDir = fs.mkdtempSync(path.join('/tmp', 'hud-'));
    const spec = JSON.parse(JSON.stringify(SPEC)), calls = [], handlers = {}, changes = [], values = {}, notes = [], errors = [];
    for (const s of spec.settings) values[s.key] = s.default;
    const settings = { item: (k) => spec.settings.find((s) => s.key === k), get: (k) => values[k],
        set(k, v) { values[k] = v; changes.forEach((f) => f(k, v)); }, onChange: (fn) => changes.push(fn) };
    const signals = {
        watch(iface, instance, fields, log, opts) {
            const sub = { available: true, shutdown() { sub.closed = true; }, opts, fields, iface, instance };
            calls.push(sub);
            for (const name of Object.keys(fields)) (handlers[name] || (handlers[name] = [])).push(sub);
            return Promise.resolve(sub);
        },
        proxy: () => Promise.resolve({ shutdown() {} }), call: () => Promise.reject(new Error('no query response'))
    };
    const log = {};
    for (const k of ['info', 'warn', 'error', 'debug']) log[k] = (line) => {
        notes.push(String(line));
        if (k === 'error') errors.push(String(line));
        if (process.env.HUD_VERBOSE) console.error(k, line);
    };
    const emit = (field, v, filter) => {
        if (!handlers[field]) throw new Error('No subscription: ' + field);
        handlers[field].forEach((sub) => {
            if (!sub.closed && (!filter || sub.iface.endsWith(filter))) sub.fields[field](v);
        });
    };
    const clear = () => {
        emit('statusHUDSelection', NORMAL);
        emit('requestWarnBrakeCoordinatorDisplay', { requestDisplaySymbol: 0 });
        emit('statusRequestEMS', { requestDisplayCentralEmergencyStop: 0 });
        emit('rawPositionData', FIX);
    };
    return { settings, signals, log, dataDir, spec, calls, handlers, emit, clear, notes, errors,
        cleanup() { fs.rmSync(dataDir, { recursive: true, force: true }); } };
}
async function host(ctx, high3) {
    const bin = process.env.HUD_TEST_SERVICE || path.resolve(__dirname, '../../../native/cluster-render/build/host/host_service');
    const socket = path.join(ctx.dataDir, 'render.sock');
    process.env.HUD_CLUSTER_SOCKET = socket;
    process.env.SCREEN_DIR = process.env.MGU_HUD_CLAIMS = ctx.dataDir;
    const p = spawn(bin, [socket], { env: Object.assign({}, process.env, { CR_TEST_HIGH3: high3 ? '1' : '' }) });
    let text = '', err = '';
    p.stdout.on('data', (b) => { text += b; });
    p.stderr.on('data', (b) => { err += b; if (process.env.HUD_VERBOSE) process.stderr.write(b); });
    p.on('error', (error) => { err = error.message; });
    try { await until(() => text.includes('ready'), 'host service'); }
    catch (e) { p.kill(); throw new Error(e.message + ' ' + err); }
    return { p, socket, log: () => err, command: (s) => p.stdin.write(s + '\n'), async close() {
        p.stdin.end('quit\n');
        await until(() => p.exitCode !== null || p.signalCode, 'service shutdown').catch(() => p.kill());
    } };
}
// The app beside a renderer before scene_keep: it never asks for it, so the
// service refuses updates through a lapse, as those did.
function older(client) {
    const send = client._send;
    client._send = function (o) {
        if (o.op === 'hello') { o = Object.assign({}, o); delete o.scene_keep; }
        return send.call(this, o);
    };
}
module.exports = { older, context, host, wait, until, FIX, NORMAL, LANES, turn };
