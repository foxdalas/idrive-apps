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
//   primary panel (487,115) 286 x 65: icon (7,7) 52 x 52, text from 65;
//   secondary panel (466,72) at 0.75 (scaled from its top left corner);
//   both on a soft dark background that reaches 8 px past them;
//   lane row (513,198), 35 high: 32 px icons, offset by count
//     {1..4: 54, 5: 36, 6: 15}, 36 px apart, the bargraph 11 x 30 after
//     the last at y 3, the own-lane arrow 19 x 20 over the icons' lower
//     half (y 13).
// What moves is in overlay030.js.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { Canvas } = require('./kit/canvas');
const { resize } = require('./roadicons030');
const { token } = require('./tokens030');
const { G65_FRAME } = require('./frame030');
// A G65 position in the slot.
const FX = G65_FRAME.x, FY = G65_FRAME.y;

const FILE = path.join(__dirname, 'hud/g65hud.bin');
const DIGEST = '6d87ab88787e6fe73fbd93b365a3a27879c22337531fd98fb88fe69d3c884707';

// The turn and row layers are what the renderer takes as our instruction:
// each starts 1 px up and left of the G65 position. The turn layer also
// holds both panels at rest where the renderer cannot move them.
const TURN = { x: FX + 465, y: FY + 71, w: 310, h: 110, fps: 20, hud_instruction: 1 };
const PRIMARY = { x: FX + 487 - TURN.x, y: FY + 115 - TURN.y, w: 286, h: 65 };
const SECONDARY_AT = { x: FX + 466 - TURN.x, y: FY + 72 - TURN.y, scale: .75 };
const ROW = { x: FX + 512, y: FY + 197, w: 288, h: 58, fps: 20, hud_instruction: 1 };
const O = { x: FX + 513 - ROW.x, y: FY + 198 - ROW.y };
const LANE = { h: 35, icon: 32, gap: 4, pad: 2, pitch: 36, bar: [11, 30], ccp: [19, 20], ccpTop: 13 };
// The first icon's x in the row, by lane count (layout.json offsetByCount).
const OFFSET = { 1: 54, 2: 54, 3: 54, 4: 54, 5: 36, 6: 15 };

const C = {
    content: token('textcolors_content'), secondary: token('textcolors_secondary'), unit: token('textcolors_unit'),
    recommended: token('contentcolors_navigation_laneguiding_recommended'),
    notRecommended: token('contentcolors_navigation_laneguiding_notrecommended'),
    barActive: token('contentcolors_navigation_laneguiding_bargraphfirstrowactive'),
    barInactive: token('contentcolors_navigation_laneguiding_bargraphfirstrowinactive'),
    ccpFill: token('contentcolors_navigation_laneguiding_ccpfill'),
    ccpOutline: token('contentcolors_navigation_laneguiding_ccpoutline'),
    panel: token('contentcolors_navigation_guiding_maneuverpanelbackground')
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

// A colour of a token gradient at t.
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

// SlopeHud's soft background (BlurBackground): a solid core inset by a
// quarter of the size, then a straight ramp to nothing over size / 2 - 12,
// along the sides and round the corners. It reaches size / 4 - 12 past the
// box. stops: [position, rgba]; each one's alpha counts times (1 - position).
const BLUR = { panel: 80, chevrons: 52, less: 12 };
const overshoot = (size) => size / 4 - BLUR.less;
function blur(cv, x, y, w, h, size, scale, stops) {
    const inset = size / 4 * scale, r = (size / 2 - BLUR.less) * scale;
    const ramp = { stops: stops.map((s) => [s[0], s[1].slice(0, 3).concat(s[1][3] * (1 - s[0]))]) };
    const x0 = x + inset, y0 = y + inset, x1 = x + w - inset, y1 = y + h - inset;
    for (let py = Math.max(0, Math.floor(y0 - r)); py < Math.min(cv.h, Math.ceil(y1 + r)); ++py) {
        const dy = Math.max(y0 - py - .5, py + .5 - y1, 0);
        for (let px = Math.max(0, Math.floor(x0 - r)); px < Math.min(cv.w, Math.ceil(x1 + r)); ++px) {
            const dx = Math.max(x0 - px - .5, px + .5 - x1, 0), t = Math.sqrt(dx * dx + dy * dy) / r;
            if (t < 1) cv._blend(px, py, colourAt(ramp, t), 1);
        }
    }
}
// The second panel's text: a colour of its own, in no token.
const SECOND = [157, 182, 215, 255];
const PANEL_STOPS = C.panel.stops || [[0, C.panel], [1, C.panel]];
const BLACK_STOPS = [[0, [0, 0, 0, 255]], [1, [0, 0, 0, 0]]];

// The background of a panel's own picture, kept: only the text changes.
const backs = new Map();
function panelCanvas(scale) {
    const past = overshoot(BLUR.panel) * scale;
    const cv = new Canvas(Math.ceil(PRIMARY.w * scale + 2 * past), Math.ceil(PRIMARY.h * scale + 2 * past));
    let back = backs.get(scale);
    if (!back) {
        blur(cv, past, past, PRIMARY.w * scale, PRIMARY.h * scale, BLUR.panel, scale, PANEL_STOPS);
        backs.set(scale, back = Buffer.from(bytes(cv)));
    } else cv.d.set(back);
    return { cv, past };
}

// One manoeuvre panel at (x, y), scale 1 (primary) or 0.75 (secondary):
// 286 x 65, no outline, drawn over its background (panelCanvas). line1: [number,
// unit] or a plain label; line2: the street or '', or { icons, text } with
// the road signs before it (roadicons030.js line()). text: the panel's text
// colour (the content token unless given; the second panel has its own).
// Two lines: line 1 in a 37 px box from y 2, the unit 6 px after the
// number; the street in one from y 28. One line: from y 17, the unit 2 px
// after. A line that reaches x 260 fades to black by x 270.
const SIGN = { pad: 2, gap: 2, top: 33 };
const TEXT = { x: 65, right: 278, box: 37, top: 2, second: 29, single: 17, gap: 6, singleGap: 2, fade: [260, 270] };
function maneuverPanel(cv, g, m, x, y, scale, line1, line2, ink, fallback, text) {
    const k = scale, content = text || C.content;
    const name = maneuverName(m, g.rounds), entry = name && g.pack.head.maneuver[name];
    const box = 52 * k, ix = x + 7 * k, iy = y + 7 * k;
    if (entry) icon(cv, g.pack, entry[k === 1 ? 'primary' : 'secondary'], ix, iy, ink);
    else if (fallback) fallback(cv, ix + box / 2, iy + box / 2, k);
    const signs = line2 && line2.icons || [], street = line2 && line2.icons ? line2.text : line2;
    const f = g.faces, two = !!street || signs.length > 0, tx = x + TEXT.x * k;
    const base = (face, top) => y + face.baseline(top + (TEXT.box - face.lineHeight) / 2) * k;
    // A line longer than its box is clipped, not shortened: the end fades.
    // icons: drawn before the text, which starts `lead` further on.
    const clipped = (t, top, icons, lead) => {
        const past = (lead || 0) * k, width = (t ? f.medium.measure(t) * k : 0) + past, room = (TEXT.right - TEXT.x) * k;
        const draw = (on, wide) => {
            if (icons) icons(on);
            if (t) f.medium.draw(on, t, tx + past, base(f.medium, top), wide - past, content, false, k);
        };
        if (!Number.isFinite(width)) return;
        const y0 = Math.floor(y + top * k), y1 = Math.ceil(y + Math.min(PRIMARY.h, top + TEXT.box) * k);
        if (width <= (TEXT.fade[0] - TEXT.x) * k) { draw(cv, room); return; }
        const line = new Canvas(cv.w, cv.h);
        draw(line, Infinity);
        const from = x + TEXT.fade[0] * k, to = x + TEXT.fade[1] * k;
        for (let py = Math.max(0, y0); py < Math.min(cv.h, y1); ++py) for (let px = Math.floor(tx); px < Math.min(cv.w, Math.ceil(to)); ++px) {
            const i = (py * cv.w + px) * 4, a = line.d[i + 3] * (1 - clamp((px + .5 - from) / (to - from))) / 255;
            if (a > 0) cv._blend(px, py, [line.d[i], line.d[i + 1], line.d[i + 2], 255], a);
        }
    };
    const top = two ? TEXT.top : TEXT.single;
    if (Array.isArray(line1)) {
        const room = (TEXT.right - TEXT.x) * k;
        const n = f.number.draw(cv, line1[0], tx, base(f.number, top), room, content, true, k);
        if (n && line1[1]) f.medium.draw(cv, line1[1], tx + n + (two ? TEXT.gap : TEXT.singleGap) * k, base(f.medium, top), room - n, content, true, k);
    } else if (line1) clipped(line1, top);
    if (!two) return;
    // The signs: 28 high in the middle of their 37 px line, 2 px of room
    // round each, 2 px between them and to the text's own 2.
    const places = [];
    let at = 0;
    for (const s of signs) {
        places.push([s, at + SIGN.pad]);
        at += s.w + 2 * SIGN.pad + SIGN.gap;
    }
    clipped(street, TEXT.second, signs.length ? (on) => {
        for (const [s, dx] of places) {
            const w = Math.max(1, Math.round(s.w * k)), h = Math.round(s.h * k), pic = k === 1 ? s : resize(s, w, h);
            const ox = Math.round(tx + dx * k), oy = Math.round(y + SIGN.top * k);
            for (let j = 0; j < h; ++j) for (let i = 0; i < w; ++i) {
                const o = (j * w + i) * 4;
                if (pic.rgba[o + 3]) on._blend(ox + i, oy + j, pic.rgba.slice(o, o + 4), 1);
            }
        }
    } : null, signs.length ? at + SIGN.gap + SIGN.pad : 0);
}

// The own-lane arrow, 19 x 20: an upward dart with a notched rear, filled
// and then stroked 1 px wide.
const DART = [[[9.5, 1.083], [5.509, 8.675], [4.335, 10.71], [.507, 18.866]],
    [[.507, 18.866], [.48, 18.93], [.53, 18.94], [.569, 18.916]],
    [[.569, 18.916], [4.153, 17.31], [6.449, 16.345], [9.5, 15.249]],
    [[9.5, 15.249], [12.473, 16.267], [14.847, 17.31], [18.431, 18.916]],
    [[18.431, 18.916], [18.47, 18.94], [18.52, 18.93], [18.493, 18.866]],
    [[18.493, 18.866], [14.665, 10.71], [13.413, 8.675], [9.5, 1.083]]];
let dart = null;
// Its picture with a clear pixel all round (21 x 22), 8 x 8 samples a pixel.
function ccpArrow() {
    if (dart) return dart;
    const pts = [];
    for (const c of DART) for (let i = 0; i < 16; ++i) {
        const t = i / 16, u = 1 - t, b = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
        pts.push([0, 1].map((k) => 1 + b[0] * c[0][k] + b[1] * c[1][k] + b[2] * c[2][k] + b[3] * c[3][k]));
    }
    const n = pts.length, N = 8, cv = new Canvas(LANE.ccp[0] + 2, LANE.ccp[1] + 2);
    for (let y = 0; y < cv.h; ++y) for (let x = 0; x < cv.w; ++x) {
        let fill = 0, line = 0;
        for (let j = 0; j < N; ++j) for (let i = 0; i < N; ++i) {
            const px = x + (i + .5) / N, py = y + (j + .5) / N;
            let inside = false, near = Infinity;
            for (let a = 0, b = n - 1; a < n; b = a++) {
                const p = pts[a], q = pts[b], dx = q[0] - p[0], dy = q[1] - p[1];
                if ((p[1] > py) !== (q[1] > py) && px < dx * (py - p[1]) / dy + p[0]) inside = !inside;
                const len = dx * dx + dy * dy, t = len ? clamp(((px - p[0]) * dx + (py - p[1]) * dy) / len) : 0;
                near = Math.min(near, (px - p[0] - dx * t) ** 2 + (py - p[1] - dy * t) ** 2);
            }
            if (inside) fill++;
            if (near <= .25) line++;
        }
        if (fill) cv._blend(x, y, C.ccpFill, fill / N / N);
        if (line) cv._blend(x, y, C.ccpOutline, line / N / N);
    }
    return dart = cv;
}

// The lane row's own picture, LANES (287 x 35, G65 (513,198)): the lanes
// and the bargraph, on nothing (LaneGuidingView draws no backplate).
// Returns { px, x0, from, count }: the first drawn lane's x, its index in
// the full row and how many are drawn (the own-lane arrow needs them), or
// null when no lane is highlighted.
const LANES = { x: FX + 513, y: FY + 198, w: 287, h: 35 };
function lanePicture(art, lanes) {
    if (!lanes || !lanes.lanes || !lanes.lanes.some((l) => l.hi && l.follow !== 'NONE')) return null;
    const arrows = require('./hud_nav');
    const g = get(), cv = new Canvas(LANES.w, LANES.h), icons = g.pack.head.lanes;
    const has = (name) => !!icons[name];
    const window = arrows.laneWindow(lanes), list = window.lanes, n = list.length;
    // More lanes than fit: dots on the cut side (ours, no G65 asset).
    const x0 = (OFFSET[n] || 0) + (window.cutL ? 14 : 0), mid = LANE.icon / 2;
    const cxOf = (i) => x0 + i * LANE.pitch + LANE.icon / 2;
    const best = lanes.lanes[lanes.rec];
    const emphasize = best && best.hi && lanes.lanes.filter((l) => l.hi).length > 1;
    const DIM = C.notRecommended;
    list.forEach((lane, i) => {
        const ink = emphasize && lane !== best ? [255, 255, 255, 182] : C.recommended;
        const cx = cxOf(i), left = cx - LANE.icon / 2;
        if (lane.info === 'BLOCKED') {
            cv.line(cx - 8, mid - 8, cx + 8, mid + 8, 3, DIM);
            cv.line(cx - 8, mid + 8, cx + 8, mid - 8, 3, DIM);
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
            icon(cv, g.pack, icons[name].icon, left, 0, lane.hi && selected.indexOf(d) >= 0 ? ink : DIM);
    });
    if (window.cutL) [-5, 0, 5].forEach((dx) => cv.circle(x0 - 8 + dx, mid, 1.4, DIM));
    let right = x0 + n * LANE.pitch;
    if (window.cutR) { [-5, 0, 5].forEach((dx) => cv.circle(right + 5 + dx, mid, 1.4, DIM)); right += 14; }
    // The bargraph, the row's last item: the active part covers it from the
    // top down to its share, the rest is inactive; each a black box with
    // the colour inset by 2.
    if (lanes.bar != null && right + LANE.bar[0] <= LANES.w) {
        const [w, h] = LANE.bar, y = 3, f = clamp(lanes.bar), cutAt = Math.round((h - 4) * f) + 2;
        const part = (from, colour) => {
            cv.fillRect(right, y + from, w, h - from, [0, 0, 0, 255]);
            cv.fillRect(right + 2, y + Math.max(2, from), w - 4, h - 2 - Math.max(2, from), colour);
        };
        if (f < .001) part(0, C.barInactive);
        else { part(0, C.barActive); if (f <= .999) part(cutAt, C.barInactive); }
        right += w + LANE.gap;
    }
    // The following junction (its own setting): the G65's second-row
    // icons, 24 px, when they fit beside the first row.
    const next = lanes.next && arrows.laneWindow(lanes.next);
    if (next && next.lanes && next.lanes.some((l) => l.hi)) {
        const pitch = 26, nx = right + LANE.gap;
        if (nx + next.lanes.length * pitch - 2 <= LANES.w) next.lanes.forEach((lane, i) => {
            const selected = (lane.follows || [lane.follow]).filter((d) => d && d !== 'NONE');
            const all = Array.from(new Set((lane.others || []).concat(selected)));
            const set = laneIcons(all, 'second_row_', has), left = nx + i * pitch;
            if (!set) arrows.drawLaneArrows(cv, lane, left + 12, mid, .6, lane.hi ? C.secondary : DIM, DIM);
            else for (const [name, d] of set)
                icon(cv, g.pack, icons[name].icon, left, mid - 12, lane.hi && selected.indexOf(d) >= 0 ? C.secondary : DIM);
        });
    }
    return { px: bytes(cv), x0, from: window.from || 0, count: n };
}
// The own-lane arrow's left edge in the row's picture, for a lane of the
// full row; null for one that is not drawn.
function ccpAt(row, lane) {
    const i = lane - row.from;
    return i >= 0 && i < row.count ? row.x0 + (LANE.gap / 2 + LANE.icon - LANE.ccp[0]) / 2 + i * LANE.pitch : null;
}
// The row at rest in the ROW layer, with its arrow: for a renderer that
// cannot move it (overlay030.js) and for the preview.
function laneRow(art, lanes) {
    const row = lanePicture(art, lanes);
    if (!row) return null;
    const cv = new Canvas(ROW.w, ROW.h);
    cv.blit({ w: LANES.w, h: LANES.h, d: row.px }, O.x, O.y);
    const x = lanes.ccp == null ? null : ccpAt(row, lanes.ccp);
    if (x !== null) cv.blit(ccpArrow(), O.x + Math.trunc(x) - 1, O.y + LANE.ccpTop - 1);
    return bytes(cv);
}

module.exports = { G65_FRAME, O, load, Face, icon, blur, overshoot, panelCanvas, maneuverPanel, bytes, lanePicture, laneRow, ccpArrow, ccpAt, maneuverName, laneIcons, roundabouts, get, colourAt,
    TURN, PRIMARY, SECONDARY_AT, ROW, LANES, LANE, OFFSET, TEXT, BLUR, BLACK_STOPS, SECOND, C, FILE, DIGEST };
