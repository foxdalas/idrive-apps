// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The settings page as draws, in the wide embed box (1920 x 632, under
// the HMI's title bar). Three columns: the groups, the rows of the
// selected group, and the live head-up display with help for the focused
// row. Everything that moves is a value of the page's animator, so a
// frame is a pure function of the page state (page.js draws one only
// when something changed or moves).
const F = require('./faces');
const { mixColour } = require('./ops');
const { lacks } = require('./model');
const { accents } = require('../tokens030');

const BOX = { w: 1920, h: 632 };
// The HMI's back arrow covers x < 104 of the wide layout.
const NAV = { x: 128, y: 32, w: 312, item: 78, gap: 4 };
const DIVIDER_X = 468;
const ROWS = { x: 496, w: 728, titleBase: 76, y: 104, h: 108, gap: 10 };
const SIDE = { x: 1264, w: 616 };
const PREVIEW = { x: SIDE.x, y: 84, w: SIDE.w, h: Math.round(SIDE.w * 260 / 700), r: 20 };
const SWITCH = { w: 88, h: 48 };
const SEG = { h: 54, pad: 21, inner: 6 };
// A colour choice (row.swatches): two lines of discs, a touch cell each.
const SWATCH = { line: 10, cell: 45, r: 14 };

const C = {
    text: '#ffffff', secondary: '#9db6d7', tertiary: '#7f96b6', accent: '#0088ff', accentLight: '#4db0ff',
    line: '#9db6d7', green: '#3ddc84'
};
const ID = { ATLAS: 1, BG: 10, GLOW: 11, RAMP_FOCUS: 1, RAMP_NAV: 2 };

function rowY(i) { return ROWS.y + i * (ROWS.h + ROWS.gap); }
function navY(i) { return NAV.y + i * (NAV.item + NAV.gap); }

// The segmented control of a choice row: its options' boxes.
const segmentsOf = new WeakMap();
function segments(faces, row) {
    return segmentsOf.get(row) || (segmentsOf.set(row, segmentsNow(faces, row)), segmentsOf.get(row));
}
function segmentsNow(faces, row) {
    if (row.swatches) {
        const w = SWATCH.line * SWATCH.cell, left = ROWS.x + ROWS.w - 18 - w, top = (ROWS.h - 2 * SWATCH.cell) / 2;
        return { x: left, w, parts: row.options.map((o, i) => ({ value: o.value, label: o.label, colour: accents[o.value],
            x: left + i % SWATCH.line * SWATCH.cell, w: SWATCH.cell, y: top + Math.floor(i / SWATCH.line) * SWATCH.cell, h: SWATCH.cell })) };
    }
    const face = faces.medium;
    const widths = row.options.map((o) => Math.ceil(F.measure(face, o.label)) + 2 * SEG.pad);
    const total = widths.reduce((a, b) => a + b, 0) + 2 * SEG.inner;
    const right = ROWS.x + ROWS.w - 26;
    let x = right - total + SEG.inner;
    const out = widths.map((w, i) => { const s = { x, w, value: row.options[i].value, label: row.options[i].label }; x += w; return s; });
    return { x: right - total, w: total, parts: out };
}

// A small line icon for a group, 36 px, centred at (cx, cy).
function icon(ops, kind, cx, cy, c, a) {
    const w = 2.6;
    switch (kind) {
        case 'display': // a windshield with a projected bar
            ops.line(cx - 15, cy + 11, cx - 10, cy - 11, w, c, a).line(cx - 10, cy - 11, cx + 10, cy - 11, w, c, a)
                .line(cx + 10, cy - 11, cx + 15, cy + 11, w, c, a).line(cx + 15, cy + 11, cx - 15, cy + 11, w, c, a)
                .line(cx - 5, cy - 2, cx + 5, cy - 2, w, c, a);
            break;
        case 'turn':
            ops.line(cx - 8, cy + 14, cx - 8, cy - 1, w, c, a).arc(cx - 1, cy - 1, 5.7, 8.3, 270, 360, c, a)
                .line(cx - 1, cy - 8, cx + 8, cy - 8, w, c, a)
                .line(cx + 3, cy - 13, cx + 9, cy - 8, w, c, a).line(cx + 9, cy - 8, cx + 3, cy - 3, w, c, a);
            break;
        case 'lanes':
            for (const dx of [-11, 0, 11]) {
                ops.line(cx + dx, cy + 13, cx + dx, cy - 10, w, c, a)
                    .line(cx + dx - 4, cy - 6, cx + dx, cy - 11, w, c, a).line(cx + dx, cy - 11, cx + dx + 4, cy - 6, w, c, a);
            }
            break;
        case 'road':
            ops.line(cx - 6, cy - 13, cx - 15, cy + 13, w, c, a).line(cx + 6, cy - 13, cx + 15, cy + 13, w, c, a)
                .line(cx, cy - 11, cx, cy - 6, w, c, a).line(cx, cy - 1, cx, cy + 4, w, c, a).line(cx, cy + 9, cx, cy + 13, w, c, a);
            break;
        case 'call': { // a handset, tilted, as phone icons are
            const hx = cx - 3, hy = cy + 3;
            ops.arc(hx, hy, 9.5, 13.5, 135, 315, c, a, true);
            for (const t of [135, 315]) {
                const r = t * Math.PI / 180, ex = hx + Math.sin(r) * 11.5, ey = hy - Math.cos(r) * 11.5;
                ops.circle(ex + Math.sin(r + Math.PI / 2) * 1.5, ey - Math.cos(r + Math.PI / 2) * 1.5, 4.4, c, a);
            }
            ops.arc(cx + 1, cy - 1, 10.5, 12.8, 10, 80, c, a, true).arc(cx + 1, cy - 1, 15.8, 18.1, 10, 80, c, a, true);
            break;
        }
        case 'look': // three overlapping colour discs, as rings
            ops.arc(cx, cy - 5, 6.8, 9.2, 0, 360, c, a).arc(cx - 6, cy + 5, 6.8, 9.2, 0, 360, c, a)
                .arc(cx + 6, cy + 5, 6.8, 9.2, 0, 360, c, a);
            break;
        default: // about: an i in a ring
            ops.arc(cx, cy, 12.6, 15, 0, 360, c, a).circle(cx, cy - 7, 2, c, a).line(cx, cy - 2, cx, cy + 8, w, c, a);
    }
}

function glowAt(ops, cx, cy, w, h, alpha) {
    if (alpha <= 0.004) return;
    ops.alpha(alpha);
    ops.image(cx - w / 2, cy - h / 2, w, h, 0, ID.GLOW);
    ops.alpha(1);
}

function switchControl(ops, x, y, t, dim) {
    const { w, h } = SWITCH, r = h / 2;
    const k = dim ? 0.45 : 1;
    if (t > 0.01) glowAt(ops, x + w / 2, y + h / 2, w * 1.9, h * 2.6, 0.55 * t * k);
    // off track, then the accent fading in over it
    ops.rrect(x, y, w, h, r, C.secondary, 0.13 * k);
    ops.rstroke(x, y, w, h, r, 1.5, C.secondary, 0.34 * (1 - t) * k);
    if (t > 0.01) ops.rrect(x, y, w, h, r, C.accent, t * k);
    if (t > 0.01) ops.rstroke(x + 0.5, y + 0.5, w - 1, h - 1, r, 1, '#7cc4ff', 0.55 * t * k);
    const kr = 19, kx = x + 5 + kr + (w - 10 - 2 * kr) * t, ky = y + h / 2;
    ops.circle(kx, ky + 2, kr + 0.5, '#000000', 0.32 * k);
    ops.circle(kx, ky, kr, mixColour(C.secondary, C.text, t), k);
}

function chevron(ops, x, cy, c, a) {
    ops.line(x - 6, cy - 10, x + 3, cy, 3, c, a).line(x + 3, cy, x - 6, cy + 10, 3, c, a);
}

// st: { faces, groups, focus, get, anim, pressed, info, preview }
function draw(ops, st) {
    const { faces, groups, focus, get } = st;
    const A = (name, def) => st.anim(name, def);
    const T = (face, str, x, base, c, opts) => F.text(ops, ID.ATLAS, faces[face], str, x, base, c, opts);
    const hits = [];

    // Backdrop and the light that follows the focus.
    ops.image(0, 0, BOX.w, BOX.h, 0, ID.BG);
    const fy = A('focusY') + ROWS.h / 2;
    glowAt(ops, ROWS.x + ROWS.w * 0.55, fy, 1300, 760, 0.16);

    // Groups.
    const sel = A('navY');
    glowAt(ops, NAV.x + 40, sel + NAV.item / 2, 300, 200, 0.35);
    ops.rampRect(NAV.x, sel, NAV.w, NAV.item, 18, ID.RAMP_NAV);
    ops.rstroke(NAV.x, sel, NAV.w, NAV.item, 18, 1.5, C.accent, 0.42);
    ops.rrect(NAV.x + 7, sel + 20, 4, NAV.item - 40, 2, C.accentLight, 1);
    groups.forEach((g, i) => {
        const y = navY(i), on = i === focus.group;
        const p = A('press:g' + i, 0);
        if (p > 0.01) ops.rrect(NAV.x, y, NAV.w, NAV.item, 18, C.secondary, 0.10 * p);
        icon(ops, g.icon, NAV.x + 46, y + NAV.item / 2, on ? C.text : C.secondary, on ? 1 : 0.85);
        T('label', g.name, NAV.x + 86, y + 36, on ? C.text : '#dfe8f5', { width: NAV.w - 100 });
        T('caption', g.hint, NAV.x + 86, y + 62, on ? '#b9cce6' : C.tertiary, { width: NAV.w - 100 });
        hits.push({ kind: 'group', group: i, x: NAV.x, y, w: NAV.w, h: NAV.item });
    });
    ops.grad(DIVIDER_X, 30, 1, BOX.h - 60, [[0, C.line, 0], [0.5, C.line, 0.24], [1, C.line, 0]]);

    // The rows of the selected group: they rise into place on a switch.
    const group = groups[focus.group];
    const enter = A('enter', 1), dy = Math.round((1 - enter) * 26);
    ops.alpha(enter);
    T('title', group.name, ROWS.x + 4, ROWS.titleBase + dy, C.text);
    ops.alpha(1);
    // The focus: a lit card gliding between rows.
    const hy = A('focusY');
    ops.rampRect(ROWS.x, hy, ROWS.w, ROWS.h, 20, ID.RAMP_FOCUS);
    ops.rstroke(ROWS.x, hy, ROWS.w, ROWS.h, 20, 1.6, C.accent, 0.62);
    ops.rstroke(ROWS.x - 3, hy - 3, ROWS.w + 6, ROWS.h + 6, 23, 3, C.accent, 0.10);
    ops.alpha(enter);
    group.rows.forEach((row, i) => {
        const y = rowY(i) + dy, focused = i === focus.row;
        const dim = lacks(row, get);
        const k = dim ? 0.45 : 1;
        if (!focused) ops.rrect(ROWS.x, y, ROWS.w, ROWS.h, 20, C.secondary, 0.045);
        if (!focused) ops.rstroke(ROWS.x, y, ROWS.w, ROWS.h, 20, 1, C.secondary, 0.09);
        const p = A('press:' + group.id + i, 0);
        if (p > 0.01) ops.rrect(ROWS.x, y, ROWS.w, ROWS.h, 20, '#ffffff', 0.07 * p);
        let room = ROWS.w - 56;
        const hit = { kind: 'row', group: focus.group, row: i, x: ROWS.x, y: rowY(i), w: ROWS.w, h: ROWS.h };
        if (row.kind === 'bool') {
            room -= SWITCH.w + 24;
            switchControl(ops, ROWS.x + ROWS.w - 26 - SWITCH.w, y + (ROWS.h - SWITCH.h) / 2, A('switch:' + row.key, get(row.key) ? 1 : 0), dim);
        } else if (row.swatches) {
            const seg = segments(faces, row), value = get(row.key), half = SWATCH.cell / 2;
            room -= seg.w + 24;
            for (const s of seg.parts) {
                if (s.value === value) glowAt(ops, s.x + half, y + s.y + half, 90, 90, 0.35 * k);
                ops.circle(s.x + half, y + s.y + half, SWATCH.r, s.colour, k);
                ops.arc(s.x + half, y + s.y + half, SWATCH.r - 1, SWATCH.r, 0, 360, C.text, 0.22 * k);
            }
            // The ring glides to the colour picked.
            const rx = A('seg:' + row.key + ':x') + half, ry = y + A('seg:' + row.key + ':y') + half;
            ops.arc(rx, ry, SWATCH.r + 3, SWATCH.r + 6, 0, 360, C.text, k);
            hit.segments = seg.parts.map((s) => ({ x: s.x, w: s.w, y: rowY(i) + s.y, h: s.h, value: s.value }));
        } else if (row.kind === 'choice') {
            const seg = segments(faces, row);
            room -= seg.w + 24;
            const sy = y + (ROWS.h - SEG.h) / 2;
            ops.rrect(seg.x, sy, seg.w, SEG.h, 17, C.secondary, 0.08 * k);
            ops.rstroke(seg.x, sy, seg.w, SEG.h, 17, 1, C.secondary, 0.18 * k);
            const ix = A('seg:' + row.key + ':x'), iw = A('seg:' + row.key + ':w');
            glowAt(ops, ix + iw / 2, sy + SEG.h / 2, iw * 1.5, SEG.h * 2.4, 0.45 * k);
            ops.rrect(ix, sy + SEG.inner, iw, SEG.h - 2 * SEG.inner, 12, C.accent, k);
            ops.rstroke(ix + 0.5, sy + SEG.inner + 0.5, iw - 1, SEG.h - 2 * SEG.inner - 1, 12, 1, '#7cc4ff', 0.5 * k);
            const value = get(row.key);
            for (const s of seg.parts) {
                T('medium', s.label, s.x + s.w / 2, sy + 36, s.value === value ? C.text : C.secondary, { align: 'center', alpha: k });
            }
            hit.segments = seg.parts.map((s) => ({ x: s.x, w: s.w, value: s.value }));
        } else if (row.kind === 'action') {
            room -= 40;
            if (row.id === 'demoCall') {
                room -= SWITCH.w - 16;
                switchControl(ops, ROWS.x + ROWS.w - 26 - SWITCH.w, y + (ROWS.h - SWITCH.h) / 2, A('switch:demoCall', st.demoCall ? 1 : 0), !get('calls'));
            } else chevron(ops, ROWS.x + ROWS.w - 36, y + ROWS.h / 2, C.secondary, 1);
        } else if (row.kind === 'info') {
            const value = st.info[row.id] || '';
            const w = Math.min(ROWS.w * 0.55, Math.ceil(F.measure(faces.medium, value)));
            T('medium', value, ROWS.x + ROWS.w - 28, y + 63, C.secondary, { align: 'right', width: w });
            room -= w + 24;
        }
        T('label', row.label, ROWS.x + 28, y + 47, C.text, { width: room, alpha: k });
        T('body', dim ? row.needsText || 'Needs ' + groups.reduce((n, g) => n || (g.rows.find((r) => r.key === row.needs) || {}).label, null) : row.desc,
            ROWS.x + 28, y + 81, C.secondary, { width: room, alpha: dim ? 0.7 : 1 });
        hits.push(hit);
    });
    ops.alpha(1);

    // Controller hint.
    const hint = st.info.controller ? 'Turn to move  ·  Press to change  ·  Tilt to switch group' :
        'Touch a setting to change it  ·  About → Classic list for the controller';
    const hx = ROWS.x + 6, hb = BOX.h - 26;
    ops.arc(hx + 11, hb - 7, 9.5, 11.5, 0, 360, C.tertiary, 0.9).circle(hx + 11, hb - 7, 3.4, C.tertiary, 0.9);
    T('caption', hint, hx + 34, hb, C.tertiary);

    // The head-up display.
    T('caption', 'On the windshield', SIDE.x + 2, 62, C.secondary, { upper: true, tracking: 2.2 });
    const pv = st.preview, P = PREVIEW;
    glowAt(ops, P.x + P.w / 2, P.y + P.h * 0.62, P.w * 1.25, P.h * 1.7, 0.22);
    ops.card(P.x, P.y, P.w, P.h, P.r, [[0, '#060c18'], [0.55, '#02050b'], [1, '#000000']]);
    // the glass: a faint road running into the distance
    const vx = P.x + P.w * 0.5, vy = P.y + P.h * 0.2;
    ops.line(vx - 18, vy, P.x + P.w * 0.16, P.y + P.h - 2, 2, C.line, 0.07);
    ops.line(vx + 18, vy, P.x + P.w * 0.84, P.y + P.h - 2, 2, C.line, 0.07);
    if (pv.off) {
        T('medium', 'BMW\'s own head-up display', P.x + P.w / 2, P.y + P.h / 2 + 8, C.tertiary, { align: 'center' });
    }
    for (const slot of pv.slots) {
        if (slot.alpha <= 0.01) continue;
        ops.alpha(slot.alpha);
        ops.image(P.x, P.y, P.w, P.h, P.r, slot.id);
    }
    ops.alpha(1);
    ops.rstroke(P.x, P.y, P.w, P.h, P.r, 1, C.line, 0.18);
    if (!pv.off) {
        const live = pv.live, label = live ? 'Live' : 'Example';
        const lw = Math.ceil(F.measure(faces.caption, label.toUpperCase(), 1.6)) + (live ? 40 : 26);
        const lx = P.x + P.w - 16 - lw;
        ops.rrect(lx, P.y + 14, lw, 30, 15, '#000000', 0.55);
        ops.rstroke(lx, P.y + 14, lw, 30, 15, 1, live ? C.green : C.secondary, live ? 0.55 : 0.3);
        if (live) ops.circle(lx + 17, P.y + 29, 4.5, C.green);
        T('caption', label, lx + (live ? 28 : 13), P.y + 36, live ? '#bff5d6' : C.secondary, { upper: true, tracking: 1.6 });
    }
    T('body', st.info.previewNote || '', SIDE.x + 2, P.y + P.h + 36, C.tertiary, { width: SIDE.w - 4 });

    // Help for the focused row, easing in on each move.
    const row = group.rows[focus.row];
    const sepY = P.y + P.h + 62;
    ops.rect(SIDE.x, sepY, SIDE.w, 1, C.line, 0.14);
    const h = A('help', 1), hdy = Math.round((1 - h) * 12);
    ops.alpha(h);
    T('label', row ? row.label : '', SIDE.x + 2, sepY + 50 + hdy, C.text, { width: SIDE.w });
    const lines = row ? F.wrap(faces.body, row.help, SIDE.w - 8, 4) : [];
    lines.forEach((l, i) => T('body', l, SIDE.x + 2, sepY + 88 + hdy + i * 32, '#c9d6e8', { width: SIDE.w - 4 }));
    ops.alpha(1);
    hits.push({ kind: 'preview', x: P.x, y: P.y, w: P.w, h: P.h });
    return hits;
}

module.exports = { draw, segments, rowY, navY, BOX, NAV, ROWS, SIDE, PREVIEW, SWITCH, SEG, SWATCH, ID, C };
