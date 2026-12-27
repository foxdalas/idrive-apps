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
// has nearly left it (drive of 27 Dec 2026): it goes round until the ring closes. Where
// a phone names the exit, or a turn off the path, the line is led that way
// (_ways()), by the roads the map names at each link's end. Otherwise profile() is null and the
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
const AHEAD = 320, NEED = 50, OFF_LINE = 15, OFF_HEADING = 35, JOIN = 6;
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
const PLACE_MS = 3000, PULL = 0.3, SNAP = 12, PACE_MS = 2000, PACE_LEAST = 3, PACE_MOST = 5;
// One query at a time: links without points, up to BATCH, no sooner than
// ASK_MS after the last, FAIL_MS after one that failed or said nothing.
const ASK_MS = 700, FAIL_MS = 8000, CALL_MS = 500, BATCH = 4, KEEP = 90, MOST = 400;
// A roundabout. Without a route of BMW's the path goes round it until it is back
// where it came in, and names the road out only once the car has taken it (all
// 13 of 27 Dec 2026). The links between are the ring: they come back to within
// CLOSED metres of their start or, where the path ends, RING_OPEN of their length,
// having turned by RING_TURN. The phone says where it is, up to EARLY metres
// sooner or LATE later (it rounds to 100 m), and the exit: its number, which has to
// be within EXIT_OFF of its angle and no other nearer by EXIT_CLEAR, else the one
// nearest to the angle, within EXIT_NEAR.
// Directions are taken over WAY_OUT metres. From IN_RING metres before it the way
// stays when the phone goes on to its next step, unless that is for the SAME_PLACE;
// a step may be missing for STEP_MS.
const RING_LEAST = 15, RING_MOST = 400, RING_TURN = 200 * RAD, CLOSED = 3, RING_OPEN = 0.5;
const EARLY = 45, LATE = 75, EXIT_OFF = 1, EXIT_NEAR = 0.6, EXIT_CLEAR = 0.5, EXIT_SURE = 0.35, WAY_OUT = 30, IN_RING = 30, SAME_PLACE = 20, STEP_MS = 5000;
// A turn: the degrees to the right a road may leave a crossing by, for what the
// phone calls it. Its place is CLOSE by, once it counts in tens of metres.
const WAYS = { SLIGHT_RIGHT: [12, 75], RIGHT: [35, 145], HARD_RIGHT: [95, 178], SLIGHT_LEFT: [-75, -12], LEFT: [-145, -35], HARD_LEFT: [-178, -95] }, CLOSE = 30;
// Of a roundabout the phone may give every road's angle (phoneroute030.js). They
// are laid over the map's in the order one passes them: ARM_SKIP degrees for one
// that only the phone has, as a road one can't take, ROAD_SKIP for one only the
// map has. That names the exit where they lie ARM_FIT a road apart at most, and
// any other exit would by ARM_CLEAR in all more. ENTRY: the road the car comes by.
const ARM_SKIP = 40, ROAD_SKIP = 50, ARM_FIT = 25, ARM_CLEAR = 30, ENTRY = 25;
// A road at a crossing is the one of the phone's angle within TURN_NEAR degrees,
// where no other is within TURN_CLEAR of being as near.
const TURN_NEAR = 35, TURN_CLEAR = 15;
// A fork or an exit of a motorway (kind 'branch'): of the roads on from one place
// the one furthest to the side the phone names, FORK_APART degrees at least from
// the next one, over WAY_OUT metres, and none that turns by more than FORK_MOST.
const FORK_APART = 3, FORK_MOST = 100;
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
function oriented(links) {
    const out = [];
    let end = null;
    for (let i = 0; i < links.length; i++) {
        let p = links[i].points;
        const first = p[0], last = p[p.length - 1];
        if (!i) {
            const n = links[1] && links[1].points;
            const reach = (q) => Math.min(apart(q, n[0]), apart(q, n[n.length - 1]));
            const back = n && Math.min(reach(first), reach(last)) < JOIN && Math.abs(reach(first) - reach(last)) > 1 ? reach(first) < reach(last) : !links[0].positive;
            if (back) p = p.slice().reverse();
        } else {
            const a = apart(end, first), b = apart(end, last);
            if (Math.min(a, b) > JOIN) break;
            if (b < a) p = p.slice().reverse();
        }
        out.push(p);
        end = p[p.length - 1];
    }
    return out;
}
function join(links) {
    const out = [];
    for (const p of oriented(links)) for (const q of p) if (!out.length || apart(out[out.length - 1], q) > 0.5) out.push(q);
    return out;
}
// The ring among links' points in turn (oriented()): { from, to } (the first and
// last link of it), or null. all: the path ends with the last of them.
function ringOf(parts, all) {
    let best = null;
    for (let i = 0; i < parts.length; i++) {
        const a = parts[i][0];
        const bends = [];
        let metres = 0, turn = 0, way = null;
        for (let j = i; j < parts.length && metres <= RING_MOST; j++) {
            const p = parts[j];
            for (let k = 1; k < p.length; k++) {
                const d = apart(p[k - 1], p[k]);
                if (d < 0.5) continue;
                const h = Math.atan2(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]);
                if (way !== null) turn += turnBy(way, h);
                way = h;
                metres += d;
                bends.push([metres, turn]);
            }
            if (metres < RING_LEAST || metres > RING_MOST || Math.abs(turn) < RING_TURN) continue;
            const open = apart(a, p[p.length - 1]);
            // Not closed: only where the path ends, still going round over its last third.
            if (open > CLOSED && !(all && j === parts.length - 1 && open < metres * RING_OPEN &&
                Math.abs(turn - bends.find((x) => x[0] >= metres * 2 / 3)[1]) > Math.abs(turn) / 6)) continue;
            if (!best || open / metres < best.open) best = { from: i, to: j, metres, turn, open: open / metres };
        }
    }
    return best;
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
    // From TRAIL metres back exactly: a straight road has no point for a long way.
    const from = Math.max(0, at.s - TRAIL), out = [l.point(from)];
    for (let i = 0; i < old.length && l.at[i] < at.s - 0.5; i++) if (l.at[i] > from + 0.5) out.push(old[i]);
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
// The first place on a line within JOIN of p, past metre a, or null.
function firstNear(l, p, a) {
    let at = null, d = JOIN;
    for (let x = Math.max(l.start, a); x <= l.end; x += 1) {
        const off = apart(l.point(x), p);
        if (off < d) { d = off; at = x; } else if (at !== null && off > d + 1) break;
    }
    return at;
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
        this.short = false;             // the path goes on past them
        this.rev = 0;                   // counts the links' and their points' changes
        this.ring = this.exit = null;   // the roundabout the path goes round, and { after, link, keys, s }: where the phone leads off the path
        this.phone = { id: null, metres: null, at: null };
        this.chose = this.toldOf = '';
        this.fits = null;               // the fork where the path itself goes the phone's way
        this.tell = null;
        this.asks = [];                 // roads off the path whose points are wanted
        this.missed = null;             // the car did not leave there
        this.line = this.raw = this.origin = this.car = null;
        this.more = this.part = false;  // the points go on past the line; it is not all of them
        this.paced = null;              // the car's pace by its places
        this.fix = null;                // the newest position, before there is a line
        this.why = 'no path';
    }
    path(v) {
        const main = list(obj(v).mainPathLinks).filter((l) => l && typeof l === 'object' && l.linkDescriptor);
        const next = [];
        let metres = 0;
        this.short = false;
        for (const l of main) {
            if (metres > AHEAD) { this.short = true; break; }
            // The first link's length may be what is left of it.
            const length = next.length && Number.isFinite(l.length) && l.length > 0 ? l.length / 100 : null;
            next.push({ key: linkKey(l.linkDescriptor), desc: l.linkDescriptor, positive: l.isPositiveDirection === true, metres: length,
                next: list(l.nextLinks).filter((n) => n && n.linkDescriptor).map((n) => ({ key: linkKey(n.linkDescriptor), desc: n.linkDescriptor, positive: n.isPositiveDirection === true })) });
            // Not the first one: the car may be near its end.
            if (next.length > 1) metres += length || 0;
        }
        // The path moves on to the next link a little before or after the
        // position does: the link just left stays in front of it.
        // Not once the car has turned round.
        const was = this.links, i = next.length ? was.findIndex((l) => same(l, next[0])) : -1;
        const back = i > 0 && !next.some((l) => l.key === was[i - 1].key) ? was[i - 1] : null;
        const links = back ? [back].concat(next) : next;
        this.rev++;
        if (links.length === was.length && links.every((l, n) => same(l, was[n]))) {
            // The same line; the ways on at its forks may have come or gone.
            links.forEach((l, n) => { was[n].next = l.next; });
            if (this.exit && this._named() === was) {
                this._taken(links);
                this._join();
            }
            return;
        }
        this.links = links;
        this._holds(links);
        // The path goes the phone's way itself by now, or quite another.
        if (this.exit && this._named() === links) this._taken(links);
        this._join();
    }
    // The path's own way again. At a fork the line hardly shows that it is the phone's.
    _taken(links) {
        const e = this.exit;
        if (e.fork && links.some((l) => l.key === e.link.key)) this.fits = { id: e.id, s: e.s, after: e.after.key, link: e.link.key, on: false };
        this.exit = null;
        this._holds(links);
    }
    // Whether the path still goes the phone's way at that fork: on from it by the same
    // road, or, past it, the car having been on that road.
    _holds(links) {
        const f = this.fits;
        if (!f) return;
        const i = links.findIndex((l) => l.key === f.after), next = links[i + 1];
        if (i < 0 && next && next.key === f.link) f.on = true;
        if (i < 0 ? !f.on && !links.some((l) => l.key === f.link) : !next || next.key !== f.link) this.fits = null;
    }
    // The path's links; where the phone leads off them, those up to there and the
    // road it takes, until the path itself goes there or elsewhere. Just past the
    // place the map may have the car on the likely way for a moment.
    _named() {
        const e = this.exit, all = this.links;
        if (!e || (e.link && all.some((l) => l.key === e.link.key))) return all;
        const i = all.findIndex((l) => same(l, e.after)), on = all[i + 1];
        // The map names the roads there, and that one no more.
        if (i >= 0 && e.link && all[i].next.length && !all[i].next.some((l) => l.key === e.link.key)) return all;
        if (i < 0) return on && e.keys.has(on.key) ? [e.after].concat(e.link || []) : all;
        return on && !e.keys.has(on.key) ? all : all.slice(0, i + 1).concat(e.link || []);
    }
    // The roundabout the path goes round, looked for as links or points come.
    _findRing() {
        this._exits();
        const all = this.links.every((l) => this.shapes.has(l.key)), known = [];
        for (const l of this.links) { if (!this.shapes.has(l.key)) break; known.push(l); }
        const parts = oriented(known.map((l) => ({ points: this.shapes.get(l.key).map((p) => place(p, this.origin)), positive: l.positive })));
        const r = ringOf(parts, all && !this.short && parts.length === this.links.length), was = this.ring, last = this.links[this.links.length - 1];
        if (!r) {
            // In the ring its start is behind: it is the same one while the path ends in it.
            if (was && !(last && was.keys.has(last.key))) this.ring = null;
            return;
        }
        const links = known.slice(r.from, r.to + 1), keys = new Set(links.map((l) => l.key));
        if (was && links.every((l) => was.keys.has(l.key))) return;
        const points = [].concat(...parts.slice(r.from, r.to + 1)), start = points[0], mid = [0, 1].map((k) => points.reduce((n, p) => n + p[k], 0) / points.length);
        const way = (a, b) => Math.atan2(b[0] - a[0], b[1] - a[1]);
        const before = r.from ? new Line(join(parts.slice(0, r.from).map((p) => ({ points: p, positive: true })))) : null;
        const ring = { keys, start, origin: this.origin, metres: r.metres, turn: r.turn, open: r.open, s: null, exits: [], names: null, mid,
            come: before && before.length > 10 ? way(before.point(Math.max(0, before.length - WAY_OUT)), start) : way(start, mid) };
        ring.nodes = links.map((l, i) => {
            const p = parts[r.from + i], node = p[p.length - 1];
            return { after: l, next: l.next, node, way: way(mid, node) };
        });
        this.ring = ring;
        this.exit = null;
        this._exits();
    }
    // The roads out of the ring, as the map names them by now. It may say so
    // after the ring itself; where it names none, what it said stays.
    _exits() {
        const r = this.ring;
        if (!r) return;
        for (const n of r.nodes) {
            const l = this.links.find((x) => x.key === n.after.key);
            if (l && l.next.length) n.next = l.next;
        }
        const exits = [];
        for (const n of r.nodes) {
            const out = n.next.filter((x) => !r.keys.has(x.key));
            // A place with no road out named may still be the one the phone means.
            for (const link of out.length ? out : [null]) exits.push({ after: n.after, link, node: n.node, way: n.way });
        }
        r.exits = exits;
        r.names = exits.map((e) => e.link && e.link.key).sort().join();
    }
    // The roads named where the way out e was chosen, or none if not known any more.
    _among(e) {
        const r = this.ring;
        if (r && r.keys.has(e.after.key)) return r.names;
        const l = this.links.find((x) => x.key === e.after.key);
        return l && l.next.length ? l.next.map((n) => n.key).sort().join() : e.among;
    }
    // Which way the phone leads: out of a roundabout, or off at a crossing.
    _ways(turn, metres) {
        if (!this.line || !this.car) return;
        const now = this.now(), s = this._along(now), f = this.phone, before = this.exit, had = before && before.link && this.shapes.has(before.link.key);
        if (turn) {
            // Another route, or BMW's own: what the last one said is void.
            const route = turn.projected ? turn.routeEpoch || 0 : 'BMW';
            if (f.route !== route) {
                this.exit = this.missed = this.chose = this.fits = null;
                f.route = route;
            }
            f.heard = now;
        } else if (this.exit) {
            // A step may be missing for a while.
            if (now - f.heard <= STEP_MS) return;
            this.exit = this.chose = null;
        }
        const t = turn && turn.projected && (turn.kind === 'roundabout' ? Number.isFinite(turn.exitAngle) : turn.kind === 'turn' ? WAYS[turn.dir] : turn.kind === 'branch' && /LEFT|RIGHT/.test(turn.dir)) ? turn : null;
        const id = turn ? [turn.kind, turn.dir, turn.exit, turn.exitAngle, turn.side, turn.step, turn.angle, turn.arms && turn.arms.join('.')].join() : null;
        if (id !== f.id || metres !== f.metres) {
            f.id = id;
            f.metres = metres;
            f.at = id && Number.isFinite(metres) ? s + metres : null;
        }
        if (this.fits && this.fits.id !== id) this.fits = null;
        // The phone goes on to its next step as the car gets there: the way stays.
        // One for the same place is another word on it.
        // So is another list of roads there.
        this._exits();
        const e = this.exit, near = !!e && e.s !== null && s > e.s - IN_RING;
        const kept = near && (f.at === null || Math.abs(f.at - e.s) >= SAME_PLACE || (id === e.id && this._among(e) === e.among));
        const key = [this.rev, id, f.at, near, kept].join();
        if (key !== this.chose || before !== e) {
            this._findRing();
            const r = this.ring;
            this.asks = r ? r.exits.map((x) => x.link).filter(Boolean) : [];
            if (r && r.s === null) r.s = firstNear(this.line, moved(r.start, r.origin, this.origin), s - TRAIL);
            // The ring may only now be known to be one.
            if (!kept || !this.exit) {
                const by = r && r.s !== null && f.at !== null ? r.s - f.at : null;
                if (r && t && t.kind === 'roundabout' && by !== null && by > -EARLY && by < LATE) this._go(this._pick(r, t), r.keys, r.s);
                else if (!r && t && t.kind !== 'roundabout') this._crossing(t, s);
                else this.exit = null;
            }
            if (r) this._tell(r, t && t.kind === 'roundabout' ? t : null);
            this.chose = key;
        }
        const x = this.exit;
        if (before !== x || (!had && x && x.link && this.shapes.has(x.link.key))) this._join();
    }
    // Off the path's links after `after` onto link; keys: the path's own ways on from there.
    _go(e, keys, s) {
        const was = this.exit;
        if (!e || e.after.key === this.missed) this.exit = null;
        else if (!was || was.after.key !== e.after.key || (was.link && was.link.key) !== (e.link && e.link.key)) this.exit = { after: e.after, link: e.link, keys, s, off: e.off, said: e.said, fork: e.fork, id: this.phone.id };
        else was.id = this.phone.id;
        if (this.exit) this.exit.among = this._among(this.exit);
    }
    // The crossing the phone turns off at, where the path goes on another way: the
    // nearest to its place with a road to that side. Far off the phone rounds to
    // 100 m: only where a single one is meant. Nor is it told between two roads to
    // that side at one crossing: none then, and none before all there are known.
    _crossing(t, s) {
        const known = [], fork = t.kind === 'branch' ? /RIGHT/.test(t.dir) ? 1 : -1 : 0, want = WAYS[t.dir], at = this.phone.at, close = this.phone.metres < 100 || !!t.exact, found = [], wait = new Set();
        for (const l of this.links) { if (!this.shapes.has(l.key)) break; known.push(l); }
        const parts = at === null ? [] : oriented(known.map((l) => ({ points: this.shapes.get(l.key).map((p) => place(p, this.origin)), positive: l.positive })));
        let from = s - TRAIL;
        parts.forEach((p, i) => {
            const node = p[p.length - 1], l = known[i], on = this.links[i + 1], a = firstNear(this.line, node, from);
            if (a === null) return;
            from = a;
            const by = a - at;
            if (!(by > -(close ? CLOSE : EARLY) && by < (close ? CLOSE : LATE))) return;
            const come = new Line(join(parts.slice(0, i + 1).map((q) => ({ points: q, positive: true }))));
            if (!(come.length > 5)) return;
            const b = come.point(Math.max(0, come.length - WAY)), way = Math.atan2(node[0] - b[0], node[1] - b[1]);
            const ways = [];
            for (const link of l.next) {
                if (link.key === l.key) continue;
                if (!this.shapes.has(link.key)) {
                    this.asks.push(link);
                    if (!this.sides.has(link.key) || this.asking) wait.add(l.key);
                    continue;
                }
                const q = this._leaves(node, link, this.origin, fork ? WAY_OUT : WAY), turn = q === null ? null : turnBy(way, q) / RAD;
                if (fork) { ways.push({ link, turn }); continue; }
                if (turn !== null && turn > want[0] && turn < want[1]) found.push({ after: l, link, turn, by: Math.abs(by), s: a, on: on && on.key === link.key, keys: new Set(on ? [on.key] : []), off: 0 });
            }
            if (!fork || ways.length < 2 || wait.has(l.key) || ways.some((x) => x.turn === null)) return;
            ways.sort((x, y) => (y.turn - x.turn) * fork);
            const { link, turn } = ways[0];
            if (Math.abs(turn) < FORK_MOST && (turn - ways[1].turn) * fork >= FORK_APART)
                found.push({ after: l, link, turn, by: Math.abs(by), s: a, on: !!on && on.key === link.key, keys: new Set(on ? [on.key] : []), off: 0, fork: true });
        });
        if (!fork && Number.isFinite(t.angle)) {
            // The phone says how far it turns: of two roads to that side the nearer to it.
            const off = (x) => Math.abs(turnBy(x.turn * RAD, t.angle * RAD)) / RAD;
            const best = (l) => Math.min(...found.filter((x) => x.after === l).map(off));
            const near = found.filter((x) => off(x) < TURN_NEAR && off(x) < best(x.after) + TURN_CLEAR);
            if (near.length) found.splice(0, found.length, ...near);
        }
        found.sort((a, b) => a.by - b.by);
        const e = found[0], one = e && !found.some((x) => x !== e && (x.after === e.after || !close));
        // Their points are on the way: what is drawn stays until then.
        if (e && wait.has(e.after.key) && (!this.exit || this.exit.after.key === e.after.key)) return;
        if (!e && this.exit && wait.has(this.exit.after.key)) return;
        if (one || !this.fits || s < this.fits.s - IN_RING) this.fits = one && fork && e.on ? { id: this.phone.id, s: e.s, after: e.after.key, link: e.link.key, on: false } : null;
        this._go(one && !e.on ? e : null, one ? e.keys : null, one ? e.s : null);
    }
    // The way a link leaves its node, over so many metres, or null.
    _leaves(node, link, origin, over) {
        const p = this.shapes.get(link.key).map((q) => place(q, origin)), a = apart(p[0], node), b = apart(p[p.length - 1], node);
        if (Math.min(a, b) > JOIN) return null;
        const l = new Line(b < a ? p.reverse() : p), q = l.length > 5 ? l.point(Math.min(l.length, over)) : null;
        return q && Math.atan2(q[0] - node[0], q[1] - node[1]);
    }
    // What was made of a roundabout, for the recording: numbers, no place.
    _tell(r, t) {
        // The phone is at its next turn already.
        if (!t && this.exit) return;
        const real = r.exits.filter((e) => e.link), e = this.exit, gap = r.s === null || this.phone.at === null ? 999 : Math.round(r.s - this.phone.at);
        const row = [r.keys.size, Math.round(r.metres), Math.round(r.turn / RAD), Math.round(r.open * 100), real.length, real.filter((x) => this.shapes.has(x.link.key)).length,
            t && t.exit || -1, t ? t.exitAngle : 999, e ? r.exits.findIndex((x) => x.after.key === e.after.key && (x.link && x.link.key) === (e.link && e.link.key)) : -1, e && e.link && this.shapes.has(e.link.key) ? 1 : 0, e ? Math.round(e.off / RAD) : -1, Math.max(-999, Math.min(999, gap)),
            t && t.arms ? t.arms.length : -1, r.fit === null || r.fit === undefined ? -1 : Math.round(r.fit), e ? e.said || 1 : 0, t && t.exact ? 1 : 0, t && t.steps || 0, t && Number.isFinite(t.next) ? Math.min(9999, t.next) : -1];
        const key = row.slice(0, 11).concat(row.slice(12, 15)).join();
        if (key !== this.toldOf) { this.toldOf = key; this.tell = row; }
    }
    told() { const t = this.tell; this.tell = null; return t; }
    _pick(r, t) {
        const off = (e) => {
            const out = e.link && this.shapes.has(e.link.key) ? this._leaves(e.node, e.link, r.origin, WAY_OUT) : null, way = out === null ? e.way : out;
            return Math.abs(turnBy(r.come + t.exitAngle * RAD, way));
        };
        // The one the number says, unless another fits the angle clearly better;
        // without it the nearest to the angle, where no other is about as near.
        // The phone's own angle is exact, where BMW's may be the nearest of eight.
        const clear = t.step === undefined || t.angle === null ? EXIT_CLEAR : EXIT_SURE, pick = (all) => {
            const by = all.map((e) => ({ e, off: off(e) })).sort((a, b) => a.off - b.off), named = by.find((x) => x.e === all[t.exit - 1]);
            if (named && named.off < EXIT_OFF && named.off < by[0].off + clear) return named.e;
            return by.length && by[0].off < EXIT_NEAR && !(by[1] && by[1].off < by[0].off + EXIT_CLEAR / 2) ? by[0].e : null;
        };
        const real = r.exits.filter((e) => e.link), all = real.length ? real : r.exits, by = this._byArms(r, t, all), is = by || pick(all);
        if (is) { is.off = off(is); is.said = by ? 2 : 1; }
        return is;
    }
    // The exit by all the roads the phone gives an angle for, or null.
    _byArms(r, t, exits) {
        r.fit = null;
        if (!t.arms || !t.arms.length || !exits.length) return null;
        // Degrees round the ring from the road in, the way one drives.
        const round = (a) => { const d = r.turn > 0 ? 180 + a : 180 - a; return ((d % 360) + 360) % 360; };
        const last = (d) => d < ENTRY ? d + 360 : d;
        const to = last(round(t.exitAngle)), arms = t.arms.map(round).filter((d) => d > ENTRY && d < 360 - ENTRY && Math.abs(d - to) > 5).sort((a, b) => a - b);
        // Two at one place are no angles of roads.
        if (!arms.length || arms.some((d, i) => i && d - arms[i - 1] < 5)) return null;
        const roads = exits.map((e, i) => {
            const out = e.link && this.shapes.has(e.link.key) ? this._leaves(e.node, e.link, r.origin, WAY_OUT) : null;
            const d = round(turnBy(r.come, out === null ? e.way : out) / RAD);
            return i > exits.length / 2 ? last(d) : d;
        });
        // What it costs to lay arms a over roads b, both in turn.
        const cost = (a, b) => {
            let row = b.map((x, j) => j * ROAD_SKIP).concat(b.length * ROAD_SKIP);
            for (let i = 1; i <= a.length; i++) {
                const now = [i * ARM_SKIP];
                for (let j = 1; j <= b.length; j++) now.push(Math.min(now[j - 1] + ROAD_SKIP, row[j] + ARM_SKIP, row[j - 1] + Math.abs(a[i - 1] - b[j - 1])));
                row = now;
            }
            return row[b.length];
        };
        const before = arms.filter((d) => d < to), after = arms.filter((d) => d > to);
        const by = exits.map((e, j) => ({ e, all: Math.abs(roads[j] - to) + cost(before, roads.slice(0, j)) + cost(after, roads.slice(j + 1)), off: Math.abs(roads[j] - to) })).sort((a, b) => a.all - b.all);
        r.fit = by[0].all / (arms.length + 1);
        return r.fit <= ARM_FIT && by[0].off <= EXIT_OFF / RAD && !(by[1] && by[1].all < by[0].all + ARM_CLEAR) ? by[0].e : null;
    }
    // The line of the links whose points are there, from the first on, after
    // the road just driven.
    _join() {
        const links = [];
        for (const l of this._named()) {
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
            // It has not gone the phone's way: the path's own again.
            if (!this.car && this.exit) {
                this.missed = this.exit.after.key;
                this.exit = null;
                this._join();
                return;
            }
            this.why = 'beside the path';
            return;
        }
        const was = this.car ? this._along(fix.at) : null;
        const s = was === null || Math.abs(found.s - was) > SNAP ? found.s : was + (found.s - was) * PULL;
        // How fast it goes along the line, over PACE_MS, for when the speed is not
        // known. Less than PACE_LEAST metres is a place that wavers, not a drive.
        const p = this.paced, dt = p && was !== null ? fix.at - p.at : 0;
        if (!p || was === null || dt > PLACE_MS) this.paced = { s: found.s, at: fix.at, v: null };
        else if (dt >= PACE_MS) this.paced = { s: found.s, at: fix.at, v: found.s - p.s < PACE_LEAST ? 0 : Math.min(PACE_MOST, (found.s - p.s) * 1000 / dt) };
        this.car = { s, at: fix.at, seen: fix.at, heading, off: found.off };
    }
    // Where the car is by now, metres along the line.
    _along(now) {
        const c = this.car, own = this.o.speed(), v = Number.isFinite(own) ? own : this.paced && this.paced.v;
        const dt = Math.max(0, Math.min(1000, now - c.at)) / 1000;
        return c.s + (Number.isFinite(v) && v > 0 ? v * dt : 0);
    }
    // The points of the links ahead still missing. From the HUD's tick,
    // never from a signal's handler.
    _ask(now) {
        if (this.asking || this.closed || !this.o.call || (now >= this.askAt && now - this.askAt < this.wait)) return;
        const need = this.links.filter((l) => !this.shapes.has(l.key));
        // Then the roads the phone may mean, each once.
        if (!need.length) for (const l of this.asks)
            if (!this.shapes.has(l.key) && !this.sides.has(l.key) && need.length < BATCH) { this.sides.add(l.key); need.push(l); }
        const want = need.slice(0, BATCH), exits = want.length > 0 && !this.links.includes(want[0]);
        if (!want.length) return this._fork(now);
        this.asking = true;
        this.askAt = now;
        const epoch = this.epoch;
        const done = (reply) => {
            if (epoch !== this.epoch) return;
            this.asking = false;
            this.wait = this._take(reply, want) || (exits && reply) ? ASK_MS : FAIL_MS;
            // No answer at all: they may be asked for again.
            if (exits && !reply) want.forEach((l) => this.sides.delete(l.key));
            if (exits) this.rev++;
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
                if (got.get(side.key)) { this.shapes.set(side.key, got.get(side.key)); this.rev++; }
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
        if (any) { this.rev++; this._join(); }
        return any;
    }
    // The line and the car's place on it ({ line, s, off, at }), or null: not
    // known, or not sure to be the road the car is on. exit: it goes the phone's way,
    // as round a roundabout to its exit; loop: it goes round one, from this s
    // on, and the exit is not known; whole: it is all the path there is.
    profile(turn, metres) {
        const now = this.now();
        this._ways(turn, metres);
        this._ask(now);
        const c = this.car, out = !this.line || !c ? null : now - c.seen > PLACE_MS || now < c.seen ? 'position too old' : null;
        if (!this.line || !c || out) return this._say(out || this.why);
        const need = this.followed ? 0 : NEED;
        c.s = this._along(now);
        c.at = now;
        if (this.line.end - c.s < need) return this._say('its end is near');
        this._say('');
        this.followed = true;
        const r = this.ring;
        return { line: this.line, s: c.s, off: c.off, at: now, pace: this.paced && this.paced.v, exit: !!(this.exit || this.fits), loop: r && !this.exit ? (r.s === null ? c.s : r.s) : null,
            whole: !this.short && this.links.every((l) => this.shapes.has(l.key)) };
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
module.exports = { RoadAhead030, Line, join, rounded, trail, forkOf, moved, ringOf, oriented };
