// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The driver-assistance display state the G65 sHUD scene takes from SAND
// DriverAssistanceLateral and the road attributes (g65scene/data-map.md
// §2, §4.2), read from the 030 interfaces that carry it. Read-only:
// events and notifiers, never a setter or a method.
//
//   lateral   AssistedDrivingViewLateralFunctionInput (sid 12545), event
//             lateralFunctionInputAssistedDrivingView: lsaState (the
//             emergency corridor, RGA 21/22), swaPhase, algState and the
//             lane-guiding object IDs. Source-timed.
//   lca       AssistedDrivingViewLateralCollisionAvoidance (sid 12355),
//             event assistedDrivingViewLcaInput: the lane change warning
//             left and right, up to three object IDs a side. Source-timed.
//   arrows, hoo, markings, wheel
//             DisplayDriverAssistanceLateralCoordinated (sid 13577),
//             notifiers displayArrows, displayHooSymbol, displayLaneMarkings,
//             displaySteeringWheel. No source time: arrival only, and the
//             E2E counter must move for a notification to renew one.
//   street    RoadOutputAssistedDrivingView (sid 12718), event
//             roadSegmentUpdate: the street type along the most probable
//             path. Source-timed. Earlier drives never received it.
//
// Every value fails closed. A value is used only while its lease runs:
// unknown enums, invalid qualifiers, a duplicate, a source time that goes
// back or arrives late, and a provider that goes away all leave it
// unknown, and every lease has a hard cutoff. view() gives only fresh
// values; the scene maps unknown to hidden. Nothing here runs per frame
// or ticks the HUD: the HUD's own tick samples view().
//
// Unverified (no drive yet): every enum's meaning beyond its name, the
// object ID space (that these IDs are SichtAbsicht's detectedObjects
// objectId), whether the Coordinated fields notify cyclically, and the
// rates. Each source logs its raw values when they change, up to
// LOG_LIMIT lines a run, so a drive can calibrate them.
const IFACE = {
    lateral: 'de.bmw.dass.pad.communication.AssistedDrivingViewLateralFunctionInput',
    lca: 'de.bmw.dass.driverassistanceapplications.AssistedDrivingViewLateralCollisionAvoidance',
    coordinated: 'de.bmw.dass.driverassistanceapplications.DisplayDriverAssistanceLateralCoordinated',
    road: 'de.bmw.dass.pad.communication.RoadOutputAssistedDrivingView'
};
const EVENT = { lateral: 'lateralFunctionInputAssistedDrivingView', lca: 'assistedDrivingViewLcaInput',
    street: 'roadSegmentUpdate' };
const FIELD = { arrows: 'displayArrows', hoo: 'displayHooSymbol', markings: 'displayLaneMarkings',
    wheel: 'displaySteeringWheel' };
// Hard cutoffs. Source-timed events: the newest sample's age on the
// source clock (through the best observed offset) and since its arrival.
// 600 ms rides out the 300-500 ms stalls seen on SichtAbsicht; the G65's
// SAND watchdog allows 1200 ms. A sample later than LATE_MS behind the
// best observed delay is dropped.
const TIMED_MS = 600, LATE_MS = 400, FIELD_MS = 1000, STREET_MS = 2000;
// The two monotonic clocks drift: the best offset may rise this much per
// ms (as traffic030.js).
const RISE = 0.001;
// A takeover or lane departure warning keeps the road withdrawn this long
// after its last sample, unless a fresh sample ends it first.
const WARN_HOLD_MS = 2000;
// CommonCRCCounter is a UInt16 that counts up and wraps; notifications are
// unreliable (UDP), so they may come late or out of order. Each field keeps
// a watermark: the newest counter seen and when any sample last arrived,
// apart from when its value expires. A sample is new only when its counter
// is 1 to COUNTER_STEP ahead of the watermark; a repeated counter never
// renews anything (a frozen provider), an older one is ignored. After the
// provider went away, or SEQ_GAP_MS without a sample, the stream is learnt
// again and trusted only from its second forward sample: the first one may
// be a late packet. A trusted stream that is replaced without an outage (a
// provider restart) is taken over after COUNTER_RELEARN forward samples of
// the new sequence with none of the old one between them.
//
// strict, for numbers and pictures alone (a warning must not wait for it):
// a few old messages, said over and over or read late in a burst, look like
// a restart every time; a provider does not. So a counter is new only when
// it ran on no faster than messages can come, also after a pause, against
// the counter trusted before it (base). One refused for that stays so when
// it is said again: time alone makes nothing new. Another sequence is taken over only
// after RELEARN_MS of it, going on no faster either, and each time takes
// RELEARN_MORE times more samples than the last.
const COUNTER_MOD = 65536, COUNTER_STEP = 256, SEQ_GAP_MS = 1000, COUNTER_RELEARN = 3, RELEARN_MORE = 4, RELEARN_MS = 1000;
// No cyclic message comes more often than every FASTEST_MS; a few may have
// been lost and the next ones read at once.
const FASTEST_MS = 10, LOST = 8, REFUSED_MAX = 256;
const distance = (c, base) => (c - base + COUNTER_MOD) % COUNTER_MOD;
const ahead = (c, base) => { const d = distance(c, base); return d >= 1 && d <= COUNTER_STEP; };
// Later than base, however far.
const after = (c, base) => within(c, base, COUNTER_MOD);
// Later than base, by no more than room.
const within = (c, base, room) => { const d = distance(c, base); return d >= 1 && d < COUNTER_MOD / 2 && d <= room; };
// Later than base, which came ms ago, and by no more than that allows.
const soon = (c, base, ms) => within(c, base, LOST + ms / FASTEST_MS);
// How far the trusted counter may have run on by now. What is over of it
// stays for the messages read right behind (a stall, then its queue); past
// that only LOST of it does, and time alone fills it up again.
const room = (w, now) => {
    const ms = now - w.at;
    return (ms < FASTEST_MS ? w.over : Math.min(LOST, w.over)) + ms / FASTEST_MS;
};
const refuse = (w, c) => {
    w.refused.add(c);
    if (w.refused.size > REFUSED_MAX) w.refused.delete(w.refused.values().next().value);
};
// The newest counter trusted, or null.
const trusted = (w) => !w ? null : w.trusted ? w.c : w.base;
// The E2E counter watermark of a field, in counters[kind]: 'new', 'dup',
// 'old' or 'learn' (not yet trusted).
function sequence(counters, kind, c, now, strict) {
    const w = counters[kind];
    if (!w || now < w.seen || now - w.seen >= SEQ_GAP_MS) {
        counters[kind] = { c, seen: now, trusted: false, alt: null, altN: 1, first: c, from: now,
            at: w && now >= w.at ? w.at : now, over: w ? w.over : LOST, refused: w ? w.refused : new Set(),
            base: strict ? trusted(w) : null, need: w ? w.need : COUNTER_RELEARN };
        return 'learn';
    }
    w.seen = now;
    // One more of a sequence not trusted yet, or the first of another.
    const count = (last) => {
        if (ahead(c, last) && (!strict || soon(c, w.first, now - w.from))) w.altN++;
        else { w.altN = 1; w.first = c; w.from = now; }
    };
    const trust = (over) => {
        w.trusted = true;
        w.c = c;
        w.at = now;
        w.over = over;
        w.alt = null;
        return 'new';
    };
    if (!w.trusted) {
        if (c === w.c) return 'dup';
        // A lower counter replaces the candidate (the first may have been a
        // late packet, or the provider restarted).
        count(w.c);
        w.c = c;
        if (w.altN < 2) return 'learn';
        if (w.base === null) return trust(LOST);
        const left = room(w, now);
        if (within(c, w.base, left) && !w.refused.has(c)) return trust(left - distance(c, w.base));
        refuse(w, c);
        if (w.altN < w.need || now - w.from < RELEARN_MS) return 'learn';
        w.need *= RELEARN_MORE;
        return trust(LOST);
    }
    if (c === w.c) return 'dup';
    // Said again: time alone does not make it new.
    if (c === w.alt) return 'old';
    const left = room(w, now);
    if (strict ? within(c, w.c, left) && !w.refused.has(c) : ahead(c, w.c)) return trust(strict ? left - distance(c, w.c) : LOST);
    if (strict) refuse(w, c);
    if (w.alt === null) { w.altN = 1; w.first = c; w.from = now; } else count(w.alt);
    w.alt = c;
    if (w.altN < w.need || (strict && now - w.from < RELEARN_MS)) return 'old';
    if (strict) w.need *= RELEARN_MORE;
    return trust(LOST);
}
const LOG_LIMIT = 8, SILENT_MS = 10000, RATE_SAMPLES = 20;
// roadSegmentUpdate is large (50 lane segments of 100 vertices): the
// binding decodes all of it for the few fields read here. The street type
// needs about one a second; a source that sends one more often than every
// STREET_MIN_MS on average costs more CPU than the lane layer is worth on
// the contended MGU, so it is unsubscribed for the rest of the run.
const STREET_MIN_MS = 250;

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// An enum given by name or number (030 bindings deliver both): its value,
// or -1. names: [name, ...] (value = index) or { name: value }.
function decoder(names) {
    const map = Array.isArray(names) ? names.reduce((m, n, i) => { if (n) m[n] = i; return m; }, {}) : names;
    const values = new Set(Object.keys(map).map((k) => map[k]));
    return (v) => typeof v === 'string' ? (own(map, v) ? map[v] : -1) : Number.isInteger(v) && values.has(v) ? v : -1;
}
const LSA_STATE = decoder({ NOT_EQUIPPED: 0, OFF_NOT_READY: 1, OFF_READY: 2, OFF_SENSOR_BLINDNESS: 3, ACTIVE_STANDBY: 4,
    ACTIVE_CONTROL_STOPPING_FUNCTION: 5, STOPPINGFUNCTION_LATERAL_LONGITUDINAL: 6, STOPPINGFUNCTION_LONGITUDINAL: 7,
    STOPPINGFUNCTION_LATERAL: 8, STOPPINGFUNCTION_LONGITUDINAL_FORCE_DEACTIVATION: 9, ACTIVE_FORCE_DEACTIVATED: 10,
    NO_TARGET: 11, FOLLOW_OBJECT: 12, FOLLOW_LANE: 13, FOLLOW_LANE_WITH_OBJECT: 14, HOO_FOLLOW_LANE: 15,
    HOO_FOLLOW_OBJECT: 16, HOO_FOLLOW_LANE_WITH_OBJECT: 17, EMERGENCYSTOPASSISTANT_FOLLOW_LANE: 18,
    EMERGENCYSTOPASSISTANT_FOLLOW_OBJECT: 19, LANECHANGEASSISTANT: 20, RGA_LANEBOUNDARY_RIGHT: 21,
    RGA_LANEBOUNDARY_LEFT: 22, ERROR: 255 });
const SWA_PHASE = decoder(['SWA_NOT_ACTIVE', 'SWA_PREPARATION_LEFT', 'SWA_PREPARATION_RIGHT', 'SWA_LANECHANGE_LEFT',
    'SWA_LANECHANGE_RIGHT', 'SWA_CANCELLATION_LEFT', 'SWA_CANCELLATION_RIGHT', 'SWA_STANDBY_LEFT', 'SWA_STANDBY_RIGHT']);
const ALG_STATE = decoder(['ALG_OFF', 'ALG_ERROR', 'ALG_TERMINATED', 'ALG_NOT_AVAILABLE', 'ALG_AVAILABLE',
    'ALG_STANDBY_LEFT', 'ALG_STANDBY_RIGHT', 'ALG_GAPSYNC_REQUEST_LEFT', 'ALG_GAPSYNC_REQUEST_RIGHT',
    'ALG_GAPSYNC_SELECTED_LEFT', 'ALG_GAPSYNC_SELECTED_RIGHT', 'ALG_GAPSYNC_COMPLETED_LEFT',
    'ALG_GAPSYNC_COMPLETED_RIGHT', 'ALG_GAPSYNC_COMPLETED_LATERALOFFSET_LEFT',
    'ALG_GAPSYNC_COMPLETED_LATERALOFFSET_RIGHT']);
const LCW_QUALIFIER = decoder({ FUNCTION_AVAILABLE: 1, FUNCTION_AVAILABLE_REDUCED: 3, FUNCTION_NOT_AVAILABLE_ERROR: 6,
    FUNCTION_ACTIVE: 9, FUNCTION_ACTIVE_REDUCED: 11, FUNCTION_NOT_AVAILABLE: 14, INVALID: 15 });
const LCW_LEFT = decoder(['NO_WARNING_LEFT', 'WARNING_LEFT', 'ACUTE_WARNING_LEFT', 'ACUTE_WARNING_LEFT_AND_STEERING']);
const LCW_RIGHT = decoder(['NO_WARNING_RIGHT', 'WARNING_RIGHT', 'ACUTE_WARNING_RIGHT',
    'FUNCTION_ACTIVE_ACUTE_WARNING_RIGHT_AND_STEERING']);
const QUALIFIER = decoder({ EVENT_DATA_AVAILABLE: 0, EVENT_DATA_AVAILABLE_REDUCED: 1, EVENT_DATA_NOT_AVAILABLE: 2,
    EVENT_DATA_INVALID_OR_TIMEOUT: 255 });
const DISPLAY = decoder(['NO_DISPLAY', 'DISPLAY']);
const ARROW_COLOR = decoder(['STANDARD', 'REDUCED', 'EMPHASIZED', 'STRONGLY_EMPHASIZED']);
const ARROW_CHARACTER = decoder(['STANDARD', 'EXPANDED']);
const ARROW_ANIMATION = decoder(['NO_ANIMATION', 'ANIMATION']);
const PREPARATION = decoder(['NO_DISPLAY', 'LATERAL_OFFSET_LEFT', 'LATERAL_OFFSET_RIGHT']);
const HOO_SYMBOL = decoder(['OFF', 'READY', 'STANDBY', 'ACTIVE']);
const MARKING_COLOR = decoder(['STANDARD', 'REDUCED', 'EMPHASIZED']);
const MARKING_CHARACTER = decoder(['NO_TRAVERSABLE', 'TRAVERSABLE']);
const LATERAL_WARNING = decoder(['NO_WARNING', 'WARNING']);
const WHEEL_COLOR = decoder(['DISPLAY_NON_AVAILABILITY', 'DISPLAY_ACTIVE_GUIDING', 'DISPLAY_REDUCED_AVAILABILITY',
    'DISPLAY_WARNING']);
const WHEEL_ANIMATION = decoder(['NO_ANIMATION', 'BLINKING']);
const SYNC = decoder({ KSTDTIMESTAMPSYNCSTATE_INSYNC: 0, KSTDTIMESTAMPSYNCSTATE_NOTINSYNC: 1,
    KSTDTIMESTAMPSYNCSTATE_INVALID: 255 });
const STREET = decoder(['TRACK', 'TRAFFIC_CALMING_ZONE_BOTH_DIRECTIONS', 'TRAFFIC_CALMING_ZONE_ONE_WAY',
    'RESIDENTIAL_AREA_BOTH_DIRECTIONS', 'RESIDENTIAL_AREA_ONE_WAY', 'URBAN_BOTH_DIRECTIONS', 'URBAN_ONE_WAY',
    'URBAN_WITH_PHYSICAL_DIVIDER', 'URBAN_MOTORWAY', 'URBAN_MOTORWAY_WITH_PHYSICAL_DIVIDER', 'RURAL_ROAD',
    'RURAL_ROAD_WITH_PHYSICAL_DIVIDER', 'HIGHWAY', 'HIGHWAY_WITH_PHYSICAL_DIVIDER', 'HIGHWAY_ENTRANCE', 'HIGHWAY_EXIT',
    'HIGHWAY_ENTRANCE_AND_EXIT', 'MOTORWAY', 'MOTORWAY_ENTRANCE', 'MOTORWAY_EXIT', 'MOTORWAY_ENTRANCE_AND_EXIT',
    'FERRY', 'RACE_TRACK']);

const uint32 = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
// An object ID: 0 (≈ none) and 0xFFFFFFFF (≈ invalid) are no object.
const objectId = (v) => uint32(v) && v !== 0 && v !== 0xffffffff ? v : null;
// StdTimestamp in ms, or null: missing, out of range, all zero (≈ unfilled)
// or flagged INVALID.
function stampOf(t) {
    if (!t || typeof t !== 'object' || !uint32(t.seconds) || !uint32(t.nanoseconds) || t.nanoseconds >= 1e9) return null;
    const sync = SYNC(t.sync_state);
    if (sync !== 0 && sync !== 1) return null;
    if (t.seconds === 0 && t.nanoseconds === 0) return null;
    return t.seconds * 1000 + t.nanoseconds / 1e6;
}
const qualifierOk = (q) => { const n = QUALIFIER(q); return n === 0 || n === 1; };
const EXTENDED = decoder({ NORMAL_OPERATION_MODE: 0, POWER_UP_OR_DOWN: 1, SENSOR_NOT_CALIBRATED: 2, SENSOR_BLOCKED: 3,
    SENSOR_MISALIGNED: 4, BAD_SENSOR_ENVIRONMENTAL_CONDITION: 5, REDUCED_FIELD_OF_VIEW: 6, INPUT_NOT_AVAILABLE: 7,
    INTERNAL_REASON: 8, EXTERNAL_DESTORTION: 9, BEGINNING_BLOCKAGE: 10, SELFTEST: 11, STANDBY: 12, EXTERNAL_FAILURE: 13,
    EVENT_DATA_INVALID_OR_TIMEOUT: 255 });

// G65 mappings (data-map §4.2). Ours, by the names.
// ActiveLaneGuidingState: STANDBY or GAPSYNC_REQUEST → UPCOMING; SELECTED
// or COMPLETED (with or without the lateral offset) → SELECTED; ALG_OFF
// to ALG_AVAILABLE → OFF.
const ALG_G65 = ['OFF', 'OFF', 'OFF', 'OFF', 'OFF', 'UPCOMING_LEFT', 'UPCOMING_RIGHT', 'UPCOMING_LEFT', 'UPCOMING_RIGHT',
    'SELECTED_LEFT', 'SELECTED_RIGHT', 'SELECTED_LEFT', 'SELECTED_RIGHT', 'SELECTED_LEFT', 'SELECTED_RIGHT'];
function algState(n) { return ALG_G65[n] || null; }
// LaneChangeState from swaPhase: PREPARATION → SEARCH, LANECHANGE →
// ACTIVE, CANCELLATION → BLOCKED (≈), NOT_ACTIVE and STANDBY → OFF.
const SWA_G65 = ['OFF', 'SEARCH_LEFT', 'SEARCH_RIGHT', 'ACTIVE_LEFT', 'ACTIVE_RIGHT', 'BLOCKED_LEFT', 'BLOCKED_RIGHT',
    'OFF', 'OFF'];
function laneChange(n) { return SWA_G65[n] || null; }
// The SWA qualifier (QualifierFunctionSWAEnum) and the phases it allows.
// The phase counts only when the qualifier confirms the function works and
// agrees with it: unavailable (96, 224), unfilled (255), unknown or a
// contradicting pair leave the lane change unknown.
const SWA_STATE = decoder({ FUNKTION_BEREIT: 16, FUNKTION_NICHT_VERFUEGBAR_FEHLER: 96, FUNKTION_AKTIV_NICHT_REGELND: 144,
    FUNKTION_AKTIV_SPURWECHSEL_INITIIERT: 145, FUNKTION_AKTIV_SPURWECHSEL_DURCHGEFUEHRT: 146,
    FUNKTION_AKTIV_SPURWECHSEL_BEENDET: 147, FUNKTION_AKTIV_SPURWECHSEL_ABGEBROCHEN: 148, FUNKTION_NICHT_VERFUEGBAR: 224,
    SIGNAL_UNBEFUELLT: 255 });
const SWA_PHASES = { 16: [0, 7, 8], 144: [0, 1, 2, 7, 8], 145: [1, 2, 3, 4], 146: [3, 4], 147: [0, 7, 8], 148: [0, 5, 6] };
function swaChange(state, phase) {
    const allowed = SWA_PHASES[state];
    return allowed && allowed.indexOf(phase) >= 0 ? laneChange(phase) : null;
}
// emergencyLaneState from lsaState: RGA_LANEBOUNDARY_LEFT 22 → LEFT,
// RGA_LANEBOUNDARY_RIGHT 21 → RIGHT, any other known state → none.
function emergency(n) { return n === 22 ? 'LEFT' : n === 21 ? 'RIGHT' : n >= 0 ? 'NONE' : null; }
// neighborLaneWarning: ACUTE (2) and ACUTE…AND_STEERING (3) warn; the
// non-acute WARNING (1) has no G65 counterpart. Both sides acute: no G65
// counterpart either (one band at a time): none. Only while the function
// is active (qualifier FUNCTION_ACTIVE or FUNCTION_ACTIVE_REDUCED).
function lcwSide(q, left, right) {
    if (q !== 9 && q !== 11) return 'NONE';
    const l = left >= 2, r = right >= 2;
    return l && !r ? 'LEFT' : r && !l ? 'RIGHT' : 'NONE';
}
// keepLaneStyle from displayHooSymbol: ACTIVE → HOO, READY → HOO_AVAILABLE,
// OFF and STANDBY → NORMAL.
function hooStyle(n) { return n === 3 ? 'HOO' : n === 1 ? 'HOO_AVAILABLE' : n === 0 || n === 2 ? 'NORMAL' : null; }
// KeepLaneState from one side of displayLaneMarkings: NO_DISPLAY →
// INACTIVE; DISPLAY with STANDARD → ACTIVE, REDUCED → STANDBY,
// EMPHASIZED → WARNING.
function keepLane(display, color) {
    if (display === 0) return 'INACTIVE';
    if (display !== 1) return null;
    return ['ACTIVE', 'STANDBY', 'WARNING'][color] || null;
}
// The ALC arrow from displayArrows, where it maps directly: which side
// shows (visibility and direction). Colour (REDUCED → GREY, else GREEN)
// and size (EXPANDED → BIG, else SMALL) are ≈; arrow() in the scene
// prefers the G65 rule's colour and size when it points the same way.
// Both sides at once has no G65 counterpart: hidden.
function arrowDisplay(a) {
    if (a.left === 1 && a.right === 1) return { visible: false, both: true };
    if (a.left !== 1 && a.right !== 1) return { visible: false };
    const left = a.left === 1;
    const color = left ? a.colorLeft : a.colorRight, character = left ? a.characterLeft : a.characterRight;
    return { visible: true, dir: left ? 1 : -1, colour: color === 1 ? 'GREY' : 'GREEN', size: character === 1 ? 'BIG' : 'SMALL' };
}

// Street type along the most probable path (data-map §2): the ego lane
// segment's type, and the first different type ahead with its distance:
// the summed segmentLength from the ego segment's start (the ego position
// in it is unknown, so this is up to one segment long). Successors: the
// one on the MPP, else the only one. null without a usable ego segment.
function street(d) {
    const segs = d && d.laneSegments, i0 = d && d.egoVehicleLaneSegmentIndex;
    if (!Array.isArray(segs) || segs.length > 50 || !Number.isInteger(i0) || !segs[i0]) return null;
    const cur = STREET(segs[i0].roadType);
    if (cur < 0) return null;
    const out = { current: cur, next: null, distance: null };
    const seen = new Set();
    let at = 0, i = i0;
    while (!seen.has(i)) {
        seen.add(i);
        const s = segs[i], length = s.segmentLength;
        if (!Number.isFinite(length) || length < 0 || length > 10000) return out;
        at += length;
        const next = (Array.isArray(s.successorLaneSegmentIndices) ? s.successorLaneSegmentIndices : [])
            .filter((k) => Number.isInteger(k) && segs[k] && !seen.has(k));
        const mpp = next.filter((k) => segs[k].isPartOfMpp === true);
        const k = mpp.length === 1 ? mpp[0] : mpp.length === 0 && next.length === 1 ? next[0] : null;
        if (k === null) return out;
        const t = STREET(segs[k].roadType);
        if (t < 0) return out;
        if (t !== cur) return Object.assign(out, { next: t, distance: at });
        i = k;
    }
    return out;
}
// The G65 lane-layer visibility (RoadGeometryStateUseCase
// calculateLaneLayerVisibility; scene-spec §6.1) on the current and next
// street type. Motorway class: MOTORWAY, URBAN_MOTORWAY (+ divider), the
// G65's MOTORWAY, CITY_MOTORWAY (+ dividing). Entry/exit:
// MOTORWAY_ENTRANCE, _EXIT, _ENTRANCE_AND_EXIT.
const MOTORWAY = new Set([17, 8, 9]), RAMP = new Set([18, 19, 20]);
const ENTRY_MAX = 300, ENTRY_MIN = 100, EXIT = 150;
function laneLayerVisible(previous, s, dynamic) {
    if (!s) return false;
    if (MOTORWAY.has(s.current)) return true;
    if (!RAMP.has(s.current)) return false;
    if (s.next !== null && s.distance !== null) {
        if (MOTORWAY.has(s.next) && (s.distance <= ENTRY_MIN || (!dynamic && s.distance <= ENTRY_MAX))) return true;
        if (!MOTORWAY.has(s.next) && s.distance <= EXIT) return false;
    }
    return !!previous;
}

// The best offset between a source clock and ours, as traffic030.js keeps
// it. take() is 'new' for a new sample in order and on time, 'dup' for a
// repeated source time (it renews nothing), 'bad' otherwise (late, or a
// source time that went back: the history starts again).
class Clock {
    constructor() { this.reset(); }
    reset() { this.origin = null; this.originAt = null; this.stamp = null; this.arrived = null; }
    take(stamp, now) {
        if (stamp === null) return 'bad';
        if (this.stamp !== null) {
            if (stamp === this.stamp) return 'dup';
            if (stamp < this.stamp || now < this.arrived) { this.reset(); return 'bad'; }
        }
        const offset = now - stamp;
        if (this.origin === null || now < this.originAt) {
            this.origin = offset;
            this.originAt = now;
        } else {
            const rise = Math.floor(RISE * (now - this.originAt));
            if (rise > 0) {
                this.origin += rise;
                this.originAt += rise / RISE;
            }
            if (offset <= this.origin) {
                this.origin = offset;
                this.originAt = now;
            }
        }
        this.stamp = stamp;
        this.arrived = now;
        return offset - this.origin < LATE_MS ? 'new' : 'bad';
    }
    // The newest sample's age on the source clock.
    age(now) { return this.stamp === null ? Infinity : now - this.origin - this.stamp; }
}

const KINDS = ['lateral', 'lca', 'arrows', 'hoo', 'markings', 'wheel', 'street'];
const TIMED = { lateral: true, lca: true, street: true };
const LEASE = { lateral: TIMED_MS, lca: TIMED_MS, arrows: FIELD_MS, hoo: FIELD_MS, markings: FIELD_MS, wheel: FIELD_MS,
    street: STREET_MS };

class DrivingView030 {
    constructor(clock, log) {
        this.now = clock;
        this.log = log;
        this.active = false;
        this.gen = 0;
        this.lines = Object.create(null);
        this.last = Object.create(null);
        this.silent = Object.create(null);
        this.rate = Object.create(null);
        this.counts = { accepted: 0, dup: 0, rejected: 0, expired: 0 };
        this.streetOff = false;
        this.sharing = false;
        this.reset();
    }
    reset() {
        this.values = Object.create(null);
        this.clocks = Object.create(null);
        this.counters = Object.create(null);
        this.warnUntil = Object.create(null);
        this.warnCounter = Object.create(null);
        for (const k of KINDS) this.clocks[k] = new Clock();
    }
    // On while the 3D scene wants the data. Each switch is a new
    // generation: a notification from an older subscription is ignored.
    enable(on) {
        on = !!on;
        if (on === this.active) return;
        this.active = on;
        this.gen++;
        this.reset();
        // No interval spans the time unsubscribed.
        for (const k of Object.keys(this.rate)) this.rate[k].at = null;
        this.since = on ? this.now() : null;
    }
    // The subscription handlers of this generation: { kind: fn(v) }.
    handlers() {
        const gen = this.gen, out = {};
        for (const k of KINDS) out[k] = (v) => { if (gen === this.gen && this.active) this.feed(k, v); };
        return out;
    }
    // A provider went away: what it gave is unknown, and its counter is
    // learnt again. A warning hold runs on: only a confirmed newer clear,
    // or its expiry, ends it.
    clear(kinds) {
        for (const k of [].concat(kinds)) {
            this.values[k] = null;
            this.clocks[k].reset();
            this.counters[k] = undefined;
        }
    }
    _note(kind, raw) {
        const text = JSON.stringify(raw);
        if (this.last[kind] === text) return;
        this.last[kind] = text;
        const n = this.lines[kind] || 0;
        if (n >= LOG_LIMIT || !this.log) return;
        this.lines[kind] = n + 1;
        try { this.log.info('drivingview ' + kind + ' raw ' + text.slice(0, 300)); } catch (e) { /* no log */ }
    }
    _info(line) {
        if (!this.log) return;
        try { this.log.info('drivingview: ' + line); } catch (e) { /* no log */ }
    }
    // Notification spacing. Intervals count only while subscribed (a
    // switch off and on starts a new one). The first RATE_SAMPLES are
    // logged once a run per field: whether it notifies cyclically or only
    // on change. The street guard keeps a rolling window of the last
    // RATE_SAMPLES intervals and checks it on every arrival.
    _rate(kind, now) {
        const r = this.rate[kind] || (this.rate[kind] = { n: 0, at: null, min: Infinity, max: 0, sum: 0, done: false,
            window: [], total: 0 });
        const d = r.at !== null && now >= r.at ? now - r.at : null;
        r.at = now;
        r.seen = true;
        if (d === null) return;
        if (!r.done) {
            r.n++;
            r.sum += d;
            r.min = Math.min(r.min, d);
            r.max = Math.max(r.max, d);
            if (r.n >= RATE_SAMPLES) {
                r.done = true;
                this._info(kind + ' arrives every ' + Math.round(r.sum / r.n) + ' ms (' + Math.round(r.min) + '-' +
                    Math.round(r.max) + ')');
            }
        }
        if (kind !== 'street' || this.streetOff) return;
        r.window.push(d);
        r.total += d;
        if (r.window.length > RATE_SAMPLES) r.total -= r.window.shift();
        if (r.window.length === RATE_SAMPLES && r.total / RATE_SAMPLES < STREET_MIN_MS) {
            this.streetOff = true;
            this.clear('street');
            this._info('street: arrives every ' + Math.round(r.total / RATE_SAMPLES) +
                ' ms, too often to decode for the street type; not decoded for this run');
        }
    }
    // From the geometry recorder's subscription to the same event.
    shared(v) { if (this.active && this.sharing) this.feed('street', v); }
    unshared() { if (this.sharing) this.clear('street'); }
    feed(kind, v) {
        if (kind === 'street' && this.streetOff) return;
        const now = this.now();
        this._rate(kind, now);
        if (kind === 'street' && this.streetOff) return;
        const decoded = this['_' + kind](v);
        if (decoded === undefined) return;   // logged, not a sample
        // The lease: source time for events, the E2E counter for fields.
        let take = 'new';
        if (TIMED[kind]) take = this.clocks[kind].take(decoded ? decoded.stamp : null, now);
        else if (decoded) take = this._sequence(kind, decoded.counter, now);
        if (take === 'dup' || take === 'learn') { this.counts.dup++; return; }
        // Out of order: older than what is shown, so it changes nothing.
        if (take === 'old') { this.counts.rejected++; return; }
        if (take === 'bad' || !decoded) {
            this.counts.rejected++;
            this.values[kind] = null;
            return;
        }
        this.counts.accepted++;
        decoded.at = now;
        this.values[kind] = decoded;
        if (decoded.warning === true) {
            this.warnUntil[kind] = now + WARN_HOLD_MS;
            this.warnCounter[kind] = decoded.counter;
        } else if (decoded.warning === false && this.warnUntil[kind] &&
            ahead(decoded.counter, this.warnCounter[kind])) this.warnUntil[kind] = 0;
    }
    _sequence(kind, c, now) { return sequence(this.counters, kind, c, now); }
    _lateral(v) {
        if (!v || typeof v !== 'object') return null;
        const l = v.lsaFunctionStates || {}, s = v.swaFunctionStates || {}, a = v.algFunctionStates || {};
        const lsa = LSA_STATE(l.lsaState), swa = SWA_PHASE(s.swaPhase), alg = ALG_STATE(a.algState);
        this._note('lateral', [l.lsaState, s.swaState, s.swaPhase, a.algState, a.algObjectIDAhead1, a.algObjectIDBehind1,
            v.stdTimestamp && v.stdTimestamp.sync_state]);
        return { stamp: stampOf(v.stdTimestamp), emergency: emergency(lsa),
            laneChange: swaChange(SWA_STATE(s.swaState), swa),
            alg: algState(alg), ahead: objectId(a.algObjectIDAhead1), behind: objectId(a.algObjectIDBehind1), lsa };
    }
    _lca(v) {
        if (!v || typeof v !== 'object') return null;
        const w = v.statusLaneChangeWarning || {};
        const q = LCW_QUALIFIER(w.qualifierLaneChangeWarning);
        const left = LCW_LEFT(w.statusLaneChangeWarningLeft), right = LCW_RIGHT(w.statusLaneChangeWarningRight);
        const ids = (side) => [1, 2, 3].map((k) => objectId(w['objectId' + k + 'LaneChangeWarning' + side])).filter((x) => x !== null);
        this._note('lca', [w.qualifierLaneChangeWarning, w.statusLaneChangeWarningLeft, w.statusLaneChangeWarningRight,
            ids('Left'), ids('Right'), v.stdTimestamp && v.stdTimestamp.sync_state]);
        const side = lcwSide(q, left, right);
        return { stamp: stampOf(v.stdTimestamp), side, ids: side === 'LEFT' ? ids('Left') : side === 'RIGHT' ? ids('Right') : [],
            nonAcute: (q === 9 || q === 11) && (left === 1 || right === 1) };
    }
    // The Coordinated fields: a usable qualifier and an E2E counter.
    _field(v) {
        return !!(v && typeof v === 'object' && qualifierOk(v.eventDataQualifier) && Number.isInteger(v.counter) &&
            v.counter >= 0 && v.counter < COUNTER_MOD);
    }
    _arrows(v) {
        const a = v || {};
        this._note('arrows', [a.arrowsDisplayLeft, a.arrowColorLeft, a.arrowCharacterleft, a.arrowAnimationLeft,
            a.arrowsDisplayRight, a.arrowColorRight, a.arrowCharacterRight, a.arrowAnimationRight, a.preparationLaneChange,
            a.eventDataQualifier]);
        if (!this._field(v)) return null;
        const d = { left: DISPLAY(a.arrowsDisplayLeft), right: DISPLAY(a.arrowsDisplayRight),
            colorLeft: ARROW_COLOR(a.arrowColorLeft), colorRight: ARROW_COLOR(a.arrowColorRight),
            characterLeft: ARROW_CHARACTER(a.arrowCharacterleft), characterRight: ARROW_CHARACTER(a.arrowCharacterRight) };
        if (d.left < 0 || d.right < 0 || (d.left === 1 && (d.colorLeft < 0 || d.characterLeft < 0)) ||
            (d.right === 1 && (d.colorRight < 0 || d.characterRight < 0)) ||
            ARROW_ANIMATION(a.arrowAnimationLeft) < 0 || ARROW_ANIMATION(a.arrowAnimationRight) < 0 ||
            PREPARATION(a.preparationLaneChange) < 0) return null;
        return { counter: a.counter, arrow: arrowDisplay(d) };
    }
    _hoo(v) {
        const a = v || {};
        this._note('hoo', [a.displayHooSymbolPar, a.eventDataQualifier]);
        if (!this._field(v)) return null;
        const style = hooStyle(HOO_SYMBOL(a.displayHooSymbolPar));
        return style ? { counter: a.counter, style } : null;
    }
    _markings(v) {
        const a = v || {};
        this._note('markings', [a.laneMarkingDisplayLeft, a.laneMarkingColorLeft, a.laneMarkingCharakterLeft,
            a.laneMarkingDisplayRight, a.laneMarkingColorRight, a.laneMarkingCharakterRight, a.eventDataQualifier]);
        if (!this._field(v)) return null;
        const left = keepLane(DISPLAY(a.laneMarkingDisplayLeft), MARKING_COLOR(a.laneMarkingColorLeft));
        const right = keepLane(DISPLAY(a.laneMarkingDisplayRight), MARKING_COLOR(a.laneMarkingColorRight));
        if (!left || !right || MARKING_CHARACTER(a.laneMarkingCharakterLeft) < 0 ||
            MARKING_CHARACTER(a.laneMarkingCharakterRight) < 0) return null;
        return { counter: a.counter, left, right, warning: left === 'WARNING' || right === 'WARNING' };
    }
    _wheel(v) {
        const a = v || {};
        this._note('wheel', [a.displayLateralWarning, a.steeringWheelDisplay, a.steeringWheelColor,
            a.steeringWheelAnimation, a.handsOnSymbol, a.eventDataQualifier]);
        if (!this._field(v)) return null;
        const warn = LATERAL_WARNING(a.displayLateralWarning), color = WHEEL_COLOR(a.steeringWheelColor);
        if (warn < 0 || color < 0 || DISPLAY(a.steeringWheelDisplay) < 0 || WHEEL_ANIMATION(a.steeringWheelAnimation) < 0 ||
            DISPLAY(a.handsOnSymbol) < 0) return null;
        // takeoverRequestState VISIBLE: the wheel in its warning colour or
        // a lateral warning. The hands-on symbol alone is no takeover.
        return { counter: a.counter, warning: warn === 1 || color === 3 };
    }
    // Only a confirmed normal road, as geometry030.js requires: data
    // available (not reduced) and the normal operation mode.
    _street(v) {
        if (!v || typeof v !== 'object' || QUALIFIER(v.eventDataQualifier) !== 0 ||
            EXTENDED(v.roadExtendedQualifier) !== 0) return null;
        const s = street(v.data);
        this._note('street', s ? [s.current, s.next, s.distance === null ? null : Math.round(s.distance),
            v.roadExtendedQualifier] : ['none', v.roadExtendedQualifier]);
        return s ? Object.assign({ stamp: stampOf(v.stdTimestamp) }, s) : null;
    }
    _fresh(kind, now) {
        const v = this.values[kind];
        if (!v) return null;
        const ms = LEASE[kind];
        const ok = now >= v.at && now - v.at < ms && (!TIMED[kind] || this.clocks[kind].age(now) < ms);
        if (ok) return v;
        this.values[kind] = null;
        this.counts.expired++;
        return null;
    }
    // A takeover or lane departure warning from the assistant (the
    // steering wheel in warning, a lateral warning, an emphasized lane
    // marking): the road view yields to BMW's own warning, as it does for
    // SichtAbsicht's. Held WARN_HOLD_MS past its last sample unless a fresh
    // sample ended it.
    warning(now) {
        if (!this.active) return false;
        now = now === undefined ? this.now() : now;
        return Object.keys(this.warnUntil).some((k) => this.warnUntil[k] > now && now >= this.warnUntil[k] - WARN_HOLD_MS);
    }
    // Fresh values only; a missing key is unknown:
    // { emergency, laneChange, alg: { state, ahead, behind }, lcw: { side,
    //   ids, nonAcute }, arrow, style, markings: { left, right }, street }.
    view(now) {
        if (!this.active) return null;
        now = now === undefined ? this.now() : now;
        this._silence(now);
        const out = {};
        const l = this._fresh('lateral', now);
        if (l) {
            if (l.emergency) out.emergency = l.emergency;
            if (l.laneChange) out.laneChange = l.laneChange;
            if (l.alg) out.alg = { state: l.alg, ahead: l.ahead, behind: l.behind };
        }
        const c = this._fresh('lca', now);
        if (c) out.lcw = { side: c.side, ids: c.ids, nonAcute: c.nonAcute };
        const a = this._fresh('arrows', now);
        if (a) out.arrow = a.arrow;
        const h = this._fresh('hoo', now);
        if (h) out.style = h.style;
        const m = this._fresh('markings', now);
        if (m) out.markings = { left: m.left, right: m.right };
        const s = this._fresh('street', now);
        if (s) out.street = { current: s.current, next: s.next, distance: s.distance };
        this._fresh('wheel', now);
        return out;
    }
    // A source that never sent anything within SILENT_MS of being wanted:
    // logged once a run.
    _silence(now) {
        if (this.since === null || now - this.since < SILENT_MS) return;
        for (const k of KINDS) {
            if (this.silent[k] || (this.rate[k] && this.rate[k].seen)) continue;
            this.silent[k] = true;
            this._info(k + ': nothing received ' + Math.round(SILENT_MS / 1000) + ' s after subscribing');
        }
    }
}
module.exports = { DrivingView030, IFACE, EVENT, FIELD, Clock, stampOf, objectId, street, laneLayerVisible, arrowDisplay,
    algState, laneChange, swaChange, emergency, lcwSide, hooStyle, keepLane, decoder, sequence, trusted, ahead, soon, after, COUNTER_MOD, MOTORWAY, RAMP,
    TIMED_MS, LATE_MS, FIELD_MS, COUNTER_STEP, SEQ_GAP_MS, COUNTER_RELEARN, STREET_MS, STREET_MIN_MS, WARN_HOLD_MS, LOG_LIMIT, RATE_SAMPLES, SILENT_MS };
