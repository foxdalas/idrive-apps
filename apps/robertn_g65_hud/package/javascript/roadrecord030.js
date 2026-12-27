// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Road recording, second part (recordRoad only): what the first probe
// (roadprobe030.js, one curve16 record every 900 ms) could not carry.
// Collected and logged; nothing of it is drawn or decided on.
//
// Each record is one geo16 field of a heartbeat: integers separated by
// commas, the first its type, at most 24 of them and 128 bytes, one
// record every GEO_MS at the soonest (the renderer takes one per 140 ms
// and checks the same form). Numbers only, as the car sent them or
// counted here: no geographic coordinates, link or object IDs, offsets or names.
// -1 is "not there" wherever a raw value or code is expected.
//
//  1  LaneBoundariesLegacy, the ego lane's left and right boundary of one
//     cycle, raw (the catalogue gives no scale, offset or sign), with the
//     turning of the car beside it: from GNSS, and the raw yaw rate and
//     steering angle
//  2  RoadModel: of the samples of an interval, how many had exactly 0 in
//     egoLane.invalidFlags, and numSegments by value
//  3  LaneBoundaries front entry i: the same for laneBoundaryInvalidFlags,
//     and modelQualifier by value
//  4  LaneBoundaries: entries per sample, and samples with clean entries
//  5  RoadOutputAssistedDrivingView: offered, subscribed, arrivals
//  6  map curvature (MapApiLinksSD, MapApiLinksSDLow): offered, frames, a
//     histogram of the curvature values
//  7  the speed limit the car's sign recognition displays
//  8  this recorder's version, and what the icon's tilt has made of the
//     raw yaw rate and steering angle (turning030.js)
//  9  the clothoid RoadModel (ego lane, first segment) and LaneBoundaries
//     (front entries, first segment) carry, with the raw masks beside it,
//     the line's type, its type by LaneBoundariesLegacy, the pattern of
//     its dashes, and how many lanes SichtAbsicht had, usable or not.
//     With source 3 (FRONT), GapVehicleAhead: the car ahead as the car's
//     sensors have it, raw, beside the one SichtAbsicht shows (the types
//     end at 9: the renderer takes no other). With source 4 (TURN), the
//     turn this HUD shows, no street in it, and with source 5 (LOAD),
//     what this app costs the head unit (load030.js), with source 6
//     (OBJECT), one object of ObjectListSuAAR, people and bicycles first,
//     and with source 7 (LIGHT), a traffic light the camera reports, with
//     source 8 (POPUP), what the event list had when a BMW pop-up came up;
//     with source 11, what the map and the camera say of the road and its
//     lanes with a route and without (maproad030.js); with source 12, that
//     the app's log file is in trouble
// 16: the lane beside source 9's what 2 is the refused frame's; before, the newest's.
// 15: source 9's what 2 also when the own lane is no good (idForm 6 to 9), with that
// lane beside it; which 2 and 8 of source 11 are of all the points of a link; before, of the first alone.
// 14: which 8 of source 11. 13: source 12 of type 9, where 5 in its source 10. 12: three more of source 10. 11: source 11 of type 9. 10: the last of source 9, two more of source 10.
// 9: sources 9 and 10 of type 9. 8: source 8 of type 9.
// 7: sources 6 and 7 of type 9.
// 6: sources 4 and 5 of type 9.
// 5: source 3 of type 9, the last three of type 1, all of type 8 after
// the version.
// 4: the last five of type 9. 3: type 9; whole-millisecond ages in type 1 (the app's clock has
// fractions, and the renderer drops a record with one).
const { typeCode } = require('./lines030');
const { stalls } = require('./stall030');
const { MapRoad, WHICH, HEAD } = require('./maproad030');
const VERSION = 16;
const GEO_MS = 150, GEO_FIELDS = 24, GEO_BYTES = 128;
// A left and a right sample this close together are one cycle's (the
// source sends about every 59 ms); one pair is recorded every PAIR_MS,
// and a side alone only after LONE_MS without a pair.
const MATCH_MS = 30, PAIR_MS = 170, LONE_MS = 1000;
const MASK_MS = 10000, OFFER_MS = 30000, MAP_MS = 60000, SIGN_MS = 60000, SIGN_CHANGE_MS = 2000, HELLO_MS = 60000;
const YAW_BASE_MS = 200, YAW_FRESH_MS = 2500, YAW_NONE = 99999;
// A links frame can carry 10000 curvatures: only this many are looked at,
// and a feed faster than MAP_RATE frames in MAP_MS is dropped for the
// rest of the recording (the binding decodes each whole frame).
const MAP_VALUES = 2000, MAP_RATE = 40;
const MAP_BINS = [0.0001, 0.0003, 0.001, 0.003, 0.01];
const CAP = 99999;
// A clothoid that waited longer than this for its turn is left out.
const CLOTHOID_FRESH_MS = 300;

// What each record's fields are, in order, for the decoders.
const SIDE = ['alive', 'cHL', 'positionY', 'length', 'angle', 'curvature', 'curvaturechange', 'age'];
const TYPES = {
    1: { name: 'LaneBoundariesLegacy ego pair', fields: ['seq'].concat(SIDE.map((f) => 'left.' + f), SIDE.map((f) => 'right.' + f),
        ['yaw', 'yawUnit', 'speed', 'yawRaw', 'yawQualifier', 'steering']) },
    2: { name: 'RoadModel masks', fields: ['seconds', 'seen', 'egoZero', 'segmentZero', 'bothZero', 'numSegments0', 'numSegments1',
        'numSegments2', 'numSegments3', 'numSegments4', 'numSegments5', 'numSegmentsOther'] },
    3: { name: 'LaneBoundaries front entry', fields: ['entry', 'seconds', 'seen', 'present', 'zero', 'model0', 'model1', 'model2',
        'model255', 'modelOther', 'clean'] },
    4: { name: 'LaneBoundaries front', fields: ['seconds', 'seen', 'entriesMin', 'entriesMax', 'anyClean', 'twoClean'] },
    5: { name: 'RoadOutputAssistedDrivingView', fields: ['seconds', 'available', 'ups', 'downs', 'subscription', 'roadSegmentUpdate',
        'egoVehiclePositionUpdate'] },
    6: { name: 'map curvature', fields: ['source', 'seconds', 'available', 'subscription', 'frames', 'eventDataQualifier',
        'extendedQualifier', 'poolMax', 'refsMax', 'values', 'negative', 'zero', 'positive', 'below1e-4', 'below3e-4', 'below1e-3',
        'below3e-3', 'below1e-2', 'from1e-2', 'bad', 'min', 'max'] },
    7: { name: 'displayed speed limit', fields: ['seconds', 'available', 'subscription', 'arrivals', 'changes', 'displaySpeedLimit',
        'unit', 'invalidFlag'] },
    8: { name: 'recorder version', fields: ['version', 'source', 'proven', 'still', 'laneSlope', 'laneZero', 'laneR2', 'laneLeft', 'laneStraight',
        'laneRight', 'gnssSlope', 'gnssZero', 'gnssR2', 'gnssLeft', 'gnssStraight', 'gnssRight', 'steering', 'steerGain', 'steerR2',
        'steerLeft', 'steerStraight', 'steerRight', 'interval'] },
    9: { name: 'road clothoid', fields: ['source', 'entry', 'model', 'flags', 'baseFlags', 'parameterFlags', 'pointFlags',
        'curvature', 'change', 'angle', 'length', 'x', 'y', 'yaw', 'yawUnit', 'speed',
        'lineType', 'legacyType', 'dash', 'lanes', 'available', 'status', 'odds'] }
};
// Type 9 with source 3. offer: ten times `available`, plus `subscription`.
// The three events' arrivals since the last record; changes: of the object
// followed (its ID stays unread otherwise). sceneX (dm), sceneY (cm): the
// car SichtAbsicht shows ahead; FRONT_NONE, a view without one, or
// FRONT_WITHHELD, no view.
const FRONT = { name: 'car ahead', fields: ['source', 'offer', 'gaps', 'data', 'extended', 'gapQualifier', 'measured', 'gap', 'vehicle',
    'eventQualifier', 'extendedQualifier', 'gapX', 'gapY', 'speedX', 'speedY', 'changes', 'object', 'moves', 'width', 'age',
    'sceneX', 'sceneY', 'speed'] };
// Type 9 with source 4: the turn on the HUD, to play a drive back with.
// state: 0 none, 1 a turn, 2 the route being worked out, 3 again. step
// counts the turns; gap: metres from it to the one after. lane1 to lane6:
// the direction to follow, times 10, plus one more the lane has (both
// 0 to 9 as DIRS), plus 100 when highlighted, 200 when closed.
const TURN = { name: 'turn shown', fields: ['source', 'state', 'step', 'kind', 'dir', 'metres', 'phase', 'exit', 'exitAngle', 'side',
    'thenKind', 'thenDir', 'gap', 'lanes', 'recommended', 'own', 'bar', 'lane1', 'lane2', 'lane3', 'lane4', 'lane5', 'lane6'] };
// Type 9 with source 5 (load030.js): over `seconds`, the ticks and those
// with a road, the process's CPU in thousandths of a core; a tick's mean in
// us, how many took 5, 20 and 50 ms, the longest in 0.1 ms; the same mean
// and longest of its four parts; the timer's worst lateness in ms and how
// often it was 25 ms or more; bytes a second to the renderer; MB of memory.
const LOAD = { name: 'load', fields: ['source', 'seconds', 'ticks', 'road', 'cpu', 'mean', 'over5', 'over20', 'over50', 'worst',
    'decide', 'turn', 'scene', 'rest', 'decideWorst', 'turnWorst', 'sceneWorst', 'restWorst', 'late', 'lates', 'sent', 'rss', 'heap'] };
// Type 9 with source 6: one object of the car's list (ObjectListSuAAR), raw
// but for its class. offer as FRONT's; quality: 1000 times the event
// qualifier plus the extended one; arrivals of the list since the last
// record; objects in it. kind: the class with the highest probability (0 car,
// 1 truck, 2 motorcycle, 3 other vehicle, 4 bicycle, 5 pedestrian,
// 6 stationary, 7 unknown), sure: that probability. moves: ten times the
// movement status plus the direction. same: 1, SichtAbsicht has an object of
// the same ID and sceneX (dm), sceneY (cm) are that one's; 2, it does not,
// this is the nearest in the ego lane and they are the car ahead's; 0,
// neither; -1, SichtAbsicht shows no road. Its ID stays unread otherwise.
const OBJECT = { name: 'road user', fields: ['source', 'offer', 'quality', 'arrivals', 'objects', 'kind', 'sure', 'exists', 'x', 'y', 'heading',
    'reference', 'speedX', 'speedY', 'length', 'width', 'height', 'moves', 'lane', 'same', 'sceneX', 'sceneY', 'speed'] };
// Type 9 with source 7: one traffic light as the camera reports it, raw (the
// catalogue names none of its codes). light: the first seen is 0, the next
// 1; -1: the camera reports none. held: how long it has been in this state,
// in 0.1 s; known: the lights seen since the start of the feed.
const LIGHT = { name: 'traffic light', fields: ['source', 'offer', 'arrivals', 'changes', 'light', 'x', 'y', 'z', 'status', 'arrow', 'direction',
    'colour', 'quality', 'held', 'known', 'speed'] };
// Type 9 with source 8: the event list as a BMW pop-up came up on the HUD
// (nav.js popupFound()): which pop-up of the run; error: 0 none, 1 no reply,
// 2 refused; how many events, of which kind; metres to the nearest camera.
const POPUP = { name: 'BMW pop-up', fields: ['source', 'popup', 'error', 'events', 'cameras', 'sections', 'unreliable', 'assist', 'traffic', 'others',
    'nearest'] };
// Type 9 with source 9: a lane beside the car's own (what 0) or an object in
// no lane of ours (what 1), as SichtAbsicht sends it. In every drive up to 25
// Dec 2026 the road view (traffic030.js) dropped each second lane, and the
// cars in it, and no log said on which number. all: how many of them the
// message has; no: which this is. idForm: 0 an ID the view takes, 1 a larger
// integer, 2 something else, 3 the own lane's (an object's lane: 4 one of the
// lanes sent). Metres times 100; y: from the car, centre as sent (an object:
// ahead). own: the own lane's centre from the car, and its width. what 2: a
// frame refused, or an object of it left out; all: how many since the last
// such record, idForm: why the last one (traffic030.js sceneFrame); available,
// egoY, ownWidth and lanes are of that frame's own lane, as sent.
const REST = { name: 'beside', fields: ['source', 'what', 'all', 'no', 'idForm', 'available', 'kind', 'centre', 'y', 'width', 'highlight',
    'egoY', 'own', 'ownWidth', 'lanes', 'speed', 'place'] };
// Type 9 with source 10: the app stood still (stall030.js) for so many ms;
// where: 0 in no step it times, 1 a HUD tick, 2 a native SOME/IP call (call:
// the how manieth since the start), 3 a step of making the 3D scene, 4 a
// signal's handler, 5 a step of opening the drawn settings page; longest: the longest step in that time; cpu: ms of
// processor time the app used in it; age: s since its start. The last four
// come again after each reconnection: the same age is the same stall.
// steps, total: how many steps it timed in that time and their ms together:
// many short ones name none in where. ran, waited: ms the app's main thread
// was on a processor and ms it was ready but had none; faults: major page
// faults, pages read from swap or a file. -1: the kernel does not say.
const STALL = { name: 'stall', fields: ['source', 'ms', 'where', 'longest', 'cpu', 'call', 'age', 'steps', 'total',
    'ran', 'waited', 'faults'] };
// Type 9 with source 12: the app's own log file (kit/file_log.js), once a
// minute while something is wrong with it: seconds its write has been under
// way (0: none is), writes given up as hung, lines lost.
const LOG = { name: 'log file', fields: ['source', 'writing', 'given', 'lost'] };
const LOG_MS = 60000;
// available: 0 nothing heard yet, 1 offered, 2 not offered.
// subscription: 0 not made yet, 1 made and no call threw (the binding
// reports no acknowledgement beyond that), 2 the first event's subscribe
// call threw, 3 the second's, 4 both, 5 the proxy could not be built,
// 6 dropped by this recorder for its rate.
const IFACE = {
    legacy: 'de.bmw.environmentalmodel.LaneBoundariesLegacy',
    road: 'de.bmw.dass.pad.communication.RoadOutputAssistedDrivingView',
    maps: ['de.bmw.infotainment.navigation.foresight.MapApiLinksSD', 'de.bmw.infotainment.navigation.foresight.MapApiLinksSDLow'],
    sign: 'de.bmw.dass.driverassistanceapplications.TrafficSignDisplayControl',
    front: 'de.bmw.dass.GapVehicleAhead',
    objects: 'de.bmw.dass.pad.communication.ObjectListSuAAR',
    lights: 'de.bmw.environmentalmodel.TrafficLightRecognitionFrontCameraLegacy'
};
const EVENT = {
    legacy: ['LaneMarkingEGOLeftHandGeometry', 'LaneMarkingEGORightHandGeometry'],
    property: ['LaneMarkingEGOLeftHandProperty', 'LaneMarkingEGORightHandProperty'],
    road: ['roadSegmentUpdate', 'egoVehiclePositionUpdate'],
    map: 'linksFrame',
    sign: 'displaySpeedLimitAndNoPassingRestriction',
    front: ['GapVehicleDrivingAhead', 'DataFrontVehicle', 'DataFrontVehicleExtended'],
    objects: 'suAARObjectList',
    lights: 'RecognitionTrafficLightCamera'
};
const ENUMS = {
    EVENT_DATA_AVAILABLE: 0, EVENT_DATA_AVAILABLE_REDUCED: 1, EVENT_DATA_NOT_AVAILABLE: 2,
    NORMAL_OPERATION: 0, NOT_AVAILABLE_NO_MAPDATA: 100, NOT_AVAILABLE_NO_POSITIONING: 101, INVALID: 255,
    LANE_BOUNDARY_MODEL_AVAILABLE: 0, LANE_BOUNDARY_MODEL_AVAILABLE_REDUCED: 1, LANE_BOUNDARY_MODEL_NOT_AVAILABLE: 2,
    SIGNAL_UNFILLED: 255, KM_H: 0, MPH: 1, NICHT_VERFUEGBAR: 2
};
const whole = (x, most) => (Number.isInteger(x) && x >= 0 && x <= most ? x : -1);
const code = (x) => whole(typeof x === 'string' && Object.prototype.hasOwnProperty.call(ENUMS, x) ? ENUMS[x] : x, 255);
const count = (n) => Math.min(CAP, n);
const seconds = (now, since) => Math.min(CAP, Math.max(0, Math.round((now - since) / 1000)));

// 1. The ego lane's two boundaries as LaneBoundariesLegacy sends them:
// two events, each with its own alive counter. Raw fields only.
const LEGACY = [['EGOLeftHandGeometry', 'EGOLeftHand'], ['EGORightHandGeometry', 'EGORightHand']];
function legacyFields(side, v) {
    const [event, name] = LEGACY[side];
    return [whole(v['aliveLaneMarking' + event], 15), whole(v['cHLLaneMarking' + event], 15),
        whole(v['positionYLaneMarking' + name], 1023), whole(v['lengthLaneMarking' + name], 63),
        whole(v['angleLaneMarking' + name], 1023), whole(v['curvatureLaneMarking' + name], 1023),
        whole(v['curvaturechangeLaneMarking' + name], 4095)];
}
const NO_SIDE = [-1, -1, -1, -1, -1, -1, -1, -1];
class LegacyPairs {
    // turning(): [yaw, yawUnit, speed, yawRaw, yawQualifier, steering].
    constructor(now, turning) {
        this.now = now;
        this.turning = turning;
        this.sides = [null, null];
        this.seq = 0;
        this.pairAt = null;
        this.pending = null;
        this.started = now();
    }
    take(side, v) {
        if (!v || typeof v !== 'object') return;
        const now = this.now(), other = this.sides[1 - side];
        const mine = this.sides[side] = { f: legacyFields(side, v), at: now, used: false };
        if (!other || other.used || now < other.at || now - other.at > MATCH_MS) return;
        // One cycle's pair. Between two recorded ones the rest go unrecorded.
        mine.used = other.used = true;
        if (this.pairAt !== null && now >= this.pairAt && now - this.pairAt < PAIR_MS) return;
        this.pairAt = now;
        this.pending = this._row(now);
    }
    _row(now) {
        const side = (s) => (s && now >= s.at && now - s.at <= 999 ? s.f.concat(Math.round(now - s.at)) : NO_SIDE);
        return side(this.sides[0]).concat(side(this.sides[1]), this.turning());
    }
    // Numbered as it is handed out: a pair replaced while it waited is
    // no gap in the log.
    _number(row) {
        this.seq = (this.seq + 1) % 100000;
        return [1, this.seq].concat(row).join(',');
    }
    // The pair waiting, or a side that has had no partner for LONE_MS.
    next(now) {
        const row = this.pending;
        this.pending = null;
        if (row) return this._number(row);
        // Its partner can come no more (MATCH_MS), and no pair for LONE_MS.
        const lone = this.sides.some((s) => s && !s.used && now - s.at > MATCH_MS && now - s.at <= 999);
        const last = this.pairAt === null ? this.started : this.pairAt;
        if (!lone || (now >= last && now - last < LONE_MS)) return null;
        this.pairAt = now;
        const alone = this._row(now);
        this.sides.forEach((s) => { if (s) s.used = true; });
        return this._number(alone);
    }
}
// The car's turning, from what is subscribed anyway: the change of the
// GNSS heading (navigation.positioning rawPositionData, a Double whose
// unit the catalogue does not give) per second, times 1000. yawUnit 1:
// a heading above 2 pi was seen, so it is degrees and the change is
// taken the short way round; 0: not seen, the plain difference. Coarse
// (the fix comes about once a second) and noise while standing: it is
// there for the sign and rough size of a bend, beside the speed.
class Turning {
    constructor(now, speed) {
        this.now = now;
        this.speed = speed;
        this.base = null;
        this.rate = null;
        this.degrees = false;
    }
    heading(h) {
        if (typeof h !== 'number' || !Number.isFinite(h)) return;
        const now = this.now(), b = this.base;
        if (Math.abs(h) > 6.2832) this.degrees = true;
        if (!b || now < b.at || now - b.at > YAW_FRESH_MS) { this.base = { h, at: now }; return; }
        if (now - b.at < YAW_BASE_MS) return;
        let d = h - b.h;
        if (this.degrees) d -= 360 * Math.round(d / 360);
        const rate = Math.round(d * 1000000 / (now - b.at));
        this.rate = { v: Math.max(-YAW_NONE + 1, Math.min(YAW_NONE - 1, rate)), at: now };
        this.base = { h, at: now };
    }
    lost() { this.base = this.rate = null; }
    // [yaw, yawUnit, speed in cm/s].
    fields() {
        const now = this.now(), r = this.rate, fresh = r && now >= r.at && now - r.at <= YAW_FRESH_MS;
        const v = this.speed ? this.speed() : null;
        return [fresh ? r.v : YAW_NONE, this.degrees ? 1 : 0,
            typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(9999, Math.round(v * 100)) : -1];
    }
}

// 2 to 4. Exact counts per sample: an interval's AND and OR of a mask
// (the first probe) cannot show whether any one sample was 0.
class MaskCounts {
    constructor(now) {
        this.now = now;
        this._reset(now());
    }
    _reset(at) {
        this.since = at;
        this.model = { seen: 0, ego: 0, segment: 0, both: 0, segments: [0, 0, 0, 0, 0, 0, 0] };
        this.front = { seen: 0, min: -1, max: -1, any: 0, two: 0 };
        this.entries = [0, 1, 2, 3].map(() => ({ present: 0, zero: 0, q: [0, 0, 0, 0, 0], clean: 0 }));
    }
    roadModel(v) {
        if (!v || typeof v !== 'object') return;
        const m = this.model, ego = v.egoLane || {}, line = ego.centerLine || {};
        m.seen++;
        const seg = Array.isArray(line.segments) && line.segments[0];
        const e = ego.invalidFlags === 0, s = !!seg && seg.invalid_flags === 0;
        if (e) m.ego++;
        if (s) m.segment++;
        if (e && s) m.both++;
        const n = line.numSegments;
        m.segments[Number.isInteger(n) && n >= 0 && n <= 5 ? n : 6]++;
    }
    laneBoundaries(v) {
        if (!v || typeof v !== 'object') return;
        const f = this.front, list = Array.isArray(v.laneBoundaryFront) ? v.laneBoundaryFront : [];
        f.seen++;
        f.min = f.min < 0 ? list.length : Math.min(f.min, list.length);
        f.max = Math.max(f.max, list.length);
        let clean = 0;
        for (let i = 0; i < 4 && i < list.length; i++) {
            const edge = list[i], c = this.entries[i];
            if (!edge || typeof edge !== 'object') continue;
            c.present++;
            const zero = edge.laneBoundaryInvalidFlags === 0, q = code(edge.modelQualifier);
            if (zero) c.zero++;
            c.q[q === 0 ? 0 : q === 1 ? 1 : q === 2 ? 2 : q === 255 ? 3 : 4]++;
            if (zero && q === 0 && (edge.baseSegment1 || {}).commonClothoidBaseInvalidFlags === 0 &&
                (edge.parametersSegment1 || {}).commonClothoidParametersInvalidFlags === 0) { c.clean++; clean++; }
        }
        if (clean) f.any++;
        if (clean > 1) f.two++;
    }
    due(now, out) {
        if (now >= this.since && now - this.since < MASK_MS) return;
        const s = seconds(now, this.since), m = this.model, f = this.front;
        if (m.seen) out.push([2, s, count(m.seen), count(m.ego), count(m.segment), count(m.both)].concat(m.segments.map(count)).join(','));
        if (f.seen) {
            this.entries.forEach((c, i) => out.push([3, i, s, count(f.seen), count(c.present), count(c.zero)]
                .concat(c.q.map(count), count(c.clean)).join(',')));
            out.push([4, s, count(f.seen), f.min, f.max, count(f.any), count(f.two)].join(','));
        }
        this._reset(now);
    }
}
// 9. The clothoids themselves. On the drive of 24 Dec 2026 no mask was
// ever 0: they were all ones without a model, and 252 (lane), 240
// (segment) and 254 (boundary) with one. That reads as unused high bits
// always set, which nothing in the catalogue confirms; so the numbers are
// recorded with their raw masks whenever a mask is not all ones, and what
// they are worth is decided offline. geometry030.js stays strict.
const EMPTY = 255, NO_VALUE = 999999;
// A signed number as sent, times `scale`; NO_VALUE when it is none.
const scaled = (x, scale) => (typeof x === 'number' && Number.isFinite(x) ?
    Math.max(-NO_VALUE + 1, Math.min(NO_VALUE - 1, Math.round(x * scale))) : NO_VALUE);
// CommonMeasurementStatus by number, -1 for none that is known.
const STATUS = ['ELEMENT_MEASURED_FIRST_TIME_ELEMENT_NEW', 'ELEMENT_MEASURED_FIRST_TIME_ELEMENT_NEW_PARTLY_OCCLUDED', 'ELEMENT_MEASURED',
    'ELEMENT_MEASURED_PARTLY_OCCLUDED', 'ELEMENT_PREDICTED', 'ELEMENT_PREDICTED_PARTLY_OCCLUDED'];
const status = (v) => (v === 'SIGNAL_UNFILLED' ? EMPTY : typeof v === 'string' ? STATUS.indexOf(v) : whole(v, 255));
// A probability whose scale is not known, in three digits: 0 to 100 for
// 0 to 1, 101 to 200 for above 1 to 100, 999 where the mask or the number
// says there is none.
const odds = (mask, p) => (!Number.isInteger(mask) || mask & 1 || !Number.isFinite(p) || p < 0 ? 999 :
    p <= 1 ? Math.round(p * 100) : 100 + Math.max(1, Math.min(100, Math.round(p))));
class Clothoids {
    constructor(now, turning) {
        this.now = now;
        this.turning = turning;
        this.held = [null, null];
        // Beside the clothoids: Legacy's line types and SichtAbsicht's lanes.
        this.types = [null, null];
        this.scene = null;
        this.entry = this.after = 0;
        this.last = 1;
    }
    // Legacy's own type of the ego lane's left (0) or right (1) line.
    property(side, v) {
        const name = side ? 'typeLaneMarkingEGORightHand' : 'typeLaneMarkingEGOLeftHand';
        this.types[side] = { v: whole(v && v[name], 15), at: this.now() };
    }
    lanes(v) {
        const s = v && v.scene !== undefined ? v.scene : v, l = s && Array.isArray(s.lanes) ? s.lanes : null;
        this.scene = l && { all: Math.min(99, l.length), usable: Math.min(99, l.filter((x) => x && x.available === true).length), at: this.now() };
    }
    // [lineType, legacyType, dash (dm), lanes, available, status, odds]
    _beside(entry, props, edge) {
        const now = this.now(), fresh = (x) => x && now >= x.at && now - x.at < 1000 ? x : null;
        const p = props && typeof props === 'object' ? props.typeInfo || {} : {}, m = p.markingPattern || {};
        const l = entry === 0 || entry === 1 ? fresh(this.types[entry]) : null, s = fresh(this.scene);
        const dash = Number.isFinite(m.lengthMarking) && m.markingPatternInvalidFlags !== EMPTY ? whole(Math.round(m.lengthMarking * 10), 9999) : -1;
        return [p.type === 'SIGNAL_UNFILLED' ? EMPTY : p.type === undefined ? -1 : typeof p.type === 'string' ? typeCode(p.type) : whole(p.type, 255),
            l ? l.v : -1, dash, s ? s.all : -1, s ? s.usable : -1,
            edge ? status(edge.statusMeasurement) : -1,
            edge ? odds(edge.laneBoundaryInvalidFlags, edge.existenceProbability) * 1000 +
                odds(p.laneBoundaryTypeInfoInvalidFlags, p.existenceProbability) : -1];
    }
    _hold(source, head, k, change, angle, length, point, props, edge) {
        const p = point && typeof point === 'object' ? point : {};
        this.held[source - 1] = { at: this.now(), row: [9, source].concat(head, whole(p.commonPoint2DInvalidFlags, 255), scaled(k, 1e6),
            scaled(change, 1e8), scaled(angle, 1e4), scaled(length, 10), scaled(p.x, 100), scaled(p.y, 100), this.turning(),
            this._beside(source === 2 ? head[0] : -1, props, edge)) };
    }
    roadModel(v) {
        const ego = (v && v.egoLane) || {}, line = ego.centerLine || {}, seg = Array.isArray(line.segments) && line.segments[0];
        if (!seg || (ego.invalidFlags === EMPTY && seg.invalid_flags === EMPTY)) { this.held[0] = null; return; }
        this._hold(1, [0, whole(line.numSegments, 255), whole(ego.invalidFlags, 255), whole(seg.invalid_flags, 255), -1],
            seg.curvature, seg.curvature_change, seg.angle, seg.valid_length, line.startPoint);
    }
    // One filled front entry a message, the four in turn.
    laneBoundaries(v) {
        const list = v && Array.isArray(v.laneBoundaryFront) ? v.laneBoundaryFront : [];
        for (let n = 0; n < 4; n++) {
            const i = (this.entry + n) % 4, e = list[i];
            if (!e || typeof e !== 'object' || e.laneBoundaryInvalidFlags === EMPTY) continue;
            const base = e.baseSegment1 || {}, params = e.parametersSegment1 || {};
            this._hold(2, [i, code(e.modelQualifier), whole(e.laneBoundaryInvalidFlags, 255), whole(base.commonClothoidBaseInvalidFlags, 255),
                whole(params.commonClothoidParametersInvalidFlags, 255)], base.curvature, params.curvatureChange, base.angle,
            params.validLength, e.pointSegment1, (Array.isArray(v.laneBoundaryPropertiesFront) ? v.laneBoundaryPropertiesFront : [])[i], e);
            this.after = (i + 1) % 4;
            return;
        }
        this.held[1] = null;
    }
    // The newest of the two sources in turn, each message once.
    next(now) {
        for (const i of [1 - this.last, this.last]) {
            const h = this.held[i];
            this.held[i] = null;
            if (!h || now < h.at || now - h.at > CLOTHOID_FRESH_MS) continue;
            this.last = i;
            if (i === 1) this.entry = this.after;
            return h.row.join(',');
        }
        return null;
    }
}
// What the binding says of one subscription (kit/signals.js): the proxy
// built or not, each subscribe call thrown or not. No acknowledgement.
function subscription(subs, iface, events) {
    const s = (Array.isArray(subs) ? subs : []).filter((x) => x && x.iface === iface).pop();
    if (!s) return 0;
    if (s.error) return 5;
    const failed = Array.isArray(s.failed) ? s.failed : [];
    const a = failed.includes(events[0]), b = events.length > 1 && failed.includes(events[1]);
    return a && b ? 4 : b ? 3 : a ? 2 : 1;
}
// 3, 5 to 7 share this: the availability callback and its changes.
class Offer {
    constructor() { this.state = 0; this.ups = this.downs = 0; }
    up() { if (this.state !== 1) { this.state = 1; this.ups++; } }
    down() { if (this.state !== 2) { this.state = 2; this.downs++; } }
    took() { this.ups = this.downs = 0; }
}
// 5. RoadOutputAssistedDrivingView: is it offered, did the subscribe
// calls go through, does either event ever arrive.
class RoadOutput {
    constructor(now, subs) {
        this.now = now;
        this.subs = subs;
        this.offer = new Offer();
        this.counts = [0, 0];
        this.since = now();
        this.sent = null;
    }
    arrive(i) { this.counts[i]++; }
    due(now, out) {
        const sub = subscription(this.subs(), IFACE.road, EVENT.road), key = this.offer.state + '/' + sub;
        // At once when the offer or the subscription changes, else per interval.
        if (key === this.sent && now >= this.since && now - this.since < OFFER_MS) return;
        out.push([5, seconds(now, this.since), this.offer.state, count(this.offer.ups), count(this.offer.downs), sub,
            count(this.counts[0]), count(this.counts[1])].join(','));
        this.sent = key;
        this.since = now;
        this.counts = [0, 0];
        this.offer.took();
    }
}
// 6. The map's curvature along its links, as a candidate to compare the
// sensed lane with: only how many values of which size and sign. Which
// link, where on it and where the car is stay unread.
class MapCurvature {
    constructor(now, subs, source) {
        this.now = now;
        this.subs = subs;
        this.source = source;
        this.offer = new Offer();
        this.dropped = false;
        this.drop = null;        // set by the owner: ends the subscription
        this._reset(now());
    }
    _reset(at) {
        this.since = at;
        this.frames = 0;
        this.q = [-1, -1];
        this.pool = this.refs = 0;
        this.n = this.neg = this.zero = this.pos = this.bad = 0;
        this.bins = [0, 0, 0, 0, 0, 0];
        this.min = this.max = null;
    }
    frame(v) {
        if (this.dropped) return;
        if (++this.frames > MAP_RATE) {
            this.dropped = true;
            if (this.drop) this.drop();
            return;
        }
        if (!v || typeof v !== 'object') return;
        this.q = [code(v.eventDataQualifier), code(v.extendedQualifier)];
        const a = v.linkAttributes || {}, pool = Array.isArray(a.curvatureOnLinkPool) ? a.curvatureOnLinkPool : [];
        this.pool = Math.max(this.pool, pool.length);
        this.refs = Math.max(this.refs, Array.isArray(a.curvatureOnLinkRefs) ? a.curvatureOnLinkRefs.length : 0);
        for (let i = 0; i < pool.length && this.n + this.bad < MAP_VALUES; i++) {
            const k = pool[i] && pool[i].curvaturePerMeter;
            if (typeof k !== 'number' || !Number.isFinite(k)) { this.bad++; continue; }
            this.n++;
            if (k < 0) this.neg++; else if (k > 0) this.pos++; else this.zero++;
            const size = Math.abs(k);
            if (size > 0) {
                let b = 0;
                while (b < MAP_BINS.length && size >= MAP_BINS[b]) b++;
                this.bins[b]++;
            }
            if (this.min === null || k < this.min) this.min = k;
            if (this.max === null || k > this.max) this.max = k;
        }
    }
    due(now, out) {
        if (now >= this.since && now - this.since < MAP_MS) return;
        const sub = this.dropped ? 6 : subscription(this.subs(), IFACE.maps[this.source], [EVENT.map]);
        const micro = (k) => (k === null ? 0 : Math.max(-CAP, Math.min(CAP, Math.round(k * 1000000))));
        if (this.offer.state || sub || this.frames)
            out.push([6, this.source, seconds(now, this.since), this.offer.state, sub, count(this.frames), this.q[0], this.q[1],
                count(this.pool), count(this.refs), count(this.n), count(this.neg), count(this.zero), count(this.pos)]
                .concat(this.bins.map(count), count(this.bad), micro(this.min), micro(this.max)).join(','));
        this._reset(now);
    }
}
// 7. The speed limit the car's own sign recognition shows the driver.
// Recorded only; the speed row reads the field itself (dockdata030.js). Which values mean "none" is not established:
// until a drive shows it, only invalidFlag 0, a unit of km/h or mph and
// 1 to 254 count as a limit.
class SpeedLimit030 {
    constructor(now, subs) {
        this.now = now;
        this.subs = subs || (() => []);
        this.offer = new Offer();
        this.raw = [-1, -1, -1];
        this.arrivals = this.changes = 0;
        this.since = now();
        this.sent = null;
        this.sentAt = null;
    }
    feed(v) {
        this.arrivals++;
        const raw = v && typeof v === 'object' ? [whole(v.displaySpeedLimit, 255), code(v.displaySpeedLimitUnit), whole(v.invalidFlag, 255)] :
            [-1, -1, -1];
        if (raw.join() !== this.raw.join()) this.changes++;
        this.raw = raw;
    }
    lost() { this.raw = [-1, -1, -1]; }
    // { value, unit: 'km/h' | 'mph' } or null.
    current() {
        const [value, unit, invalid] = this.raw;
        return this.offer.state === 1 && invalid === 0 && (unit === 0 || unit === 1) && value >= 1 && value <= 254 ?
            { value, unit: unit ? 'mph' : 'km/h' } : null;
    }
    due(now, out) {
        const sub = subscription(this.subs(), IFACE.sign, [EVENT.sign]), key = this.offer.state + '/' + sub + '/' + this.raw.join();
        const waited = this.sentAt === null || now < this.sentAt ? Infinity : now - this.sentAt;
        if (waited < (key === this.sent ? SIGN_MS : SIGN_CHANGE_MS)) return;
        if (!this.offer.state && !sub && !this.arrivals) return;
        out.push([7, seconds(now, this.since), this.offer.state, sub, count(this.arrivals), count(this.changes)].concat(this.raw).join(','));
        this.sent = key;
        this.sentAt = this.since = now;
        this.arrivals = this.changes = 0;
    }
}

// 9, source 3. The car ahead from GapVehicleAhead, to compare with the one
// SichtAbsicht shows, and for when that shows no road. Recorded only: no
// unit, offset or scale is in the catalogue, and whether this car sends it
// at all, or only with ACC on, is not known.
const FRONT_MS = 1000, FRONT_FRESH_MS = 1000, FRONT_NONE = -1, FRONT_WITHHELD = -2;
const FRONT_ENUMS = {
    gapQualifier: { FUNKTION_VERFUEGBAR: 1, FUNKTION_VERFUEGBAR__MINUS__EINGESCHRAENKT: 3, FUNKTION_MELDET_FEHLER: 6,
        FUNKTION_NICHT_VERFUEGBAR: 14, SIGNAL_UNBEFUELLT: 15 },
    measured: { KEIN_ELEMENT_GEMESSEN: 0, NEUES_ELEMENT__GEMESSEN: 1, ELEMENT__GEMESSEN: 2, ELEMENT__GEMESSEN__MINUS__TEILWEISE_VERDECKT: 3,
        ELEMENT_PRAEDIZIERT: 4, FUNKTIONSSCHNITTSTELLE_IST_NICHT_VERFUEGBAR: 13, FUNKTION_MELDET_FEHLER: 14, SIGNAL_UNBEFUELLT: 15 },
    vehicle: { TYP_UNBEKANNT: 0, EINSPURIGES_FAHRZEUG: 1, ZWEISPURIGES_FAHRZEUG: 2, SIGNAL_UNGUELTIG: 3 },
    eventQualifier: { EVENT_DATA_AVAILABLE: 0, EVENT_DATA_AVAILABLE_REDUCED: 1, EVENT_DATA_NOT_AVAILABLE: 2 },
    extendedQualifier: { NORMAL_OPERATION_MODE: 0, POWER_UP_OR_DOWN: 1, SENSOR_NOT_CALIBRATED: 2, SENSOR_BLOCKED: 3, SENSOR_MISALIGNED: 4,
        BAD_SENSOR_ENVIRONMENTAL_CONDITION: 5, REDUCED_FIELD_OF_VIEW: 6, INPUT_NOT_AVAILABLE: 7, INTERNAL_REASON: 8, EXTERNAL_DESTORTION: 9,
        BEGINNING_BLOCKAGE: 10, SELFTEST: 11, STANDBY: 12, EXTERNAL_FAILURE: 13, EVENT_DATA_INVALID_OR_TIMEOUT: 15 },
    object: { PEDESTRIAN: 0, CYCLIST: 1, BIKE_MOTORBIKE_MOPED: 2, CAR_WITH_OR_WITHOUT_TRAILER: 3, TRUCK_BUS_VAN: 4,
        OTHER_VEHICLE_CUSTOMARY_ROAD_USER_ACCORDING_TO_SCENE_CATALOGUE: 5, ROAD_BOUNDARY: 6, BRIDGE: 7, UNKNOWN: 8,
        FUNKTIONSSCHNITTSTELLE_IST_NICHT_VERFUEGBAR: 253, FUNKTION_MELDET_FEHLER: 254, SIGNAL_UNBEFUELLT: 255 },
    moves: { STATIONARY_OR_PARKING_OBJECT: 0, STOPPED_OBJECT_MOVEMENT_DIRECTION_WAS_ONCOMING: 1,
        STOPPED_OBJECT_MOVEMENT_DIRECTION_WAS_SAME_AS_EGOVEHICLE: 2, STOPPED_OBJECT_MOVEMENT_DIRECTION_WAS_UNKNOWN: 3,
        MOVING_OBJECT_MOVEMENT_DIRECTION_ONCOMMING: 4, MOVING_OBJECT_MOVEMENT_DIRECTION_SAME_AS_EGOVEHICLE: 5,
        MOVING_OBJECT_MOVEMENT_DIRECTION_UNKNOWN: 6, FUNKTIONSSCHNITTSTELLE_IST_NICHT_VERFUEGBAR: 253, FUNKTION_MELDET_FEHLER: 254,
        SIGNAL_UNBEFUELLT: 255 }
};
const named = (what, x) => whole(typeof x === 'string' && Object.prototype.hasOwnProperty.call(FRONT_ENUMS[what], x) ? FRONT_ENUMS[what][x] : x, 255);
class FrontVehicle {
    constructor(now, speed, subs) {
        this.now = now;
        this.speed = speed;
        this.subs = subs;
        this.offer = new Offer();
        this.counts = [0, 0, 0];
        this.parts = [null, null, null];
        this.id = null;
        this.changes = 0;
        this.view = null;
        this.sent = null;
        this.sentAt = -Infinity;
    }
    // i: 0 GapVehicleDrivingAhead, 1 DataFrontVehicle, 2 its extension.
    take(i, v) {
        if (!v || typeof v !== 'object') return;
        this.counts[i]++;
        const at = this.now();
        if (i === 0) this.parts[0] = { at, f: [named('gapQualifier', v.qualifierFunctionVehicleDrivingAhead),
            named('measured', v.statusMeasurementVehicleDrivingAhead), whole(v.gapVehicleDrivingAhead, 255),
            named('vehicle', v.vehicleTypeVehicleDrivingAhead)] };
        else if (i === 1) {
            this.parts[1] = { at, f: [named('eventQualifier', v.qualifierEventDataFunctionFrontVehicle),
                named('extendedQualifier', v.qualifierExtendedFunctionFrontVehicle), whole(v.frontVehicleGapX, 65535),
                whole(v.frontVehicleGapY, 65535), whole(v.frontVehicleSpeedX, 65535), whole(v.frontVehicleSpeedY, 65535)] };
            const id = whole(v.frontVehicleObjectID, 255);
            if (this.id !== null && id !== this.id) this.changes++;
            this.id = id;
        } else this.parts[2] = { at, f: [named('object', v.frontVehicleExtendedObjectType), named('moves', v.frontVehicleExtendedStatusMove),
            whole(v.frontVehicleExtendedWidth, 255)] };
    }
    lost() { this.parts = [null, null, null]; this.id = null; }
    // SichtAbsicht's car ahead: the one it marks as followed, else the
    // nearest in the ego lane.
    scene(v) {
        const s = v && v.scene !== undefined ? v.scene : v, at = this.now(), ego = s && s.egoVehicle;
        if (!s || !(s.displayState === 1 || s.displayState === 'DISPLAY') || !ego || !Array.isArray(s.detectedObjects)) {
            this.view = { at, f: [FRONT_WITHHELD, FRONT_WITHHELD] };
            return;
        }
        const follows = (o) => o.highlighting === 1 || o.highlighting === 'FOLLOWING';
        const cars = s.detectedObjects.filter((o) => o && Number.isFinite(o.positionX) && Number.isFinite(o.positionY) && o.positionX > 0 &&
            (follows(o) || o.laneId === ego.laneId)).sort((a, b) => follows(b) - follows(a) || a.positionX - b.positionX);
        this.view = { at, f: cars.length ? [Math.min(9999, Math.round(cars[0].positionX * 10)),
            scaled(cars[0].positionY - (Number.isFinite(ego.positionY) ? ego.positionY : 0), 100)] : [FRONT_NONE, FRONT_NONE] };
    }
    // A record a second while anything arrives, else one per OFFER_MS, or
    // when the offer or the subscription changes.
    next(now) {
        const bad = EVENT.front.map((e) => subscription(this.subs(), IFACE.front, [e]));
        const offer = this.offer.state * 10 + (bad.includes(5) ? 5 : bad.includes(0) ? 0 : bad.includes(2) ? 2 : 1);
        const some = this.counts.some((n) => n > 0), waited = now - this.sentAt;
        if (!offer && !some) return null;
        if (waited >= 0 && waited < (some || offer !== this.sent ? FRONT_MS : OFFER_MS)) return null;
        const fresh = (p, n) => (p && now >= p.at && now - p.at < FRONT_FRESH_MS ? p.f : Array(n).fill(-1));
        const d = this.parts[1], v = this.speed ? this.speed() : null, view = this.view;
        const row = [9, 3, offer].concat(this.counts.map(count), fresh(this.parts[0], 4), fresh(d, 6), count(this.changes), fresh(this.parts[2], 3),
            d ? Math.min(9999, Math.max(0, Math.round(now - d.at))) : -1,
            view && now >= view.at && now - view.at < FRONT_FRESH_MS ? view.f : [FRONT_WITHHELD, FRONT_WITHHELD],
            typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(9999, Math.round(v * 100)) : -1);
        this.sent = offer;
        this.sentAt = now;
        this.counts = [0, 0, 0];
        this.changes = 0;
        return row.join(',');
    }
}

// 9, source 6. The objects around the car as its assistance sees them, with
// people and bicycles, which SichtAbsicht leaves out. Recorded only, to find
// the scales (none is in the catalogue) and whether this car sends it.
// A message can hold 50 objects and come many times a second: one is only
// looked at when a record is due, and a feed faster than OBJECT_RATE
// messages in OBJECT_RATE_MS is dropped for the rest of the recording.
const OBJECT_MS = 500, OBJECT_FRESH_MS = 1000, OBJECT_RATE = 300, OBJECT_RATE_MS = 10000;
const CLASSES = ['classCar', 'classTruck', 'classMotorcycle', 'classOtherVehicle', 'classBicycle', 'classPedestrian', 'classStationary', 'classUnknown'];
const OBJECT_ENUMS = {
    reference: ['FRONTLEFT', 'FRONTMIDDLE', 'FRONTRIGHT', 'SIDEMIDDLERIGHT', 'REARRIGHT', 'REARMIDDLE', 'REARLEFT', 'SIDEMIDDLELEFT', 'CENTER']
        .map((n) => 'KOBJECTREFERENCEPOINT_' + n),
    status: ['UNKNOWN', 'STANDSTILL_SINCE_DETECTION', 'STOPPED', 'MOVING'],
    direction: ['UNKNOWN', 'ONCOMING', 'CROSSING', 'MOVING_SAME_DIRECTION'],
    lane: ['UNKNOWN', 'NEXTLEFT', 'LEFT', 'EGO', 'RIGHT', 'NEXTRIGHT', 'NEXTLEFT_LEFT', 'LEFT_NEXTLEFT', 'LEFT_EGO', 'EGO_LEFT', 'NEXTRIGHT_RIGHT',
        'RIGHT_NEXTRIGHT', 'RIGHT_EGO', 'EGO_RIGHT']
};
const listed = (what, x) => { const i = typeof x === 'string' ? OBJECT_ENUMS[what].indexOf(x) : x; return whole(i, 255); };
const signed16 = (x) => (Number.isInteger(x) && x >= -32768 && x <= 32767 ? x : NO_VALUE);
const cms = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(9999, Math.round(v * 100)) : -1);
// offer: ten times `available`, plus `subscription` (0 to 2, 5, 6).
const offered = (offer, subs, iface, event, dropped) => offer.state * 10 + (dropped ? 6 : subscription(subs, iface, [event]));
class RoadObjects {
    constructor(now, speed, subs) {
        this.now = now;
        this.speed = speed;
        this.subs = subs;
        this.offer = new Offer();
        this.drop = null;        // set by the owner: ends the subscription
        this.dropped = false;
        this.arrivals = this.rate = 0;
        this.rateAt = now();
        this.last = this.view = null;
        this.turn = 0;
        this.sent = null;
        this.sentAt = -Infinity;
    }
    take(v) {
        if (this.dropped || !v || typeof v !== 'object') return;
        const now = this.now();
        this.arrivals++;
        this.last = { at: now, v };
        if (now < this.rateAt || now - this.rateAt >= OBJECT_RATE_MS) { this.rateAt = now; this.rate = 0; }
        if (++this.rate <= OBJECT_RATE) return;
        this.dropped = true;
        this.last = null;
        if (this.drop) this.drop();
    }
    lost() { this.last = null; }
    scene(v) { this.view = { at: this.now(), v }; }
    // [class, its probability].
    static kind(o) {
        const c = o.objectProperties && o.objectProperties.classification || {}, p = CLASSES.map((n) => whole(c[n], 255)), most = Math.max(...p);
        return most > 0 ? [p.indexOf(most), most] : [-1, -1];
    }
    // SichtAbsicht's objects by ID, and its car ahead; null: no road shown.
    _scene(now) {
        const w = this.view, v = w && now >= w.at && now - w.at < OBJECT_FRESH_MS ? w.v : null, s = v && v.scene !== undefined ? v.scene : v;
        if (!s || !(s.displayState === 1 || s.displayState === 'DISPLAY') || !s.egoVehicle || !Array.isArray(s.detectedObjects)) return null;
        const y0 = Number.isFinite(s.egoVehicle.positionY) ? s.egoVehicle.positionY : 0, by = new Map();
        const at = (o) => [Math.max(-9999, Math.min(9999, Math.round(o.positionX * 10))), Math.max(-9999, Math.min(9999, Math.round((o.positionY - y0) * 100)))];
        let ahead = null;
        for (const o of s.detectedObjects) {
            if (!o || !Number.isFinite(o.positionX) || !Number.isFinite(o.positionY)) continue;
            if (Number.isInteger(o.objectId)) by.set(o.objectId, at(o));
            if (o.laneId === s.egoVehicle.laneId && o.positionX > 0 && (!ahead || o.positionX < ahead.positionX)) ahead = o;
        }
        return { by, ahead: ahead && at(ahead) };
    }
    // The next object to record: in turn someone on foot or on a bicycle,
    // one SichtAbsicht shows too, and any; each of them in turn.
    _pick(list, now) {
        const scene = this._scene(now), all = list.map((o) => ({ o, kind: RoadObjects.kind(o), same: scene ? 0 : -1, at: null }));
        if (scene) {
            for (const a of all) if (scene.by.has(a.o.objectID)) { a.same = 1; a.at = scene.by.get(a.o.objectID); }
            const x = (a) => (a.o.objectPosition || {}).x, ego = all.filter((a) => listed('lane', (a.o.objectPrediction || {}).laneAssignment) === 3 && x(a) > 0)
                .sort((a, b) => x(a) - x(b))[0];
            if (ego && !ego.same && scene.ahead) { ego.same = 2; ego.at = scene.ahead; }
        }
        const groups = [all.filter((a) => a.kind[0] === 4 || a.kind[0] === 5), all.filter((a) => a.same > 0), all];
        const n = this.turn++, from = n % 3, group = groups[from].length ? groups[from] : groups.find((g) => g.length);
        return group ? group[Math.floor(n / 3) % group.length] : null;
    }
    next(now) {
        const offer = offered(this.offer, this.subs(), IFACE.objects, EVENT.objects, this.dropped), some = this.arrivals > 0, waited = now - this.sentAt;
        if (!offer && !some) return null;
        if (waited >= 0 && waited < (some || offer !== this.sent ? OBJECT_MS : OFFER_MS)) return null;
        const v = this.last && now >= this.last.at && now - this.last.at < OBJECT_FRESH_MS ? this.last.v : null;
        const list = v && Array.isArray(v.objectList) ? v.objectList.slice(0, 50).filter((o) => o && typeof o === 'object') : [];
        const pick = this._pick(list, now), q = v ? [named('eventQualifier', v.eventDataQualifier), code(v.extendedQualifierObjectList)] : [-1, -1];
        let of = [-1, -1, -1, NO_VALUE, NO_VALUE, NO_VALUE, -1, NO_VALUE, NO_VALUE, -1, -1, -1, -1, -1, -1, 0, 0];
        if (pick) {
            const o = pick.o, p = o.objectPosition || {}, m = o.objectMovement || {}, d = o.objectDimension || {};
            const status = listed('status', m.movementStatus), way = listed('direction', m.movementDirection);
            of = pick.kind.concat(whole(o.existenceProbability, 255), signed16(p.x), signed16(p.y), signed16(p.heading), listed('reference', p.referencePoint),
                signed16(m.vX), signed16(m.vY), whole(d.length, 65535), whole(d.width, 65535), whole(d.height, 65535),
                status >= 0 && status < 10 && way >= 0 && way < 10 ? status * 10 + way : -1, listed('lane', (o.objectPrediction || {}).laneAssignment),
                pick.same, pick.at || [0, 0]);
        }
        const row = [9, 6, offer, q[0] < 0 ? -1 : q[0] * 1000 + Math.max(0, q[1]), Math.min(999, this.arrivals), v ? whole(v.numberOfObjects, 255) : -1]
            .concat(of, cms(this.speed ? this.speed() : null));
        this.sent = offer;
        this.sentAt = now;
        this.arrivals = 0;
        return row.join(',');
    }
}

// 9, source 7. The traffic lights the front camera reports, one a message:
// each change of one, and each LIGHT_MS the newest, beside the car's speed.
const LIGHT_MS = 1000, LIGHT_CHANGE_MS = 300, LIGHT_NONE = 63, LIGHT_WAIT = 8, LIGHT_FIELDS = ['trafficLightPositionX', 'trafficLightPositionY',
    'trafficLightPositionZ', 'trafficLightStatus', 'trafficLightArrow', 'trafficLightIndicateDirection', 'trafficLightColor', 'qualityRecognitionTrafficLight'];
class TrafficLights {
    constructor(now, speed, subs) {
        this.now = now;
        this.speed = speed;
        this.subs = subs;
        this.offer = new Offer();
        this.arrivals = this.changes = 0;
        this.sent = null;
        this.sentAt = -Infinity;
        this.lost();
    }
    lost() {
        this.lights = new Map();
        this.known = 0;
        this.newest = null;
        this.waiting = [];
    }
    take(v) {
        if (!v || typeof v !== 'object') return;
        const now = this.now(), id = whole(v.trafficLightID, 255), f = LIGHT_FIELDS.map((n) => whole(v[n], 255)), key = f.slice(3, 7).join();
        this.arrivals++;
        let l = this.lights.get(id);
        if (!l) this.lights.set(id, l = { no: id < 0 || id === LIGHT_NONE ? -1 : this.known++, key: null });
        l.f = f;
        l.at = now;
        if (key !== l.key) {
            if (l.key !== null) this.changes++;
            l.key = key;
            l.since = now;
            // As it was when it changed; the oldest goes when many wait.
            this.waiting.push({ no: l.no, f, since: now, at: now });
            if (this.waiting.length > LIGHT_WAIT) this.waiting.shift();
        }
        this.newest = l;
    }
    next(now) {
        const offer = offered(this.offer, this.subs(), IFACE.lights, EVENT.lights), some = this.arrivals > 0, waited = now - this.sentAt;
        if (!offer && !some) return null;
        if (waited >= 0 && waited < (this.waiting.length ? LIGHT_CHANGE_MS : some || offer !== this.sent ? LIGHT_MS : OFFER_MS)) return null;
        const l = this.waiting.shift() || (some ? this.newest : null);
        const row = [9, 7, offer, count(this.arrivals), count(this.changes)].concat(l ? [l.no].concat(l.f, Math.min(9999, Math.max(0, Math.round((l.at - l.since) / 100)))) :
            [-1, -1, -1, -1, -1, -1, -1, -1, -1, -1], this.known, cms(this.speed ? this.speed() : null));
        this.sent = offer;
        this.sentAt = now;
        this.arrivals = this.changes = 0;
        return row.join(',');
    }
}

// 9, source 9. What the road view leaves out of SichtAbsicht, one lane or
// object a record, each in its turn.
const REST_MS = 500, REST_FRESH_MS = 500;
const idForm = (x) => (Number.isInteger(x) && x >= 0 ? (x <= 0xffffffff ? 0 : 1) : 2);
class SceneRest {
    constructor(now, speed) {
        this.now = now;
        this.speed = speed;
        this.view = this.bad = null;
        this.turn = 0;
        this.sentAt = -Infinity;
        this.refused = this.why = 0;
    }
    scene(v, why) {
        this.view = { at: this.now(), v };
        if (why) { this.refused++; this.why = why; this.bad = v; }
    }
    next(now) {
        if (this.refused && !(now - this.sentAt >= 0 && now - this.sentAt < REST_MS)) {
            const n = this.refused;
            this.refused = 0;
            this.sentAt = now;
            // The own lane as the last frame refused has it: why is of it.
            const v = this.bad, s = v && v.scene !== undefined ? v.scene : v, ego = s && s.egoVehicle;
            const all = ego && Array.isArray(s.lanes) ? s.lanes : null, own = all && all.find((l) => l && l.laneId === ego.laneId);
            this.bad = null;
            return [9, 9, 2, Math.min(9999, n), 0, this.why, !own ? -1 : own.available === true ? 1 : own.available === false ? 0 : 2, -1,
                NO_VALUE, NO_VALUE, NO_VALUE, -1, scaled(ego && ego.positionY, 100), NO_VALUE, scaled(own && own.width, 100),
                all ? Math.min(9999, all.length) : -1, cms(this.speed ? this.speed() : null), NO_VALUE].join(',');
        }
        const w = this.view, waited = now - this.sentAt;
        if (!w || now < w.at || now - w.at > REST_FRESH_MS || waited >= 0 && waited < REST_MS) return null;
        this.view = null;
        const s = w.v && w.v.scene !== undefined ? w.v.scene : w.v, ego = s && s.egoVehicle;
        if (!ego || !(s.displayState === 1 || s.displayState === 'DISPLAY') || !Array.isArray(s.lanes)) return null;
        const all = s.lanes.slice(0, 32).filter((l) => l && typeof l === 'object'), own = all.find((l) => l.laneId === ego.laneId);
        const lanes = all.filter((l) => l !== own);
        const objects = (Array.isArray(s.detectedObjects) ? s.detectedObjects : []).slice(0, 64)
            .filter((o) => o && typeof o === 'object' && o.laneId !== ego.laneId);
        const n = lanes.length + objects.length;
        if (!n) return null;
        // A lane, then an object, while there are both.
        const t = this.turn++, lane = lanes.length && (!objects.length || t % 2 === 0), from = lane ? lanes : objects;
        const i = (lanes.length && objects.length ? t >> 1 : t) % from.length, x = from[i], y0 = Number.isFinite(ego.positionY) ? ego.positionY : 0;
        const cm = (m) => scaled(m, 100), form = x.laneId === ego.laneId ? 3 : !lane && lanes.some((l) => l.laneId === x.laneId) ? 4 : idForm(x.laneId);
        // Where the lane, or the object's, is in the list, from the own one:
        // below 0 before it, which is to the left.
        const at = s.lanes.findIndex((l) => l && l.laneId === x.laneId), place = own && at >= 0 ? at - s.lanes.indexOf(own) : NO_VALUE;
        const row = [9, 9, lane ? 0 : 1, from.length, i, form, lane ? (x.available === true ? 1 : x.available === false ? 0 : 2) : -1,
            lane ? -1 : typeof x.classification === 'string' ? 99 : whole(x.classification, 255), cm(lane ? x.centerY : x.positionX),
            cm(Number.isFinite(lane ? x.centerY : x.positionY) ? (lane ? x.centerY : x.positionY) - y0 : null), cm(x.width),
            lane ? -1 : x.highlighting === 'NONE' ? 0 : x.highlighting === 'FOLLOWING' ? 1 : whole(x.highlighting, 255),
            cm(ego.positionY), cm(own && Number.isFinite(own.centerY) ? own.centerY - y0 : null), cm(own && own.width), all.length,
            cms(this.speed ? this.speed() : null), place];
        this.sentAt = now;
        return row.join(',');
    }
}

// 9, source 4. The turn the HUD shows: at once when it changes, else every
// TURN_MS while there is one, for its distance.
const TURN_MS = 2000, TURN_CHANGE_MS = 450;
const KINDS = ['turn', 'keep', 'lanechange', 'branch', 'roundabout', 'destination', 'transport', 'follow', 'calculating'];
const DIRS = ['STRAIGHT_ON', 'SLIGHT_LEFT', 'LEFT', 'HARD_LEFT', 'UTURN_LEFT', 'SLIGHT_RIGHT', 'RIGHT', 'HARD_RIGHT', 'UTURN_RIGHT', 'NONE',
    'BRANCH_LEFT', 'BRANCH_RIGHT', 'HIGHWAY_IN_LEFT', 'HIGHWAY_IN_RIGHT', 'HIGHWAY_IN_STRAIGHT', 'HIGHWAY_OUT_LEFT', 'HIGHWAY_OUT_RIGHT',
    'HIGHWAY_OUT_STRAIGHT', 'FORK_LEFT', 'FORK_RIGHT', 'TRIPLE_FORK_LEFT', 'TRIPLE_FORK_RIGHT', 'TRIPLE_FORK_STRAIGHT', 'OVERPASS', 'UNDERPASS',
    'CENTER', 'NOT_DIGITIZED', 'FERRY', 'CAR_TRAIN'];
const PHASES = ['NONE', 'PREANNOUNCEMENT', 'ANNOUNCEMENT', 'HIGH_GUIDING', 'HIGH_GUIDING_DETAIL'];
const laneCode = (l) => {
    if (!l) return -1;
    const way = (d) => { const i = DIRS.indexOf(d); return i < 0 || i > 9 ? 9 : i; };
    const follow = l.follows && l.follows[0] || l.follow;
    return way(follow) * 10 + way((l.others || []).find((d) => d !== follow)) + (l.hi ? 100 : 0) + (l.info === 'BLOCKED' ? 200 : 0);
};
const metre = (x) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.min(CAP, Math.round(x)) : -1);
class ShownTurn {
    // shown(): { turn, metres, calculating, recalc }, or none.
    constructor(now, shown) {
        this.now = now;
        this.shown = shown;
        this.step = 0;
        this.id = this.key = null;
        this.sentAt = -Infinity;
    }
    next(now) {
        const p = this.shown && this.shown();
        if (!p) return null;
        const t = p.turn, state = !t ? 0 : p.calculating ? 2 : p.recalc ? 3 : 1, then = t && t.then, l = t && t.lanes;
        const list = l && Array.isArray(l.lanes) ? l.lanes : [], angle = t && t.exitAngle;
        const what = !t ? [-1, -1] : [KINDS.indexOf(t.kind), DIRS.indexOf(t.dir)];
        const id = t ? what.concat(whole(t.uid, Number.MAX_SAFE_INTEGER), whole(t.exit, 99)).join() : null;
        if (id !== this.id) {
            this.id = id;
            if (t) this.step = (this.step + 1) % 1000;
        }
        const rest = [t ? PHASES.indexOf(t.phase) : -1, t ? whole(t.exit, 99) : -1, Number.isFinite(angle) ? Math.max(-360, Math.min(360, Math.round(angle))) : 999,
            t && t.side ? (t.side === 'left' ? 0 : 1) : -1, then ? KINDS.indexOf(then.kind) : -1, then ? DIRS.indexOf(then.dir) : -1, then ? metre(then.gap) : -1,
            Math.min(99, list.length), l ? whole(l.rec, 99) : -1, l ? whole(l.ccp, 99) : -1];
        for (let i = 0; i < 6; i++) rest.push(laneCode(list[i]));
        // The route being worked out is one state: its dots do not count.
        const key = [state, this.step].concat(rest).join(), waited = now - this.sentAt;
        if (waited >= 0 && waited < (key !== this.key ? TURN_CHANGE_MS : t ? TURN_MS : OFFER_MS)) return null;
        this.key = key;
        this.sentAt = now;
        rest.splice(10, 0, l && Number.isFinite(l.bar) ? Math.max(0, Math.min(100, Math.round(l.bar * 100))) : -1);
        return [9, 4, state, this.step].concat(what, metre(p.metres), rest).join(',');
    }
}

// The raw yaw rate, its qualifier (YawRateProvision's plus 100, its Float
// times 1000) and the steering angle's Float times 100, as sent.
function rawTurning(t) {
    const r = t ? t.raw() : null;
    if (!r) return [NO_VALUE, -1, NO_VALUE];
    return [scaled(r.yaw, r.float ? 1000 : 1), whole(r.qualifier, 115), scaled(r.steering, 100)];
}
// What the tilt has made of them, by the lane, by GNSS, and the steering
// (its scale: 1 or 57 for degrees or radians, signed; 0 not proven). Slopes
// in 1e-6 deg/s a unit, zeros in the raw unit (a Float's times 1000).
function tiltState(t) {
    const s = t.state(), k = s.source === 2 ? 1000 : 1, few = (n) => Math.min(999, n);
    const line = (l, n) => [scaled(l ? l.slope : null, 1e6), scaled(l ? l.zero : null, k), l ? Math.round(l.r2 * 100) : -1].concat(n.map(few));
    return [s.source, s.proven, scaled(s.still, k)].concat(line(s.lane, s.laneN), line(s.gnss, s.gnssN), Math.trunc(s.steering),
        scaled(s.steer ? 1 / s.steer.slope : null, 1), s.steer ? Math.round(s.steer.r2 * 100) : -1, s.steerN.map(few),
        s.interval === null ? -1 : count(Math.round(s.interval)));
}
// opts: now(), speed() (m/s or null), subs() (the binding's
// subscriptions), turning (turning030.js, or none), shown() (the turn on
// the HUD), load(now) (load030.js take()), route() and call()
// (maproad030.js), or none of them.
class RoadRecord {
    constructor(opts) {
        const now = this.now = opts.now, subs = opts.subs || (() => []);
        this.turning = new Turning(now, opts.speed);
        this.pairs = new LegacyPairs(now, () => this.turning.fields().concat(rawTurning(opts.turning)));
        this.tilt = opts.turning || null;
        this.tiltSeen = 0;
        this.clothoids = new Clothoids(now, () => this.turning.fields());
        this.masks = new MaskCounts(now);
        this.road = new RoadOutput(now, subs);
        this.maps = [new MapCurvature(now, subs, 0), new MapCurvature(now, subs, 1)];
        this.sign = new SpeedLimit030(now, subs);
        this.front = new FrontVehicle(now, opts.speed, subs);
        this.shown = new ShownTurn(now, opts.shown);
        this.objects = new RoadObjects(now, opts.speed, subs);
        this.lights = new TrafficLights(now, opts.speed, subs);
        this.rest = new SceneRest(now, opts.speed);
        this.mapOffers = { link: new Offer(), path: new Offer(), position: new Offer(), ccp: new Offer(), lanes: new Offer(), sides: new Offer() };
        this.map = new MapRoad({ now, speed: opts.speed, subs, route: opts.route, call: opts.call }, this.mapOffers, subscription);
        this.own = this.first = 0;
        this.load = opts.load || (() => null);
        this.log = opts.log || (() => null);
        this.logAt = null;
        this.queue = [];
        this.stalled = 0;
        this.sentAt = this.helloAt = null;
        this.stat = false;
        this.bend = false;
    }
    // A BMW pop-up came up: which, and what nav.js popupFound() made of the list.
    popup(no, found) { if (this.queue.length < 16) this.queue.push([9, 8, whole(no, 9999)].concat(found).join(',')); }
    roadModel(v) { this.masks.roadModel(v); this.clothoids.roadModel(v); }
    laneBoundaries(v) { this.masks.laneBoundaries(v); this.clothoids.laneBoundaries(v); }
    // Of the car ahead, the turn, the lights and the objects the next that is
    // due, at most two of them running, so that a Legacy pair or a clothoid
    // (these two in turn) follows; or whichever there is.
    _own(now) {
        const all = [this.rest, this.front, this.shown, this.map, this.lights, this.objects];
        for (let i = 0; i < all.length; i++) {
            const record = all[(this.first + i) % all.length].next(now);
            if (record) { this.first = (this.first + i + 1) % all.length; this.own++; return record; }
        }
        return null;
    }
    _sample(now) {
        return this.own < 2 && this._own(now) || this._line(now) || this._own(now);
    }
    _line(now) {
        this.own = 0;
        const from = this.bend ? [this.clothoids, this.pairs] : [this.pairs, this.clothoids];
        for (const source of from) {
            const record = source.next(now);
            if (record) { this.bend = source === this.pairs; return record; }
        }
        return null;
    }
    // The next record, or null: none due, or the last went under GEO_MS ago.
    next() {
        const now = this.now();
        if (this.sentAt !== null && now >= this.sentAt && now - this.sentAt < GEO_MS) return null;
        const changed = this.tilt ? this.tilt.changed : 0;
        if (this.helloAt === null || now < this.helloAt || now - this.helloAt >= HELLO_MS || changed !== this.tiltSeen) {
            this.helloAt = now;
            this.tiltSeen = changed;
            this.queue.push([8, VERSION].concat(this.tilt ? tiltState(this.tilt) : []).join(','));
        }
        if (this.queue.length < 16) {
            this.masks.due(now, this.queue);
            this.road.due(now, this.queue);
            this.maps.forEach((m) => m.due(now, this.queue));
            this.sign.due(now, this.queue);
            const load = this.load(now);
            if (load) this.queue.push([9, 5].concat(load).join(','));
            if (this.logAt === null || now < this.logAt || now - this.logAt >= LOG_MS) {
                const log = this.log();
                if (log) { this.logAt = now; this.queue.push([9, 12].concat(log).join(',')); }
            }
            const stall = stalls.after(this.stalled);
            if (stall) { this.stalled = stall.no; this.queue.push([9].concat(stall.row).join(',')); }
        }
        // Counts and samples take turns, so neither waits on the other.
        const sample = !this.queue.length || this.stat ? this._sample(now) : null;
        const record = sample || this.queue.shift();
        if (!record) return null;
        this.stat = !sample;
        this.sentAt = now;
        return record;
    }
}
// Offline: one "G65 geo16" record as { type, name, values: { field: n } },
// or null when it is none of this version's.
function decodeGeo(text) {
    if (typeof text !== 'string' || text.length > GEO_BYTES || !/^[1-9](,(0|-?[1-9]\d{0,5})){1,23}$/.test(text)) return null;
    const f = text.split(',').map(Number), map = f[0] === 9 && f[1] === 11 ? WHICH[f[2]] : null;
    const t = map ? { name: map.name, fields: HEAD.concat(map.fields) } :
        f[0] === 9 && f[1] >= 3 ? [FRONT, TURN, LOAD, OBJECT, LIGHT, POPUP, REST, STALL, null, LOG][f[1] - 3] : TYPES[f[0]];
    // Before version 4 type 9 ended at the speed.
    if (f[0] === 9 && f[1] < 3 && f.length === 17) f.push(-1, -1, -1, -1, -1, -1, -1);
    // Before version 5 type 1 ended at the speed and type 8 was the version.
    if (f[0] === 1 && f.length === 21) f.push(NO_VALUE, -1, NO_VALUE);
    // Before version 10 sources 9 and 10 ended earlier.
    if (f[0] === 9 && f[1] === 9 && f.length === 17) f.push(NO_VALUE);
    if (f[0] === 9 && f[1] === 10 && f.length === 8) f.push(-1, -1);
    // And before version 12 source 10 again.
    if (f[0] === 9 && f[1] === 10 && f.length === 10) f.push(-1, -1, -1);
    if (f[0] === 8 && f.length === 2) return { type: 8, name: t.name, values: { version: f[1] } };
    if (!t || f.length !== t.fields.length + 1) return null;
    const values = {};
    t.fields.forEach((name, i) => { values[name] = f[i + 1]; });
    return { type: f[0], name: t.name, values };
}
module.exports = { RoadRecord, FrontVehicle, FRONT, RoadObjects, OBJECT, TrafficLights, LIGHT, POPUP, SceneRest, REST, STALL, LOG, ShownTurn, TURN, LOAD, KINDS, DIRS, PHASES, LegacyPairs, Clothoids, Turning, MaskCounts, RoadOutput, MapCurvature, SpeedLimit030, Offer, subscription, decodeGeo,
    TYPES, IFACE, EVENT, VERSION, GEO_MS, GEO_FIELDS, GEO_BYTES, MATCH_MS, PAIR_MS, LONE_MS, MASK_MS, OFFER_MS, MAP_MS, SIGN_MS,
    SIGN_CHANGE_MS, MAP_RATE, MAP_VALUES, YAW_NONE, NO_VALUE, CLOTHOID_FRESH_MS };
