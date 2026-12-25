// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The settings page's type: BMW TN UI at the sizes the page shows, packed
// into one glyph atlas for mgu-render's GLYPHS op. Every glyph is drawn
// at its baked size on whole pixels, so text stays crisp. 22 px Regular
// and 24 px Medium come from the HUD's own hud/g65hud.bin; 19, 29 and
// 40 px Medium from hud/settings-faces.bin (tools/bake-settings-faces.py).
const path = require('path');
const G65 = require('../g65030');

const FILE = path.join(__dirname, '..', 'hud', 'settings-faces.bin');
const DIGEST = '35dd3c5630ae3d5362c38fe5be1be606f090382601946c3320a056883834ddbf';
// Glyphs packed: Latin, Latin-1, Latin Extended-A, Cyrillic, Greek and
// the punctuation the copy uses. Anything else is dropped from a text.
const RANGES = [[0x20, 0x17f], [0x370, 0x3ff], [0x400, 0x45f], [0x2013, 0x2014], [0x2018, 0x201d], [0x2022, 0x2022],
    [0x2026, 0x2026], [0x2190, 0x2193]];
const ATLAS_W = 1024;

let shared = null;
function load() {
    if (shared) return shared;
    const hud = G65.load();
    const own = G65.load(FILE, DIGEST);
    const faces = {
        body: new G65.Face(hud, 'standardtext'),     // 22 px Regular
        medium: new G65.Face(hud, 'mediumtext'),     // 24 px Medium
        caption: new G65.Face(own, 'caption'),       // 19 px Medium
        label: new G65.Face(own, 'label'),           // 29 px Medium
        title: new G65.Face(own, 'title')            // 40 px Medium
    };
    // Shelf packing, 1 px apart.
    let x = 1, y = 1, shelf = 0;
    const places = [];
    for (const name of Object.keys(faces)) {
        const face = faces[name];
        face.id = name;
        face.uv = new Map();
        for (const [lo, hi] of RANGES) for (let cp = lo; cp <= hi; ++cp) {
            const g = face.glyphs.get(cp);
            if (!g || !g.w || !g.h) continue;
            if (x + g.w + 1 > ATLAS_W) { x = 1; y += shelf + 1; shelf = 0; }
            face.uv.set(cp, [x, y]);
            places.push([g, x, y]);
            x += g.w + 1;
            shelf = Math.max(shelf, g.h);
        }
    }
    const h = y + shelf + 1;
    const alpha = new Uint8Array(ATLAS_W * h);
    for (const [g, gx, gy] of places)
        for (let j = 0; j < g.h; ++j) alpha.set(g.alpha.subarray(j * g.w, (j + 1) * g.w), (gy + j) * ATLAS_W + gx);
    shared = { faces, atlas: { w: ATLAS_W, h, alpha } };
    return shared;
}

// The code points of a text this face can draw: accents dropped where
// only the base letter is packed, other characters left out.
function chars(face, text) {
    const clean = String(text == null ? '' : text).normalize('NFC').replace(/[\x00-\x1f\x7f\s]+/g, ' ');
    const out = [];
    for (const ch of clean) {
        let cp = ch.codePointAt(0);
        if (cp !== 32 && !face.uv.has(cp)) {
            const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
            cp = base.length === 1 ? base.codePointAt(0) : 0;
            if (!face.uv.has(cp)) continue;
        }
        out.push(cp);
    }
    return out;
}
function advance(face, cps, tracking) {
    let w = 0;
    for (let i = 0; i < cps.length; ++i) {
        const g = face.glyphs.get(cps[i]);
        w += (g ? g.step : 0) + (i ? face.kern.get(cps[i - 1] + ',' + cps[i]) || 0 : 0) + (i ? tracking || 0 : 0);
    }
    return w;
}
// The page shows the same few texts in every frame: their widths, line
// breaks and glyph runs are worked out once and kept (KEPT of each; past
// that the store starts over).
const KEPT = 1024;
function keep(store, key, value) {
    if (store.size >= KEPT) store.clear();
    store.set(key, value);
    return value;
}
const widths = new Map();
function measure(face, text, tracking) {
    const key = face.id + '\n' + (tracking || 0) + '\n' + text;
    const w = widths.get(key);
    return w !== undefined ? w : keep(widths, key, advance(face, chars(face, text), tracking));
}
// Cut to width with an ellipsis.
function fit(face, cps, width, tracking) {
    if (advance(face, cps, tracking) <= width) return cps;
    const dots = [0x2026];
    cps = cps.slice();
    while (cps.length && advance(face, cps.concat(dots), tracking) > width) cps.pop();
    while (cps.length && cps[cps.length - 1] === 32) cps.pop();
    return cps.length ? cps.concat(dots) : [];
}
// Greedy word wrap into at most maxLines lines; the last one ellipsised.
const wraps = new Map();
function wrap(face, text, width, maxLines) {
    const key = face.id + '\n' + width + '\n' + maxLines + '\n' + text;
    return wraps.get(key) || keep(wraps, key, wrapNow(face, text, width, maxLines));
}
function wrapNow(face, text, width, maxLines) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    const lines = [];
    let line = '';
    for (let i = 0; i < words.length; ++i) {
        const next = line ? line + ' ' + words[i] : words[i];
        if (!line || measure(face, next) <= width) { line = next; continue; }
        lines.push(line);
        line = words[i];
        if (maxLines && lines.length === maxLines - 1) { line = words.slice(i).join(' '); break; }
    }
    if (line) lines.push(line);
    return lines;
}

// A text laid out from pen x: its quads (x y w h u0 v0 u1 v1 each, y from
// the baseline) and its width.
const NONE = { n: 0, width: 0, quads: new Float32Array(0) };
let quads = new Float32Array(8 * 256);
function layout(face, str, x, opts) {
    const tracking = opts.tracking || 0;
    let cps = chars(face, opts.upper ? String(str).toUpperCase() : str);
    if (opts.width != null) cps = fit(face, cps, opts.width, tracking);
    if (!cps.length) return NONE;
    const width = advance(face, cps, tracking);
    let pen = opts.align === 'right' ? x - width : opts.align === 'center' ? x - width / 2 : x;
    pen = Math.round(pen);
    if (quads.length < cps.length * 8) quads = new Float32Array(cps.length * 16);
    let n = 0;
    for (let i = 0; i < cps.length; ++i) {
        if (i) pen += (face.kern.get(cps[i - 1] + ',' + cps[i]) || 0) + tracking;
        const g = face.glyphs.get(cps[i]);
        if (!g) continue;
        const uv = face.uv.get(cps[i]);
        if (uv && g.w && g.h) {
            const gx = Math.round(pen) + g.x, k = n * 8;
            quads[k] = gx; quads[k + 1] = g.y; quads[k + 2] = g.w; quads[k + 3] = g.h;
            quads[k + 4] = uv[0]; quads[k + 5] = uv[1]; quads[k + 6] = uv[0] + g.w; quads[k + 7] = uv[1] + g.h;
            n++;
        }
        pen += g.step;
    }
    return { n, width, quads: quads.slice(0, n * 8) };
}
// Text as GLYPHS quads: (x, baseline) on whole pixels; align 'left',
// 'right' (x is the right edge) or 'center'. Returns the width drawn.
const runs = new Map();
function text(ops, atlasId, face, str, x, base, color, opts) {
    opts = opts || {};
    const key = face.id + '\n' + x + '\n' + (opts.width == null ? '' : opts.width) + '\n' + (opts.tracking || 0) + '\n' +
        (opts.align || '') + (opts.upper ? 'U' : '') + '\n' + str;
    const run = runs.get(key) || keep(runs, key, layout(face, str, x, opts));
    ops.glyphs(atlasId, color, opts.alpha, run.quads, run.n, Math.round(base));
    return run.width;
}

module.exports = { load, chars, measure, wrap, text, FILE, DIGEST };
