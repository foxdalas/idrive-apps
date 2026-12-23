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

// The rabbit roles (main, aux, alg, lcw) from a Traffic030 sample: the
// main target is the car SichtAbsicht marks FOLLOWING.
function roles(r) {
    if (!r) return [null, null, null, null];
    const main = (r.cars || []).find((c) => c.following && c.lane === r.lane);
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

class Drive3D {
    constructor(client, log) {
        this.log = log;
        this.scene = new Scene3D(client, log);
        this.types = new SceneTypes();
        this.road = new DynamicRoad(this.scene.gaps);
        this.reset();
    }
    reset() {
        this.built = false;
        this.shown = false;
        this.type = 'EMPTY';
        this.sample = null;
        this.sampleDyn = false;
        this.last = null;
        this.iconKey = this.ribKey = this.camKey = null;
        this.road.reset();
    }
    // The renderer is there (hello carries g65): the scene is built when
    // first wanted.
    ready() { this.connected = true; }
    // Renderer gone: its objects went with the connection.
    disconnected() {
        this.connected = false;
        this.scene.built = false;
        this.reset();
    }
    // Nothing of ours may hold the HUD while the projection does not draw
    // (off, another app, a BMW warning): the whole scene is dropped.
    _teardown() {
        if (!this.built) return;
        this.scene.teardown();
        this.types = new SceneTypes();
        this.reset();
    }
    // i: { active (the projection draws), road (Traffic030 view without
    // interpolation, or null), stamp
    // (its sample's), on
    // (the road view is wanted), turn, metres (to the turn), routing,
    // final (metres to a drive's destination, or null), projected,
    // warning (0..100 or null), speed }. now: monotonic ms.
    frame(i, now) {
        if (!i.active || !this.connected) return this._teardown();
        if (!this.built) {
            if (!i.on) return;
            this.reset();
            if (!this.scene.build()) return;
            this.built = true;
        }
        const sc = this.scene, gaps = sc.gaps, r = i.on ? i.road : null;
        const st = r && r.state;
        const lat = st ? state030.lateral(st) : EMPTY_LAT;
        const adas = !!r;
        const out = this.types.update({ roadVisible: !!i.on && (adas || !!i.routing), living: false,
            dynamicActive: adas, adas, laneLayer: false, lateralWarning: false, guidance: !!i.routing,
            mppOnRoute: adas }, now) || this.types.tick(now);
        if (out) {
            this.type = out.type;
            sc.sceneType(out, now);
            if (out.type !== 'DYNAMIC') this.road.reset();
        }
        this.shown = this.type !== 'EMPTY';
        // A new 030 sample (its stamp): the road, lanes, objects, states.
        const stamp = r ? i.stamp : null;
        if (stamp !== this.sample || (this.type === 'DYNAMIC') !== this.sampleDyn) {
            this.sample = stamp;
            this.sampleDyn = this.type === 'DYNAMIC';
            if (this.type === 'DYNAMIC' || this.type === 'TRANSIENT') sc.dynamic(this.road.update(r));
            const kd = st ? state030.keepDistance(st) : 'OFF';
            const main = roles(r)[0];
            const mask = 'NO_MASK';
            sc.carpet.update({ keepDistance: r && r.acc ? kd : 'OFF', lateral: lat, scene: this.type, mask,
                target: main ? { x: main.x, egoLane: true } : null, stopLine: null, path: null }, now);
            sc.rabbits.update(roles(r), this.type, now);
            sc.lateral.update({ lateral: lat, style: 'NORMAL', lcw: 'NONE', emergency: 'NONE',
                laneChange: laneChange030(st ? st.change : 0), alg: 'OFF', scene: this.type, mask, path: null }, now);
            if (st) for (const g of ['lsa.style', 'lcw.source', 'rga.state', 'alc.state', 'lsa.nextLanes']) gaps.hit(g);
        }
        // The icon: tint from the assistance, the bend warning (our formula).
        const w = i.warning === null || i.warning === undefined ? 0 : i.warning;
        if (i.warning !== null && i.warning !== undefined) gaps.hit('icon.warning');
        gaps.hit('icon.yaw');
        const kd = st ? state030.keepDistance(st) : 'OFF';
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
module.exports = { Drive3D, roles, guidance, KIND };
