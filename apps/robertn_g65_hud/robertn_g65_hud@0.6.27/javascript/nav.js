'use strict';
const Lanes030 = require('./lanes030');
/**
 * Ported from cauliflowermossgrape/idrive7-apps Redline (MIT), directions by its authors
 * (apps/redline/nav.js at 23ead63, with the subscription and query part of apps/redline/navlog.js).
 * HUD Widgets' "nav" widget (hud.js) draws what this file says to show; hud_nav.js draws the picture.
 *
 * The data side: what BMW's guidance service says about the next turn and the lanes, decoded into one small object
 * the HUD draws. Read-only: subscriptions and one query method (GuidanceEventList.queryContent), never a write.
 *
 * Where it comes from (proven by Redline on a G21 with CarPlay / Apple Maps, 2026-11-09; Waze over CarPlay sends the
 * car no turns, checked 2026-11-10; BMW's own navigation and Android Auto not yet seen):
 *   - GuidanceEventList.queryContent (asked here once a second while a route runs and the directions are on):
 *     viewContent[0].eventsInView[], each a union keyed by its kind (intersection, branch, roundabout,
 *     destinationManeuver, ...). The first is the next turn; a second one, when there, is the turn after it.
 *   - Guidance.currentLaneGuiding and ProjectedModeGuiding.currentLaneGuiding (the same rows, ~1 Hz while lanes
 *     apply; rows: [] when none).
 *   - Guidance.conclusiveDart, the same union under .maneuver: BMW's own navigation (CarPlay leaves it empty).
 *   - Whether a route runs: Guidance.guidanceState / guidingProvider, CarPlay's and Android Auto's
 *     projectedGuidanceActive (guidanceState stays INACTIVE during CarPlay routes).
 * The interfaces are the ones jaimeen77's Cluster Redline reads (jaimeen77-cmyk/apps, MPL-2.0); none of its code
 * is used, the decoder is Redline's own, written from the replies a car sent.
 *
 * The object (null when there's nothing to show):
 *   { kind, dir, geom, exit, exitAngle, side, flag, stop, dist: '450', unit: 'm', road, lanes, unreliable, then, t, src }
 *   kind: 'turn' (dir: TurnDirection: STRAIGHT_ON, LEFT, SLIGHT_LEFT, HARD_LEFT, UTURN_LEFT, the right ones, NONE),
 *         'branch' (dir: BranchType: BRANCH_LEFT, FORK_RIGHT, TRIPLE_FORK_STRAIGHT, HIGHWAY_OUT_RIGHT, OVERPASS...),
 *           both with geom: detailedGeometry (ManeuverGeometry: EXIT_RIGHT_TAKE_LEFT, THREE_WAY_FORK_TAKE_CENTER...)
 *           when the car gives one (null for UNDEFINED, the only value seen yet),
 *         'roundabout' (exit: the exit's number, exitAngle as the car gives it, side: the traffic side 'left' / 'right'),
 *         'keep' (dir LEFT / RIGHT: along the main road), 'lanechange' (dir LEFT / RIGHT),
 *         'destination' (dir: LEFT / CENTER / RIGHT / NOT_DIGITIZED; flag false: a stopover, stop its number),
 *         'transport' (dir FERRY / CAR_TRAIN: onto a ferry or a car train),
 *         'follow' (a kind not in the car's catalog: "follow the route")
 *   Not turns, skipped, so they never stand in for the next turn: points of interest, lane rows, traffic, route
 *   segments, tunnels, borders, toll gates, passive manoeuvres (straight through), speed cameras and limits,
 *   dangerous curves, school zones, placeholders (GAP / LOADING_INDICATOR).
 *   dist, unit: as the car formats them ('1' 'km', '450' 'm'); null when it gives none
 *   lanes: { lanes: [{ follow, others: [], hi, info }], rec, markers } or null
 *
 * Safety (all Redline's): a turn older than STALE_MS (3 s) isn't shown; a reply asked before the route ended or
 * changed hands is dropped; no arrow while two phones claim a route; a direction the car's catalog doesn't name is
 * the "follow the route" dot, never a guessed arrow; the event list is asked once a second only while a route runs
 * and the directions are wanted (probe below), with a back-off after failures. view() also works out Redline's
 * "give way to BMW's card" (BMW's own navigation with no readable turn for 15 s); HUD Widgets only logs it (hud.js).
 * Never throws: everything is caught. Street names never go to the log (their length only).
 */


const { roadLine } = require('./roadicons030');

const STALE_MS = 3000;       // maximum age of a requested step, in milliseconds
const NEAR_M = 1000;         // "Near turns": under this ("1 km" is not yet; lanes always)

const UNITS = { KM: 'km', METER: 'm', MILE_UK: 'mi', MILE_US: 'mi', YARD: 'yd', FEET: 'ft' };
const UNIT_M = { km: 1000, m: 1, mi: 1609.344, yd: 0.9144, ft: 0.3048 };

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : typeof v === 'number' && isFinite(v) ? String(v) : null);

/*
 * The enums that decide an arrow, from the car's catalog (navigation.GuidingTypes, CommonTypes.DistanceUnit):
 * index = the number a firmware might send instead of the name. A value that is neither a name nor one of these
 * numbers gives no direction (the "follow the route" dot), never a guessed arrow.
 */
const ENUMS = {
    DangerousCurveDirection: ['LEFT', 'RIGHT', 'LEFT_RIGHT', 'RIGHT_LEFT'],
    TurnDirection: ['NONE', 'STRAIGHT_ON', 'LEFT', 'SLIGHT_LEFT', 'HARD_LEFT', 'RIGHT', 'SLIGHT_RIGHT', 'HARD_RIGHT', 'UTURN_RIGHT', 'UTURN_LEFT'],
    BranchType: [null, 'BRANCH_LEFT', 'BRANCH_RIGHT', 'HIGHWAY_IN_LEFT', 'HIGHWAY_IN_RIGHT', 'HIGHWAY_IN_STRAIGHT', 'HIGHWAY_OUT_LEFT', 'HIGHWAY_OUT_RIGHT',
        'HIGHWAY_OUT_STRAIGHT', 'FORK_LEFT', 'FORK_RIGHT', 'TRIPLE_FORK_LEFT', 'TRIPLE_FORK_RIGHT', 'TRIPLE_FORK_STRAIGHT', 'OVERPASS', 'UNDERPASS'],
    Side: [null, 'LEFT', 'RIGHT'],
    DestinationPosition: [null, 'LEFT', 'CENTER', 'RIGHT', 'NOT_DIGITIZED'],
    MainRoadDirection: ['LEFT', 'RIGHT'],
    VehicleTransportationType: ['FERRY', 'CAR_TRAIN'],
    AdditionalLaneInfo: ['NONE', 'ELLIPSIS', 'BUS', 'HOV', 'SCOOTER', 'BIKE', 'TOLL_ETC', 'TOLL_CASH', 'TOLL_ETC_CASH', 'BLOCKED'],
    GuidingStep: ['GS0', 'GS1', 'GS2', 'GS31', 'GS32'],
    CombinedManeuverType: ['SINGLE', 'FIRST', 'MIDDLE', 'LAST'],
    ManeuverRestriction: ['NONE', 'PEDESTRIAN_ZONE', 'RESTRICTED_AREA'],
    PassiveManeuverType: ['JUNCTION', 'INTERSECTION'],
    LaneMarker: [null, 'SOLID', 'DASHED'],
    DistanceUnit: ['NONE', 'KM', 'MILE_UK', 'MILE_US', 'METER', 'YARD', 'FEET'],
    ProjectedModeGuidingProvider: ['NONE', 'CAR_PLAY', 'ANDROID_AUTO', 'CAR_LIFE', 'OTHER'],
    ManeuverGeometry: [null, 'TWO_WAY_FORK_TAKE_LEFT', 'TWO_WAY_FORK_TAKE_RIGHT', 'THREE_WAY_FORK_TAKE_LEFT', 'THREE_WAY_FORK_TAKE_CENTER',
        'THREE_WAY_FORK_TAKE_RIGHT', 'EXIT_LEFT_TAKE_LEFT', 'EXIT_LEFT_TAKE_RIGHT', 'EXIT_RIGHT_TAKE_LEFT', 'EXIT_RIGHT_TAKE_RIGHT',
        'EXIT_LEFT_TWO_WAY_FORK_TAKE_LEFT_LEFT', 'EXIT_LEFT_TWO_WAY_FORK_TAKE_LEFT_RIGHT', 'EXIT_RIGHT_TWO_WAY_FORK_TAKE_RIGHT_LEFT',
        'EXIT_RIGHT_TWO_WAY_FORK_TAKE_RIGHT_RIGHT', 'TWO_WAY_FORK_OVERPASS_LEFT_TAKE_LEFT', 'TWO_WAY_FORK_OVERPASS_LEFT_TAKE_RIGHT',
        'TWO_WAY_FORK_OVERPASS_RIGHT_TAKE_LEFT', 'TWO_WAY_FORK_OVERPASS_RIGHT_TAKE_RIGHT', 'TWO_WAY_FORK_UNDERPASS_LEFT_TAKE_LEFT',
        'TWO_WAY_FORK_UNDERPASS_LEFT_TAKE_RIGHT', 'TWO_WAY_FORK_UNDERPASS_RIGHT_TAKE_LEFT', 'TWO_WAY_FORK_UNDERPASS_RIGHT_TAKE_RIGHT',
        'TWO_WAY_FORK_OVERPASS_LEFT_UNDERPASS_RIGHT_TAKE_LEFT', 'TWO_WAY_FORK_OVERPASS_LEFT_UNDERPASS_RIGHT_TAKE_RIGHT',
        'TWO_WAY_FORK_UNDERPASS_LEFT_OVERPASS_RIGHT_TAKE_LEFT', 'TWO_WAY_FORK_UNDERPASS_LEFT_OVERPASS_RIGHT_TAKE_RIGHT',
        'THREE_WAY_FORK_OVERPASS_CENTER_TAKE_LEFT', 'THREE_WAY_FORK_OVERPASS_CENTER_TAKE_CENTER', 'THREE_WAY_FORK_OVERPASS_CENTER_TAKE_RIGHT',
        'THREE_WAY_FORK_UNDERPASS_CENTER_TAKE_LEFT', 'THREE_WAY_FORK_UNDERPASS_CENTER_TAKE_CENTER', 'THREE_WAY_FORK_UNDERPASS_CENTER_TAKE_RIGHT'],
};
/** An enum value as its catalog name, or null (not a name or number of that enum). */
function enumOf(type, v) {
    const names = ENUMS[type];
    if (typeof v === 'string') return names.indexOf(v) >= 0 ? v : null;
    if (typeof v === 'number' && v >= 0 && v < names.length && v === Math.floor(v)) return names[v];
    return null;
}

/** The union's kind and its body: { kind, body } for { intersection: {...} } (null / undefined members ignored). */
function unionOf(e) {
    if (!isObj(e)) return null;
    const keys = Object.keys(e).filter((k) => isObj(e[k]));
    if (keys.length !== 1) return null;
    return { kind: keys[0], body: e[keys[0]] };
}

// A 030 Description is a sequence of text, Spacer and DescriptionIcon.
// Preserve route numbers supplied as icon text. A resource handle alone
// cannot be interpreted as a road number or a shield on this display.
// Use only the leading DescriptionIcon. Other BMW resource IDs and
// road names are not route numbers. Preserve the full fallback string.
function shieldOf(b) {
    const els = b && b.description && b.description.elements;
    const first = Array.isArray(els) && els[0];
    const label = first && !first.text && first.icon && first.icon.text;
    if (typeof label !== 'string' || !/^(?:[A-Z]{1,3}[ -]?)?[0-9]{1,4}[A-Z]?$/.test(label) || label.length > 7)
        return null;
    return label;
}
// Only a second explicit road icon can create a second shield.
function secondShield(b) {
    if (!shieldOf(b)) return null;
    const els = b.description.elements;
    const i = els[1] && (els[1].spacer === 'SLASH' || els[1].spacer === 4) ? 2 : 1;
    return shieldOf({description:{elements:[els[i]]}});
}
function roadOf(b) {
    const els = b && b.description && Array.isArray(b.description.elements) ? b.description.elements : [];
    const words = [];
    let slash = false;
    for (const x of els) {
        if (!x || typeof x !== 'object') continue;
        if (x.spacer === 'SLASH' || x.spacer === 4) { slash = true; continue; }
        const text = typeof x.text === 'string' ? x.text : x.icon && x.icon.text;
        if (typeof text !== 'string') continue;
        const word = safeLog(text).trim();
        if (!word) continue;
        if (slash && words.length) words.push('/');
        words.push(word);
        slash = false;
    }
    return words.join(' ');
}

/** Text safe for one log line or the HUD's fonts: no control characters, any space as a plain one. */
function safeLog(t) { return String(t).replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\s\u00a0\u2000-\u200b\u202f\u205f\u3000]+/g, ' ').trim(); }
const FRACTIONS = { '\u00bd': '.5', '\u00bc': '.25', '\u00be': '.75' };
/**
 * formattedDistance as the car gives it: { dist: '450', unit: 'm', uk }; unit NONE (or unknown): no distance.
 * The text made safe: control characters out, odd spaces plain, fractions (\u00bd mi) as decimals, a unit the car
 * put in the text too ("0 m") taken out. uk: UK miles and yards (the "then" gap in yards, not feet).
 */
function distOf(b) {
    const f = b && b.formattedDistance, unitName = f ? enumOf('DistanceUnit', f.unit) : null;
    let d = f ? str(f.distance) : null;
    const u = unitName ? UNITS[unitName] : null;
    if (d !== null) {
        d = safeLog(d).replace(/^(\d*)([\u00bd\u00bc\u00be])/, (x, n, fr) => (n || '0') + FRACTIONS[fr]);
        if (u) d = d.replace(new RegExp('\\s*' + u + '$', 'i'), '').trim();
    }
    if (!d || !u || !/\d/.test(d)) return { dist: null, unit: null, uk: false };
    return { dist: d, unit: u, uk: unitName === 'MILE_UK' || unitName === 'YARD' };
}

/** About how far, in metres, from the car's own text ('0,5' km = 500 m); null if it can't be read. */
function metres(m) {
    if (!m || !m.dist || !m.unit) return null;
    // "1,234" and "1 234" (thousands) are 1234, "1,5" (a decimal comma) is 1.5
    const t = String(m.dist).trim(), v = parseFloat(/^\d{1,3}([, ]\d{3})+$/.test(t) ? t.replace(/[, ]/g, '') : t.replace(',', '.'));
    return isFinite(v) ? v * UNIT_M[m.unit] : null;
}

/*
 * Union members (GuidanceEventUnion, 22 in the car's catalog) that aren't a manoeuvre: skipped. Most aren't asked
 * for (eventQuery's includedTypes), but if one comes it mustn't hide the turn after it.
 */
const SKIP = { pointOfInterest: 1, laneGuiding: 1, trafficEvent: 1, trafficFlowItem: 1, routeSegmentItem: 1, placeholderElement: 1,
    tunnel: 1, border: 1, tollgate: 1, passiveManeuver: 1, speedLimitAssist: 1, speedLimit: 1, speedCamera: 1, speedSectionCamera: 1,
    dangerousCurve: 1, schoolZone: 1 };
/** detailedGeometry when it says something (not UNDEFINED / NONE / missing). */
function geomOf(b) { return enumOf('ManeuverGeometry', b.detailedGeometry); }


/**
 * One route event (an eventsInView item, or conclusiveDart.maneuver) as Redline's object, without t / src / lanes.
 * null for kinds that aren't a manoeuvre (lane rows, points of interest, empty).
 */
function decodeEvent(e) {
    const u = unionOf(e);
    if (!u) return null;
    const b = u.body, d = distOf(b);
    if (SKIP[u.kind]) return null;
    const dtd = b.distanceToDestination;
    const m = { kind: null, dir: null, geom: null, exit: null, exitAngle: null, side: null, flag: null, stop: null, dist: d.dist, unit: d.unit, uk: d.uk, road: roadOf(b), unreliable: b.unreliable === true,
        dtd: Number.isFinite(dtd) && dtd >= 0 && dtd < 0xffffffff ? dtd : null };
    // Observe the actual enums. GS codes are not assumed to be a
    // one-to-one mapping to the donor's ManeuverPhase vocabulary.
    const gs = enumOf('GuidingStep', b.guidingStep);
    const group = enumOf('CombinedManeuverType', b.combinedManeuverType);
    const restriction = enumOf('ManeuverRestriction', b.maneuverRestriction);
    if (gs) m.guidingStep = gs;
    if (group) m.combinedManeuverType = group;
    if (restriction && restriction !== 'NONE') m.maneuverRestriction = restriction;
    const shield = shieldOf(b);
    if (shield) {
        m.shield = shield;
        const second = secondShield(b);
        if (second) m.secondShield = second;
    }
    // The road signs navigation has pictures of (roadicons030.js).
    const line = roadLine(b);
    if (line) m.roadLine = line;
    if (Number.isSafeInteger(b.uid) && b.uid > 0) m.uid = b.uid;
    switch (u.kind) {
    case 'intersection':
        m.kind = 'turn'; m.dir = enumOf('TurnDirection', b.direction) || 'NONE'; m.geom = geomOf(b);
        break;
    case 'branch':
        m.kind = 'branch'; m.dir = enumOf('BranchType', b.branchType) || 'NONE'; m.geom = geomOf(b);
        break;
    case 'roundabout': {
        m.kind = 'roundabout';
        const n = b.exitNumber, a = b.exitAngle;
        // UInt8 / UInt16 in the catalog: 255 / 65535-like values are "unknown", not exit 255 or a 15 degree angle
        m.exit = Number.isInteger(n) && n > 0 && n < 100 ? Math.round(n) : null;
        m.exitAngle = Number.isInteger(a) && a >= -360 && a <= 360 ? ((a % 360) + 360) % 360 : null;
        // driveDirection: the traffic side (LEFT: drive on the left, clockwise roundabouts; seen: LEFT on the drive, in
        // Australia, with a lane for right turns and U-turns). exitAngle: degrees clockwise from straight on (hud-nav.js)
        // Without a known traffic side, show the numbered ring only.
        const side = enumOf('Side', b.driveDirection);
        m.side = side === 'RIGHT' ? 'right' : side === 'LEFT' ? 'left' : null;
        if (!m.side) m.exitAngle = null;
        break;
    }
    case 'alongMainRoad':
        m.kind = 'keep'; m.dir = enumOf('MainRoadDirection', b.mainRoadDirection) || 'NONE';
        break;
    case 'laneChange':
        m.kind = 'lanechange'; m.dir = enumOf('Side', b.changeSide) || 'NONE';
        break;
    case 'destinationManeuver':
        m.kind = 'destination'; m.dir = enumOf('DestinationPosition', b.position) || 'CENTER';
        // a stopover on the way: isCheckeredFlag false (the drive's destination: true)
        m.flag = b.isCheckeredFlag !== false;
        m.stop = isFinite(Number(b.stopOverNumber)) && Number(b.stopOverNumber) > 0 ? Math.round(Number(b.stopOverNumber)) : null;
        break;
    case 'vehicleTransportation':
        m.dir = enumOf('VehicleTransportationType', b.type);
        if (!m.dir) return null;
        m.kind = 'transport';
        break;
    default:
        // a kind newer than the catalog: shown as "follow the route" (a dot) if it has a distance, logged by kind
        if (!b.formattedDistance) return null;
        m.kind = 'follow'; m.dir = u.kind;
    }
    return m;
}

/**
 * A queryContent reply: { ok, error, events: [decoded...], raw: number of events }. ok false: an error reply or no
 * view (the turn isn't known; not the same as "no turns ahead").
 */
function decodeEvents(reply) {
    const out = { ok: false, error: null, events: [], raw: 0, uids: [] };
    if (!isObj(reply)) { out.error = 'no reply'; return out; }
    const err = reply.GuidanceEventListError;
    if (err !== undefined && err !== 'NO_ERROR' && err !== 0) { out.error = String(err); return out; }
    const v = Array.isArray(reply.viewContent) ? reply.viewContent[0] : null;
    const evs = v && Array.isArray(v.eventsInView) ? v.eventsInView : null;
    if (!evs) { out.error = 'no view'; return out; }
    out.ok = true; out.raw = evs.length;
    evs.forEach((e) => {
        const body = e && isObj(e.maneuver) ? e.maneuver : e, m = decodeEvent(body);
        if (!m) return;
        // each event's uid (CarPlay numbers its turns 1, 2, 3...: an older turn has a smaller one), null without
        const u = unionOf(body), uid = u && u.body ? Number(u.body.uid) : NaN;
        out.events.push(m); out.uids.push(isFinite(uid) ? uid : null);
    });
    return out;
}

/** The kinds in a reply (the union keys), for the log. */
function kindsOf(reply) {
    const v = isObj(reply) && Array.isArray(reply.viewContent) ? reply.viewContent[0] : null;
    const evs = v && Array.isArray(v.eventsInView) ? v.eventsInView : [];
    return evs.map((e) => { const u = unionOf(e && isObj(e.maneuver) ? e.maneuver : e); return u ? u.kind : '?'; });
}

/** Guidance.conclusiveDart: its manoeuvre, or null (CarPlay leaves it at an empty pointOfInterest). */
function decodeDart(v) {
    return isObj(v) && isObj(v.maneuver) ? decodeEvent(v.maneuver) : null;
}

/**
 * currentLaneGuiding: { lanes: [{ follow, others, hi, info }], rec, markers } for the first row, or null (no rows).
 *   follow: the arrow to take in that lane (NONE: none, the lane isn't for this route), others: its other arrows,
 *   hi: highlighted (a lane to be in), info: additionalLaneInfo (NONE, bus, HOV...), rec: the recommended lane's
 *   index, markers: the lines between lanes (DASHED / SOLID), one more than lanes.
 */
function decodeLanes(v) {
    const first = decodeRow(isObj(v) && Array.isArray(v.rows) ? v.rows[0] : null);
    // rows[1]: the following junction. Kept only when it is valid on its
    // own; it never stands in for a missing or rejected first row.
    const second = first && decodeRow(v.rows[1]);
    if (second) first.next = second;
    return first;
}
function decodeRow(row) {
    if (!isObj(row) || row.unreliable || !Array.isArray(row.lanes) ||
        row.lanes.length < 2 || row.lanes.length > 16) return null;
    // Keep the entire row for the seven-lane window, including muted arrows.
    const lanes = row.lanes.slice(0, 16).map((l) => {
        l = isObj(l) ? l : {};
        // the arrows to take: directionsToFollow (a lane can be for straight on and right), else directionToFollow
        const list = (a) => (Array.isArray(a) ? a : []).map((x) => enumOf('TurnDirection', x)).filter((s) => s && s !== 'NONE');
        let follows = list(l.directionsToFollow);
        const one = enumOf('TurnDirection', l.directionToFollow) || 'NONE';
        if (one !== 'NONE' && follows.indexOf(one) < 0) follows = [one].concat(follows);
        const others = list(l.otherDirections).filter((s) => follows.indexOf(s) < 0);
        return { follow: follows[0] || 'NONE', follows: follows, others: others, hi: l.isHighlighted === true, info: enumOf('AdditionalLaneInfo', l.additionalLaneInfo) || 'NONE' };
    });
    // A recommendation must come from the sender, never from the lane
    // index. Skip the whole row if a missing lane would change its meaning.
    if (!lanes.some((l) => l.hi) || lanes.some((l) =>
        (l.hi && (!l.follows.length || l.info === 'BLOCKED' || l.info === 'ELLIPSIS')) ||
        (!l.follows.length && !l.others.length && l.info !== 'ELLIPSIS' && l.info !== 'BLOCKED'))) return null;
    const rec = row.recommendedCarPositionLaneIndex;
    return {
        lanes: lanes,
        rec: Number.isInteger(rec) && rec >= 0 && rec < lanes.length ? rec : null,
        markers: Array.isArray(row.laneMarkers) ? row.laneMarkers.map((x) => enumOf('LaneMarker', x)) : [],
    };
}

/** A route for certain: BMW's guidance active, or the phone's (CarPlay / Android Auto) guiding. */
function routeSure(r) { return r.state === 'ACTIVE' || r.state === 2 || r.carplay === true || r.aa === true; }
/**
 * Two phones and no telling whose turns these are: both say they're guiding, or BMW names one as the provider while
 * the other says it's guiding (the check jaimeen77's Cluster Redline makes: "navigation_provider_mismatch").
 * No arrow then (it could be the other phone's route), and no giving way either: the tach stays.
 */
function phonesMismatch(r) {
    if (r.carplay === true && r.aa === true) return true;
    return (r.provider === 'CAR_PLAY' && r.aa === true && r.carplay !== true) || (r.provider === 'ANDROID_AUTO' && r.carplay === true && r.aa !== true);
}
/** True while some navigation runs: BMW's own, or the phone's (CarPlay / Android Auto). */
function routingOf(r) {
    return r.state === 'ACTIVE' || r.state === 2 || r.carplay === true || r.aa === true ||
        (r.provider !== null && r.provider !== undefined && r.provider !== 'NONE' && r.provider !== 0);
}

/*
 * "Then": the turn after the next. CarPlay sends a second turn only when Apple Maps shows its own "Then" (the
 * 2026-11-09 drive), with no distance (unit NONE, rawDistance a fixed 500, the same distance to the destination).
 * BMW's own navigation lists every turn with a distance. Both are shown, as SlopeHud's second panel is, however far
 * apart (thenOf). The 2026-11-09 drive also showed CarPlay, for one reply just after a turn, listing the turn just
 * made after the new one (07:27:33). Its uid is older (smaller) than the new turn's: dropped (staleThen). A "then"
 * after a straight on may be far away (07:27:35: a motorway exit 5.1 km on); it now shows as the second panel.
 */
const STRAIGHT_DEG = 30;     // a roundabout exit within this of straight on counts as straight on
/** Whether m goes straight on (no turn to make: its "then", with no gap, may be far away). */
function straightOn(m) {
    if (!m) return false;
    if (m.kind === 'turn') return m.dir === 'STRAIGHT_ON';
    if (m.kind === 'roundabout' && typeof m.exitAngle === 'number') return Math.min(m.exitAngle, 360 - m.exitAngle) <= STRAIGHT_DEG;
    return false;
}
/** Whether the second event is older than the first (the turn just made, still listed): uids from decodeEvents. */
function staleThen(uids) {
    return !!uids && typeof uids[0] === 'number' && typeof uids[1] === 'number' && uids[1] < uids[0];
}
/*
 * The second panel. SlopeHud shows the second manoeuvre whenever the list
 * has two, however far apart, at 0.75 scale. Only a turn listed twice, an
 * unreliable or unknown one, and (staleThen) the turn just made are
 * dropped. The gap is printed whenever it is measured from the distances
 * to the destination.
 */
/** The second manoeuvre after a: { kind, dir, ..., gap: metres between them or null }, or null. */
function thenOf(a, b) {
    if (!a || !b || b.kind === 'follow' || b.unreliable) return null;
    const same = [a.kind, a.dir, a.geom, a.exit, a.road].join('|') === [b.kind, b.dir, b.geom, b.exit, b.road].join('|');
    // how far apart: shown only from the distances to the destination (exact); the turns' own texts are rounded
    // (300 m / 1.1 km), good enough to decide, not to print
    let gap = null, shown = false;
    if (a.dtd !== null && b.dtd !== null && a.dtd - b.dtd > 0) { gap = a.dtd - b.dtd; shown = true; }
    else if (metres(a) !== null && metres(b) !== null && metres(b) >= metres(a)) gap = metres(b) - metres(a);
    if (same && (gap === null || gap <= 0)) return null;           // the same turn listed twice
    return Object.assign({}, b, { gap: shown ? gap : null });
}

/** One short log line for a manoeuvre, without the street (its length only). */
function describe(m) {
    if (!m) return 'none';
    const kindOf = (x) => (x.kind === 'roundabout' ? 'roundabout exit ' + (x.exit || '?') + (x.exitAngle !== null && x.exitAngle !== undefined ? ' at ' + x.exitAngle : '') + ' (' + x.side + ')'
        : x.kind + ' ' + x.dir + (x.geom ? ' ' + x.geom : '') + (x.kind === 'destination' && x.flag === false ? ' stopover ' + (x.stop || '?') : ''));
    const what = kindOf(m);
    return what + ' ' + (m.dist ? safeLog(m.dist) + ' ' + m.unit : '-') + (m.road ? ' <' + m.road.length + ' chars>' : '') +
        (m.lanes ? ' lanes ' + m.lanes.lanes.map((l) => (l.hi ? '*' : '') + l.follow).join(',') : '') + (m.unreliable ? ' unreliable' : '') +
        (m.then ? ' then ' + kindOf(m.then) + (m.then.gap !== null ? ' after ' + Math.round(m.then.gap) + ' m' : '') : '');
}

/*
 * A confirmed BMW route may start before its first readable turn. Yield
 * while it remains unreadable, even if the event list keeps answering.
 * A usable step resumes eligibility on this route. The renderer still
 * waits for the cluster to release its own pop-up before showing ours.
 */
const GIVE_WAY_MS = 15000;
// SlopeHud keeps the high-guiding state this long into a recalculation
// (delayHiding), then hides it.
const RECALC_MS = 3000;
// "Working out the route" stands in for BMW's own route panel this long at
// most: a route that never names a manoeuvre is BMW's to explain.
const CALC_MS = 60000;
const BACK_MS = 60000;
/** A clock that never jumps (the head unit's time is set from GPS, backwards or forwards): ms. */
function mono() { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; }

/**
 * The state behind the HUD's directions: fed the values as they come (with the time), asked for what to show.
 * now is a parameter everywhere so the tests can drive the clock.
 */
function Tracker() {
    const route = { state: null, provider: null, carplay: null, aa: null, since: null, sureSince: -Infinity, resetAt: -Infinity, sureSeen: false, recalcSince: null, calcSince: null };
    let turn = null, turnAt = 0, dart = null, dartAt = 0, lastErr = null;
    const lanes = new Lanes030();
    // the last readable turn (giving way counts from it), the last reply of any kind, the current turn's identity
    let lastTurnAt = -Infinity, lastDataAt = -Infinity, turnKey = '';
    // A pause in HUD requests resets the grace period.
    let gaveWay = false, lastViewAt = -Infinity, resumedAt = -Infinity;
    // Sources that have delivered at least one manoeuvre this drive.
    const readable = {};
    // a phone left named as the provider after its route was cancelled, on a car that sends the phones' "guiding"
    // flags (sureSeen) with that flag off: it's BMW's own route now, not the phone's (2026-11-10 review: BMW's nav
    // started after a cancelled CarPlay route counted as CarPlay, read this drive, so Redline never gave way to it)
    const phoneOff = (p) => (p === 'CAR_PLAY' && route.carplay === false) || (p === 'ANDROID_AUTO' && route.aa === false);
    const guide = () => {
        if (route.carplay) return 'CAR_PLAY';
        if (route.aa) return 'ANDROID_AUTO';
        const p = route.provider && route.provider !== 'NONE' && route.provider !== 0 ? String(route.provider) : 'BMW';
        return phoneOff(p) ? 'BMW' : p;
    };
    // When BMW gives us a step ID a change of spelling is a relabel.
    // Without one, discard ambiguous old lane recommendations on a new street.
    const keyOf = (m) => (m ? [m.kind, m.dir, m.geom, m.exit, m.exitAngle, m.uid || m.road].join('|') : '');
    // A lapsed step keeps its lane row through one empty reply only, and at
    // most LAPSE_MS (the 2 s display hold plus one poll).
    const LAPSE_MS = 2500;
    let stepUid = null, keyAt = -Infinity, lapsedKey = '', lapsedAt = -Infinity;
    const seen = (m, now, uid) => {
        if (!m) return;
        readable[guide()] = true;
        const k = keyOf(m);
        const id = Number.isSafeInteger(uid) && uid > 0 ? uid : null;
        const changed = stepUid !== null && id !== null && id !== stepUid;
        const before = keyAt;
        stepUid = id;
        lastTurnAt = now;
        if (turnKey === '' && lapsedKey !== '') {
            // One empty reply: the same step keeps its row.
            // After LAPSE_MS nothing from before the gap is trusted, not
            // even a row held for the next junction: keep only recent rows.
            if (!(now - lapsedAt <= LAPSE_MS)) lanes.clearBefore(Math.max(lapsedAt, now - LAPSE_MS), false);
            else if (k !== lapsedKey) lanes.clearBefore(now);
            lapsedKey = '';
        }
        keyAt = now;
        if (k === turnKey && !changed) return;
        // Lane notifications have no manoeuvre ID. A new confirmed
        // junction cannot reuse a row received for the preceding one.
        // A row that arrived after the last reply still naming the old
        // junction is the phone's row for the new one (polled at 1 Hz).
        if (turnKey !== '') lanes.clearBefore(before);
        turnKey = k;
    };
    /** Showing needs a route: once CarPlay / Android Auto / BMW said for certain, that; else the provider will do. */
    const routing = () => (route.sureSeen ? routeSure(route) : routingOf(route));
    let epoch = 0, currentRoad = '', currentShield = null, currentSecond = null, currentLine = null;
    const reset = (now) => { epoch++; currentRoad = ''; currentShield = currentSecond = currentLine = null; turn = null; dart = null; lanes.reset(); turnKey = ''; lapsedKey = ''; lapsedAt = -Infinity; keyAt = -Infinity; stepUid = null; route.resetAt = now; };
    const self = {
        nativeRoute: () => routing() && guide() === 'BMW',
        /** For the road recording: 0 no route, 1 BMW's, 2 a phone's, 3 BMW works one out, -1 nothing heard yet. */
        route: () => (route.state === null && route.provider === null && route.carplay === null && route.aa === null ? -1 :
            routing() ? (guide() === 'BMW' ? 1 : 2) : route.state === 1 || route.state === 'CALCULATING_ROUTE' ? 3 : 0),
        session: () => epoch + '/' + routing(),
        /** A field of one of the sources (navlog.js's names): guidance / phone / carplay / androidauto; 'available'. */
        field(src, name, v, now) {
            const was = routing(), wasSure = routeSure(route), oldProvider = route.provider;
            const oldGuide = guide(), conflict = phonesMismatch(route);
            if (name === 'available') {
                // a source gone: its route flags with it (the car may not send "not guiding" first)
                if (v !== false) return;
                if (src === 'phone' && (guide() === 'CAR_PLAY' || guide() === 'ANDROID_AUTO')) {
                    lanes.clear();
                    currentRoad = ''; currentShield = currentSecond = currentLine = null;
                    turn = null;
                    route.resetAt = now;
                }
                if (src === 'carplay') { route.carplay = null; reset(now); }
                else if (src === 'androidauto') { route.aa = null; reset(now); }
                else if (src === 'guidance') { route.state = null; route.provider = null; route.recalcSince = route.calcSince = null; reset(now); }
            } else if (src === 'guidance' && name === 'guidanceState') {
                // ACTIVE then CALCULATING_ROUTE on BMW's own route: a
                // recalculation, not a new route. Never for a phone route.
                const calculating = v === 1 || v === 'CALCULATING_ROUTE';
                // Said while a phone owns the route, it is not about BMW's.
                if (!calculating || guide() !== 'BMW' || conflict) route.calcSince = null;
                else if (route.calcSince === null) route.calcSince = now;
                if (!calculating) route.recalcSince = null;
                else if (routeSure(route) && guide() === 'BMW' && route.recalcSince === null) route.recalcSince = now;
                route.state = v;
            }
            // by name or number (the catalog's ProjectedModeGuidingProvider); something else kept as it came
            else if (src === 'guidance' && name === 'guidingProvider') route.provider = v === null || v === undefined ? null : enumOf('ProjectedModeGuidingProvider', v) || String(v);
            else if (name === 'projectedGuidanceActive') route[src === 'carplay' ? 'carplay' : 'aa'] = v === true;
            else if (name === 'conclusiveDart') {
                // A BMW dart can remain active long after a phone took the
                // route. It cannot refresh or replace a missing phone step.
                if (guide() === 'BMW') { dart = decodeDart(v); dartAt = now; seen(dart, now, dart && dart.uid); }
            } else if (name === 'currentRoad' && src === 'phone') {
                if (guide() === 'CAR_PLAY' || guide() === 'ANDROID_AUTO') {
                    currentRoad = roadOf({ description: v });
                    currentShield = shieldOf({ description: v });
                    currentSecond = secondShield({ description: v });
                    currentLine = roadLine({ description: v });
                }
            } else if (name === 'currentLaneGuiding') {
                if (!routing() || phonesMismatch(route)) return;
                lanes.update(src, v, decodeLanes(v), guide() === 'CAR_PLAY' || guide() === 'ANDROID_AUTO', now);
            }
            if (routeSure(route)) route.sureSeen = true;
            // the phone named as the provider says it isn't guiding (CarPlay can stay the provider after a cancel,
            // also when Redline starts after it): its flag counts from now on, the provider alone no longer does
            if (name === 'projectedGuidanceActive' && v === false && route.provider === (src === 'carplay' ? 'CAR_PLAY' : 'ANDROID_AUTO')) route.sureSeen = true;
            // giving way counts from when the route became certain, not from the provider (it may be set long before)
            if (routeSure(route) && !wasSure) route.sureSince = now;
            const is = routing();
            if (is && !was) route.since = now;
            // the route ended (or stopped being certain: the provider may stay CAR_PLAY after a cancel) or changed
            // hands: nothing old comes back, nor a reply asked for before it; giving way is over
            // Any change of the route's owner ends a recalculation hold for
            // good: only BMW's own ACTIVE to CALCULATING_ROUTE starts one.
            if (route.provider !== oldProvider || oldGuide !== guide() || conflict !== phonesMismatch(route) ||
                (name === 'projectedGuidanceActive' && v === true) ||
                (name === 'available' && (src === 'carplay' || src === 'androidauto' || src === 'phone')))
                route.recalcSince = route.calcSince = null;
            if ((was && !is) || (wasSure && !routeSure(route)) || route.provider !== oldProvider ||
                oldGuide !== guide() || conflict !== phonesMismatch(route)) {
                reset(now);
                // (sureSeen stays: a car that sends "guiding" flags always does, so the provider alone never counts again)
                if (!is) { route.since = null; gaveWay = false; }
                // another provider took the route (BMW to the phone, or back): its turns may be readable, so giving
                // way starts over and counts from now
                else if (route.provider !== oldProvider) { gaveWay = false; route.sureSince = now; }
            }
        },
        /**
         * A queryContent reply; askedAt: when it was asked. One asked before the route ended or changed hands
         * (a 900 ms query in flight) is dropped: it would put the old route's arrow back.
         */
        events(reply, now, askedAt) {
            if (typeof askedAt === 'number' && askedAt <= route.resetAt) return { ok: false, error: 'from before the route changed', events: [], raw: 0, stale: true };
            const r = decodeEvents(reply);
            if (!r.ok) { lastErr = r.error; return r; }
            lastErr = null; lastDataAt = now;
            turn = r.events[0] ? Object.assign({}, r.events[0], { then: staleThen(r.uids) ? null : thenOf(r.events[0], r.events[1]) }) : null; turnAt = now;
            // Keep the advertised successor even when it is too far for
            // the companion arrow. A UID jump alone may be a reroute.
            const next = r.events[1];
            if (turn && turn.uid && next && next.uid > turn.uid && !next.unreliable && next.kind !== 'follow')
                turn.successor = { uid:next.uid, kind:next.kind, dir:next.dir };
            // Without a step no row is shown. Decide when the next one comes.
            if (!turn && !dart && turnKey) { lapsedKey = turnKey; lapsedAt = now; turnKey = ''; stepUid = null; }
            else if (!turn && !dart && lapsedKey) { lanes.clear(); lapsedKey = ''; }   // a second empty reply
            seen(turn, now, r.uids[0]);
            return r;
        },
        /** The query failed (timeout, refused): the old turn just goes stale. */
        failed(err) { lastErr = String(err); },
        routing: routing,
        /**
         * BMW's own route is being recalculated: since when, or null. At
         * most RECALC_MS, and only while no phone claims the route.
         */
        recalculating(now) {
            const s = route.recalcSince;
            if (s === null || guide() !== 'BMW' || phonesMismatch(route) || !(now >= s && now - s < RECALC_MS)) return null;
            return { since: s, epoch };
        },
        /**
         * A route is being worked out: since when, or null. BMW says so
         * itself (CALCULATING_ROUTE), or a route is confirmed (BMW's own
         * or a phone's) and has named no step since it began. At most
         * CALC_MS, and never once the HUD has given way.
         */
        calculating(now) {
            if (gaveWay || phonesMismatch(route)) return null;
            const began = Math.max(route.sureSince, route.resetAt);
            // calcSince goes with any change of the route's owner (field()):
            // after a phone's route only a new word from BMW counts.
            const s = route.calcSince !== null && guide() === 'BMW' ? route.calcSince :
                routeSure(route) && lastTurnAt < began ? began : null;
            return s !== null && now >= s && now - s < CALC_MS ? { since: s, epoch } : null;
        },
        /** The next turn, with its lanes, or null. Phone turns first, then BMW's own. */
        current(now) {
            // BMW's own turn is only sent when it changes (standing at the lights it doesn't): fresh while its
            // guidance is active
            const dartOk = guide() === 'BMW' && dart && (now - dartAt <= STALE_MS || route.state === 'ACTIVE' || route.state === 2);
            let m = turn && now - turnAt <= STALE_MS ? turn : dartOk ? dart : null;
            if (!m) return null;
            // lanes stay with their turn (the car may send them only when they change); rows: [], the route ending or
            // a new turn clear them
            const native = guide() === 'BMW' && !phonesMismatch(route);
            m = Object.assign({}, m, { lanes: lanes.select(m, now, native), native, t: m === turn ? turnAt : dartAt, src: m === turn ? 'events' : 'dart' });
            // A projected pair needs ordered step IDs: the phone may list
            // the step just taken after the new one.
            if (guide() === 'CAR_PLAY' || guide() === 'ANDROID_AUTO') {
                m.projected = true;
                const pair = m.then;
                if (!pair || !m.uid || !(pair.uid > m.uid) || pair.unreliable) m.then = null;
                // NavigationStateExtensions.comingRoadName: GS2 begins at
                // 3000 m. Cue.alternateText is the event description: with
                // CarPlay both are the phone's maneuverDescription, and one
                // that is empty stays so near the turn. What Android Auto
                // gives is not known. Only the displayed distance is known.
                const range = metres(m);
                if (range !== null && (range > 3000 || (!m.road && guide() !== 'CAR_PLAY'))) {
                    m.road = currentRoad;
                    m.shield = currentShield;
                    m.secondShield = currentSecond;
                    m.roadLine = currentLine;
                }
            }
            return m;
        },
        /**
         * What the HUD does: { show: object | null, giveWay }. mode: 'off' | 'route' | 'near'.
         * giveWay: waiting for the first usable BMW instruction.
         */
        view(mode, now) {
            // asked again after a pause (the HUD or its directions were off, Comfort hid it): the count starts again
            if (now - lastViewAt > 2000) resumedAt = now;
            lastViewAt = now;
            if (mode === 'off') return { show: null, giveWay: false };
            if (!routing()) { gaveWay = false; return { show: null, giveWay: false }; }
            if (phonesMismatch(route)) return { show: null, giveWay: false, mismatch: true };
            const m = self.current(now);
            if (gaveWay && m && !m.unreliable && m.kind !== 'follow') gaveWay = false;
            if (gaveWay) {
                // A flag left on by a disconnected source must also expire.
                if (now - Math.max(lastDataAt, route.sureSince, resumedAt) < BACK_MS) return { show: null, giveWay: true };
                gaveWay = false; resumedAt = now;
            }
            if (!m) {
                // A projected route and the native card use the same phone steps.
                const g = guide();
                if (g !== 'CAR_PLAY' && g !== 'ANDROID_AUTO' && routeSure(route) && !readable[g] && now - Math.max(route.sureSince, lastTurnAt, resumedAt) >= GIVE_WAY_MS) gaveWay = true;
                return { show: null, giveWay: gaveWay };
            }
            if (mode === 'near') {
                const d = metres(m);
                if (!m.lanes && (d === null || d >= NEAR_M)) return { show: null, giveWay: false };
            }
            m.routeEpoch = epoch;
            return { show: m, giveWay: false };
        },
        laneStatus: () => lanes.report(),
        error: () => lastErr,
    };
    return self;
}

/*
 * The probe (from Redline's navlog.js, without its log file): the subscriptions, passive, and the event list asked
 * while a route runs.
 */
const SOURCES = [
    { name: 'guidance', iface: 'de.bmw.infotainment.navigation.guiding.Guidance', inst: 'Main_Instance',
        fields: ['guidanceState', 'guidingProvider', 'conclusiveDart', 'currentLaneGuiding', 'speedLimitWarningsEnabled'] },
    // where CarPlay / Android Auto hand BMW their lanes (read only; the car's catalog has a getter and a notifier)
    { name: 'phone', iface: 'de.bmw.infotainment.navigation.projectedmodeguiding.ProjectedModeGuiding', inst: 'Main_Instance',
        fields: ['currentLaneGuiding', 'currentRoad'] },
    { name: 'carplay', iface: 'de.bmw.infotainment.a4a.carplay.CarPlayManager', inst: 'CarPlayManagerInst1',
        fields: ['projectedGuidanceActive'] },
    { name: 'androidauto', iface: 'de.bmw.infotainment.sdi.aap.androidautoprojectedmanager.AndroidAutoProjectedManager', inst: 'AndroidAutoProjectedManagerInst1',
        fields: ['projectedGuidanceActive'] },
];
/*
 * Phone navigation: CarPlay hands BMW its turns (ProjectedModeGuiding.updateEventsOnRoute) and they don't reach
 * Guidance.conclusiveDart (Redline's 2026-11-09 drive: provider CAR_PLAY, conclusiveDart still empty). BMW lists them
 * in GuidanceEventList, read with queryContent: the events from the car's position on, turns and lanes included.
 */
const EVENT_LIST = { iface: 'de.bmw.infotainment.navigation.guiding.GuidanceEventList', inst: 'Main_Instance', method: 'queryContent' };
// once a second: a turn shows for STALE_MS after its last reply. One failed call is tried again on the next tick;
// two in a row wait CALL_BACKOFF_MS; FAILS_RECONNECT in a row drop the connection, made again after PROXY_RETRY_MS
// (a provider gone for good holds the shared native queue)
const QUERY_MS = 1000, PROXY_RETRY_MS = 30000, CALL_BACKOFF_MS = 2000, FAILS_RECONNECT = 5;
/** The request: one view from the car's position (CCP), six events, turns, lanes, keep-left/right and destinations. */
function eventQuery() {
    return { viewConfigs: [{
        viewport: { startPoint: { anchorPoint: { standardReferencePoint: 'CCP' }, offsets: [] }, maxElementCount: 6, endPoints: [],
            includedTypes: ['INCLUDE_ACTIVE_MANEUVERS', 'INCLUDE_LANE_GUIDINGS', 'INCLUDE_ALONG_MAIN_ROAD', 'INCLUDE_DESTINATIONS'] },
        options: [], minimumUpdateIntervalMs: 1000, segmentItemRasterLength: 100,
    }] };
}

// Only the two typed camera panels from the BMW service count. The sourceId
// union identifies a record, not the phone/BMW route provider. Neither the
// current speed limit nor distanceToDestination is a distance to a camera.
function cameraQuery() {
    const query = eventQuery();
    query.viewConfigs[0].viewport.includedTypes = ['INCLUDE_SPEED_CAMERA'];
    return query;
}

// Diagnostics only (draws nothing): once per route, one camera query
// also asks for unreliable events (GuidanceEventListConfigFlag
// ENABLE_UNRELIABLE = 4) and for alerts (filter INCLUDE_ALERTS = 16,
// which has no GuidanceEventUnion member on 030). The panel still
// filters unreliable cameras on our side.
function probeQuery(alerts) {
    const query = cameraQuery();
    query.viewConfigs[0].options = ['ENABLE_UNRELIABLE'];
    if (alerts) query.viewConfigs[0].viewport.includedTypes.push('INCLUDE_ALERTS');
    return query;
}
// Asked once as BMW content comes up on the HUD (projection.js popup()),
// for the log alone: the speed camera BMW showed on 25 Dec 2026, 17:09, was
// in no answer to the regular query, which leaves out what BMW calls
// unreliable. Nothing tells what that content is about (a camera, a call,
// a list), so none of this is ever drawn.
function popupQuery() {
    const query = cameraQuery();
    query.viewConfigs[0].options = ['ENABLE_UNRELIABLE'];
    query.viewConfigs[0].viewport.includedTypes.push('INCLUDE_SPEED_LIMIT_ASSIST', 'INCLUDE_TRAFFIC_EVENTS', 'INCLUDE_ALERTS');
    return query;
}
// What such a query found, in numbers for the log: [error (0 none, 1 no
// reply, 2 refused), events, cameras, section cameras, unreliable ones,
// speed limit assist, traffic events, others, metres to the nearest
// camera or -1].
function popupFound(reply) {
    const events = replyEvents(reply), n = [0, 0, 0, 0, 0, 0, 0, 0, -1];
    if (!events) { n[0] = reply ? 2 : 1; return n; }
    n[1] = Math.min(99, events.length);
    for (const e of events.slice(0, 99)) {
        const u = unionOf(e), i = u ? ['speedCamera', 'speedSectionCamera', '', 'speedLimitAssist', 'trafficEvent'].indexOf(u.kind) : -1;
        n[i < 0 ? 7 : i + 2]++;
        if (u && u.body && u.body.unreliable === true) n[4]++;
        const d = i === 0 || i === 1 ? metres(distOf(u.body)) : null;
        if (Number.isFinite(d) && d >= 0 && (n[8] < 0 || d < n[8])) n[8] = Math.min(99999, Math.round(d));
    }
    return n;
}
// The events of every view in a reply, or null for an error or a
// malformed reply.
function replyEvents(reply) {
    const err = reply && reply.GuidanceEventListError;
    if ((err !== 'NO_ERROR' && err !== 0) || !Array.isArray(reply.viewContent)) return null;
    const out = [];
    for (const view of reply.viewContent)
        if (view && Array.isArray(view.eventsInView)) for (const e of view.eventsInView) out.push(e);
    return out;
}
// One line for a probe reply: element count and kinds, unreliable and
// usable cameras (after our filter). Never a street or a position.
function describeProbe(reply) {
    const events = replyEvents(reply);
    if (!events) return 'error ' + safeLog(reply ? reply.GuidanceEventListError : 'no reply');
    const kinds = {};
    let unreliable = 0, shown = 0;
    for (const e of events) {
        const u = unionOf(e), kind = u ? u.kind : 'unknown';
        kinds[kind] = (kinds[kind] || 0) + 1;
        if (u && u.body && u.body.unreliable === true) unreliable++;
    }
    const camera = cameraPanel(reply);
    if (camera.panel) shown = 1;
    const list = Object.keys(kinds).sort().map((k) => k + ' ' + kinds[k]).join(', ');
    return events.length + ' elements' + (list ? ': ' + list : '') + '; unreliable ' + unreliable + '; camera panel ' +
        (shown ? camera.status : 'none');
}
// The raw element count of each event list reply, per query: logged when
// it or the error changes, so a steady 1 Hz poll writes nothing.
class ReplyCounts {
    constructor() { this.last = {}; }
    see(query, reply) {
        const events = replyEvents(reply);
        const value = events ? events.length + ' elements' : 'error ' + safeLog(reply ? reply.GuidanceEventListError : 'no reply');
        if (this.last[query] === value) return null;
        this.last[query] = value;
        return 'event list ' + query + ': ' + value;
    }
}

// A camera panel survives one skipped or failed poll (1 Hz, up to 900 ms
// for the turn list first). An explicit empty reply still clears it at once.
const CAMERA_TTL = 2500, SUPPLEMENT_TTL = 1750;
// Retry a failed camera query on the next poll, then back off.
const CAMERA_RETRY = [0, 2000, 5000], SUPPLEMENT_RETRY = [5000];
function cameraPanel(reply) {
    const err = reply && reply.GuidanceEventListError;
    const view = reply && Array.isArray(reply.viewContent) && reply.viewContent[0];
    if ((err !== 'NO_ERROR' && err !== 0) || !view || !Array.isArray(view.eventsInView))
        return { status: 'error' };
    let best = null, nearest = Infinity, status = 'empty';
    for (const event of view.eventsInView) {
        const u = unionOf(event);
        if (!u || (u.kind !== 'speedCamera' && u.kind !== 'speedSectionCamera')) continue;
        const b = u.body, section = u.kind === 'speedSectionCamera';
        status = 'filtered';
        if (b.unreliable !== false || (section && typeof b.isInsideEvent !== 'boolean')) continue;
        // An inside panel does not promise that formattedDistance means
        // remaining distance. Never show the whole section length as a countdown.
        if (section && b.isInsideEvent) return { status: 'inside', panel: { kind: 'inside' } };
        const d = distOf(b);
        if (!d.dist || !/^(?:\d{1,4}(?:[.,]\d{1,2})?|\d[ ,]\d{3})$/.test(d.dist)) continue;
        const distance = metres(d);
        if (!Number.isFinite(distance) || distance < 0 || distance > 1000 || distance >= nearest) continue;
        nearest = distance;
        best = { kind: section ? 'section' : 'single', dist: d.dist, unit: d.unit };
    }
    return best ? { status: best.kind, panel: best } : { status };
}

// Use a separate view and backoff. A failed or unsupported camera query
// cannot evict the turn list or consume one of its six slots.
class SupplementalPanel {
    constructor(enabled, session, decode, options) {
        this.decode = decode || cameraPanel;
        const o = options || {}, camera = this.decode === cameraPanel;
        this.ttl = o.ttl || (camera ? CAMERA_TTL : SUPPLEMENT_TTL);
        this.retry = o.retry || (camera ? CAMERA_RETRY : SUPPLEMENT_RETRY);
        this.fails = 0;
        this.enabled = enabled;
        this.session = session;
        this.allowed = null;
        this.era = 0;
        this.status = 'off';
        this.next = 0;
    }
    reset() {
        this.era++;
        this.panel = null;
        this.next = 0;
        this.fails = 0;
        this.status = 'wait';
    }
    permission(value) {
        if (this.allowed === value) return;
        this.allowed = value;
        this.reset();
    }
    view(now) {
        const session = this.session();
        const active = this.enabled();
        if (this.active !== active || this.last !== session) {
            this.active = active;
            this.last = session;
            this.reset();
        }
        if (!active) this.status = 'off';
        else if (this.allowed !== true) this.status = this.allowed === false ? 'disabled' : 'wait';
        if (this.panel && (now < this.stamp || now - this.stamp >= this.ttl)) {
            this.panel = null;
            this.status = 'stale';
        }
        return this.panel || null;
    }
    request(now) {
        this.view(now);
        if (!this.active || this.allowed !== true || now < this.next) return null;
        return { at: now, era: this.era };
    }
    accept(ticket, reply, now) {
        this.view(now);
        if (ticket.era !== this.era || ticket.at > now || now - ticket.at >= this.ttl) return;
        const decoded = this.decode(reply);
        if (decoded.status === 'error') {
            // A timeout or malformed reply says nothing about the road. Keep
            // the last confirmed panel until its own expiry and retry soon.
            this.next = now + this.retry[Math.min(this.fails++, this.retry.length - 1)];
            if (!this.panel) this.status = 'error';
            return true;
        }
        this.fails = 0;
        this.status = decoded.status;
        this.stamp = ticket.at;
        this.panel = decoded.panel || null;
        this.next = 0;
        return true;
    }
}

// A named intermediate junction is an optional caption only. It never
// counts as an instruction, selects a lane, or requests a handoff.
function roadPanel(reply) {
    const bend = curvePanel(reply);
    if (bend.status !== 'empty') return bend;
    let panel = null;
    for (const event of reply.viewContent[0].eventsInView) {
        const u = unionOf(event);
        if (!u) continue;
        if (['tunnel','border','tollgate'].includes(u.kind)) {
            const b = u.body, d = distOf(b), range = metres(d);
            if (b.unreliable !== false || b.isInsideEvent === true ||
                (u.kind === 'tunnel' && b.isInsideEvent !== false) ||
                !/^[0-9]{1,4}([.,][0-9]{1,2})?$/.test(d.dist) || !(range > 0 && range <= 500)) continue;
            if (panel && range === panel.range && u.kind !== panel.kind) return { status:'filtered' };
            if (!panel || range < panel.range) panel = { kind:u.kind, range, dist:d.dist, unit:d.unit };
            continue;
        }
        if (u.kind !== 'passiveManeuver') continue;
        const b = u.body, d = distOf(b), range = metres(d);
        const type = enumOf('PassiveManeuverType', b.passiveManeuverType);
        const name = roadOf(b);
        if (b.unreliable !== false || !type || !name || b.isInsideEvent ||
            !/^[0-9]{1,4}([.,][0-9]{1,2})?$/.test(d.dist) || !(range > 0 && range <= 500)) continue;
        if (panel && range === panel.range && name !== panel.name) return { status:'filtered' };
        if (!panel || range < panel.range) panel = { kind:'passive', type, name, range, dist:d.dist, unit:d.unit };
    }
    return panel ? { status:panel.kind, panel } : bend;
}

// 030 supplies bend direction but no JoyRoadbook severity. An S-bend is
// either one LEFT_RIGHT / RIGHT_LEFT event or two opposite bends at most
// S_M apart. Inside a bend the chevrons stay, without a distance. As in
// SlopeHud (MAX_DISTANCE_TO_CURVE), only bends within BEND_M count, and
// the chevrons stay BEND_HOLD_MS after the last one (delayHiding).
const S_M = 150, BEND_M = 200, BEND_HOLD_MS = 3000;
const CURVE_SIDES = [['left'], ['right'], ['left', 'right'], ['right', 'left']];
function curvePanel(reply) {
    const err = reply && reply.GuidanceEventListError;
    const view = reply && Array.isArray(reply.viewContent) && reply.viewContent[0];
    if ((err !== 0 && err !== 'NO_ERROR') || !view || !Array.isArray(view.eventsInView))
        return { status: 'error' };
    const bends = [];
    for (const event of view.eventsInView) {
        const u = unionOf(event);
        if (!u || u.kind !== 'dangerousCurve') continue;
        const b = u.body, d = distOf(b);
        const sides = CURVE_SIDES[ENUMS.DangerousCurveDirection.indexOf(enumOf('DangerousCurveDirection', b.dangerousCurveDirection))];
        const inside = b.isInsideEvent === true;
        const range = inside ? 0 : metres(d);
        if (!sides || b.unreliable !== false || (b.isInsideEvent !== false && !inside) ||
            (!inside && (!/^[0-9]{1,4}([.,][0-9]{1,2})?$/.test(d.dist) || !(range > 0))) ||
            bends.some((o) => o.range === range && o.sides.join() !== sides.join())) return { status: 'filtered' };
        bends.push({ sides, range, inside, dist: d.dist, unit: d.unit });
    }
    bends.sort((a, b) => a.range - b.range);
    const first = bends[0];
    if (!first || first.range > BEND_M) return { status: 'empty' };
    const panel = { kind: 'curve', side: first.sides[0], range: first.range, dist: first.dist, unit: first.unit };
    if (first.inside) { panel.inside = true; panel.dist = panel.unit = null; }
    const second = bends[1];
    if (first.sides[1]) panel.then = first.sides[1];
    else if (second && second.sides[0] !== first.sides[0] && second.range - first.range <= S_M) panel.then = second.sides[0];
    return { status: 'curve', panel };
}

// The last bend shown, held without its distance for BEND_HOLD_MS on the
// same route once the list no longer carries it.
class BendHold {
    see(item, session, active, now) {
        if (item) {
            this.last = { panel: item, at: now, session };
            return item;
        }
        const b = this.last;
        if (b && active && b.session === session && now >= b.at && now - b.at < BEND_HOLD_MS)
            return Object.assign({}, b.panel, { range: 0, inside: true, dist: null, unit: null, held: true });
        this.last = null;
        return null;
    }
}

/**
 * probe(ctx, note, tap, opts): watches the sources and asks the event list; tap(source, field, value, askedAt) for
 * every value (tap('events', 'reply' | 'error', ...) for the event list). opts.wanted(): the directions are on and
 * shown; opts.routing(): a route runs. note(line): a line for the app log (connections, errors; each once).
 * Returns { stop() }.
 */
function probe(ctx, note, tap, opts) {
    const wanted = opts && typeof opts.wanted === 'function' ? opts.wanted : () => true;
    const routing = () => { try { return !!(opts && opts.routing && opts.routing()); } catch (e) { return false; } };
    const want = () => { try { return !!wanted(); } catch (e) { return false; } };
    const tapped = (src, field, v, askedAt) => { try { tap(src, field, v, askedAt); } catch (e) { note('tap error: ' + e); } };
    const subs = [];
    let bendsOnlyUntil = 0, landmarksAfter = 0;
    let stopped = false;
    if (!ctx.signals || !ctx.signals.watch) { note('no signals here'); return { stop() {} }; }
    SOURCES.forEach((S) => {
        const handlers = {};
        S.fields.forEach((f) => { handlers[f] = (v) => tapped(S.name, f, v); });
        Promise.resolve().then(() => ctx.signals.watch(S.iface, S.inst, handlers, null, {
            availability: (up) => { if (!stopped) tapped(S.name, 'available', up); }
        })).then((res) => {
            if (stopped) { try { res.shutdown(); } catch (e) { /* gone */ } return; }
            subs.push(res);
            if (res.error) { note(S.name + ' not here: ' + String(res.error).slice(0, 200)); return; }
            note(S.name + ' connected' + (res.available ? ', available' : ', waiting for the provider'));
        }).catch((e) => note(S.name + ' error: ' + e));
    });
    let elProxy = null, proxyFailedAt = -Infinity, callFailedAt = -Infinity, callFails = 0, asking = false, elErr = '';
    const cameras = opts && opts.cameras;
    const counts = new ReplyCounts(), count = (query, reply) => { const line = counts.see(query, reply); if (line) note(line); };
    // The camera probe: latched when sent, once per route session. Only an
    // explicit INVALID_VIEW_PARAMS earns one more, without alerts. A
    // timeout or other error ends it: normal queries resume.
    let probed = null, probeAlerts = true;
    // The BMW content last looked into.
    let popped = 0;
    const popup = () => { try { return opts && opts.popup ? opts.popup() : 0; } catch (e) { return 0; } };
    const ask = () => {
        if (stopped || asking || !ctx.signals.proxy || !ctx.signals.call) return;
        const now = mono(), primary = routing() && want();
        if (!primary && !(cameras && cameras.request(now))) return;
        // A shown step lapses STALE_MS after its last reply. The 1 Hz poll
        // with two 900 ms timeouts already uses most of that; a backoff on
        // top of it blanks the arrow. Back off only supplemental requests.
        if (!primary && callFails >= 2 && now - callFailedAt < CALL_BACKOFF_MS) return;
        if (!elProxy && now - proxyFailedAt < PROXY_RETRY_MS) return;
        asking = true;
        const askedAt = now;
        Promise.resolve().then(() => {
            if (elProxy) return elProxy;
            return ctx.signals.proxy(EVENT_LIST.iface, EVENT_LIST.inst).then((p) => { elProxy = p; note('events connected'); return p; },
                (e) => { proxyFailedAt = mono(); throw e; });
        }).then(async (p) => {
            if (stopped) { if (p.shutdown) await p.shutdown(); return; }
            if (primary) {
                const reply = await ctx.signals.call(p, EVENT_LIST.method, eventQuery(), 900);
                if (stopped) return;
                count('manoeuvres', reply);
                tapped('events', 'reply', reply, askedAt);
            }
            elErr = ''; callFails = 0;
            // Keep the 1 Hz manoeuvre poll first even on a busy native queue.
            const ticket = cameras && cameras.request(mono());
            // Never hold the next 1 Hz manoeuvre poll behind this one.
            if (ticket && ticket.at - now <= 550 && mono() - now <= QUERY_MS - 400) {
                const up = popup();
                if (up && up !== popped) {
                    // The panel's TTL covers this one missed camera poll.
                    popped = up;
                    let found;
                    try { found = await ctx.signals.call(p, EVENT_LIST.method, popupQuery(), 350); }
                    catch (e) { found = null; }
                    if (stopped) return;
                    const n = popupFound(found);
                    note('BMW content on the HUD: event list ' + n.join(','));
                    if (opts.found) opts.found(n);
                } else {
                    const session = cameras.session && cameras.session();
                    if (session !== probed && probed !== null && !probeAlerts) probeAlerts = true;
                    const probe = primary && session != null && probed !== session;
                    const alerts = probeAlerts;
                    if (probe) probed = session;
                    let response;
                    try { response = await ctx.signals.call(p, EVENT_LIST.method, probe ? probeQuery(alerts) : cameraQuery(), 350); }
                    catch (e) { response = null; }
                    if (stopped) return;
                    if (probe) {
                        // Diagnostic only: never fed to the panel. The panel's
                        // TTL covers this one missed camera poll.
                        note('camera probe' + (alerts ? ' (unreliable, alerts): ' : ' (unreliable): ') + describeProbe(response));
                        const code = response && response.GuidanceEventListError;
                        if (alerts && (code === 2 || code === 'INVALID_VIEW_PARAMS')) { probeAlerts = false; probed = null; }
                    } else {
                        count('cameras', response);
                        cameras.accept(ticket, response, mono());
                    }
                }
            }
            // Never mix supplemental events into the six turn slots.
            // Use only the remaining time before the next guidance poll.
            if (stopped || !primary || !opts || !opts.curves || mono()-now > 600) return;
            const curve = opts.curves.request(mono());
            if (!curve) return;
            const query = eventQuery();
            const types = ['INCLUDE_DANGEROUS_CURVES'];
            if (now >= bendsOnlyUntil) types.push('INCLUDE_PASSIVE_MANEUVER_IC', 'INCLUDE_PASSIVE_MANEUVER_JCT');
            if (types.length > 1 && now >= landmarksAfter)
                types.push('INCLUDE_TUNNELS', 'INCLUDE_BORDERS', 'INCLUDE_TOLL_MANEUVERS');
            query.viewConfigs[0].viewport.includedTypes = types;
            let reply;
            try { reply = await ctx.signals.call(p, EVENT_LIST.method, query, 250); }
            catch (e) { reply = null; }
            if (!stopped) count('road', reply);
            if (!stopped) {
                const received = mono();
                if (!opts.curves.accept(curve, reply, received)) return;
                // Only a 030 view rejection warrants narrowing the query.
                // Timeouts and malformed replies use the panel's 5 s retry.
                const code = reply && reply.GuidanceEventListError;
                if (code === 1 || code === 'UNKNOWN_VIEW_ID' || code === 2 || code === 'INVALID_VIEW_PARAMS') {
                    if (types.length > 3) landmarksAfter = received + 60000;
                    else if (types.length > 1) bendsOnlyUntil = received + 60000;
                }
            }
        }).catch((e) => {
            const m = String(e && e.message || e).slice(0, 200);
            if (elProxy) {
                callFailedAt = mono();
                // failing again and again: drop the connection, made again after PROXY_RETRY_MS
                if (++callFails >= FAILS_RECONNECT) { elProxy = null; callFails = 0; proxyFailedAt = mono(); }
            }
            if (primary) tapped('events', 'error', m);
            if (cameras) {
                const ticket = cameras.request(mono());
                if (ticket) cameras.accept(ticket, null, mono());
            }
            if (m !== elErr) { elErr = m; note('events error: ' + m); }
        }).then(() => { asking = false; });
    };
    const elTimer = setInterval(ask, QUERY_MS);
    if (elTimer.unref) elTimer.unref();
    return {
        stop() {
            stopped = true;
            if (elProxy && elProxy.shutdown) Promise.resolve().then(() => elProxy.shutdown()).catch(() => {});
            clearInterval(elTimer);
            subs.forEach((s) => { try { if (s.timer) clearInterval(s.timer); s.shutdown(); } catch (e) { /* gone */ } });
        },
    };
}

/**
 * start(ctx, log, opts): the tracker, fed by the probe. opts.wanted(): the directions are on and a nav widget is
 * shown (the event list is asked only then). Returns { view(mode), routing(), stop() }. Times: mono().
 * The app log gets a line for each new kind of thing shown (the distance counting down isn't one), never a street.
 */
function start(ctx, log, opts) {
    const T = Tracker();
    const cameras = new SupplementalPanel(opts && opts.camerasWanted || (() => false), T.session);
    let lastLine = '', lastErrNote = null;
    const note = (s) => { try { if (log) log.info('directions: ' + s); } catch (e) { /* no log */ } };
    const tap = (src, name, v, askedAt) => {
        try {
            const now = mono();
            if (src === 'events') {
                if (name === 'reply') {
                    const r = T.events(v, now, askedAt);
                    if (r.stale) return;
                    if (!r.ok && r.error !== lastErrNote) { lastErrNote = r.error; note('event list ' + safeLog(r.error)); }
                } else if (name === 'error') T.failed(v);
                return;
            }
            if (src === 'guidance') {
                if (name === 'speedLimitWarningsEnabled') cameras.permission(v);
                if (name === 'available' && !v) cameras.permission(null);
            }
            T.field(src, name, v, now);
        } catch (e) { note('error ' + e); }
        finally { if (opts && opts.changed) opts.changed(); }
    };
    const curves = new SupplementalPanel(() => !!(opts && opts.curvesWanted && opts.curvesWanted() && T.nativeRoute()), T.session, roadPanel);
    curves.permission(true);
    const bend = new BendHold();
    const P = probe(ctx, note, tap, { cameras, curves, wanted: opts && opts.wanted, routing: () => T.routing(),
        popup: opts && opts.popup, found: opts && opts.found });
    return {
        tap: tap,
        camera: () => cameras.view(mono()),
        curve: () => {
            const now = mono(), item = curves.view(now);
            return bend.see(item && item.kind === 'curve' ? item : null, T.session(), curves.active, now);
        },
        passive: () => {
            const item = curves.view(mono());
            return item && item.kind !== 'curve' ? item : null;
        },
        cameraStatus: () => cameras.status,
        laneStatus: T.laneStatus,
        recalculating: () => T.recalculating(mono()),
        calculating: () => T.calculating(mono()),
        view(mode) {
            try {
                const v = T.view(mode, mono());
                const line = v.show ? describe(v.show) : v.giveWay ? 'waiting for a readable turn' : v.mismatch ? 'two phones, no telling whose route: no arrow' : 'none';
                // the distance counting down isn't a new line: what changed apart from it
                const core = line.replace(/ [\d.,]+ (km|m|mi|yd|ft)\b/, '').replace(/ after \d+ m/, '');
                if (core !== lastLine) { lastLine = core; note(line); }
                return v;
            } catch (e) { return { show: null, giveWay: false }; }
        },
        routing: () => T.routing(),
        route: () => T.route(),
        stop() { P.stop(); },
    };
}

module.exports = { roadPanel, curvePanel, start, probe, mono, Tracker, Cameras030: SupplementalPanel, cameraQuery, probeQuery, popupQuery, popupFound, describeProbe, ReplyCounts, CAMERA_TTL, cameraPanel, decodeEvent, decodeEvents, decodeLanes, decodeDart, thenOf, staleThen, straightOn, metres, describe, routingOf, STALE_MS, GIVE_WAY_MS, RECALC_MS, CALC_MS, BEND_M, BEND_HOLD_MS, BendHold };
