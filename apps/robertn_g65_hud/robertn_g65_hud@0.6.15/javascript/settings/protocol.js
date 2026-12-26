// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The mgu-render/1 wire format, written from mgu-render's PROTOCOL.md
// (robertnisipeanu/mgu-store, native/mgu-render): every message is
// u32 type, u32 length, then the payload, little endian. Only what the
// settings page uses is here.

const M = {
    HELLO: 1, PLACE: 2, SHOW: 3, ATLAS: 4, RAMP: 5, FRAME: 7,
    CLAIM: 9, DROP_IMAGE: 11, FPS: 12,
    X_MODE: 0x4d520001, X_GRAB: 0x4d520002, X_PIXMAP: 0x4d520003, X_PIXELS: 0x4d520004, X_ATLAS_Z: 0x4d520008
};
const E = {
    READY: 101, TICK: 102, ERROR: 103, STATS: 104, TOUCH: 105, CLOSED: 106,
    X_READY: 0x4d520101, X_STATE: 0x4d520102, X_CCU: 0x4d520103
};
const MODE = { LAYER: 1, EMBED: 2 };
const LAYOUT = { PAGE: 0, WIDE: 1, WIDE_NOBACK: 2, WIDE_NOBACK_TALL: 3 };
const CAP = { TOUCH: 1, CONTROLLER: 2, FRONT_GATE: 4, PIXMAP: 8, CONTROLLER_HOLD: 128, PACKED: 512 };
const HOLD = { KNOB: 1, PRESS: 2, TILT: 4 };
const PIX = { PREMUL: 1, OPAQUE: 2 };
// The template the HMI page names for each embed layout (PROTOCOL.md,
// "Embed layouts").
const WIDGET = { 1: 'LT_State_A4A_StockExchange' };
const PROTO = 'mgu-render/1';
const MAX_MESSAGE = 24 * 1024 * 1024;

function message(type, payload) {
    const body = payload || Buffer.alloc(0);
    const head = Buffer.alloc(8);
    head.writeUInt32LE(type >>> 0, 0);
    head.writeUInt32LE(body.length, 4);
    return Buffer.concat([head, body]);
}
function words(type, list) {
    const b = Buffer.alloc(list.length * 4);
    list.forEach((v, i) => {
        if (typeof v === 'object') b.writeFloatLE(v.f, i * 4);
        else if (v < 0) b.writeInt32LE(v, i * 4);
        else b.writeUInt32LE(v >>> 0, i * 4);
    });
    return message(type, b);
}
const f = (v) => ({ f: v });

const encode = {
    hello: (id) => message(M.HELLO, Buffer.from(id + '\0proto=' + PROTO, 'utf8')),
    mode: (mode, layout) => words(M.X_MODE, [mode, layout]),
    place: (b) => words(M.PLACE, [b.x | 0, b.y | 0, b.w | 0, b.h | 0, f(1), f(0), f(0)]),
    show: (on) => words(M.SHOW, [on ? 1 : 0]),
    fps: (n) => words(M.FPS, [n]),
    grab: (on, hold) => words(M.X_GRAB, on ? [1, hold || 0] : [0]),
    claim: (rects) => {
        const list = [rects.length];
        for (const r of rects) list.push(f(r.x), f(r.y), f(r.w), f(r.h));
        return words(M.CLAIM, list);
    },
    ramp: (id, colours) => words(M.RAMP, [id, colours.length].concat(colours)),
    atlas: (id, w, h, alpha) => {
        const head = Buffer.alloc(12);
        head.writeUInt32LE(id, 0); head.writeUInt32LE(w, 4); head.writeUInt32LE(h, 8);
        return message(M.ATLAS, Buffer.concat([head, Buffer.from(alpha.buffer, alpha.byteOffset, alpha.length)]));
    },
    atlasZ: (id, w, h, deflated) => {
        const head = Buffer.alloc(12);
        head.writeUInt32LE(id, 0); head.writeUInt32LE(w, 4); head.writeUInt32LE(h, 8);
        return message(M.X_ATLAS_Z, Buffer.concat([head, deflated]));
    },
    pixmap: (id, w, h, format, linear) => words(M.X_PIXMAP, [id, w, h, format, linear ? 1 : 0]),
    // One rect of premultiplied RGBA rows.
    pixels: (id, x, y, w, h, rgba) => {
        const head = Buffer.alloc(24);
        [id, 1, x, y, w, h].forEach((v, i) => head.writeUInt32LE(v, i * 4));
        return message(M.X_PIXELS, Buffer.concat([head, Buffer.from(rgba.buffer, rgba.byteOffset, rgba.length)]));
    },
    // Several rects of one pixmap in one message: rects [{ x, y, w, h }],
    // fill(out, at) writes their pixels in turn (packed rows) from byte `at`.
    pixelRects: (id, rects, fill) => {
        let bytes = 0;
        for (const r of rects) bytes += r.w * r.h * 4;
        const head = 8 + 8 + rects.length * 16, out = Buffer.allocUnsafe(head + bytes);
        out.writeUInt32LE(M.X_PIXELS, 0); out.writeUInt32LE(head - 8 + bytes, 4);
        out.writeUInt32LE(id, 8); out.writeUInt32LE(rects.length, 12);
        rects.forEach((r, i) => [r.x, r.y, r.w, r.h].forEach((v, k) => out.writeUInt32LE(v, 16 + i * 16 + k * 4)));
        fill(out, head);
        return out;
    },
    frame: (ops) => message(M.FRAME, ops)
};

const box = (p, i) => ({ x: p.readInt32LE(i * 4), y: p.readInt32LE(i * 4 + 4), w: p.readInt32LE(i * 4 + 8), h: p.readInt32LE(i * 4 + 12) });
// X_READY: 13, 22 or 27 words (older renderers send fewer).
function readyInfo(p) {
    const n = p.length >> 2, u = (i) => (i < n ? p.readUInt32LE(i * 4) : 0);
    const info = { version: u(0), modes: u(1), caps: u(2), embed: n >= 7 ? box(p, 3) : null,
        area: n >= 11 ? box(p, 7) : null, pixmapSide: u(11), refresh: u(12), layouts: n >= 14 ? u(13) : 0,
        wide: n >= 18 ? box(p, 14) : null };
    if (n >= 23) info.layouts = u(22);
    return info;
}
function stateInfo(p) {
    const n = p.length >> 2, u = (i) => (i < n ? p.readUInt32LE(i * 4) : 0);
    return { mode: u(0), onScreen: !!u(1), front: !!u(2), layout: n >= 4 ? u(3) : 0 };
}

// Splits a byte stream into messages; bad framing throws.
class Reader {
    constructor() { this.buf = Buffer.alloc(0); }
    push(chunk, each) {
        this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
        while (this.buf.length >= 8) {
            const type = this.buf.readUInt32LE(0), len = this.buf.readUInt32LE(4);
            if (len > MAX_MESSAGE) throw new Error('message too large: ' + len);
            if (this.buf.length < 8 + len) break;
            const payload = this.buf.slice(8, 8 + len);
            this.buf = this.buf.slice(8 + len);
            each(type, payload);
        }
    }
}

module.exports = { M, E, MODE, LAYOUT, CAP, HOLD, PIX, WIDGET, PROTO, encode, message, words, readyInfo, stateInfo, Reader };
