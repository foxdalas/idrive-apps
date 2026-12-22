// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The donor's full surface is available on the bench. In the 030 High3
// viewer the grid spans x=120..679. Driver-assistance content begins at
// y=183 in the middle and y=205 on the right. Keep the 24 px text pitch,
// fit the lane strip below the street in the right-hand clearance, and
// keep all role changes independent of phone guidance. Only TURN can
// request a roadbook handoff. SOLO is ordinary content.
const { Canvas } = require('./kit/canvas');
const { bytes } = require('./art030');
const TURN = { x: 360, y: 96, w: 320, h: 96, px: 17, py: 15, hud_instruction: 1 };
const ROW = { x: 464, y: 174, w: 210, h: 24, hud_instruction: 1 };
const SOLO = { x: 232, y: 100, w: 224, h: 80, fps: 20 };
const COMPANION = Object.assign({}, SOLO, { x: 124, hud_instruction: 1 });
const amber = '#ffcb65';

function camera(cv, art, item, w, h) {
    const section = item.kind !== 'single', inside = item.kind === 'inside';
    const x = Math.round(w / 2), y = Math.round(h / 2) - (inside ? 3 : 15);
    cv.strokeRoundRect(x - 21, y - 12, 42, 28, 5, 3.5, amber);
    cv.roundRect(x - 11, y - 17, 21, 6, 2, amber);
    cv.arc(x, y + 2, 6, 9.5, 0, 360, amber);
    cv.circle(x + 14, y - 5, 2.2, amber);
    if (section) {
        for (const dir of [-1, 1]) {
            const edge = x + dir * 36;
            cv.polyline([[edge - dir * 7, y - 15], [edge, y - 15], [edge, y + 17], [edge - dir * 7, y + 17]], 3, amber);
        }
    }
    if (inside) {
        cv.line(x - 36, y + 28, x + 36, y + 28, 2, '#ffcb65a0');
        for (const dx of [-36, 0, 36]) cv.circle(x + dx, y + 28, dx ? 2.5 : 4, amber);
    } else {
        art.distance(cv, item.dist, item.unit, 0, y + 45, w, true);
    }
}

// Area-filter the baked mesh at fractional coordinates. Accumulate colour
// with its coverage so transparent texels never add a black border.
function vehicle(cv, cx, car, model) {
    if (!model || !car.alpha) return;
    const left = cx - car.width / 2, top = car.y - car.height;
    const sx = model.w / car.width, sy = model.h / car.height, d = model.d;
    const c = [0, 0, 0, 255];
    for (let y = Math.floor(top); y < car.y; ++y) {
        const y0 = Math.max(0, (y - top) * sy), y1 = Math.min(model.h, (y + 1 - top) * sy);
        for (let x = Math.floor(left); x < left + car.width; ++x) {
            const x0 = Math.max(0, (x - left) * sx), x1 = Math.min(model.w, (x + 1 - left) * sx);
            let r = 0, g = 0, b = 0, a = 0;
            for (let v = Math.floor(y0); v < y1; ++v) {
                const h = Math.min(y1, v + 1) - Math.max(y0, v);
                for (let u = Math.floor(x0); u < x1; ++u) {
                    const i = (v * model.w + u) * 4;
                    const k = d[i + 3] * h * (Math.min(x1, u + 1) - Math.max(x0, u));
                    r += d[i] * k; g += d[i + 1] * k; b += d[i + 2] * k; a += k;
                }
            }
            if (!a) continue;
            c[0] = r / a; c[1] = g / a; c[2] = b / a;
            cv._blend(x, y, c, car.alpha * a / (255 * sx * sy));
        }
    }
}

const snap = (x) => Math.round(x * 8) / 8;
const opacity = (v) => v == null ? 1 : Math.round(v * 32) / 32;
// Height/width of the four rear views in vehicles.bin. Fit the full
// object, including tyres, without covering the ego cursor.
const ratios = { car: 66 / 80, van: 83 / 80, large: 110 / 80, bus: 111 / 80 };
function perspective(road, w, h) {
    const cx = w / 2, bottom = h - 4, top = 5;
    const half = snap(Math.min(cx - 5, (h - 8) * Math.max(.60, Math.min(.86, road.width * .195))));
    const halfFar = snap(half * .22);
    const cars = [];
    let last = bottom - 25;
    for (const car of road.cars) {
        const depth = 1 / (1 + car.x / 34);
        const y = snap(top + 10 + depth * (bottom - top - 36));
        const laneWidth = 2 * (halfFar + (half - halfFar) * (y - top) / (bottom - top));
        const ratio = ratios[car.kind];
        if (!ratio) continue;
        const width = snap(Math.min(car.width / road.width * laneWidth, .48 * h, (y - 2) / ratio));
        const height = snap(width * ratio);
        if (width < 8 || y > last || y - height < 1) continue;
        cars.push({ y, width, height, kind: car.kind, alpha: opacity(car.alpha) });
        last = y - height - 4;
    }
    return { cx, top, bottom, half, halfFar, cars, alpha: opacity(road.alpha) };
}

function drawRoad(cv, art, r, offset) {
    const cx = r.cx + offset;
    const { top, bottom, half, halfFar } = r;
    for (let y = top; y <= bottom; y++) {
        const t = (y - top) / (bottom - top), edge = halfFar + (half - halfFar) * t;
        const a = r.alpha * Math.min(1, 8 * t, 6 * (1 - t));
        cv.fillRect(cx - edge, y, edge * 2, 1, [54, 133, 225, Math.round(52 * a)]);
        for (const sign of [-1, 1]) {
            const x = cx + sign * edge;
            cv.fillRect(x - 3, y, 6, 1, [44, 156, 255, Math.round(80 * a)]);
            const thick = .85 + 1.15 * t;
            cv.fillRect(x - thick, y, thick * 2, 1, [145, 207, 255, Math.round(240 * a)]);
        }
    }
    for (const car of r.cars) vehicle(cv, cx, car, art.vehicles[car.kind]);
    // Original SHUD030 ego cursor without the static horizon.
    for (let y = 2; y <= 30; y++) {
        const pos = 8 + (y * 800 + 366) * 4;
        cv.blit({ w: 68, h: 1, d: art.buf.slice(pos, pos + 68 * 4) }, cx - 34, bottom + y - 30);
    }
}

function layout(road, panel, roadEnabled) {
    // Keep the ego cursor fixed when a camera notice appears or clears.
    const inset = 112;
    // Reserve the right cell while the live lane is acquiring or
    // temporarily absent. This also pins the camera through a dropout.
    return { panel, inset, cameraX: road || roadEnabled ? 0 : inset, road: road && perspective(road, SOLO.w - inset, SOLO.h) };
}
function context(art, plan) {
    const cv = new Canvas(SOLO.w, SOLO.h);
    if (plan.panel) {
        const part = new Canvas(plan.inset, SOLO.h);
        camera(part, art, plan.panel, part.w, part.h);
        cv.blit(part, plan.cameraX, 0);
    }
    if (plan.road) drawRoad(cv, art, plan.road, plan.inset);
    return bytes(cv);
}
// The 320 x 44 donor lane buffer is a white coverage mask. Crop empty
// margins, then box-filter each 4 x 4 group into 3 x 3 pixels. This keeps
// diagonal tips, dim secondary directions and both edge ellipses.
function laneStrip(art, lanes) {
    const source = art.lanes(lanes);
    if (!source) return null;
    const out = Buffer.alloc(ROW.w * ROW.h * 4);
    for (let y = 0; y < ROW.h; ++y) {
        const wy = y % 3 + 1, top = (2 + Math.floor(y * 4 / 3)) * 320;
        for (let x = 0; x < ROW.w; ++x) {
            const wx = x % 3 + 1, i = (top + 20 + Math.floor(x * 4 / 3)) * 4 + 3;
            const a = source[i] * (4 - wx) + source[i + 4] * wx;
            const b = source[i + 1280] * (4 - wx) + source[i + 1284] * wx;
            const alpha = Math.round(((4 - wy) * a + wy * b) / 16);
            if (!alpha) continue;
            const j = (y * ROW.w + x) * 4;
            out[j] = out[j + 1] = out[j + 2] = 255;
            out[j + 3] = alpha;
        }
    }
    return out;
}
module.exports = { TURN, ROW, SOLO, COMPANION, layout, context, laneStrip };
