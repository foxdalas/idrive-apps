// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Canvas, rgba } = require('./kit/canvas');
const arrows = require('./hud_nav');
const palette = require('./hud/palette.json');

// SHUD030 v1, shared with the 030 preview. Keep the donor masks at their
// native pixel pitch. Nothing here depends on a running Maps process.
const DIGEST = '7e0da661cf1823eba9266cd7c62b47fd9d067e1ef7337e570427d466feba8ec7';
const VEHICLES = '16324ebd8a62881f9a5c7dce43607c0364a85a733d85aef1c6e576dc6512ca35';
// SlopeHudDiApp 4.62.12 maneuver_asset_ferry_ece, 80 px alpha.
const ferry = { atlasW:80, alpha:require('zlib').inflateSync(Buffer.from(
    'eNpjYBgFo2AUjIJRMICAVccYCmSoYVz0h/8w0EsF40z//KeqeT3/qWuemBICCA/H5GHWgRN4k2Gc8bv/OAEZ8WH58T81zcNrHOnm4TeOZPMIGEeqeYSMI9U8SSUCYMjnD6bKDlIA4fwR+p8UQER8LKGyeTy3qGseg+kv6prH0EBl85gOUNc8Btl31DWP+ERDbP5dQmXziE00RJcvRCYa4sureiqbx7KFuuYxcK2krnkMDB6rH/2hbnk/CsgC4oH5jR3liQbM6BLMhknlHY35AeIkGMaRfhoWe++maCDLaE59D5M5lcZOnGn8JU+Q08OfJZpw05agJJ4nxXyEzJL2Sp4PbWA8uXTm9ncw69+humBHx+C6Q//A3O+3z1yC2vhxXrKXFD7zeqFWn02WAHHZbOf8QE29P2bbsIFkJFLOEZOeIead8WdEFNRTviOZNlUWLsHof5qweT3/v5zuM0cVE8rZAPbekw05Qqgy5n2nv/zvwVsCcGEXZxQWZiRNxygYBaNgFIyCwQUAPiAYfg==','base64')) };
const TURNS = 8 + 800 * 72 * 4;
const LANES = TURNS + 30 * 52 * 52;
const ROAD = LANES + 13 * 32 * 32;
const NUMBERS = ROAD + 501 * 12 + 61702;
const WHITE = [255, 255, 255, 255], DIM = [255, 255, 255, 97];
const TURN = { STRAIGHT_ON: 0, SLIGHT_LEFT: 1, LEFT: 2, HARD_LEFT: 3, SLIGHT_RIGHT: 4, RIGHT: 5,
    HARD_RIGHT: 6, UTURN_LEFT: 7, UTURN_RIGHT: 8 };
const LANE = { STRAIGHT_ON: 0, LEFT: 1, SLIGHT_LEFT: 2, RIGHT: 3, SLIGHT_RIGHT: 4 };
const bytes = (cv) => Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.byteLength);

function font(buf, start, count) {
    const glyphs = new Map(), bits = start + count * 12;
    for (let i = 0; i < count; ++i) {
        const p = start + i * 12;
        glyphs.set(String.fromCharCode(buf.readUInt16LE(p)), {
            step: buf.readInt16LE(p + 2) / 16, x: buf.readInt8(p + 4), y: buf.readInt8(p + 5),
            w: buf[p + 6], h: buf[p + 7], pos: bits + buf.readUInt32LE(p + 8)
        });
    }
    return glyphs;
}

// The main arrow's scale (the 52 px fallback) times SlopeHud's 0.75.
const NEXT_SCALE = .63 * .75;
// The measured gap to the second manoeuvre, in the first one's units:
// metres below 1 km, else km; yards (UK) or feet below half a mile, else mi.
function gapLabel(gap, unit, uk) {
    const tenths = (v) => (Math.round(v * 10) / 10).toFixed(1);
    if (unit === 'km' || unit === 'm') return gap < 1000 ? '+' + Math.round(gap) + ' m' : '+' + tenths(gap / 1000) + ' km';
    if (unit !== 'yd' && unit !== 'ft' && unit !== 'mi') return '';
    if (gap >= 1609.344 / 2) return '+' + tenths(gap / 1609.344) + ' mi';
    return unit === 'yd' || uk ? '+' + Math.round(gap / .9144) + ' yd' : '+' + Math.round(gap / .3048) + ' ft';
}
function maskIndex(m) {
    if (m.kind === 'destination' && m.flag !== false) return 29;
    if (m.kind === 'roundabout' && !m.exit && Number.isFinite(m.exitAngle) && m.exitAngle % 45 === 0)
        return 13 + (m.side === 'left' ? 8 : 0) + (((m.exitAngle % 360) + 360) % 360) / 45;
    if (m.kind === 'turn' && !m.geom && Number.isInteger(TURN[m.dir])) return TURN[m.dir];
    if (m.kind === 'keep' || m.kind === 'lanechange') return m.dir === 'LEFT' ? 9 : m.dir === 'RIGHT' ? 10 : -1;
    if (m.kind === 'branch' && !m.geom) {
        if (m.dir === 'HIGHWAY_OUT_LEFT') return 11;
        if (m.dir === 'HIGHWAY_OUT_RIGHT') return 12;
    }
    return -1;
}

// LaneGuidingView, origin (513,198) with a 32 px mask and 4 px gap. The
// centre of the first visible lane in the 320 px donor buffer, the pitch
// and the full-row index of the first visible lane.
function laneGeometry(row) {
    const window = arrows.laneWindow(row), n = window.lanes.length;
    const inset = n <= 4 ? 54 : n === 5 ? 36 : n === 6 ? 15 : 0;
    return { window, step: 36, first: 43 + inset + 16, from: window.from || 0, count: n };
}

class Art030 {
    constructor(file, vehicleFile) {
        this.buf = fs.readFileSync(file || path.join(__dirname, 'hud/shud030.bin'));
        if (this.buf.length !== 394479 || crypto.createHash('sha256').update(this.buf).digest('hex') !== DIGEST)
            throw new Error('Invalid HUD artwork');
        this.road = font(this.buf, ROAD, 501);
        this.numbers = font(this.buf, NUMBERS, 14);
        // A missing optional atlas must not disable turns, lanes, the log
        // page or independently sourced BMW camera notices.
        this.vehicles = null;
        let models;
        try { models = fs.readFileSync(vehicleFile || path.join(__dirname, 'hud/vehicles.bin')); }
        catch (e) { return; }
        if (crypto.createHash('sha256').update(models).digest('hex') !== VEHICLES) return;
        this.vehicles = Object.create(null);
        let pos = 8;
        for (const kind of ['car', 'van', 'large', 'bus', 'motorbike', 'cycle', 'trailer']) {
            const w = models[pos++], h = models[pos++], end = pos + w * h * 4;
            this.vehicles[kind] = { w, h, d: models.slice(pos, end) };
            pos = end;
        }
    }

    unpack(g) {
        if (!g.alpha) {
            g.atlasW = g.w;
            g.alpha = Buffer.alloc(g.w * g.h);
            for (let i = 0; i < g.alpha.length; ++i) {
                const b = this.buf[g.pos + (i >> 1)];
                g.alpha[i] = (i % 2 ? b & 15 : b >> 4) * 17;
            }
        }
    }

    // Exit and stop numbers use the same donor glyphs as the street name.
    // Only the digits need to be scaled to fit inside the arrow.
    badge(cv, n, x, y, height, color) {
        if (!Number.isInteger(n) || n < 1 || n > 99) return;
        const digits = Array.from(String(n), (c) => this.road.get(c));
        const width = digits.reduce((w, g) => w + g.step, 0);
        const scale = Math.min(height / 18, height * 1.4 / width);
        let left = x - width * scale / 2;
        for (const g of digits) {
            this.unpack(g);
            cv._blit(g, 0, 0, g.w, g.h, left + g.x * scale, y + (9 + g.y) * scale, scale, color);
            left += g.step * scale;
        }
    }

    // The font stores a pair of 4-bit coverages per byte, high nibble first.
    line(cv, text, x, baseline, width, face, color, exact) {
        face = face || this.road;
        const clean = String(text || '').normalize('NFC').replace(/[\x00-\x1f\x7f\s\u200b]+/g, ' ').trim().slice(0, 256);
        let chars = Array.from(clean);
        if (!chars.length || width <= 0) return 0;
        if (!chars.every((c) => face.has(c))) {
            // Recover an accented base letter when possible. Unsupported
            // scripts are omitted instead of projecting a string of '?'.
            chars = Array.from(clean.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
            if (!chars.every((c) => face.has(c))) return 0;
        }
        let total = chars.reduce((n, c) => n + face.get(c).step, 0);
        if (total > width) {
            if (exact) return 0;
            const dots = face.has('…') ? ['…'] : ['.', '.', '.'];
            const extra = dots.reduce((n, c) => n + face.get(c).step, 0);
            while (chars.length && total + extra > width) total -= face.get(chars.pop()).step;
            if (!chars.length) return 0;
            chars = chars.concat(dots);
        }
        let pen = x;
        for (const c of chars) {
            const g = face.get(c), left = Math.round(pen) + g.x;
            for (let i = 0; i < g.w * g.h; ++i) {
                const b = this.buf[g.pos + (i >> 1)], a = i % 2 ? b & 15 : b >> 4;
                if (a) cv._blend(left + i % g.w, baseline + g.y + Math.floor(i / g.w), color || WHITE, a / 15);
            }
            pen += g.step;
        }
        return Math.round(pen - x);
    }

    mask(cv, offset, size, x, y, color) {
        for (let i = 0; i < size * size; ++i) {
            const a = this.buf[offset + i];
            if (a) cv._blend(x + i % size, y + Math.floor(i / size), color, a / 255);
        }
    }

    // A unit is inseparable from its value. Never abbreviate either with dots.
    distance(cv, number, unit, x, base, width, center) {
        const measure = (face, s) => Array.from(s).reduce((n, c) => n + (face.has(c) ? face.get(c).step : Infinity), 0);
        const unitW = measure(this.road, unit);
        for (const face of [this.numbers, this.road]) {
            const n = Math.round(measure(face, number)), total = n + 6 + Math.ceil(unitW);
            if (!n || !unitW || total > width) continue;
            const left = center ? x + Math.round((width - total) / 2) : x;
            if (!this.line(cv, number, left, base, width - unitW - 5, face, WHITE, true)) continue;
            this.line(cv, unit, left + n + 6, base, width - n - 6, this.road, WHITE, true);
            return total;
        }
        return 0;
    }

    // Smaller companion labels use the same donor glyph metrics. Fit
    // complete tokens only, including the unit and the leading plus.
    compact(cv, text, x, baseline, width, scale, color, left) {
        const glyphs = Array.from(text, c => this.road.get(c));
        if (glyphs.some(g => !g)) return 0;
        const advance = glyphs.reduce((n,g) => n + g.step, 0);
        scale = Math.min(scale, width / advance);
        if (scale < (left ? .84 : .72)) return 0;
        let pen = x + (left ? 0 : (width - advance * scale) / 2);
        for (const g of glyphs) {
            if (g.w && g.h) {
                this.unpack(g);
                cv._blit(g, 0, 0, g.w, g.h, pen + g.x * scale, baseline + g.y * scale, scale, color);
            }
            pen += g.step * scale;
        }
        return advance * scale;
    }

    fitStreet(text, width) {
        const clean = text.normalize('NFC').replace(/[\s\u200b]+/g,' ').trim().slice(0,256);
        const measure = s => Array.from(s).reduce((n,c) => n + (this.road.has(c) ? this.road.get(c).step : Infinity),0);
        const limit = width/.84;
        const full = measure(clean);
        if (full <= limit || !Number.isFinite(full)) return clean;
        // Abbreviate only whole street types and a leading title.
        const short = clean.replace(/^(Avenida|Avinguda|Carretera|Passeig|Calle|Carrer|улица|проспект) /i,
            word => ({avenida:'Av.',avinguda:'Av.',carretera:'Ctra.',passeig:'Pg.',calle:'C/',carrer:'C/',
                'улица':'ул.','проспект':'пр-т'})[word.trim().toLowerCase()]+' ')
            .replace(/^(ул[.]|пр-т) Академика /i,'$1 акад. ')
            .replace(/ (Street|Avenue|Boulevard|Road|Drive)$/i,
                word => ' '+({street:'St.',avenue:'Ave.',boulevard:'Blvd.',road:'Rd.',drive:'Dr.'})[word.trim().toLowerCase()]);
        if (measure(short)<=limit) return short;
        // Preserve a terminal route number or compass direction if it fits.
        const tail = / (?:[A-Z]{0,3}-?\d{1,5}[A-Z]?|N|S|E|W|NE|NW|SE|SW)$/.exec(short);
        const suffix = tail && measure(tail[0]+'…')<limit*.55 ? tail[0] : '';
        const chars = Array.from(short.slice(0,short.length-suffix.length));
        let room=limit-measure('…'+suffix), count=0;
        for (const c of chars) {
            if (!this.road.has(c) || (room-=this.road.get(c).step)<0) break;
            ++count;
        }
        let prefix=chars.slice(0,count).join('').trim();
        const split=prefix.lastIndexOf(' ');
        if (split>=6 && split>=prefix.length*.78 && chars[count]!==' ') prefix=prefix.slice(0,split);
        return prefix ? prefix+'…'+suffix : clean;
    }
    streetLabel(cv, text, x, base, width) {
        const label = this.fitStreet(text,width);
        if (!this.line(cv,label,x,base,width,this.road,WHITE,true) &&
            !this.compact(cv,label,x,base-1,width,1,WHITE,true))
            this.line(cv,text,x,base,width);
    }

    street(cv, road, shield, x, base, width, second) {
        if (shield && road.indexOf(shield) === 0 && /^[A-Z0-9 -]{1,7}$/.test(shield)) {
            const rest = road.slice(shield.length).replace(/^ *\/? */, '');
            const size = Math.ceil(Array.from(shield).reduce((n,c) => n + this.road.get(c).step, 0) * .86) + 14;
            if (size <= width && (!rest || width - size >= 52)) {
                cv.strokeRoundRect(x+1, base-21, size-2, 25, 5, 1.8, '#b8dafa');
                this.compact(cv, shield, x, base-1, size, .86, WHITE);
                if (rest) this.street(cv, rest, second, x+size+8, base, width-size-8);
                return;
            }
        }
        this.streetLabel(cv, road, x, base, width);
    }

    focusDistance(cv, number, unit, base, width) {
        const digits = Array.from(number, c => this.numbers.get(c));
        const suffix = Array.from(unit, c => this.road.get(c));
        if (digits.concat(suffix).some(g => !g)) return 0;
        const scale = 1.24;
        const advance = glyphs => glyphs.reduce((sum,g) => sum + g.step, 0);
        const offset = Math.ceil(advance(digits)*scale) + 6;
        if (offset + Math.ceil(advance(suffix)) > width) return 0;
        let pen = 82;
        for (const g of digits) {
            this.unpack(g);
            cv._blit(g, 0, 0, g.w, g.h, pen + g.x*scale, base + g.y*scale, scale, WHITE);
            pen += g.step*scale;
        }
        this.line(cv, unit, 82 + offset, base, width - offset, this.road, WHITE, true);
        return offset + advance(suffix);
    }

    turn(m, street) {
        const cv = new Canvas(320, 96), index = maskIndex(m);
        if (m.kind === 'recalc') return this.recalc(cv);
        // Keep the text origin fixed as the turn moves into focus.
        const detail = m.phase === 'HIGH_GUIDING_DETAIL';
        const size = detail ? 62 : m.phase === 'HIGH_GUIDING' ? 58 : m.phase === 'PREANNOUNCEMENT' ? 42 : 52;
        const ink = size === 42 ? [202,221,247,255] : WHITE;
        const cx = size > 52 ? 46 : 50;
        if (m.kind === 'transport' && m.dir === 'FERRY') {
            cv._blit(ferry, 0,0,80,80,cx-size/2,48-size/2,size/80,ink);
        } else if (index >= 0) {
            const start = TURNS + 52 * 52 * index;
            if (size === 52) this.mask(cv, start, 52, 24, 22, WHITE);
            else cv._blit({ alpha:this.buf.slice(start, start + 52*52), atlasW:52 },
                0, 0, 52, 52, cx-size/2, 48-size/2, size/52, ink);
        } else {
            const scale = (m.kind === 'roundabout' ? .76 : .63) * Math.min(size, 56)/52;
            arrows.drawArrow(cv, m, cx, 48, scale, ink, DIM, this);
        }
        const number = m.dist != null && m.unit ? String(m.dist) : '';
        const road = street !== false && m.road || '';
        const base = number && road ? 42 : 57;
        const next = m.then && !m.then.unreliable && m.then.kind !== 'follow' ? m.then : null;
        const gap = next && next.gap;
        const label = Number.isFinite(gap) && gap >= 1 ? gapLabel(gap, m.unit, m.uk) : '';
        const width = label ? 132 : next ? 164 : 221;
        const distance = number && ((detail && this.focusDistance(cv, number, m.unit, base, width)) ||
            this.distance(cv, number, m.unit, 82, base, width));
        // Keep the primary distance intact if the companion would crowd it.
        if (number && !distance && next) return this.turn(Object.assign({}, m, { then:null }), street);
        if (road) this.street(cv, road, m.shield, 82, distance ? 70 : 57, width, m.secondShield);
        if (next) {
            const ink = [202, 221, 247, 235];
            cv.fillRect(label ? 221 : 252, 24, 1, 49, [156, 190, 235, 112]);
            // SlopeHud's second panel is drawn at 0.75 scale of the first.
            arrows.drawArrow(cv, next, label ? 267 : 279, label ? 36 : 48, NEXT_SCALE, ink, DIM, this);
            if (label) this.compact(cv, label, 225, 73, 84, .83, ink);
        }
        return bytes(cv);
    }

    // Route recalculation: a circular arrow in the manoeuvre position, in
    // the dimmed preannouncement ink, with no distance or street.
    recalc(cv) {
        const ink = [202, 221, 247, 255], cx = 50, cy = 48;
        cv.arc(cx, cy, 15, 20.5, 60, 350, ink);
        const a = 60 * Math.PI / 180, r = 17.75;
        const tip = [cx + r * Math.sin(a), cy - r * Math.cos(a)];
        // Arrowhead pointing along the clockwise direction at the gap.
        const t = [Math.cos(a), Math.sin(a)], n = [Math.sin(a), -Math.cos(a)];
        cv.triangle([[tip[0] + n[0] * 8, tip[1] + n[1] * 8], [tip[0] - n[0] * 8, tip[1] - n[1] * 8],
            [tip[0] - t[0] * 9, tip[1] - t[1] * 9]], ink);
        return bytes(cv);
    }

    laneClass(cv, lane, cx, ink) {
        // Fit a short class label under the direction, in the same cell.
        const token = { BUS:'BUS', HOV:'HOV', TOLL_ETC:'ETC', TOLL_CASH:'CASH', TOLL_ETC_CASH:'TOLL' }[lane.info];
        if (!token) return false;
        const glyphs = Array.from(token, c => this.road.get(c));
        if (glyphs.some(g => !g)) return false;
        const advance = glyphs.reduce((n,g) => n + g.step, 0);
        // The whole cell stays within donor rows 6..30, the strip's crop.
        const scale = Math.min(.5, 31/advance);
        let x = cx - advance*scale/2;
        for (const g of glyphs) {
            this.unpack(g);
            cv._blit(g, 0, 0, g.w, g.h, x+g.x*scale, 30+g.y*scale, scale, ink);
            x += g.step*scale;
        }
        const directions = (lane.follows || [lane.follow]).concat(lane.others || []).filter(d => d && d !== 'NONE');
        const index = LANE[directions[0]];
        if (directions.length === 1 && Number.isInteger(index)) {
            const start = LANES + index*1024;
            cv._blit({ alpha:this.buf.slice(start,start+1024), atlasW:32 },
                0, 0, 32, 32, cx-8.5, 5, .53, lane.hi ? ink : DIM);
        } else arrows.drawLaneArrows(cv, lane, cx, 12.5, .5, lane.hi ? ink : DIM, DIM);
        return true;
    }

    lanes(row) {
        if (!row || !row.lanes || !row.lanes.some((l) => l.hi && l.follow !== 'NONE')) return null;
        const cv = new Canvas(320, 44), { window, step, first } = laneGeometry(row), list = window.lanes;
        // Preserve the full-row index even when only seven lanes fit.
        const best = row.lanes[row.rec];
        const emphasize = best && best.hi && row.lanes.filter(l => l.hi).length > 1;
        list.forEach((lane, i) => {
            const ink = emphasize && lane !== best ? [255,255,255,182] : WHITE;
            const cx = first + i * step;
            // A marker array includes the two shoulders. Internal lines
            // are drawn only when the full source row is unambiguous.
            if (i && row.markers && row.markers.length === row.lanes.length+1) {
                const marker = window.markers[i], x = cx - step/2 - 1;
                if (marker === 'SOLID') cv.fillRect(x, 6, 2, 24, DIM);
                if (marker === 'DASHED')
                    for (let y = 6; y < 30; y += 9) cv.fillRect(x, y, 2, 6, DIM);
            }
            if (lane.info === 'BLOCKED') {
                cv.line(cx-8,10,cx+8,26,3,DIM);
                cv.line(cx-8,26,cx+8,10,3,DIM);
                return;
            }
            if (this.laneClass(cv, lane, cx, lane.hi ? ink : [255,255,255,162])) return;
            const selected = (lane.follows || [lane.follow]).filter((d) => d && d !== 'NONE');
            const all = Array.from(new Set((lane.others || []).concat(selected)));
            const plain = all.every((d) => ['LEFT', 'RIGHT', 'STRAIGHT_ON'].indexOf(d) >= 0);
            if (lane.info === 'ELLIPSIS' || !all.length || (all.length > 1 && !plain) || !Number.isInteger(LANE[all[0]])) {
                // 0.8 keeps every combination inside the strip's crop (rows 6..30).
                arrows.drawLaneArrows(cv, lane, cx, 18, 0.8, lane.hi ? ink : DIM, DIM);
                return;
            }
            const straight = all.indexOf('STRAIGHT_ON') >= 0;
            for (const d of all) {
                let idx = LANE[d];
                if (all.length === 2) idx = d === 'STRAIGHT_ON' ? 5 : (straight ? 6 : 8) + (d === 'RIGHT' ? 1 : 0);
                if (all.length === 3) idx = d === 'STRAIGHT_ON' ? 10 : d === 'LEFT' ? 11 : 12;
                this.mask(cv, LANES + idx * 1024, 32, cx - 16, 2,
                    lane.hi && selected.indexOf(d) >= 0 ? ink : DIM);
            }
        });
        if (window.cutL || window.cutR) {
            for (const x of [first - 28, first + step * (list.length - 1) + 28]) {
                if (x < 160 ? window.cutL : window.cutR) [-5, 0, 5].forEach((dx) => cv.circle(x + dx, 20, 1.4, DIM));
            }
        }
        return bytes(cv);
    }

    marker(theme) {
        const cv = new Canvas(800, 72);
        cv.d.set(this.buf.slice(8, TURNS));
        const color = palette[theme] ? rgba(palette[theme]) : null;
        for (let i = 0; i < cv.d.length; i += 4) {
            if (!cv.d[i + 3]) continue;
            const x = (i >> 2) % 800, edge = Math.min(x, 799 - x);
            cv.d[i + 3] = Math.round(cv.d[i + 3] * Math.max(0, Math.min(1, (edge - 128) / 96)));
            if (color && theme !== 'personal01' && cv.d[i + 2] > cv.d[i] + 24) {
                // Keep the white cursor highlights and the bitmap's coverage.
                const t = Math.min(1, (cv.d[i + 2] - cv.d[i]) / 100);
                for (let j = 0; j < 3; j++) cv.d[i + j] = Math.round(cv.d[i + j] * (1 - t) + color[j] * t);
            }
        }
        return bytes(cv);
    }
}
module.exports = { Art030, maskIndex, bytes, palette, laneGeometry, gapLabel, NEXT_SCALE };
