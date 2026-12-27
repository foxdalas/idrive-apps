// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The road as the car's map has it, for the 3D road to run along
// (scene3d/mapline.js). The G65 draws its road from map geometry; on 030 the
// camera's lane line ends 35 to 50 m ahead in town, and one arc drawn on
// from it is not the road. The map's own answer was checked in the drive of
// 27 Dec 2026: the shape's points measured as long as the link the path
// names (9 of 11, to within 3 m), and turned the way the car then did.
//
// MapData mpp names the links ahead (the most probable path; it comes with
// a phone's route, BMW's or none), getDataAttributesForLinks their points.
// The links are joined into one line, each the way round that meets its
// neighbour, its corners rounded, with the road just driven kept behind; the
// car is put on it by BMW's own map-matched position, moved on by its speed
// in between. Metres along it (s) mean the same place from one line to the
// next, so the scene can go over to a longer one unseen.
//
// Nothing is drawn from it unless it agrees with the car: matched to a
// road, not further than OFF_LINE from the line, heading along it, the
// line known for NEED metres ahead to begin with, and then to its end: before
// and in a roundabout the path often names no more than 60 to 15 m, until the car
// has nearly left it (drive of 27 Dec 2026). Otherwise profile() is null and the
// road follows the camera. CurrentLinkInfo says what kind of road the car is
// on (street()). Read-only; no place is ever logged.
const { IFACE, EVENT, METHOD, SHAPE_ID, linkKey, attribute, usable, named } = require('./maproad030');

const METRES = 111320, RAD = Math.PI / 180;
// Half the chord a heading is taken over.
const CHORD = 3;
// Map points are 5 to 30 m apart and the line turns at them at once, by 90
// degrees at a junction. Every place of the drawn line is the mean of the
// map's over ROUND metres either way: a right angle becomes a bend of some
// 7 m radius, a straight stays what it is. Its points are GRID apart. (The G65's
// curve through the points, scene-spec Part C 3.2, is made for a map that has the
// corner's own shape: through a corner of one point the road swings out by 1.5 m
// first.)
const ROUND = 10, GRID = 2;
const AHEAD = 260, NEED = 50, OFF_LINE = 15, OFF_HEADING = 35, JOIN = 6;
// Of the road behind, this much is kept. Another origin past FAR metres.
const TRAIL = 80, FAR = 10000;
// A link can be many kilometres long. Drawn is BEHIND metres of the links'
// points behind the car and REACH ahead, again once less than MORE is left.
const BEHIND = 100, REACH = 600, MORE = 300;
// Points further apart than this are no road's, nor is a link's shape this
// much longer than the path says the link is.
const GAP = 5000, LONGER = 1.5, SPARE = 50;
// The car is in a turn sooner or later than its place on the line says: its
// heading is compared with the line's this far either way.
const SLACK = 8;
// Which way a road leaves a fork is taken over this much of it.
const WAY = 14;
// Turned by more than this from one link to the next, a road goes back.
const BACK = 150 * RAD;
// Beside its line for this long, the car is on another road.
const BESIDE_MS = 1200;
// A position older than this is no longer moved on by the speed. A new one
// takes the place over by PULL of the difference, at once from SNAP metres.
const PLACE_MS = 3000, PULL = 0.3, SNAP = 12;
// One query at a time: links without points, up to BATCH, no sooner than
// ASK_MS after the last, FAIL_MS after one that failed or said nothing.
const ASK_MS = 700, FAIL_MS = 8000, CALL_MS = 500, BATCH = 4, KEEP = 60, MOST = 400;
const FORKS = 60;                       // side roads asked for in a run, for the log

const list = (x) => (Array.isArray(x) ? x : []);
const obj = (x) => (x && typeof x === 'object' ? x : {});
// The same link, the same way.
const same = (a, b) => a.key === b.key && a.positive === b.positive;
const turnBy = (a, b) => { const d = b - a; return d - 2 * Math.PI * Math.round(d / (2 * Math.PI)); };
const apart = (a, b) => Math.sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]));

// A point in metres east and north of the origin [longitude, latitude].
const place = (p, o) => [(p.longitude - o[0]) * METRES * Math.cos(o[1] * RAD), (p.latitude - o[1]) * METRES];
// Metres from one origin as metres from another: the same place.
const moved = (p, from, to) => !from || !to || from === to ? p :
    place({ longitude: from[0] + p[0] / (METRES * Math.cos(from[1] * RAD)), latitude: from[1] + p[1] / METRES }, to);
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
// The points of a new line after what the old one had before it: the road just
// driven, TRAIL metres of it. The path only names what is ahead. Not where the
// new line goes back the way the old one came: that is the road the other way
// round, and the two together would be a U-turn nobody has driven.
function trail(old, points) {
    if (!old || old.length < 2) return points;
    const l = new Line(old), at = l.find(points[0]);
    if (!at || at.off > JOIN || at.s < 1) return points;
    const n = new Line(points), way = (x, a, b) => { const p = x.point(a), q = x.point(b); return Math.atan2(q[0] - p[0], q[1] - p[1]); };
    if (Math.abs(turnBy(way(l, Math.max(0, at.s - WAY), at.s), way(n, 0, Math.min(WAY, n.length)))) > BACK) return points;
    const out = [];
    for (let i = 0; i < old.length && l.at[i] < at.s - 0.5; i++) if (l.at[i] > at.s - TRAIL) out.push(old[i]);
    return out.concat(points);
}
// Of a line of points, the stretch from metre a to metre b.
function stretch(l, a, b) {
    return [l.point(a)].concat(l.points.filter((p, i) => l.at[i] > a + 0.5 && l.at[i] < b - 0.5), [l.point(b)]);
}
// Whether points can be a road's; metres: as long as it is said to be, or null.
function plausible(points, metres) {
    const o = [points[0].longitude, points[0].latitude];
    let sum = 0;
    for (let i = 1; i < points.length; i++) {
        const d = apart(place(points[i - 1], o), place(points[i], o));
        if (!(d <= GAP)) return false;
        sum += d;
    }
    return metres === null || sum <= metres * LONGER + SPARE;
}
class Line {
    // base: the s of its first point.
    constructor(points, base) {
        this.points = points;
        this.at = [base || 0];
        for (let i = 1; i < points.length; i++) this.at.push(this.at[i - 1] + apart(points[i - 1], points[i]));
        this.start = this.at[0];
        this.end = this.at[this.at.length - 1];
        this.length = this.end - this.start;
    }
    // The point at s, straight on past either end.
    point(s) {
        let a = 1, b = this.points.length - 1;
        while (a < b) {
            const m = (a + b) >> 1;
            if (this.at[m] < s) a = m + 1;
            else b = m;
        }
        const p = this.points[a - 1], q = this.points[a], t = (s - this.at[a - 1]) / (this.at[a] - this.at[a - 1]);
        return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    }
    // Its direction there, radians from north, clockwise as headings are.
    heading(s) {
        const a = this.point(s - CHORD), b = this.point(s + CHORD);
        return Math.atan2(b[0] - a[0], b[1] - a[1]);
    }
    // The nearest place on it to p: { s, off }; with a heading only of those
    // near by that go its way, else null.
    find(p, heading) {
        let best = null;
        for (let i = 1; i < this.points.length; i++) {
            const a = this.points[i - 1], b = this.points[i], d = this.at[i] - this.at[i - 1];
            const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (d * d)));
            const off = apart(p, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]), s = this.at[i - 1] + t * d;
            if (best && off >= best.off) continue;
            if (heading !== undefined && (off > OFF_LINE || ![0, -SLACK, SLACK].some((x) => Math.abs(turnBy(this.heading(s + x), heading)) <= OFF_HEADING * RAD))) continue;
            best = { s, off };
        }
        return best;
    }
}
// A line of points as it is drawn: corners rounded (ROUND), ends kept.
function rounded(points) {
    const l = new Line(points), n = Math.max(1, Math.round(l.length / GRID)), out = [];
    for (let i = 0; i <= n; i++) {
        const s = l.length * i / n, w = Math.min(ROUND, s, l.length - s);
        let x = 0, y = 0;
        for (let k = -4; k <= 4; k++) {
            const p = l.point(s + w * k / 4), f = Math.abs(k) === 4 ? 0.5 : 1;
            x += p[0] * f;
            y += p[1] * f;
        }
        out.push([x / 8, y / 8]);
    }
    return out;
}
// What the map gives of a road that leaves the path: a, b the links before
// and after the fork, side the other one, each its points in metres. How far
// its nearer end is from the fork, the degrees it turns off by (left
// positive) and its length.
function forkOf(a, b, side) {
    const ends = (p) => [p[0], p[p.length - 1]];
    let at = null, d = Infinity;
    for (const p of ends(a)) for (const q of ends(b)) if (apart(p, q) < d) { d = apart(p, q); at = p; }
    const from = (p) => new Line(join([{ points: p, positive: apart(p[0], at) <= apart(p[p.length - 1], at) }]));
    const way = (l) => { const e = l.point(Math.min(l.length, WAY)); return Math.atan2(e[0] - l.points[0][0], e[1] - l.points[0][1]); };
    const l = from(side), back = from(a), on = from(b);
    if ([l, back, on].some((x) => x.points.length < 2)) return null;
    const come = way(back) + Math.PI;
    return { gap: apart(l.points[0], at), turn: -turnBy(come, way(l)) / RAD, main: -turnBy(come, way(on)) / RAD, metres: l.length };
}
// opts: forks() (the recording side roads are asked for, or null), now(), log, speed() (m/s or null), watch(name, instance, handlers,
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
        this.followed = false;          // drawn last time
        this.lines = 0;
        this.forks = 0;                 // side roads asked for, and by link
        this.sides = new Set();
        this.next = 0;                  // the s a line of another road starts at
        this.kind = null;               // the street type of the road the car is on
        this.kinds = 0;
        this._lost();
        this.stops = [
            opts.watch(IFACE.path, 'Main_Instance', { [EVENT.path]: (v) => this.path(v) }, () => this._lost(), true),
            opts.watch(IFACE.match, 'Main_Instance', { [EVENT.match]: (v) => this.position(v) }, () => { this.car = this.fix = null; this.why = 'no position'; }, true),
            opts.watch(IFACE.link, 'Main_Instance', { [EVENT.link]: (v) => this.onLink(v) }, () => { this.kind = null; }, true)
        ];
    }
    close() {
        this.closed = true;
        this.epoch++;
        this.stops.forEach((f) => f && f());
        this.stops = [];
        this.kind = null;
        this._lost();
    }
    // The type (maproad030.js NAMES.streetType) of the link the car is on.
    onLink(v) {
        const n = obj(v).valid === false ? -1 : named('streetType', obj(v).adasStreetType), kind = n > 0 && n < 24 ? n : null;
        if (kind === this.kind) return;
        this.kind = kind;
        if (this.kinds++ < 40 && this.o.log) this.o.log.info('road from the map: street type ' + (kind === null ? 'not known' : kind));
    }
    // As drivingview030.js has street types, which count from one less: { current,
    // next, distance }. What follows the link is not known here.
    street() { return this.kind === null ? null : { current: this.kind - 1, next: null, distance: null }; }
    _lost() {
        this.epoch++;
        this.asking = false;
        this.links = [];
        this.line = this.raw = this.origin = this.car = null;
        this.more = this.part = false;  // the points go on past the line; it is not all of them
        this.fix = null;                // the newest position, before there is a line
        this.why = 'no path';
    }
    path(v) {
        const main = list(obj(v).mainPathLinks).filter((l) => l && typeof l === 'object' && l.linkDescriptor);
        const next = [];
        let metres = 0;
        for (const l of main) {
            if (metres > AHEAD) break;
            // The first link's length may be what is left of it.
            const length = next.length && Number.isFinite(l.length) && l.length > 0 ? l.length / 100 : null;
            next.push({ key: linkKey(l.linkDescriptor), desc: l.linkDescriptor, positive: l.isPositiveDirection === true, metres: length,
                next: list(l.nextLinks).filter((n) => n && n.linkDescriptor).map((n) => ({ key: linkKey(n.linkDescriptor), desc: n.linkDescriptor, positive: n.isPositiveDirection === true })) });
            metres += Number.isFinite(l.length) && l.length > 0 ? l.length / 100 : 0;
        }
        // The path moves on to the next link a little before or after the
        // position does: the link just left stays in front of it.
        // Not once the car has turned round.
        const was = this.links, i = next.length ? was.findIndex((l) => same(l, next[0])) : -1;
        const back = i > 0 && !next.some((l) => l.key === was[i - 1].key) ? was[i - 1] : null;
        const links = back ? [back].concat(next) : next;
        if (links.length === was.length && links.every((l, n) => same(l, was[n]))) {
            // The same line; the ways on at its forks may have come or gone.
            links.forEach((l, n) => { was[n].next = l.next; });
            return;
        }
        this.links = links;
        this._join();
    }
    // The line of the links whose points are there, from the first on, after
    // the road just driven.
    _join() {
        const links = [];
        for (const l of this.links) {
            const points = this.shapes.get(l.key);
            if (points && points.length > 1) links.push({ points, positive: l.positive });
            else if (links.length) break;
        }
        const old = this.line, raw = this.raw;
        this.line = this.raw = null;
        if (!links.length) { this.car = null; this.why = this.links.length ? 'no shape yet' : 'no path'; return; }
        const first = links[0].points[0];
        let o = this.origin;
        if (!old || !this.car || apart(place(first, o), [0, 0]) > FAR) o = [first.longitude, first.latitude];
        const kept = o === this.origin;
        let points = join(links.map((l) => ({ points: l.points.map((p) => place(p, o)), positive: l.positive })));
        if (points.length < 2) { this.car = null; return; }
        if (kept) points = trail(raw, points);
        this.origin = o;
        this.raw = points;
        this._draw(kept ? old : null);
    }
    // The line of the points round the car, after the old one or none.
    _draw(old) {
        const whole = new Line(this.raw), car = this.car;
        const fix = this.fix && this.now() - this.fix.at < 1000 ? this.fix : null;
        let points = this.raw;
        this.line = null;
        this.more = false;
        this.part = whole.length > BEHIND + REACH;
        if (this.part) {
            const by = old && car ? whole.find(old.point(car.s), car.heading) : null;
            const at = by || (fix ? whole.find(place(fix, this.origin), fix.heading) : null);
            if (!at) { this.car = null; this.why = fix ? 'beside the path' : 'no position'; return; }
            const end = Math.min(whole.length, at.s + REACH);
            points = stretch(whole, Math.max(0, at.s - BEHIND), end);
            this.more = end < whole.length;
        }
        const line = rounded(points);
        // The car keeps its place, on the new line, and s its meaning.
        const at = old && car ? new Line(line).find(old.point(car.s), car.heading) : null;
        this.line = new Line(line, at ? car.s - at.s : this.next);
        this.line.origin = this.origin;
        this.next = this.line.end + 1000;
        if (at) return;
        this.car = null;
        this.why = 'beside the path';
        if (fix) this._place(fix);
    }
    position(v) {
        const now = this.now(), h = obj(v).heading;
        if (named('match', obj(v).status) !== 1 || !usable(v) || !Number.isFinite(h)) { this.car = this.fix = null; this.why = 'not on a road'; return; }
        this.fix = { longitude: v.longitude, latitude: v.latitude, heading: h * RAD, at: now };
        if (this.line) this._place(this.fix);
        else this.car = null;
        // Of a long road: near the end of what is drawn of it, or elsewhere.
        if (this.car && this.more && this.line.end - this.car.s < MORE) this._draw(this.line);
        else if (!this.car && this.raw && (this.part || !this.line)) this._draw(null);
    }
    // The place is as old as the position is, however late the line came.
    _place(fix) {
        const heading = fix.heading, found = this.line.find(place(fix, this.origin), heading);
        if (!found) {
            // One position off the line, as in the middle of a turn, is not
            // another road yet: the car goes on as it did.
            if (!this.car || fix.at - this.car.seen > BESIDE_MS) this.car = null;
            this.why = 'beside the path';
            return;
        }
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
        if (!want.length) return this._fork(now);
        this.asking = true;
        this.askAt = now;
        const epoch = this.epoch;
        const done = (reply) => {
            if (epoch !== this.epoch) return;
            this.asking = false;
            this.wait = this._take(reply, want) ? ASK_MS : FAIL_MS;
        };
        Promise.resolve().then(() => epoch !== this.epoch ? null : this._query(want)).then(done, () => done(null));
    }
    // The G65 draws the start of a road that leaves its own (5 m, fading). The
    // map names such links; whether it gives their points no drive has shown
    // yet. While road data is recorded: ask for one at a time, once all of
    // the path is there, and log what came. Nothing is drawn from it.
    _fork(now) {
        const recording = this.o.forks && this.o.forks(), on = () => this.o.forks() === recording;
        if (!recording || this.forks >= FORKS || this.links.length < 2) return;
        for (let i = 0; i + 1 < this.links.length; i++) {
            const a = this.links[i], b = this.links[i + 1], next = a.next;
            // Only of a list that has the path's own next link in it.
            if (!next.some((n) => same(n, b))) continue;
            const side = next.find((n) => n.key !== b.key && n.key !== a.key && !this.sides.has(n.key));
            if (!side) continue;
            this.sides.add(side.key);
            this.forks++;
            this.asking = true;
            this.askAt = now;
            const epoch = this.epoch;
            const done = (reply) => {
                if (epoch !== this.epoch) return;
                this.asking = false;
                this.wait = ASK_MS;
                if (!on()) return;      // the recording it was for is over
                const got = new Map([[side.key, null]]);
                this._points(reply, got);
                const p = got.get(side.key), pa = this.shapes.get(a.key), pb = this.shapes.get(b.key);
                let what = p ? p.length + ' points' : reply ? 'no points' : 'no answer';
                if (p && pa && pb) {
                    const o = [pa[0].longitude, pa[0].latitude], f = forkOf(...[pa, pb, p].map((l) => l.map((q) => place(q, o))));
                    if (f) what += ', ' + f.gap.toFixed(1) + ' m off the fork, turns ' + Math.round(f.turn) + ' deg where the path turns ' + Math.round(f.main) + ', ' + Math.round(f.metres) + ' m long';
                }
                if (this.o.log) this.o.log.info('side road from the map: ' + next.length + ' ways on, ' + what);
            };
            Promise.resolve().then(() => epoch !== this.epoch || !on() ? null : this._query([side])).then(done, () => done(null));
            return;
        }
    }
    _query(links) {
        return this.o.call(IFACE.path, METHOD, {
            linkFilter: links.map((l) => ({ linkDescriptor: l.desc, hasRange: false, range: { start: 0, end: 0 }, isPositiveDirection: l.positive })),
            attributeFilter: [{ attributeId: SHAPE_ID, liveLayerProductIds: [] }]
        }, CALL_MS);
    }
    // The points of the links that are keys of into, where there are two or more.
    // metres: their lengths by key, where known.
    _points(reply, into, metres) {
        let any = false;
        for (const a of list(obj(reply).linksAttributes)) {
            const key = linkKey(obj(a).linkDescriptor), points = [];
            if (!into.has(key) || into.get(key)) continue;
            for (const x of attribute(obj(a).attributeMap, SHAPE_ID))
                for (const p of list(obj(obj(x).value).coordinateListValue))
                    if (usable(p) && points.length < MOST) points.push({ longitude: p.longitude, latitude: p.latitude });
            if (points.length < 2 || !plausible(points, metres && metres.get(key) || null)) continue;
            into.set(key, points);
            any = true;
        }
        return any;
    }
    // Each value of the attribute carries one point of the line, in turn.
    _take(reply, want) {
        const got = new Map(want.filter((l) => !this.shapes.has(l.key)).map((l) => [l.key, null]));
        const any = this._points(reply, got, new Map(want.map((l) => [l.key, l.metres])));
        got.forEach((points, key) => { if (points) this.shapes.set(key, points); });
        while (this.shapes.size > KEEP) this.shapes.delete(this.shapes.keys().next().value);
        if (any) this._join();
        return any;
    }
    // The line and the car's place on it ({ line, s, off, at }), or null: not
    // known, or not sure to be the road the car is on.
    profile() {
        const now = this.now();
        this._ask(now);
        const c = this.car, out = !this.line || !c ? null : now - c.seen > PLACE_MS || now < c.seen ? 'position too old' : null;
        if (!this.line || !c || out) return this._say(out || this.why);
        const need = this.followed ? 0 : NEED;
        c.s = this._along(now);
        c.at = now;
        if (this.line.end - c.s < need) return this._say('its end is near');
        this._say('');
        this.followed = true;
        return { line: this.line, s: c.s, off: c.off, at: now };
    }
    _say(why) {
        if (why) this.followed = false;
        const said = why || 'followed';
        if (said !== this.said && this.lines < 60) {
            this.said = said;
            this.lines++;
            if (this.o.log) this.o.log.info('road from the map: ' + (why ? 'not drawn, ' + why : 'followed, ' + Math.round(this.line.end - this.car.s) + ' m known, ' +
                this.car.off.toFixed(1) + ' m beside it'));
        }
        return null;
    }
}
module.exports = { RoadAhead030, Line, join, rounded, trail, forkOf, moved };
