// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const HudApp = require('./hud');
const { Sources030 } = require('./sources030');
const { Art030, bytes } = require('./art030');
const { Canvas } = require('./kit/canvas');
const motion = require('./motion030');
const Nav = require('./nav');
const { navKey } = require('./hud_nav');

const MARKER = { x: 0, y: 104, w: 800, h: 72 };
const { TURN, ROW, SOLO, COMPANION, layout, context, laneStrip } = require('./context030');
// Keep the full design canvas in the centre-display thumbnails. Fit the
// actual instrument sheets to the upper area of the High3 viewer grid.
const BAND = { x: 120, y: 100, w: 560, h: 128 };
const UPPER = { x: 122, y: 102, w: 556, h: 76 };
const PROFILES = ['daily', 'sport', 'redline', 'minimal', 'shiftonly', 'boost', 'warmup', 'track', 'cruise', 'retro', 'mview', 'vector'];
const STATES = {
    off: 'Off', connecting: 'Waiting for Cluster renderer', unsupported: 'Needs 030 High3 and Cluster renderer 0.10.14',
    'waiting-hud': 'Waiting for HUD selection', 'hud-off': 'BMW HUD is off', 'hud-mode': 'BMW HUD mode in use',
    'waiting-alerts': 'Waiting for warning status', warning: 'BMW warning active', 'no-fix': 'Waiting for a position fix',
    'no-turn': 'Waiting for guidance', 'no-marker': 'Ready for guidance', 'park-only': 'Calibration requires Park',
    vehicle: 'Vehicle is switching modes', busy: 'Another display is in use', error: 'Drawing stopped',
    context: 'Road information', turn: 'Turn guidance', marker: 'Position', calibration: 'Calibration', instruments: 'Instruments'
};
function decision(hud) {
    const profile = hud._chosenName();
    if (!hud.setting('projection') || profile === 'off') return { state: 'off' };
    if (!hud.client.ready) return { state: 'connecting' };
    if (!hud.client.g65) return { state: 'unsupported' };
    const block = hud.sources.block();
    if (block) return { state: block };
    if (hud.vstate.hold()) return { state: 'vehicle' };
    if (hud.claimBy || hud.screen.yielded) return { state: 'busy' };
    const nav = hud.directions;
    const road = hud.client.context030 && hud.setting('roadView') && hud.sources.traffic.view() || null;
    const panel = hud.client.context030 && nav && nav.camera && nav.camera() || null;
    if (nav && hud._navMode() !== 'off' && nav.routing()) {
        const v = nav.view(hud._navMode());
        if (v.show && !v.show.unreliable && v.show.kind !== 'follow') return { state: 'turn', turn: v.show, road, panel };
        if (v.giveWay || v.mismatch) return { state: 'no-turn' };
        if (hud._navMode() === 'route' && !(profile === 'g65' && (road || panel))) return { state: 'no-turn' };
    }
    if (profile === 'grid' || profile === 'wincal') {
        const car = hud.car.data();
        return car.stage === 'P' && car.speed === 0 ? { state: 'calibration', profile } : { state: 'park-only' };
    }
    if (PROFILES.indexOf(profile) >= 0) return { state: 'instruments', profile };
    if (profile === 'g65' && (road || panel)) return { state: 'context', road, panel };
    if (profile !== 'g65' || !hud.setting('positionMarker')) return { state: 'no-marker' };
    return { state: hud.sources.positionReady() ? 'marker' : 'no-fix' };
}

function calibration(name) {
    const cv = new Canvas(UPPER.w, UPPER.h), color = '#b2d8ff';
    if (name === 'grid') {
        for (let x = 20; x < cv.w; x += 20) cv.fillRect(x, 0, 1, cv.h, '#96caff65');
        for (let y = 4; y < cv.h; y += 20) cv.fillRect(0, y, cv.w, 1, '#96caff65');
    }
    for (const x of [0, cv.w - 24]) for (const y of [0, cv.h - 2]) {
        cv.fillRect(x, y, 24, 2, color);
        cv.fillRect(x ? cv.w - 2 : 0, y ? cv.h - 24 : 0, 2, 24, color);
    }
    cv.fillRect(cv.w / 2 - 1, cv.h / 2 - 16, 2, 32, color);
    cv.fillRect(cv.w / 2 - 16, cv.h / 2 - 1, 32, 2, color);
    return bytes(cv);
}

// A single connection owns all pictures. The programme selected below
// chooses either the G65 guidance layers or a telemetry profile, never both.
class Projection extends HudApp {
    constructor(ctx) {
        super(ctx);
        this.art = new Art030();
        this.programme = { state: 'connecting' };
        this.pictures = new Map();
        this.sources = new Sources030(ctx, () => this._guard('source', () => this._sync(false)));
        this.client.on('disconnected', () => {
            this.sources.roadView(false);
            if (this.directions) this.directions.camera();
            this.pictures.clear();
            this.atlases.clear();
            if (this.gEnvTex) this.gEnvTex.clear();
            this.widgets.clear();
            this.placed = [];
            this.layerStates.clear();
            this.targetState = null;
            this.pulsed = undefined;
            this.programme = { state: 'connecting' };
            this.activeName = 'off';
            this._status();
        });
        this.client.on('refused', (op, ref) => {
            if (op === 'layer' || op === 'pixels') this._fail('renderer refused ' + op + ' ' + ref);
        });
    }

    start() {
        this.directions = Nav.start(this.ctx, this.log, {
            camerasWanted: () => this._contextWanted('bmwCameras'),
            wanted: () => this.client.g65 && this.setting('projection') && this._chosenName() !== 'off' && this._navMode() !== 'off'
        });
        this.sources.start();
        super.start();
    }

    stop() {
        this.started = false;
        this.sources.stop();
        clearTimeout(this._statusT);
        super.stop();
    }

    _contextWanted(key) {
        return !!(this.started && !this.failed && this.client.context030 && this.client.ready &&
            this.setting('projection') && this.setting(key) && this._chosenName() !== 'off' &&
            !this.sources.block() && !this.vstate.hold() && !this.claimBy && !this.screen.yielded);
    }

    _layoutName() {
        return this.programme && this.programme.state === 'instruments' ? this.programme.profile : 'off';
    }
    _vehKeep() { return false; }
    _vehicleState() { this._rebuild(); }
    _rebuild() { this._guard('rebuild', () => this._sync(true)); }

    // A render failure closes the connection rather than renewing old layers.
    _guard(where, fn) {
        try { fn(); }
        catch (e) {
            this.log.error('HUD ' + where + ': ' + (e.stack || e));
            if (this.pictures && ['tick', 'rebuild', 'source'].indexOf(where) >= 0) this._fail(where);
        }
    }
    _fail(reason) {
        if (this.failed) return;
        this.failed = reason;
        this.log.warn('HUD withdrawn: ' + reason);
        this.client.close();
        this.programme = { state: 'error' };
        this._status();
    }

    _fit(box) {
        // Layer offsets are integral. Leave one pixel when fitting an
        // odd-sized box into the even-sized upper area.
        return Math.min(1, super._scale()) * Math.min(1,
            (UPPER.w - box.w % 2) / Math.max(1, box.w), (UPPER.h - box.h % 2) / Math.max(1, box.h));
    }
    _scale() { return this._fit(this._placedBox()); }
    _offset() {
        if (!this.placed.length) return { x: 0, y: 0 };
        return this._placement(this._placedBox());
    }
    positionOf(name) {
        const widgets = this.layouts.load(name).widgets;
        const x = Math.min(...widgets.map((w) => w.x)), y = Math.min(...widgets.map((w) => w.y));
        const right = Math.max(...widgets.map((w) => w.x + w.w)), bottom = Math.max(...widgets.map((w) => w.y + w.h));
        return this._placement({ x, y, w: right - x, h: bottom - y });
    }
    _placement(box) {
        const scale = this._fit(box);
        const limit = (k, dim, setting) => {
            const padding = Math.floor((1 - scale) * box[dim] / 2 + 1e-6);
            const left = UPPER[k] - box[k] - padding;
            const right = UPPER[k] + UPPER[dim] - box[k] - box[dim] + padding;
            const centre = Math.round((left + right) / 2);
            const offset = Math.max(left, Math.min(right, centre + (this.setting(setting) || 0)));
            return { offset, delta: offset - centre };
        };
        const x = limit('x', 'w', 'hudX'), y = limit('y', 'h', 'hudY');
        return { x: x.offset, y: y.offset, dx: x.delta, dy: y.delta, scale, box };
    }

    _tick() {
        if (this.failed) return;
        this._sync(false);
        super._tick();
        this._heartbeat();
    }
    _heartbeat() {
        if (!this.client.g65 || this.client.blocked || this.failed) return;
        const now = Nav.mono();
        const quiet = this.programme.state !== 'off';
        const moving = !!this.programme.road;
        if (this.quiet === quiet && this.moving === moving && this.pulsed !== undefined &&
            now - this.pulsed < (moving ? 100 : 500)) return;
        let state = this.programme.state;
        if (state === 'turn' && (moving || this.programme.panel)) state = 'turn-context';
        else if (state === 'turn' && this.pictures.has('row')) state = 'turn-lanes';
        if (state === 'waiting-alerts') {
            if (this.sources.brake === 0) state = 'waiting-ems';
            else if (this.sources.emergency === 0) state = 'waiting-brake';
        }
        this.client.heartbeat(quiet, state, moving, this.sources.traffic.status, this.directions ? this.directions.cameraStatus() : 'off');
        this.moving = moving;
        this.pulsed = now;
        this.quiet = quiet;
    }

    _sync(force) {
        if (!this.started || !this.sources || this.failed) return;
        this.sources.roadView(this._contextWanted('roadView'));
        if (this.directions) this.directions.camera();
        const old = this.programme, p = decision(this);
        const changed = old.state !== p.state || old.profile !== p.profile;
        this.programme = p;
        if (changed) {
            this.log.info('projection ' + p.state + (p.profile ? ' ' + p.profile : ''));
            // Withdraw the old programme in one pass. The heartbeat also
            // covers the period with no layers during a BMW warning.
            this._heartbeat();
            this._clear();
        }
        if (force || changed) {
            if (this.setting('engineData') && this.client.g65) this._startDme();
            // The component engine owns only instruments. Its rebuild resets
            // layer state, so do not run it for a live turn setting change.
            if (this.client.g65 && (old.state === 'instruments' || p.state === 'instruments')) super._rebuildInner();
            this._status();
        }
        if (p.state === 'context') {
            this._companion(p);
        } else if (p.state === 'marker') {
            const accent = this.setting('accent');
            this._picture('marker', MARKER, accent, () => this.art.marker(accent));
        } else if (p.state === 'calibration') {
            this._picture('calibration', UPPER, p.profile, () => calibration(p.profile));
        } else if (p.state === 'turn') {
            const m = p.turn, street = this.setting('street');
            // Lanes have a separate texture. Their updates need no turn upload.
            const key = navKey(m.lanes ? Object.assign({}, m, { lanes: null }) : m) + '/' + street;
            const now = Nav.mono(), enabled = this.setting('motion');
            const step = motion.step(m);
            const ref = this._picture('turn', TURN, key, () => this.art.turn(m, street), enabled);
            if (step !== this.step || !enabled) {
                for (const anim of this.anims || []) this.client.stop(ref, anim);
                this.anims = enabled ? motion.tracks().map((t) => this.client.animate(ref, t)) : null;
                this.step = step;
                this.turnAt = enabled ? now : null;
            }
            this._fade('turn', this.turnAt, now, motion.ENTER);
            const laneKey = this.setting('lanes') && m.lanes ? JSON.stringify(m.lanes) : '';
            if (this.laneKey !== laneKey) {
                this.row = laneKey ? laneStrip(this.art, m.lanes) : null;
                this.laneKey = laneKey;
            }
            if (this.row) {
                // Lane directions may change without the strip disappearing.
                // Only an actual entrance starts another lane fade.
                if (!enabled) this.rowAt = null;
                else if (!this.pictures.has('row')) this.rowAt = now;
                this._picture('row', ROW, laneKey, () => this.row, enabled);
                this._fade('row', this.rowAt, now, motion.LANES_IN);
            } else this._remove('row');
            if (p.road || p.panel) this._companion(p);
            else this._remove('context');
        }
    }

    _fade(name, at, now, duration) {
        const pic = this.pictures.get(name);
        const alpha = at == null ? 1 : motion.opacity(now - at, duration);
        if (pic.opacity === alpha) return;
        this.client.set(pic.ref, { opacity: alpha });
        pic.opacity = alpha;
    }

    _companion(p) {
        // Set the short lease before sending the first moving image.
        if (p.road && !this.moving) this._heartbeat();
        const plan = layout(p.road, p.panel);
        const key = JSON.stringify(plan);
        const rect = p.state === 'turn' ? COMPANION : SOLO;
        this._picture('context', rect, key, () => context(this.art, plan));
    }

    _picture(name, rect, key, render, fade) {
        let pic = this.pictures.get(name);
        if (pic && pic.key === key) return pic.ref;
        const pixels = render();
        if (!pic) {
            const opts = Object.assign({ target: 'hud', klass: 'content', z: 0, fps: 5 }, rect);
            opts.opacity = fade ? motion.MIN : 1;
            pic = { ref: this.client.image(opts), opacity: opts.opacity };
            this.pictures.set(name, pic);
        }
        if (!pic.ref || !this.client.pixels(pic.ref, null, pixels)) throw new Error('Rejected HUD image ' + name);
        pic.key = key;
        return pic.ref;
    }
    _remove(name) {
        const pic = this.pictures.get(name);
        if (pic) {
            this.client.drop(pic.ref);
            this.pictures.delete(name);
            this.layerStates.delete('0:' + pic.ref);
        }
    }
    _clear() {
        this.pictures.forEach((v, key) => this._remove(key));
        this.laneKey = this.row = this.step = this.anims = this.turnAt = this.rowAt = null;
    }
    drawn() {
        const shown = (ref) => {
            const s = this.layerStates.get('0:' + ref);
            return s && s.state === 'shown';
        };
        return !this.failed && this.client.ready && (Array.from(this.pictures.values()).some((p) => shown(p.ref)) ||
            this._layerRefs().some((l) => shown(l.ref)));
    }
    roadStatus() {
        const status = this.sources.traffic.status;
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
        const p = this.programme || {};
        if (this.failed) return STATES.error;
        if (this.problem || this.refused) return this.problem || this.refused;
        const name = p.profile ? this._layoutLabel(p.profile) : (STATES[p.state] || STATES.connecting);
        if (this.drawn()) return name;
        if (this.pictures && (this.pictures.size || this.widgets.size)) return name + ' · waiting for the HUD slot';
        return name;
    }
}

module.exports = Projection;
module.exports.decision = decision;
module.exports.BAND = BAND;
module.exports.UPPER = UPPER;
module.exports.PROFILES = PROFILES;
