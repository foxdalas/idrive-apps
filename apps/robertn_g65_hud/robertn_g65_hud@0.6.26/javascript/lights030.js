// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The red light ahead, from the traffic lights the front camera reports
// (TrafficLightRecognitionFrontCameraLegacy), for the G65's stop line
// (scene3d/stopline.js). The G65 has the line's place from its map and
// shows it for a red light alone; 030 has no stop line, only the light.
//
// The drives of 25 and 26 Dec 2026: about 20 messages a second, one light
// each, several lights in turn; colour 0 red, 2 green, 15 none (with ID 63
// and x 255). x is half a metre a unit (against the speed over 63 pairs of
// messages: 0.514 in the middle, half of them 0.48 to 0.6), 250 and more is
// "far". First in the queue the car stood at x 23 to 27: the light stands
// some BEYOND metres past the line. Not checked against a measured place.
//
// The line stands before the nearest light for the whole road (arrow and
// direction 0) seen red twice, while no such light nearer or about as near
// has any other colour, seen once or more: next to a green or a yellow one
// nobody here knows which is ours. A light counts for LEASE_MS after its
// last message; between messages the car's speed carries it on.
const UNIT = 0.5, FAR = 250, NO_ID = 63, BEYOND = 10, SAME = 15, LEASE_MS = 1000, FOLLOW = 0.25, JUMP = 15;
const RED = 0;
const byte = (v) => (Number.isInteger(v) && v >= 0 && v <= 255 ? v : -1);

class Lights030 {
    constructor(now, speed) {
        this.now = now;
        this.speed = speed;   // m/s or null
        this.lost();
    }
    lost() {
        this.lights = new Map();
        this.last = null;
    }
    take(v) {
        if (!v || typeof v !== 'object') return;
        const id = byte(v.trafficLightID), x = byte(v.trafficLightPositionX), colour = byte(v.trafficLightColor), now = this.now();
        if (id < 0 || id === NO_ID) return;
        this._drive(now);
        if (x <= 0 || x >= FAR || byte(v.trafficLightArrow) !== 0 || byte(v.trafficLightIndicateDirection) !== 0) {
            this.lights.delete(id);
            return;
        }
        const seen = x * UNIT, l = this.lights.get(id);
        if (!l || Math.abs(seen - l.x) > JUMP) this.lights.set(id, { x: seen, seen, colour, n: 1, at: now });
        else {
            l.x += FOLLOW * (seen - l.x);
            l.seen = seen;
            l.n = colour === l.colour ? l.n + 1 : 1;
            l.colour = colour;
            l.at = now;
        }
    }
    // The lights come nearer by the way driven since the last call.
    _drive(now) {
        const v = this.speed(), way = this.last === null || v === null ? 0 : v * Math.max(0, now - this.last) / 1000;
        this.last = now;
        for (const [id, l] of this.lights) {
            l.x -= way;
            l.seen -= way;
            if (now - l.at >= LEASE_MS || l.x < 0) this.lights.delete(id);
        }
    }
    // Metres to the stop line of a red light, or null.
    stop() {
        this._drive(this.now());
        const all = Array.from(this.lights.values());
        const red = all.filter((l) => l.colour === RED && l.n > 1).reduce((a, l) => (a && a.x <= l.x ? a : l), null);
        if (!red) return null;
        // How near they are to one another: by the averaged place or the
        // last one seen, whichever brings them closer.
        const reach = Math.max(red.x, red.seen) + SAME;
        if (all.some((l) => l.colour !== RED && Math.min(l.x, l.seen) <= reach)) return null;
        return Math.max(0, red.x - BEYOND);
    }
}
module.exports = { Lights030, UNIT, BEYOND, LEASE_MS };
