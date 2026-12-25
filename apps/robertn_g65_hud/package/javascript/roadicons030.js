// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
/*
 * Road number signs for the manoeuvre panel's second line.
 *
 * The G65 does not draw these signs: navigation gives it the finished
 * pictures. 030 has the same: a leading icon of a manoeuvre's description
 * carries a resource handle, and NavigationUtils.resolveResource returns
 * its picture. No sign is made up here: without a picture the road's
 * number stays text, as before.
 *
 *   roadLine(body)            the event's leading road icons and the text after
 *   new RoadIcons(signals, log, event, now)
 *     .line(roadLine)         { icons: [{ key, w, h, rgba }], text }: draw the
 *                             icons, PAD px of room around each, then the text
 *     .stop()
 *
 * Handles name roads, so none is ever logged.
 */
const zlib = require('zlib');

const IFACE = { iface: 'de.bmw.infotainment.navigation.navigationutils.NavigationUtils', inst: 'Main_Instance', method: 'resolveResource' };
// The G65's sign: 28 px high, as wide as the picture's shape says (rounded
// down), 2 px of room outside it on every side, 2 px between neighbours.
const HEIGHT = 28, PAD = 2, GAP = 2, MAX_W = 221;
const MAX_ICONS = 4, MAX_BYTES = 128 * 1024, MAX_SIDE = 1024, CACHE = 32;
// One question at a time; a missing service and a failed sign rest.
const CALL_MS = 900, PAUSE_MS = 250, PROXY_RETRY_MS = 30000, SIGN_RETRY_MS = 60000, TRIES = 3;
const TYPES = { 1: 'png', 2: 'bmp', 3: 'jpeg', 4: 'svg', PNG: 'png', BMP: 'bmp', JPEG: 'jpeg', SVG: 'svg' };
const VARIANTS = ['NOT_USED', 'UDS', 'WEB_SERVICE', 'INTERNET'];

const clean = (t) => String(t).replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\s\u00a0\u2000-\u200b\u202f\u205f\u3000]+/g, ' ').trim();
const slash = (x) => x.spacer === 'SLASH' || x.spacer === 4;

function handleOf(icon) {
    const h = icon && icon.iconHandle;
    if (!h || typeof h !== 'object' || h.valid !== true) return null;
    const id = typeof h.id === 'string' ? h.id : '', url = typeof h.url === 'string' ? h.url : '';
    if (!id && !url || id.length + url.length > 2048) return null;
    const variant = VARIANTS.indexOf(h.variant) >= 0 ? h.variant : VARIANTS[h.variant] || 'NOT_USED';
    return { valid: true, id, url, cache: h.cache === true, variant };
}
function words(els) {
    const out = [];
    let cut = false;
    for (const x of els) {
        if (!x || typeof x !== 'object') continue;
        if (slash(x)) { cut = true; continue; }
        const text = typeof x.text === 'string' ? x.text : x.icon && x.icon.text;
        const word = typeof text === 'string' ? clean(text) : '';
        if (!word) continue;
        if (cut && out.length) out.push('/');
        out.push(word);
        cut = false;
    }
    return out.join(' ');
}
// { roads: [{ text, handle }], rest: [text, ...] }: rest[i] is the line's
// text once the first i signs are drawn. null without a leading sign. Only
// leading icons: one further on keeps its place among the words.
function roadLine(body) {
    const els = body && body.description && Array.isArray(body.description.elements) ? body.description.elements : [];
    const roads = [], ends = [0];
    for (let i = 0; i < els.length && roads.length < MAX_ICONS; ++i) {
        const x = els[i];
        if (!x || typeof x !== 'object') break;
        if (x.spacer !== undefined && x.spacer !== null) continue;
        const handle = typeof x.text === 'string' ? null : handleOf(x.icon);
        if (!handle) break;
        roads.push({ text: typeof x.icon.text === 'string' ? clean(x.icon.text) : '', handle });
        ends.push(i + 1);
    }
    return roads.length ? { roads, rest: ends.map((n) => words(els.slice(n))) } : null;
}

// How a ByteBuffer reaches an app on 030 is not known: take each plain form.
function bytesOf(v) {
    if (Buffer.isBuffer(v)) return v;
    if (v instanceof Uint8Array) return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
    if (v instanceof ArrayBuffer) return Buffer.from(v);
    if (Array.isArray(v)) return v.length <= MAX_BYTES ? Buffer.from(v) : null;
    if (typeof v === 'string') return v.length <= MAX_BYTES * 2 ? Buffer.from(v, /^[A-Za-z0-9+/\s]+=*\s*$/.test(v) ? 'base64' : 'latin1') : null;
    if (v && typeof v === 'object' && v.data !== undefined && v.data !== v) return bytesOf(v.data);
    return null;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
// A PNG as { w, h, rgba }. Throws on anything broken, interlaced or huge.
function decodePng(buf) {
    if (buf.length > MAX_BYTES || buf.length < 45 || !buf.slice(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
    let head = null, palette = null, clear = null, ended = false;
    const parts = [];
    for (let at = 8; at + 12 <= buf.length && !ended;) {
        const n = buf.readUInt32BE(at), kind = buf.toString('latin1', at + 4, at + 8), d = buf.slice(at + 8, at + 8 + n);
        if (d.length !== n || at + 12 + n > buf.length) throw new Error('cut short');
        if (kind === 'IHDR' && n === 13) head = { w: d.readUInt32BE(0), h: d.readUInt32BE(4), depth: d[8], type: d[9], other: d[10] | d[11] | d[12] };
        else if (kind === 'PLTE') palette = d;
        else if (kind === 'tRNS') clear = d;
        else if (kind === 'IDAT') parts.push(d);
        else if (kind === 'IEND') ended = true;
        at += 12 + n;
    }
    if (!head || !ended || !parts.length || head.other || !(head.w > 0 && head.w <= MAX_SIDE && head.h > 0 && head.h <= MAX_SIDE)) throw new Error('unsupported');
    const { w, h, depth, type } = head, channels = CHANNELS[type];
    if (!channels || DEPTHS[type].indexOf(depth) < 0 || (type === 3 && !palette)) throw new Error('unsupported');
    const line = Math.ceil(w * channels * depth / 8), step = Math.max(1, channels * depth >> 3), size = (line + 1) * h;
    const raw = zlib.inflateSync(Buffer.concat(parts), { maxOutputLength: size + 1024 });
    if (raw.length < size) throw new Error('cut short');
    const rgba = Buffer.alloc(w * h * 4), max = (1 << depth) - 1;
    let prev = Buffer.alloc(line);
    for (let y = 0; y < h; ++y) {
        const filter = raw[y * (line + 1)], row = raw.slice(y * (line + 1) + 1, (y + 1) * (line + 1));
        if (filter > 4) throw new Error('bad filter');
        for (let i = 0; filter && i < line; ++i) {
            const a = i >= step ? row[i - step] : 0, b = prev[i], c = i >= step ? prev[i - step] : 0;
            if (filter === 1) row[i] += a;
            else if (filter === 2) row[i] += b;
            else if (filter === 3) row[i] += (a + b) >> 1;
            else {
                const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
                row[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
            }
        }
        // A sample as it is stored; 16 bit ones by both their bytes.
        const sample = (i) => depth === 8 ? row[i] : depth === 16 ? row.readUInt16BE(2 * i) :
            row[i * depth >> 3] >> (8 - depth - (i * depth & 7)) & max;
        const eight = (v) => depth === 8 ? v : depth === 16 ? v >> 8 : v * 255 / max;
        for (let x = 0; x < w; ++x) {
            const o = 4 * (y * w + x), s = x * channels;
            if (type === 3) {
                const k = sample(x);
                if (3 * k + 2 >= palette.length) throw new Error('bad colour');
                rgba[o] = palette[3 * k]; rgba[o + 1] = palette[3 * k + 1]; rgba[o + 2] = palette[3 * k + 2];
                rgba[o + 3] = clear && k < clear.length ? clear[k] : 255;
                continue;
            }
            const colour = type === 2 || type === 6 ? 3 : 1;
            let hidden = !!clear && clear.length >= 2 * colour && channels === colour;
            for (let c = 0; c < 3; ++c) {
                const v = sample(s + (colour === 3 ? c : 0));
                rgba[o + c] = eight(v);
                if (hidden && v !== clear.readUInt16BE(colour === 3 ? 2 * c : 0)) hidden = false;
            }
            rgba[o + 3] = channels > colour ? eight(sample(s + colour)) : hidden ? 0 : 255;
        }
        prev = row;
    }
    return { w, h, rgba };
}

// One axis: for each target pixel its first source pixel and the weights.
function weights(from, to) {
    const scale = from / to, reach = Math.max(1, scale), out = [];
    for (let i = 0; i < to; ++i) {
        const mid = (i + 0.5) * scale - 0.5, a = Math.max(0, Math.ceil(mid - reach)), b = Math.min(from - 1, Math.floor(mid + reach));
        const w = [];
        for (let k = a; k <= b; ++k) w.push(Math.max(0, 1 - Math.abs(k - mid) / reach));
        const sum = w.reduce((x, y) => x + y, 0);
        out.push(sum > 0 ? { a, w: w.map((x) => x / sum) } : { a: Math.min(from - 1, Math.max(0, Math.round(mid))), w: [1] });
    }
    return out;
}
// The picture as the G65 fits it: HEIGHT high. null when it has no width or
// is wider than the panel's line.
function fit(img) {
    const w = Math.floor(img.w / img.h * HEIGHT);
    return w < 1 || w > MAX_W ? null : resize(img, w, HEIGHT);
}
// At another size, straight alpha.
function resize(img, w, h) {
    const across = weights(img.w, w), down = weights(img.h, h), mid = new Float64Array(w * img.h * 4), rgba = Buffer.alloc(w * h * 4);
    for (let y = 0; y < img.h; ++y) for (let x = 0; x < w; ++x) {
        const { a, w: ws } = across[x], o = 4 * (y * w + x);
        for (let k = 0; k < ws.length; ++k) {
            const s = 4 * (y * img.w + a + k), alpha = ws[k] * img.rgba[s + 3];
            mid[o] += alpha * img.rgba[s]; mid[o + 1] += alpha * img.rgba[s + 1]; mid[o + 2] += alpha * img.rgba[s + 2]; mid[o + 3] += alpha;
        }
    }
    for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) {
        const { a, w: ws } = down[y], o = 4 * (y * w + x), sum = [0, 0, 0, 0];
        for (let k = 0; k < ws.length; ++k) for (let c = 0; c < 4; ++c) sum[c] += ws[k] * mid[4 * ((a + k) * w + x) + c];
        if (sum[3] < 0.5) continue;
        for (let c = 0; c < 3; ++c) rgba[o + c] = Math.min(255, Math.round(sum[c] / sum[3]));
        rgba[o + 3] = Math.min(255, Math.round(sum[3]));
    }
    return { w, h, rgba };
}

class RoadIcons {
    constructor(signals, log, event, now) {
        this.signals = signals;
        this.log = log;
        this.event = event || (() => {});
        this.now = now || (() => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; });
        this.signs = new Map(); // key: { img, tries, at }, the last used at the end
        this.proxy = null;
        this.proxyAt = this.askedAt = -Infinity;
        this.busy = this.stopped = false;
        this.said = new Set();
    }
    // Each outcome once per run, by its code alone.
    _say(code) {
        if (this.said.has(code)) return;
        this.said.add(code);
        this.event('roadicon.' + code);
        if (this.log) this.log.info('road signs: ' + code);
    }
    // What to draw now for a roadLine: the signs there are, up to the first
    // one missing, and the text of all the rest. Asks for a missing one.
    line(l) {
        const icons = [];
        for (const { handle } of l.roads) {
            const key = JSON.stringify([handle.id, handle.url]);
            let sign = this.signs.get(key);
            if (sign) this.signs.delete(key);
            else sign = { img: null, tries: 0, at: -Infinity };
            this.signs.set(key, sign);
            if (!sign.img) { this._ask(handle, sign); break; }
            icons.push(Object.assign({ key }, sign.img));
        }
        for (const key of this.signs.keys()) {
            if (this.signs.size <= CACHE) break;
            this.signs.delete(key);
        }
        return { icons, text: l.rest[icons.length] };
    }
    _ask(handle, sign) {
        const now = this.now();
        if (this.busy || this.stopped || sign.tries >= TRIES || now - sign.at < SIGN_RETRY_MS || now - this.askedAt < PAUSE_MS ||
            (!this.proxy && now - this.proxyAt < PROXY_RETRY_MS)) return;
        this.busy = true;
        Promise.resolve().then(() => this.proxy || this.signals.proxy(IFACE.iface, IFACE.inst)).then((p) => {
            if (this.stopped) { if (!this.proxy && p.shutdown) p.shutdown(); return null; }
            this.proxy = p;
            sign.tries++;
            sign.at = this.askedAt = this.now();
            return this.signals.call(p, IFACE.method, { resourceID: handle }, CALL_MS).then((reply) => {
                if (!this.stopped) this._answer(reply, sign);
            }, () => this._say('refused'));
        }, () => { this.proxyAt = this.now(); this._say('unavailable'); }).catch(() => this._say('bad')).then(() => { this.busy = false; });
    }
    _answer(reply, sign) {
        const e = reply && reply.ResolveResourceError, r = reply && reply.resource;
        if (!r || (e !== undefined && e !== null && e !== 0 && e !== 'NO_ERROR')) return this._say('refused');
        const type = TYPES[r.type], bytes = bytesOf(r.data);
        if (type !== 'png') { sign.tries = TRIES; return this._say(type || 'bad'); }
        let img = null;
        try { img = bytes && fit(decodePng(bytes)); } catch (x) { img = null; }
        if (!img) { sign.tries = TRIES; return this._say('bad'); }
        sign.img = img;
        this._say('shown');
    }
    stop() {
        this.stopped = true;
        const p = this.proxy;
        this.proxy = null;
        this.signs.clear();
        if (p && p.shutdown) { try { const r = p.shutdown(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* gone already */ } }
    }
}

module.exports = { RoadIcons, roadLine, decodePng, fit, resize, IFACE, HEIGHT, PAD, GAP, MAX_W, SIGN_RETRY_MS, PROXY_RETRY_MS, TRIES, CACHE };
