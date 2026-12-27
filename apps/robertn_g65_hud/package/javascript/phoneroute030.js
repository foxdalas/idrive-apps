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
// A distance older than this when it is first heard is no longer the car's.
const STALE_MS = 2000;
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
        this.known = null;      // the turn last matched, by BMW's name for it, and what the phone says of it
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
        this.steps = v.source === 'carplay' ? stepsOf(v) : [];
        this.metres = this.steps.length && int(v.metres, 0, 1e7) && !(v.age_ms > STALE_MS) ? v.metres : null;
    }
    // The turn and its metres as BMW gives them, with what the phone adds: its own
    // metres; step, which of its manoeuvres it is; arms, the degrees of the
    // junction's other roads, and of the exit, clockwise from straight on; exact:
    // the metres are the phone's own.
    view(turn, metres) {
        const step = this.steps[0];
        if (!turn || !turn.projected) return { turn, metres };
        const name = [turn.routeEpoch, turn.uid, turn.kind, turn.dir, turn.exit, turn.exitAngle].join();
        const near = this.metres !== null && Number.isFinite(metres) && Math.abs(this.metres - metres) <= APART + metres / 10;
        const is = !!step && near && matches(turn, step);
        // What it said of the turn holds while BMW's service still names it.
        if (is && (!this.known || this.known.name !== name || this.known.id !== step.id || this.known.of !== step)) {
            if (!this.known || this.known.name !== name || this.known.id !== step.id) this.known = { name, id: step.id };
            this.known.of = step;
            this.known.add = { step: step.id, arms: step.arms, angle: step.angle, next: this.steps[1] ? this.steps[1].between : null, steps: this.steps.length };
        }
        const k = this.known;
        if (!k || k.name !== name) return { turn, metres };
        if (k.from !== turn || k.exact !== is || k.had !== k.add) {
            k.from = turn;
            k.exact = is;
            k.had = k.add;
            k.turn = Object.assign({}, turn, k.add, { exact: is }, turn.kind === 'roundabout' && k.add.angle !== null ? { exitAngle: k.add.angle } : null);
        }
        return { turn: k.turn, metres: is ? this.metres : metres };
    }
}
module.exports = { PhoneRoute, matches, stepsOf, PATH };
