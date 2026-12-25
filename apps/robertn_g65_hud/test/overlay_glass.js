// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A stand-in for the renderer's side of overlay030.js: takes the client's
// messages, answers each layer's visibility, and draws what the display
// would show at a time (sheet, uniforms, animations, scale about the
// pivot, straight alpha). For the tests and for tools/overlay-film.js.
const { Canvas } = require('../package/javascript/kit/canvas');
const { SHEET, CELL, valueAt } = require('../package/javascript/overlay030');
const G65 = require('../package/javascript/g65030');

class Glass {
    // now(): ms. auto: layers are on the display as soon as they are visible.
    constructor(client, now, auto) {
        this.client = client;
        this.now = now;
        this.auto = auto !== false;
        this.sheet = new Canvas(SHEET.w, SHEET.h);
        this.layers = new Map();
        this.log = [];
        this.waiting = [];
        Object.assign(client, { lease: 500, nextRef: 1000, sock: { destroyed: false, write: (m) => { this.binary(m); return true; } } });
        client._send = (m) => this.take(m);
        // The harness only records a drop: ours are taken off here as well.
        const drop = client.drop;
        client.drop = (ref) => { if (client.layers.delete(ref)) this.take({ op: 'drop', ref }); else drop.call(client, ref); };
    }
    binary(m) {
        if (m[4] !== 0x46) return;
        const n = m.readUInt16LE(17), rects = [];
        for (let i = 0; i < n; ++i) rects.push([0, 1, 2, 3].map((k) => m.readUInt16LE(19 + i * 8 + k * 2)));
        if (!n) rects.push([0, 0, SHEET.w, SHEET.h]);
        let o = 19 + n * 8;
        for (const [x, y, w, h] of rects) for (let r = 0; r < h; ++r) {
            m.copy(Buffer.from(this.sheet.d.buffer, this.sheet.d.byteOffset, this.sheet.d.byteLength), ((y + r) * SHEET.w + x) * 4, o, o + w * 4);
            o += w * 4;
        }
        if (o !== m.length) throw new Error('frame of ' + m.length + ' bytes, ' + o + ' described');
        this.log.push({ op: 'frame', at: this.now(), rects, bytes: m.length });
    }
    take(m) {
        this.log.push(Object.assign({ at: this.now() }, m));
        if (m.op === 'layer') { this.layers.set(m.ref, { o: m, uniforms: {}, anims: new Map() }); return; }
        const l = this.layers.get(m.ref);
        if (m.op === 'drop') { this.layers.delete(m.ref); return; }
        if (!l) return;
        if (m.op === 'set') {
            const was = l.o.visible;
            l.o = Object.assign({}, l.o, m);
            if (was !== l.o.visible) this.waiting.push(m.ref);
        } else if (m.op === 'uniform') l.uniforms[m.name] = String(m.v).split(' ').map(Number);
        else if (m.op === 'animate') l.anims.set(m.anim, { m, at: this.now(), what: m.property === 'uniform' ? m.name : m.property,
            keys: m.keys.split(' ').map((k) => { const [t, v] = k.split(':'); return [+t].concat(v.split(',').map(Number)); }) });
        else if (m.op === 'stop') l.anims.delete(m.anim);
    }
    // The renderer's answers to what changed.
    answer() {
        for (const ref of this.waiting.splice(0)) {
            const l = this.layers.get(ref);
            if (l) this.client.emit('layer', ref, l.o.visible ? 'shown' : 'hidden');
        }
    }
    value(l, what, plain, t) {
        for (const a of l.anims.values()) if (a.what === what) {
            const end = a.keys[a.keys.length - 1][0];
            return valueAt(a.keys, a.m.loop ? (t - a.at) % end : t - a.at);
        }
        return l.uniforms[what] || plain;
    }
    // The layer showing a cell of the sheet now: { alpha, x, y, scale, z }.
    look(name, t) {
        const c = CELL[name];
        for (const l of this.layers.values()) {
            const u = l.uniforms.u_src;
            if (!u || Math.round(u[0] * SHEET.w) !== c.x || Math.round(u[1] * SHEET.h) !== c.y) continue;
            const move = this.value(l, 'translate', [0, 0, 0], t), scale = this.value(l, 'scale', [1, 1, 1], t)[0], v = (n) => this.value(l, n, [0], t)[0];
            return { layer: l, cell: c, on: !!l.o.visible, alpha: l.o.visible ? v('u_alpha') : 0, x: move[0], y: move[1], scale, z: l.o.z,
                own: [v('u_x'), v('u_y'), v('u_on')], ghost: [v('u_gx'), v('u_ga')] };
        }
        return null;
    }
    _sample(c, x, y) {
        const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, out = [0, 0, 0, 0];
        for (const [i, j, w] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
            const px = c.x + x0 + i, py = c.y + y0 + j;
            if (!w || px < c.x || py < c.y || px >= c.x + c.w || py >= c.y + c.h) continue;
            const k = (py * SHEET.w + px) * 4, a = this.sheet.d[k + 3] * w;
            for (let n = 0; n < 3; ++n) out[n] += this.sheet.d[k + n] * a;
            out[3] += a;
        }
        return out[3] ? [out[0] / out[3], out[1] / out[3], out[2] / out[3], out[3]] : out;
    }
    // Onto a canvas of the slot (800 x 480), at time t.
    draw(cv, t) {
        const looks = Object.keys(CELL).filter((n) => n !== 'arrow').map((n) => this.look(n, t)).filter((l) => l && l.alpha > 0).sort((a, b) => a.z - b.z);
        for (const l of looks) {
            const r = l.layer.o, k = l.scale, ox = r.x + (r.px || 0) * (1 - k) + l.x, oy = r.y + (r.py || 0) * (1 - k) + l.y;
            const row = l.cell === CELL.row;
            for (let y = Math.max(0, Math.floor(oy)); y < Math.min(cv.h, Math.ceil(oy + r.h * k)); ++y)
                for (let x = Math.max(0, Math.floor(ox)); x < Math.min(cv.w, Math.ceil(ox + r.w * k)); ++x) {
                    const u = (x + .5 - ox) / k - .5, v = (y + .5 - oy) / k - .5;
                    const c = this._sample(l.cell, u, v);
                    if (!row) { if (c[3] > .5) cv._blend(x, y, c, l.alpha); continue; }
                    const px = new Canvas(1, 1);
                    if (c[3] > .5) px._blend(0, 0, c, 1);
                    for (const [ax, ay, a] of [[l.ghost[0], G65.LANE.ccpTop, l.ghost[1]], l.own]) {
                        const d = a > 0 && this._sample(CELL.arrow, u - ax + 1, v - ay + 1);
                        if (d && d[3] > .5) px._blend(0, 0, d, a);
                    }
                    if (px.d[3]) cv._blend(x, y, Array.from(px.d), l.alpha);
                }
        }
        return cv;
    }
}
module.exports = { Glass };
