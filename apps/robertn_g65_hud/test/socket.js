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
            if (grant.broadcasts && grant.broadcasts.includes(name)) continue;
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
    assert.strictEqual(h.programme.state, 'no-marker');
    assert.strictEqual(h.client.layers.size, 0);
    ctx.settings.set('positionMarker', true);
    await until(() => h.drawn(), 'marker visible');
    assert.strictEqual(h.programme.state, 'marker');
    await until(() => host.log().includes('G65 HUD: programme marker '), 'support log transition');
    assert(!host.log().includes('First Street'));
    await until(() => h.client.layers.size === 0, 'position TTL', 3000);
    assert.strictEqual(h.programme.state, 'no-fix');
    const item = (direction, distance, road) => {
        const step = F.turn(direction, distance, road);
        step.intersection.uid = direction === 'LEFT' ? 77 : 76;
        return step;
    };
    emit('guidanceState', 'ACTIVE');
    emit('conclusiveDart', { maneuver: item() });
    emit('currentLaneGuiding', F.LANES, '.Guidance');
    await until(() => h.drawn() && h.pictures.size === 2, 'two guidance layers', 5500);
    const primary = h.pictures.get('turn').ref, row = h.pictures.get('row').ref;
    const picture = () => h.client.layers.get(primary);
    const strip = () => h.client.layers.get(row);
    assert.deepStrictEqual([picture().opts.x, picture().opts.y, picture().opts.px, picture().opts.py], [360, 96, 17, 15]);
    assert.deepStrictEqual([strip().opts.x, strip().opts.y], [464, 174]);
    assert.deepStrictEqual(Array.from(picture().anims.values(), (a) => [a.property, a.keys, a.interp]), [
        ['translate', '0:-21,-10,0 500:0,0,0', 'linear'], ['scale', '0:0.75,0.75,1 500:1,1,1', 'linear']
    ]);
    await until(() => picture().opts.opacity === 1 && strip().opts.opacity === 1, 'fully visible after fade');
    const first = Buffer.from(picture().image);
    const animation = picture().nextAnim;
    states.length = 0;
    emit('conclusiveDart', { maneuver: item('RIGHT', '125') });
    await until(() => !first.equals(picture().image), 'new distance');
    assert.strictEqual(picture().nextAnim, animation);
    assert.strictEqual(h.pictures.get('row').ref, row);
    assert.ok(h.drawn());
    emit('conclusiveDart', { maneuver: item('RIGHT', '125', 'Rue du Bac') });
    await until(() => h.programme.turn.road === 'Rue du Bac', 'label refreshed');
    assert.strictEqual(picture().nextAnim, animation);
    assert.strictEqual(picture().opts.opacity, 1);
    assert.strictEqual(h.pictures.get('row').ref, row);
    ctx.settings.set('lanes', false);
    assert.strictEqual(h.pictures.size, 1);
    ctx.settings.set('lanes', true);
    assert.strictEqual(h.pictures.size, 2);
    emit('currentLaneGuiding', { rows: [] }, '.Guidance');
    await until(() => h.pictures.size === 1, 'lane withdrawal');
    emit('conclusiveDart', { maneuver: item('LEFT', '80', 'Second Street') });
    await until(() => picture().nextAnim > animation, 'next step motion');
    assert(picture().opts.opacity > 0 && picture().opts.opacity < 1);
    ctx.settings.set('motion', false);
    assert.strictEqual(picture().opts.opacity, 1);
    assert.strictEqual(picture().anims.size, 0);
    ctx.settings.set('motion', true);
    assert.strictEqual(picture().anims.size, 0);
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
        const active = Projection.UPPER;
        for (const [k, d] of [['x', 'w'], ['y', 'h']]) {
            const start = b[k] + h._offset()[k] + b[d] * (1 - h._scale()) / 2;
            assert(start >= active[k] - 1e-6 && start + b[d] * h._scale() <= active[k] + active[d] + 1e-6,
                profile + ' upper region ' + k);
        }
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
    ctx.settings.set("positionMarker", true);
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

async function context030(h, ctx, host) {
    const { camera, reply, scene } = require('./events030');
    const { emit, settings } = ctx;
    assert(h.client.context030);
    assert(!settings.get('roadView'));
    assert(!ctx.handlers.cyclicSceneUpdate);
    let response = reply(camera('speedCamera', '350', 4)), cameras = 0, turns = 0;
    ctx.signals.call = (proxy, method, params, timeout) => {
        assert.strictEqual(method, 'queryContent');
        const types = params.viewConfigs[0].viewport.includedTypes;
        if (types.indexOf('INCLUDE_SPEED_CAMERA') >= 0) {
            assert.strictEqual(timeout, 350);
            cameras++;
            return response ? Promise.resolve(response) : Promise.reject(new Error('test failure'));
        }
        turns++;
        return Promise.resolve(reply(F.turn()));
    };
    ctx.clear();
    emit('speedLimitWarningsEnabled', false);
    await wait(1100);
    assert.strictEqual(cameras, 0);
    assert.strictEqual(h.pictures.size, 0);
    emit('speedLimitWarningsEnabled', true);
    await until(() => h.drawn() && h.programme.panel && h.programme.panel.kind === 'single', 'camera without guidance', 5000);
    assert.strictEqual(turns, 0);
    assert.strictEqual(h.programme.state, 'context');
    const solo = h.client.layers.get(h.pictures.get('context').ref);
    assert.strictEqual(solo.opts.x, 232);
    assert(!solo.opts.hud_instruction);
    response = reply(camera('speedSectionCamera', '250', 'METER'));
    await until(() => h.programme.panel && h.programme.panel.kind === 'section', 'section begins');
    response = reply(camera('speedSectionCamera', '0', 0, { isInsideEvent: true }));
    await until(() => h.programme.panel && h.programme.panel.kind === 'inside', 'inside section');
    response = reply();
    await until(() => h.pictures.size === 0, 'event gone');
    settings.set('roadView', true);
    await until(() => ctx.handlers.cyclicSceneUpdate, 'road subscription');
    let stamp = 0;
    const push = () => { stamp += 50; emit('cyclicSceneUpdate', { scene: scene(stamp) }); };
    let interval = setInterval(push, 50);
    try {
        await until(() => h.drawn() && h.programme.road, 'ego lane and vehicle', 4800);
        await until(() => host.log().includes('road=vehicles camera=empty'), 'privacy-safe road log');
        assert(!host.log().includes('First Street'));
        clearInterval(interval);
        emit('cyclicSceneUpdate', { scene: Object.assign(scene(stamp), { displayState: 2 }) });
        await until(() => !h.pictures.size, 'reduced display removes traffic', 450);
        settings.set('roadView', false);
        assert(ctx.handlers.cyclicSceneUpdate[0].closed);
        settings.set('roadView', true);
        await until(() => ctx.handlers.cyclicSceneUpdate.length === 2, 'road reconnected');
        response = reply(camera('speedCamera', '300', 4));
        emit('guidanceState', 'ACTIVE');
        emit('conclusiveDart', { maneuver: F.turn() });
        emit('currentLaneGuiding', F.LANES, '.Guidance');
        interval = setInterval(push, 50);
        await until(() => h.drawn() && h.programme.panel && h.programme.road && h.pictures.has('turn') && h.row,
            'turn + lanes + camera + traffic', 5000);
        const turn = h.pictures.get('turn').ref;
        assert.strictEqual(h.pictures.size, 3);
        assert(h.pictures.has('row'));
        const companion = h.client.layers.get(h.pictures.get('context').ref);
        assert.strictEqual(companion.opts.x, 124);
        assert.strictEqual(companion.opts.hud_instruction, 1);
        assert.strictEqual(h.programme.turn.kind, 'turn');
        assert(turns > 0);
        settings.set('bmwCameras', false);
        await until(() => !h.programme.panel && h.programme.road, 'camera disabled');
        clearInterval(interval);
        await until(() => h.pictures.has('row') && !h.pictures.has('context'), 'stale traffic restores lane row', 600);
        assert.strictEqual(h.pictures.get('turn').ref, turn);
        assert.strictEqual(h.sources.traffic.status, 'stale');
        response = null;
        settings.set('bmwCameras', true);
        const count = turns;
        await until(() => h.directions.cameraStatus() === 'error', 'camera query failure');
        await until(() => turns >= count + 2 && h.pictures.has('turn'), 'turns still updated');
        assert.strictEqual(h.pictures.get('turn').ref, turn);
        interval = setInterval(push, 50);
        await until(() => h.programme.road && h.pictures.has('turn'), 'traffic resumes');
        emit('requestWarnBrakeCoordinatorDisplay', { requestDisplaySymbol: 2 });
        assert.strictEqual(h.programme.state, 'warning');
        assert.strictEqual(h.pictures.size, 0);
        assert(!h.sources.traffic.view());
        ctx.clear();
        emit('guidanceState', 'INACTIVE');
        await until(() => h.programme.road && h.drawn(), 'fresh traffic after clear', 5200);
        clearInterval(interval);
        clearInterval(h.tickTimer);
        h.client.once('disconnected', () => h.client.close());
        await until(() => !h.client.ready, 'shorter lease for moving graphics', 1100);
        assert(host.log().includes('G65 HUD heartbeat expired'));
        assert.strictEqual(h.client.layers.size, 0);
    } finally { clearInterval(interval); }
    console.log('PASS 030 BMW cameras with and without a route, road + lanes, warning withdrawal, short producer expiry');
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
    await session(true, context030);
    await session(true, turns);
    await session(true, dashboards);
    await session(true, arbitration);
}
run().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
