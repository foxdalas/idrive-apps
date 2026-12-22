// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Local diagnostic stream. No raw object or lane IDs, absolute clock,
// GPS, addresses, speed of the ego vehicle or arbitrary source fields.
const kinds = ['motorbike','cycle','car','trailer','van','large','bus'];
const reasons = ['live','invalid','hidden','reduced','geometry','warning','down','stale','timing','off'];
class Trace {
    constructor() {
        this.ids = new Map();
        this.lines = [];
    }
    alias(prefix, id) {
        const key = prefix + id;
        if (!this.ids.has(key)) this.ids.set(key,this.ids.size+1);
        return this.ids.get(key);
    }
    add(frame, now) {
        const r = frame.road;
        if (this.start == null || this.ids.size > 4000 || now-this.start > 3600000 || now < this.start) {
            this.start = now;
            this.zero = null;
            this.ids.clear();
        }
        if (this.zero == null && r) this.zero = frame.stamp;
        const row = [Math.round(now-this.start),r ? Math.round(frame.stamp-this.zero) : 0,
            r ? 0 : reasons.indexOf(frame.status)];
        if (r) {
            const cm = (n) => Math.round(n*100), s = r.state;
            row.push(this.alias('l',r.lane),cm(r.width),cm(r.offset),s.left,s.right,s.change,s.acc,s.follow,s.gap);
            for (let i=0;i<2;++i) {
                const l=r.sides[i];
                if (l) row.push(this.alias('l',l.id),cm(l.center),cm(l.width));
                else row.push(0,0,0);
            }
            const cars=r.cars.concat(r.sides.map((l)=>r.neighbors.find((o)=>o.lane===l.id)).filter(Boolean));
            row.push(cars.length);
            for (const o of cars) row.push(this.alias('o',o.id),this.alias('l',o.lane),kinds.indexOf(o.kind),
                cm(o.x),cm(o.lateral),cm(o.width),o.v == null ? -10001 : cm(o.v),Number(o.following));
        }
        if (row.some((v) => !Number.isInteger(v) || Math.abs(v)>3600000)) return;
        const line = row.join(',');
        // On backpressure keep the newest samples. Sequence gaps are explicit.
        this.lines.push((this.seq = ((this.seq || 0)+1)%1000000)+','+line);
        while (this.lines.length>4 || this.lines.join(';').length>850) this.lines.shift();
    }
    take() { return this.lines.splice(0).join(';'); }
}
module.exports = { Trace, reasons, kinds };
