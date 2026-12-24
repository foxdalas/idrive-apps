// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 3D driving scene fed from 030: the road view the HUD shows in
// place of our old 2D one. Projection calls frame() on its tick with
// what it already has (the newest Traffic030 sample, the guidance turn,
// the bend warning); this module turns that into the G65 scene inputs
// and sends only what changed. Everything that moves between samples is
// a renderer animation.
const { Scene3D } = require('./scene');
const { SceneTypes } = require('./scenetype');
const { DynamicRoad } = require('./dynamic');
const state030 = require('./state030');
const { laneChange030 } = require('./lateral');

const KIND = { car: 'CAR_WITHOUT_TRAILER', van: 'VAN', large: 'TRUCK', bus: 'BUS', trailer: 'CAR_WITH_TRAILER',
    motorbike: 'MOTORBIKE', cycle: 'CYCLIST' };
const STRAIGHT = [[0, 0], [150, 0]];
const EMPTY_LAT = { left: 'INACTIVE', right: 'INACTIVE', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' };

// The Traffic030 view (traffic030.js view()) carries the lane states as
// left, right and change codes, and the ACC as assist: 'active',
// 'override', 'standby' or null (only consistent pairs; a takeover never
// reaches the road view).
const ASSIST = { active: 'ACTIVE', override: 'OVERRIDE', standby: 'STANDBY' };
function keepDistance(r) { return r ? ASSIST[r.assist] || 'OFF' : 'OFF'; }
function lateralOf(r) {
    return r ? state030.lateral({ left: r.left, right: r.right, change: r.change }) : EMPTY_LAT;
}
// The rabbit roles (main, aux, alg, lcw) from the view: the main target
// is the car SichtAbsicht marks FOLLOWING in the ego lane (not one of the
// side lanes); a car Traffic030 has faded to nothing (its lease ran out)
// is gone.
function roles(r) {
    if (!r) return [null, null, null, null];
    const side = (c) => (r.sides || []).some((l) => l.id === c.lane);
    const main = (r.cars || []).find((c) => c.following && !side(c) && !(c.alpha <= 0));
    const out = [null, null, null, null];
    if (main) out[0] = { x: main.x, y: 0, lane: 'EGO', classification: KIND[main.kind] || 'CAR_WITHOUT_TRAILER',
        state: r.assist === 'override' ? 'OVERRIDE' : 'ACTIVE' };
    return out;
}
// Our derived guidance camera request (data-map §5: no HighGuiding
// camera mode on 030): the next manoeuvre with its distance; MANEUVER
// approach rules are the G65's (camstate.js).
function guidance(turn, metres) {
    if (!turn || metres === null || metres === undefined || !(metres >= 0)) return null;
    return { mode: 'MANEUVER_CAM', remaining: metres, uid: turn.uid || 0 };
}

// After a renderer write backlog the scene is made again no sooner than this.
const RETRY_MS = 5000;

class Drive3D {
    constructor(client, log) {
        this.log = log;
        this.client = client;
        this.scene = new Scene3D(client, log);
        this.types = new SceneTypes();
        this.road = new DynamicRoad(this.scene.gaps);
        this.off = null;
        this.retryAt = 0;
        this.expired = null;
        this.awaitFresh = null;
        this.lastOut = this.resumeOut = null;
        // The hand-off anchor's ref while the scene is made again (_park).
        this.anchor = 0;
        this.reset();
        // What the renderer says about the scene's own objects: the frame's
        // layer shown, or anything refused (the scene goes; the 2D HUD runs on).
        if (typeof client.on === 'function') {
            client.on('scene_layer', (ref, state) => {
                if (this.built && ref === this.scene.driveLayer) this.accepted = state === 'shown';
            });
            client.on('scene_refused', (op, ref, reason) => this.fail('the renderer refused ' + op + ' ' + ref + ': ' + reason));
            // The 3D lease lapsed (the app stalled): the renderer hides the
            // scene and refuses updates until answered. Not shown now; the
            // next frame answers it.
            client.on('scene_expired', (epoch) => {
                this.accepted = false;
                this.expired = epoch;
            });
        }
    }
    // Shown: the scene wants the road on screen and the renderer shows
    // its frame layer.
    get shown() { return !!(this.built && this.wanted && this.accepted); }
    reset() {
        this.built = false;
        this.wanted = false;
        this.accepted = false;
        this.type = 'EMPTY';
        this.sample = null;
        this.sampleDyn = false;
        this.cueKey = null;
        this.last = null;
        this.iconKey = this.ribKey = this.camKey = null;
        this.road.reset();
    }
    // The renderer is there (hello carries g65): the scene is built when
    // first wanted.
    ready() {
        this.connected = true;
        this.off = null;
        this.retryAt = 0;
    }
    // Renderer gone: its objects went with the connection.
    disconnected() {
        this.connected = false;
        this.expired = null;
        this.awaitFresh = null;
        this.anchor = 0;
        this.scene.built = false;
        this.scene.adapter.reset();
        this.reset();
    }
    // Something in the 3D scene failed: drop it, log why, and leave it off
    // until the renderer connects again. Only the 3D scene stops.
    fail(why) {
        if (this.off) return;
        this.off = why;
        this.log.warn('3D scene off: ' + why);
        try { this._park(); } catch (e) { this.scene.built = false; this.reset(); }
    }
    // The scene going while the projection still draws (a failure, a
    // backlog, a lapsed lease). The renderer counts our turn as a HUD
    // hand-off only while the HUD holds no other layer of ours, and a
    // change of that gives the HUD up to stock content for its quiet
    // interval ("yielded to a pop-up"). So a hidden, empty mesh layer
    // stands in first, and goes once the scene is made again or the
    // projection stops; the scene itself is dropped at once (two scenes'
    // canvases do not fit the renderer's memory).
    _park() {
        if (!this.built) return;
        if (!this.anchor && this.client.sceneRef) {
            this.anchor = this.client.sceneRef();
            this.client.send({ op: 'layer', kind: 'mesh', ref: this.anchor, target: 'hud', x: 0, y: 46, w: 8, h: 8,
                visible: 0, class: 'content', z: -30, yield: 1, guide_hold: 0, contend: 0, exclusive: 0 }, true);
        }
        this.scene.teardown();
        this.types = new SceneTypes();
        this.lastOut = null;
        this.reset();
    }
    _dropAnchor() {
        if (!this.anchor) return;
        this.client.send({ op: 'drop', ref: this.anchor }, true);
        if (this.client.retire) this.client.retire(this.anchor);
        this.anchor = 0;
    }
    // Nothing of ours may hold the HUD while the projection does not draw
    // (off, another app, a BMW warning): the whole scene is dropped.
    _teardown() {
        this._dropAnchor();
        this.awaitFresh = null;
        // A resume not made: its scene type goes with it.
        if (this.resumeOut) {
            this.resumeOut = null;
            this.types = new SceneTypes();
        }
        if (!this.built) return;
        this.scene.teardown();
        this.types = new SceneTypes();
        this.lastOut = null;
        this.reset();
    }
    // i: { active (the projection draws), road (Traffic030 view without
    // interpolation, or null), stamp
    // (its sample's), on
    // (the road view is wanted), turn, metres (to the turn), routing,
    // final (metres to a drive's destination, or null), projected,
    // warning (0..100 or null), speed }. now: monotonic ms.
    frame(i, now) {
        try {
            this._frame(i, now);
        } catch (e) {
            this.fail('error: ' + (e && e.message || e));
        }
    }
    // A lapsed lease, answered once the app runs again. What the renderer
    // holds may miss updates it refused, and our writes after the answer
    // may arrive any time later, so nothing of the old scene may show
    // again: it is dropped first (drops are taken during the hold), the
    // lapse is answered with discard (the renderer leaves what it hid
    // hidden), and the scene is made again only while the projection
    // draws and from a sample newer than the last one drawn, at the scene
    // type it had (no fade). No stand-in: a new layer is refused during
    // the hold, and the renderer leaves our 3D composites out of the HUD
    // hand-off anyway.
    _resume() {
        const epoch = this.expired, out = this.built ? this.lastOut : null;
        const types = this.types, stale = this.sample;
        this.expired = null;
        this.log.warn('3D scene: the renderer hid it (lease lapsed, epoch ' + epoch + '); making it again from new data');
        if (this.built) {
            this.scene.teardown();
            this.reset();
        }
        this.client.sceneRefresh(epoch, true);
        if (out) {
            this.types = types;
            this.resumeOut = out;
        }
        this.awaitFresh = { stamp: stale };
    }
    // After a lapse: new data, not the sample the old scene last drew.
    _fresh(i) {
        const a = this.awaitFresh;
        return !a || !(i.on && i.road && a.stamp !== null && a.stamp !== undefined && i.stamp === a.stamp);
    }
    _frame(i, now) {
        if (this.expired !== null && this.expired !== undefined) this._resume();
        if (!i.active || !this.connected) return this._teardown();
        if (this.off) return;
        // A write backlog the renderer has not taken: the scene's state on
        // the renderer is unknown, so it goes and is made again later.
        if (this.scene.adapter.lost) {
            this.log.warn('3D scene dropped: the renderer is not taking writes');
            this._park();
            this.retryAt = now + RETRY_MS;
            return;
        }
        if (!this.built) {
            if (!i.on || now < this.retryAt || !this._fresh(i)) return;
            this.awaitFresh = null;
            this.reset();
            if (!this.scene.build()) return;
            this.built = true;
            // The new scene is up: its stand-in goes.
            this._dropAnchor();
            const back = this.resumeOut;
            this.resumeOut = null;
            if (back) {
                this.type = back.type;
                this.lastOut = back;
                this.scene.sceneType(Object.assign({}, back, { ms: 0 }), now);
            }
        }
        const sc = this.scene, gaps = sc.gaps, r = i.on ? i.road : null;
        const lat = lateralOf(r);
        const adas = !!r;
        const out = this.types.update({ roadVisible: !!i.on && (adas || !!i.routing), living: false,
            dynamicActive: adas, adas, laneLayer: false, lateralWarning: false, guidance: !!i.routing,
            mppOnRoute: adas }, now) || this.types.tick(now);
        if (out) {
            this.lastOut = out;
            this.type = out.type;
            sc.sceneType(out, now);
            if (out.type !== 'DYNAMIC') this.road.reset();
        }
        this.wanted = this.type !== 'EMPTY';
        // A new 030 sample (its stamp): the road, lanes, objects, states.
        // Traffic030 also withdraws cars and ACC cues on the same sample
        // when their lease runs out (the lane-only hold): that change is
        // taken at once, with no fade, whatever the stamp.
        const stamp = r ? i.stamp : null;
        const kd0 = keepDistance(r);
        const who = roles(r);
        const cueKey = JSON.stringify([who, !!(r && r.acc), kd0, r ? r.assist : null]);
        const fresh = stamp !== this.sample || (this.type === 'DYNAMIC') !== this.sampleDyn;
        if (fresh || cueKey !== this.cueKey) {
            const cut = !fresh;
            this.sample = stamp;
            this.sampleDyn = this.type === 'DYNAMIC';
            this.cueKey = cueKey;
            if (fresh && (this.type === 'DYNAMIC' || this.type === 'TRANSIENT')) sc.dynamic(this.road.update(r));
            const main = who[0];
            const mask = 'NO_MASK';
            sc.carpet.update({ keepDistance: r && r.acc ? kd0 : 'OFF', lateral: lat, scene: this.type, mask,
                target: main ? { x: main.x, egoLane: true } : null, stopLine: null, path: null, cut }, now);
            sc.rabbits.update(who, this.type, now);
            sc.lateral.update({ lateral: lat, style: 'NORMAL', lcw: 'NONE', emergency: 'NONE',
                laneChange: laneChange030(r ? r.change : 0), alg: 'OFF', scene: this.type, mask, path: null }, now);
            if (r) for (const g of ['lsa.style', 'lcw.source', 'rga.state', 'alc.state', 'lsa.nextLanes']) gaps.hit(g);
        }
        // The icon: tint from the assistance, the bend warning (our formula).
        const w = i.warning === null || i.warning === undefined ? 0 : i.warning;
        if (i.warning !== null && i.warning !== undefined) gaps.hit('icon.warning');
        gaps.hit('icon.yaw');
        const kd = kd0;
        const iconKey = [kd, JSON.stringify(lat), w, this.type].join('|');
        if (iconKey !== this.iconKey) {
            this.iconKey = iconKey;
            sc.icon.update({ keepDistance: kd, lateral: lat, accActive: !!(r && r.acc), yawRate: 0, steering: 0,
                warningLevel: w, takeover: false }, now);
        }
        // Route ribbon along the ego lane (no route spline on 030).
        const ribbon = !!i.routing && this.type === 'DYNAMIC';
        if (ribbon) { gaps.hit('ribbon.spline'); gaps.hit('ribbon.trajectory'); }
        const final = i.final === null || i.final === undefined ? null : i.final;
        const ribKey = [ribbon, final === null ? '' : Math.round(final), this.type].join('|');
        if (ribKey !== this.ribKey) {
            this.ribKey = ribKey;
            sc.ribbon.update({ visible: ribbon, path: STRAIGHT, route: { short: false, final, secondaryStart: null },
                laneChange: false, points: final === null ? [] : [final], ms: out ? out.ms : 1000 }, now);
        }
        // Camera: guidance samples (distance travelled = the drop of the
        // distance to the same manoeuvre).
        const g = this.type === 'DYNAMIC' && !i.projected ? guidance(i.turn, i.metres) : null;
        if (!g) gaps.hit('camera.highway');
        let travel = 0;
        if (g && this.last && this.last.uid === g.uid) travel = Math.max(0, this.last.remaining - g.remaining);
        const camKey = g ? g.uid + ':' + Math.round(g.remaining) : 'none:' + this.type;
        if (camKey !== this.camKey) {
            this.camKey = camKey;
            sc.cameraInput({ guidance: g, projected: !!i.projected, scene: this.type === 'DYNAMIC' ? 'DYNAMIC' : this.type,
                laneLayer: false, joyRoadbook: false, living: false }, travel, now);
        }
        this.last = g;
        sc.tick(now);
    }
}
module.exports = { Drive3D, roles, guidance, keepDistance, lateralOf, KIND };
