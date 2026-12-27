// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const { ClusterRender, DEFAULT_PATH } = require('./cluster_render_client');
const { Sources030 } = require('./sources030');
const { Calls030 } = require('./calls030');
const { Adas030, tightness, warningLevel } = require('./adas030');
const { Art030 } = require('./art030');
const { HudClaim } = require('./kit/hud_claim');
const { navKey } = require('./hud_nav');
const { Trace } = require('./trace030');
const { Load030 } = require('./load030');
const { Level030 } = require('./level030');
const { tally } = require('./kit/signals');
const { stalls, TICK } = require('./stall030');
const { RoadIcons } = require('./roadicons030');
const { TURN, ROW, SOLO, COMPANION, layout, context, laneStrip, laneView, forgetCall, bendRaster } = require('./context030');
const motion = require('./motion030');
const Nav = require('./nav');
const G65 = require('./g65030');
const { Overlay } = require('./overlay030');
const Dock = require('./dock030');
const { DockRow } = require('./dockrow030');
const Cover = require('./cover030');
const { token } = require('./tokens030');
const { Drive3D } = require('./scene3d/drive');

const turnId = (m) => [m.routeEpoch,m.src,m.projected,m.uid,motion.step(m),m.dir,m.exit,m.exitAngle,m.side].join('|');
// A step can lapse for one poll on a loaded head unit (STALE_MS, an empty
// or unreliable reply). Keep the turn and lane layers, transparent, so
// the same route's step returns without a new layer or an entrance.
const HOLD_MS = 2000;
// A tick this much late: the app stood still.
const LATE_MS = 150;
// A BMW pop-up that goes and comes back within this is the same one.
const POPUP_GAP_MS = 3000;
const SOFT = ['no-turn', 'context'];
// States with nothing on the glass. The 500 ms heartbeat renewal still fits.
const QUIET = new Set(['off', 'connecting', 'unsupported', 'waiting-hud', 'hud-off', 'hud-mode', 'waiting-alerts',
    'warning', 'vehicle', 'busy', 'no-marker', 'no-fix', 'error']);
// Below this (m/s) the car stands.
const STANDING = .3;
const QUIET_MS = 250;
// The ego icon alone for CALM_MS, every fade of what was there long over:
// ticks CALM_BEAT_MS apart, the heartbeat's own beat, and not 50.
const CALM_MS = 3000, CALM_BEAT_MS = 100;
// The dots of the route card: one after the other.
const BEAT_MS = 500;
// The donor's delayHiding, 3 s.
const GENERIC_HOLD_MS = 3000;
// Why the speed-cover test shows its box or not: the HUD log's word, and the status line's.
const COVER_GATES = { shown: 'allowed', moving: 'moving', 'no fresh standstill speed': 'no-speed', 'standstill speed not valid': 'no-valid',
    'standstill not confirmed': 'no-standstill', 'turn not shown': 'no-turn', 'renderer without the test': 'unsupported' };
const STATES = {
    off: 'Off', connecting: 'Waiting for Cluster renderer', unsupported: 'Needs 030 High3 and Cluster renderer 0.11.2',
    'waiting-hud': 'Waiting for HUD selection', 'hud-off': 'BMW HUD is off', 'hud-mode': 'BMW HUD mode in use',
    'waiting-alerts': 'Waiting for warning status', warning: 'BMW warning active', 'no-fix': 'Waiting for a position fix',
    'no-turn': 'Waiting for guidance', 'no-marker': 'Ready for guidance',
    vehicle: 'Vehicle is switching modes', busy: 'Another display is in use', error: 'Drawing stopped',
    context: 'Road information', turn: 'Turn guidance', marker: 'Position'
};

// The dock row's numbers as the status line names them.
const ROAD_AGE_MS = 20;   // a tick's road view is made again after this long
const ROW_NAMES = [['speed', 'speed'], ['cruise', 'set speed'], ['limit', 'limit']], ROW_NOTE_MS = 60000;

// The assistants warn of leaving the lane, or ask the driver to take over.
const warned = (s) => !!(s.view030 && s.view030.warning() || s.dock && s.dock.warning());

function decision(hud) {
    if (!hud.setting('projection')) return { state: 'off' };
    if (!hud.client.ready) return { state: 'connecting' };
    if (!hud.client.g65) return { state: 'unsupported' };
    const block = hud.sources.block();
    if (block) return { state: block };
    if (hud.claimBy) return { state: 'busy' };
    // The car asks the driver to take over: nothing of ours at all. Not in
    // block(), which would end the subscriptions that say when it is over.
    if (hud.sources.takeover && hud.sources.takeover()) return { state: 'warning' };
    const nav = hud.directions;
    const mode = hud.setting('navDirections');
    // The newest sample under its leases, as the 3D scene draws it (nothing
    // reads a road between two samples), worked out once a tick for both.
    let road = hud.setting('roadView') && (hud._roadNow ? hud._roadNow() : hud.sources.traffic.view(false, true)) || null;
    // A takeover or lane departure warning from the lateral assistant
    // withdraws the road view, as SichtAbsicht's does: BMW's warning stays.
    if (road && warned(hud.sources)) road = null;
    // SlopeHud drops JoyRoadbook while ACC regulates (keepDistanceState
    // not OFF or STANDBY), whether or not the ACC cues are drawn.
    const acc = !!(road && (road.acc || road.go || road.assist === 'active' || road.assist === 'override'));
    if (road && !hud.setting('accStatus') && (road.acc || road.assist || road.go))
        road = Object.assign({}, road, { acc: false, gap: 0, assist: null, assistGap: 0, go: false });
    const camera = nav.camera();
    const call = hud.calls && hud.setting('calls') && hud.calls.card() || null;
    const panel = camera || call;
    const curve = !acc && nav.curve && nav.curve();
    const extra = nav.passive && nav.passive();
    const passive = extra && (extra.kind !== 'passive' || hud.setting('street')) && extra;
    // BMW recalculates its own route: as SlopeHud, keep the turn that was
    // shown (the high-guiding state) for RECALC_MS, unchanged, then hide.
    // Nothing was shown: nothing to keep.
    const recalc = mode !== 'off' && !nav.routing() && nav.recalculating && nav.recalculating();
    const held = recalc && hud.programme && hud.programme.state === 'turn' && !hud.programme.calculating && hud.programme.turn;
    if (held) return { state: 'turn', road, panel, turn: held, recalc: true };
    const routing = mode !== 'off' && nav.routing(), v = routing ? nav.view(mode) : null;
    if (routing) {
        if (v.show && !v.show.unreliable && v.show.kind !== 'follow')
            return { state: 'turn', turn: v.show, road, panel: panel ||
                (curve && !v.show.projected && curve.range < Nav.metres(v.show) ? curve :
                    !curve && passive && !v.show.projected && passive.range < Nav.metres(v.show) &&
                    (passive.kind !== 'passive' || passive.name !== v.show.road) ? passive : null) };
    }
    // A route without its first manoeuvre. With nothing of ours in the slot
    // KOMBI brings BMW's own route panel forward ("calculating route"), so
    // a card of the turn's size holds it until the first turn takes over.
    const calc = mode === 'route' && !(v && v.show) && nav.calculating && nav.calculating();
    if (calc) return { state: 'turn', road, panel, calculating: true, turn: { kind: 'calculating', routeEpoch: calc.epoch, src: 'route',
        beat: hud.setting('motion') ? Math.floor((Nav.mono() - calc.since) / BEAT_MS) % 3 : 0 } };
    if (routing) {
        if (v.giveWay || v.mismatch) return { state: 'no-turn' };
        // A route may be active before a phone supplies any step. A
        // separately confirmed camera or lane remains ordinary context.
        // It has no instruction flag and cannot displace BMW guidance.
        if (mode === 'route' && !road && !panel) return { state: 'no-turn' };
    }
    // A bare cursor must not acquire the popup slot with Position off.
    const empty = road && road.left === 0 && road.right === 0 && !road.change &&
        !road.cars.length && !road.sides.length;
    if (panel || (road && (!empty || hud.setting('positionMarker'))))
        return { state: 'context', road, panel };
    if (nav.routing() || !hud.setting('positionMarker')) return { state: 'no-marker' };
    return { state: hud.sources.positionReady() ? 'marker' : 'no-fix' };
}

class Projection {
    constructor(ctx) {
        this.ctx = ctx;
        this.log = ctx.log;
        this.level = new Level030(() => Nav.mono(), this.log);
        this.art = new Art030();
        this.log.info('bend chevrons: ' + (this.art.chevrons ? 'SlopeHud pack' : 'own art, ' + this.art.chevronSource));
        this.programme = { state: 'connecting' };
        this.genericAt = -Infinity;
        this.pictures = new Map();
        this.items = new Map();
        // Pictures the renderer refused: made plain (no handoff), or left out.
        this.plain = new Set();
        this.skipped = new Set();
        this.listeners = [];
        this.sources = new Sources030(ctx, () => this._tick());
        // For the road recording: the turn as shown, and what we cost.
        this.load = null;
        this.popups = 0;
        this.popupUp = false;
        this.popupEnd = -Infinity;
        this.sources.shown = () => { const p = this.programme, t = p.state === 'turn' ? p.turn : null;
            return { turn: t, metres: t ? Nav.metres(t) : null, calculating: !!p.calculating, recalc: !!p.recalc }; };
        this.sources.load = (now) => (this.load ? this.load.take(now) : null);
        this.sources.logTrouble = () => (this.log.trouble ? this.log.trouble() : null);
        this.sources.route = () => (this.directions && this.directions.route ? this.directions.route() : -1);
        this.adas = new Adas030(ctx, () => Nav.mono());
        // Phone calls for the call card. Its own changes tick like the
        // navigation's, coalesced.
        this.calls = new Calls030(ctx, () => this._queueNav(), () => Nav.mono());
        const client = this.client = new ClusterRender(ctx.spec.id, process.env.HUD_CLUSTER_SOCKET || DEFAULT_PATH);
        // The G65's panels, lane row and chevrons, moved by the renderer.
        this.overlay = new Overlay(client, this.log);
        this.roadIcons = new RoadIcons(ctx.signals, this.log, (event) => this._event(event));
        // The G65 3D driving scene: the road view (no 2D road any more).
        this.drive3d = new Drive3D(client, this.log, setImmediate);
        // The G65's speed, set speed and limit in its dock band (a test).
        this.dockRow = new DockRow(client, this.log, (name) => this._event('dockrow.' + name));
        this.rowNoted = Object.create(null);
        client.on('ready', () => {
            this.overlay.reset();
            if (client.g65) this.drive3d.ready();
            this.dockRow.ready();
            // A new connection may be a newer renderer: refusals start over.
            this.plain.clear();
            this.skipped.clear();
            if (client.g65 && !client.g65Frame) this.log.info('renderer without the G65 frame: G65 layers drawn plain, no dock, no speed test');
            this._event(client.g65 ? 'renderer.ready' : 'renderer.unsupported');
            this._tick();
        });
        client.on('target', (name, state, wait, over) => {
            if (name !== 'hud') return;
            this.over = !!over;
            if (over || wait === 'popup') {
                // One that comes back within POPUP_GAP_MS is the same.
                if (!this.popup()) this.popups++;
                this.popupUp = true;
            } else if (this.popupUp) {
                this.popupUp = false;
                this.popupEnd = Nav.mono();
            }
            const event = wait ? 'wait.' + wait : 'slot.' + state;
            if (this.lastTarget !== event) {
                if (this.lastTarget === 'slot.shown' && event.indexOf('wait.') === 0 && this.grantedAt != null) {
                    const duration = Nav.mono()-this.grantedAt;
                    this._event('grant.' + (duration < 250 ? 'under-250ms' : duration < 1000 ? 'under-1s' : 'at-least-1s'));
                }
                if (event === 'slot.shown') this.grantedAt = Nav.mono();
                this._event(event);
            }
            this.lastTarget = event;
            this._status();
        });
        client.on('disconnected', () => {
            this._event('renderer.disconnected');
            this.lastTarget = null;
            this.over = this.popupUp = false;
            this.resumeRoute = null;
            this.sources.roadView(false);
            this.sources.drivingView(false);
            this.drive3d.disconnected();
            this.dockRow.disconnected();
            this.sources.dockRow(false);
            if (this.directions) this.directions.camera();
            this.overlay.reset();
            this._clear();
            this.cameraPose = null;
            this.pulsed = this.moving = undefined;
            this.programme = { state: 'connecting' };
            this._status();
        });
        client.on('layer', (ref, state, reason) => {
            const now = Nav.mono();
            if (this.overlay.layer(ref, state, reason, now)) {
                if (this.overlay.failed) this._queueNav();
                this._lanesEvent();
                return this._status();
            }
            for (const pic of this.pictures.values()) {
                if (pic.ref !== ref) continue;
                if (state !== pic.lastState) this._event((pic.name === 'row' ? 'lanes' : pic.name) + '.' + state);
                pic.lastState = state;
                pic.shown = state === 'shown';
                // The panels start with the turn's grant; an animation that
                // ran out behind a BMW pop-up shows where it was going.
                if (pic.name === 'turn') this.overlay.grant(pic.shown, now);
                if (pic.name === 'turn' || pic.name === 'row') this._opacity(pic, pic.held ? motion.MIN : 1);
                this._status();
            }
        });
        client.on('drained', () => { this.overlay.drained(Nav.mono()); });
        client.on('expired', (ref) => {
            const cover = this.pictures.get('cover');
            if (cover && cover.ref === ref) {
                // The renderer's lease on the speed-test cover ran out (a
                // stall) or our flag dropped: the next allowed tick makes a new one.
                this.pictures.delete('cover');
                this.log.info('speed test: cover removed by the renderer');
                return;
            }
            const pic = this.pictures.get('context');
            if (!pic || pic.ref !== ref) return;
            this._event('road.expired');
            this.pictures.delete('context');
            // A Node stall outlived the renderer's lease. If the playout
            // buffer still holds samples, the next tick creates one new
            // layer and the road continues without a fade-in or a gate;
            // otherwise the traffic restarts with the continuity check.
            this.sources.traffic.expired();
            this.moving = false;
            this.pulsed = undefined;
            // Do not renew a frozen producer from a renderer event.
            this._status();
        });
        client.on('refused', (op, ref, reason) => {
            this._event('renderer.refused');
            if (this.overlay.owns(ref)) {
                this.overlay.fail('the renderer refused ' + op + (reason ? ': ' + reason : ''));
                this._queueNav();
                return;
            }
            // A refused rectangle never stops the HUD: a handoff layer is
            // made again as a plain layer; the dock and the speed-test cover
            // are left out. Anything else is a real failure.
            const pic = op === 'layer' ? [...this.pictures.values()].find((p) => p.ref === ref) : null;
            if (pic && (pic.instruction || pic.name === 'dock' || pic.name === 'cover')) {
                this.client.drop(ref);
                this.pictures.delete(pic.name);
                // A plain dock or cover would block the turn's handoff: left out.
                if (pic.name === 'dock' || pic.name === 'cover' || this.plain.has(pic.name)) this.skipped.add(pic.name);
                else this.plain.add(pic.name);
                this.log.warn('renderer refused the ' + pic.name + ' layer (' + (reason || 'no reason') + '): ' +
                    (this.skipped.has(pic.name) ? 'left out' : 'drawn without the handoff'));
                this._queueNav();
                return;
            }
            if (op === 'layer' || op === 'pixels') this._fail('renderer refused ' + op + ' ' + ref);
        });
    }
    _event(event) {
        if (this.log.event) this.log.event(event);
    }
    // Asked some forty times a tick: the schema's items are looked up once.
    setting(key) {
        let item = this.items.get(key);
        if (item === undefined) this.items.set(key, item = this.ctx.settings.item(key) || null);
        if (!item) return undefined;
        const v = this.ctx.settings.get(key);
        if (item.type === 'choice') return item.options.some((o) => o[0] === v) ? v : item.default;
        return typeof v === 'boolean' ? v : item.default;
    }
    // Which of BMW's pop-ups (a speed camera, say) stands on the HUD or wants
    // to, counted from 1, whether the turn stands over it or gives way; 0: none.
    popup() { return this.popupUp || Nav.mono() - this.popupEnd < POPUP_GAP_MS ? this.popups : 0; }
    _queueNav() {
        // Coalesce fields from one provider burst. The 50 ms timer still
        // advances motion and expires a silent provider.
        if (!this.started || this.navTick) return;
        this.navTick = setImmediate(() => {
            this.navTick = null;
            this._tick();
        });
    }
    start() {
        this.started = true;
        this.directions = Nav.start(this.ctx, this.log, {
            changed: () => this._queueNav(),
            curvesWanted: () => this._contextWanted('roadView') && this.setting('navDirections') !== 'off',
            camerasWanted: () => this._contextWanted('bmwCameras'),
            popup: () => this.popup(),
            found: (n) => { const g = this.sources.geometry; if (g) g.record.popup(this.popups, n); },
            wanted: () => this.client.g65 && this.setting('projection') && this.setting('navDirections') !== 'off'
        });
        this.sources.start();
        this._calls();
        this.ctx.settings.onChange(() => { this.nextClaim = 0; this._tick(); });
        this.client.overStock = this.setting('overStock');
        this.client.connect();
        // While nothing can be drawn and nothing moves, a timer tick only
        // renews the heartbeat and polls the claim; any change of a source,
        // a setting, the renderer or the navigation ticks at once anyway.
        this._arm(50);
    }
    // The tick timer: every 50 ms; while idle, as before, a tick only
    // once the idle interval is over, and with Road view off (no traffic
    // sample can arrive to end it early) no wake-up before then either.
    _arm(ms, caught) {
        clearTimeout(this.tickTimer);
        this.timerMs = ms;
        const due = Nav.mono() + ms;
        this.tickTimer = setTimeout(() => {
            this.tickTimer = null;
            if (!this.started) return;
            const start = Nav.mono();
            // The app stood still (the head unit is busy): what the car sent
            // meanwhile waits to be read. Read it first: judged by what was
            // there before, the road would be too old, and gone for a second.
            if (this.load && !caught) this.load.late(start - due);
            if (!caught && start - due >= LATE_MS) {
                this.tickTimer = setTimeout(() => this._arm(0, true), 0);
                return;
            }
            if (!(this.idleUntil && start < this.idleUntil && !this.sources.traffic.road)) stalls.run(TICK, () => this._tick());
            if (this.started && !this.tickTimer) this._arm(this._nextMs(start));
        }, ms);
    }
    // Active ticks keep a 50 ms beat measured from the start of the last
    // tick, not from its end, so the tick's own work does not stretch the
    // period. A tick that overran skips the beats it missed (no burst).
    // Idle waits stay absolute: _timerMs() counts to idleUntil.
    _nextMs(start) {
        const ms = this._timerMs();
        if (ms !== 50) return ms;
        const spent = Nav.mono() - start;
        return spent < 50 ? 50 - spent : 50 - (spent % 50);
    }
    _timerMs() {
        if (this.calmAt !== undefined && Nav.mono() - this.calmAt >= CALM_MS) return CALM_BEAT_MS;
        if (!this.idleUntil || this.sources.traffic.active) return 50;
        return Math.max(50, Math.min(QUIET_MS, this.idleUntil - Nav.mono()));
    }
    stop() {
        this.started = false;
        stalls.enable(false);
        clearTimeout(this.tickTimer);
        this.tickTimer = null;
        if (this.navTick) clearImmediate(this.navTick);
        this.navTick = null;
        if (this.level) this.level.close();
        this.sources.stop();
        this.calls.stop();
        this.adas.stop();
        this.roadIcons.stop();
        if (this.directions) this.directions.stop();
        this.client.close();
        // A closed client says nothing of it: no step of the scene follows.
        this.drive3d.disconnected();
        this.dockRow.disconnected();
        this.pictures.clear();
        HudClaim.standing(this.ctx.spec.id, false);
    }
    _contextWanted(key) {
        return !!(this.started && !this.failed && this.client.g65 && this.setting('projection') &&
            this.setting(key) && !this.sources.block() && !this.claimBy);
    }
    // The first turn's pictures ahead of it, a step a turn of the event loop.
    _prepare() {
        if (this.prepared) return;
        this.prepared = true;
        const steps = this.art.warming(), step = () => {
            if (!this.started || this.failed) return;
            // What is wrong with them the first turn says itself.
            try { if (!steps.next().done) setImmediate(step); } catch (e) { /* not ready ahead */ }
        };
        setImmediate(step);
    }
    _fail(reason) {
        if (this.failed) return;
        this.failed = reason;
        this.log.warn('HUD withdrawn: ' + reason);
        this.stop();
        this.programme = { state: 'error' };
        this._status();
    }
    // Traffic030's view for this tick: one, however many ask; made anew after
    // long work, which its leases may not have outlived.
    _roadNow() {
        const now = Nav.mono();
        if (this.roadTick === undefined || now - this.roadAt >= ROAD_AGE_MS) {
            this.roadTick = this.sources.traffic.view(false, true);
            this.roadAt = now;
        }
        return this.roadTick;
    }
    _tick() {
        if (!this.started || this.failed) return;
        try {
            const now = Nav.mono();
            this.roadTick = undefined;
            if (this.load) this.load.begin();
            if (this.setting('projection')) {
                this._prepare();
                this.level.tick();
            }
            if (!this.nextClaim || now >= this.nextClaim) {
                this.claimBy = HudClaim.others(this.ctx.spec.id)[0];
                HudClaim.standing(this.ctx.spec.id, this.client.g65 && this.setting('projection'));
                this.nextClaim = now + 1000;
            }
            this.client.overStock = this.setting('overStock');
            this._calls();
            // The speed test needs the car's speed: Road view's ego speed.
            this.sources.roadView(this._contextWanted('roadView') || this._contextWanted('hideSpeedTest'));
            this.sources.standstill(this._contextWanted('hideSpeedTest'));
            // The 3D scene's assistance state: only while the scene can draw it.
            this.sources.drivingView(this._contextWanted('roadView') && !this.drive3d.off);
            if (this._contextWanted('roadView')) this.drive3d.warm();
            this.sources.dockRow(this._contextWanted('dockRow') && !this.dockRow.unable());
            const traffic = this.sources.traffic;
            if (!traffic.active || !this.setting('recordRoad')) traffic.trace = null;
            else if (!traffic.trace) traffic.trace = new Trace();
            this.sources.recordGeometry(!!traffic.trace);
            // Not by the trace: that ends while the renderer is gone, as after a stall.
            stalls.enable(!!(this.setting('recordRoad') && this.setting('roadView') && this.setting('projection')));
            // What the app costs, once a minute, with the recording or without:
            // the recording itself is part of the cost.
            if (!!this.load !== !!this.client.geo16)
                this.load = this.load ? null : new Load030(() => Nav.mono(), () => this.client.sentBytes, null, () => tally);
            // The lane clothoid the 3D road bends by: only while the scene can draw it.
            this.sources.roadShape(this._contextWanted('roadView') && !this.drive3d.off);
            this.sources.mapRoad(this._contextWanted('roadView') && !this.drive3d.off);
            // The red light ahead, for the scene's stop line.
            this.sources.trafficLights(this._contextWanted('roadView') && !this.drive3d.off);
            // The icon's tilt: the car's yaw rate and steering angle.
            this.sources.turning.enable((this._contextWanted('roadView') || this._contextWanted('positionMarker')) && !this.drive3d.off);
            const old = this.programme, p = decision(this);
            const phase = motion.phase(old.turn, p.turn, Nav.metres(p.turn));
            if (p.turn) p.turn = Object.assign({}, p.turn, { phase:phase.name });
            if (phase.passed) this._event('phase.passed');
            if (phase.passed || phase.name !== (old.turn && old.turn.phase || 'NONE'))
                this._event('phase.' + phase.name.toLowerCase().replace(/_/g, '-'));
            // The GS to phase mapping is unverified: log the raw step with
            // the displayed distance whenever the step or its agreement changes.
            const stepNote = phase.raw ? [p.turn.uid, phase.raw, phase.agree].join('|') : '';
            if (stepNote && stepNote !== this.stepNote)
                this.log.info('phase: ' + phase.raw + ' at ' + (p.turn.dist || '-') + ' ' + (p.turn.unit || '') +
                    ' -> ' + phase.name + (phase.agree ? '' : ' (distance disagrees)'));
            this.stepNote = stepNote;
            if (phase.passed) this.passedAt = now;
            // SlopeHud: no chevrons while the first manoeuvre is in
            // HIGH_GUIDING_DETAIL or PASSED (the 3 s delayHiding after it).
            if (p.panel && p.panel.kind === 'curve' && motion.hidesBends(p.turn, phase.name,
                this.passedAt != null && now - this.passedAt < motion.PASSED_MS)) p.panel = null;
            if (p.panel && p.panel.kind === 'curve' && !p.recalc) p.panel = this._bend(p.panel, now, p.turn && p.turn.routeEpoch);
            else this._noBend();
            this.cameraPose = p.road && this.setting('motion') ?
                motion.camera(this.cameraPose, p.turn, phase.passed, Nav.metres(p.turn), now) : null;
            p.viewMode = this.cameraPose && this.cameraPose.mode;
            if (p.viewMode !== old.viewMode && (old.viewMode || p.viewMode))
                this._event('view.' + (p.viewMode || 'fixed'));
            for (const field of ['guidingStep', 'combinedManeuverType', 'maneuverRestriction']) {
                const value = p.turn && p.turn[field];
                if (value && (!old.turn || value !== old.turn[field] || old.turn.uid !== p.turn.uid))
                    this._event('guide.' + value.toLowerCase().replace(/_/g, '-'));
            }
            if (!!p.calculating !== !!old.calculating) this._event(p.calculating ? 'route.calculating' : 'route.ready');
            this.programme = p;
            const kind = p.panel && p.panel.kind;
            if (kind !== (old.panel && old.panel.kind)) {
                this.panelStart = now;
                if (['single','section','inside','tunnel','border','tollgate'].includes(kind))
                    this._event('panel.' + kind);
                else if (old.panel && !['passive','curve'].includes(old.panel.kind))
                    this._event('panel.cleared');
            }
            const passive = !!(p.panel && p.panel.kind === 'passive');
            if (passive !== !!(old.panel && old.panel.kind === 'passive'))
                this._event(passive ? 'junction.shown' : 'junction.cleared');
            const bend = !!(p.panel && p.panel.kind === 'curve');
            if (bend !== !!(old.panel && old.panel.kind === 'curve')) this._event(bend ? 'bend.shown' : 'bend.cleared');
            // A disappearing context may also be a mode change, a map
            // takeover or a warning. Attribute only an observed feed loss.
            if (old.road && !p.road && this.sources.traffic.active) {
                const reason = this.sources.traffic.status;
                if (['stale', 'timing', 'geometry', 'down', 'hidden', 'reduced', 'warning', 'invalid'].includes(reason))
                    this._event('road.' + reason);
            }
            // Only the very same instruction and lane row may come back.
            // Anything else starts new layers: never animate from pre-gap pixels.
            const same = (h) => !!h && p.state === 'turn' && h.epoch === p.turn.routeEpoch &&
                h.source === p.turn.src && h.phone === p.turn.projected &&
                h.id === turnId(p.turn) && h.lanes === this._laneKey(p.turn);
            let next = false;
            if (this.held && (now - this.held.at >= HOLD_MS || !(SOFT.includes(p.state) || same(this.held)))) {
                // Expired, or something other than this route's step.
                this.held = null;
                next = p.state === 'turn' && this._nextStep();
                if (p.state === old.state) this._release();
            }
            if (p.state !== old.state) {
                if (old.state === 'turn' && ['warning','waiting-alerts'].includes(p.state) &&
                    this.pictures.has('turn') && this.pictures.get('turn').shown)
                    this.resumeRoute = { epoch:old.turn.routeEpoch, source:old.turn.src, phone:old.turn.projected };
                this._event('mode.' + p.state);
                if (old.state === 'warning' && this.sources.dock) this.sources.dock.settle();
                if (!this.held && old.state === 'turn' && SOFT.includes(p.state) && this.setting('projection') &&
                    this.pictures.has('turn') && this.pictures.get('turn').shown) {
                    this.held = { at:now, epoch:old.turn.routeEpoch, source:old.turn.src, phone:old.turn.projected,
                        id:turnId(old.turn), lanes:this._laneKey(old.turn) };
                    this._hide();
                } else if (this.held) {
                    // SOLO and COMPANION context rectangles differ.
                    this._remove('context');
                } else if (!next) this._clear();
            }
            // A whole RGBA texture routinely fills Node's write buffer.
            // Check the lease BEFORE a frame write, even on continuous data.
            this._speedGate(p);
            this._heartbeat(now);
            // It leaves now, not after the pictures drawn below: a turn's
            // first ones took half a second on a loaded head unit, and the
            // renderer hid the 3D scene meanwhile (25 Dec 2026, 16:20:37).
            if (this.client.flush) this.client.flush();
            if (this.load) this.load.mark();
            if (p.state === 'turn') {
                const r = this.resumeRoute;
                const back = same(this.held);
                this.held = null;
                this._turn(p.turn, now, back || (!!r && r.epoch === p.turn.routeEpoch &&
                    r.source === p.turn.src && r.phone === p.turn.projected));
            }
            if (!['warning','waiting-alerts'].includes(p.state)) this.resumeRoute = null;
            this.dockRow.settle();
            if (this.client.renew) this.client.renew();
            if (this.load) this.load.mark();
            this._scene3d(p, now);
            if (this.load) this.load.mark();
            // The context picture carries the panels only: the road is the
            // 3D scene, and a bend's chevrons are an overlay of their own.
            const chevrons = bend && this.overlay.able;
            this.overlay.chevrons(chevrons ? this._chevrons(p.panel) : null, now, !this.setting('motion'),
                (cv, number, unit) => this._bendDistance(cv, number, unit));
            if (p.panel && !chevrons) {
                const plan = layout(null, p.panel, this.setting('roadView'), this.cameraPose && this.cameraPose.zoom);
                if (kind && !bend && !passive && this.setting('motion') && now-this.panelStart < motion.ENTER)
                    plan.entry = Math.max(0, Math.floor((now-this.panelStart)/50)/10);
                this._picture('context', p.state === 'turn' ? COMPANION : SOLO,
                    JSON.stringify(plan), () => context(this.art, plan));
            } else this._remove('context');
            this.overlay.tick(now);
            this._dock();
            this._dockRow(p, now);
            // A lapsed 3D lease, once this tick has brought it all up to date.
            this.drive3d.answer(now);
            this._speedTest();
            // The speed-test cover's renderer lease is 500 ms: no idle ticks while it is up.
            this.idleUntil = this._quiet(p) && !this.coverAllowed ? now + (this.sources.traffic.trace ? 100 : QUIET_MS) : 0;
            this.calmAt = this._calm(p) ? (this.calmAt === undefined ? now : this.calmAt) : undefined;
            // No longer idle (or Road view on): back to 50 ms at once.
            if (this.tickTimer && this.timerMs > 50 && this._timerMs() === 50) this._arm(50);
            this._status();
            if (this.load) this.load.end(!!p.road);
        } catch (e) {
            this.log.error('HUD tick: ' + (e.stack || e));
            this._fail('tick');
        }
    }
    // The 3D driving scene from what this tick decided: the newest 030
    // sample (no 2D interpolation), the assistance state, the turn and the
    // bend warning.
    _scene3d(p, now) {
        const traffic = this.sources.traffic, on = !!p.road, generic = this._generic(p, now);
        const road = on ? this._roadNow() : null;
        const t = p.state === 'turn' && !p.calculating ? p.turn : null;
        const metres = t ? Nav.metres(t) : null;
        // A route whose turn is not shown yet is guided all the same.
        const guided = !p.calculating && this.setting('navDirections') !== 'off' && !!(this.directions && this.directions.routing());
        this.drive3d.frame({ active: !QUIET.has(p.state), on: on || generic, generic, road,
            // The G65's ego icon is there with or without a road. Alone it
            // never takes the HUD while there is no turn to show (BMW's or
            // the phone's guidance may have it); a turn held through a gap
            // keeps the scene it had.
            icon: !!(this.setting('roadView') || this.setting('positionMarker')) &&
                (p.state !== 'no-turn' || !!this.held && this.drive3d.built),
            cut: traffic.status === 'warning' || warned(this.sources), stamp: on ? traffic.stamp : null, turn: t, metres,
            assist: on ? this.sources.view030.view(now) : null, geometry: on ? this.sources.shape() : null, ahead: on ? this.sources.aheadRoad() : null, street: on ? this.sources.streetType() : null,
            lines: on ? this.sources.lines() : null, speed: on ? traffic.speed() : null, stop: on || generic ? this.sources.lights.stop() : null, bendRoad: !!this.setting('roadBend'),
            light: !!this.setting('lightDrawing'), turning: this.sources.turning.view(now), routing: !!t || guided, projected: !!(t && t.projected),
            final: t && t.kind === 'destination' && t.flag !== false ? metres : null,
            warning: this.bendWarning === undefined ? null : this.bendWarning }, now);
    }
    // BMW withholds its road view (reduced, or no lane it is sure of) while
    // a turn is shown: the G65 draws its generic lane where it has no
    // geometry (DEGRADED_GEOMETRY). Only for those two: a warning, a
    // withdrawn view or a feed that stopped still leaves the road empty,
    // and only a frame newer than all before counts (traffic withholds()).
    // It stays while BMW's road is taken up again, GENERIC_HOLD_MS at most.
    _generic(p, now) {
        const s = this.sources, t = s.traffic, may = !p.road && p.state === 'turn' && !p.calculating &&
            !!this.setting('roadView') && !!t.active && !warned(s);
        if (t.unstamped && !this.unstamped) this._event('road.unstamped');
        this.unstamped = t.unstamped;
        if (may && t.withholds()) this.genericAt = now;
        else if (!may || !['wait', 'timing', 'lanes'].includes(t.status) || !(now - this.genericAt < GENERIC_HOLD_MS))
            this.genericAt = -Infinity;
        return this.genericAt !== -Infinity;
    }
    // The bend's chevron tightness from the ADAS curve profile, polled
    // only while the chevrons are up and the car moves (or its speed is
    // unknown). Without data: the default chevrons.
    // The profile belongs to one route (its epoch); a new route, a
    // recalculation or no bend drops it. A held bend (after it, range 0)
    // keeps the tightness last read for it and reads nothing new.
    // The warning level compares the ADAS estimated bend speed with Road
    // view's ego speed (our formula: the G65 gets it from its navigation):
    // it tints the 3D scene's iconic element and is logged when its band
    // changes.
    _bend(panel, now, epoch) {
        this.adas.bind(epoch);
        if (panel.held) {
            const t = this.bendLook && this.bendLook.epoch === epoch && this.bendLook.side === panel.side && this.bendLook.tightness;
            return t ? Object.assign({}, panel, { tightness: t }) : panel;
        }
        const speed = this.sources.traffic.speed();
        // navigation.ADAS is not polled: on 030 its NavGraph2 profiles are
        // setter-only (getter id 0), written by the head unit for the car,
        // and a read in the manifest makes the app manager refuse the
        // install (generateSomeipInterfaces). Chevrons keep the default
        // tightness until another curvature source is wired. Tests set
        // Adas030.READABLE to exercise the path.
        if (Adas030.READABLE) this.adas.poll(speed === null || Math.abs(speed) > 1.4, now);
        const t = tightness(this.adas.severity(panel.range, now));
        this.bendLook = { epoch, side: panel.side, tightness: t !== 'default' && t };
        const estimate = this.adas.estimate(panel.range, now);
        const w = speed === null ? null : warningLevel(Math.abs(speed) * 3.6, estimate);
        this.bendWarning = w;
        const band = w === null ? 'none' : w >= 60 ? 'red' : w >= 30 ? 'yellow' : 'below';
        if (band !== this.warningBand) {
            this.warningBand = band;
            this.log.info('bend warning: ' + band + (w === null ? '' : ' level ' + w + ' at ' +
                Math.round(Math.abs(speed) * 3.6) + ' km/h, estimate ' + estimate + ' km/h, ' + Math.round(panel.range) + ' m'));
        }
        return t === 'default' ? panel : Object.assign({}, panel, { tightness: t });
    }
    // No bend: the ADAS profile is not kept.
    _noBend() {
        if (this.bendLook === undefined && this.warningBand === undefined) return;
        this.bendLook = this.warningBand = this.bendWarning = undefined;
        this.adas.reset();
    }
    // Only the ego icon on the HUD and nothing that could move it (no tilt
    // proven, no speed cover up): a tick renews the heartbeat, no more. What
    // ends it ticks at once (a turn, a panel, a warning, the first sample of
    // a road, a setting).
    _calm(p) {
        return p.state === 'marker' && !p.road && !p.panel && !this.pictures.size && !this.overlay.active && !this.cameraPose && !this.held &&
            !this.sources.traffic.holds() && !this.directions.routing() && !this.setting('dockRow') && !this.client.hudTest &&
            !this.sources.turning.known();
    }
    _quiet(p) {
        return QUIET.has(p.state) && !p.road && !p.panel && !this.pictures.size && !this.overlay.active && !this.cameraPose &&
            !this.sources.traffic.road && !(this.directions && this.directions.routing());
    }
    _heartbeat(now) {
        if (!this.client.g65) return;
        const p = this.programme, quiet = p.state !== 'off', moving = !!p.road;
        let state = p.state;
        if (state === 'turn' && (moving || p.panel)) state = 'turn-context';
        else if (state === 'turn' && (this.overlay.rowOn || this.pictures.has('row'))) state = 'turn-lanes';
        if (state === 'waiting-alerts') {
            if (this.sources.brake === 0) state = 'waiting-ems';
            else if (this.sources.emergency === 0) state = 'waiting-brake';
        }
        if (this.moving === moving && this.sentState === state && this.sentOver === this.client.overStock &&
            this.sentTest === this.client.hudTest && this.pulsed !== undefined &&
            now - this.pulsed < (moving || this.drive3d.wanted || this.sources.traffic.trace || this.client.hudTest ? 100 : 500)) return;
        const traffic = this.sources.traffic;
        const fields = Object.assign({}, this.directions.laneStatus());
        // For the renderer's log, the only one that leaves the head unit.
        fields.scene = this.drive3d.state;
        fields.panels = this.overlay.able ? 'moving' : 'images';
        if (traffic.active) {
            for (const name of Object.keys(traffic.counts)) fields[name] = Math.min(65535, traffic.counts[name]);
        }
        // Urgent status changes can pulse much sooner than the ordinary
        // renewal. Keep samples queued across these early heartbeats.
        if (traffic.trace && traffic.trace.lines.length &&
            (this.lastBatch == null || now - this.lastBatch >= 95)) {
            fields.road16 = traffic.trace.take();
            this.lastBatch = now;
        }
        if (traffic.trace && this.sources.geometry && (!this.nextGeometry || now >= this.nextGeometry)) {
            fields.curve16 = this.sources.geometry.snapshot();
            this.nextGeometry = now+1000;
        }
        // The recording's second part: one record a heartbeat at most, and
        // only to a renderer that takes it (0.11.11, hello geo16).
        if (traffic.trace && this.sources.geometry && this.client.geo16) {
            const geo = this.sources.geometry.geo();
            if (geo) fields.geo16 = geo;
        } else if (this.load) {
            const load = this.load.take(now);
            if (load) fields.geo16 = load;
        }
        if (this.client.heartbeat(quiet, state, moving, traffic.status, this.directions.cameraStatus(), fields) === false) return;
        this.moving = moving;
        this.sentState = state;
        this.sentOver = this.client.overStock;
        this.sentTest = this.client.hudTest;
        this.pulsed = now;
    }
    // The turn: its panels and lane row are overlays the renderer moves, as
    // the G65's (overlay030.js), and the turn image, empty, is what holds
    // the slot for them. A renderer that cannot: both images at rest.
    // resume: the same step back after a gap, shown with no entrance.
    _turn(m, now, resume) {
        const street = this.setting('street'), over = this.overlay;
        // The road signs there are pictures of, for both panels.
        const signs = [m, m.then].map((t) => (street && t && t.roadLine ? this.roadIcons.line(t.roadLine) : null));
        const key = m.kind === 'calculating' ? 'calculating/' + m.beat :
            navKey(m.lanes ? Object.assign({}, m, { lanes: null }) : m) + '/' + street + '/' + JSON.stringify(signs.map((s) => s && s.icons.map((i) => i.key)));
        const lanes = this._lanes(m), laneKey = lanes ? JSON.stringify(lanes) : '';
        // Not on a mere change of the distance: the step's image stays up.
        const step = motion.step(m);
        if (!this.pictures.has('turn') || this.turnStep !== step) over.again(now);
        this.turnStep = step;
        const pic = this._picture('turn', TURN, over.able ? 'overlay' : key,
            () => (over.able ? Buffer.alloc(TURN.w * TURN.h * 4) : this.art.turn(m, street, signs)));
        if (over.able) {
            if (!this.panels || this.panels.key !== key) this.panels = Object.assign({ key }, this.art.panels(m, street, signs));
            if (!this.lane || this.lane.key !== laneKey) this.lane = { key: laneKey, row: lanes ? G65.lanePicture(this.art, lanes) : null };
            over.turn({ key: motion.step(m), first: this.panels.first, then: m.then ? motion.step(m.then) : null, second: this.panels.second,
                row: this.lane.row, lanes }, now, pic.shown, !!resume || !this.setting('motion'));
            this._lanesEvent();
            // It gave up on this very frame: images instead.
            if (!over.able) return this._turn(m, now, resume);
            this._remove('row');
            if (pic.held) this._unhold(pic);
            return;
        }
        if (pic.held) this._unhold(pic);
        const row = lanes ? laneStrip(this.art, lanes) : null;
        if (!row) return this._remove('row');
        const strip = this._picture('row', ROW, laneKey, () => row);
        // The row returns together with its arrow, never ahead of it.
        if (strip.held && !pic.held) this._unhold(strip);
    }
    _lanesEvent() {
        const on = this.overlay.lanesShown;
        if (on === !!this.lanesOn) return;
        this.lanesOn = on;
        this._event(on ? 'lanes.shown' : 'lanes.removed');
    }
    // The bend's chevrons as the G65's overlay has them.
    _chevrons(p) {
        const t = p.tightness || 'default';
        return { side: p.side, key: p.side + '/' + t, raster: bendRaster(this.art, p.side, t),
            number: p.inside || p.dist == null ? '' : String(p.dist), unit: p.unit };
    }
    // Its distance between the two chevron places: 104 px at most, centred,
    // the unit 4 px after the number on one baseline, on its own halo.
    _bendDistance(cv, number, unit) {
        const f = G65.get().faces, past = (cv.w - 104) / 2, n = f.number.measure(number), u = f.medium.measure(unit);
        const w = n + 4 + u;
        if (!(w <= 104)) return;
        const left = (cv.w - w) / 2, base = past + f.number.baseline(0);
        G65.blur(cv, left, past, w, f.number.lineHeight, G65.BLUR.chevrons, 1, G65.BLACK_STOPS);
        f.number.draw(cv, number, left, base, w + 1, G65.C.content, true);
        f.medium.draw(cv, unit, left + n + 4, base, w + 1, G65.C.content, true);
    }
    _laneKey(m) {
        const lanes = this._lanes(m);
        return lanes ? JSON.stringify(lanes) : '';
    }
    // The lane row with only the elements the driver enabled.
    _lanes(m) {
        if (!this.setting('lanes') || !m.lanes) return null;
        return laneView(m.lanes, { bar: this.setting('laneBargraph'), next: this.setting('laneSecondRow'),
            ccp: this.setting('laneCcp') });
    }
    _unhold(pic) {
        // Show a held layer only once its current pixels are on the wire;
        // an opacity change is sent at once, a texture may wait for drain.
        if (this.client.queued && this.client.queued(pic.ref)) return;
        pic.held = false;
        this._opacity(pic, 1);
    }
    _opacity(pic, v) {
        pic.alpha = v;
        this.client.opacity(pic.ref, v);
    }
    // SlopeHud's dock band, while a turn layer exists: pre-rendered once,
    // and goes with it. SHUD's setVisible jumps to its target with no fade,
    // so the band is at full opacity as soon as the turn shows at all, and
    // transparent while the turn is (held or before its grant).
    _dock() {
        const turn = this.pictures.get('turn');
        // The dock band needs the G65 frame renderer (a handoff part).
        if (!turn || !this.client.g65Frame || this.skipped.has('dock')) return this._remove('dock');
        const colour = token('surface_dock_defaultone').slice(0, 3);
        const pic = this._picture('dock', Dock.DOCK, 'dock|' + colour.join(), () => Dock.band(colour));
        const a = turn.alpha == null || turn.alpha > motion.MIN ? 1 : motion.MIN;
        if (pic.alpha !== a) this._opacity(pic, a);
    }
    // The dock row stands only beside what the HUD draws anyway: it never
    // asks for the HUD itself. A BMW warning takes it away with the rest.
    // Something else of ours is on the renderer for this state. The row
    // goes with that and never asks for the HUD by itself: not without a
    // turn, not for a scene that could not be made.
    _companion(p) {
        if (this.drive3d.present) return true;
        if (p.state === 'turn') return this.pictures.has('turn');
        return this.pictures.has('context') || (p.state === 'context' && !!p.panel && this.overlay.active);
    }
    _dockRow(p, now) {
        const on = !!this.setting('dockRow'), s = this.sources;
        if (on !== !!this.rowOn) this._event(on ? 'dockrow.on' : 'dockrow.off');
        this.rowOn = on;
        const warning = s.traffic.status === 'warning' || warned(s);
        const active = on && !QUIET.has(p.state) && !warning && this._companion(p);
        const view = active && s.dock.active ? s.dock.view(now) : null;
        this.dockRow.frame({ active: !!view, view, motion: !!this.setting('motion') }, now);
        const unable = active ? this.dockRow.unable() : '';
        this.rowMissing = !active ? '' : unable || (!view ? 'waiting' : ROW_NAMES.filter(([k]) => view.why[k])
            .map(([k, name]) => name + ' ' + view.why[k]).join(', '));
        if (!view) return;
        // Which number is missing, never one: when its reason changes, once
        // a minute at most. A car that never sends one says so once.
        for (const [k] of ROW_NAMES) {
            const why = view.why[k], noted = this.rowNoted[k];
            if (why === 'checking' || (noted ? noted.why === why || now - noted.at < ROW_NOTE_MS : !why)) continue;
            this.rowNoted[k] = { why, at: now };
            if (!why) continue;
            this._event('dockrow.no-' + k);
        }
    }
    // "Hide BMW speed (test)", never saved. It fails closed: the box shows
    // only on positive evidence that the car stands (a fresh, valid Road
    // view ego speed, not negative, below 0.3 m/s, AND the car's own
    // confirmed driving direction "standing") while our turn is actually
    // visible. Unknown, invalid, stale or negative: no box, no flag.
    // Evidence of motion switches the test off at once. Logged throughout.
    // _speedGate runs before the heartbeat, so the renderer hears hud_test
    // only while the box is allowed; _speedTest draws or removes it after
    // this tick's layers are settled.
    // Calls on the HUD: watched only while the setting is on. Switched off,
    // nothing of a call is kept: Calls030 forgets it, and so does the
    // panel cache (the card's pixels name the caller).
    _calls() {
        const on = !!this.setting('calls');
        if (on === this.calls.running) return;
        this.calls.enable(on);
        if (!on) forgetCall();
    }
    _speedGate(p) {
        const on = !!this.setting('hideSpeedTest');
        if (on !== !!this.speedTestOn) {
            this.log.info('speed test: ' + (on ? 'on' : 'off'));
            this._event(on ? 'cover.on' : 'cover.off');
        }
        this.speedTestOn = on;
        // Motion latches the test off until the user turns it on again:
        // every settings change ticks at once, so the off is always seen.
        if (!on) { this.speedMoved = false; this.sources.unlatch(); }
        let gate = 'off';
        if (on) {
            const t = this.sources.traffic, v = t.speed(), dir = this.sources.direction, rest = this.sources.rest();
            if (!this.client.g65Frame || this.skipped.has('cover')) gate = 'renderer without the test';
            else if (this.speedMoved) gate = 'moving';
            else if (this.sources.moved() || (v != null && Math.abs(v) >= STANDING) || dir === 'moving' || rest === 'moving') {
                gate = 'moving';
                this.speedMoved = true;
                this.log.info('speed test: the car moves (' + (v != null && Math.abs(v) >= STANDING ? Math.round(Math.abs(v) * 3.6) + ' km/h' : 'the car says so') + '), switched off');
                this.speedTestOn = false;
                setImmediate(() => this.ctx.settings.set('hideSpeedTest', false));
            } else if (!t.standing() && rest !== 'standing') gate = rest === 'invalid' ? 'standstill speed not valid' : 'no fresh standstill speed';
            else if (dir !== 'standing') gate = 'standstill not confirmed';
            else if (p.state !== 'turn' || !this._turnVisible()) gate = 'turn not shown';
            else gate = 'shown';
        }
        this.coverAllowed = gate === 'shown';
        this.client.hudTest = this.coverAllowed;
        if (gate !== this.coverGate && (gate === 'shown' || this.coverGate === 'shown' || on))
            this.log.info('speed test: cover ' + (gate === 'shown' ? 'allowed' : 'hidden (' + gate + ')'));
        if (gate !== this.coverGate) this._coverEvent(gate);
        this.coverGate = gate;
    }
    // The same in the exported HUD log: why the box is or is not there.
    _coverEvent(gate) {
        const name = COVER_GATES[gate];
        if (name) this._event('cover.' + name);
    }
    // Our turn layer, drawn and at more than its waiting opacity: not held,
    // not waiting for its grant.
    _turnVisible() {
        const t = this.pictures.get('turn');
        return !!t && t.shown && !t.held && !this.held && t.alpha != null && t.alpha > motion.MIN &&
            (!this.overlay.able || this.overlay.visible);
    }
    _speedTest() {
        const show = this.coverAllowed && this._turnVisible();
        if (!show && this.coverAllowed) {
            // The turn went in this tick: no box, and the flag goes too.
            this.coverAllowed = this.client.hudTest = false;
            this.log.info('speed test: cover hidden (turn not shown)');
            this._coverEvent(this.coverGate = 'turn not shown');
        }
        if (show) {
            const had = this.pictures.has('cover');
            this._picture('cover', Cover.COVER, 'cover', Cover.picture);
            if (!had) this.log.info('speed test: cover shown');
        } else this._remove('cover');
    }
    _picture(name, rect, key, render) {
        let pic = this.pictures.get(name);
        if (pic && pic.key === key) return pic;
        const pixels = render();
        if (!pic) {
            const opts = Object.assign({ target: 'hud', klass: 'content', z: 0, fps: 5 }, rect);
            // A renderer without the G65 frame (0.11.8) refuses the G65
            // turn and row rectangles as HUD instructions: plain layers
            // there, without the over-stock handoff; so too after a refusal.
            // The companion rectangle is the same on both.
            if (opts.hud_instruction && ((!this.client.g65Frame && (name === 'turn' || name === 'row')) || this.plain.has(name)))
                delete opts.hud_instruction;
            opts.opacity = 1;
            pic = { name, ref: this.client.image(opts), shown: false, alpha: opts.opacity, instruction: !!opts.hud_instruction };
            this.pictures.set(name, pic);
        }
        this._write(pic, key, pixels);
        return pic;
    }
    _write(pic, key, pixels) {
        if (!pic.ref || !this.client.pixels(pic.ref, pixels)) throw new Error('Rejected HUD image ' + pic.name);
        pic.key = key;
    }
    _remove(name) {
        const pic = this.pictures.get(name);
        if (!pic) return;
        this.client.drop(pic.ref);
        if (pic.shown) this._event((name === 'row' ? 'lanes' : name) + '.removed');
        this.pictures.delete(name);
    }
    _clear() {
        this.held = null;
        this.pictures.forEach((v, key) => this._remove(key));
        this.overlay.clear();
        this._lanesEvent();
        this.panels = this.lane = null;
    }
    // Another step ends the gap: everything of the old one goes but the turn
    // image that holds the slot. It is empty under the overlays, so no old
    // pixel can come back with it. Dropped with the rest, it gave 0x323 back
    // to BMW's roadbook for 2.6 s (26 Dec 2026, 19:03:20). False: images of
    // the turn itself, which must go.
    _nextStep() {
        const turn = this.pictures.get('turn');
        if (!turn || turn.key !== 'overlay' || !this.overlay.able) return false;
        for (const name of Array.from(this.pictures.keys())) if (name !== 'turn') this._remove(name);
        this.overlay.endTurn();
        this._lanesEvent();
        this.panels = this.lane = null;
        return true;
    }
    _hide() {
        // A lapsed step is never shown: transparent, still holding 323.
        this._remove('context');
        for (const name of ['turn', 'row']) {
            const pic = this.pictures.get(name);
            if (!pic) continue;
            pic.held = true;
            this._opacity(pic, motion.MIN);
        }
        this.overlay.hold();
        this._lanesEvent();
    }
    _release() {
        this._remove('turn');
        this._remove('row');
        this.overlay.endTurn();
        this._lanesEvent();
        this.panels = this.lane = null;
    }
    drawn() {
        const primary = this.pictures.get(this.programme.state === 'turn' ? 'turn' : this.programme.state);
        // The car without a route, and a road without a panel, are the 3D
        // scene alone.
        if (this.programme.state === 'marker') return !!(this.client.ready && this.drive3d.up);
        if (!primary && this.programme.state === 'context' && this.programme.road) return !!(this.client.ready && this.drive3d.shown);
        return !!(this.client.ready && primary && primary.shown);
    }
    onStatus(fn) { this.listeners.push(fn); fn(this.statusText()); }
    _status() {
        const text = this.statusText();
        const context = this.pictures.get('context');
        const key = [text, this.roadStatus(), this.cameraStatus(), context && context.shown, this.drive3d.shown, this.drive3d.up].join('|');
        if (key === this.lastStatus) return;
        this.lastStatus = key;
        this.listeners.forEach((fn) => {
            try { fn(text); } catch (e) { this.log.warn('HUD page: ' + e); }
        });
    }
    roadStatus() {
        const traffic = this.sources.traffic;
        if (traffic.road && traffic.recovering) return 'Checking timing';
        const status = traffic.status;
        return ({ down: 'Unavailable', hidden: 'Hidden by BMW', reduced: 'Reduced by BMW', stale: 'Signal expired',
            geometry: 'No matching lane', timing: 'Checking timing', warning: 'BMW warning', invalid: 'Invalid data',
            vehicles: 'Vehicles', objects: 'Lane only', lanes: 'Lane only' })[status] || 'Waiting';
    }
    cameraStatus() {
        const status = this.directions && this.directions.cameraStatus();
        return ({ disabled: 'Disabled by BMW', error: 'Unavailable', empty: 'No event', filtered: 'No eligible event',
            stale: 'Signal expired', single: 'Camera ahead', section: 'Section ahead', inside: 'In section' })[status] || 'Waiting';
    }
    statusText() {
        if (this.failed) return STATES.error;
        if (this.speedTestOn && COVER_GATES[this.coverGate]) return 'Speed test: ' + this.coverGate;
        if (this.rowMissing && this.drawn()) return 'Speed row: ' + this.rowMissing;
        if (this.pictures.size && !this.drawn()) return ({
            'wait.popup': 'BMW pop-up active', 'wait.list': 'BMW list active',
            'wait.roadbook': 'Waiting for BMW guidance', 'wait.unknown': 'Checking HUD availability',
            'wait.occupied': 'HUD in use', 'wait.quiet': 'Resuming guidance',
            'wait.refused': 'BMW refused, yielding'
        })[this.lastTarget] || 'Waiting for the HUD slot';
        if (this.over && this.drawn()) return 'Over BMW content';
        const row = this.pictures.get('row');
        if (this.programme.state === 'turn' && (this.overlay.lanesShown || (row && row.shown))) return 'Turn and lanes';
        if (this.programme.state === 'turn' && this.programme.recalc) return 'Recalculating route';
        if (this.programme.state === 'turn' && this.programme.calculating) return 'Calculating route';
        return STATES[this.programme.state] || STATES.connecting;
    }
}
module.exports = Projection;
module.exports.decision = decision;
