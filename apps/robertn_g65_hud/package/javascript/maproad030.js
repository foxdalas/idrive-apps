// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Which of the car's map and lane sources give anything without a route, for
// the road recording (recordRoad only, geo16 type 9 source 11,
// roadrecord030.js). In the drives of 25 Dec 2026 RoadOutputAssistedDrivingView
// and both MapApiLinks were silent with a turn shown and without; these are
// the others of the 030 catalogue that could tell the road or its lanes.
// Collected and logged; nothing of it is drawn or decided on.
//
// Read-only: subscriptions, getters and one query (MapData's
// getDataAttributesForLinks). MapData.configureMpp changes what the map
// sends and is never called; navigation.ADAS has no readable field at all.
//
// A record: 11, which source (WHICH), offer (ten times `available`, plus
// `subscription`, as roadrecord030.js has them), got (the getter: 0 not asked
// or no answer yet, 1 answered, 2 failed), arrivals since the last record,
// route (0 none, 1 BMW's, 2 a phone's, 3 BMW works one out, -1 not known) and
// match (is the car on a road of the map: MapMatchingStatus, -1 not known) as
// they were when these arrived, never two routes in one record; speed in cm/s
// as it is recorded; then the source's own fields, -1 when they arrived under
// another route. A map link's ID and a
// coordinate are compared or measured here, never recorded.
const NAV = 'de.bmw.infotainment.navigation.';
const LINK = 0, PATH = 1, SHAPE = 2, SIDES = 3, POSITION = 4, EDGES = 5, CCP = 6, LANES = 7, POINTS = 8, RING = 9;
const HEAD = ['source', 'which', 'offer', 'got', 'arrivals', 'route', 'match', 'speed'];
const pairs = (names, a, b) => names.reduce((all, n) => all.concat(n + a, n + b), []);
const FIVE = ['leftNext', 'left', 'ego', 'right', 'rightNext'];
const WHICH = [
    // CurrentLinkInfo: valid, the road's class and type (NDSTypes' numbers),
    // how often either and how often the link changed.
    { name: 'current link', fields: ['valid', 'roadClass', 'streetType', 'changes', 'links'] },
    // MapData.mpp, the path ahead: its links, those of side roads, the first
    // link's length and all their lengths as sent, the roads leaving the
    // first, and how often the first changed.
    { name: 'map path', fields: ['main', 'side', 'first', 'total', 'next', 'links'] },
    // MapData's attribute 7 (its shape, by what the navigation does with it)
    // of the first links of that path, one record a query, its arrivals 1 when
    // the car answered, its route -1 when that changed meanwhile. error: 0 none, 1 to
    // 3 and 255 the car's, 1000 no reply, 1001 no list in it. took: ms.
    // asked: links; links: answered; values: attributes in them; kind: the
    // first's place in KINDS; points of them all; of the first link asked for
    // alone: usable points; metres along them; turn:
    // 0.1 degree from the first piece to the last, right positive in the
    // order sent; sharpest: 1e-5 1/m; forward: the car goes in that order.
    { name: 'map shape', fields: ['error', 'took', 'asked', 'links', 'values', 'kind', 'points', 'usable', 'metres', 'turn', 'sharpest', 'forward'] },
    // DAADataServer.LaneInformation: type and probability, raw, of the lane
    // left of the car, its own and the one right; the same further ahead.
    { name: 'lane types', fields: ['event', 'extended'].concat(pairs(['left', 'ego', 'right'], 'Type', 'Odds'), pairs(['leftAhead', 'egoAhead', 'rightAhead'], 'Type', 'Odds')) },
    // foresight.LanePosition: the lane the car is in on the map, and one lane
    // a record in turn: which, its type, whether each side may be crossed,
    // and the first and last of its lines on the curb's and the middle's side.
    { name: 'lane position', fields: ['event', 'extended', 'rightHand', 'lanes', 'lines', 'ego', 'sure', 'no', 'type', 'curb', 'middle', 'curbFrom', 'curbTo',
        'middleFrom', 'middleTo'] },
    // The same message's lines: how many, and the types of the first twelve.
    { name: 'lane lines', fields: ['lines'].concat(Array.from({ length: 12 }, (_, i) => 'line' + i)) },
    // adasng.CCP: arrivals (n) and last value of each.
    { name: 'place on the map', fields: ['laneN', 'lane', 'classN', 'functional', 'administrative', 'urbanN', 'urban', 'roundaboutN', 'roundabout', 'rampN', 'ramp'] },
    // environmentalmodel.Lanes: does the lane exist, its probability, and its
    // type, for the five round the car: mask and type as 1000 times the mask
    // plus the type, the probability of the lane in thousandths.
    { name: 'lanes seen', fields: ['event', 'extended'].concat(pairs(FIVE, '', 'Odds')) },
    // Beside a map shape with points that measure() could not use: why, of
    // the first link's points (refusals()). length: that link's, as the path
    // sent it.
    // missing: points without a number to look at; odd: with something else
    // in its place, oddType: what (1 string, 2 bigint, 3 other); refused and
    // unsaid: coordinatesValid false, and neither true nor false; range:
    // numbers no coordinate in degrees has, digits: the most before the point
    // of these; zero: both 0; same: as the one before; first: the place of
    // the first usable one. Then metres along the points, read in three other
    // ways: unflagged, whatever coordinatesValid says; steps, each after the
    // first a step from the one before; scaled, in parts of 2^32 a turn.
    { name: 'map points', fields: ['points', 'length', 'missing', 'odd', 'oddType', 'refused', 'unsaid', 'range', 'digits', 'zero', 'same', 'first',
        'unflagged', 'steps', 'scaled'] },
    // A roundabout the path goes round (roadahead030.js), each time what is
    // made of it changes. links and metres of it, degrees it turns by, what is
    // left open of it in hundredths of that length; the roads out the map names (exits) and those with
    // points (shaped); the phone's exit and exitAngle (999 none); chosen: which of the
    // places to leave it (-1 none), known: with that road's points, off: degrees
    // between it and the phone's angle; gap: metres from the phone's place to it (999 not known).
    // From the phone itself (phoneroute030.js): arms, the junction's other roads it gives an
    // angle for (-1 it says nothing), fit: degrees a road these are off the map's (-1 not
    // compared), by: 1 chosen by number and angle, 2 by the arms; exact: its metres are
    // known; steps: the manoeuvres it names ahead; next: metres from this one to the one after.
    { name: 'ring', fields: ['links', 'metres', 'turn', 'open', 'exits', 'shaped', 'exit', 'exitAngle', 'chosen', 'known', 'off', 'gap', 'arms', 'fit', 'by', 'exact', 'steps', 'next'] }
];
const IFACE = { link: NAV + 'currentlinkinfo.CurrentLinkInfo', path: NAV + 'mapdata.MapData', position: NAV + 'foresight.LanePosition',
    ccp: NAV + 'externalize.adasng.CCP', lanes: 'de.bmw.environmentalmodel.Lanes', sides: 'de.bmw.environmentalmodel.DAADataServer',
    match: NAV + 'positioning.Positioning' };
const EVENT = { link: 'currentLinkInfo', path: 'mpp', position: 'egoLane', ccp: ['laneNumber', 'roadClass', 'urbanFlag', 'roundaboutFlag', 'rampFlag'],
    lanes: 'LanesDetection', sides: 'LaneInformation', match: 'currentLocation' };
const METHOD = 'getDataAttributesForLinks', SHAPE_ID = 7;
const KINDS = ['intValue', 'boolValue', 'floatValue', 'doubleValue', 'stringValue', 'travelDirectionValue', 'byteBufferValue', 'frcValue',
    'adasStreetTypeValue', 'coordinateListValue', 'curveSpeedVariations', 'trafficLightValue'];
const NAMES = {
    match: ['', 'ON_ROAD', 'OFF_ROAD', 'RESTRICTED_AREA', 'OFF_MAP', 'IN_RNC_AREA', 'INDOOR_PARKING_AREA', 'INDOOR_PARKING_AREA_LOW_CONFIDENCE'],
    roadClass: ['', 'MAIN_ROAD', 'FIRST_CLASS_ROAD', 'SECOND_CLASS_ROAD', 'THIRD_CLASS_ROAD', 'FOURTH_CLASS_ROAD', 'FIFTH_CLASS_ROAD',
        'SIXTH_CLASS_ROAD', 'SEVENTH_CLASS_ROAD'],
    streetType: ['', 'RAIL', 'TRAFFIC_CALMED_ZONE_BOTH_DIRECTIONS', 'TRAFFIC_CALMED_ZONE_ONEWAY', 'RESIDENTAL_AREA_BOTH_DIRECTIONS',
        'RESIDENTAL_AREA_ONEWAY', 'URBAN_BOTH_DIRECTIONS', 'URBAN_ONEWAY', 'URBAN_WITH_DIVIDING', 'CITY_MOTORWAY', 'CITY_MOTORWAY_WITH_DIVIDING',
        'HIGHWAY', 'HIGHWAY_WITH_DIVIDING', 'FEDERAL_HIGHWAY', 'FEDERAL_HIGHWAY_WITH_DIVIDING', 'FEDERAL_HIGHWAY_ENTRY', 'FEDERAL_HIGHWAY_EXIT',
        'FEDERAL_HIGHWAY_ENTRY_AND_EXIT', 'MOTORWAY', 'MOTORWAY_ENTRY', 'MOTORWAY_EXIT', 'MOTORWAY_ENTRY_AND_EXIT', 'FERRY', 'RACE_COURSE'],
    event: ['EVENT_DATA_AVAILABLE', 'EVENT_DATA_AVAILABLE_REDUCED', 'EVENT_DATA_NOT_AVAILABLE'],
    extended: { NORMAL_OPERATION: 0, NOT_AVAILABLE_NO_MAPDATA: 100, NOT_AVAILABLE_NO_POSITIONING: 101, NOT_AVAILABLE_OFFROAD: 102, INVALID: 255,
        NORMAL_OPERATION_MODE: 0, POWER_UP_OR_DOWN: 1, SENSOR_NOT_CALIBRATED: 2, SENSOR_BLOCKED: 3, SENSOR_MISALIGNED: 4,
        BAD_SENSOR_ENVIRONMENTAL_CONDITION: 5, REDUCED_FIELD_OF_VIEW: 6, INPUT_NOT_AVAILABLE: 7, INTERNAL_REASON: 8, EXTERNAL_DESTORTION: 9,
        BEGINNING_BLOCKAGE: 10, SELFTEST: 11, STANDBY: 12, EXTERNAL_FAILURE: 13, EVENT_DATA_INVALID_OR_TIMEOUT: 255 },
    lane: ['NORMAL_LANE', 'ENTRY_LANE', 'EXIT_LANE', 'EXIT_AND_ENTRY_LANE', 'EXIT_OR_ENTRY_LANE'],
    cross: ['OPEN', 'CLOSED'],
    line: { NO_MARKING: 0, LONG_DASHED_LINE: 1, DOUBLE_SOLID_LINE: 2, SINGLE_SOLID_LINE: 3, SOLID_LINE_DASHED_LINE: 4, DASHED_LINE_SOLID_LINE: 5,
        SHORT_DASHED_LINE: 6, SHADED_AREA_MARKING: 7, DASHED_BLOCKS: 8, DOUBLE_DASHED_LINE: 9, CROSSING_ALERT: 10, CURB: 11, BARRIER_JERSEY: 14,
        BARRIER_SOUND: 15, BARRIER_CABLE: 16, GUARDRAIL: 17, FENCE: 18, CURB_TRAVERSABLE: 19, END_OF_ROAD: 20, CLIFF: 21, DITCH: 22, GORE: 23,
        OFFSET_SPACE: 25, OTHER_BARRIER: 30 },
    seen: ['KLANETYPEUNKNOWN', 'KLANETYPEHARDSHOULDER', 'KLANETYPECARPOOLLANE', 'KLANETYPEONCOMINGDIRECTIONLANE', 'KLANETYPEEGODIRECTIONLANE'],
    error: ['NO_ERROR', 'TILE_ID_INVALID', 'LINK_ID_INVALID', 'RANGE_ON_LINK_INVALID']
};
const CAP = 9999, WIDE = 99999;
const int = (x, most) => (Number.isInteger(x) && x >= 0 && x <= most ? x : -1);
const flag = (x) => (x === true ? 1 : x === false ? 0 : -1);
// An enum by number or name; 254: a name the catalogue does not have.
function named(what, x) {
    if (typeof x !== 'string') return int(x, 255);
    if (x === 'UNKNOWN' || x === 'KLANETYPEINVALID') return 255;
    const names = NAMES[what], n = Array.isArray(names) ? names.indexOf(x) : Object.prototype.hasOwnProperty.call(names, x) ? names[x] : -1;
    return n < 0 ? 254 : n;
}
const list = (x) => (Array.isArray(x) ? x : []);
const obj = (x) => (x && typeof x === 'object' ? x : {});
const cap = (n, most) => Math.min(most || CAP, n);
const length = (l) => (Number.isFinite(l.length) && l.length >= 0 ? l.length : 0);
// One number for a link, to tell it from the next: kept here only.
const linkKey = (l) => {
    const t = obj(obj(l).tileDescriptor);
    return [t.productId, t.updateRegionId, t.tileId, obj(l).linkId].join('/');
};
// The values of attribute `id` in an attributeMap, however the binding hands
// a map over: a Map, an object by key, or a list of pairs.
function attribute(map, id) {
    if (map instanceof Map) return list(map.get(id) || map.get(String(id)));
    if (Array.isArray(map)) {
        const e = map.find((x) => (Array.isArray(x) ? x[0] : obj(x).key) == id);
        return list(Array.isArray(e) ? e[1] : obj(e).value);
    }
    return list(obj(map)[id]);
}
// Length, turning and sharpest bend of a line of WGS84 points (degrees).
const METRES = 111320, RAD = Math.PI / 180;
const numbers = (p) => !!p && Number.isFinite(p.longitude) && Number.isFinite(p.latitude);
const degrees = (p) => numbers(p) && Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180;
const usable = (p) => degrees(p) && p.coordinatesValid !== false;
function measure(points) {
    const at = points.filter(usable);
    let metres = 0, turn = 0, sharpest = 0, last = null;
    for (let i = 1; i < at.length; i++) {
        const dx = (at[i].longitude - at[i - 1].longitude) * METRES * Math.cos(at[i].latitude * RAD), dy = (at[i].latitude - at[i - 1].latitude) * METRES;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < 0.5) continue;
        const h = Math.atan2(dx, dy) / RAD;
        if (last) {
            const by = h - last.h - 360 * Math.round((h - last.h) / 360), k = by * RAD / ((d + last.d) / 2);
            turn += by;
            if (Math.abs(k) > Math.abs(sharpest)) sharpest = k;
        }
        last = { h, d };
        metres += d;
    }
    const signed = (x) => Math.max(-WIDE, Math.min(WIDE, Math.round(x))) + 0;
    return [cap(at.length), cap(Math.round(metres), WIDE), signed(turn * 10), signed(sharpest * 1e5)];
}

// Why measure() uses some of these points only: 'map points' without its
// length. Counts and metres, of no point where it is.
const PART = 360 / Math.pow(2, 32);
function refusals(points) {
    const none = (x) => x === undefined || x === null, both = (p, f) => f(p.longitude) || f(p.latitude);
    const n = { missing: 0, odd: 0, refused: 0, unsaid: 0, range: 0, zero: 0, same: 0 };
    let type = -1, digits = -1, last = null;
    points.forEach((p) => {
        const o = obj(p);
        if (o.coordinatesValid === false) n.refused++;
        else if (o.coordinatesValid !== true) n.unsaid++;
        if (both(o, none)) n.missing++;
        else if (!numbers(o)) {
            const bad = Number.isFinite(o.longitude) ? o.latitude : o.longitude;
            n.odd++;
            if (type < 0) type = typeof bad === 'string' ? 1 : typeof bad === 'bigint' ? 2 : 3;
        } else {
            if (!degrees(o)) {
                n.range++;
                digits = Math.max(digits, Math.min(99, Math.floor(Math.log(Math.max(Math.abs(o.longitude), Math.abs(o.latitude))) / Math.LN10 + 1e-9) + 1));
            }
            if (o.longitude === 0 && o.latitude === 0) n.zero++;
            if (last && last.longitude === o.longitude && last.latitude === o.latitude) n.same++;
        }
        last = numbers(o) ? o : null;
    });
    const all = points.filter(numbers), bare = (longitude, latitude) => ({ longitude, latitude }), metres = (line) => measure(line)[1];
    let at = null;
    const steps = all.map((p) => { at = at ? bare(at.longitude + p.longitude, at.latitude + p.latitude) : bare(p.longitude, p.latitude); return at; });
    return [n.missing, n.odd, type, n.refused, n.unsaid, n.range, digits, n.zero, n.same, points.findIndex(usable),
        metres(all.map((p) => bare(p.longitude, p.latitude))), metres(steps), metres(all.map((p) => bare(p.longitude * PART, p.latitude * PART)))];
}

// A record of one source: at once when it says something new, though not
// within CHANGE_MS; every SAME_MS while it arrives; else every IDLE_MS.
const CHANGE_MS = 1000, SAME_MS = 10000, IDLE_MS = 30000;
// One query at a time, for a new first link, ASK_MS apart. Three failures in
// a row end it for this recording: a call without a reply holds the app's
// other calls for its CALL_MS.
// A failure, an answer without a shape and a slow one put the next off.
const ASK_MS = 5000, FAIL_MS = 30000, SLOW_MS = 150, CALL_MS = 350, FAILS = 3, ASK_LINKS = 4, MOST = 500;   // MOST: points looked at of a line
// A cyclic source faster than RATE messages in RATE_MS is dropped.
const RATE = 300, RATE_MS = 10000, OVER = 4;
class Part {
    constructor(which, now) {
        this.which = which;
        this.offer = null;
        this.rate = this.arrivals = 0;
        this.rateAt = now;
        this.values = this.lanes = null;
        this.key = this.sent = null;
        // The route and the map matching as of the last arrival; and what
        // arrived under a route that is over, not recorded yet.
        this.route = this.match = -1;
        this.over = [];
        this.sentAt = -Infinity;
        this.dropped = false;
        this.drop = this.forget = null; // set by the owner; drop ends the subscription
    }
    arrive(now, route, match) {
        if (this.dropped) return false;
        this._close(route);
        this.route = route;
        this.match = match;
        this.arrivals++;
        if (now < this.rateAt || now - this.rateAt >= RATE_MS) { this.rateAt = now; this.rate = 0; }
        if (++this.rate <= RATE) return true;
        this.dropped = true;
        this.values = null;
        if (this.drop) this.drop();
        return false;
    }
    // key: what of the values is news by itself.
    set(values, key) { this.values = values; this.key = key === undefined ? values.join() : key; }
    window() { return { arrivals: this.arrivals, route: this.route, match: this.match, values: this.values, lanes: this.lanes, key: this.key }; }
    // forget: what the owner sums up for it goes too.
    lost() { this.values = this.key = this.lanes = null; if (this.forget) this.forget(); }
    // Another route than the last arrival's: what came until then is a record
    // of its own, and nothing of it is said again.
    _close(route) {
        if (route === this.route) return;
        if (this.arrivals) this.over.push(this.window());
        // Many changes unrecorded: the oldest goes.
        if (this.over.length > OVER) this.over.shift();
        this.arrivals = 0;
        this.lost();
    }
    // What the next record is about: what arrived under a route that is over,
    // else what has since, else that nothing has under the route there is.
    next(route, match) {
        this._close(route);
        return this.over[0] || Object.assign(this.window(), { route }, this.arrivals ? {} : { match });
    }
    took() { if (this.over.length) this.over.shift(); else this.arrivals = 0; }
    due(now, key) {
        if (this.over.length) return true;
        const waited = now - this.sentAt;
        return !(waited >= 0 && waited < (key !== this.sent ? CHANGE_MS : this.arrivals ? SAME_MS : IDLE_MS));
    }
}
// opts: now(), speed(), subs(), route(), call(iface, method, params, ms),
// a promise of the reply, and asked(): the shape is asked for elsewhere
// (roadahead030.js); the last three may be missing. offers: { link, path,
// position, ccp, lanes, sides }, roadrecord030.js Offer; subscription(): its.
class MapRoad {
    constructor(opts, offers, subscription) {
        const now = opts.now();
        this.o = opts;
        this.now = opts.now;
        this.offers = offers;
        this.subscription = subscription;
        this.parts = WHICH.map((_, i) => new Part(i, now));
        [offers.link, offers.path, offers.path, offers.sides, offers.position, offers.position, offers.ccp, offers.lanes, offers.path, offers.path]
            .forEach((offer, i) => { this.parts[i].offer = offer; });
        this.matched = -1;
        this.turn = this.lane = 0;
        // Sums and last values: of one route and one connection only.
        const sums = [[LINK, () => { this.link = { key: null, link: null, changes: 0, links: 0 }; }], [PATH, () => { this.path = { first: null, links: 0, ask: null }; }],
            [CCP, () => { this.ccp = { n: [0, 0, 0, 0, 0], v: [-1, -1, -1, -1, -1, -1] }; }]];
        sums.forEach(([i, clear]) => { clear(); this.parts[i].forget = clear; });
        this.shapes = [];
        this.rings = [];
        this.points = [];        // what some shapes' points were like
        this.asking = this.answered = false;
        this.asked = null;
        this.askAt = -Infinity;
        this.wait = ASK_MS;
        this.fails = 0;
        this.epoch = 0;          // of the path's connection
        this.closed = false;
    }
    _route() { return this.o.route ? this.o.route() : -1; }
    _arrive(p) { return p.arrive(this.now(), this._route(), this.matched); }
    // Is the car on a road of the map. The place itself stays unread.
    match(v) { this.matched = named('match', obj(v).status); }
    currentLink(v) {
        const p = this.parts[LINK];
        if (!this._arrive(p) || !v || typeof v !== 'object') return;
        const m = this.link;
        const what = [flag(v.valid), named('roadClass', v.functionalRoadClass), named('streetType', v.adasStreetType)], key = what.join(), link = linkKey(v.link);
        if (m.key !== null && key !== m.key) m.changes++;
        if (m.link !== null && link !== m.link) m.links++;
        m.key = key;
        m.link = link;
        p.set(what.concat(cap(m.changes), cap(m.links)), key);
    }
    mpp(v) {
        const p = this.parts[PATH];
        if (!this._arrive(p) || !v || typeof v !== 'object') return;
        const m = this.path;
        const main = list(v.mainPathLinks).filter((l) => l && typeof l === 'object'), first = main.length ? linkKey(main[0].linkDescriptor) : null;
        if (m.first !== null && first !== null && first !== m.first) m.links++;
        if (first !== null) m.first = first;
        p.set([cap(main.length), cap(list(v.sidePathLinks).length), main.length ? cap(Math.round(length(main[0])), 999999) : -1,
            cap(Math.round(main.reduce((n, l) => n + length(l), 0)), 999999), main.length ? cap(list(main[0].nextLinks).length) : -1, cap(m.links)],
        (main.length > 0) + '/' + m.links);
        m.ask = main.length ? { key: first, links: main.slice(0, ASK_LINKS), route: p.route } : null;
    }
    // The shape of the links ahead, from the recorder's own turn, never from
    // a signal's handler.
    _ask(now) {
        const want = this.path.ask, route = this._route(), match = this.matched;
        // A path from before the route began or ended says nothing of this one.
        if (want && want.route !== route) { this.path.ask = null; return; }
        if (!want || this.asking || this.closed || !this.o.call || (this.o.asked && this.o.asked()) || this.fails >= FAILS || want.key + '/' + route === this.asked) return;
        if (now >= this.askAt && now - this.askAt < this.wait) return;
        this.asking = true;
        this.asked = want.key + '/' + route;
        this.askAt = now;
        // A single link, as the navigation itself asks, until one had a shape.
        const epoch = this.epoch, links = this.answered ? want.links : want.links.slice(0, 1);
        const done = (reply) => {
            this.asking = false;
            // The recording ended or the source went meanwhile.
            if (epoch !== this.epoch) return;
            this._shape(reply, links, Math.max(0, this.now() - now), this._route() === route ? route : -1, match);
        };
        Promise.resolve().then(() => epoch === this.epoch && this.o.call(IFACE.path, METHOD, {
            linkFilter: links.map((l) => ({ linkDescriptor: l.linkDescriptor, hasRange: false, range: { start: 0, end: 0 }, isPositiveDirection: l.isPositiveDirection === true })),
            attributeFilter: [{ attributeId: SHAPE_ID, liveLayerProductIds: [] }]
        }, CALL_MS)).then(done, () => done(null));
    }
    _shape(reply, asked, took, route, match) {
        const answers = reply && Array.isArray(reply.linksAttributes) ? reply.linksAttributes : null;
        const said = !reply ? 1000 : reply.LinkRequestError === undefined ? (answers ? 0 : 1001) : named('error', reply.LinkRequestError);
        const error = said === 0 && !answers ? 1001 : said;
        const got = (answers || []).slice(0, ASK_LINKS).map((a) => ({ link: linkKey(obj(a).linkDescriptor), values: attribute(obj(a).attributeMap, SHAPE_ID).map((x) => obj(obj(x).value)) }));
        const values = got.reduce((all, a) => all.concat(a.values), []), points = (v) => list(v.coordinateListValue);
        // Measured is the first link asked for, known by its descriptor and
        // not by its place in the answer; the others' points are only counted.
        // Each value of the attribute carries one point of the line (all 48
        // answers of 26 and 27 Dec 2026), so the line is all of them in turn.
        const first = linkKey(asked[0].linkDescriptor), own = got.filter((a) => a.link === first).reduce((all, a) => all.concat(a.values), []);
        const line = [], any = own[0] || values[0];
        for (const v of own) {
            if (line.length >= MOST) break;
            for (const p of points(v).slice(0, MOST - line.length)) line.push(p);
        }
        const kind = any ? KINDS.findIndex((k) => any[k] !== undefined) : -1, all = values.reduce((n, v) => n + points(v).length, 0);
        this.fails = error ? this.fails + 1 : 0;
        const shape = measure(line);
        if (shape[0] < line.length) {
            this.points.push({ arrivals: 1, route, match, values: [line.length, cap(Math.round(length(asked[0])), 999999)].concat(refusals(line)) });
            if (this.points.length > 4) this.points.shift();
        }
        if (shape[0] > 1) this.answered = true;
        this.wait = error || shape[0] < 2 || took > SLOW_MS ? FAIL_MS : ASK_MS;
        this.shapes.push({ arrivals: reply ? 1 : 0, route, match, values: [error, cap(Math.round(took)), asked.length, cap((answers || []).length), cap(values.length), kind, cap(all)]
            .concat(shape, flag(asked[0].isPositiveDirection)) });
        if (this.shapes.length > 4) this.shapes.shift();
    }
    sides(v) {
        const p = this.parts[SIDES];
        if (!this._arrive(p) || !v || typeof v !== 'object') return;
        const all = ['leftLane', 'egoLane', 'rightLane'].map((n) => n + 'LaneTypeInfo');
        const info = all.concat(all.map((n) => n + 'Foresight')).map((n) => obj(v[n])), head = [named('event', v.eventDataQualifier), named('extended', v.extendedQualifier)];
        p.set(info.reduce((row, i) => row.concat(int(i.type, 255), int(i.typeExistenceProbability, 255)), head),
            head.concat(info.map((i) => int(i.type, 255))).join());
    }
    position(v) {
        const p = this.parts[POSITION], edges = this.parts[EDGES];
        if (!this._arrive(p) || !v || typeof v !== 'object') return;
        this._arrive(edges);
        const data = obj(v.lanesData), ego = obj(v.egoLaneData), lanes = list(data.lanes), lines = list(data.laneBoundaries);
        const head = [named('event', v.eventDataQualifier), named('extended', v.extendedQualifier), flag(data.isRightHandTraffic), cap(lanes.length),
            cap(lines.length), int(ego.egoLaneId, 255), int(ego.egoLaneConfidence, 255)];
        const types = lines.slice(0, 12).map((l) => named('line', l));
        // The lane is chosen as the record goes out, so each comes in turn.
        p.lanes = lanes.slice(0, 29);
        p.set(head, head.slice(0, 6).concat(lanes.map((l) => named('lane', obj(l).type))).join());
        while (types.length < 12) types.push(-1);
        edges.set([cap(lines.length)].concat(types));
    }
    _lane(kept) {
        const lanes = kept || [], no = lanes.length ? this.lane++ % lanes.length : -1, l = obj(lanes[no]);
        return no < 0 ? [-1, -1, -1, -1, -1, -1, -1, -1] : [no, named('lane', l.type), named('cross', l.curbSideTraversability), named('cross', l.middleSideTraversability)]
            .concat(['CurbSideStart', 'CurbSideEnd', 'MiddleSideStart', 'MiddleSideEnd'].map((n) => int(l['boundaries' + n + 'Index'], 255)));
    }
    // One of EVENT.ccp's events.
    place(i, v) {
        const p = this.parts[CCP], o = obj(v);
        if (!this._arrive(p) || !v || typeof v !== 'object') return;
        const c = this.ccp;
        c.n[i] = cap(c.n[i] + 1);
        if (i === 0) c.v[0] = int(o.value, 255);
        else if (i === 1) { c.v[1] = int(o.functional, 255); c.v[2] = int(o.administrative, 255); }
        else c.v[i + 1] = flag([o.isUrban, o.isRoundabout, o.isRamp][i - 2]);
        p.set([c.n[0], c.v[0], c.n[1], c.v[1], c.v[2], c.n[2], c.v[3], c.n[3], c.v[4], c.n[4], c.v[5]], c.v.join());
    }
    lanes(v) {
        const p = this.parts[LANES];
        if (!this._arrive(p) || !v || typeof v !== 'object') return;
        const head = [named('event', v.eventDataQualifier), named('extended', v.extendedQualifier)], key = head.slice();
        const row = ['laneLeftNext', 'laneLeft', 'laneEgo', 'laneRight', 'laneRightNext'].reduce((all, n) => {
            const l = obj(v[n]), mask = int(l.invalid_flags, 255), type = named('seen', l.laneType), odds = l.lane_existence_probability;
            const sure = Number.isFinite(odds) && odds >= 0 ? cap(Math.round(odds * 1000), WIDE) : -1;
            const what = mask < 0 || type < 0 ? -1 : mask * 1000 + type;
            // Its probability moves with every message: news once it crosses a half.
            key.push(what, sure >= 500);
            return all.concat(what, sure);
        }, head);
        p.set(row, key.join());
    }
    lost(name) {
        ({ link: [LINK], path: [PATH], position: [POSITION, EDGES], ccp: [CCP], lanes: [LANES], sides: [SIDES] })[name].forEach((i) => this.parts[i].lost());
        if (name === 'path') { this.epoch++; this.asked = null; }
    }
    // The binding's word on one source: [offer, got].
    _state(which) {
        const key = ['link', 'path', 'path', 'sides', 'position', 'position', 'ccp', 'lanes', 'path', 'path'][which], iface = IFACE[key], events = [].concat(EVENT[key]);
        const all = events.map((e) => this.subscription(this.o.subs(), iface, [e])), p = this.parts[which];
        const sub = p.dropped ? 6 : all.includes(5) ? 5 : all.includes(0) ? 0 : all.includes(2) ? 2 : 1;
        const s = list(this.o.subs()).filter((x) => x && x.iface === iface).pop();
        const got = which === LINK || which === PATH ? obj(s && s.got)[events[0]] : 0;
        return [p.offer.state * 10 + sub, got === 1 || got === 2 ? got : 0];
    }
    // The next record that is due, the sources in turn, or null.
    next(now) {
        this._ask(now);
        const ring = this.o.ring && this.o.ring();
        if (ring) this.rings.push({ arrivals: 1, route: this._route(), match: this.matched, values: ring });
        if (this.rings.length > 4) this.rings.shift();
        const speed = this.o.speed ? this.o.speed() : null, route = this._route();
        for (let n = 0; n < this.parts.length; n++) {
            const which = (this.turn + n) % this.parts.length, p = this.parts[which], state = this._state(which), shape = which === SHAPE ? this.shapes : which === POINTS ? this.points : which === RING ? this.rings : null;
            if (shape ? !shape.length : !state[0] && !p.arrivals && !p.over.length) continue;
            const w = shape ? shape[0] : p.next(route, this.matched), key = [state.join(), w.route, w.match, w.key].join('/');
            // The lines only beside a message that had some; the lanes' own
            // record says what is offered.
            if (which === EDGES && !(w.values && w.values[0] > 0)) { p.took(); continue; }
            if (!shape && !p.due(now, key)) continue;
            this.turn = (which + 1) % this.parts.length;
            const own = w.values && which === POSITION ? w.values.concat(this._lane(w.lanes)) : w.values;
            const row = [9, 11, which].concat(state, cap(w.arrivals), w.route, w.match,
                typeof speed === 'number' && Number.isFinite(speed) && speed >= 0 ? cap(Math.round(speed * 100)) : -1, own || WHICH[which].fields.map(() => -1));
            if (shape) shape.shift();
            else { p.took(); p.sent = key; p.sentAt = now; }
            return row.join(',');
        }
        return null;
    }
    close() { this.closed = true; this.epoch++; }
}
module.exports = { MapRoad, WHICH, HEAD, IFACE, EVENT, METHOD, SHAPE_ID, KINDS, measure, refusals, attribute, linkKey, usable, named, RATE, ASK_MS, FAIL_MS, CALL_MS, FAILS };
