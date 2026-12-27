// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// What the phone itself says of its next manoeuvre. BMW's guidance service,
// which nav.js asks, rounds the distance, up to 100 m, and gives a roundabout's
// exit one angle. CarPlay says the metres, the angle and those of the
// junction's other roads; Maps on cluster has them (its README.md, "The phone's
// next manoeuvres") and tells them here where it is installed. Without it, or
// where the two do not mean the same manoeuvre, all stays as BMW gives it.
// Read-only, and no name comes with it.
const PATH = '/run/waze-on-cluster/route.sock';
const AGAIN_MS = 15000, MOST = 8192;
// A distance older than this is no longer the car's. The last turns kept.
const STALE_MS = 2000, KEPT = 6;
// A step put in another's place has its distance, to within this; the next one is further.
const ANOTHER = 30;
// The phone's metres and BMW's rounded ones may differ by this much and a tenth.
const APART = 110;
// iAP2 ManeuverType: the ones to a side, those at a fork, and round a roundabout.
const LEFT = [1, 13, 20, 22, 47, 49, 52], RIGHT = [2, 14, 21, 23, 48, 50, 53], FORK = [8, 9, 13, 14, 22, 23, 51, 52, 53], STRAIGHT = [3, 5];
const EXIT_1 = 28, EXIT_19 = 46, ROUND_AGAIN = 19, ANGLE = 50;

const int = (x, a, b) => Number.isInteger(x) && x >= a && x <= b;
const clockwise = (a) => ((a % 360) + 360) % 360;
const between = (a, b) => { const d = clockwise(a - b); return Math.min(d, 360 - d); };
// Whether a step of the phone's is the turn BMW's service names.
function matches(turn, step) {
    const type = step.type;
    if (type === ROUND_AGAIN || int(type, EXIT_1, EXIT_19)) {
        if (turn.kind !== 'roundabout') return false;
        const exit = type === ROUND_AGAIN ? null : type - EXIT_1 + 1;
        return (exit === null || !turn.exit || turn.exit === exit) &&
            (step.angle === null || !Number.isFinite(turn.exitAngle) || between(step.angle, turn.exitAngle) <= ANGLE);
    }
    if (turn.kind !== 'turn' && turn.kind !== 'branch') return false;
    const is = LEFT.includes(type) ? 'LEFT' : RIGHT.includes(type) ? 'RIGHT' : STRAIGHT.includes(type) ? 'STRAIGHT' : null;
    const named = /LEFT|RIGHT|STRAIGHT/.exec(turn.dir || '');
    if (is && named) return is === named[0];
    return turn.kind === 'branch' && FORK.includes(type);
}
// A route line's steps, those that are laid out as they should be.
function stepsOf(v) {
    const out = [];
    for (const s of Array.isArray(v.steps) ? v.steps.slice(0, 4) : []) {
        if (!s || !int(s.id, 0, 65535) || !int(s.type, 0, 255)) break;
        out.push({ id: s.id, type: s.type, angle: int(s.exit_angle, -360, 360) ? clockwise(s.exit_angle) : null, between: int(s.between, 0, 1e7) ? s.between : null,
            arms: (Array.isArray(s.angles) ? s.angles : []).filter((a) => int(a, -360, 360)).slice(0, 16).map(clockwise) });
    }
    return out;
}
class PhoneRoute {
    // opts: log, now(), path (a test's).
    constructor(opts) {
        this.o = opts;
        this.path = opts.path || PATH;
        this.on = false;
        this.lines = 0;
        this._forget();
    }
    _forget() {
        this.steps = [];
        this.metres = null;
        this.heard = -Infinity; // when the metres came
        this.era = this.count = this.since = 0;     // the phone's routes and lines so far, the lines as BMW named the turn
        this.name = null;
        this.bound = [];        // the last turns and which step each is, by BMW's name for them
    }
    enable(on) {
        if (!!on === this.on) return;
        this.on = !!on;
        if (this.on) return this._join();
        clearTimeout(this.timer);
        if (this.socket) this.socket.destroy();
        this.socket = null;
        this._forget();
    }
    _say(what) { if (this.lines++ < 20 && this.o.log) this.o.log.info('phone route: ' + what); }
    _join() {
        const sock = this.socket = require('net').createConnection(this.path);
        let buffer = '', heard = false;
        sock.setEncoding('utf8');
        sock.on('error', () => sock.destroy());
        sock.on('close', () => {
            if (sock !== this.socket) return;
            this.socket = null;
            this._forget();
            if (heard) this._say('Maps on cluster left');
            if (!this.on) return;
            this.timer = setTimeout(() => this._join(), AGAIN_MS);
            if (this.timer.unref) this.timer.unref();
        });
        sock.on('data', (data) => {
            if (sock !== this.socket) return;
            buffer += data;
            let end;
            while ((end = buffer.indexOf('\n')) >= 0) {
                let v = null;
                try { v = JSON.parse(buffer.slice(0, end)); } catch (e) { return sock.destroy(); }
                buffer = buffer.slice(end + 1);
                if (!heard) { heard = true; this._say('told by Maps on cluster'); }
                if (v && v.ev === 'route') this.take(v);
            }
            if (buffer.length > MOST) sock.destroy();
        });
    }
    take(v) {
        const now = this.o.now(), steps = v.source === 'carplay' ? stepsOf(v) : [], metres = steps.length && int(v.metres, 0, 1e7) ? v.metres : null;
        // With no route its steps' numbers begin anew.
        if (!steps.length) this.era++;
        // The line says how old it is; one that changes something else brings no newer metres.
        if (metres !== this.metres || !this.steps[0] || !steps[0] || steps[0].id !== this.steps[0].id) this.heard = now - (v.age_ms > 0 ? v.age_ms : 0);
        this.steps = steps;
        this.metres = metres;
        this.count++;
    }
    // Which of the phone's steps the turn is, or null. The two tell of the next one up
    // to a second apart, either first: a step is one turn's, and that turn's
    // only, unless the phone puts another in its place that it had not named after it.
    _bind(turn, name, near) {
        const step = this.steps[0], key = this.era + ':' + step.id, fits = near && matches(turn, step);
        let b = this.bound.find((x) => x.name === name);
        if (!b) {
            const other = this.bound.find((x) => x.key === key);
            // BMW's service began its route anew, with this very turn: once the phone has spoken since.
            if (!fits || (other && !(other.uid === turn.uid && other.epoch !== turn.routeEpoch && this.count > this.since))) return null;
            if (other) this.bound.splice(this.bound.indexOf(other), 1);
            b = { name, uid: turn.uid, epoch: turn.routeEpoch, era: this.era, key, after: [], last: this.metres, of: null, add: null, had: null };
            this.bound.push(b);
            if (this.bound.length > KEPT) this.bound.shift();
        } else if (b.key !== key) {
            if (b.era !== this.era || b.after.includes(step.id) || !fits || Math.abs(this.metres - b.last) > ANOTHER || this.bound.some((x) => x.key === key)) return b.era === this.era ? b : null;
            b.key = key;
        } else if (!matches(turn, step)) return null;
        b.after = this.steps.slice(1).map((x) => x.id);
        if (b.of !== step) {
            b.of = step;
            const next = this.steps[1] ? this.steps[1].between : null, add = { step: step.id, arms: step.arms, angle: step.angle, next, steps: this.steps.length };
            if (JSON.stringify(add) !== JSON.stringify(b.add)) b.add = add;
        }
        return b;
    }
    // The turn and its metres as BMW gives them, with what the phone adds: its own
    // metres; step, which of its manoeuvres it is; arms, the degrees of the
    // junction's other roads, and of the exit, clockwise from straight on; exact:
    // the metres are the phone's own.
    view(turn, metres) {
        // Without BMW's number two turns alike are not to be told apart.
        if (!turn || !turn.projected || !this.steps.length || !turn.uid) return { turn, metres };
        const name = [turn.routeEpoch, turn.uid, turn.kind, turn.dir, turn.exit, turn.exitAngle].join(), age = this.o.now() - this.heard;
        if (name !== this.name) { this.name = name; this.since = this.count; }
        const near = this.metres !== null && Number.isFinite(metres) && Math.abs(this.metres - metres) <= APART + metres / 10, young = age >= 0 && age <= STALE_MS;
        const b = this._bind(turn, name, near && young);
        if (!b) return { turn, metres };
        const own = b.key === this.era + ':' + this.steps[0].id;
        // Its metres hold for as long as BMW's do not change: the car stands.
        if (own && young) { b.bmw = metres; b.last = this.metres; }
        const is = own && near && (young || b.bmw === metres);
        if (b.from !== turn || b.exact !== is || b.had !== b.add) {
            b.from = turn;
            b.exact = is;
            b.had = b.add;
            b.turn = Object.assign({}, turn, b.add, { exact: is }, turn.kind === 'roundabout' && b.add.angle !== null ? { exitAngle: b.add.angle } : null);
        }
        return { turn: b.turn, metres: is ? this.metres : metres };
    }
}
module.exports = { PhoneRoute, matches, stepsOf, PATH };
