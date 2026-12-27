// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Named values easing to their targets. A retarget starts from where the
// value is now, so a fast turn of the controller never jumps. Nothing
// runs between changes: busy() is false once every value has arrived.

// A decelerating curve (cubic-bezier 0.2, 0, 0, 1: quick to respond,
// soft to settle).
function emphasized(t) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    // Solve x(u) = t for the bezier's parameter, then y(u).
    let u = t;
    for (let i = 0; i < 6; ++i) {
        const x = 3 * (1 - u) * (1 - u) * u * 0.2 + 3 * (1 - u) * u * u * 0 + u * u * u - t;
        const dx = 3 * (1 - u) * (1 - u) * 0.2 + 6 * (1 - u) * u * (0 - 0.2) + 3 * u * u * (1 - 0);
        if (Math.abs(dx) < 1e-6) break;
        u = Math.min(1, Math.max(0, u - x / dx));
    }
    return 3 * (1 - u) * u * u * 1 + u * u * u;
}

class Animator {
    constructor(clock) {
        this.clock = clock || Date.now;
        this.values = new Map();
    }
    // Jump.
    set(name, value) { this.values.set(name, { from: value, to: value, start: 0, ms: 0 }); }
    has(name) { return this.values.has(name); }
    to(name, target, ms) {
        const now = this.clock(), v = this.values.get(name);
        if (!v) return this.set(name, target);
        if (v.to === target) return;
        this.values.set(name, { from: this.value(v, now), to: target, start: now, ms: ms || 0 });
    }
    value(v, now) {
        if (!v.ms || now >= v.start + v.ms) return v.to;
        return v.from + (v.to - v.from) * emphasized((now - v.start) / v.ms);
    }
    get(name, def) {
        const v = this.values.get(name);
        return v ? this.value(v, this.clock()) : def;
    }
    target(name) { const v = this.values.get(name); return v ? v.to : undefined; }
    busy() {
        const now = this.clock();
        for (const v of this.values.values()) if (v.ms && now < v.start + v.ms) return true;
        return false;
    }
}

module.exports = { Animator, emphasized };
