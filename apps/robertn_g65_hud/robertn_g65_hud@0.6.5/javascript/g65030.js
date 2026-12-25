// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 sHUD's own 2D overlays, drawn from its own artwork: the
// manoeuvre panels (ManeuverPanelView) and the lane row
// (LaneGuidingView), with the G65 arrows and lane icons, the BMW TN UI and
// BMW Numerals UI faces at the SHUD type tokens and the SHUD colour
// tokens. hud/g65hud.bin is baked by tools/bake-g65.py from the donor
// set; its SHA-256 is pinned here.
//
// Geometry: the G65's 800 x 240 frame unscaled at G65_FRAME (0,46) of
// our 800 x 480 HUD slot (frame030.js); in G65 coordinates (layout.json):
//   primary panel (487,115) 286 x 65: icon (7,7) 52 x 52, text from 65,
//     221 wide, line 2 at 28;
//   secondary panel (466,72) at 0.75 (scaled from its top left corner);
//   lane row (513,198), 35 high: 32 px icons, offset by count
//     {2..4: 54, 5: 36, 6: 15}, 4 px between icons, 2 px inner padding,
//     the bargraph 11 x 30 in its own panel 4 px right, the CCP arrow
//     19 x 20 below.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { Canvas } = require('./kit/canvas');
const { token } = require('./tokens030');
const { G65_FRAME } = require('./frame030');
// A G65 position in the slot.
const FX = G65_FRAME.x, FY = G65_FRAME.y;

const FILE = path.join(__dirname, 'hud/g65hud.bin');
const DIGEST = '6d87ab88787e6fe73fbd93b365a3a27879c22337531fd98fb88fe69d3c884707';

// The turn layer holds both panels; the row layer the lanes, the bar,
// the next junction and the CCP arrow below them. Each layer keeps a
// clear 1 px border (nothing of ours touches a layer's edge), so it
// starts 1 px up and left of the G65 position; the row ends at x=800.
// The pivot (px, py) is the primary panel's top left corner, about which
// the G65 scales a panel as it enters (motion030.js).
const TURN = { x: FX + 465, y: FY + 71, w: 310, h: 110, px: 22, py: 44, fps: 20, hud_instruction: 1 };
const PRIMARY = { x: FX + 487 - TURN.x, y: FY + 115 - TURN.y, w: 286, h: 65 };
const SECONDARY_AT = { x: FX + 466 - TURN.x, y: FY + 72 - TURN.y, scale: .75 };
const ROW = { x: FX + 512, y: FY + 197, w: 288, h: 58, fps: 20, hud_instruction: 1 };
const O = { x: FX + 513 - ROW.x, y: FY + 198 - ROW.y };
const LANE = { h: 35, icon: 32, gap: 4, pad: 2, pitch: 36, bar: [11, 30], ccp: [19, 20], ccpTop: O.y + 36 };
// The first icon's x in the row, by lane count (layout.json offsetByCount).
const OFFSET = { 1: 54, 2: 54, 3: 54, 4: 54, 5: 36, 6: 15 };
// Not in the donor set: the panels' corner radius (unverified).
const RADIUS = 8, LANE_RADIUS = 6, OUTLINE = 1.5;

const C = {
    content: token('textcolors_content'), secondary: token('textcolors_secondary'), unit: token('textcolors_unit'),
    recommended: token('contentcolors_navigation_laneguiding_recommended'),
    notRecommended: token('contentcolors_navigation_laneguiding_notrecommended'),
    barActive: token('contentcolors_navigation_laneguiding_bargraphfirstrowactive'),
    barInactive: token('contentcolors_navigation_laneguiding_bargraphfirstrowinactive'),
    ccpFill: token('contentcolors_navigation_laneguiding_ccpfill'),
    ccpOutline: token('contentcolors_navigation_laneguiding_ccpoutline'),
    panel: token('contentcolors_navigation_guiding_maneuverpanelbackground'),
    panelOutline: token('contentcolors_navigation_guiding_maneuverpaneloutline'),
    backplate: token('surface_navigation_laneguiding_backplategradient')
};

function load(file, digest) {
    const buf = fs.readFileSync(file || FILE);
    if (crypto.createHash('sha256').update(buf).digest('hex') !== (digest || DIGEST)) throw new Error('Invalid G65 artwork');
    if (buf.toString('latin1', 0, 8) !== 'G65HUD\x01\x00') throw new Error('Invalid G65 artwork');
    const n = buf.readUInt32LE(8);
    const head = JSON.parse(buf.toString('utf8', 12, 12 + n));
    return { head, data: zlib.inflateSync(buf.slice(12 + n)) };
}

// A face at its SHUD type token, with the font's pair kerning.
class Face {
    constructor(pack, name) {
        const f = pack.head.faces[name];
        this.name = name;
        this.size = f.size; this.lineHeight = f.line; this.ascent = f.ascent; this.descent = f.descent;
        this.glyphs = new Map();
        for (const cp of Object.keys(f.glyphs)) {
            const g = f.glyphs[cp];
            this.glyphs.set(+cp, { step: g[0], x: g[1], y: g[2], w: g[3], h: g[4],
                alpha: pack.data.slice(g[5], g[5] + g[3] * g[4]), atlasW: g[3] });
        }
        this.kern = new Map();
        for (const k of Object.keys(f.kern)) this.kern.set(k, f.kern[k]);
    }
    // The baseline of a line box at top (Compose: the font's line box
    // centred in the token's line height).
    baseline(top) { return top + (this.lineHeight - this.ascent - this.descent) / 2 + this.ascent; }
    chars(text) {
        const clean = String(text || '').normalize('NFC').replace(/[\x00-\x1f\x7f\s\u200b]+/g, ' ').trim().slice(0, 256);
        let cps = Array.from(clean, (c) => c.codePointAt(0));
        if (cps.every((c) => this.glyphs.has(c))) return cps;
        cps = Array.from(clean.normalize('NFD').replace(/[\u0300-\u036f]/g, ''), (c) => c.codePointAt(0));
        return cps.every((c) => this.glyphs.has(c)) ? cps : null;
    }
    advance(cps) {
        let w = 0;
        for (let i = 0; i < cps.length; ++i) w += this.glyphs.get(cps[i]).step + (i ? this.kern.get(cps[i - 1] + ',' + cps[i]) || 0 : 0);
        return w;
    }
    measure(text) { const c = this.chars(text); return c ? this.advance(c) : Infinity; }
    // Draw at (x, baseline), at most width wide: a longer text ends in an
    // ellipsis, or (exact) is not drawn. Returns the width drawn, 0 for
    // none (empty, unsupported script, no room).
    draw(cv, text, x, base, width, color, exact, scale) {
        scale = scale || 1;
        let cps = this.chars(text);
        if (!cps || !cps.length || width <= 0) return 0;
        if (this.advance(cps) * scale > width) {
            if (exact) return 0;
            const dots = this.glyphs.has(0x2026) ? [0x2026] : [46, 46, 46];
            while (cps.length && this.advance(cps.concat(dots)) * scale > width) cps.pop();
            while (cps.length && cps[cps.length - 1] === 32) cps.pop();
            if (!cps.length) return 0;
            cps = cps.concat(dots);
        }
        let pen = x;
        for (let i = 0; i < cps.length; ++i) {
            if (i) pen += (this.kern.get(cps[i - 1] + ',' + cps[i]) || 0) * scale;
            const g = this.glyphs.get(cps[i]);
            if (g.w && g.h) {
                if (scale === 1) {
                    const left = Math.round(pen) + g.x, top = Math.round(base) + g.y;
                    for (let j = 0; j < g.h; ++j) for (let k = 0; k < g.w; ++k) {
                        const a = g.alpha[j * g.w + k];
                        if (a) cv._blend(left + k, top + j, color, a / 255);
                    }
                } else cv._blit(g, 0, 0, g.w, g.h, pen + g.x * scale, base + g.y * scale, scale, color);
            }
            pen += g.step * scale;
        }
        return pen - x;
    }
}

// An icon (luminance and alpha) tinted with color, its box's top left at (x, y).
function icon(cv, pack, entry, x, y, color, alpha) {
    const size = entry[0], ox = entry[1], oy = entry[2], w = entry[3], h = entry[4], off = entry[5];
    const k = alpha == null ? 1 : alpha;
    x = Math.round(x); y = Math.round(y);
    const ink = [0, 0, 0, color[3]];
    for (let j = 0; j < h; ++j) for (let i = 0; i < w; ++i) {
        const p = off + (j * w + i) * 2, a = pack.data[p + 1];
        if (!a) continue;
        const l = pack.data[p] / 255;
        ink[0] = color[0] * l; ink[1] = color[1] * l; ink[2] = color[2] * l;
        cv._blend(x + ox + i, y + oy + j, ink, a / 255 * k);
    }
    return size;
}

// A rounded panel filled and outlined with token gradients (CSS angles:
// 0 points up, clockwise; t runs along the angle across the box).
const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
function colourAt(g, t) {
    if (Array.isArray(g)) return g;
    const s = g.stops;
    if (t <= s[0][0]) return s[0][1];
    for (let i = 1; i < s.length; ++i) if (t <= s[i][0]) {
        const a = s[i - 1], b = s[i], u = b[0] === a[0] ? 0 : (t - a[0]) / (b[0] - a[0]);
        return a[1].map((v, k) => v + (b[1][k] - v) * u);
    }
    return s[s.length - 1][1];
}
// A panel's pixels on empty canvas depend on its place, size and gradients
// alone, and the same few panels are drawn again for every new distance,
// lane row and call card: those pixels are kept (PANELS of them) and
// copied. Only where something is drawn already (the primary panel over
// the secondary one's corner) is the panel blended pixel by pixel.
const PANELS = 16;
const panels = new Map(), gradientIds = new WeakMap();
let gradients = 0;
function gradientId(g) {
    if (!g) return 0;
    let id = gradientIds.get(g);
    if (!id) gradientIds.set(g, id = ++gradients);
    return id;
}
function panel(cv, x, y, w, h, r, fill, outline, ow) {
    const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(cv.w, Math.ceil(x + w)), y1 = Math.min(cv.h, Math.ceil(y + h));
    if (x1 <= x0 || y1 <= y0) return;
    if (cv.d.byteOffset & 3) return blendPanel(cv, x, y, w, h, r, fill, outline, ow, x0, y0, x1, y1);
    const key = [x, y, w, h, r, ow, cv.w, cv.h, gradientId(fill), gradientId(outline)].join(',');
    const n = (x1 - x0) * 4, W = cv.w;
    let kept = panels.get(key);
    if (!kept) {
        // The same arithmetic at the same place, on a canvas of its own.
        const own = new Canvas(cv.w, cv.h);
        blendPanel(own, x, y, w, h, r, fill, outline, ow, x0, y0, x1, y1);
        kept = new Uint8Array(n * (y1 - y0));
        for (let py = y0; py < y1; ++py) kept.set(own.d.subarray((py * W + x0) * 4, (py * W + x1) * 4), (py - y0) * n);
        if (panels.size >= PANELS) panels.clear();
        panels.set(key, kept);
    }
    // The box around what is drawn there already.
    const u = new Uint32Array(cv.d.buffer, cv.d.byteOffset, cv.d.length >> 2);
    let bx0 = x1, by0 = y1, bx1 = x0, by1 = y0;
    for (let py = y0; py < y1; ++py) for (let px = x0, i = py * W + x0; px < x1; ++px, ++i) if (u[i]) {
        if (px < bx0) bx0 = px;
        if (px >= bx1) bx1 = px + 1;
        if (py < by0) by0 = py;
        by1 = py + 1;
    }
    const d = cv.d, row = (py, from, to) => {
        if (to > from) d.set(kept.subarray((py - y0) * n + (from - x0) * 4, (py - y0) * n + (to - x0) * 4), (py * W + from) * 4);
    };
    for (let py = y0; py < y1; ++py) {
        if (py < by0 || py >= by1) row(py, x0, x1);
        else { row(py, x0, bx0); row(py, bx1, x1); }
    }
    if (by1 > by0) blendPanel(cv, x, y, w, h, r, fill, outline, ow, bx0, by0, bx1, by1);
}
// Blended into [x0, x1) x [y0, y1) of the canvas.
function blendPanel(cv, x, y, w, h, r, fill, outline, ow, x0, y0, x1, y1) {
    const fa = (fill.angle || 0) * Math.PI / 180, oa = outline ? (outline.angle || 0) * Math.PI / 180 : 0;
    const dir = (a) => [Math.sin(a), -Math.cos(a), Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a))];
    const fd = dir(fa), od = dir(oa), cx = x + w / 2, cy = y + h / 2;
    for (let py = y0; py < y1; ++py) {
        for (let px = x0; px < x1; ++px) {
            const qx = Math.abs(px + .5 - cx) - (w / 2 - r), qy = Math.abs(py + .5 - cy) - (h / 2 - r);
            const d = Math.sqrt(Math.max(qx, 0) ** 2 + Math.max(qy, 0) ** 2) + Math.min(Math.max(qx, qy), 0) - r;
            const outer = clamp(.5 - d);
            if (!outer) continue;
            const inner = outline ? clamp(.5 - (d + ow)) : outer;
            const at = (v) => clamp(((px + .5 - cx) * v[0] + (py + .5 - cy) * v[1]) / v[2] + .5);
            if (inner > 0) cv._blend(px, py, colourAt(fill, at(fd)), inner);
            if (outline && outer > inner) cv._blend(px, py, colourAt(outline, at(od)), outer - inner);
        }
    }
}

// The G65 arrow for a manoeuvre, by name in maneuver/, or null.
const TURN_ICON = { STRAIGHT_ON: 'straight_on_row', SLIGHT_LEFT: 'half_left_row', LEFT: 'left_row',
    HARD_LEFT: 'tight_left_row', UTURN_LEFT: 'uturn_left_row', SLIGHT_RIGHT: 'half_right_row', RIGHT: 'right_row',
    HARD_RIGHT: 'tight_right_row', UTURN_RIGHT: 'uturn_right_row' };
function roundabouts(head) {
    // Correct spellings first; the donor also has roudabout_/roundbout_
    // and trailing-underscore duplicates.
    const out = { l: {}, r: {} };
    for (const name of Object.keys(head.maneuver).sort((a, b) => (/^roundabout_.*_arrow$/.test(b) ? 1 : 0) - (/^roundabout_.*_arrow$/.test(a) ? 1 : 0))) {
        const m = /^(?:roundabout|roudabout|roundbout)_([lr])_(\d+)_arrow_?$/.exec(name);
        if (m && !(m[2] in out[m[1]])) out[m[1]][m[2]] = name;
    }
    return out;
}
function maneuverName(m, rounds) {
    if (!m) return null;
    if (m.kind === 'destination' && m.flag !== false) return 'maneuver_asset_destination_flag';
    if (m.kind === 'transport' && m.dir === 'FERRY')
        return m.unit === 'mi' || m.unit === 'ft' || m.unit === 'yd' ? 'maneuver_asset_ferry_us' : 'maneuver_asset_ferry_ece';
    if (m.kind === 'turn' && !m.geom) return TURN_ICON[m.dir] || null;
    if (m.kind === 'keep') return m.dir === 'LEFT' ? 'fork_left_row' : m.dir === 'RIGHT' ? 'fork_right_row' : null;
    if (m.kind === 'lanechange') return m.dir === 'LEFT' ? 'lanechange_left_row' : m.dir === 'RIGHT' ? 'lanechange_right_row' : null;
    if (m.kind === 'branch' && !m.geom)
        return m.dir === 'HIGHWAY_OUT_LEFT' ? 'branch_left_row' : m.dir === 'HIGHWAY_OUT_RIGHT' ? 'branch_right_row' : null;
    if (m.kind === 'roundabout') {
        const side = m.side === 'left' ? 'l' : 'r';
        if (Number.isFinite(m.exitAngle) && m.side && rounds) {
            const set = rounds[side], angles = Object.keys(set).map(Number);
            if (angles.length) {
                const a = ((m.exitAngle % 360) + 360) % 360;
                const gap = (b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
                const best = angles.reduce((p, b) => (gap(b) < gap(p) ? b : p));
                return set[best];
            }
        }
        return side === 'l' ? 'roundabout_cw_row' : 'roundabout_ccw_row';
    }
    return null;
}

// A lane's directions as the G65 lane icons (first_row_ / second_row_),
// or null when no combination of them shows it.
const LANE_ICON = { STRAIGHT_ON: 'straight', SLIGHT_LEFT: 'slant_left', LEFT: 'left', HARD_LEFT: 'backslant_left',
    UTURN_LEFT: 'uturn_left', SLIGHT_RIGHT: 'slant_right', RIGHT: 'right', HARD_RIGHT: 'backslant_right',
    UTURN_RIGHT: 'uturn_right' };
const SHARP = { STRAIGHT_ON: 0, SLIGHT_LEFT: 1, LEFT: 2, HARD_LEFT: 3, UTURN_LEFT: 4,
    SLIGHT_RIGHT: 1, RIGHT: 2, HARD_RIGHT: 3, UTURN_RIGHT: 4 };
function laneIcons(dirs, prefix, has) {
    dirs = Array.from(new Set(dirs)).filter((d) => d in LANE_ICON);
    if (!dirs.length || dirs.length > 3) return null;
    const pick = (count, d, order) => {
        for (const pos of order) {
            const name = prefix + count + '_' + LANE_ICON[d] + (pos ? '_' + pos : '');
            if (has(name)) return name;
        }
        return null;
    };
    const left = (d) => /LEFT/.test(d);
    const out = [];
    if (dirs.length === 1) out.push([pick('single', dirs[0], ['']), dirs[0]]);
    else {
        const count = dirs.length === 2 ? 'double' : 'triple';
        const straight = dirs.indexOf('STRAIGHT_ON') >= 0;
        const turns = dirs.filter((d) => d !== 'STRAIGHT_ON').sort((a, b) => SHARP[a] - SHARP[b]);
        if (straight) out.push([pick(count, 'STRAIGHT_ON', count === 'double' ? ['pos_mid'] : ['long']), 'STRAIGHT_ON']);
        const sameSide = turns.length === 2 && left(turns[0]) === left(turns[1]);
        turns.forEach((d, i) => {
            // Gentler turns branch higher on the stem.
            const want = turns.length === 1 ? (straight ? 'down' : 'up') : sameSide ? (i ? 'down' : 'up') : straight ? 'mid' : 'up';
            out.push([pick(count, d, [want, 'mid', 'up', 'down'].map((p) => 'pos_' + p)), d]);
        });
        if (dirs.length === 3 && !straight) return null;
    }
    return out.some((o) => !o[0]) ? null : out;
}

let shared = null;
// The pack and faces, loaded once. Throws when the file fails validation:
// the app ships it, as it ships shud030.bin.
function get() {
    if (!shared) {
        const pack = load();
        shared = { pack, rounds: roundabouts(pack.head),
            faces: { standard: new Face(pack, 'standardtext'), medium: new Face(pack, 'mediumtext'),
                number: new Face(pack, 'numbermedium'), large: new Face(pack, 'numberlarge') } };
    }
    return shared;
}

const bytes = (cv) => Buffer.from(cv.d.buffer, cv.d.byteOffset, cv.d.byteLength);

// A street name with its type (and a leading title) abbreviated.
const TYPES = { avenida: 'Av.', avinguda: 'Av.', carretera: 'Ctra.', passeig: 'Pg.', calle: 'C/', carrer: 'C/', 'улица': 'ул.', 'проспект': 'пр-т' };
const ENDS = { street: 'St.', avenue: 'Ave.', boulevard: 'Blvd.', road: 'Rd.', drive: 'Dr.' };
function shortName(name) {
    return name.replace(/(^|\/ )(Avenida|Avinguda|Carretera|Passeig|Calle|Carrer|улица|проспект) /gi, (all, at, w) => at + TYPES[w.toLowerCase()] + ' ')
        .replace(/^(ул[.]|пр-т) Академика /i, '$1 акад. ')
        .replace(/ (Street|Avenue|Boulevard|Road|Drive)$/i, (all, w) => ' ' + ENDS[w.toLowerCase()]);
}
// A name for a line `width` wide: { text, scale }. Whole if it fits, then
// its type abbreviated, then drawn a little smaller, and only then cut, the
// road number or compass direction at its end kept.
const NAME_MIN = 0.82;
function fitName(face, name, width) {
    const whole = String(name || '').normalize('NFC').replace(/[\s\u200b]+/g, ' ').trim().slice(0, 256), short = shortName(whole);
    if (!face.chars(whole)) return { text: whole, scale: 1 };
    for (const text of [whole, short]) if (face.measure(text) <= width) return { text, scale: 1 };
    for (const text of [whole, short]) {
        const scale = width / face.measure(text);
        if (scale >= NAME_MIN) return { text, scale };
    }
    const limit = width / NAME_MIN, tail = / (?:[A-Z]{0,3}-?\d{1,5}[A-Z]?|N|S|E|W|NE|NW|SE|SW)$/.exec(short);
    const end = '\u2026' + (tail && face.measure('\u2026' + tail[0]) < limit * 0.55 ? tail[0] : '');
    const head = Array.from(short.slice(0, short.length - (end.length - 1)));
    while (head.length && !(face.measure(head.join('') + end) <= limit)) head.pop();
    return { text: head.join('').trim() + end, scale: NAME_MIN };
}
// A name with the panel to itself, over two lines: as many words as the
// first takes, the rest below; null when one line holds it.
function twoLines(first, name, width) {
    const words = String(name || '').replace(/[\s\u200b]+/g, ' ').trim().split(' ');
    if (!first.chars(name) || first.measure(name) <= width || words.length < 2) return null;
    let n = words.length - 1;
    while (n > 1 && first.measure(words.slice(0, n).join(' ')) > width) --n;
    return [words.slice(0, n).join(' '), words.slice(n).join(' ')];
}

// One manoeuvre panel at (x, y), scale 1 (primary) or 0.75 (secondary).
// line1: [number, unit] or a plain label; line2: the street or ''.
// text: the panel's text colour (the content token unless given; the
// second panel has its own, dimmer one).
function maneuverPanel(cv, g, m, x, y, scale, line1, line2, ink, fallback, text) {
    const k = scale, content = text || C.content, unit = text || C.unit;
    panel(cv, x, y, PRIMARY.w * k, PRIMARY.h * k, RADIUS * k, C.panel, C.panelOutline, OUTLINE * k);
    const name = maneuverName(m, g.rounds), entry = name && g.pack.head.maneuver[name];
    const box = 52 * k, ix = x + 7 * k, iy = y + 7 * k;
    if (entry) icon(cv, g.pack, entry[k === 1 ? 'primary' : 'secondary'], ix, iy, ink);
    else if (fallback) fallback(cv, ix + box / 2, iy + box / 2, k);
    const tx = x + 65 * k, width = 221 * k - 6 * k, f = g.faces;
    const split = !line2 && typeof line1 === 'string' ? twoLines(f.medium, line1, width / k) : null;
    if (split) [line1, line2] = split;
    const two = !!line2;
    // One line: centred in the panel; two: line 1 at the top, line 2 at 28.
    const top1 = two ? 0 : (PRIMARY.h - f.number.lineHeight) / 2;
    const street = (face, t, top) => {
        const fit = fitName(face, t, width / k);
        face.draw(cv, fit.text, tx, y + face.baseline(top) * k, width + 0.5, content, false, fit.scale * k);
    };
    const base1 = y + f.number.baseline(top1) * k;
    if (Array.isArray(line1)) {
        const n = f.number.draw(cv, line1[0], tx, base1, width, content, true, k);
        if (n && line1[1]) f.medium.draw(cv, line1[1], tx + n + f.medium.glyphs.get(32).step * k, base1, width - n, unit, true, k);
    } else if (line1) street(f.medium, line1, top1);
    if (two) street(f.standard, line2, 28);
}

// The notched CCP arrow (19 x 20), tip up, centred on cx, top at y: the
// outline first, the fill inset by a pixel.
function ccpArrow(cv, cx, y, alpha) {
    const w = LANE.ccp[0], h = LANE.ccp[1], half = w / 2, notch = h * .3;
    const a = (c) => c.slice(0, 3).concat(Math.round(c[3] * alpha));
    // Inset .9 at the tip and .6 at the base, so the antialiasing stays
    // inside its 20 rows.
    const t = y + .9, b = y + h - .6;
    const shape = (d) => [[[cx, t + d * 1.6], [cx + half - d, b - d * .6], [cx, b - notch - d * .4]],
        [[cx, t + d * 1.6], [cx, b - notch - d * .4], [cx - half + d, b - d * .6]]];
    for (const t of shape(0)) cv.convex(t, a(C.ccpOutline));
    for (const t of shape(1)) cv.convex(t, a(C.ccpFill));
}

// The lane row: lanes (the decoded row; .bar, .next, .ccp as set),
// frame: the CCP arrow's place and opacity now (ccp030.js), aim: its
// target lane at rest. Null when no lane is highlighted.
function laneRow(art, lanes, frame, aim) {
    if (!lanes || !lanes.lanes || !lanes.lanes.some((l) => l.hi && l.follow !== 'NONE')) return null;
    const arrows = require('./hud_nav');
    const g = get(), cv = new Canvas(ROW.w, ROW.h), icons = g.pack.head.lanes;
    const has = (name) => !!icons[name];
    const window = arrows.laneWindow(lanes), list = window.lanes, n = list.length;
    // x0: the first icon's left edge, at the G65's offset for the count
    // (seven lanes, not in the G65 table: 2, so the backplate fits); the
    // backplate holds the icons with 2 px padding. More lanes than fit:
    // dots on the cut side (ours, no G65 asset).
    const x0 = O.x + (OFFSET[n] != null ? OFFSET[n] : LANE.pad) + (window.cutL ? 14 : 0), T = O.y, mid = T + 17;
    const plate = n * LANE.pitch - LANE.gap + 2 * LANE.pad;
    const top = T + (LANE.h - LANE.icon) / 2;
    panel(cv, x0 - LANE.pad, T, plate, LANE.h, LANE_RADIUS, C.backplate);
    const cxOf = (i) => x0 + i * LANE.pitch + LANE.icon / 2;
    const best = lanes.lanes[lanes.rec];
    const emphasize = best && best.hi && lanes.lanes.filter((l) => l.hi).length > 1;
    const DIM = C.notRecommended;
    list.forEach((lane, i) => {
        const ink = emphasize && lane !== best ? [255, 255, 255, 182] : C.recommended;
        const cx = cxOf(i), left = cx - LANE.icon / 2;
        if (lane.info === 'BLOCKED') {
            cv.line(cx - 8, T + 9, cx + 8, T + 25, 3, DIM);
            cv.line(cx - 8, T + 25, cx + 8, T + 9, 3, DIM);
            return;
        }
        if (art.laneClass(cv, lane, cx, lane.hi ? ink : [255, 255, 255, 162])) return;
        const selected = (lane.follows || [lane.follow]).filter((d) => d && d !== 'NONE');
        const all = Array.from(new Set((lane.others || []).concat(selected)));
        const set = lane.info === 'ELLIPSIS' ? null : laneIcons(all, 'first_row_', has);
        if (!set) {
            // No G65 icon shows this lane: our own arrows.
            arrows.drawLaneArrows(cv, lane, cx, mid, .8, lane.hi ? ink : DIM, DIM);
            return;
        }
        for (const [name, d] of set)
            icon(cv, g.pack, icons[name].icon, left, top, lane.hi && selected.indexOf(d) >= 0 ? ink : DIM);
    });
    if (window.cutL) [-5, 0, 5].forEach((dx) => cv.circle(x0 - 8 + dx, mid, 1.4, DIM));
    let right = x0 - LANE.pad + plate;
    if (window.cutR) { [-5, 0, 5].forEach((dx) => cv.circle(right + 8 + dx, mid, 1.4, DIM)); right += 16; }
    if (lanes.bar != null && right + LANE.gap + LANE.bar[0] + 2 * LANE.pad <= ROW.w - 1) {
        const bx = right + LANE.gap, bw = LANE.bar[0] + 2 * LANE.pad;
        panel(cv, bx, T, bw, LANE.h, LANE_RADIUS / 2, C.backplate);
        const by = T + (LANE.h - LANE.bar[1]) / 2, fill = Math.round(LANE.bar[1] * Math.max(0, Math.min(1, lanes.bar)));
        cv.fillRect(bx + LANE.pad, by, LANE.bar[0], LANE.bar[1] - fill, C.barInactive);
        if (fill > 0) cv.fillRect(bx + LANE.pad, by + LANE.bar[1] - fill, LANE.bar[0], fill, C.barActive);
        right = bx + bw;
    }
    // The following junction: the G65's second-row icons (24 px), when
    // they fit beside the first row. Never squeeze the first row.
    const next = lanes.next && arrows.laneWindow(lanes.next);
    if (next && next.lanes && next.lanes.some((l) => l.hi)) {
        const m = next.lanes.length, pitch = 26, w = 2 * LANE.pad + m * pitch - 2;
        const nx = right + LANE.gap;
        if (nx + w <= ROW.w - 1) {
            panel(cv, nx, T, w, LANE.h, LANE_RADIUS, C.backplate);
            next.lanes.forEach((lane, i) => {
                const selected = (lane.follows || [lane.follow]).filter((d) => d && d !== 'NONE');
                const all = Array.from(new Set((lane.others || []).concat(selected)));
                const set = laneIcons(all, 'second_row_', has);
                const left = nx + LANE.pad + i * pitch;
                if (!set) arrows.drawLaneArrows(cv, lane, left + 12, mid, .6, lane.hi ? C.secondary : DIM, DIM);
                else for (const [name, d] of set)
                    icon(cv, g.pack, icons[name].icon, left, T + (LANE.h - 24) / 2, lane.hi && selected.indexOf(d) >= 0 ? C.secondary : DIM);
            });
        }
    }
    // The CCP arrow under the car's lane, moving to the target lane.
    const own = lanes.ccp == null ? -1 : lanes.ccp - (window.from || 0);
    if (own >= 0 && own < n) {
        const f = frame || { pos: aim == null ? lanes.ccp : aim, alpha: 1 };
        const w = f.pos - (window.from || 0);
        if (w >= 0 && w <= n - 1) ccpArrow(cv, Math.floor(cxOf(w)) + .5, LANE.ccpTop, f.alpha);
    }
    return bytes(cv);
}

module.exports = { G65_FRAME, O, load, Face, icon, panel, blendPanel, maneuverPanel, fitName, bytes, laneRow, ccpArrow, maneuverName, laneIcons, roundabouts, get, colourAt,
    TURN, PRIMARY, SECONDARY_AT, ROW, LANE, OFFSET, RADIUS, LANE_RADIUS, OUTLINE, C, FILE, DIGEST };
