// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The road ahead as the car's map has it, for the 3D road's bends
// (scene3d/bend.js). The G65 draws its road from map geometry; on 030 the
// camera's lane line ends 35 to 50 m ahead in town, and one arc drawn on
// from it is not the road. The map's own answer was checked in the drive of
// 27 Dec 2026: the shape's points measured as long as the link the path
// names (9 of 11, to within 3 m), and turned the way the car then did.
//
// MapData mpp names the links ahead (the most probable path; it comes with
// a phone's route, BMW's or none), getDataAttributesForLinks their points.
// The links are joined into one line, each the way round that meets its
// neighbour, and the car is put on it by BMW's own map-matched position,
// moved on by its speed in between.
//
// Nothing is drawn from it unless it agrees with the car: matched to a
// road, not further than OFF_LINE from the line, heading along it, the
// line known for NEED metres ahead. Otherwise profile() is null and the
// road follows the camera. Read-only; no place is ever logged.
const { IFACE, EVENT, METHOD, SHAPE_ID, linkKey, attribute, usable, named } = require('./maproad030');
const { EDGES } = require('./scene3d/bend');

const METRES = 111320, RAD = Math.PI / 180;
// Half the chord a heading is taken over: map points are 5 to 30 m apart
// and the line turns at them at once.
const CHORD = 7;
const AHEAD = 260, NEED = 50, OFF_LINE = 15, OFF_HEADING = 35, JOIN = 6;
// A position older than this is no longer moved on by the speed. A new one
// takes the place over by PULL of the difference, at once from SNAP metres.
const PLACE_MS = 3000, PULL = 0.3, SNAP = 12;
// One query at a time: links without points, up to BATCH, no sooner than
// ASK_MS after the last, FAIL_MS after one that failed or said nothing.
const ASK_MS = 700, FAIL_MS = 8000, CALL_MS = 500, BATCH = 4, KEEP = 60, MOST = 400;

const list = (x) => (Array.isArray(x) ? x : []);
const obj = (x) => (x && typeof x === 'object' ? x : {});
const turnBy = (a, b) => { const d = b - a; return d - 2 * Math.PI * Math.round(d / (2 * Math.PI)); };
const apart = (a, b) => Math.sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]));

// A point in metres east and north of the origin [longitude, latitude].
const place = (p, o) => [(p.longitude - o[0]) * METRES * Math.cos(o[1] * RAD), (p.latitude - o[1]) * METRES];
// The points of consecutive links ([{ points: [[x, y]...], positive }]) as one
// line. Two neighbours share a point: that says which way round each runs,
// and only a link alone goes by its flag. Ends where two do not meet.
function join(links) {
    const out = [];
    for (let i = 0; i < links.length; i++) {
        let p = links[i].points;
        const first = p[0], last = p[p.length - 1];
        if (!i) {
            const n = links[1] && links[1].points;
            const reach = (q) => Math.min(apart(q, n[0]), apart(q, n[n.length - 1]));
            const back = n && Math.min(reach(first), reach(last)) < JOIN && Math.abs(reach(first) - reach(last)) > 1 ? reach(first) < reach(last) : !links[0].positive;
            if (back) p = p.slice().reverse();
        } else {
            const end = out[out.length - 1], a = apart(end, first), b = apart(end, last);
            if (Math.min(a, b) > JOIN) break;
            if (b < a) p = p.slice().reverse();
        }
        for (const q of p) if (!out.length || apart(out[out.length - 1], q) > 0.5) out.push(q);
    }
    return out;
}
class Line {
    constructor(points) {
        this.points = points;
        this.at = [0];
        for (let i = 1; i < points.length; i++) this.at.push(this.at[i - 1] + apart(points[i - 1], points[i]));
        this.length = this.at[this.at.length - 1];
    }
    // The point s metres along, straight on past either end.
    point(s) {
        const n = this.points.length;
        let i = 1;
        while (i < n - 1 && this.at[i] < s) i++;
        const a = this.points[i - 1], b = this.points[i], t = (s - this.at[i - 1]) / (this.at[i] - this.at[i - 1]);
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    // Its direction there, radians from north, clockwise as headings are.
    heading(s) {
        const a = this.point(s - CHORD), b = this.point(s + CHORD);
        return Math.atan2(b[0] - a[0], b[1] - a[1]);
    }
    // The place on it nearest to p of those going its way: { s, off } or null.
    find(p, heading) {
        let best = null;
        for (let i = 1; i < this.points.length; i++) {
            const a = this.points[i - 1], b = this.points[i], d = this.at[i] - this.at[i - 1];
            const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (d * d)));
            const off = apart(p, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]), s = this.at[i - 1] + t * d;
            if (off > OFF_LINE || (best && off >= best.off)) continue;
            if (Math.abs(turnBy(this.heading(s), heading)) > OFF_HEADING * RAD) continue;
            best = { s, off };
        }
        return best;
    }
}
// The curvature of each section (EDGES) from s on, 1/m, left positive: what
// the line turns by between its ends, so the whole turn is kept.
function sections(line, s) {
    const h = EDGES.map((e) => (s + e <= line.length - 1 ? line.heading(s + e) : null));
    return EDGES.slice(1).map((e, i) => (h[i] === null || h[i + 1] === null ? 0 : -turnBy(h[i], h[i + 1]) / (e - EDGES[i])));
}
// opts: now(), log, speed() (m/s or null), watch(name, instance, handlers,
// reset, periodic, up) and call(iface, method, params, ms).
class RoadAhead030 {
    constructor(opts) {
        this.o = opts;
        this.now = opts.now;
        this.shapes = new Map();        // points by link, the last KEEP
        this.closed = false;
        this.askAt = -Infinity;
        this.wait = 0;
        this.asking = false;
        this.epoch = 0;
        this.said = '';
        this.lines = 0;
        this._lost();
        this.stops = [
            opts.watch(IFACE.path, 'Main_Instance', { [EVENT.path]: (v) => this.path(v) }, () => this._lost(), true),
            opts.watch(IFACE.match, 'Main_Instance', { [EVENT.match]: (v) => this.position(v) }, () => { this.car = this.fix = null; this.why = 'no position'; }, true)
        ];
    }
    close() {
        this.closed = true;
        this.epoch++;
        this.stops.forEach((f) => f && f());
        this.stops = [];
        this._lost();
    }
    _lost() {
        this.epoch++;
        this.asking = false;
        this.links = [];
        this.line = this.origin = this.car = null;
        this.fix = null;                // the newest position, before there is a line
        this.why = 'no path';
    }
    path(v) {
        const main = list(obj(v).mainPathLinks).filter((l) => l && typeof l === 'object' && l.linkDescriptor);
        const next = [];
        let metres = 0;
        for (const l of main) {
            if (metres > AHEAD) break;
            next.push({ key: linkKey(l.linkDescriptor), desc: l.linkDescriptor, positive: l.isPositiveDirection === true });
            metres += Number.isFinite(l.length) && l.length > 0 ? l.length / 100 : 0;
        }
        // The path moves on to the next link a little before or after the
        // position does: the link just left stays in front of it.
        // Not once the car has turned round.
        const same = (a, b) => a.key === b.key && a.positive === b.positive;
        const was = this.links, i = next.length ? was.findIndex((l) => same(l, next[0])) : -1;
        const back = i > 0 && !next.some((l) => l.key === was[i - 1].key) ? was[i - 1] : null;
        const links = back ? [back].concat(next) : next;
        if (links.length === was.length && links.every((l, n) => same(l, was[n]))) return;
        this.links = links;
        this._join();
    }
    // The line of the links whose points are there, from the first on.
    _join() {
        const links = [];
        for (const l of this.links) {
            const points = this.shapes.get(l.key);
            if (points && points.length > 1) links.push({ points, positive: l.positive });
            else if (links.length) break;
        }
        const old = this.line, s = this.car && old ? old.point(this.car.s) : null, from = this.origin;
        this.line = null;
        if (!links.length) { this.why = this.links.length ? 'no shape yet' : 'no path'; return; }
        const o = this.origin = [links[0].points[0].longitude, links[0].points[0].latitude];
        const points = join(links.map((l) => ({ points: l.points.map((p) => place(p, o)), positive: l.positive })));
        if (points.length < 2) return;
        this.line = new Line(points);
        // The car keeps its place: on the new line until the next position.
        if (!this.car) {
            if (this.fix && this.now() - this.fix.at < 1000) this._place(this.fix);
            return;
        }
        const at = s && [s[0] + (from[0] - o[0]) * METRES * Math.cos(o[1] * RAD), s[1] + (from[1] - o[1]) * METRES];
        const found = at && this.line.find(at, this.car.heading);
        this.car = found ? Object.assign({}, this.car, { s: found.s }) : null;
        if (!found) this.why = 'beside the path';
    }
    position(v) {
        const now = this.now(), h = obj(v).heading;
        if (named('match', obj(v).status) !== 1 || !usable(v) || !Number.isFinite(h)) { this.car = this.fix = null; this.why = 'not on a road'; return; }
        this.fix = { longitude: v.longitude, latitude: v.latitude, heading: h * RAD, at: now };
        if (this.line) this._place(this.fix);
        else this.car = null;
    }
    // The place is as old as the position is, however late the line came.
    _place(fix) {
        const heading = fix.heading, found = this.line.find(place(fix, this.origin), heading);
        if (!found) { this.car = null; this.why = 'beside the path'; return; }
        const was = this.car ? this._along(fix.at) : null;
        const s = was === null || Math.abs(found.s - was) > SNAP ? found.s : was + (found.s - was) * PULL;
        this.car = { s, at: fix.at, seen: fix.at, heading, off: found.off };
    }
    // Where the car is by now, metres along the line.
    _along(now) {
        const c = this.car, v = this.o.speed();
        const dt = Math.max(0, Math.min(1000, now - c.at)) / 1000;
        return c.s + (Number.isFinite(v) && v > 0 ? v * dt : 0);
    }
    // The points of the links ahead still missing. From the HUD's tick,
    // never from a signal's handler.
    _ask(now) {
        if (this.asking || this.closed || !this.o.call || (now >= this.askAt && now - this.askAt < this.wait)) return;
        const want = this.links.filter((l) => !this.shapes.has(l.key)).slice(0, BATCH);
        if (!want.length) return;
        this.asking = true;
        this.askAt = now;
        const epoch = this.epoch;
        const done = (reply) => {
            if (epoch !== this.epoch) return;
            this.asking = false;
            this.wait = this._take(reply, want) ? ASK_MS : FAIL_MS;
        };
        Promise.resolve().then(() => epoch !== this.epoch ? null : this.o.call(IFACE.path, METHOD, {
            linkFilter: want.map((l) => ({ linkDescriptor: l.desc, hasRange: false, range: { start: 0, end: 0 }, isPositiveDirection: l.positive })),
            attributeFilter: [{ attributeId: SHAPE_ID, liveLayerProductIds: [] }]
        }, CALL_MS)).then(done, () => done(null));
    }
    // Each value of the attribute carries one point of the line, in turn.
    _take(reply, want) {
        const keys = new Set(want.map((l) => l.key));
        let any = false;
        for (const a of list(obj(reply).linksAttributes)) {
            const key = linkKey(obj(a).linkDescriptor), points = [];
            if (!keys.has(key) || this.shapes.has(key)) continue;
            for (const x of attribute(obj(a).attributeMap, SHAPE_ID))
                for (const p of list(obj(obj(x).value).coordinateListValue))
                    if (usable(p) && points.length < MOST) points.push({ longitude: p.longitude, latitude: p.latitude });
            if (points.length < 2) continue;
            this.shapes.set(key, points);
            any = true;
        }
        while (this.shapes.size > KEEP) this.shapes.delete(this.shapes.keys().next().value);
        if (any) this._join();
        return any;
    }
    // The bend of each section ahead ({ ks, at }), or null: not known, or
    // not sure to be the road the car is on.
    profile() {
        const now = this.now();
        this._ask(now);
        const c = this.car, out = !this.line || !c ? null : now - c.seen > PLACE_MS || now < c.seen ? 'position too old' : null;
        if (!this.line || !c || out) return this._say(out || this.why);
        c.s = this._along(now);
        c.at = now;
        if (this.line.length - c.s < NEED) return this._say('its end is near');
        this._say('');
        return { ks: sections(this.line, c.s), at: now, off: c.off };
    }
    _say(why) {
        const said = why || 'followed';
        if (said !== this.said && this.lines < 60) {
            this.said = said;
            this.lines++;
            if (this.o.log) this.o.log.info('road from the map: ' + (why ? 'not drawn, ' + why : 'followed, ' + Math.round(this.line.length) + ' m known, ' +
                this.car.off.toFixed(1) + ' m beside it'));
        }
        return null;
    }
}
module.exports = { RoadAhead030, Line, join, sections };
