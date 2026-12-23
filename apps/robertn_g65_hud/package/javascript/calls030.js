// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Phone calls for our G65-style call card. The G65 sHUD has no call card
// (its calls are on KOMBI and the Panoramic display); this one is our
// own design. 030 sources:
//   ConnectivityAggregator.aggregatedCallState (getter, notifier): the
//     state of all calls, CallState DISCONNECTED 0, INCOMING 1, ACTIVE 2,
//     DIALING 3, HELD 4;
//   VoiceCall instances Call1..Call9 (managed by VoiceCallManager):
//     state, name, number and duration (UInt16, read as seconds), each
//     with a getter and a notifier.
// The aggregate is always watched. The VoiceCall instances are watched
// only while a call is on, and kept LINGER_MS after it, so a quick second
// call does not build them again. While a call is on and the aggregate
// has been silent for a second, its getter is read, once a second at
// most. A ring that nothing confirms for RING_MS ends ("call over" lost).
//
// The caller's name and number are personal data: they are never logged.
// Only state changes are.
const AGG = 'de.bmw.infotainment.connectivity.telephony.ConnectivityAggregator';
const CALL = 'de.bmw.infotainment.connectivity.telephony.VoiceCall';
const STATES = ['disconnected', 'incoming', 'active', 'dialing', 'held'];
const INSTANCES = 9, POLL_MS = 1000, RING_MS = 90000, LINGER_MS = 30000;

function stateOf(v) {
    if (typeof v === 'number') return Number.isInteger(v) && v >= 0 && v < STATES.length ? STATES[v] : null;
    if (typeof v === 'string') { const s = v.toLowerCase(); return STATES.indexOf(s) >= 0 ? s : null; }
    return null;
}
const text = (v) => typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 64) : '';

class Calls030 {
    constructor(ctx, changed, clock) {
        this.ctx = ctx;
        this.log = ctx.log;
        this.changed = changed || (() => {});
        this.now = clock || Date.now;
        this.state = 'disconnected';
        this.at = null;
        this.calls = [];
        for (let i = 0; i < INSTANCES; ++i) this.calls.push({ state: 'disconnected', name: '', number: '', duration: null });
        this.subs = [];
        this.callSubs = null;
    }
    start() {
        this.stopped = false;
        this._watch(AGG, '1', { aggregatedCallState: (v) => this.aggregate(v, true) }, (sub) => { this.agg = sub; });
        this.timer = setInterval(() => this.tick(), POLL_MS);
    }
    stop() {
        this.stopped = true;
        clearInterval(this.timer);
        this._unwatchCalls();
        this.subs.splice(0).forEach((s) => s.shutdown());
    }
    _watch(iface, instance, handlers, done) {
        Promise.resolve().then(() => this.ctx.signals.watch(iface, instance, handlers, this.log)).then((sub) => {
            if (this.stopped) return sub.shutdown();
            this.subs.push(sub);
            if (done) done(sub);
        }).catch((e) => this.log.warn('calls: ' + iface.split('.').pop() + ' unavailable: ' + e));
    }
    _watchCalls() {
        this.lingerUntil = null;
        if (this.callSubs) return;
        this.callSubs = [];
        for (let i = 0; i < INSTANCES; ++i) {
            const c = this.calls[i];
            const set = (fn) => (v) => { fn(v); this.at = this.now(); this.changed(); };
            this._watch(CALL, 'Call' + (i + 1), {
                state: set((v) => {
                    const s = stateOf(v) || 'disconnected';
                    if (s !== c.state) {
                        // A new call or a new state of it: the time counts from here.
                        c.since = this.now();
                        if (s === 'disconnected') { c.name = c.number = ''; c.duration = null; }
                    }
                    c.state = s;
                }),
                name: set((v) => { c.name = text(v); }),
                number: set((v) => { c.number = text(v); }),
                duration: set((v) => {
                    if (Number.isInteger(v) && v >= 0 && v < 65535) { c.duration = v; c.durationAt = this.now(); }
                })
            }, (sub) => { if (this.callSubs) this.callSubs.push(sub); else sub.shutdown(); });
        }
    }
    _unwatchCalls() {
        if (!this.callSubs) return;
        for (const s of this.callSubs) { s.shutdown(); this.subs = this.subs.filter((x) => x !== s); }
        this.callSubs = null;
        for (const c of this.calls) Object.assign(c, { state: 'disconnected', name: '', number: '', duration: null });
    }
    // aggregatedCallState: a notification (or a getter reply).
    aggregate(v, notified) {
        const s = stateOf(v);
        if (!s) return;
        const now = this.now();
        // Only a notification or a new state is news for the lost ring.
        if (notified) this.heard = this.at = now;
        if (s === this.state) return;
        this.at = now;
        const was = this.state;
        this.state = s;
        this.since = now;
        const talking = (x) => x === 'active' || x === 'held';
        if (talking(s) && !talking(was)) this.activeSince = now;
        this.log.info('call: ' + was + ' -> ' + s);
        if (s !== 'disconnected') this._watchCalls();
        else this.lingerUntil = now + LINGER_MS;
        this.changed();
    }
    // Once a second: the fallback poll, the lost ring and the linger.
    tick() {
        const now = this.now();
        if (this.state !== 'disconnected') {
            if (this.agg && this.agg.proxy && this.agg.available !== false && !(this.heard >= now - POLL_MS)) {
                this.agg.proxy.getValue('aggregatedCallState', POLL_MS).then((v) => this.aggregate(v, false)).catch(() => {});
            }
            if (this.state === 'incoming' && now - this.at >= RING_MS) {
                this.log.info('call: incoming -> disconnected (no update for ' + RING_MS / 1000 + ' s)');
                this.state = 'disconnected';
                this.since = now;
                this.lingerUntil = now + LINGER_MS;
                this.changed();
            }
        } else if (this.lingerUntil != null && now >= this.lingerUntil) {
            this.lingerUntil = null;
            this._unwatchCalls();
        }
        if (this.state === 'active' || this.state === 'held') this.changed();
    }
    // What the card shows now, or null: { state, label, seconds }. label:
    // the caller's name, else the number, else ''. seconds: the call time
    // of an active or held call, else null.
    card(now) {
        if (this.state === 'disconnected') return null;
        now = now == null ? this.now() : now;
        const want = this.state;
        const call = this.calls.find((c) => c.state === want) ||
            this.calls.find((c) => c.state !== 'disconnected') || null;
        const label = call ? call.name || call.number : '';
        let seconds = null;
        if (want === 'active' || want === 'held') {
            if (call && call.duration != null) seconds = call.duration + Math.floor((now - call.durationAt) / 1000);
            else seconds = Math.max(0, Math.floor((now - this.activeSince) / 1000));
        }
        return { kind: 'call', state: want, label, seconds };
    }
}
// m:ss, or h:mm:ss from an hour.
function clock(seconds) {
    const s = seconds % 60, m = Math.floor(seconds / 60) % 60, h = Math.floor(seconds / 3600);
    const two = (n) => (n < 10 ? '0' : '') + n;
    return h ? h + ':' + two(m) + ':' + two(s) : m + ':' + two(s);
}
module.exports = { Calls030, stateOf, clock, AGG, CALL, RING_MS, POLL_MS, LINGER_MS, INSTANCES };
