'use strict';
// Real service, transport, event loop and app. Only the display port/GPU
// and SOME/IP input values are test doubles. Run outside the installed app.
const assert = require('assert');
const F = require('./fixture');
const Projection = require('../package/javascript/projection');
const { ClusterRender: Client } = require('../../../native/cluster-render/js/cluster_render_client');
const { wait, until } = F;
const manifest = require('../package/manifest.json');

// The installer builds the unit's field list from the manifest. A test bus
// that accepts every subscription could hide a missing field in the app.
function checkSubscriptions(ctx) {
    for (const { iface, instance, fields, opts } of ctx.calls) {
        const grant = manifest.proxies[iface];
        assert(grant, 'Missing proxy ' + iface);
        if (grant === '*') continue;
        const allowed = [].concat(grant.instances || []);
        assert(allowed.includes('*') || allowed.includes(instance), iface + ' instance ' + instance);
        for (const name of Object.keys(fields)) {
            const attr = grant.attributes && grant.attributes[name];
            assert(attr && attr.includes('s'), 'Missing subscription ' + iface + '.' + name);
            if (opts && opts.pollMs) assert(attr.includes('r'), 'Missing getter ' + iface + '.' + name);
        }
    }
}

async function session(high3, action) {
    const ctx = F.context(), host = await F.host(ctx, high3);
    const others = [], states = [];
    let hud;
    try {
        hud = new Projection(ctx);
        hud.client.on('target', (name, state) => { if (name === 'hud') states.push(state); });
        hud.start();
        await until(() => hud.client.ready, 'connected');
        await until(() => ctx.handlers.rawPositionData, 'live subscriptions');
        const other = async (id) => {
            const c = new Client(id, host.socket);
            others.push(c);
            const state = {};
            c.on('layer', (ref, value) => { state[ref] = value; });
            c.connect();
            await until(() => c.ready, id);
            return { c, state };
        };
        await action(hud, ctx, host, states, other);
        checkSubscriptions(ctx);
        assert.strictEqual(hud.failed, undefined);
        assert.deepStrictEqual(ctx.errors, []);
    } catch (e) {
        console.error(ctx.notes.slice(-10).join('\n'));
        console.error(host.log().split('\n').slice(-14).join('\n'));
        throw e;
    } finally {
        others.forEach((c) => c.close());
        if (hud) hud.stop();
        await host.close();
        ctx.cleanup();
    }
}

async function turns(h, ctx, host, states) {
    const { emit } = ctx;
    assert.strictEqual(h.client.g65, true);
    assert.strictEqual(h.client.layers.size, 0);
    emit('statusHUDSelection', F.NORMAL);
    assert.strictEqual(h.programme.state, 'waiting-alerts');
    ctx.clear();
    await until(() => h.drawn(), 'marker visible');
    assert.strictEqual(h.programme.state, 'marker');
    await until(() => host.log().includes('G65 HUD: programme marker '), 'support log transition');
    assert(!host.log().includes('First Street'));
    await until(() => h.client.layers.size === 0, 'position TTL', 3000);
    assert.strictEqual(h.programme.state, 'no-fix');
    emit('guidanceState', 'ACTIVE');
    emit('conclusiveDart', { maneuver: F.turn() });
    emit('currentLaneGuiding', F.LANES, '.Guidance');
    await until(() => h.drawn() && h.pictures.size === 2, 'two guidance layers', 5500);
    const primary = h.pictures.get('turn').ref, row = h.pictures.get('row').ref;
    const picture = () => h.client.layers.get(primary);
    const first = Buffer.from(picture().image);
    const animation = picture().nextAnim;
    states.length = 0;
    emit('conclusiveDart', { maneuver: F.turn('RIGHT', '125') });
    await until(() => !first.equals(picture().image), 'new distance');
    assert.strictEqual(picture().nextAnim, animation);
    assert.strictEqual(h.pictures.get('row').ref, row);
    assert.ok(h.drawn());
    ctx.settings.set('lanes', false);
    assert.strictEqual(h.pictures.size, 1);
    ctx.settings.set('lanes', true);
    assert.strictEqual(h.pictures.size, 2);
    emit('currentLaneGuiding', { rows: [] }, '.Guidance');
    await until(() => h.pictures.size === 1, 'lane withdrawal');
    emit('conclusiveDart', { maneuver: F.turn('LEFT', '80', 'Second Street') });
    await until(() => picture().nextAnim > animation, 'next step motion');
    await wait(300);
    assert.strictEqual(h.pictures.get('turn').ref, primary);
    assert.deepStrictEqual(states.filter((s) => s !== 'shown'), []);
    assert.ok(h.drawn());
    host.command('alert');
    await until(() => !h.drawn(), 'OEM alert');
    host.command('clear');
    await until(() => h.drawn(), 'return after OEM alert', 6000);
    emit('requestWarnBrakeCoordinatorDisplay', { requestDisplaySymbol: 11 });
    assert.strictEqual(h.client.layers.size, 0);
    emit('requestWarnBrakeCoordinatorDisplay', { requestDisplaySymbol: 255 });
    assert.strictEqual(h.programme.state, 'warning');
    emit('statusRequestEMS', { requestDisplayCentralEmergencyStop: 2 });
    emit('requestWarnBrakeCoordinatorDisplay', { requestDisplaySymbol: 0 });
    assert.strictEqual(h.client.layers.size, 0);
    ctx.handlers.statusRequestEMS[0].opts.availability(false);
    assert.strictEqual(h.programme.state, 'warning');
    emit('statusRequestEMS', { requestDisplayCentralEmergencyStop: 0 });
    assert.strictEqual(h.programme.state, 'waiting-alerts');
    ctx.clear();
    await until(() => h.pictures.has('turn'), 'turn restored');
    emit('statusHUDSelection', Object.assign({}, F.NORMAL, { statusSportDisplayHUD: 2 }));
    assert.strictEqual(h.client.layers.size, 0);
    emit('guidanceState', 'INACTIVE');
    emit('statusHUDSelection', F.NORMAL);
    await until(() => h.pictures.has('marker'), 'route ended');
    ctx.handlers.statusHUDSelection[0].opts.availability(false);
    assert.strictEqual(h.client.layers.size, 0);
    assert.strictEqual(h.programme.state, 'waiting-hud');
    console.log('PASS turns, lane changes, motion, TTL, slot priority and warning latches');
}
async function dashboards(h, ctx) {
    const { emit, settings } = ctx;
    ctx.clear();
    emit('statusVehicleDynamicEngine', { displaySportEnginePower: 83, displaySportEngineTorque: 58 });
    assert.strictEqual(h.sportPower, 83);
    assert.strictEqual(h.sportTorque, 58);
    emit('statusVehicleDynamicEngine', { displaySportEnginePower: 255, displaySportEngineTorque: 255 });
    assert.strictEqual(h.sportPower, null);
    assert.strictEqual(h.sportTorque, null);
    emit('dataDisplayGearbox', { displayProgramGearbox: 'S_MINUS_PROGRAMM' });
    assert.strictEqual(h.program, 'S');
    emit('dataDisplayGearbox', { displayProgramGearbox: 2 });
    assert.strictEqual(h.program, 'M');
    emit('dataDisplayGearbox', { displayProgramGearbox: 7 });
    assert.strictEqual(h.program, null);
    const units = (p, t) => emit('statusNewCurrentUnitsStatusExt',
        { unitOfMeasurementAirPressure: p, unitOfMeasurementTemperature: t });
    const tyre = (p, t) => {
        emit('statusTyrePressure', { actualValuePressureTyreFLH: p });
        emit('statusTyreTemperature', { actualValueTemperatureTyreRRH: t });
    };
    tyre(22, 65);
    assert.strictEqual(h._tyre('p', 'FL'), null);
    assert.strictEqual(h._tyre('t', 'RR'), null);
    units('BAR', 'C');
    tyre(22, 65);
    assert.strictEqual(h._tyre('p', 'FL'), 2.2);
    assert.strictEqual(h._tyre('t', 'RR'), 25);
    units(3, 2);
    assert.strictEqual(h._tyre('p', 'FL'), null);
    assert.strictEqual(h._tyre('t', 'RR'), null);
    tyre(320, 117);
    assert(Math.abs(h._tyre('p', 'FL') - 2.2063) < 0.001);
    assert.strictEqual(h._tyre('t', 'RR'), 25);
    h.tyres.p.at -= 25000;
    assert.strictEqual(h._tyre('p', 'FL'), null);
    tyre(65532, 65535);
    assert.strictEqual(h._tyre('p', 'FL'), null);
    assert.strictEqual(h._tyre('t', 'RR'), null);
    units('KPA', 'C');
    tyre(2200, 65);
    assert.strictEqual(h._tyre('p', 'FL'), 2.2);
    ctx.handlers.statusTyrePressure[0].opts.availability(false);
    assert.strictEqual(h._tyre('p', 'FL'), null);
    assert.strictEqual(h._tyre('t', 'RR'), null);
    emit('dataDisplayGearbox', { displayProgramGearbox: 2 });
    emit('statusVehicleDynamicEngine', { displaySportEnginePower: 83, displaySportEngineTorque: 58 });
    ctx.handlers.dataDisplayGearbox[0].opts.availability(false);
    ctx.handlers.statusVehicleDynamicEngine[0].opts.availability(false);
    assert.strictEqual(h.program, null);
    assert.strictEqual(h.sportTorque, null);
    console.log('PASS manifest subscriptions, gearbox, power, torque, tyre units and provider loss');
    emit('statusEngineSpeed2', { actualValueRPMEngineCrankshaft: 10600 });
    emit('statusEngineTemperature', { temperatureEngineDrive: 135, temperatureEngineOilDrive: 145 });
    emit('statusCarSpeed2', { speedVehicleCentreOfGravity: 64 * 70 });
    emit('statusGearboxDrive', { statusActualGearDrive: 'G4', statusActualStageDrive: 4 });
    assert.strictEqual(h.car.data().gear, 4);
    assert.strictEqual(h.car.data().speed, 70);
    settings.set('hudLayout', 'grid');
    assert.strictEqual(h.programme.state, 'park-only');
    assert.strictEqual(h.client.layers.size, 0);
    emit('statusGearboxDrive', { statusActualGearDrive: 'N_OR_P', statusActualStageDrive: 1 });
    emit('statusCarSpeed2', { speedVehicleCentreOfGravity: 0 });
    for (const kind of ['grid', 'wincal']) {
        settings.set('hudLayout', kind);
        await until(() => h.pictures.has('calibration'), 'parked calibration');
    }
    emit('statusCarSpeed2', { speedVehicleCentreOfGravity: 65535 });
    await until(() => h.client.layers.size === 0, 'invalid speed hides grid');
    assert.strictEqual(h.car.data().speed, undefined);
    for (const profile of Projection.PROFILES) {
        settings.set('hudLayout', profile);
        await wait(140);
        assert.strictEqual(h.programme.profile, profile);
        assert.ok(h.widgets.size && h.client.layers.size, profile + ' widgets');
        assert.strictEqual(h.clients.length, 1);
        assert.ok(!h.refused && !h.failed && !h.problem, profile + ' rejected');
        const b = h._placedBox(), r = Projection.BAND;
        assert.ok(b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h, profile + ' bounds ' + JSON.stringify(b));
    }
    await until(() => h.drawn(), 'telemetry shown', 5000);
    emit('statusRequestEMS', { requestDisplayCentralEmergencyStop: 1 });
    assert.strictEqual(h.widgets.size, 0);
    assert.deepStrictEqual(Array.from(h.client.layers.values()).filter((l) => l.kind !== 'asset').map((l) => l.kind), []);
    settings.set('projection', false);
    ctx.clear();
    assert.strictEqual(h.programme.state, 'off');
    console.log('PASS twelve layouts, one connection, two parked alignment views, power switch');
}
async function arbitration(h, ctx, host, states, other) {
    ctx.settings.set('projection', false);
    ctx.clear();
    const maps = await other('waze-on-cluster');
    const old = maps.c.image({ target: 'hud', x: 0, y: 104, w: 800, h: 72, klass: 'content' });
    maps.c.pixels(old, null, Buffer.alloc(800 * 72 * 4, 190));
    await until(() => maps.state[old] === 'shown', 'Maps marker');
    ctx.clear();
    ctx.settings.set('projection', true);
    await until(() => h.drawn() && maps.state[old] !== 'shown', 'separate HUD wins', 5000);
    ctx.emit('statusRequestEMS', { requestDisplayCentralEmergencyStop: 1 });
    await wait(300);
    assert.ok(!h.drawn() && maps.state[old] !== 'shown', 'Maps must not flash on withdrawal');
    ctx.settings.set('hudLayout', 'daily');
    ctx.clear();
    await until(() => h.drawn(), 'dashboard restored', 5000);
    const app = await other('example');
    const second = app.c.image({ target: 'hud', x: 182, y: 100, w: 64, h: 64 });
    app.c.pixels(second, null, Buffer.alloc(64 * 64 * 4, 128));
    await until(() => app.state[second] === 'shown' && !h.drawn(), 'other app wins', 5000);
    assert.notStrictEqual(maps.state[old], 'shown');
    app.c.drop(second);
    await until(() => h.drawn(), 'dashboard after other app', 5000);
    clearInterval(h.tickTimer); // deliberate producer freeze with the socket still open
    h.client.once('disconnected', () => { h.client.close(); });
    await until(() => !h.client.ready, 'heartbeat withdrawal', 4000);
    assert(host.log().includes('G65 HUD heartbeat expired'));
    await until(() => maps.state[old] === 'shown', 'Maps after producer failure', 5000);
    assert.strictEqual(h.client.layers.size, 0);
    assert.strictEqual(h.client.g65, false);
    console.log('PASS Maps handoff, other application, frozen producer and rollback');
}

async function run() {
    await session(false, async (h, ctx) => {
        ctx.clear();
        ctx.settings.set('hudLayout', 'sport');
        await wait(150);
        assert.strictEqual(h.programme.state, 'unsupported');
        assert.strictEqual(h.client.layers.size, 0);
        console.log('PASS unsupported renderer does not receive layers');
    });
    await session(true, turns);
    await session(true, dashboards);
    await session(true, arbitration);
}
run().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
