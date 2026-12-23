// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The donor's full surface is available on the bench. In the 030 High3
// viewer the grid spans x=120..679. Driver-assistance content begins at
// y=183 in the middle and y=205 on the right. Keep the 24 px text pitch,
// fit the lane strip below the street in the right-hand clearance, and
// keep all role changes independent of phone guidance. Only TURN can
// request a roadbook handoff. SOLO is ordinary content.
const { Canvas } = require('./kit/canvas');
const { bytes, laneGeometry } = require('./art030');
const Halo = require('./halo030');
const { target: ccpTarget } = require('./ccp030');
const { token } = require('./tokens030');
const { clock } = require('./calls030');
const SECONDARY = token('textcolors_secondary');
// Scene tokens for the schematic road: tarmac, lane markings, the
// guiding edge glow, ADAS green and the guiding edge.
const rgb = (name) => token(name).slice(0, 3);
const TARMAC = rgb('surface_scene_road_tarmacbright'), MARKING = rgb('surface_scene_road_lanemarking'),
    GLOW = rgb('surface_scene_guiding_edgeglow'), ADAS = rgb('surface_scene_adas_main'), EDGE = rgb('surface_scene_guiding_edge');
const TURN = { x: 360, y: 96, w: 320, h: 96, px: 17, py: 15, fps: 20, hud_instruction: 1 };
// The lane strip below the turn, right of the High3 node that starts at
// x=458 below y=183, ending above y=205 and below the turn's lowest row
// (y=170). SlopeHud's 32 px lane arrows fit at native size up to six
// lanes. Cluster renderer accepts this rectangle as a lane part.
const ROW = { x: 460, y: 172, w: 220, h: 31, fps: 20, hud_instruction: 1 };
const SOLO = { x: 232, y: 100, w: 224, h: 80, fps: 20 };
const COMPANION = Object.assign({}, SOLO, { x: 124, hud_instruction: 1 });
const amber = '#ffcb65';

// Small independent 030 symbols. No cost, country or section length
// is inferred from the presence of a typed GuidancePanel.
function landmark(cv, kind, x, y) {
    const ink = '#d5eaff';
    if (kind === 'tunnel') {
        cv.arc(x, y+2, 15, 20, -90, 90, ink);
        for (const dx of [-20,15]) cv.fillRect(x+dx,y+2,5,16,ink);
        for (const s of [-1,1]) cv.line(x+s*4,y+3,x+s*10,y+17,2,ink);
    } else if (kind === 'border') {
        cv.strokeRoundRect(x-23,y-16,46,33,4,3,ink);
        for (const dy of [-10,-2,6]) cv.fillRect(x-1, y+dy, 2, 5, ink);
        cv.polyline([[x+10,y-5],[x+15,y],[x+10,y+5]],3,ink);
        cv.line(x-15,y,x+14,y,3,ink);
    } else {
        cv.strokeRoundRect(x-22,y-4,9,21,2,3,ink);
        cv.line(x-17,y-5,x+20,y-16,5,ink);
        cv.circle(x+12,y+7,9,ink);
        cv.fillRect(x+11,y+2,2,10,'#38557b');
    }
}

function camera(cv, art, item, w, h, entry) {
    const section = item.kind !== 'single', inside = item.kind === 'inside';
    const x = Math.round(w / 2), y = Math.round(h / 2) - (inside ? 3 : 15);
    if (['tunnel','border','tollgate'].includes(item.kind)) {
        landmark(cv,item.kind,x,y);
        art.distance(cv, item.dist, item.unit, 0, y + 45, w, true);
        return;
    }
    cv.strokeRoundRect(x - 21, y - 12, 42, 28, 5, 3.5, amber);
    cv.roundRect(x - 11, y - 17, 21, 6, 2, amber);
    cv.arc(x, y + 2, 6, 9.5, 0, 360, amber);
    cv.circle(x + 14, y - 5, 2.2, amber);
    if (section) {
        for (const dir of [-1, 1]) {
            const edge = x + dir * (36 + Math.round(8*(1-entry)));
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
const ease = t => t*t*(3-2*t);
const opacity = (v) => v == null ? 1 : Math.round(v * 32) / 32;
// Height/width of the rear views in vehicles.bin. Fit the full
// object, including tyres, without covering the ego cursor.
const ratios = { car: 66 / 80, van: 83 / 80, large: 110 / 80, bus: 111 / 80, trailer: 37 / 80, motorbike: 153 / 80, cycle: 240 / 78 };
function perspective(road, w, h, zoom) {
    zoom = Number.isFinite(zoom) ? Math.min(1, Math.max(-.35, zoom)) : 0;
    const cx = w / 2, bottom = h - 4, top = 5;
    // Never move the ego cursor when a camera opens. Reserve the same
    // field for both modes, also when a neighbouring track disappears.
    const wide = !!road.sign;
    // Compress very wide lanes into the same field without a hard stop
    // at 3.63 m. Keep the vehicle camera scale independent of lane width.
    const delta = road.width - 3.6;
    const half = snap(wide ? 18 + 1.8*delta : cx - 10 + 5.5*delta/(1+.75*Math.abs(delta)));
    const farRatio = (wide ? .38 : .22) + zoom * (wide ? .075 : .14);
    const halfFar = snap(half * farRatio);
    const scale = (wide ? 10 : 26);
    const cars = [];
    for (const car of road.cars) {
        const depth = 1 / (1 + car.x / (34 + 12 * zoom));
        const y = snap(top + 10 + depth * (bottom - top - (wide ? 30 : 36)));
        const fraction = (y-top)/(bottom-top);
        const pixelsPerMetre = scale * (farRatio+(1-farRatio)*fraction);
        const laneWidth = 2 * (halfFar+(half-halfFar)*fraction);
        const ratio = ratios[car.kind];
        if (!ratio) continue;
        const x = wide ? snap(road.sign*car.lateral*laneWidth/road.width) : 0;
        // Preserve the slim rear view at distance while letting a
        // motorcycle grow continuously through the old 8 px floor.
        const body = car.width * pixelsPerMetre;
        const size = car.kind === 'motorbike' ? Math.sqrt(7*7 + body*body) :
            car.kind === 'cycle' ? Math.max(8,body) : body;
        const width = snap(Math.min(size,
            .48*h, (y-2)/ratio));
        const height = snap(width * ratio);
        if (width < (ratio > 1.8 ? 4 : 7) || y-height < 1 || Math.abs(x)+width/2 > cx-3 ||
            cars.some((c) => Math.abs(x-c.x) < (c.width+width)/2+3 && y>c.y-c.height-3 && c.y>y-height-3)) continue;
        cars.push({ x, y, width, height, kind:car.kind, alpha:opacity(car.alpha == null ? 1 : ease(car.alpha)), target:!!(road.acc && car.following) });
    }
    const change = road.change || 0;
    return { cx, top, bottom, half, halfFar, cars, alpha:opacity(road.alpha), wide,
        shift:wide ? snap(road.offset*2/road.width) : 0,
        left:road.left, right:road.right, gap:road.gap || 0, gapPhase:road.gap ? opacity(road.gapPhase) : 1, change,
        assist:road.assist || null, assistGap:road.assist ? road.assistGap || 0 : 0,
        phase:change ? opacity(road.phase) : 0,
        sides:wide ? road.sides.map((s) => snap(road.sign*(s.center+Math.sign(s.center)*s.width/2)*2/road.width)) : [] };
}

function changeCue(cv, r, cx) {
    // The short ribbon reports a BMW manoeuvre. Search never draws a
    // trajectory or implies that the adjacent lane is free.
    const sign = r.change % 2 ? -1 : 1, start = r.wide ? 62 : 54;
    const ink = ADAS.concat(Math.round(235*r.alpha));
    if (r.change > 2) {
        const x = cx+sign*40;
        for (const y of [26,35,44]) cv.line(x,y,x+sign*2,y+5,2,EDGE.concat(Math.round(210*r.alpha)));
        return;
    }
    const reach = r.wide ? 32 : 35;
    let end = r.wide ? 39 : 27;
    for (const car of r.cars) {
        const clearance = Math.abs(car.x-sign*reach) - car.width/2;
        if (clearance < 8) end = Math.max(end,car.y+9);
    }
    // A close vehicle must never cover the tip or be covered by it.
    if (start-end < 13) {
        const x = cx+sign*47;
        cv.polyline([[x-sign*5,52],[x,57],[x-sign*5,62]],2.5,ink);
        return;
    }
    const extent = ease(r.phase);
    const n = Math.ceil(16*extent);
    if (!n) return;
    const points = [];
    for (let i=0; i<=n; ++i) {
        const t=Math.min(extent,i/16);
        points.push([cx+sign*reach*t*t*(3-2*t),start-t*(start-end)]);
    }
    cv.polyline(points,3.8,ink);
    const x=points[n][0], y=points[n][1];
    if (extent > .65) {
        const d=6*ease(Math.min(1,(extent-.65)/.35));
        if (d>=.5) cv.triangle([[x-d,y+d/3],[x,y-d],[x+d,y+d/3]],ink);
    }
}

// SlopeHudDiApp AccBars, without a measured distance: the selected gap
// level as bars ahead of the cursor, green while ACC regulates, grey on
// standby or while the driver overrides it. A confirmed target already
// carries its own bars. No drive-off prompt (AccGoRequest) is drawn.
const ACC_ON = token('surface_scene_adas_main').slice(0, 3), ACC_IDLE = token('surface_scene_adasinactive_main').slice(0, 3);
function accState(cv, r, cx) {
    if (!r.assist || r.change) return;
    const a = Math.round(235 * (r.alpha == null ? 1 : r.alpha));
    const y = r.bottom - (r.wide ? 18 : 31);
    if (r.cars.some((c) => c.target)) return;
    const ink = (r.assist === 'active' ? ACC_ON : ACC_IDLE).concat(r.assist === 'override' ? Math.round(a * .6) : a);
    for (let i = 0; i < r.assistGap; ++i) {
        const w = 14 - 2*i;
        cv.fillRect(cx - w/2, y - 4*i, w, 2, ink);
    }
}

function drawBase(cv, r, cx) {
    const { top, bottom, half, halfFar } = r;
    for (let y = top; y <= bottom; y++) {
        const t = (y-top)/(bottom-top), edge = halfFar+(half-halfFar)*t;
        const a = r.alpha*Math.min(1,8*t,6*(1-t)), center = cx+r.shift*edge;
        cv.fillRect(center-edge,y,edge*2,1,TARMAC.concat(Math.round(52*a)));
        for (const side of r.sides)
            cv.fillRect(center+edge*side-1,y,2,1,MARKING.concat(Math.round(120*a)));
        for (const sign of [-1,1]) {
            const state = sign < 0 ? r.left : r.right;
            if (state === 0) continue;
            const x = center+sign*edge, k = state === 2 ? a*.38 : a;
            cv.fillRect(x-3,y,6,1,GLOW.concat(Math.round(80*k)));
            const thick = .85+1.15*t;
            cv.fillRect(x-thick,y,thick*2,1,MARKING.concat(Math.round(240*k)));
        }
    }
}

// One static road per viewport. Moving objects and assist cues are
// always painted onto a fresh copy, never into the retained background.
let roadBase;
function drawRoad(cv, art, r, offset) {
    const cx = r.cx + offset;
    const { top, bottom, half, halfFar } = r;
    const key = [cv.w, cv.h, cx, top, bottom, half, halfFar, r.alpha,
        r.shift, r.left, r.right, r.sides.join(',')].join('|');
    if (roadBase && roadBase.key === key) cv.d.set(roadBase.pixels);
    else {
        drawBase(cv, r, cx);
        roadBase = { key, pixels: Uint8Array.from(cv.d) };
    }
    if (r.change) changeCue(cv,r,cx);
    for (const car of r.cars) {
        const x = cx+car.x;
        vehicle(cv,x,car,art.vehicles[car.kind]);
        if (!car.target) continue;
        const ink=ADAS.concat(Math.round(car.alpha*255)), y=car.y+1;
        for (const sign of [-1,1]) {
            const end=x+sign*(car.width/2+1);
            cv.polyline([[end,y-4],[end,y],[end-sign*4,y]],1.8,ink);
        }
        // Selected ACC gap in steps, never an inferred metric distance.
        // The confirmed count changes immediately. Only the brightness eases in.
        const bars = ADAS.concat(Math.round(ink[3]*(.72+.28*r.gapPhase)));
        for (let i=0; !r.change && i<r.gap; ++i)
            cv.fillRect(x+4*(i-(r.gap-1)/2)-1.5,y+2,3,2,bars);
    }
    accState(cv, r, cx);
    if (r.wide) {
        const cursor={w:68,h:30,d:Buffer.alloc(68*30*4)};
        for (let y=0;y<30;++y) {
            const pos=8+((y+1)*800+366)*4;
            art.buf.copy(cursor.d,y*272,pos,pos+272);
        }
        vehicle(cv,cx,{width:34,height:15,y:bottom,alpha:1},cursor);
    } else for (let y=2;y<=30;y++) {
        const pos=8+(y*800+366)*4;
        cv.blit({w:68,h:1,d:art.buf.slice(pos,pos+68*4)},cx-34,bottom+y-30);
    }
}

// SlopeHudDiApp 4.62.12 default left/right chevrons, 85 x 35 RGBA.
// No severity variant is inferred from distance or steering.
const chevrons = {
    left: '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',
    right: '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'
};
const inflated = Object.create(null);
function chevron(side) {
    if (!inflated[side]) inflated[side] = require('zlib').inflateSync(Buffer.from(chevrons[side], 'base64'));
    return inflated[side];
}
// A chevron raster at 3/5 scale, area-filtered once per raster, for the
// two halves of an S-bend.
const SMALL = { w: 51, h: 21 };
const shrunk = new WeakMap();
function smallOf(src) {
    if (shrunk.has(src)) return shrunk.get(src);
    const d = Buffer.alloc(SMALL.w * SMALL.h * 4), k = 85 / SMALL.w;
    for (let y = 0; y < SMALL.h; ++y) for (let x = 0; x < SMALL.w; ++x) {
        let r = 0, g = 0, b = 0, a = 0, n = 0;
        for (let v = Math.floor(y * k); v < Math.min(35, Math.ceil((y + 1) * k)); ++v)
            for (let u = Math.floor(x * k); u < Math.min(85, Math.ceil((x + 1) * k)); ++u) {
                const i = (v * 85 + u) * 4, w = src[i + 3];
                r += src[i] * w; g += src[i + 1] * w; b += src[i + 2] * w; a += w; ++n;
            }
        const j = (y * SMALL.w + x) * 4;
        if (a) { d[j] = r / a; d[j + 1] = g / a; d[j + 2] = b / a; d[j + 3] = a / n; }
    }
    shrunk.set(src, d);
    return d;
}
const smallChevron = (side) => smallOf(chevron(side));
// Our tightness variants of the chevrons (SlopeHud ChevronTightness has
// four bitmaps per side): the same art squeezed horizontally about its
// centre, so a tighter bend shows steeper chevrons. Built once, cached.
const SQUEEZE_BY = { default: 1, min: .88, medium: .76, max: .64 };
const squeezed = Object.create(null);
function tight(d, w, h, tightness, key) {
    const k = SQUEEZE_BY[tightness] || 1;
    if (k === 1) return d;
    const id = key + '/' + tightness;
    if (squeezed[id]) return squeezed[id];
    const out = Buffer.alloc(w * h * 4), cx = w / 2;
    for (let x = 0; x < w; ++x) {
        const sx = cx + (x + .5 - cx) / k - .5, x0 = Math.floor(sx), f = sx - x0;
        if (x0 < -1 || x0 >= w) continue;
        for (let y = 0; y < h; ++y) {
            const j = (y * w + x) * 4;
            let r = 0, g = 0, b = 0, a = 0;
            for (const [u, wt] of [[x0, 1 - f], [x0 + 1, f]]) {
                if (u < 0 || u >= w || !wt) continue;
                const i = (y * w + u) * 4, al = d[i + 3] * wt;
                r += d[i] * al; g += d[i + 1] * al; b += d[i + 2] * al; a += al;
            }
            if (!a) continue;
            out[j] = Math.round(r / a); out[j + 1] = Math.round(g / a); out[j + 2] = Math.round(b / a);
            out[j + 3] = Math.round(a);
        }
    }
    return (squeezed[id] = out);
}
function faded(d, alpha) {
    if (alpha == null || alpha >= 1) return d;
    d = Buffer.from(d);
    for (let i = 3; i < d.length; i += 4) d[i] = Math.round(d[i] * alpha);
    return d;
}
// SlopeHud's warning colours for the iconic element, applied to our
// chevrons: yellow = clamp((w-30)/30), red = clamp((w-60)/40), and up to
// 30 % larger at level 70.
const YELLOW = token('contentcolors_navigation_roadbook_warningyellow').slice(0, 3),
    RED = token('contentcolors_navigation_roadbook_warningred').slice(0, 3);
const clamp = (v) => Math.max(0, Math.min(1, v));
function warningTint(w) {
    return { yellow: clamp((w - 30) / 30), red: clamp((w - 60) / 40), scale: 1 + .3 * clamp((w - 30) / 40) };
}
function tinted(d, w) {
    const { yellow, red } = warningTint(w);
    if (!yellow && !red) return d;
    const out = Buffer.from(d);
    for (let i = 0; i < out.length; i += 4) {
        if (!out[i + 3]) continue;
        for (let c = 0; c < 3; ++c) {
            const v = out[i + c] + (YELLOW[c] - out[i + c]) * yellow;
            out[i + c] = Math.round(v + (RED[c] - v) * red);
        }
    }
    return out;
}
// Bilinear RGBA upscale by k, with premultiplied colour.
function enlarged(d, w, h, k) {
    const W = Math.ceil(w * k), H = Math.ceil(h * k), out = Buffer.alloc(W * H * 4);
    for (let y = 0; y < H; ++y) {
        const sy = (y + .5) / k - .5, y0 = Math.floor(sy), fy = sy - y0;
        for (let x = 0; x < W; ++x) {
            const sx = (x + .5) / k - .5, x0 = Math.floor(sx), fx = sx - x0;
            let r = 0, g = 0, b = 0, a = 0;
            for (const [u, v, wt] of [[x0, y0, (1 - fx) * (1 - fy)], [x0 + 1, y0, fx * (1 - fy)],
                [x0, y0 + 1, (1 - fx) * fy], [x0 + 1, y0 + 1, fx * fy]]) {
                if (u < 0 || v < 0 || u >= w || v >= h || !wt) continue;
                const i = (v * w + u) * 4, al = d[i + 3] * wt;
                r += d[i] * al; g += d[i + 1] * al; b += d[i + 2] * al; a += al;
            }
            if (a < .5) continue;
            const j = (y * W + x) * 4;
            out[j] = Math.round(r / a); out[j + 1] = Math.round(g / a); out[j + 2] = Math.round(b / a); out[j + 3] = Math.round(a);
        }
    }
    return { w: W, h: H, d: out };
}
// The chevrons for a side and tightness: SlopeHud's own raster from the
// chevron pack (art.chevrons), else our art squeezed for the tightness.
function bendRaster(art, side, tightness) {
    const pack = art && art.chevrons;
    const own = pack && pack[side] && pack[side][SQUEEZE_BY[tightness] ? tightness : 'default'];
    return own || tight(chevron(side), 85, 35, tightness, side);
}
function smallBend(art, side, tightness) {
    const pack = art && art.chevrons;
    if (pack && pack[side]) return smallOf(bendRaster(art, side, tightness));
    return tight(smallChevron(side), SMALL.w, SMALL.h, tightness, 's' + side);
}
function drawBend(part, side, alpha, then, tightness, warning, art) {
    if (!then) {
        const d = faded(tinted(bendRaster(art, side, tightness), warning), alpha);
        const k = warning ? warningTint(warning).scale : 1;
        if (k === 1) return part.blit({ w: 85, h: 35, d }, (part.w - 85) / 2, 7);
        // Grow about the chevrons' centre, never into the outer rows.
        const big = enlarged(d, 85, 35, k);
        return part.blit(big, Math.round((part.w - big.w) / 2), Math.max(1, Math.round(24.5 - big.h / 2)));
    }
    // An S-bend: the first bend's chevrons, then the opposite ones. The
    // tightness and the warning describe the first bend only.
    const x = Math.round((part.w - 2 * SMALL.w - 4) / 2);
    part.blit({ w: SMALL.w, h: SMALL.h, d: faded(tinted(smallBend(art, side, tightness), warning), alpha) }, x, 14);
    part.blit({ w: SMALL.w, h: SMALL.h, d: faded(smallBend(art, then, 'default'), alpha == null ? .78 : alpha * .78) }, x + SMALL.w + 4, 14);
}

function layout(road, panel, roadEnabled, zoom) {
    // A call takes the whole context picture: no road beside it.
    if (panel && panel.kind === 'call') return { panel, inset: SOLO.w, cameraX: 0, road: null };
    // Keep the ego cursor fixed when a camera notice appears or clears.
    const inset = 112;
    // Reserve the right cell while the live lane is acquiring or
    // temporarily absent. This also pins the camera through a dropout.
    return { panel, inset, cameraX: road || roadEnabled ? 0 : inset, road: road && perspective(road, SOLO.w - inset, SOLO.h, zoom) };
}

// Canvas._blend on transparent pixels rounds (channel * alpha) / alpha
// to a byte. A raw copy changes those bytes. Retain the same rounding
// without per-pixel division, and leave fully transparent pixels clear.
const overEmpty = new Uint8Array(256 * 256);
for (let a = 1; a < 256; ++a) {
    const sa = a / 255;
    for (let c = 0; c < 256; ++c) overEmpty[a * 256 + c] = c * sa / sa;
}

function copyToEmpty(cv, src, x) {
    const d = cv.d, s = src.d;
    for (let y = 0; y < src.h; ++y) {
        let j = (y * cv.w + x) * 4;
        const end = (y + 1) * src.w * 4;
        for (let i = y * src.w * 4; i < end; i += 4, j += 4) {
            const a = s[i + 3];
            if (!a) continue;
            const key = a << 8;
            d[j] = overEmpty[key + s[i]];
            d[j + 1] = overEmpty[key + s[i + 1]];
            d[j + 2] = overEmpty[key + s[i + 2]];
            d[j + 3] = a;
        }
    }
}

// Our G65-style call card (the G65 sHUD has none): SlopeHud's panel
// grammar, a 36 px icon cell at (7,7) and the text from x=50, line 1 at
// the distance's baseline and line 2 at the street's, the same halo and
// the G65 text tokens. The icon tells the state, so the card needs no
// words: a white handset with sound waves rings, a green one talks,
// a grey-blue one with a pause mark is on hold, three dots dial. Line 1:
// the call time of a talk or hold, else the caller. Line 2: the caller
// below a call time. The caller is the name, else the number.
const FN_GREEN = token('global_fn_green'), CONTENT = token('textcolors_content');
function handset(cv, cx, cy, ink) {
    const rm = 13, ends = [-62, 62];
    cv.arc(cx, cy + 8, 10, 16, ends[0], ends[1], ink, { round: true });
    for (const a of ends) {
        const t = a * Math.PI / 180;
        cv.circle(cx + Math.sin(t) * rm, cy + 8 - Math.cos(t) * rm + 3, 5, ink);
    }
}
function callCard(art, card, w, h) {
    const cv = new Canvas(w, h), cx = 7 + 18, cy = 7 + 26;
    const ink = card.state === 'active' ? FN_GREEN : card.state === 'held' ? SECONDARY : CONTENT;
    handset(cv, cx, cy, ink);
    if (card.state === 'incoming') {
        for (const r of [6, 11]) cv.arc(cx, cy - 4, r - 1.4, r + 1.4, -42, 42, ink, { round: true });
    } else if (card.state === 'dialing') {
        for (const dx of [-7, 0, 7]) cv.circle(cx + dx, cy - 6, 2.2, ink);
    } else if (card.state === 'held') {
        for (const dx of [-4, 4]) cv.fillRect(cx + dx - 1.5, cy - 14, 3, 10, ink);
    }
    const x = 50, width = w - x - 6;
    const time = card.seconds == null ? '' : clock(card.seconds);
    const line = (text, base, colour) => text && art.line(cv, text, x, base, width, art.road, colour);
    if (time) {
        line(time, 38, CONTENT);
        line(card.label, 66, SECONDARY);
    } else line(card.label, 46, CONTENT);
    return cv;
}

let panelCache;
function panelImage(art, plan) {
    const key = JSON.stringify(plan.panel) + '|' + plan.bendAlpha + '|' + plan.entry + '|' + plan.inset;
    if (!panelCache || panelCache.key !== key || panelCache.art !== art) {
        let part = new Canvas(plan.inset, SOLO.h);
        if (plan.panel.kind === 'call') {
            part = callCard(art, plan.panel, plan.inset, SOLO.h);
        } else if (plan.panel.kind === 'curve') {
            const p = plan.panel;
            drawBend(part, p.side, plan.bendAlpha, p.then, p.tightness, p.warning, art);
            // Inside the bend: the chevrons alone, no distance.
            if (!p.inside && !art.distance(part, p.dist, p.unit, 0, 69, part.w, true))
                art.compact(part, p.dist + ' ' + p.unit, 2, 68, part.w-4, .94, [255,255,255,255]);
        } else if (plan.panel.kind === 'passive') {
            const p = plan.panel;
            // Keep the junction distinct from the main turn. A passive
            // event has no reliable travel direction or crossing geometry.
            if (art.distance(part, p.dist, p.unit, 0, 64, part.w, true)) {
                if (!art.compact(part, p.name, 2, 31, part.w-4, .94, [220,234,255,255]))
                    art.line(part, p.name, 3, 31, part.w-6, art.road, [220,234,255,255]);
            }
        } else {
            const entry = plan.entry == null ? 1 : plan.entry;
            camera(part, art, plan.panel, part.w, part.h, entry);
            // Keep the distance and inside indicator readable immediately.
            if (entry < 1) for (let i=3; i<part.w*(plan.panel.kind === 'inside' ? 56 : 45)*4; i+=4)
                part.d[i] = Math.round(part.d[i]*(.7+.3*entry));
        }
        // SlopeHud's halo: 52 px behind the chevrons, 80 px behind a panel.
        const bend = plan.panel.kind === 'curve';
        part.d.set(Halo.halo(part.d, part.w, part.h, bend ? Halo.CHEVRONS : Halo.PANEL,
            bend && plan.bendAlpha != null ? plan.bendAlpha : 1));
        panelCache = { key, art, part };
    }
    return panelCache.part;
}

function context(art, plan) {
    // layout() assigns disjoint cells. The client can retain this frame
    // while the following one is being prepared.
    const cv = new Canvas(SOLO.w, SOLO.h);
    if (plan.panel) copyToEmpty(cv, panelImage(art, plan), plan.cameraX);
    if (plan.road) {
        const field = new Canvas(SOLO.w-plan.inset, SOLO.h);
        drawRoad(field,art,plan.road,0);
        copyToEmpty(cv, field, plan.inset);
    }
    return bytes(cv);
}
// The 320 x 44 donor lane buffer is a white coverage mask of 32 px arrows
// (LaneGuidingView). Its content spans rows 5..30; from four lanes up it
// is centred on x=167. Keep that point at the strip's CENTRE and
// the native 32 px size while the row fits; a wider row (seven lanes)
// is scaled down to fit. Arrows take rows 1..26. The outer rows always
// stay empty.
//
// SlopeHud's CCP arrow is 19 x 20 px under a 32 px row. The strip cannot
// grow: it already ends at y=203. With the own-lane arrow on (BMW's own
// route), the arrows are drawn at CCP_SCALE, rows 1..19, and the CCP
// arrow takes rows CCP_TOP..29 below a clear row, the same proportion.
const DONOR = { w: 320, h: 44, cx: 167, top: 5, rows: 26 };
const CENTRE = 110, CCP_SCALE = .7, CCP_TOP = 21, CCP_H = 9;
// The strip's mapping for a donor buffer: scale and the extent it needs.
function placement(source) {
    let lo = DONOR.w, hi = -1;
    for (let y = DONOR.top; y < DONOR.top + DONOR.rows; ++y) for (let x = 0; x < DONOR.w; ++x)
        if (source[(y * DONOR.w + x) * 4 + 3]) { if (x < lo) lo = x; if (x > hi) hi = x; }
    if (hi < 0) return { scale: 1 };
    const left = DONOR.cx - lo, right = hi + 1 - DONOR.cx;
    return { scale: Math.min(1, left > 0 ? (CENTRE - 1) / left : 1, right > 0 ? (ROW.w - 1 - CENTRE) / right : 1) };
}
const toStrip = (x, scale) => CENTRE + (x - DONOR.cx) * scale;
// lanes.ccp: the car's lane (full-row index); lanes.ccpRoom: keep room for
// it while it is unknown, so the arrows do not change size when it comes.
// frame: the arrow's place and opacity now (ccp030.js); none: at rest.
function laneStrip(art, lanes, frame) {
    const source = art.lanes(lanes);
    if (!source) return null;
    const room = lanes.ccpRoom || lanes.ccp != null;
    const scale = Math.min(placement(source).scale, room ? CCP_SCALE : 1);
    const out = resample(source, scale);
    if (lanes.ccp == null && lanes.bar == null && !lanes.next) return out;
    // Extras draw at the strip's own pitch, after the arrows.
    const g = laneGeometry(lanes);
    const at = (i) => toStrip(g.first + i * g.step, scale);
    let right = at(g.count - 1) + 16 * scale;
    const canvas = new Canvas(0, 0);
    canvas.w = ROW.w; canvas.h = ROW.h; canvas.d = out;
    const bottom = 1 + Math.ceil(DONOR.rows * scale);
    // SlopeHudDiApp CcpArrow: a blue fill with a light outline, from the
    // car's own lane to the target lane. Shown only inside the window.
    const own = lanes.ccp == null ? -1 : lanes.ccp - g.from;
    if (own >= 0 && own < g.count) {
        const aim = ccpTarget(lanes);
        const f = frame || { pos: aim === null ? lanes.ccp : aim, alpha: 1 };
        const w = f.pos - g.from;
        if (w >= 0 && w <= g.count - 1) ccpArrow(canvas, at(w), f.alpha);
    }
    // LaneGuidingView Bargraph: a narrow bar right of the lanes whose
    // active part drains towards the junction.
    if (lanes.bar != null && right + 7 <= ROW.w) {
        const x = Math.round(right + 3), top = 2, fill = Math.round((bottom - top) * lanes.bar);
        canvas.fillRect(x, top, 3, bottom - top, BAR_TRACK);
        if (fill > 0) canvas.fillRect(x, bottom - fill, 3, fill, BAR_FILL);
        right = x + 3;
    }
    // The following junction, at half this strip's scale, only when it
    // fits beside the first row. Never squeeze the first row.
    const next = lanes.next && secondRow(art, lanes.next, scale / 2);
    if (next && right + 9 + next.w <= ROW.w - 1) {
        const x = Math.round(right + 5), y = Math.round(1 + (bottom - 1 - next.h) / 2);
        canvas.fillRect(x, 4, 1, bottom - 6, [156, 190, 235, 112]);
        for (let j = 0; j < next.h; ++j) for (let i = 0; i < next.w; ++i) {
            const a = next.d[j * next.w + i];
            if (a) canvas._blend(x + 4 + i, y + j, SECONDARY, a / 255);
        }
    }
    return out;
}
// A navigation cursor pointing ahead: a notched arrowhead, the outline
// drawn first and the fill inset by a pixel.
function ccpArrow(cv, x, alpha) {
    const cx = Math.floor(x) + .5;
    const top = CCP_TOP + .9, bottom = CCP_TOP + CCP_H - .6, half = 5.5, notch = 2.5, flat = .8;
    const shape = (d) => [[[cx, top + d], [cx + flat, top + d], [cx + half - d, bottom - d * .6], [cx, bottom - notch - d * .3]],
        [[cx - flat, top + d], [cx, top + d], [cx, bottom - notch - d * .3], [cx - half + d, bottom - d * .6]]];
    const a = (c) => c.slice(0, 3).concat(Math.round(c[3] * alpha));
    for (const t of shape(0)) cv.convex(t, a(CCP_OUTLINE));
    for (const t of shape(.7)) cv.convex(t, a(CCP));
}
// G65 tokens laneGuidingCcpFill / CcpOutline and the first row's bargraph.
const CCP = token('contentcolors_navigation_laneguiding_ccpfill'),
    CCP_OUTLINE = token('contentcolors_navigation_laneguiding_ccpoutline');
const BAR_TRACK = token('contentcolors_navigation_laneguiding_bargraphfirstrowinactive'),
    BAR_FILL = token('contentcolors_navigation_laneguiding_bargraphfirstrowactive');
// Area-filter the donor content rows into the strip, with their colours
// (the lane tokens: recommended and not recommended).
function resample(source, scale) {
    const out = Buffer.alloc(ROW.w * ROW.h * 4);
    if (scale === 1) {
        // Native size: a straight copy of the coverage.
        const dx = DONOR.cx - CENTRE, dy = DONOR.top - 1;
        for (let y = 1; y < 1 + DONOR.rows; ++y) for (let x = 1; x < ROW.w - 1; ++x) {
            const sx = x + dx;
            if (sx < 0 || sx >= DONOR.w) continue;
            const i = ((y + dy) * DONOR.w + sx) * 4, alpha = source[i + 3];
            if (!alpha) continue;
            const j = (y * ROW.w + x) * 4;
            out[j] = source[i]; out[j + 1] = source[i + 1]; out[j + 2] = source[i + 2];
            out[j + 3] = alpha;
        }
        return out;
    }
    const h = Math.ceil(DONOR.rows * scale);
    for (let y = 1; y <= h; ++y) {
        const sy0 = DONOR.top + (y - 1) / scale, sy1 = Math.min(DONOR.top + DONOR.rows, DONOR.top + y / scale);
        for (let x = 1; x < ROW.w - 1; ++x) {
            const sx0 = DONOR.cx + (x - CENTRE) / scale, sx1 = DONOR.cx + (x + 1 - CENTRE) / scale;
            let sum = 0, area = 0, r = 0, g = 0, b = 0;
            for (let v = Math.floor(sy0); v < sy1; ++v) {
                const wy = Math.min(sy1, v + 1) - Math.max(sy0, v);
                for (let u = Math.floor(sx0); u < sx1; ++u) {
                    const wx = Math.min(sx1, u + 1) - Math.max(sx0, u);
                    if (u >= 0 && u < DONOR.w) {
                        const i = (v * DONOR.w + u) * 4, k = source[i + 3] * wx * wy;
                        sum += k; r += source[i] * k; g += source[i + 1] * k; b += source[i + 2] * k;
                    }
                    area += wx * wy;
                }
            }
            const alpha = Math.round(sum / area);
            if (!alpha) continue;
            const j = (y * ROW.w + x) * 4;
            out[j] = Math.round(r / sum); out[j + 1] = Math.round(g / sum); out[j + 2] = Math.round(b / sum);
            out[j + 3] = alpha;
        }
    }
    return out;
}
// Second row: the next junction's donor buffer at `scale`, cropped to its
// lanes. Coverage only, tinted like the companion arrow.
function secondRow(art, lanes, scale) {
    const source = art.lanes(Object.assign({}, lanes, { next: null }));
    if (!source) return null;
    const g = laneGeometry(lanes);
    const x0 = Math.max(0, g.first - 18), x1 = Math.min(DONOR.w, g.first + (g.count - 1) * g.step + 18);
    const w = Math.floor((x1 - x0) * scale), h = Math.ceil(DONOR.rows * scale), d = new Uint8Array(w * h);
    for (let y = 0; y < h; ++y) for (let x = 0; x < w; ++x) {
        let sum = 0, n = 0;
        for (let v = Math.floor(DONOR.top + y / scale); v < Math.min(DONOR.top + DONOR.rows, DONOR.top + (y + 1) / scale); ++v)
            for (let u = Math.floor(x0 + x / scale); u < Math.min(x1, x0 + (x + 1) / scale); ++u) {
                sum += source[(v * DONOR.w + u) * 4 + 3]; n++;
            }
        d[y * w + x] = n ? Math.round(sum / n) : 0;
    }
    return { w, h, d };
}
// Drop the optional parts of a lane row that are switched off. The
// result keys the strip, so a disabled element never redraws it.
// on.room: BMW's own route with the own-lane arrow on, so the strip keeps
// the arrow's room before the car's lane is known.
function laneView(lanes, on) {
    const room = !!(on.ccp && on.room);
    if ((on.bar || lanes.bar == null) && (on.next || !lanes.next) && (on.ccp || lanes.ccp == null) && !room) return lanes;
    const out = Object.assign({}, lanes);
    if (!on.bar) delete out.bar;
    if (!on.next) delete out.next;
    if (!on.ccp) delete out.ccp;
    if (room) out.ccpRoom = true;
    return out;
}
module.exports = { TURN, ROW, SOLO, COMPANION, layout, context, callCard, laneStrip, laneView, SQUEEZE_BY, warningTint, bendRaster, smallBend, CCP_TOP, CCP_H, CCP_SCALE };
