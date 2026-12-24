// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Canvas, rgba } = require('./kit/canvas');
const arrows = require('./hud_nav');
const Chevrons = require('./chevrons030');
const G65 = require('./g65030');
const { accents: palette, token } = require('./tokens030');

// SHUD030 v1, shared with the 030 preview. Keep the donor masks at their
// native pixel pitch. Nothing here depends on a running Maps process.
const DIGEST = '7e0da661cf1823eba9266cd7c62b47fd9d067e1ef7337e570427d466feba8ec7';
const VEHICLES = '16324ebd8a62881f9a5c7dce43607c0364a85a733d85aef1c6e576dc6512ca35';
const TURNS = 8 + 800 * 72 * 4;
const LANES = TURNS + 30 * 52 * 52;
const ROAD = LANES + 13 * 32 * 32;
const NUMBERS = ROAD + 501 * 12 + 61702;
// G65 tokens: recommended lanes and text, not recommended lanes, secondary text.
const WHITE = token('contentcolors_navigation_laneguiding_recommended'),
    DIM = token('contentcolors_navigation_laneguiding_notrecommended'),
    SECONDARY = token('textcolors_secondary');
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

// The measured gap to the second manoeuvre, in the first one's units:
// metres below 1 km, else km; yards (UK) or feet below half a mile, else mi.
function gapLabel(gap, unit, uk) {
    const tenths = (v) => (Math.round(v * 10) / 10).toFixed(1);
    if (unit === 'km' || unit === 'm') return gap < 1000 ? '+' + Math.round(gap) + ' m' : '+' + tenths(gap / 1000) + ' km';
    if (unit !== 'yd' && unit !== 'ft' && unit !== 'mi') return '';
    if (gap >= 1609.344 / 2) return '+' + tenths(gap / 1609.344) + ' mi';
    return unit === 'yd' || uk ? '+' + Math.round(gap / .9144) + ' yd' : '+' + Math.round(gap / .3048) + ' ft';
}
class Art030 {
    constructor(file, vehicleFile, chevronPaths) {
        this.buf = fs.readFileSync(file || path.join(__dirname, 'hud/shud030.bin'));
        if (this.buf.length !== 394479 || crypto.createHash('sha256').update(this.buf).digest('hex') !== DIGEST)
            throw new Error('Invalid HUD artwork');
        // SlopeHud's bend chevrons (hud/chevrons030.bin); null: the
        // file failed validation, our own chevron art.
        const chevrons = Chevrons.load(chevronPaths);
        this.chevrons = chevrons.pack;
        this.chevronSource = chevrons.pack ? 'pack ' + chevrons.file : chevrons.status;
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
    // ManeuverPanelView: the primary panel and, for a confirmed second
    // manoeuvre of BMW's guidance, the secondary panel at 0.75 (g65030.js).
    turn(m, street) {
        const g = G65.get(), cv = new Canvas(G65.TURN.w, G65.TURN.h);
        const ink = m.phase === 'PREANNOUNCEMENT' ? SECONDARY : WHITE;
        const own = (t, colour) => (c, cx, cy, k) =>
            arrows.drawArrow(c, t, cx, cy, (t.kind === 'roundabout' ? .76 : .63) * k, colour, DIM, this);
        const next = m.then && !m.then.unreliable && m.then.kind !== 'follow' ? m.then : null;
        if (next) {
            // Its distance: the measured gap to it when the distances to the
            // destination give one, otherwise its own distance as navigation
            // formats it; blank only when there is neither.
            const gap = next.gap, own2 = next.dist != null && next.dist !== '' && next.unit ? [String(next.dist), next.unit] : '';
            const label = Number.isFinite(gap) && gap >= 1 ? gapLabel(gap, m.unit, m.uk) : own2;
            G65.maneuverPanel(cv, g, next, G65.SECONDARY_AT.x, G65.SECONDARY_AT.y, G65.SECONDARY_AT.scale,
                label, '', WHITE, own(next, WHITE), SECONDARY);
        }
        const number = m.dist != null && m.unit ? String(m.dist) : '';
        const road = street !== false && m.road || '';
        G65.maneuverPanel(cv, g, m, G65.PRIMARY.x, G65.PRIMARY.y, 1,
            number ? [number, m.unit] : road, number ? road : '', ink, own(m, ink));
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

    // LaneGuidingView's first row alone (g65030.js); null: nothing to show.
    lanes(row) {
        return row ? G65.laneRow(this, { lanes: row.lanes, rec: row.rec, markers: row.markers }) : null;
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
module.exports = { Art030, bytes, palette, gapLabel };
