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
// the instance in exactly the aggregate's state. So does every instance
// on its own: when its call ends they are cleared, while it is
// disconnected its name, number and duration are not taken, and when it
// starts a call they are read again, so a late name of the last call is
// never the next one's. A getter
// reply counts only if no notification, no new session and no new call of
// that instance came while it was asked. Every subscription, and every
// watch still being set up, belongs to one generation (start to stop):
// after a stop nothing of an earlier generation is taken, even once the
// setting is on again. Liveness comes only from the aggregate and from the
// state of the instance that is in the aggregate's state; another call's
// event renews nothing. A ring (INCOMING) that nothing confirms for
// RING_MS (90 s) ends; any other state that nothing confirms for LOST_MS
// (10 s) ends; the aggregate going unavailable ends the card at once.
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
        // start..stop generation; _watchCalls generation.
        this.gen = 0;
        this.callGen = 0;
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
        const gen = ++this.gen;
        const live = () => !this.stopped && gen === this.gen;
        this._watch(AGG, '1', { aggregatedCallState: (v) => { if (!live()) return; this.aggRev++; this.aggregate(v, true); } },
            (sub) => { this.agg = sub; }, (up) => { if (live() && !up) this._lost('provider unavailable'); });
        this.timer = setInterval(() => this.tick(), POLL_MS);
        if (this.timer.unref) this.timer.unref();
    }
    stop() {
        this.running = false;
        this.stopped = true;
        this.gen++;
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
        const gen = this.gen;
        Promise.resolve().then(() => this.ctx.signals.watch(iface, instance, handlers, this.log, opts)).then((sub) => {
            // A watch completing after a stop (and maybe a new start) is
            // of a generation that is over.
            if (this.stopped || gen !== this.gen) return sub.shutdown();
            this.subs.push(sub);
            if (done) done(sub);
        }).catch((e) => this.log.warn('calls: ' + iface.split('.').pop() + ' unavailable: ' + e));
    }
    // Every caller field and duration goes; the instances are read again.
    _newSession() {
        this.session++;
        for (const c of this.calls) Object.assign(c, blank());
        if (!this.callSubs) return;
        this.callSubs.forEach((sub) => this._read(sub, FIELDS));
    }
    // Getter reads of an instance's fields: each reply counts only in the
    // same generation, session and call of that instance, with no
    // notification of the field meanwhile.
    _read(sub, fields) {
        const c = this.calls[sub.index];
        if (!sub.proxy || sub.available === false) return;
        const gen = this.gen, callGen = this.callGen, session = this.session, epoch = c.epoch;
        for (const f of fields) {
            const rev = c.rev[f];
            sub.proxy.getValue(f, 3000).then((v) => {
                if (this.stopped || gen !== this.gen || callGen !== this.callGen || session !== this.session ||
                    epoch !== c.epoch || rev !== c.rev[f] || sub.available === false) return;
                sub.handlers[f](v, true);
            }).catch(() => {});
        }
    }
    _watchCalls() {
        this.lingerUntil = null;
        if (this.callSubs) return;
        this.callSubs = [];
        const gen = this.gen, callGen = ++this.callGen;
        const live = () => !this.stopped && gen === this.gen && callGen === this.callGen;
        for (let i = 0; i < INSTANCES; ++i) {
            const c = this.calls[i];
            // A notification (polled false) or a getter reply of this
            // session; nothing from a subscription of an earlier generation.
            const set = (f, fn) => (v, polled) => {
                if (!live()) return;
                if (!polled) c.rev[f] = (c.rev[f] || 0) + 1;
                if (fn(v) !== false) this.changed();
            };
            // The identity of the call this instance has now: none while
            // it is disconnected.
            const identity = (fn) => (v) => (c.state === 'disconnected' ? false : fn(v));
            let sub = null;
            const handlers = {
                state: set('state', (v) => {
                    const s = stateOf(v) || 'disconnected';
                    if (s !== c.state) {
                        // A new call or a new state of it: the time counts from here.
                        c.since = this.now();
                        if (s === 'disconnected') {
                            // The call ended: its identity is of no other call,
                            // nor is a reply asked for while it was on.
                            c.epoch = (c.epoch || 0) + 1;
                            Object.assign(c, { name: '', number: '', duration: null, durationAt: null });
                        }
                    }
                    const started = c.state === 'disconnected' && s !== 'disconnected';
                    c.state = s;
                    // Only the instance in the aggregate's state confirms the call.
                    if (s !== 'disconnected' && s === this.state) this.at = this.confirmed = this.now();
                    if (started && sub) this._read(sub, ['name', 'number', 'duration']);
                }),
                name: set('name', identity((v) => { c.name = text(v); })),
                number: set('number', identity((v) => { c.number = text(v); })),
                duration: set('duration', identity((v) => {
                    if (Number.isInteger(v) && v >= 0 && v < 65535) { c.duration = v; c.durationAt = this.now(); }
                }))
            };
            this._watch(CALL, 'Call' + (i + 1), handlers, (s) => {
                if (!this.callSubs || !live()) return s.shutdown();
                sub = s;
                s.index = i;
                s.handlers = handlers;
                this.callSubs.push(s);
            });
        }
    }
    _unwatchCalls() {
        if (!this.callSubs) return;
        for (const s of this.callSubs) { s.shutdown(); this.subs = this.subs.filter((x) => x !== s); }
        this.callSubs = null;
        this.callGen++;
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
