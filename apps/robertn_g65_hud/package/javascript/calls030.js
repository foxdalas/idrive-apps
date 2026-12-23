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
// The Calls setting gates everything (enable): off, nothing is watched
// and nothing of a call is kept. While on, the aggregate is watched. The
// VoiceCall instances are watched only while a call is on, and kept
// LINGER_MS after it, so a quick second call does not build them again.
// While a call is on and the aggregate has been silent for a second, its
// getter is read, once a second at most.
//
// Fail closed. Every call session (the aggregate leaving or reaching
// DISCONNECTED) clears every caller field and duration and re-reads the
// instances, so a card only shows an identity read in this session, from
// the instance in exactly the aggregate's state. A getter reply counts
// only if no notification and no new session came while it was asked. A
// ring that nothing confirms for RING_MS ends; any other state that
// nothing confirms for LOST_MS ends; the aggregate going unavailable ends
// the card at once.
//
// The caller's name and number are personal data: they are never logged.
// Only state changes are.
const AGG = 'de.bmw.infotainment.connectivity.telephony.ConnectivityAggregator';
const CALL = 'de.bmw.infotainment.connectivity.telephony.VoiceCall';
const STATES = ['disconnected', 'incoming', 'active', 'dialing', 'held'];
const FIELDS = ['state', 'name', 'number', 'duration'];
const INSTANCES = 9, POLL_MS = 1000, RING_MS = 90000, LOST_MS = 10000, LINGER_MS = 30000;

function stateOf(v) {
    if (typeof v === 'number') return Number.isInteger(v) && v >= 0 && v < STATES.length ? STATES[v] : null;
    if (typeof v === 'string') { const s = v.toLowerCase(); return STATES.indexOf(s) >= 0 ? s : null; }
    return null;
}
const text = (v) => typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 64) : '';
const blank = () => ({ state: 'disconnected', name: '', number: '', duration: null, durationAt: null, rev: {} });

class Calls030 {
    constructor(ctx, changed, clock) {
        this.ctx = ctx;
        this.log = ctx.log;
        this.changed = changed || (() => {});
        this.now = clock || Date.now;
        this.state = 'disconnected';
        this.at = this.confirmed = null;
        this.session = 0;
        this.aggRev = 0;
        this.calls = [];
        for (let i = 0; i < INSTANCES; ++i) this.calls.push(blank());
        this.subs = [];
        this.callSubs = null;
        this.running = false;
    }
    /** On while the Calls setting is; off forgets everything. */
    enable(on) {
        if (on) this.start();
        else if (this.running) this.stop();
    }
    start() {
        if (this.running) return;
        this.running = true;
        this.stopped = false;
        this._watch(AGG, '1', { aggregatedCallState: (v) => { this.aggRev++; this.aggregate(v, true); } },
            (sub) => { this.agg = sub; }, (up) => { if (!up) this._lost('provider unavailable'); });
        this.timer = setInterval(() => this.tick(), POLL_MS);
        if (this.timer.unref) this.timer.unref();
    }
    stop() {
        this.running = false;
        this.stopped = true;
        clearInterval(this.timer);
        this._unwatchCalls();
        this.subs.splice(0).forEach((s) => s.shutdown());
        this.agg = null;
        const had = this.state !== 'disconnected';
        this.state = 'disconnected';
        this.lingerUntil = null;
        this._newSession();
        if (had) this.changed();
    }
    _watch(iface, instance, handlers, done, availability) {
        const opts = availability ? { availability } : undefined;
        Promise.resolve().then(() => this.ctx.signals.watch(iface, instance, handlers, this.log, opts)).then((sub) => {
            if (this.stopped) return sub.shutdown();
            this.subs.push(sub);
            if (done) done(sub);
        }).catch((e) => this.log.warn('calls: ' + iface.split('.').pop() + ' unavailable: ' + e));
    }
    // Every caller field and duration goes; the instances are read again.
    _newSession() {
        this.session++;
        for (const c of this.calls) Object.assign(c, blank());
        if (!this.callSubs) return;
        const session = this.session;
        this.callSubs.forEach((sub) => {
            const c = this.calls[sub.index];
            if (!sub.proxy || sub.available === false) return;
            for (const f of FIELDS) {
                const rev = c.rev[f];
                sub.proxy.getValue(f, 3000).then((v) => {
                    if (this.stopped || session !== this.session || rev !== c.rev[f] || sub.available === false) return;
                    sub.handlers[f](v, true);
                }).catch(() => {});
            }
        });
    }
    _watchCalls() {
        this.lingerUntil = null;
        if (this.callSubs) return;
        this.callSubs = [];
        for (let i = 0; i < INSTANCES; ++i) {
            const c = this.calls[i];
            // A notification (polled false) or a getter reply of this session.
            const set = (f, fn) => (v, polled) => {
                if (!polled) c.rev[f] = (c.rev[f] || 0) + 1;
                fn(v);
                this.at = this.confirmed = this.now();
                this.changed();
            };
            const handlers = {
                state: set('state', (v) => {
                    const s = stateOf(v) || 'disconnected';
                    if (s !== c.state) {
                        // A new call or a new state of it: the time counts from here.
                        c.since = this.now();
                        if (s === 'disconnected') Object.assign(c, { name: '', number: '', duration: null, durationAt: null });
                    }
                    c.state = s;
                }),
                name: set('name', (v) => { c.name = text(v); }),
                number: set('number', (v) => { c.number = text(v); }),
                duration: set('duration', (v) => {
                    if (Number.isInteger(v) && v >= 0 && v < 65535) { c.duration = v; c.durationAt = this.now(); }
                })
            };
            this._watch(CALL, 'Call' + (i + 1), handlers, (sub) => {
                if (!this.callSubs) return sub.shutdown();
                sub.index = i;
                sub.handlers = handlers;
                this.callSubs.push(sub);
            });
        }
    }
    _unwatchCalls() {
        if (!this.callSubs) return;
        for (const s of this.callSubs) { s.shutdown(); this.subs = this.subs.filter((x) => x !== s); }
        this.callSubs = null;
        for (const c of this.calls) Object.assign(c, blank());
    }
    // aggregatedCallState: a notification (or a getter reply).
    aggregate(v, notified) {
        const s = stateOf(v);
        if (!s) return;
        const now = this.now();
        this.confirmed = now;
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
        if (was === 'disconnected' || s === 'disconnected') this._newSession();
        if (s !== 'disconnected') this._watchCalls();
        else this.lingerUntil = now + LINGER_MS;
        this.changed();
    }
    _lost(why) {
        if (this.state === 'disconnected') return;
        this.log.info('call: ' + this.state + ' -> disconnected (' + why + ')');
        this.state = 'disconnected';
        this.since = this.now();
        this.lingerUntil = this.since + LINGER_MS;
        this._newSession();
        this.changed();
    }
    // Once a second: the fallback poll, the lost ring or call and the linger.
    tick() {
        const now = this.now();
        if (this.stopped) return;
        if (this.state !== 'disconnected') {
            const agg = this.agg;
            if (agg && agg.proxy && agg.available !== false && !(this.heard >= now - POLL_MS)) {
                const session = this.session, rev = this.aggRev;
                agg.proxy.getValue('aggregatedCallState', POLL_MS).then((v) => {
                    // Not if a notification, a new session or a stop came meanwhile.
                    if (this.stopped || this.agg !== agg || agg.available === false || session !== this.session || rev !== this.aggRev) return;
                    this.aggregate(v, false);
                }).catch(() => {});
            }
            if (this.state === 'incoming' && now - this.at >= RING_MS) this._lost('no update for ' + RING_MS / 1000 + ' s');
            else if (this.state !== 'incoming' && now - this.confirmed >= LOST_MS) this._lost('no update for ' + LOST_MS / 1000 + ' s');
        } else if (this.lingerUntil != null && now >= this.lingerUntil) {
            this.lingerUntil = null;
            this._unwatchCalls();
        }
        if (this.state === 'active' || this.state === 'held') this.changed();
    }
    // What the card shows now, or null: { state, label, seconds }. label:
    // the caller's name, else the number, else '' (read in this session,
    // from the call in exactly the aggregate's state). seconds: the call
    // time of an active or held call, else null.
    card(now) {
        if (!this.running || this.state === 'disconnected') return null;
        now = now == null ? this.now() : now;
        const want = this.state;
        const call = this.calls.find((c) => c.state === want) || null;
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
module.exports = { Calls030, stateOf, clock, AGG, CALL, RING_MS, POLL_MS, LOST_MS, LINGER_MS, INSTANCES };
