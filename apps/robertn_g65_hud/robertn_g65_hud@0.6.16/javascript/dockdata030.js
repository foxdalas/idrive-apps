// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// What the G65's dock row shows, from the 030 interfaces that carry it:
// the displayed speed, the set speed with its function, the speed limit.
// Read-only: notifiers, never a setter or a method.
//
//   speed    StatusDisplayXADAndSpeed (sid 12643) statusDisplaySpeed: the
//            value and unit the car displays, with an E2E counter.
//   cruise   TrafficSignDisplayControl (sid 13301)
//            displayDriverAssistanceLongitudinal: the requested speed, its
//            state and the function it belongs to, with an E2E counter.
//   limit    the same service's displaySpeedLimitAndNoPassingRestriction:
//            the sign. No counter and no time.
//
// DisplayDataServer2 (sid 45222) has all three in the G65's own terms, but
// in one large message without a counter or a time, so an old value could
// not be told from a new one: not used.
//
// The driver relies on these numbers, so everything fails closed: missing,
// invalid, unknown, contradicting or old is null, never a guess and never
// the last value. A repeated counter renews nothing. The limit may well be
// sent only when it changes, so its own message is not enough: it counts
// while the cruise field's counter, from the same service, keeps moving.
//
// Unverified (no drive yet): that an app is offered these services at all,
// their rates, that invalidFlag 0 means valid, that the unit flag of the
// requested speed false means km/h, and whether displaySpeedLimit is the
// number or an index of 5 km/h steps (see limitOf). The CRC is not
// checked: its profile is not known.
const { decoder, sequence, trusted, ahead, soon, after, COUNTER_MOD } = require('./drivingview030');
const { Takeover } = require('./takeover030');

const IFACE = { speed: 'de.bmw.dass.driverassistanceapplications.StatusDisplayXADAndSpeed',
    signs: 'de.bmw.dass.driverassistanceapplications.TrafficSignDisplayControl' };
const FIELD = { speed: 'statusDisplaySpeed', cruise: 'displayDriverAssistanceLongitudinal',
    limit: 'displaySpeedLimitAndNoPassingRestriction' };
// Hard cutoffs since the last new message.
const LEASE = { speed: 600, cruise: 1000 };
// The app stood still this long: what it reads next may have waited in a
// queue, so nothing counts until SETTLE_MS of fresh reading later.
const STALL_MS = 400, SETTLE_MS = 300;
const LOG_LIMIT = 8;

const UNIT = decoder(['UNIT_KMH', 'UNIT_MPH']);
const XCC = decoder(['NO_DISP_XCC', 'DISP_ACC', 'DISP_XCC']);
const ACTIVE = decoder(['KEINE_LAENGSDYNAMIKFUNKTION_AKTIV', 'XCC_AKTIV', 'HDC_AKTIV', 'SLD_AKTIV']);
const SLD = decoder(['SLD_OFF', 'SLD_STANDBY', 'SLD_ACTIVE']);
const REQUESTED = decoder(['NO_DISP_OF_REQUESTED_SPEED', 'DISP_OF_REQUESTED_SPEED_STANDBY', 'DISP_OF_REQUESTED_SPEED_ACTIVE']);
const HDC = decoder(['KEINE_HDC_ANZEIGE', 'HDC_STANDBY', 'HDC_AKTIV']);
const SLA = decoder(['SLA_NICHT_AKTIV', 'SLA_AKTIV_MANUELL', 'SLA_AKTIV_AUTOMATISCH']);
const STYLE = decoder(['ECE', 'ECE_UNSURE', 'US', 'US_UNSURE', 'CHINA', 'CHINA_UNSURE', 'KOREA', 'KOREA_UNSURE', 'JAPAN', 'JAPAN_UNSURE']);
const EXTRA = decoder(['KEIN_ZUSATZZEICHEN', 'UHRZEIT', 'REGEN', 'SCHNEE', 'SCHNEE_REGEN', 'AUSFAHRT_LINKS', 'AUSFAHRT_RECHTS',
    'DISTANZ_1', 'DISTANZ_2', 'NEBEL', 'RESTRIKTION', 'ANHAENGER', 'ZONE', 'SCHOOL', 'WORK_ZONE']);
const LIMIT_UNIT = decoder(['KM_H', 'MPH', 'NICHT_VERFUEGBAR']);
const UNITS = ['km/h', 'mph'];
// The largest speed that is still one, by unit.
const TOP = { 'km/h': 330, mph: 205 };
const REQUEST = { 'km/h': [20, 250], mph: [10, 160] };

const object = (v) => !!v && typeof v === 'object';
const counted = (v) => object(v) && Number.isInteger(v.counter) && v.counter >= 0 && v.counter < COUNTER_MOD;

function speedOf(v) {
    const unit = UNITS[UNIT(v.unitSpeed)], n = v.displayedValueSpeed;
    if (!unit || typeof n !== 'number' || !(n >= 0 && n <= TOP[unit])) return null;
    return { value: Math.round(n), unit };
}
// { state: 'none' }: the car says that no requested speed shows. Else
// { state: 'standby' | 'active', value, unit, icon: 'acc' | 'sld', auto }.
// Only a function that is certain has an icon, and without one there is
// nothing: DISP_XCC names no function we know, HDC has no set speed here.
function cruiseCodes(v) {
    const x = v.dispXCC, l = v.dispSLD, r = v.dispRequestedSpeed;
    if (v.invalidFlag !== 0 || !object(x) || !object(l) || !object(r)) return null;
    const c = { status: REQUESTED(r.dispRequestedSpeedStatus), xcc: XCC(x.dispXCCStatus), sld: SLD(l.dispSLDStatus),
        func: ACTIVE(v.activeFuncLongitudinal), hdc: HDC(v.DispHDC), sla: SLA(v.StatusSLA) };
    return Object.keys(c).some((k) => c[k] < 0) ? null : c;
}
function cruiseOf(v) {
    const c = cruiseCodes(v), r = v.dispRequestedSpeed;
    if (!c) return null;
    // BMW asks the driver to take over: its own warning, nothing of ours.
    if (v.dispXCC.driverTakeOverRequest !== false) return null;
    const { status, xcc, sld, func, hdc, sla } = c;
    if (status === 0) return { state: 'none' };
    if (xcc === 2 || hdc > 0 || func === 2) return null;
    let icon = null;
    if (func === 1) icon = xcc === 1 ? 'acc' : null;
    else if (func === 3) icon = sld > 0 ? 'sld' : null;
    else if (status === 1) icon = xcc === 1 && sld === 0 ? 'acc' : xcc === 0 && sld > 0 ? 'sld' : null;
    const unit = typeof r.unitOfRequestedSpeedValue === 'boolean' ? UNITS[+r.unitOfRequestedSpeedValue] : null;
    const n = v.valueRequestedSpeed;
    if (!icon || !unit || !Number.isInteger(n) || n < REQUEST[unit][0] || n > REQUEST[unit][1]) return null;
    return { state: status === 2 ? 'active' : 'standby', value: n, unit, icon, auto: sla === 2 };
}
// { value, unit }, { none: true } or null. None: a valid message with no
// unit or no number that could be a limit, so the car shows no sign. A sign with a condition (rain, a time, an exit, a trailer) is not
// this road's limit without it, and we do not draw the condition; an
// unsure one and another country's face neither.
//
// The number may be the limit or, as in DisplayDataServer2, an index of
// 5 km/h steps, where 10 means 50. seen: { index, value } of this run. Not
// a multiple of five: an index, and no limit counts any more. 30 or more:
// a limit, as the index would be 150 or more. Below that it counts only
// once a limit has been seen.
function limitOf(v, seen) {
    if (v.invalidFlag !== 0) return null;
    const unit = UNITS[LIMIT_UNIT(v.displaySpeedLimitUnit)], n = v.displaySpeedLimit, extra = EXTRA(v.displaySpeedLimitSupplemental);
    if (!Number.isInteger(n)) return null;
    if (LIMIT_UNIT(v.displaySpeedLimitUnit) === 2 || n < 1 || n > 150) return { none: true };
    if (STYLE(v.displaySymbolStyle) !== 0 || !unit || !(extra === 0 || extra >= 12) || (unit === 'mph' && n > 100)) return null;
    if (n % 5) seen.index = true;
    else if (n >= 30) seen.value = true;
    return seen.index || (n < 30 && !seen.value) ? null : { value: n, unit };
}

class DockData030 {
    constructor(clock, log) {
        this.now = clock;
        this.log = log;
        this.active = false;
        this.gen = 0;
        this.lines = Object.create(null);
        this.last = Object.create(null);
        this.seen = { index: false, value: false };
        this.reset();
    }
    reset() {
        this.values = Object.create(null);
        this.counters = Object.create(null);
        // By field: 'no signal', 'not valid' or '' (a message that counts).
        this.state = { speed: 'no signal', cruise: 'no signal', limit: 'no signal' };
        this.alive = -Infinity;
        this.takeover = new Takeover({ later: soon, next: ahead });
        this.viewed = null;
        this.settled = -Infinity;
    }
    enable(on) {
        on = !!on;
        if (on === this.active) return;
        this.active = on;
        this.gen++;
        this.reset();
    }
    handlers() {
        const gen = this.gen, out = {};
        for (const k of Object.keys(FIELD)) out[k] = (v) => { if (gen === this.gen && this.active) this.feed(k, v); };
        return out;
    }
    // A provider went away: what it gave is unknown at once.
    clear(kinds) {
        for (const k of [].concat(kinds)) {
            this.values[k] = null;
            this.counters[k] = undefined;
            this.state[k] = 'no signal';
            if (k === 'cruise') { this.alive = -Infinity; this.takeover.clear(); }
        }
    }
    // Codes only, for a drive to calibrate them: never a speed.
    _note(kind, raw) {
        const text = JSON.stringify(raw);
        if (this.last[kind] === text) return;
        this.last[kind] = text;
        const n = this.lines[kind] || 0;
        if (n >= LOG_LIMIT || !this.log) return;
        this.lines[kind] = n + 1;
        try { this.log.info('dock row ' + kind + ' raw ' + text.slice(0, 200)); } catch (e) { /* no log */ }
    }
    feed(kind, v) {
        const now = this.now();
        if (kind === 'limit') {
            const o = object(v) ? v : {}, n = o.displaySpeedLimit;
            const d = object(v) ? limitOf(v, this.seen) : null;
            this._note(kind, [o.invalidFlag, o.displaySymbolStyle, o.displaySpeedLimitSupplemental, o.displaySpeedLimitUnit,
                !Number.isInteger(n) ? 'none' : n % 5 ? 'odd' : n >= 30 && n <= 150 ? 'limit' : 'other', this.seen.index]);
            this.values.limit = d && Object.assign(d, { at: now });
            this.state.limit = d ? '' : 'not valid';
            return;
        }
        // The car asks the driver to take over. Any message can say so, an
        // old one or one that is not whole too: it stands from the newest
        // counter trusted. Only a whole, valid one later than that ends it.
        const asks = kind === 'cruise' && object(v) && object(v.dispXCC) ? v.dispXCC.driverTakeOverRequest : null;
        if (!counted(v)) {
            if (asks === true) this._ask(null, now);
            else if (kind === 'cruise') this.takeover.broken();
            this.values[kind] = null;
            this.state[kind] = 'not valid';
            return;
        }
        const take = sequence(this.counters, kind, v.counter, now, true);
        // The first one after a pause (or ever).
        if (kind === 'cruise' && take === 'learn' && this.counters.cruise.altN === 1) this.takeover.paused();
        if (asks === true) this._ask(v.counter, now);
        const plain = kind === 'cruise' && asks === false && !!cruiseCodes(v);
        // The same counter with the same word is a repeat, with another not.
        if (kind === 'cruise' && !(plain && (take === 'new' || take === 'dup'))) this.takeover.broken();
        if (take !== 'new') return;
        if (plain) this.takeover.release(v.counter, now);
        if (plain) this.alive = now;
        const d = kind === 'speed' ? speedOf(v) : cruiseOf(v);
        if (kind === 'speed') this._note(kind, [v.unitSpeed, typeof v.displayedValueSpeed, Number.isInteger(v.displayedValueSpeed), !!d]);
        else {
            const x = v.dispXCC || {}, l = v.dispSLD || {}, r = v.dispRequestedSpeed || {};
            this._note(kind, [v.invalidFlag, x.dispXCCStatus, x.driverTakeOverRequest, v.activeFuncLongitudinal, l.dispSLDStatus,
                r.dispRequestedSpeedStatus, r.unitOfRequestedSpeedValue, v.StatusSLA, v.DispHDC, d ? d.state : null]);
        }
        this.values[kind] = d && Object.assign(d, { at: now });
        this.state[kind] = d ? '' : 'not valid';
    }
    _ask(counter, now) {
        const w = this.counters.cruise, known = trusted(w);
        this.takeover.ask(known === null ? counter : known, now);
        // Before the counter is trusted again after a pause it is as unsure
        // as if the pause had come within the request. So is one too far on
        // to be trusted: what comes next may be from before it.
        if (known !== null && (!w.trusted || (counter !== null && after(counter, known)))) this.takeover.paused();
    }
    /** BMW asks the driver to take over: its warning, nothing of ours. */
    warning() { return this.active && this.takeover.on; }
    // After a warning: nothing from before or during it, and what comes is
    // looked at for SETTLE_MS first. The sign may come only on a change, so
    // it is kept, and counts again with the next whole, valid cruise message.
    settle() {
        for (const k of ['speed', 'cruise']) {
            this.values[k] = null;
            this.state[k] = 'no signal';
        }
        this.alive = -Infinity;
        this.settled = this.now() + SETTLE_MS;
    }
    _fresh(kind, now) {
        const v = this.values[kind];
        if (!v) return null;
        // On change only: as old as it likes while its service is alive.
        const at = kind === 'limit' ? this.alive : v.at, ms = kind === 'limit' ? LEASE.cruise : LEASE[kind];
        if (now >= at && now - at < ms) return v;
        if (kind === 'limit') return null;
        this.values[kind] = null;
        this.state[kind] = 'no signal';
        return null;
    }
    // { speed: { value, unit } | null, cruise: cruiseOf(), limit: limitOf(),
    // why: { speed, cruise, limit } }, why '' for what shows or is known to
    // be off. The set speed's unit is only a flag, so it needs the
    // displayed speed's to agree, and a limit in the other unit than the
    // speed beside it does not show.
    view(now) {
        now = now === undefined ? this.now() : now;
        const why = { speed: 'no signal', cruise: 'no signal', limit: 'no signal' };
        if (!this.active) return { speed: null, cruise: null, limit: null, why };
        if (this.viewed !== null && (now < this.viewed || now - this.viewed > STALL_MS)) this.settled = now + SETTLE_MS;
        this.viewed = now;
        const speed = this._fresh('speed', now);
        let cruise = this._fresh('cruise', now), limit = this._fresh('limit', now);
        for (const k of Object.keys(why)) why[k] = this.state[k];
        if (!limit && !why.limit) why.limit = 'no signal';
        if (now < this.settled) {
            for (const k of Object.keys(why)) why[k] = why[k] || 'checking';
            return { speed: null, cruise: null, limit: null, why };
        }
        if (cruise && cruise.state !== 'none' && !(speed && speed.unit === cruise.unit)) {
            cruise = null;
            why.cruise = 'unit not confirmed';
        }
        if (limit && !limit.none && speed && speed.unit !== limit.unit) {
            limit = null;
            why.limit = 'other unit';
        }
        return { speed, cruise, limit, why };
    }
}
module.exports = { DockData030, IFACE, FIELD, LEASE, STALL_MS, SETTLE_MS, speedOf, cruiseOf, limitOf };
