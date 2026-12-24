// SPDX-License-Identifier: MPL-2.0
// Based on the cluster-render JS client, Copyright (C) 2026 Robert Nisipeanu.
'use strict';
// Subset of the cluster-render client: image layers, plus raw messages
// for the 3D scene (scene3d/adapter.js builds those). No replay. The
// first frame after every reconnect requires a new hello and a policy
// decision; the 3D scene makes its objects again on each 'ready'.
const net = require('net');
const EventEmitter = require('events');
const DEFAULT_PATH = '/dev/shm/cluster-render/render.sock';
const BACKOFF = [250, 500, 1000, 2000];

function header(type, bytes) {
    const m = Buffer.alloc(5 + bytes);
    m.writeUInt32LE(bytes + 1, 0);
    m[4] = type;
    return m;
}

// Keep a complete pending texture, but transmit only the rectangle which
// changed since the last write. A car moving a few pixels must not stall
// the socket or delay guidance/heartbeats by sending 70 KB per pose.
function pixelWords(buffer) {
    // Buffer slices can start at any byte. A typed view needs alignment.
    if (buffer.byteOffset % 4) buffer = Buffer.from(buffer);
    return new Uint32Array(buffer.buffer, buffer.byteOffset, buffer.length / 4);
}

function frame(ref, l) {
    const w = l.opts.w, h = l.opts.h, px = l.image, prev = l.sent;
    let left = w, right = 0, top = h, bottom = 0;
    if (prev) {
        // Only equality matters here, so native byte order is sufficient.
        const current = pixelWords(px), previous = pixelWords(prev);
        for (let y = 0; y < h; ++y) {
            const start = y * w * 4, end = start + w * 4;
            if (px.compare(prev, start, end, start, end) === 0) continue;
            const row = y * w;
            let x = 0, last = w;
            while (x < left && current[row + x] === previous[row + x]) ++x;
            while (last > right && current[row + last - 1] === previous[row + last - 1]) --last;
            left = x;
            right = last;
            top = Math.min(top, y);
            bottom = y + 1;
        }
        if (top === h) return null;
    }
    const stride = 4 * (right - left);
    if (!prev || stride * (bottom - top) + 8 >= px.length) {
        const m = header(0x46, 14 + px.length);
        m.writeUInt32LE(ref, 5);
        px.copy(m, 19);
        return m;
    }
    const m = header(0x46, 22 + stride * (bottom - top));
    m.writeUInt32LE(ref, 5);
    m.writeUInt16LE(1, 17);
    m.writeUInt16LE(left, 19);
    m.writeUInt16LE(top, 21);
    m.writeUInt16LE(right - left, 23);
    m.writeUInt16LE(bottom - top, 25);
    for (let y = top; y < bottom; ++y) {
        const i = (y * w + left) * 4;
        px.copy(m, 27 + (y - top) * stride, i, i + stride);
    }
    return m;
}

// The most the 3D scene leaves queued on a socket the renderer is not
// draining; past it the scene's writes are refused and the scene dropped.
const SCENE_BACKLOG = 4 * 1024 * 1024;

class ClusterRender extends EventEmitter {
    constructor(app, path) {
        super();
        this.app = app;
        this.path = path || DEFAULT_PATH;
        this.layers = new Map();
        this.nextRef = 1;
        this.backoff = 0;
        this.closed = true;
        // Stand over BMW's HUD content (setting overStock). Older
        // renderers ignore the field and keep giving way.
        this.overStock = false;
        // The "Hide BMW speed (test)" cover runs (hud_test, PROTOCOL.md).
        this._reset();
    }
    _reset() {
        this.ready = this.g65 = this.context030 = this.blocked = false;
        this.caps = {};
        // The renderer takes the G65 frame's handoff rectangles, the dock and
        // the speed-test cover (hello g65_frame). Older ones: plain layers.
        this.g65Frame = false;
        // A new connection starts without the speed-test flag: the HUD
        // sets it again only once its gate allows the cover.
        this.hudTest = false;
        this.layers.clear();
        this.tracked = new Set();
        this.inbuf = Buffer.alloc(0);
    }
    connect() {
        this.closed = false;
        this._open();
    }
    close() {
        this.closed = true;
        clearTimeout(this.timer);
        if (this.sock) this.sock.destroy();
        this.sock = null;
        this._reset();
    }
    _open() {
        if (this.closed || this.sock) return;
        const sock = this.sock = net.connect(this.path);
        sock.on('connect', () => {
            if (this.sock === sock) this._send(Object.assign({ op: 'hello', app: this.app, proto: 1, g65_split: 1 }, this._over()));
        });
        sock.on('data', (d) => { if (this.sock === sock) this._data(d); });
        sock.on('drain', () => { if (this.sock === sock) { this.blocked = false; this._pump(); } });
        sock.on('error', () => {}); // 'close' handles the retry
        sock.on('close', () => {
            if (this.sock !== sock) return;
            const connected = this.ready;
            this.sock = null;
            this._reset();
            if (connected) this.emit('disconnected');
            if (this.closed) return;
            const delay = BACKOFF[Math.min(this.backoff++, BACKOFF.length - 1)];
            this.timer = setTimeout(() => this._open(), delay);
        });
    }
    _data(chunk) {
        this.inbuf = this.inbuf.length ? Buffer.concat([this.inbuf, chunk]) : chunk;
        while (this.sock && this.inbuf.length >= 5) {
            const len = this.inbuf.readUInt32LE(0);
            if (len < 1 || len > 1024 * 1024) return this.sock.destroy();
            if (this.inbuf.length < len + 4) return;
            const frame = this.inbuf.slice(4, len + 4);
            this.inbuf = this.inbuf.slice(len + 4);
            if (frame[0] !== 0x4a) continue;
            let ev;
            try { ev = JSON.parse(frame.toString('utf8', 1)); } catch (e) { return this.sock.destroy(); }
            if (ev && ev.ev === 'hello' && !this.ready) {
                this.g65 = ev.g65_hud === 1 && ev.g65_context === 1 && ev.g65_split === 1 &&
                    ev.guarded_hud === 2 && ev.backend === 'id7' && String(ev.targets || '').split(',').indexOf('hud:800x480') >= 0;
                this.context030 = this.g65;
                this.caps = ev;
                this.g65Frame = this.g65 && ev.g65_frame === 1;
                this.ready = true;
                this.backoff = 0;
                this.emit('ready');
            } else if (ev && ev.ev === 'target') {
                this.emit('target', ev.target, ev.state, ev.hud_wait, ev.hud_over === 1);
            } else if (ev && this.tracked.has(ev.ref)) {
                if (ev.ev === 'layer') this.emit('scene_layer', ev.ref, ev.state, ev.reason);
                else if (ev.ev === 'error') this.emit('scene_refused', ev.op, ev.ref, ev.reason);
            } else if (ev && this.layers.has(ev.ref)) {
                if (ev.ev === 'layer') this.emit('layer', ev.ref, ev.state, ev.reason);
                else if (ev.ev === 'error') this.emit('refused', ev.op, ev.ref, ev.reason);
                else if (ev.ev === 'hud_context_expired' || ev.ev === 'hud_test_expired') {
                    this.layers.delete(ev.ref);
                    this.emit('expired', ev.ref);
                }
            }
        }
    }
    _send(obj) {
        if (!this.sock || this.sock.destroyed) return;
        const b = Buffer.from(JSON.stringify(obj));
        const m = header(0x4a, b.length);
        b.copy(m, 5);
        if (!this.sock.write(m)) this.blocked = true;
    }
    heartbeat(quiet, state, traffic, road, camera, lanes) {
        // Never skip the lease renewal behind a texture: it is a few
        // hundred bytes queued in order. Stop only if the renderer has
        // stopped reading altogether.
        if (!this.g65 || !this.sock || this.sock.writableLength > 1024 * 1024) return false;
        this._send(Object.assign({ op: 'hud_alive', quiet: quiet ? 1 : 0, state, traffic: traffic ? 1 : 0, road, camera },
            this._over(), lanes));
        return true;
    }
    // The 3D scene's own objects: a ref from the shared counter whose
    // events come back as scene_layer and scene_refused.
    sceneRef() {
        const ref = this.nextRef++;
        this.tracked.add(ref);
        return ref;
    }
    // A scene object dropped: its events are not ours any more.
    retire(ref) { this.tracked.delete(ref); }
    // A JSON message, or a binary one (type byte and body), in order with
    // everything else. False when there is no connection to send on, or
    // while the socket holds more than SCENE_BACKLOG unwritten (force: a
    // drop, which always goes).
    send(obj, force) {
        if (!this.g65 || !this.sock || this.sock.destroyed) return false;
        if (!force && this.blocked && this.backlog() > SCENE_BACKLOG) return false;
        this._send(obj);
        return true;
    }
    // A part's visible (0/1), count (instances drawn) and order, to a
    // service whose hello has part_set (PROTOCOL.md "Instance data").
    partSet(ref, part, s) {
        if (!this.caps || this.caps.part_set !== 1) return false;
        const m = { op: 'part_set', ref, part };
        if (s.visible !== undefined) m.visible = s.visible ? 1 : 0;
        if (s.count !== undefined) m.count = s.count;
        if (s.order !== undefined) m.order = s.order;
        return this.send(m);
    }
    sendBinary(type, body) {
        if (!this.g65 || !this.sock || this.sock.destroyed) return false;
        if (this.blocked && this.backlog() > SCENE_BACKLOG) return false;
        const m = header(type, body.length);
        body.copy(m, 5);
        if (!this.sock.write(m)) this.blocked = true;
        return true;
    }
    /** Bytes written but not yet taken by the socket. */
    backlog() { return this.sock ? this.sock.writableLength : 0; }
    // Only while set: switched off, the messages are as before.
    _over() {
        const o = this.overStock ? { over_stock: 1 } : {};
        if (this.hudTest) o.hud_test = 1;
        return o;
    }
    image(o) {
        if (!this.g65 || o.target !== 'hud' || !Number.isInteger(o.w) || !Number.isInteger(o.h) ||
            o.w < 1 || o.w > 800 || o.h < 1 || o.h > 480) return 0;
        const ref = this.nextRef++;
        const opts = Object.assign({}, o, { iw: o.w, ih: o.h, yield: 1, guide_hold: 0, contend: 0, exclusive: 0 });
        this.layers.set(ref, { opts, anims: new Map(), nextAnim: 1 });
        this._send(Object.assign({ op: 'layer', kind: 'image', ref }, opts));
        return ref;
    }
    pixels(ref, px) {
        const l = this.layers.get(ref);
        if (!l || !Buffer.isBuffer(px) || px.length !== l.opts.w * l.opts.h * 4) return false;
        l.image = px;
        l.pending = true;
        this._pump();
        return true;
    }
    /** True while the layer's latest texture still waits for a drain. */
    queued(ref) {
        const l = this.layers.get(ref);
        return !!(l && l.pending);
    }
    _pump() {
        // Only the latest complete texture is useful. Drop or expiry
        // removes any pending frame before a future drain can send it.
        for (const [ref, l] of this.layers) {
            if (!this.g65 || this.blocked) return;
            if (!l.pending) continue;
            const m = frame(ref, l);
            l.pending = false;
            if (!m) continue;
            l.sent = l.image;
            if (!this.sock.write(m)) this.blocked = true;
        }
    }
    opacity(ref, opacity) {
        const l = this.layers.get(ref);
        if (!l || opacity === l.opts.opacity) return;
        l.opts.opacity = opacity;
        this._send({ op: 'set', ref, opacity });
    }
    animate(ref, track) {
        const l = this.layers.get(ref);
        if (!l) return;
        const keys = track.keys.map((k) => k[0] + ':' + k.slice(1).join(',')).join(' ');
        const anim = l.nextAnim++;
        const msg = { op: 'animate', ref, anim, property: track.property, keys, loop: 0, interp: 'linear' };
        l.anims.set(anim, msg);
        this._send(msg);
    }
    stopAnimations(ref) {
        const l = this.layers.get(ref);
        if (!l) return;
        l.anims.forEach((v, anim) => this._send({ op: 'stop', ref, anim }));
        l.anims.clear();
    }
    drop(ref) {
        if (this.layers.delete(ref)) this._send({ op: 'drop', ref });
    }
}
module.exports = { ClusterRender, DEFAULT_PATH };
