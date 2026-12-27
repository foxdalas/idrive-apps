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
const { RoadBend, beforeTurn } = require('./bend');
const { MapLine } = require('./mapline');
const { OnRoute } = require('./onroute');
const { LaneLines } = require('./lines');
const state030 = require('./state030');
const { stalls, SCENE } = require('../stall030');
const { laneChange030, arrow } = require('./lateral');
const { laneLayerVisible } = require('../drivingview030');
const tokens030 = require('../tokens030');

const KIND = { car: 'CAR_WITHOUT_TRAILER', van: 'VAN', large: 'TRUCK', bus: 'BUS', trailer: 'CAR_WITH_TRAILER',
    motorbike: 'MOTORBIKE', cycle: 'CYCLIST' };
const STRAIGHT = [[0, 0], [150, 0]];
const EMPTY_LAT = { left: 'INACTIVE', right: 'INACTIVE', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' };

// The Traffic030 view (traffic030.js view()) carries the lane states as
// left, right and change codes, and the ACC as assist: 'active',
// 'override', 'standby', 'takeover' or null (only consistent pairs).
const ASSIST = { active: 'ACTIVE', override: 'OVERRIDE', standby: 'STANDBY', takeover: 'TAKE_OVER_REQUEST' };
// The ACC regulates, holds, or gives the car back: its light shows.
const regulates = (r) => !!r && (r.acc || r.go || r.assist === 'takeover');
function keepDistance(r) { return !r ? 'OFF' : r.go ? 'GO_REQUEST' : ASSIST[r.assist] || 'OFF'; }
// v: the fresh assistance state (drivingview030.js view()), or null; a
// missing key is unknown and draws nothing.
// The G65 LaneChangeState: the assistant's swaPhase when it reports a
// lane change, else SichtAbsicht's lsaManeuver.
function laneChangeOf(r, v) {
    const own = laneChange030(r ? r.change : 0);
    return r && v && v.laneChange && v.laneChange !== 'OFF' ? v.laneChange : own;
}
// The lane states: the assistant's displayLaneMarkings when fresh, else
// SichtAbsicht's; a running lane change makes its side LANE_CHANGE_ACTIVE.
function lateralOf(r, v) {
    if (!r) return EMPTY_LAT;
    const lat = v && v.markings ? { left: v.markings.left, right: v.markings.right, nextLeft: 'INACTIVE', nextRight: 'INACTIVE' } :
        state030.lateral({ left: r.left, right: r.right, change: r.change });
    const change = laneChangeOf(r, v);
    if (change === 'ACTIVE_LEFT') lat.left = 'LANE_CHANGE_ACTIVE';
    if (change === 'ACTIVE_RIGHT') lat.right = 'LANE_CHANGE_ACTIVE';
    return lat;
}
// The ALC arrow: displayArrows when fresh decides whether and to which
// side it shows; colour and size are the G65 rule's when that rule points
// the same way, else displayArrows' own (≈). Without displayArrows: the
// G65 rule (undefined: Lateral applies it).
function arrowOf(change, alg, v) {
    const d = v && v.arrow;
    if (!d) return undefined;
    if (!d.visible) return { visible: false, colour: 'TRANSPARENT', dir: 0, size: 'BIG' };
    const g = arrow(change, alg);
    return g.visible && g.dir === d.dir ? g : { visible: true, colour: d.colour, dir: d.dir, size: d.size };
}
// A car's lane in the G65 lane model: EGO, LEFT, RIGHT (left positive
// once the lateral sign is known), or null.
function laneOf(r, c) {
    const side = (r.sides || []).find((l) => l.id === c.lane);
    if (!side) return 'EGO';
    const y = (r.sign || 0) * side.center;
    return y > 0 ? 'LEFT' : y < 0 ? 'RIGHT' : null;
}
const rabbit = (r, c, state) => ({ x: c.x, y: 0, lane: laneOf(r, c), classification: KIND[c.kind] || 'CAR_WITHOUT_TRAILER', state });
// Rabbits for the lane-guiding and lane change warning objects need the
// 030 object IDs to be SichtAbsicht's objectId, which nothing on 030
// says. So each run proves it (IdProof): an ID counts once it has been
// found on the side its state names in ID_PROOF samples running, and as
// long as it is; one found on the other side ends that role for the run.
const ID_PROOF = 5, ID_GAP_MS = 1000;
// The car ACC follows: FOLLOWING, in the ego lane, not faded out.
function mainCar(r) {
    const side = (c) => (r.sides || []).some((l) => l.id === c.lane);
    return (r.cars || []).find((c) => c.following && !side(c) && !(c.alpha <= 0));
}
// The side a lane-guiding state points to.
const algSide = (s) => /_LEFT$/.test(s) ? 'LEFT' : /_RIGHT$/.test(s) ? 'RIGHT' : null;
// The cars found for the lane-guiding object ahead and the LCW objects:
// [{ role, id, car (or null), lane, side, ok }], ok when found, live,
// not the main target and on the side its state names.
function idMatches(r, v, main) {
    const out = [];
    if (!r || !v) return out;
    const find = (id) => (r.cars || []).find((c) => c.id === id && !(c.alpha <= 0)) || null;
    const add = (role, id, side) => {
        const car = find(id), lane = car ? laneOf(r, car) : null;
        out.push({ role, id, car, lane, side, ok: !!(car && car !== main && side && lane === side) });
    };
    const g = v.alg;
    if (g && g.state !== 'OFF' && g.ahead !== null && g.ahead !== undefined) add('alg', g.ahead, algSide(g.state));
    const w = v.lcw;
    if (w && w.side !== 'NONE') for (const id of w.ids) add('lcw', id, w.side);
    return out;
}
class IdProof {
    constructor() {
        this.off = { alg: null, lcw: null };
        this.reset();
    }
    // A gap: a car has to show again that its ID is the same one. What a
    // run has shown to be wrong stays so.
    reset() {
        this.seen = new Map();
        this.stamp = null;
    }
    // rows: idMatches() of a sample; stamp: which. Returns what it decided:
    // [{ role, id, side, lane, proven }].
    update(rows, stamp) {
        if (stamp === this.stamp) return [];
        if (this.stamp !== null && !(stamp > this.stamp && stamp - this.stamp < ID_GAP_MS)) this.seen.clear();
        this.stamp = stamp;
        const next = new Map(), out = [];
        for (const m of rows) {
            if (this.off[m.role] !== null) continue;
            if (m.car && m.side && m.lane && m.lane !== 'EGO' && m.lane !== m.side) {
                this.off[m.role] = m.id;
                out.push({ role: m.role, id: m.id, side: m.side, lane: m.lane, proven: false });
                continue;
            }
            // In the ego lane (a change of lane passes through it) or not
            // among the objects: no proof, and none left of the last.
            if (!m.ok) continue;
            const key = m.role + m.id + m.side, n = (this.seen.get(key) || 0) + 1;
            next.set(key, n);
            if (n === ID_PROOF) out.push({ role: m.role, id: m.id, side: m.side, lane: m.lane, proven: true });
        }
        this.seen = next;
        return out;
    }
    // Whether a match may show as a rabbit.
    holds(m) { return m.ok && this.off[m.role] === null && (this.seen.get(m.role + m.id + m.side) || 0) >= ID_PROOF; }
}
// The rabbit roles (main, aux, alg, lcw) from the view: the main target
// is the car SichtAbsicht marks FOLLOWING in the ego lane (not one of the
// side lanes); a car Traffic030 has faded to nothing (its lease ran out)
// is gone. Then, those ids(match) lets through: the lane-guiding object ahead and the
// lane change warning object, found by ID among the same cars (a car not
// there is no rabbit), each only in the lane its state names (ALG: its
// guiding side; LCW: the warning side), never the main target; ALG only
// while the ACC marks targets (MarkedState not OFF).
function roles(r, v, ids) {
    if (!r) return [null, null, null, null];
    const main = mainCar(r);
    const out = [null, null, null, null];
    if (main) out[0] = { x: main.x, y: 0, lane: 'EGO', classification: KIND[main.kind] || 'CAR_WITHOUT_TRAILER',
        state: r.assist === 'takeover' ? 'TAKE_OVER_REQUEST' : r.assist === 'override' ? 'OVERRIDE' : r.go ? 'GO_REQUEST' : 'ACTIVE' };
    if (!ids) return out;
    const kd = keepDistance(r), found = idMatches(r, v, main).filter((m) => m.ok && ids(m));
    const alg = found.find((m) => m.role === 'alg'), lcw = found.find((m) => m.role === 'lcw');
    if (alg && kd !== 'OFF') out[2] = rabbit(r, alg.car, kd);
    // Its bracket has the second shadow while a side is warned of.
    if (lcw) out[3] = Object.assign(rabbit(r, lcw.car, 'ACTIVE'), { secondaryShadow: true });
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
const BACKWARDS = 60, RETRY_MS = 5000, FAIL_TRIES = 3, HEALTHY_MS = 60000, ID_LINES = 12, BEND_LOG_MS = 10000, BEND_LINES = 40, LINE_LINES = 60;
const CLEANUP_MS = 200, CLEANUP_TRIES = 3;
// A road drawn from a sample this new was not drawn before the app stood
// still: a lease lapses 1200 ms after the last renewal (500 before 0.11.17).
const ANSWER_FRESH_MS = 300;

const typesOf = (l) => [l.left, l.right, l.nextLeft, l.nextRight].join();

class Drive3D {
    // later: runs a function on a later turn of the event loop. The scene
    // is then made a step a turn, and the app's timers run in between;
    // without it, all within the frame that wants it.
    constructor(client, log, later) {
        this.log = log;
        this.later = later || null;
        // What is being done in steps: the scene checked, made, or the
        // cars' models baked (_work).
        this.job = null;
        this.stepping = false;
        // The job may be left for the scene, and taken up again later.
        this.spare = false;
        // The job makes the scene, its check included.
        this.making = false;
        this.client = client;
        this.scene = new Scene3D(client, log);
        this.types = new SceneTypes();
        this.road = new DynamicRoad(this.scene.gaps);
        this.bend = new RoadBend();
        this.map = new MapLine();
        this.route = new OnRoute();
        this.routeSaid = true;
        this.routeLines = 0;
        this.lines = new LaneLines();
        this.lineKey = '';
        this.roadSaid = '';
        this.roadLines = null;
        this.roadFrom = null;           // BMW's road it was drawn from
        this.lineLines = 0;
        this.off = null;
        // After a failure: since when, and how many in a row (_again).
        this.offAt = this.upAt = null;
        this.fails = 0;
        this.retryAt = 0;
        this.expired = null;
        this.awaitFresh = null;
        this.cleanup = 0;
        this.cleanupAt = 0;
        this.lastOut = this.resumeOut = null;
        // The hand-off anchor's ref while the scene is made again (_park).
        this.anchor = 0;
        this.ids = new IdProof();
        this.idLines = 0;
        this.bendDrawn = false;
        this.bendLines = 0;
        this.bendLogAt = -Infinity;
        this.reset();
        // What the renderer says about the scene's own objects: the frame's
        // layer shown, or anything refused (the scene goes; the 2D HUD runs on).
        if (typeof client.on === 'function') {
            client.on('scene_layer', (ref, state) => {
                // It may show before the last of the scene is made.
                if (!this._made() || ref !== this.scene.driveLayer) return;
                const was = this.accepted;
                this.accepted = state === 'shown';
                if (this.accepted && !was) this._event('shown');
            });
            client.on('scene_refused', (op, ref, reason) => this.fail('the renderer refused ' + op + ' ' + ref + ': ' + reason));
            // The 3D lease lapsed (the app stalled): the renderer hides the
            // scene until answered. Not shown now. One that keeps taking
            // updates has the scene as it is now once answer() shows it
            // again; an older one refuses them, and the next frame makes
            // the scene again (_resume).
            client.on('scene_expired', (epoch) => {
                this.expired = epoch;
                if (!client.keep) {
                    this.accepted = false;
                    // Nothing more of a scene being made would be taken.
                    if (this.making) this._stop();
                }
                this._event('lapsed');
            });
        }
    }
    // Up: the scene has something to show, the ego icon at least, and the
    // renderer shows its frame layer. Shown: with a road.
    // Present: it has something to show, on the display already or not.
    get present() { return !!(this.built && this.wanted); }
    get up() { return this.present && this.accepted && this.expired === null; }
    get shown() { return this.up && this.type !== 'EMPTY'; }
    // For the renderer's log (Projection._heartbeat).
    get state() { return this.off ? 'off' : this.up ? 'shown' : this.built ? 'hidden' : this.making ? 'making' : 'none'; }
    reset() {
        this.built = false;
        this.wanted = false;
        this.accepted = false;
        this.type = 'EMPTY';
        this.theme = null;
        this.generic = false;
        this.sample = null;
        this.sampleAt = -Infinity;
        this.sampleDyn = false;
        this.cueKey = null;
        this.last = null;
        this.iconKey = this.ribKey = this.camKey = this.idKey = null;
        this.streetVisible = false;
        this.laneLayer = false;
        this.ids.reset();
        this.road.reset();
        this.bend.reset();
        this.map.reset();
        this.route.reset();
        this.lines.reset();
        this.scene.unbend();
    }
    // Some of the scene is on the renderer.
    _made() { return this.built || this.scene.built || this.scene.partial; }
    // steps: a generator, run to its end, one step a turn of the event loop
    // (later). An error in it stops the scene as one in a frame does.
    _work(steps, making) {
        this._stop();
        this.spare = false;
        this.making = !!making;
        this.job = steps;
        this._step(steps);
    }
    _step(job) {
        while (this.job === job) {
            let done = true;
            if (this.making && this.client.renew) this.client.renew();
            this.stepping = true;
            try {
                done = stalls.run(SCENE, () => job.next().done);
            } catch (e) {
                this.stepping = false;
                if (this.job === job) this.job = null;
                this.fail('error: ' + (e && e.message || e));
                return;
            }
            this.stepping = false;
            if (this.job !== job) job.return();   // stopped from within
            else if (done) {
                this.job = null;
                this.making = false;
            }
            else if (this.later) return void this.later(() => this._step(job));
        }
    }
    _stop() {
        const job = this.job;
        this.job = null;
        this.making = false;
        if (job && !this.stepping) job.return();
    }
    // The road is wanted, none may be there yet: what the scene needs is
    // read and checked, and the cars' models baked, ahead of the first one.
    warm() {
        if (this.job || this.off || !this.connected || this.warmed) return;
        if (!this._made() && !this.scene.able()) return;
        this._work(this._warming(!this._made()));
    }
    * _warming(check) {
        if (check) yield* this.scene.checking();
        this.spare = true;
        yield* this.scene.rabbits.baking();
        this.warmed = true;
    }
    // The renderer is there (hello carries g65): the scene is built when
    // first wanted.
    ready() {
        this.connected = true;
        this.warmed = false;
        this.off = null;
        this.offAt = this.upAt = null;
        this.fails = 0;
        this.retryAt = 0;
    }
    // Renderer gone: its objects went with the connection.
    disconnected() {
        this.connected = false;
        this._stop();
        this.expired = null;
        this.awaitFresh = null;
        this.cleanup = 0;
        this.anchor = 0;
        this.scene.built = this.scene.partial = false;
        this.scene.adapter.reset();
        // The next scene enters its type anew: kept, the road it was in would
        // count as shown, and none would be drawn.
        this.resumeOut = null;
        this.types = new SceneTypes();
        this.lastOut = null;
        this.reset();
    }
    // The scene's state in the exported HUD log (hud_log.js "scene"):
    // the app's own warnings stay in its private log.
    _event(name) {
        if (this.log && this.log.event) this.log.event('scene.' + name);
    }
    // Something in the 3D scene failed: drop it, log why, and make it again
    // after a while; what fails FAIL_TRIES times in a row stays off until
    // the renderer connects again. Only the 3D scene stops.
    fail(why) {
        if (this.off) return;
        this.off = why;
        this.offAt = this.upAt = null;
        this.fails++;
        this.log.warn('3D scene off: ' + why);
        this._event(/^the renderer refused/.test(why) ? 'refused' : 'error');
        this._stop();
        try { this._park(); } catch (e) { this.scene.built = this.scene.partial = false; this.reset(); }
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
        if (!this._made()) return;
        this._stop();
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
    // (off, another app): the whole scene is dropped.
    _teardown() {
        this._dropAnchor();
        this.awaitFresh = null;
        // A resume not made: its scene type goes with it.
        if (this.resumeOut) {
            this.resumeOut = null;
            this.types = new SceneTypes();
        }
        // Being made, if only checked yet: no step follows. A check ahead
        // (warm) goes on: it sends nothing.
        if (this.making) this._stop();
        if (!this._made()) return;
        this._stop();
        this.scene.teardown();
        this.types = new SceneTypes();
        this.lastOut = null;
        this.reset();
    }
    // The road's rows and pose, with the lines' types it now shows.
    _road(r, bend, lines, now) {
        this.roadLines = typesOf(lines);
        this.roadFrom = r;
        // Along the map the lane's heading turns nothing (glsl.js).
        if (bend && this.map.whole(now)) bend = { split: bend.split, heading: 0 };
        this.scene.dynamic(this.road.update(r, bend, lines, now), now);
    }
    // i: { active (the projection draws), road (Traffic030 view without
    // interpolation, or null), assist (drivingview030 view(), or null), stamp
    // (its sample's), on
    // (the road view is wanted), turn, metres (to the turn), routing (a route
    // is guided, its turn shown or not), ahead (the road on the car's map,
    // roadahead030.js profile(), or null), street (the type of the road the car
    // is on, its street(), or null),
    // final (metres to a drive's destination, or null), projected,
    // warning (0..100 or null), speed (m/s or null), geometry (the newest
    // valid lane clothoid, geometry030.js shape(), or null), lines (the
    // newest lines the camera saw, geometry030.js lines(), or null),
    // generic (no road from BMW on a route: show the generic one),
    // turning (turning030.js view(): yaw rate and steering angle, or null),
    // stop (metres to the stop line of a red light, lights030.js, or null),
    // icon (the ego icon shows with no road too, as the G65's does; false:
    // the scene goes once its road has faded),
    // light (the canvases drawn the lighter way: the "Lighter drawing (test)"
    // setting),
    // bendRoad (draw the bend: the "Bend the road" setting; else the road
    // is straight) }.
    // now: monotonic ms.
    frame(i, now) {
        try {
            this._frame(i, now);
        } catch (e) {
            this.fail('error: ' + (e && e.message || e));
        }
    }
    // A lapsed lease of a renderer that took every update meanwhile
    // (client.keep), answered at the end of a tick: the scene, the dock row
    // and all else under the lease show as this tick left them. A road
    // waits for a sample taken since the app runs again: the one drawn
    // before it stood still is not shown again.
    answer(now) {
        if (this.expired === null || !this.client.keep) return;
        if (this.built && this.sample !== null && !(now - this.sampleAt < ANSWER_FRESH_MS)) return;
        const epoch = this.expired;
        this.expired = null;
        if (this.client.sceneRefresh(epoch)) this._event('answered');
    }
    // A lapsed lease of an older renderer, answered once the app runs again. What it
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
        // The lapse is always answered, and a teardown that throws is
        // tried again (_cleanup): neither may leave the 3D road away until
        // a reconnect. Answered is not shown: 'shown' follows once the
        // renderer shows the scene made again.
        if (this._made()) {
            this._stop();
            try {
                this.scene.teardown();
                this.reset();
            } catch (e) {
                this.log.warn('3D scene: teardown after a lapse failed: ' + (e && e.message || e));
                this.cleanup = 1;
            }
        }
        if (this.client.sceneRefresh(epoch, true)) this._event('answered');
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
    // The lane-guiding and LCW object IDs against the SichtAbsicht objects,
    // proven or not sample by sample, and logged on change, ID_LINES lines
    // a run: whether the ID spaces agree.
    _ids(r, v, stamp) {
        const m = idMatches(r, v, r ? mainCar(r) : null);
        for (const d of this.ids.update(m, stamp)) {
            this._event(d.role + (d.proven ? '-proven' : '-off'));
            if (!d.proven) this.log.warn('3D scene ids: no ' + d.role + ' rabbit this run: ' + d.id + ' is in ' + d.lane + ', its state says ' + d.side);
            else if (this.idLines < ID_LINES) {
                this.idLines++;
                this.log.info('3D scene ids: ' + d.role + ' ' + d.id + ' proven in ' + d.lane + ', ' + ID_PROOF + ' samples');
            }
        }
        if (!m.length) return;
        this.scene.gaps.hit('rabbit.ids');
        const key = JSON.stringify(m.map((x) => [x.role, x.id, x.side, !!x.car, x.lane, x.ok]));
        if (key === this.idKey) return;
        this.idKey = key;
        if (this.idLines >= ID_LINES) return;
        this.idLines++;
        this.log.info('3D scene ids: ' + m.map((x) => x.role + ' ' + x.id + ' ' + (x.side || '-') + ': ' +
            (x.car ? 'found in ' + (x.lane || 'unknown lane') + (x.ok ? '' : ' (no match)') : 'not among ' +
                (r.cars || []).map((c) => c.id).join(',') || 'no objects')).join('; '));
    }
    // The lines painted, when they change: "3D scene lines DASHED | SOLID".
    _lineLog(t, seen) {
        const key = t.left + ' | ' + t.right;
        if (key === this.lineKey || this.lineLines >= LINE_LINES) return;
        this.lineKey = key;
        this.lineLines++;
        const at = (l) => (l ? l.y.toFixed(2) + ' m' : 'none');
        this.log.info('3D scene lines ' + key + (seen ? ', seen at ' + at(seen.left) + ' | ' + at(seen.right) : ''));
    }
    // Which road is drawn, for the exported log: along the car's map, as the
    // camera's bend, or the plain lane. Not while one goes over into another.
    _roadLog(now) {
        const m = this.map, is = this.type === 'STATIC' ? 'road-plain' : this.type !== 'DYNAMIC' ? null :
            this.bendDrawn && m.whole(now) ? 'road-map' : !m.on || !this.bendDrawn ? 'road-camera' : null;
        if (!is || is === this.roadSaid) return;
        this.roadSaid = is;
        this._event(is);
    }
    // The bend the filter holds while it follows a shape, drawn or not:
    // a line every BEND_LOG_MS, BEND_LINES a run.
    _bendLog(shape, ahead, draw, now) {
        const b = this.bend;
        if ((b.state !== 'following' && !this.map.on) || (!shape && !ahead) || this.bendLines >= BEND_LINES || now - this.bendLogAt < BEND_LOG_MS) return;
        this.bendLogAt = now;
        this.bendLines++;
        this.log.info('3D scene bend ' + (draw ? 'drawn' : 'not drawn (Bend the road is off)') + ': ' +
            (this.map.on ? 'along the map' + this._turns(now) : 'the camera\'s, by section ' + b.ks.map((k) => (k * 1000).toFixed(1)).join(' ') + ' /km') +
            ', heading ' + b.h.toFixed(1) + ' deg; ' + (!shape ? 'no lane line' : (shape.source === 2 ? 'LaneBoundaries' : 'RoadModel') +
            ' k ' + shape.k.toFixed(5) + ' c ' + shape.c.toFixed(7) + ' valid ' + Math.round(shape.length) + ' m'));
    }
    // How far the map's road turns 25, 50 and 100 m ahead, degrees left, and
    // where it is drawn straight on from.
    _turns(now) {
        const m = this.map, l = m.line, h = (d) => l.heading(m.s + d);
        const by = (d) => { const t = h(0) - h(d); return Math.round((t - 2 * Math.PI * Math.round(t / (2 * Math.PI))) * 180 / Math.PI); };
        return ', turning ' + [25, 50, 100].map(by).join(' ') + ' deg 25 50 100 m ahead, straight on from ' + Math.round(m.cut.at(now) - m.s) + ' m';
    }
    // A lapsed scene whose teardown threw: tried again at most
    // CLEANUP_TRIES times, CLEANUP_MS apart; nothing of it is updated
    // meanwhile, and the scene is made again only once it is gone. Past
    // the tries, the scene is off as for any failure.
    _cleanup(now) {
        if (now < this.cleanupAt) return false;
        try {
            this.scene.teardown();
            this.reset();
            this.cleanup = 0;
            return true;
        } catch (e) {
            this.cleanupAt = now + CLEANUP_MS;
            if (++this.cleanup > CLEANUP_TRIES) {
                this.cleanup = 0;
                this.fail('error: the lapsed scene could not be removed: ' + (e && e.message || e));
            }
            return false;
        }
    }
    // Whether a scene that failed may be made again: 5 s after the first
    // failure, 10 s after the second. One shown for a minute starts over.
    _again(now) {
        if (!this.off) {
            if (!this.up) this.upAt = null;
            else if (this.upAt === null) this.upAt = now;
            else if (this.fails && now - this.upAt >= HEALTHY_MS) this.fails = 0;
            return true;
        }
        if (this.fails >= FAIL_TRIES) return false;
        if (this.offAt === null) this.offAt = now;
        if (now - this.offAt < RETRY_MS * this.fails) return false;
        this.log.warn('3D scene: made again after a failure (' + this.fails + ' of ' + FAIL_TRIES + ')');
        this.off = this.offAt = null;
        return true;
    }
    _frame(i, now) {
        if (this.expired !== null && !this.client.keep) this._resume();
        if (this.cleanup && !this._cleanup(now)) return;
        if (!i.active || !this.connected) return this._teardown();
        if (!this._again(now)) return;
        // A write backlog the renderer has not taken: the scene's state on
        // the renderer is unknown, so it goes and is made again later.
        if (this.scene.adapter.lost) {
            this.log.warn('3D scene dropped: the renderer is not taking writes');
            this._event('dropped');
            this._park();
            this.retryAt = now + RETRY_MS;
            return;
        }
        // The lighter drawing switched on or off: the canvases are made with
        // it, so the scene is made again.
        if (!!i.light !== this.scene.light) {
            this._park();
            this.scene.light = !!i.light;
            this._event(this.scene.light ? 'light' : 'full');
        }
        if (!this.built) {
            if (!this._made()) {
                if (!(i.on || i.icon) || now < this.retryAt || !this._fresh(i)) return;
                // Being checked already: made once that is done.
                if (this.job && !this.spare) return;
                if (!this.scene.able()) return;
                this.awaitFresh = null;
                this.reset();
                this._work(this.scene.making(), true);
            }
            if (!this.scene.built) return;   // made in steps: a later frame goes on
            this.built = true;
            this._event('built');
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
        if (i.icon === false && !i.on && this.type === 'EMPTY' && !(this.scene.clearAt > now)) return this._teardown();
        const sc = this.scene, gaps = sc.gaps, r = i.on ? i.road : null;
        if (tokens030.theme() !== this.theme) {
            this.theme = tokens030.theme();
            sc.theme();
        }
        const v = r ? i.assist || null : null;
        const lat = lateralOf(r, v);
        const adas = !!r;
        // The G65 draws a road along its map, with the lanes and the route's
        // ribbon, only while it guides and the map's likely path is on the
        // route; on a motorway, the lanes alone. Else its plain straight lane.
        if (i.routing) this.route.update(i.ahead || null, i.turn, i.metres, now);
        else this.route.reset();
        const guided = !!i.routing && this.route.on;
        if (i.routing && this.route.on !== this.routeSaid) {
            if (this.routeLines++ < LINE_LINES) this.log.info('3D scene: the map\'s likely path ' + (this.route.on ? 'is on the route' : 'leaves the route' +
                (i.turn ? ' in ' + Math.round(i.metres) + ' m (' + i.turn.kind + ' ' + (i.turn.dir || i.turn.exitAngle) + ')' : '')));
            this.routeSaid = this.route.on;
        }
        // Standing or crawling, BMW withholds its road. The map's goes on, as the
        // G65's does: it needs no driver assistance.
        const held = !r && !!i.generic && !!i.ahead && guided && !!i.bendRoad && this.expired === null && this.type === 'DYNAMIC' && this.map.on;
        // The lane layer (G65 calculateLaneLayerVisibility) on the street type,
        // where one arrives.
        const st = v && v.street || i.street;
        this.streetVisible = st ? laneLayerVisible(this.streetVisible, st, guided) : false;
        if (st && st.next !== null) gaps.hit('street.distance');
        this.laneLayer = !!(r && this.streetVisible);
        // A kept lapse with no road since: the scene still has the one drawn
        // before the app stood still, and answer() would show it fading. It
        // goes at once; a generic road comes in after the answer.
        const lapsed = this.expired !== null && !r;
        const old = lapsed && (this.type === 'DYNAMIC' || this.type === 'TRANSIENT');
        const out = this.types.update({ roadVisible: !old && !!i.on && (adas || !!i.routing), living: false,
            generic: !!i.generic && !held, dynamicActive: (adas || held) && guided, adas, laneLayer: this.laneLayer, lateralWarning: false, guidance: !!i.routing,
            mppOnRoute: this.route.on }, now) || this.types.tick(now);
        if (out) {
            // A road that comes back starts straight: the bend it went
            // out with (kept through its fade) is not this road's.
            if (this.type === 'EMPTY' && out.type !== 'EMPTY') {
                this.bend.reset();
                this.map.reset();
                sc.straighten(now);
            }
            if (lapsed && out.type === 'EMPTY') out.ms = 0;
            this.lastOut = out;
            // The generic road fades out as it is, not as the next one.
            this.generic = this.type === 'STATIC' && out.type === 'TRANSIENT';
            this.type = out.type;
            if (out.type === 'STATIC' || out.type === 'BASIC') sc.straighten(now);
            sc.sceneType(out, now);
            if (out.type !== 'DYNAMIC') this.road.reset();
            // The generic road is straight (sceneType set the pose).
            if (out.type === 'STATIC' || out.type === 'BASIC') { this.bend.reset(); this.map.reset(); }
        }
        if (lapsed && this.type === 'EMPTY' && sc.clearAt !== null && sc.clearAt !== undefined && sc.clearAt > now) sc.sceneType(Object.assign({}, this.lastOut, { ms: 0 }), now);
        // The bend of the dynamic road, from a valid lane clothoid only:
        // filtered every tick. Without one (never valid, stale, rejected)
        // it holds briefly, then eases to straight. It is drawn with "Bend
        // the road" on (i.bendRoad); otherwise it is telemetry for the log
        // and the road stays straight. Drawn, it moves vertices ahead of the
        // ego and nothing else: what shows, in which colour and when the
        // view withdraws never depends on it.
        const draw = !!i.bendRoad;
        if (draw !== this.bendDrawn) {
            // Switched: from straight, whichever way.
            this.bendDrawn = draw;
            this.bend.reset();
            this.map.reset();
            sc.straighten(now);
        }
        // The lines' types, by the road driven since the camera saw them.
        const drawn = this.type === 'DYNAMIC' || (this.type === 'TRANSIENT' && !this.generic);
        const pace = i.ahead && Number.isFinite(i.ahead.pace) ? i.ahead.pace : null;
        const speed = i.speed === undefined || i.speed === null ? pace : i.speed, lines = this.lines.update(r ? i.lines || null : null, speed, now);
        if (r) this._lineLog(lines, i.lines);
        if ((r || held) && drawn) {
            // The road runs along the car's map where that is sure of the
            // road, else as the camera's bend.
            const move = this.bend.update(beforeTurn(i.geometry || null, i.turn, i.metres), now);
            const along = this.map.update(i.ahead || null, speed, now);
            if (this.map.on) this.bend.split = true;
            this._bendLog(i.geometry, i.ahead || null, draw, now);
            // The rows in short pieces before the first bend reaches them.
            if (draw && this.bend.split && !this.road.split) this._road(r || this.roadFrom, this.bend, lines, now);
            if (draw && move) sc.bend(move.ks, move.ms, now);
            if (draw && along) sc.line(along, now);
        }
        this.wanted = this.type !== 'EMPTY' || !!i.icon;
        this._roadLog(now);
        // A new 030 sample (its stamp): the road, lanes, objects, states.
        // Traffic030 also withdraws cars and ACC cues on the same sample
        // when their lease runs out (the lane-only hold): that change is
        // taken at once, with no fade, whatever the stamp.
        const stamp = r ? i.stamp : null;
        const kd0 = keepDistance(r);
        this._ids(r, v, stamp);
        const who = roles(r, v, (m) => this.ids.holds(m));
        const change = laneChangeOf(r, v), alg = v && v.alg ? v.alg.state : 'OFF';
        const mask = this.lastOut ? this.lastOut.mask : 'NO_MASK';
        const latIn = { lateral: lat, style: v && v.style || 'NORMAL', lcw: v && v.lcw ? v.lcw.side : 'NONE',
            emergency: v && v.emergency || 'NONE', laneChange: change, alg, arrow: arrowOf(change, alg, v) };
        const fresh = stamp !== this.sample || (this.type === 'DYNAMIC') !== this.sampleDyn;
        // A red light's stop line, on a road that is drawn: BMW's, or the
        // generic one it withholds its own for below some 8 km/h, which is
        // where the car stands before the line. It stays put while one road
        // goes over into the other (TRANSIENT): the G65's own road goes on.
        const stop = sc.stopLine.update((r || i.generic) && this.type !== 'EMPTY' && i.stop !== undefined ? i.stop : null, i.speed, now);
        // The carpet ends at the line as soon as it shows, and no longer.
        const cueKey = JSON.stringify([who, !!(r && r.acc), kd0, r ? r.assist : null, latIn, mask, stop !== null]);
        if (fresh || cueKey !== this.cueKey) {
            if (stamp !== this.sample) this.sampleAt = now;
            this.sample = stamp;
            this.sampleDyn = this.type === 'DYNAMIC';
            this.cueKey = cueKey;
            if (fresh && drawn && !held) this._road(r, draw ? this.bend : null, lines, now);
            const main = who[0];
            sc.carpet.update({ keepDistance: regulates(r) ? kd0 : 'OFF', lateral: lat, scene: this.type, mask,
                target: main ? { x: main.x, egoLane: true } : null, stopLine: stop, path: null, cut: !fresh || lapsed }, now);
            sc.rabbits.update(who, this.type, now);
            sc.lateral.update(Object.assign({ scene: this.type, mask, path: null }, latIn), now);
            if (r) for (const g of ['lsa.nextLanes', 'lsa.cp60', 'alc.target']) gaps.hit(g);
            if (v && v.lcw && v.lcw.nonAcute) gaps.hit('lcw.nonAcute');
        }
        // A line's type is taken or runs out between two samples as well, and
        // while BMW withholds its road.
        if ((r || held) && this.type === 'DYNAMIC' && typesOf(lines) !== this.roadLines) this._road(r || this.roadFrom, draw ? this.bend : null, lines, now);
        // The icon: tint from the assistance, the bend warning (our formula).
        const w = i.warning === null || i.warning === undefined ? 0 : i.warning;
        if (i.warning !== null && i.warning !== undefined) gaps.hit('icon.warning');
        // Its tilt, from the yaw rate and steering angle once the drive has
        // proven them (turning030.js); level until then.
        const yaw = i.turning ? i.turning.yawRate : 0, steering = i.turning ? i.turning.steering : 0;
        if (!yaw && !steering) gaps.hit('icon.yaw');
        const kd = kd0;
        // The assistant's own request hides the icon (the ACC's makes it red).
        const takeover = !!(v && v.takeover);
        const iconKey = [kd, JSON.stringify(lat), w, this.type, sc.icon.tilt(yaw, steering, regulates(r)), takeover].join('|');
        if (iconKey !== this.iconKey) {
            this.iconKey = iconKey;
            sc.icon.update({ keepDistance: kd, lateral: lat, accActive: regulates(r), yawRate: yaw, steering,
                warningLevel: w, takeover }, now);
        }
        // Route ribbon along the ego lane (no route spline on 030).
        const ribbon = guided && this.type === 'DYNAMIC';
        if (ribbon) { gaps.hit('ribbon.spline'); gaps.hit('ribbon.trajectory'); }
        const final = i.final === null || i.final === undefined ? null : i.final;
        // While the car changes lane its light runs along the ribbon (§7.4).
        const changing = /^ACTIVE_/.test(change);
        const ribKey = [ribbon, final === null ? '' : Math.round(final), this.type, changing].join('|');
        if (ribKey !== this.ribKey) {
            this.ribKey = ribKey;
            sc.ribbon.update({ visible: ribbon, path: STRAIGHT, route: { short: false, final, secondaryStart: null },
                laneChange: changing, points: final === null ? [] : [final], ms: out ? out.ms : 1000 }, now);
        }
        const grown = this.map.grown();
        if (grown !== null) sc.ribbon.grow(grown, now);
        // Camera: guidance samples (distance travelled = the drop of the
        // distance to the same manoeuvre).
        // The G65's comes with BMW's own route only. Where the phone says its
        // metres as exactly, ours comes with the phone's as well.
        const exact = !!(i.projected && i.turn && i.turn.exact && i.ahead && guided && Number.isFinite(this.route.at));
        const led = this.type === 'DYNAMIC' && (exact || (i.projected && i.turn && i.turn.step !== undefined && this.last && this.last.uid === (i.turn.uid || 0)));
        const g = this.type === 'DYNAMIC' && (!i.projected || led) ? guidance(i.turn, led ? this._remaining(i, exact) : i.metres) : null;
        if (!g) gaps.hit('camera.highway');
        let travel = 0;
        if (g && this.last && this.last.uid === g.uid) travel = Math.max(0, this.last.remaining - g.remaining);
        const camKey = (g ? g.uid + ':' + Math.round(g.remaining) : 'none:' + this.type) + ':' + this.laneLayer;
        if (camKey !== this.camKey || sc.cams.due(now)) {
            this.camKey = camKey;
            sc.cameraInput({ guidance: g, projected: !!i.projected && !led, scene: this.type === 'DYNAMIC' ? 'DYNAMIC' : this.type,
                laneLayer: this.laneLayer, joyRoadbook: false, living: false }, travel, now);
        }
        this.last = g;
        // The dashes come with the road, unless the road stands in a hold.
        sc.travel((r || held) && this.type === 'DYNAMIC' ? speed : 0, now);
        sc.tick(now);
    }
    // To the phone's manoeuvre, by the car's place on the road between two of the
    // phone's distances. It never goes back by a little: the camera would shake.
    _remaining(i, exact) {
        const l = this.last && this.last.uid === (i.turn.uid || 0) ? this.last.remaining : null;
        if (!exact && !(l !== null && i.ahead && this.ledTo && this.ledTo.uid === (i.turn.uid || 0))) return l;
        // Each distance the phone gives moves the place by a part of the difference.
        const raw = exact ? this.route.at : this.ledTo.raw, uid = i.turn.uid || 0, p = this.ledTo;
        if (!p || p.uid !== uid || Math.abs(raw - p.at) > BACKWARDS) this.ledTo = { uid, raw, at: raw };
        else if (raw !== p.raw) { p.at += (raw - p.at) * 0.3; p.raw = raw; }
        const by = Math.max(0, Math.round((this.ledTo.at - i.ahead.s) / 2) * 2);
        return l !== null && by > l && by < l + BACKWARDS ? l : by;
    }
}
module.exports = { Drive3D, roles, idMatches, IdProof, ID_PROOF, guidance, keepDistance, lateralOf, laneChangeOf, arrowOf, laneOf, KIND };
