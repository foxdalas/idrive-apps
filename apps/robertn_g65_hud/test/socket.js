'use strict';
// Real service, transport, event loop and app. Only the display port/GPU
// and SOME/IP input values are test doubles. Run outside the installed app.
const assert = require('assert');
const F = require('./fixture');
const Projection = require('../package/javascript/projection');
const { ClusterRender: Client } = require('../../../native/cluster-render/js/cluster_render_client');
const { wait, until } = F;
const manifest = require('../package/manifest.json');

// Refresh the default test service once per suite. An explicit binary
// can come from an isolated build with a different host toolchain.
if (!process.env.HUD_TEST_SERVICE) {
    const dir = require('path').resolve(__dirname, '../../../native/cluster-render');
    require('child_process').execFileSync('make', ['-C', dir, 'build/host/host_service'], { stdio: 'inherit' });
}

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
    // The 3D scene's ego icon, with no flat picture and no road.
    assert(h.drive3d.up && !h.drive3d.shown && !h.pictures.size);
    await until(() => host.log().includes('G65 HUD: programme marker '), 'support log transition');
    assert(!host.log().includes('First Street'));
    await until(() => h.programme.state !== 'marker', 'position TTL', 3000);
    assert(h.client.layers.size === 0 && !h.drive3d.built, 'the icon goes with a stale position');
    assert.strictEqual(h.programme.state, 'no-fix');
    const item = (direction, distance, road) => {
        const step = F.turn(direction, distance, road);
        step.intersection.uid = direction === 'LEFT' ? 77 : 76;
        return step;
    };
    emit('guidanceState', 'ACTIVE');
    emit('conclusiveDart', { maneuver: item('RIGHT', '500') });
    emit('currentLaneGuiding', F.LANES, '.Guidance');
    // The turn image, empty, and the dock hold the slot; the panels and the
    // lane row are effect layers the service moves (overlay030.js).
    const over = h.overlay, front = () => over.first.now, rest = () => !over.first.now.tracks.size;
    await until(() => h.drawn() && over.lanesShown && h.pictures.has('dock'), 'the panel, the lane row and the dock', 5500);
    assert(over.able && h.pictures.size === 2 && !h.pictures.has('row'));
    const primary = h.pictures.get('turn').ref, row = over.row.ref;
    const picture = () => h.client.layers.get(primary);
    assert.deepStrictEqual([picture().opts.x, picture().opts.y, picture().opts.hud_instruction], [465, 117, 1]);
    assert(picture().image.every((v) => v === 0));
    assert.deepStrictEqual([h.client.layers.get(row).opts.x, h.client.layers.get(row).opts.y, h.client.layers.get(row).opts.kind], [513, 244, 'effect']);
    const entrance = () => ['u_alpha', 'translate', 'scale'].map((k) => front().tracks.get(k).keys);
    assert.deepStrictEqual(entrance(), [[[0, 0], [500, 1]], [[0, -21, -43, 0], [500, 0, 0, 0]], [[0, .75, .75, 1], [500, 1, 1, 1]]]);
    await until(() => rest() && over.row.own.u_alpha === 1 && front().own.u_alpha === 1, 'at rest after the entrance');
    assert.strictEqual(h.programme.turn.phase, 'ANNOUNCEMENT');
    const sheet = () => h.client.layers.get(over.sheet).image, first = Buffer.from(sheet()), slot = over.first.cur;
    states.length = 0;
    emit('conclusiveDart', { maneuver: item('RIGHT', '125') });
    await until(() => !first.equals(sheet()), 'new distance');
    assert(over.first.cur === slot && rest() && over.lanesShown);
    assert.ok(h.drawn());
    assert.strictEqual(h.programme.turn.phase, 'HIGH_GUIDING');
    emit('conclusiveDart', { maneuver: item('RIGHT', '75') });
    await until(() => h.programme.turn.phase === 'HIGH_GUIDING_DETAIL', 'detail phase');
    assert.strictEqual(h.pictures.get('turn').ref, primary);
    assert(over.first.cur === slot && rest() && over.lanesShown);
    emit('conclusiveDart', { maneuver: item('RIGHT', '125', 'Rue du Bac') });
    await until(() => h.programme.turn.road === 'Rue du Bac', 'label refreshed');
    assert(over.first.cur === slot && rest() && over.lanesShown);
    ctx.settings.set('lanes', false);
    assert(!over.rowOn && over.row.leaving, 'the row fades out');
    ctx.settings.set('lanes', true);
    assert(over.rowOn && !over.row.leaving);
    emit('currentLaneGuiding', { rows: [] }, '.Guidance');
    await until(() => !over.rowOn && !over.row.on, 'lane withdrawal');
    emit('conclusiveDart', { maneuver: item('LEFT', '80', 'Second Street') });
    await until(() => over.first.cur !== slot, 'next step motion');
    // One 500 ms entrance, also for a replacement close to the turn, while
    // the old panel leaves in place.
    assert.deepStrictEqual(entrance()[1], [[0, -21, -43, 0], [500, 0, 0, 0]]);
    assert.deepStrictEqual([over.first.slots[slot].leaving, Array.from(over.first.slots[slot].tracks.keys())], [true, ['u_alpha']]);
    ctx.settings.set('motion', false);
    assert(rest() && front().own.u_alpha === 1);
    ctx.settings.set('motion', true);
    assert(rest());
    await wait(300);
    assert.strictEqual(h.pictures.get('turn').ref, primary);
    assert.deepStrictEqual(states.filter((s) => s !== 'shown'), []);
    assert.ok(h.drawn());
    host.command('alert');
    await until(() => !h.drawn(), 'OEM alert');
    emit('conclusiveDart', { maneuver: item('RIGHT', '450', 'Third Street') });
    await until(() => h.programme.turn && h.programme.turn.road === 'Third Street', 'update during popup');
    host.command('clear');
    await until(() => h.drawn(), 'return after OEM alert', 6000);
    assert.strictEqual(picture().opts.opacity, 1);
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
    assert.strictEqual(h.client.layers.get(h.pictures.get('turn').ref).opts.opacity,1);
    emit('statusHUDSelection', Object.assign({}, F.NORMAL, { statusSportDisplayHUD: 2 }));
    assert.strictEqual(h.client.layers.size, 0);
    emit('guidanceState', 'INACTIVE');
    emit('statusHUDSelection', F.NORMAL);
    await until(() => h.programme.state === 'marker' && !h.pictures.size, 'route ended');
    ctx.handlers.statusHUDSelection[0].opts.availability(false);
    assert.strictEqual(h.client.layers.size, 0);
    assert.strictEqual(h.programme.state, 'waiting-hud');
    console.log('PASS turns, lane changes, motion, TTL, slot priority and warning latches');
}
async function delayedGrant(h, ctx, host) {
    host.command('alert');
    await wait(120);
    ctx.clear();
    ctx.emit('guidanceState', 'ACTIVE');
    ctx.emit('conclusiveDart', { maneuver: F.turn('LEFT', '800') });
    await until(() => h.pictures.has('turn'), 'queued turn');
    const moving = () => h.overlay.layers.filter((s) => s.tracks.size).map((s) => s.name);
    await wait(1700);
    assert(!h.drawn());
    assert(h.overlay.able && !moving().length, 'it waits for the grant, however long');
    host.command('clear');
    await until(() => h.drawn(), 'grant after BMW alert', 6000);
    await until(() => moving().join() === 'first0', 'its entrance with the grant', 1000);
    ctx.emit('statusRequestEMS', { requestDisplayCentralEmergencyStop: 1 });
    host.command('alert');
    await wait(120);
    ctx.emit('conclusiveDart', { maneuver: F.turn() });
    ctx.emit('currentLaneGuiding', F.LANES, '.Guidance');
    ctx.clear();
    await until(() => h.overlay.rowOn, 'queued row');
    await wait(760);
    assert(!h.drawn());
    host.command('clear');
    await until(() => h.drawn(), 'close grant', 6000);
    await until(() => h.overlay.visible && h.overlay.lanesShown, 'the turn and its lanes');
    await until(() => !moving().length && h.overlay.first.now.own.u_alpha === 1 && h.overlay.row.own.u_alpha === 1, 'at rest');
    console.log('PASS delayed grant: the entrance waits for it');
}
async function ignition(h, ctx, host) {
    ctx.clear();
    ctx.settings.set('positionMarker', true);
    for (const status of [5, 8, 12, 15, 11]) {
        ctx.emit('VehicleCondition', { statusConditionVehicle: status });
        assert.strictEqual(h.programme.state, 'vehicle');
        assert.strictEqual(h.pictures.size, 0);
        ctx.emit('VehicleCondition', { statusConditionVehicle: 'FAHREN' });
        assert(h.programme.state === 'marker' && !h.pictures.size);
    }
    ctx.handlers.VehicleCondition[0].opts.availability(false);
    assert.strictEqual(h.programme.state, 'vehicle');
    ctx.emit('VehicleCondition', { statusConditionVehicle: 7 });
    assert(h.programme.state === 'marker' && !h.pictures.size);
    console.log('PASS ignition, shutdown, unknown mode and loss of vehicle state');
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
    ctx.clear();
    await until(() => h.drawn(), 'position restored', 5000);
    const app = await other('example');
    const second = app.c.image({ target: 'hud', x: 182, y: 100, w: 64, h: 64 });
    app.c.pixels(second, null, Buffer.alloc(64 * 64 * 4, 128));
    await until(() => app.state[second] === 'shown' && !h.drawn(), 'other app wins', 5000);
    assert.notStrictEqual(maps.state[old], 'shown');
    app.c.drop(second);
    await until(() => h.drawn(), 'position after other app', 5000);
    clearTimeout(h.tickTimer); // deliberate producer freeze with the socket still open
    h.client.once('disconnected', () => { h.client.close(); });
    await until(() => !h.client.ready, 'heartbeat withdrawal', 6500);
    assert(host.log().includes('G65 HUD heartbeat missing') && host.log().includes('G65 HUD heartbeat expired'));
    await until(() => maps.state[old] === 'shown', 'Maps after producer failure', 5000);
    assert.strictEqual(h.client.layers.size, 0);
    assert.strictEqual(h.client.g65, false);
    console.log('PASS Maps handoff, other application, frozen producer and rollback');
}

async function context030(h, ctx, host) {
    const events = [];
    ctx.log.event = (event) => events.push(event);
    const { camera, reply, scene } = require('./events030');
    const { emit, settings } = ctx;
    assert(h.client.context030);
    assert(!settings.get('roadView'));
    assert(!ctx.handlers.cyclicSceneUpdate);
    let bends = reply();
    let response = reply(camera('speedCamera', '350', 4)), cameras = 0, turns = 0, haveStep = false;
    ctx.signals.call = (proxy, method, params, timeout) => {
        assert.strictEqual(method, 'queryContent');
        const types = params.viewConfigs[0].viewport.includedTypes;
        if (types.indexOf('INCLUDE_DANGEROUS_CURVES') >= 0) {
            assert.strictEqual(timeout, 250);
            return Promise.resolve(bends);
        }
        if (types.indexOf('INCLUDE_SPEED_CAMERA') >= 0) {
            assert.strictEqual(timeout, 350);
            cameras++;
            return response ? Promise.resolve(response) : Promise.reject(new Error('test failure'));
        }
        turns++;
        return Promise.resolve(haveStep ? reply(F.turn()) : reply());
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
    // The provider clock advances during a transport stall as well.
    const start = Date.now();
    let stamp = 0;
    const push = () => { stamp = Date.now() - start; emit('cyclicSceneUpdate', { scene: scene(stamp) }); };
    let interval = setInterval(push, 50);
    try {
        await until(() => h.drawn() && h.programme.road, 'ego lane and vehicle', 4800);
        await until(() => host.log().includes('road=vehicles camera=empty'), 'privacy-safe road log');
        assert(/road=vehicles camera=empty.* gaps=\d+ jumps=\d+ late=\d+ switches=\d+ losses=\d+ withdrawals=\d+ cautions=\d+ rejected=\d+/.test(host.log()));
        assert(!/objectId|positionX|sourceTimeStamp/.test(host.log()));
        assert(!host.log().includes('First Street'));
        assert(!host.log().includes('G65 road16'));
        // The 3D scene's street type (drivingview030.js) is the only
        // roadSegmentUpdate subscription until recording starts.
        assert(!h.sources.geometry);
        await until(() => ctx.handlers.roadSegmentUpdate, 'street type subscription');
        assert.strictEqual(ctx.handlers.roadSegmentUpdate.length, 1);
        // Recording takes the subscription over: still one, shared.
        const roadSubs = () => ctx.handlers.roadSegmentUpdate.filter((x) => !x.closed).length;
        settings.set('recordRoad',true);
        await until(() => ctx.handlers.roadSegmentUpdate.length === 2,'geometry diagnostics');
        assert(ctx.handlers.roadSegmentUpdate[0].closed && roadSubs() === 1);
        await until(() => host.log().includes('G65 road16 '),'numeric replay stream');
        await until(() => host.log().includes('G65 curve16 -5,-5,-5'),'optional geometry sources absent');
        // The recording's second part goes through the renderer's own check
        // (0.11.11, hello geo16): its version, then what it can say with no
        // provider there.
        // An older renderer (HUD_TEST_SERVICE 0.11.9/0.11.10) offers no
        // geo16: then the app sends none and nothing is logged.
        if (h.client.geo16) {
            await until(() => host.log().includes('G65 geo16 8,15,1,0,'),'geo16 version record');
            await until(() => /G65 geo16 5,\d+,[02],0,[01],[015],0,0\n/.test(host.log()),'geo16 RoadOutput record');
            await until(() => /G65 geo16 9,4,[0-3](,-?\d+){21}\n/.test(host.log()),'geo16 turn record');
            // Legacy pairs and clothoids reach the renderer's log on the
            // app's own clock, whose fractions it would refuse.
            const legacy = (S) => ({ ['aliveLaneMarkingEGO'+S+'HandGeometry']: 3, ['cHLLaneMarkingEGO'+S+'HandGeometry']: 3,
                ['positionYLaneMarkingEGO'+S+'Hand']: 500, ['lengthLaneMarkingEGO'+S+'Hand']: 40, ['angleLaneMarkingEGO'+S+'Hand']: 511,
                ['curvatureLaneMarkingEGO'+S+'Hand']: 480, ['curvaturechangeLaneMarkingEGO'+S+'Hand']: 2047 });
            const feed = setInterval(() => {
                ctx.emit('LaneMarkingEGOLeftHandGeometry', legacy('Left'));
                ctx.emit('LaneMarkingEGORightHandGeometry', legacy('Right'));
                ctx.emit('RoadModel', { eventDataQualifier: 0, extendedQualifier: 0, egoLane: { invalidFlags: 252, centerLine: { numSegments: 1,
                    segments: [{ invalid_flags: 240, curvature: 0.004, curvature_change: 0, angle: 0, valid_length: 80 }] } } });
            }, 59);
            try {
                await until(() => /G65 geo16 1,\d+,3,3,500,40,511,480,2047,\d+,3,3,500,40,511,480,2047,\d+,/.test(host.log()), 'geo16 Legacy pair');
                await until(() => /G65 geo16 9,1,0,1,252,240,-1,-1,4000,0,0,800,/.test(host.log()), 'geo16 clothoid');
            } finally { clearInterval(feed); }
            assert(!/G65 geo16 (?![1-9](,(0|-?[1-9]\d{0,5})){1,23}\n)/.test(host.log()),'only numbers');
        } else {
            assert(process.env.HUD_TEST_SERVICE, 'the repo renderer offers geo16');
            await new Promise((r) => setTimeout(r, 1500));
            assert(!host.log().includes('G65 geo16'), 'no geo16 to a renderer without it');
        }
        settings.set('recordRoad',false);
        await until(() => ctx.handlers.roadSegmentUpdate.length === 3,'street type subscription again');
        assert(ctx.handlers.roadSegmentUpdate[1].closed && roadSubs() === 1);
        assert(!h.sources.traffic.trace);
        clearInterval(interval);
        emit('cyclicSceneUpdate', { scene: Object.assign(scene(stamp), { displayState: 2 }) });
        await until(() => !h.drive3d.shown, 'reduced display removes traffic', 450);
        assert(events.includes('road.reduced'));
        settings.set('roadView', false);
        assert(ctx.handlers.cyclicSceneUpdate[0].closed);
        settings.set('roadView', true);
        await until(() => ctx.handlers.cyclicSceneUpdate.length === 2, 'road reconnected');
        response = reply(camera('speedCamera', '300', 4));
        emit('guidanceState', 'ACTIVE');
        interval = setInterval(push, 50);
        await until(() => turns && h.programme.panel && h.programme.road, 'independent sources during a route with no step', 3500);
        // The route card stands where the turn will: a hand-off part, so
        // BMW's own route panel does not come forward meanwhile.
        assert.strictEqual(h.programme.calculating, true);
        assert(h.pictures.has('turn') && !h.overlay.rowOn);
        const card = h.pictures.get('turn').ref;
        assert.strictEqual(h.client.layers.get(card).opts.hud_instruction, 1);
        await until(() => h.drawn() && h.statusText() === 'Calculating route', 'the route card on the display', 5000);
        haveStep = true;
        emit('conclusiveDart', { maneuver: F.turn() });
        emit('currentLaneGuiding', F.LANES, '.Guidance');
        await until(() => h.drawn() && h.programme.panel && h.programme.road && h.pictures.has('turn') && h.overlay.lanesShown,
            'turn + lanes + camera + traffic', 5000);
        const turn = h.pictures.get('turn').ref;
        assert.strictEqual(turn, card, 'the first turn takes over the card\'s layer');
        assert(!h.programme.calculating);
        assert.strictEqual(h.pictures.size, 3);
        // The dock band: a turn part the real service accepts.
        const dock = h.client.layers.get(h.pictures.get('dock').ref);
        assert.deepStrictEqual([dock.opts.y, dock.opts.h, dock.opts.hud_instruction], [236, 40, 1]);
        assert(!h.failed);
        const companion = h.client.layers.get(h.pictures.get('context').ref);
        assert.strictEqual(companion.opts.x, 124);
        assert.strictEqual(companion.opts.hud_instruction, 1);
        assert.strictEqual(h.programme.turn.kind, 'turn');
        assert(turns > 0);
        settings.set('bmwCameras', false);
        await until(() => !h.programme.panel && h.programme.road, 'camera disabled');
        bends = reply(camera('dangerousCurve', '90', 4, { dangerousCurveDirection: 'RIGHT' }));
        await until(() => h.programme.panel && h.programme.panel.kind === 'curve', 'typed bend before the turn', 3500);
        assert.strictEqual(h.programme.panel.side, 'right');
        assert.strictEqual(h.pictures.get('turn').ref, turn);
        bends = reply(camera('passiveManeuver','60',4,{
            passiveManeuverType:1, description:{elements:[{text:'Diagonal'}]} }));
        // The bend's chevrons stay 3 s after its last reply (SlopeHud delayHiding).
        await until(() => h.programme.panel && h.programme.panel.kind === 'curve' && h.programme.panel.held, 'held bend', 2500);
        await until(() => h.programme.panel && h.programme.panel.kind === 'passive', 'named junction', 5000);
        assert.strictEqual(h.pictures.get('turn').ref, turn);
        assert.strictEqual(h.programme.viewMode, 'maneuver');
        settings.set('motion', false);
        assert(!h.cameraPose);
        settings.set('motion', true);
        bends = reply(camera('tunnel','55',4));
        await until(() => h.programme.panel && h.programme.panel.kind === 'tunnel', 'tunnel approach', 3500);
        assert(events.includes('panel.tunnel'));
        assert.strictEqual(h.pictures.get('turn').ref, turn);
        bends = reply();
        await until(() => !h.programme.panel, 'withdrawn tunnel', 2500);
        clearInterval(interval);
        await until(() => h.overlay.rowOn && !h.drive3d.shown, 'stale traffic restores lane row', 2500);
        assert.strictEqual(h.pictures.get('turn').ref, turn);
        assert.strictEqual(h.sources.traffic.status, 'stale');
        assert(events.includes('road.stale'));
        response = null;
        settings.set('bmwCameras', true);
        const count = turns;
        await until(() => h.directions.cameraStatus() === 'error', 'camera query failure');
        await until(() => turns >= count + 2 && h.pictures.has('turn'), 'turns still updated');
        assert.strictEqual(h.pictures.get('turn').ref, turn);
        interval = setInterval(push, 50);
        await until(() => h.programme.road && h.pictures.has('turn'), 'traffic resumes');
        const row = h.overlay.row.ref;
        clearInterval(interval);
        clearTimeout(h.tickTimer);
        // The 3D road has no renderer lease of its own yet (a renderer
        // feature the scene needs): a stalled producer keeps it until the
        // full heartbeat expiry below.
        await wait(600);
        assert.strictEqual(h.pictures.get('turn').ref, turn);
        assert.strictEqual(h.overlay.row.ref, row);
        assert(h.client.ready && h.drawn());
        await wait(150);
        assert(h.client.ready && h.drawn());
        h.tickTimer = setInterval(() => h._tick(), 50);
        interval = setInterval(push, 50);
        await until(() => h.programme.road && h.drive3d.shown, 'reacquired traffic');
        assert.strictEqual(h.pictures.get('turn').ref, turn);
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
        await until(() => !h.client.ready, 'full producer expiry', 6000);
        assert(host.log().includes('G65 HUD heartbeat expired'));
        assert.strictEqual(h.client.layers.size, 0);
    } finally { clearInterval(interval); }
    console.log('PASS 030 BMW cameras with and without a route, road + lanes, warning withdrawal, short producer expiry');
}

// A route with nothing to show leaves the HUD to whoever guides: the ego
// icon alone neither takes it nor keeps it once a turn's hold is over.
// The dock row is on and its numbers come: it does not either.
async function yielding(h, ctx, host, states) {
    ctx.settings.set('dockRow', true);
    let counter = 0;
    const numbers = setInterval(() => ctx.emit('statusDisplaySpeed', { length: 1, counter: ++counter, dataID: 1, cRC: 0,
        displayedValueSpeed: 50, unitSpeed: 0 }, 'StatusDisplayXADAndSpeed'), 50);
    try { await yieldingWith(h, ctx, host, states); } finally { clearInterval(numbers); }
}
async function yieldingWith(h, ctx, host, states) {
    ctx.settings.set('positionMarker', false);
    ctx.settings.set('roadView', true);
    ctx.settings.set('navDirections', 'route');
    const turn = { kind: 'turn', dir: 'LEFT', dist: '300', unit: 'm', road: 'A', routeEpoch: 1, src: 'events', uid: 9 };
    let view = { show: null, giveWay: true };
    h.directions.routing = () => true;
    h.directions.calculating = () => null;
    h.directions.view = () => view;
    ctx.emit('statusHUDSelection', F.NORMAL);
    ctx.clear();
    await until(() => h.programme.state === 'no-turn', 'nothing to show');
    await wait(1500);
    // The panels' layers may stay, hidden, for the next turn.
    const free = () => !h.dockRow.layer && !h.drive3d.up && !h.drive3d.scene.built && !h.drawn() && !h.pictures.size && !h.overlay.active;
    assert(free() && !h.client.layers.size && !states.includes('acquiring') && !states.includes('shown'), 'never asked for: ' + states);
    for (const why of ['giveWay', 'mismatch']) {
        view = { show: turn };
        await until(() => h.drawn() && h.drive3d.up && h.dockRow.layer, 'the turn, with the icon and the row', 6000);
        view = { show: null, [why]: true };
        await until(() => h.held, 'the hold of a turn');
        // The turn's hold, then the renderer's own linger of 3 s.
        await until(() => !h.held && free() && states[states.length - 1] === 'idle', why + ' gives the HUD back', 8000);
        const n = states.length;
        await wait(800);
        assert(free() && states.length === n, 'and leaves it: ' + states);
    }
    console.log('PASS the ego icon alone neither takes nor keeps the HUD on a route with no turn');
}

async function run() {
    await session(false, async (h, ctx) => {
        ctx.clear();
        await wait(150);
        assert.strictEqual(h.programme.state, 'unsupported');
        assert.strictEqual(h.client.layers.size, 0);
        console.log('PASS unsupported renderer does not receive layers');
    });
    await session(true, context030);
    await session(true, turns);
    await session(true, delayedGrant);
    await session(true, ignition);
    await session(true, arbitration);
    await session(true, yielding);
}
run().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
