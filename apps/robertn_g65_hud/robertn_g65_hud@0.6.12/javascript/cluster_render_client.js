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

// The sheet's changed cells, a rectangle each (at most as many as it has).
function patches(ref, l) {
    const w = l.opts.w, list = Array.from(l.dirty, ([c, r]) => ({ x: c.x, y: c.y + r[0], w: c.w, h: r[1] - r[0] }));
    if (!list.length) return null;
    const bytes = list.reduce((n, r) => n + r.w * r.h * 4, 0);
    const m = header(0x46, 14 + list.length * 8 + bytes);
    m.writeUInt32LE(ref, 5);
    m.writeUInt16LE(list.length, 17);
    list.forEach((r, i) => [r.x, r.y, r.w, r.h].forEach((v, k) => m.writeUInt16LE(v, 19 + i * 8 + k * 2)));
    let o = 19 + list.length * 8;
    for (const r of list) for (let y = r.y; y < r.y + r.h; ++y) o += l.image.copy(m, o, (y * w + r.x) * 4, (y * w + r.x + r.w) * 4);
    return m;
}
const short = (v) => (Number.isInteger(v) ? v : Math.round(v * 1e4) / 1e4);

// The most the 3D scene leaves queued on a socket the renderer is not
// draining; past it the scene's writes are refused and the scene dropped.
const SCENE_BACKLOG = 4 * 1024 * 1024;
// The most queued before hud_alive and the lease renewal stop: a renderer
// that has not taken this much has stopped reading. Above SCENE_BACKLOG,
// so a heartbeat always follows a scene build in the queue, which the
// renderer reads in order.
const ALIVE_BACKLOG = 2 * SCENE_BACKLOG;
// The 3D lease (PROTOCOL.md "3D lease"): a scene_refresh this often, well
// inside the service's lease, for as long as the connection is up. Not
// only while the scene has objects: renderer 0.12 (70503b3..e99fb84)
// wakes its loop every millisecond while a leasing client's lease
// deadline has passed with no 3D composite to hide, so the lease is kept
// renewed (README.md "The 3D road scene").
const REFRESH_MS = 200;
// A renewal at least this often in the byte stream while the lease is
// held: a scene build (about 1 MB) takes the renderer 600-700 ms to read
// on a loaded head unit (the drive of 24 Dec 2026, HUD 0.6.1), longer
// than the 500 ms lease, and a renewal queued only after the build came
// too late: the renderer hid the scene it was still making.
const RENEW_BYTES = 32 * 1024;
const REFRESH = (() => {
    const b = Buffer.from(JSON.stringify({ op: 'scene_refresh' }));
    const m = header(0x4a, b.length);
    b.copy(m, 5);
    return m;
})();
// The reason the service gives for an update it refuses while the lease
// has lapsed.
const LAPSED = /^the 3D lease lapsed/;
// hud_alive fields left out where the service reads an absent field the
// same as this value (server.cpp on_json, 0.11.9 on): flags it compares
// with "1", lane strings and bars with their defaults, and a counter
// after gaps (a counter set is read once gaps is there, a missing one
// as 0). lane_idx stays: an absent one drops the index from the log.
const ALIVE_DEFAULT = { mirror_diff: 0, trend: 'missing', lane_pos: 'missing', bar_min: -1, bar_max: -1, lane_rows: 0,
    jumps: 0, late: 0, switches: 0, losses: 0, withdrawals: 0, cautions: 0, rejected: 0 };
// Kept by the app, never read by the service.
const ALIVE_UNREAD = new Set(['holds']);

class ClusterRender extends EventEmitter {
    constructor(app, path) {
        super();
        this.app = app;
        this.path = path || DEFAULT_PATH;
        this.layers = new Map();
        this.nextRef = 1;
        this.backoff = 0;
        this.closed = true;
        this.sentBytes = 0;    // all it ever wrote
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
        // The scene's refs, and their parts' instances and drawn state as
        // the service holds it (part_set), by ref.
        // owners: the refs of something else than the scene, by its name.
        this.tracked = new Set();
        this.owners = new Map();
        this.sceneParts = new Map();
        this.partSeq = 0;
        // The 3D lease in ms (0: the service has none), and the epoch of a
        // lapse not yet answered.
        this.lease = 0;
        this.expiredEpoch = null;
        // The renderer takes every update to the 3D scene through a lapse
        // and only keeps it hidden (hello scene_keep): nothing is refused,
        // nothing has to be made again.
        this.keep = false;
        this.renewed = 0;
        this.unrenewed = 0;
        // Sheet binds refused while a lapse waited for its answer, by ref.
        this.unbound = new Map();
        this._refreshing(false);
        this.inbuf = Buffer.alloc(0);
    }
    connect() {
        this.closed = false;
        this._open();
    }
    close() {
        this.closed = true;
        this._refreshing(false);
        clearTimeout(this.timer);
        if (this.sock) this.sock.destroy();
        this.sock = null;
        this._reset();
    }
    _open() {
        if (this.closed || this.sock) return;
        const sock = this.sock = net.connect(this.path);
        sock.on('connect', () => {
            if (this.sock === sock) this._send(Object.assign({ op: 'hello', app: this.app, proto: 1, g65_split: 1, scene_lease: 1, scene_keep: 1 }, this._over()));
        });
        sock.on('data', (d) => { if (this.sock === sock) this._data(d); });
        sock.on('drain', () => { if (this.sock === sock) { this.blocked = false; this._pump(); this.emit('drained'); } });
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
                // It logs the road recording's geo16 records (0.11.11).
                this.geo16 = this.g65 && ev.geo16 === 1;
                // Older services leave scene_lease out: no lease, as before.
                this.lease = this.g65 && ev.scene_lease > 0 ? ev.scene_lease : 0;
                this.keep = this.lease > 0 && ev.scene_keep === 1;
                this._refreshing(true);
                this.ready = true;
                this.backoff = 0;
                this.emit('ready');
            } else if (ev && ev.ev === 'target') {
                this.emit('target', ev.target, ev.state, ev.hud_wait, ev.hud_over === 1);
            } else if (ev && ev.ev === 'scene_expired') {
                // Our 3D objects are hidden until scene_refresh with this
                // epoch; until then an older service refuses every update
                // to them (keep).
                this.expiredEpoch = ev.epoch;
                this.emit('scene_expired', ev.epoch);
            } else if (ev && this.tracked.has(ev.ref)) {
                const owner = this.owners.get(ev.ref) || 'scene';
                if (ev.ev === 'layer') this.emit(owner + '_layer', ev.ref, ev.state, ev.reason);
                else if (ev.ev === 'error') {
                    if (ev.op === 'part_set') this._partSetRefused(ev);
                    // Refused only because the lease lapsed: the scene is
                    // made again once it is answered, not a failure. So is
                    // whatever else is refused until then: a layer refused
                    // for the lapse leaves the rest of what was sent for it
                    // "no such layer" on a renderer before 0.11.15 (the drive
                    // of 25 Dec 2026, 16:20:48).
                    if ((this.keep || this.expiredEpoch === null) && !LAPSED.test(ev.reason || '')) this.emit(owner + '_refused', ev.op, ev.ref, ev.reason);
                }
            } else if (ev && this.layers.has(ev.ref)) {
                if (ev.ev === 'layer') this.emit('layer', ev.ref, ev.state, ev.reason);
                else if (ev.ev === 'error' && LAPSED.test(ev.reason || '')) this._rebind(ev.ref);
                else if (ev.ev === 'error') this.emit('refused', ev.op, ev.ref, ev.reason);
                else if (ev.ev === 'hud_context_expired' || ev.ev === 'hud_test_expired') {
                    this.layers.delete(ev.ref);
                    this.emit('expired', ev.ref);
                }
            }
        }
    }
    // Every message goes out through here, in order. What one turn of
    // the event loop writes (a tick's heartbeat, scene updates and
    // texture) leaves in one write to the socket when the turn ends, not
    // one system call and one renderer wake-up a message.
    _write(m) {
        const sock = this.sock;
        if (sock.cork && this.corked !== sock) {
            sock.cork();
            this.corked = sock;
            process.nextTick(() => {
                if (this.corked === sock) this.corked = null;
                if (!sock.destroyed) sock.uncork();
            });
        }
        if (!sock.write(m)) this.blocked = true;
        this.sentBytes += m.length;
        this.unrenewed += m.length;
        if (this.lease > 0 && this.expiredEpoch === null && this.unrenewed >= RENEW_BYTES) {
            this.unrenewed = 0;
            if (!sock.write(REFRESH)) this.blocked = true;
        }
    }
    // What this turn has written so far leaves now: a heartbeat must not
    // wait for the pictures drawn after it in the same tick.
    flush() {
        const sock = this.corked;
        if (!sock) return;
        this.corked = null;
        if (!sock.destroyed) sock.uncork();
    }
    // The 3D lease renewed from within long work: between the parts of a
    // tick, and between the steps a scene is made in.
    renew() {
        const now = Date.now();
        if (!(this.lease > 0) || this.expiredEpoch !== null || !this.sock || this.sock.destroyed ||
            now - this.renewed < REFRESH_MS / 2 || this.backlog() > ALIVE_BACKLOG) return;
        this.renewed = now;
        this._write(REFRESH);
        this.flush();
    }
    _send(obj) {
        if (!this.sock || this.sock.destroyed) return;
        const b = Buffer.from(JSON.stringify(obj));
        const m = header(0x4a, b.length);
        b.copy(m, 5);
        this._write(m);
    }
    heartbeat(quiet, state, traffic, road, camera, lanes) {
        // Never skip the lease renewal behind a texture: it is a few
        // hundred bytes queued in order. Stop only if the renderer has
        // stopped reading altogether.
        if (!this.g65 || !this.sock || this.backlog() > ALIVE_BACKLOG) return false;
        this.renewed = Date.now();
        this.unrenewed = 0;
        // Only what the service reads: about half the bytes, 10 times a
        // second while the road moves.
        const m = { op: 'hud_alive' };
        if (quiet) m.quiet = 1;
        m.state = state;
        if (traffic) m.traffic = 1;
        m.road = road;
        m.camera = camera;
        Object.assign(m, this._over());
        if (lanes) {
            for (const k of Object.keys(lanes)) {
                const v = lanes[k];
                if (!ALIVE_UNREAD.has(k) && !(Object.prototype.hasOwnProperty.call(ALIVE_DEFAULT, k) && ALIVE_DEFAULT[k] === v)) m[k] = v;
            }
        }
        this._send(m);
        return true;
    }
    // The 3D scene's own objects: a ref from the shared counter whose
    // events come back as scene_layer and scene_refused, or with another
    // owner's name in place of scene, so one's refusal is not the other's.
    sceneRef(owner) {
        const ref = this.nextRef++;
        this.tracked.add(ref);
        if (owner) this.owners.set(ref, owner);
        this.sceneParts.set(ref, new Map());
        return ref;
    }
    // A scene object dropped: its events are not ours any more.
    retire(ref) {
        this.tracked.delete(ref);
        this.owners.delete(ref);
        this.sceneParts.delete(ref);
    }
    // The lease renewal: a timer, not per frame, running while connected
    // to a service with a lease. It stops while a lapse waits
    // for its answer (a plain refresh would be refused as stale); if the
    // app stalls, so does the timer, and the service hides the scene.
    _refreshing(on) {
        if (on && this.lease > 0 && !this.refreshTimer) {
            this.refreshTimer = setInterval(() => {
                // A heartbeat renews the lease too: none needed after one.
                if (this.expiredEpoch !== null || !this.sock || this.backlog() > ALIVE_BACKLOG ||
                    Date.now() - this.renewed < REFRESH_MS / 2) return;
                this._write(REFRESH);
            }, Math.min(REFRESH_MS, Math.floor(this.lease * 0.4)));
            if (this.refreshTimer.unref) this.refreshTimer.unref();
        } else if (!on && this.refreshTimer) {
            clearInterval(this.refreshTimer);
            this.refreshTimer = null;
        }
    }
    // Answers a lapse: the scene's objects take updates again, or with
    // keep, show as they were last set.
    // discard: the renderer leaves the expired objects hidden (hello
    // scene_discard; an older one shows them again, so drop them first).
    sceneRefresh(epoch, discard) {
        if (!this.lease || !this.sock) return false;
        const m = { op: 'scene_refresh', epoch };
        if (discard && this.caps.scene_discard === 1) m.discard = 1;
        this._send(m);
        if (this.expiredEpoch === epoch) this.expiredEpoch = null;
        for (const ref of Array.from(this.unbound.keys())) this._rebind(ref);
        return true;
    }
    // A JSON message, or a binary one (type byte and body), in order with
    // everything else. False when there is no connection to send on, or
    // while the socket holds more than SCENE_BACKLOG unwritten (force: a
    // drop, which always goes).
    send(obj, force) {
        if (!this.g65 || !this.sock || this.sock.destroyed) return false;
        if (!force && this.blocked && this.backlog() > SCENE_BACKLOG) return false;
        // A scene part: its instances bound what part_set may draw.
        const parts = obj.op === 'part' && this.sceneParts.get(obj.ref);
        if (parts) {
            parts.set(obj.part, { instances: obj.node ? 0 : (obj.instances || 1), drawn: null, unconfirmed: [], forgotten: 0 });
        }
        this._send(obj);
        return true;
    }
    // A part's visible (0/1), count (instances drawn) and order, to a
    // service whose hello has part_set (PROTOCOL.md "Instance data"). As
    // the renderer's own client: false, nothing sent, for a part it does
    // not know, a count past the part's instances or an order outside
    // -1000..1000; each update carries a seq the service echoes in its
    // error.
    partSet(ref, part, s) {
        if (!this.caps || this.caps.part_set !== 1) return false;
        const parts = this.sceneParts.get(ref), p = parts && parts.get(part);
        if (!p) return false;
        if (s.count !== undefined && !(Number.isInteger(s.count) && s.count >= 0 && s.count <= p.instances)) return false;
        if (s.order !== undefined && !(Number.isInteger(s.order) && s.order >= -1000 && s.order <= 1000)) return false;
        const m = { op: 'part_set', ref, part };
        if (s.visible !== undefined) m.visible = s.visible ? 1 : 0;
        if (s.count !== undefined) m.count = s.count;
        if (s.order !== undefined) m.order = s.order;
        if (!this.g65 || !this.sock || this.sock.destroyed) return false;
        if (this.blocked && this.backlog() > SCENE_BACKLOG) return false;
        this.partSeq = this.partSeq % 4294967295 + 1;
        p.unconfirmed.push({ seq: this.partSeq, m });
        if (p.unconfirmed.length > 64) p.forgotten = p.unconfirmed.shift().seq;
        p.drawn = Object.assign(p.drawn || {}, m);
        this._send(Object.assign({}, m, { seq: this.partSeq }));
        return true;
    }
    // A part's drawn state as the service holds it (null: unknown).
    drawn(ref, part) {
        const parts = this.sceneParts.get(ref), p = parts && parts.get(part);
        return p && p.drawn ? Object.assign({}, p.drawn) : null;
    }
    // A refused part_set: its error carries the part, the update's seq and
    // the state the service holds; what we hold becomes that state with
    // the updates sent after the refused one.
    _partSetRefused(ev) {
        const parts = this.sceneParts.get(ev.ref), p = parts && parts.get(ev.part);
        if (!p || !(ev.seq > p.forgotten)) return;
        const at = p.unconfirmed.findIndex((u) => u.seq === ev.seq);
        if (at < 0) return;
        const later = p.unconfirmed.slice(at + 1);
        p.unconfirmed = later;
        if (ev.visible === undefined) { p.drawn = null; p.unconfirmed = []; return; }
        const held = { op: 'part_set', ref: ev.ref, part: ev.part, visible: ev.visible };
        if (ev.count !== undefined) held.count = ev.count;
        if (ev.order !== undefined) held.order = ev.order;
        later.forEach((u) => Object.assign(held, u.m));
        p.drawn = held;
    }
    sendBinary(type, body) {
        if (!this.g65 || !this.sock || this.sock.destroyed) return false;
        if (this.blocked && this.backlog() > SCENE_BACKLOG) return false;
        const m = header(type, body.length);
        body.copy(m, 5);
        this._write(m);
        return true;
    }
    /** Bytes written but not yet taken by the socket. Node 8, the car's,
     * has no writableLength: bufferSize there (it may count a write the
     * kernel is taking as well). 0 when neither is a number. */
    backlog() {
        const s = this.sock;
        if (!s) return 0;
        if (typeof s.writableLength === 'number') return s.writableLength;
        return typeof s.bufferSize === 'number' ? s.bufferSize : 0;
    }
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
        this.layers.set(ref, { opts });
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
    /** True while the layer's latest texture still waits for a drain; with
     *  a cell of a sheet, while that cell's pixels do. */
    queued(ref, cell) {
        const l = this.layers.get(ref);
        return !!(l && l.pending) && (!cell || !l.sent || !l.dirty || l.dirty.has(cell));
    }
    _pump() {
        // Only the latest complete texture is useful. Drop or expiry
        // removes any pending frame before a future drain can send it.
        for (const [ref, l] of this.layers) {
            if (!this.g65 || this.blocked) return;
            if (!l.pending) continue;
            const m = l.dirty && l.sent ? patches(ref, l) : frame(ref, l);
            l.pending = false;
            if (!m) continue;
            l.sent = l.image;
            if (l.dirty) l.dirty.clear();
            this._write(m);
        }
    }
    opacity(ref, opacity) {
        const l = this.layers.get(ref);
        if (!l || opacity === l.opts.opacity) return;
        l.opts.opacity = opacity;
        this._send({ op: 'set', ref, opacity });
    }
    // Effect layers and the sheet of pixels they sample (overlay030.js).
    // Their errors come back as an image's do: 'layer' and 'refused'.
    sheet(o) {
        const ref = this.nextRef++;
        this.layers.set(ref, { opts: { w: o.w, h: o.h }, image: Buffer.alloc(o.w * o.h * 4), pending: true });
        this._send({ op: 'asset', ref, target: 'hud', format: 'rgba8', w: o.w, h: o.h, sampling: 'bilinear', wrap: 'clamp' });
        return ref;
    }
    // New pixels for a cell of the sheet: only the rows that changed are
    // sent, one rectangle a cell (all that wait together, once drained).
    patch(ref, cell, px) {
        const l = this.layers.get(ref);
        if (!l || px.length !== cell.w * cell.h * 4) return false;
        const stride = l.opts.w * 4, row = cell.w * 4;
        let top = -1, bottom = 0;
        for (let y = 0; y < cell.h; ++y) {
            const to = (cell.y + y) * stride + cell.x * 4;
            if (l.image.compare(px, y * row, (y + 1) * row, to, to + row) === 0) continue;
            px.copy(l.image, to, y * row, (y + 1) * row);
            if (top < 0) top = y;
            bottom = y + 1;
        }
        if (top < 0) return true;
        if (!l.dirty) l.dirty = new Map();
        const old = l.dirty.get(cell);
        l.dirty.set(cell, old ? [Math.min(old[0], top), Math.max(old[1], bottom)] : [top, bottom]);
        l.pending = true;
        this._pump();
        return true;
    }
    sprite(o) {
        const ref = this.nextRef++;
        const opts = Object.assign({ op: 'layer', kind: 'effect', ref, yield: 1, guide_hold: 0, contend: 0, exclusive: 0 }, o);
        delete opts.klass;
        this.layers.set(ref, { opts });
        this._send(opts);
        return ref;
    }
    setSprite(ref, o) { if (this.layers.has(ref)) this._send(Object.assign({ op: 'set', ref }, o)); }
    bindSheet(ref, sampler, sheet) {
        const l = this.layers.get(ref), m = { op: 'bind', ref, sampler, asset: sheet };
        if (l) l.bind = m;
        this._send(m);
    }
    // A renderer before 0.11.15 refuses every bind while the 3D lease has
    // lapsed, a flat layer's too: sent again once the lapse is answered.
    _rebind(ref) {
        const l = this.layers.get(ref);
        this.unbound.delete(ref);
        if (!l || !l.bind) return;
        if (this.expiredEpoch !== null) this.unbound.set(ref, true);
        else this._send(l.bind);
    }
    uniform(ref, name, type, v) {
        if (!this.layers.has(ref)) return;
        const m = { op: 'uniform', ref, name, v: v.join(' ') };
        if (type) m.type = type;
        this._send(m);
    }
    // An animation with a number of its own: a new one takes its place.
    track(ref, anim, t) {
        if (!this.layers.has(ref)) return;
        const m = { op: 'animate', ref, anim, property: t.property, keys: t.keys.map((k) => k[0] + ':' + k.slice(1).map(short).join(',')).join(' '),
            loop: t.loop ? 1 : 0, interp: 'linear' };
        if (t.name) m.name = t.name;
        this._send(m);
    }
    stopTrack(ref, anim) { if (this.layers.has(ref)) this._send({ op: 'stop', ref, anim }); }
    drop(ref) {
        if (this.layers.delete(ref)) this._send({ op: 'drop', ref });
    }
}
module.exports = { ClusterRender, DEFAULT_PATH };
