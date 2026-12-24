// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A fake mgu-render for the settings page's tests: a unix socket that
// answers HELLO as PROTOCOL.md describes (X_READY, then READY), grants or
// refuses X_MODE, and records what the app sends, with the resources a
// host rasteriser needs (settings_raster.js). Tests push X_STATE, TICK,
// TOUCH, X_CCU and disconnects.
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const EventEmitter = require('events');

const T = { HELLO: 1, PLACE: 2, SHOW: 3, ATLAS: 4, RAMP: 5, FRAME: 7, CLAIM: 9, FPS: 12,
    X_MODE: 0x4d520001, X_GRAB: 0x4d520002, X_PIXMAP: 0x4d520003, X_PIXELS: 0x4d520004, X_ATLAS_Z: 0x4d520008 };
const E = { READY: 101, TICK: 102, ERROR: 103, TOUCH: 105, X_READY: 0x4d520101, X_STATE: 0x4d520102, X_CCU: 0x4d520103 };
const NAMES = {};
for (const k of Object.keys(T)) NAMES[T[k]] = k;

const CAPS = { touch: 1, controller: 2, front: 4, pixmap: 8, packed: 512 };

// fs.rmSync is newer than the unit's Node 8.
function rmrf(p) {
    let st;
    try { st = fs.lstatSync(p); } catch (e) { return; }
    if (st.isDirectory()) { for (const n of fs.readdirSync(p)) rmrf(path.join(p, n)); fs.rmdirSync(p); } else fs.unlinkSync(p);
}
function packet(type, payload) {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(type >>> 0, 0); h.writeUInt32LE(payload.length, 4);
    return Buffer.concat([h, payload]);
}
function u32s(list) {
    const b = Buffer.alloc(list.length * 4);
    list.forEach((v, i) => (v < 0 ? b.writeInt32LE(v, i * 4) : b.writeUInt32LE(v >>> 0, i * 4)));
    return b;
}

class FakeRender extends EventEmitter {
    // opts: { legacy: READY only, layouts (bits), caps, refuse: ERROR on X_MODE, grant: X_STATE on X_MODE (default),
    //   silentShow: no X_STATE on SHOW (default: on screen, not yet in front), errorOn: { type: 'X_ATLAS_Z', id } an
    //   ERROR for that message (and that pixmap id), as a renderer out of room answers an upload }
    constructor(opts) {
        super();
        this.opts = Object.assign({ layouts: 0b11, caps: CAPS.touch | CAPS.controller | CAPS.front | CAPS.pixmap | CAPS.packed, grant: true }, opts);
        this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mgu-render-'));
        this.path = path.join(this.dir, 'render.sock');
        this.clients = [];
        this.log = [];
        this.connections = 0;
        this.server = net.createServer((s) => this._client(s));
    }
    listen() { return new Promise((ok) => this.server.listen(this.path, ok)); }
    _client(s) {
        this.connections++;
        const c = { s, buf: Buffer.alloc(0), res: { atlases: new Map(), ramps: new Map(), pixmaps: new Map() }, sent: [], pixels: [], frame: null, frames: 0, shown: false, grab: null, mode: null };
        this.clients.push(c);
        this.client = c;
        s.on('data', (chunk) => {
            c.buf = Buffer.concat([c.buf, chunk]);
            while (c.buf.length >= 8) {
                const type = c.buf.readUInt32LE(0), len = c.buf.readUInt32LE(4);
                if (c.buf.length < 8 + len) break;
                const p = c.buf.slice(8, 8 + len);
                c.buf = c.buf.slice(8 + len);
                this._message(c, type, p);
            }
        });
        s.on('error', () => {});
        s.on('close', () => { c.closed = true; this.emit('gone', c); });
    }
    _message(c, type, p) {
        const name = NAMES[type] || type;
        c.sent.push(name);
        this.log.push(name);
        const w = (i) => p.readUInt32LE(i * 4), fl = (i) => p.readFloatLE(i * 4);
        const err = this.opts.errorOn;
        if (err && err.type === name && (err.id == null || err.id === w(0))) this._send(c, E.ERROR, Buffer.from(err.text || 'out of room'));
        switch (type) {
            case T.HELLO: {
                c.hello = p.toString('utf8');
                if (!this.opts.legacy && /\0proto=mgu-render\/1/.test(c.hello)) {
                    const layouts = this.opts.layouts;
                    const words = [1, 3, this.opts.caps, 104, 88, 1796, 632, 108, 82, 1790, 638, 2048, 60000, layouts & 7,
                        layouts & 2 ? 0 : 0, layouts & 2 ? 88 : 0, layouts & 2 ? 1920 : 0, layouts & 2 ? 632 : 0, 0, 88, 1920, 632, layouts, 0, 0, 0, 0];
                    this._send(c, E.X_READY, u32s(words));
                }
                this._send(c, E.READY, u32s([4, 1920, 720, 1]));
                break;
            }
            case T.X_MODE:
                c.mode = [w(0), p.length >= 8 ? w(1) : 0];
                if (this.opts.refuse) {
                    this._send(c, E.ERROR, Buffer.from('layout not offered'));
                    this.state(c, { mode: 1, layout: 0 });
                } else if (this.opts.grant) this.state(c, { mode: c.mode[0], layout: c.mode[1], onScreen: 0, front: 0 });
                break;
            case T.PLACE: c.place = [p.readInt32LE(0), p.readInt32LE(4), p.readInt32LE(8), p.readInt32LE(12), fl(4), fl(5), fl(6)]; break;
            case T.SHOW:
                c.shown = !!w(0);
                if (this.opts.grant && !this.opts.silentShow && c.mode) this.state(c, { mode: c.mode[0], layout: c.mode[1], onScreen: c.shown ? 1 : 0, front: 0 });
                this.emit('show', c, c.shown);
                break;
            case T.FPS: c.fps = w(0); break;
            case T.CLAIM: c.claims = []; for (let i = 0; i < w(0); ++i) c.claims.push([fl(1 + i * 4), fl(2 + i * 4), fl(3 + i * 4), fl(4 + i * 4)]); break;
            case T.X_GRAB: c.grab = [w(0), p.length >= 8 ? w(1) : 0]; break;
            case T.RAMP: { const n = w(1), cs = []; for (let i = 0; i < n; ++i) cs.push(w(2 + i)); c.res.ramps.set(w(0), cs); break; }
            case T.ATLAS: c.res.atlases.set(w(0), { w: w(1), h: w(2), alpha: new Uint8Array(p.slice(12)) }); break;
            case T.X_ATLAS_Z: c.res.atlases.set(w(0), { w: w(1), h: w(2), alpha: new Uint8Array(zlib.inflateSync(p.slice(12))) }); break;
            case T.X_PIXMAP: c.res.pixmaps.set(w(0), { w: w(1), h: w(2), opaque: w(3) === 2, d: new Uint8Array(w(1) * w(2) * 4) }); break;
            case T.X_PIXELS: {
                const pix = c.res.pixmaps.get(w(0)), n = w(1);
                let off = 8 + n * 16;
                const sent = { id: w(0), rects: [], bytes: p.length };
                c.pixels.push(sent);
                for (let k = 0; k < n; ++k) {
                    const [x, y, rw, rh] = [w(2 + k * 4), w(3 + k * 4), w(4 + k * 4), w(5 + k * 4)];
                    if (x + rw > pix.w || y + rh > pix.h || off + rw * rh * 4 > p.length) throw new Error('X_PIXELS rect outside pixmap ' + w(0));
                    sent.rects.push([x, y, rw, rh]);
                    for (let row = 0; row < rh; ++row) {
                        pix.d.set(p.slice(off, off + rw * 4), ((y + row) * pix.w + x) * 4);
                        off += rw * 4;
                    }
                }
                break;
            }
            case T.FRAME: c.frame = Buffer.from(p); c.frames++; this.emit('frame', c); break;
            default: break;
        }
    }
    _send(c, type, payload) { if (!c.closed) c.s.write(packet(type, payload)); }
    state(c, s) {
        c = c || this.client;
        s = Object.assign({ mode: 2, onScreen: 1, front: 1, layout: 1 }, s);
        this._send(c, E.X_STATE, u32s([s.mode, s.onScreen ? 1 : 0, s.front ? 1 : 0, s.layout]));
    }
    tick(c) { c = c || this.client; this._send(c, E.TICK, u32s([c.frames, 0])); }
    touch(phase, x, y, c) {
        c = c || this.client;
        const b = Buffer.alloc(12); b.writeUInt32LE(phase, 0); b.writeFloatLE(x, 4); b.writeFloatLE(y, 8);
        this._send(c, E.TOUCH, b);
    }
    ccu(knob, press, tilt, c) {
        c = c || this.client;
        const b = Buffer.alloc(8); b[0] = (this.seq = ((this.seq || 0) + 1) & 255); b.writeUInt16BE(knob & 0xffff, 1); b[3] = press; b[4] = tilt;
        this._send(c, E.X_CCU, b);
    }
    drop(c) { (c || this.client).s.destroy(); }
    close() {
        for (const c of this.clients) c.s.destroy();
        return new Promise((ok) => this.server.close(() => { rmrf(this.dir); ok(); }));
    }
}

module.exports = { FakeRender, CAPS, rmrf };
