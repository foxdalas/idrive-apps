// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A draw list for mgu-render's FRAME (PROTOCOL.md, "Draw ops"): each op
// is a u32 code and its words, f32 coordinates in logical px and u32
// colours 0xRRGGBBAA.

const OP = { CLEAR: 1, RECT: 2, GRAD: 3, RRECT: 4, RSTROKE: 5, CARD: 6, RAMPRECT: 7, ARC: 8, LINE: 9,
    TRIS: 10, GLYPHS: 11, CLIP: 13, NOCLIP: 14, QUAD: 15, ALPHA: 16, IMAGE: 18 };

// '#rrggbb' or '#rrggbbaa', times an extra opacity, as 0xRRGGBBAA.
const parsed = Object.create(null);
function colour(c, alpha) {
    let v = parsed[c];
    if (v === undefined) {
        const s = String(c).replace('#', '');
        v = parsed[c] = (parseInt(s.slice(0, 6), 16) * 256 + (s.length >= 8 ? parseInt(s.slice(6, 8), 16) : 255)) >>> 0;
    }
    if (alpha == null || alpha >= 1) return v;
    const a = Math.round((v & 255) * Math.max(0, alpha));
    return ((v - (v & 255)) + a) >>> 0;
}
// Mix two colours (0..1).
function mixColour(a, b, t) {
    const x = colour(a), y = colour(b), out = [];
    for (let s = 24; s >= 0; s -= 8) out.push(Math.round(((x >>> s) & 255) * (1 - t) + ((y >>> s) & 255) * t));
    return '#' + out.map((v) => v.toString(16).padStart(2, '0')).join('');
}

class Ops {
    constructor() {
        this.buf = new ArrayBuffer(64 * 1024);
        this.u = new Uint32Array(this.buf);
        this.f = new Float32Array(this.buf);
        this.n = 0;
        this.opacity = 1;
    }
    _room(k) {
        if (this.n + k <= this.u.length) return;
        let size = this.u.length * 2;
        while (size < this.n + k) size *= 2;
        const buf = new ArrayBuffer(size * 4), u = new Uint32Array(buf);
        u.set(this.u.subarray(0, this.n));
        this.buf = buf; this.u = u; this.f = new Float32Array(buf);
    }
    _op(code, k) { this._room(k + 1); this.u[this.n++] = code; }
    _w(v) { this.u[this.n++] = v >>> 0; }
    _x(v) { this.f[this.n++] = v; }
    _c(c, a) { this.u[this.n++] = colour(c, a); }
    clear(c) { this._op(OP.CLEAR, 1); this._c(c); return this; }
    rect(x, y, w, h, c, a) { this._op(OP.RECT, 5); this._x(x); this._x(y); this._x(w); this._x(h); this._c(c, a); return this; }
    rrect(x, y, w, h, r, c, a) {
        this._op(OP.RRECT, 6); this._x(x); this._x(y); this._x(w); this._x(h); this._x(r); this._c(c, a); return this;
    }
    rstroke(x, y, w, h, r, lw, c, a) {
        this._op(OP.RSTROKE, 7); this._x(x); this._x(y); this._x(w); this._x(h); this._x(r); this._x(lw); this._c(c, a); return this;
    }
    // stops: [[t, colour, alpha?], ...], top to bottom
    grad(x, y, w, h, stops) {
        this._op(OP.GRAD, 5 + stops.length * 2); this._x(x); this._x(y); this._x(w); this._x(h); this._w(stops.length);
        for (const s of stops) { this._x(s[0]); this._c(s[1], s[2]); }
        return this;
    }
    card(x, y, w, h, r, stops) {
        this._op(OP.CARD, 6 + stops.length * 2); this._x(x); this._x(y); this._x(w); this._x(h); this._x(r); this._w(stops.length);
        for (const s of stops) { this._x(s[0]); this._c(s[1], s[2]); }
        return this;
    }
    // A horizontal ramp (RAMP id) over spanX..spanX+spanW.
    rampRect(x, y, w, h, r, ramp, spanX, spanW) {
        this._op(OP.RAMPRECT, 8); this._x(x); this._x(y); this._x(w); this._x(h); this._x(r); this._w(ramp);
        this._x(spanX == null ? x : spanX); this._x(spanW == null ? w : spanW);
        return this;
    }
    // Degrees clockwise from 12 o'clock; round caps.
    arc(cx, cy, r0, r1, a0, a1, c, a, round) {
        this._op(OP.ARC, 11); this._x(cx); this._x(cy); this._x(r0); this._x(r1); this._x(a0); this._x(a1); this._c(c, a);
        this._w(round ? 1 : 0); this._w(0); this._x(0); this._x(0);
        return this;
    }
    circle(cx, cy, r, c, a) { return this.arc(cx, cy, 0, r, 0, 360, c, a); }
    line(xa, ya, xb, yb, width, c, a) {
        this._op(OP.LINE, 6); this._x(xa); this._x(ya); this._x(xb); this._x(yb); this._x(width); this._c(c, a); return this;
    }
    quad(pts, c, a) {
        this._op(OP.QUAD, 9);
        for (let i = 0; i < 4; ++i) { const p = pts[Math.min(i, pts.length - 1)]; this._x(p[0]); this._x(p[1]); }
        this._c(c, a);
        return this;
    }
    // quads: Float32Array of (x y w h u0 v0 u1 v1) * n, moved down by dy
    glyphs(atlas, c, a, quads, n, dy) {
        if (!n) return this;
        this._op(OP.GLYPHS, 3 + n * 8); this._w(atlas); this._c(c, a); this._w(n);
        const f = this.f, at = this.n, end = at + n * 8;
        f.set(quads.length === n * 8 ? quads : quads.subarray(0, n * 8), at);
        if (dy) for (let i = at + 1; i < end; i += 8) f[i] += dy;
        this.n = end;
        return this;
    }
    clip(x, y, w, h) { this._op(OP.CLIP, 4); this._x(x); this._x(y); this._x(w); this._x(h); return this; }
    noclip() { this._op(OP.NOCLIP, 0); return this; }
    alpha(v) {
        v = Math.max(0, Math.min(1, v));
        if (v === this.opacity) return this;
        this.opacity = v;
        this._op(OP.ALPHA, 1); this._x(v); return this;
    }
    image(x, y, w, h, r, id) { this._op(OP.IMAGE, 6); this._x(x); this._x(y); this._x(w); this._x(h); this._x(r); this._w(id); return this; }
    // Start over in the same buffer: for a list whose bytes() were copied
    // (protocol.js, frame) before the next one is built.
    reset() { this.n = 0; this.opacity = 1; return this; }
    // A view of the list, not a copy.
    bytes() { return Buffer.from(this.buf, 0, this.n * 4); }
}

module.exports = { Ops, OP, colour, mixColour };
