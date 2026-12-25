// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Visual parity of our 3D scene with reference captures of the G65 scene.
//
// Each reference state is a JSON of logic inputs and vertex-buffer rows
// (the G65 scene's interface: camera crane values, road rows, rabbits,
// guiding, LSA, ALC). This module maps those inputs onto OUR scene's
// inputs, renders our scene with the offline WebGL2 preview at the HUD
// frame (800x240), and compares it with the reference PNG.
//
//   node tools/parity3d.js <reference dir> [out dir]
//
// prints per-state metrics and, with an out dir, writes ours and a
// side-by-side (ours | reference) picture for each state and control.
//
//   node tools/parity3d.js <reference dir> --targets test/parity3d/targets.json
//
// writes the numbers test/scene3d_parity.js checks without the pictures.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Scene3D } = require('../package/javascript/scene3d/scene');
const spline = require('../package/javascript/scene3d/spline');
const { SceneTypes } = require('../package/javascript/scene3d/scenetype');
const tokens = require('../package/javascript/scene3d/tokens');
const { recorder, render, png } = require('./preview3d');
const FRAME = require('../package/javascript/frame030').G65_FRAME;

const rad = Math.PI / 180;
const DASH = { 1: 'DASHED', 2: 'SOLID' };

// A PNG (8-bit RGB or RGBA, not interlaced) as RGBA.
function readPng(file) {
    const b = fs.readFileSync(file);
    const w = b.readUInt32BE(16), h = b.readUInt32BE(20), ct = b[25];
    if (b[24] !== 8 || (ct !== 2 && ct !== 6) || b[28]) throw new Error(file + ': only 8-bit RGB(A)');
    const ch = ct === 6 ? 4 : 3, stride = w * ch;
    const idat = [];
    for (let o = 8; o < b.length;) {
        const len = b.readUInt32BE(o), type = b.toString('ascii', o + 4, o + 8);
        if (type === 'IDAT') idat.push(b.slice(o + 8, o + 8 + len));
        o += 12 + len;
    }
    const raw = zlib.inflateSync(Buffer.concat(idat)), px = Buffer.alloc(stride * h);
    for (let y = 0; y < h; ++y) {
        const f = raw[y * (stride + 1)], src = raw.slice(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        for (let x = 0; x < stride; ++x) {
            const a = x >= ch ? px[y * stride + x - ch] : 0, up = y ? px[(y - 1) * stride + x] : 0;
            const c = x >= ch && y ? px[(y - 1) * stride + x - ch] : 0;
            let v = src[x];
            if (f === 1) v += a;
            else if (f === 2) v += up;
            else if (f === 3) v += (a + up) >> 1;
            else if (f === 4) {
                const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
                v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
            }
            px[y * stride + x] = v & 255;
        }
    }
    const rgba = Buffer.alloc(w * h * 4, 255);
    for (let i = 0; i < w * h; ++i) for (let k = 0; k < 3; ++k) rgba[i * 4 + k] = px[i * ch + k];
    return { w, h, rgba };
}

// The reference's rows as our road model (road.js, SAND: x forward,
// y left): one cubic piece a row from CP0..CP3, scene (X, Z) → SAND (-X, Z).
function roadModel(buf) {
    const rows = (name) => [0, 1, 2, 3].map((k) => buf[name + k]);
    const sand = (p) => [-p[0], p[2]];
    const piece = (cps, i) => cps.map((r) => sand(r[i]));
    const L = rows('VertexBuffer_RoadSegments_Lane_b_CP_Left'), R = rows('VertexBuffer_RoadSegments_Lane_b_CP_Right');
    const lanes = [];
    for (let i = 0; i < L[0].length; ++i) lanes.push({ left: [piece(L, i)], right: [piece(R, i)] });
    const M = rows('VertexBuffer_RoadSegments_Markings_b_CP'), types = buf.VertexBuffer_RoadSegments_Markings_b_Dash_Type;
    const widths = buf.VertexBuffer_RoadSegments_Markings_b_Dash_Width, offsets = buf.VertexBuffer_RoadSegments_Markings_b_Dash_Offset;
    // Our rows' width is scaled by the camera's lane boundary width
    // (u_wscale, DEFAULT inner 0.8, outer 0.9); the reference row is the
    // width drawn.
    const boundaries = M[0].map((_, i) => {
        const outer = i === 0 || i === M[0].length - 1;
        return { pieces: [piece(M, i)], type: DASH[types[i]] || 'UNKNOWN', outer, width: widths[i] / (outer ? 0.9 : 0.8), offset: offsets[i] };
    });
    // The ego lane's centre (for the mask and the highlight).
    const mid = Math.floor(L[0].length / 2);
    const centre = [piece(L, mid).map((p, k) => [p[0], (p[1] + piece(R, mid)[k][1]) / 2])];
    return { lanes, boundaries, centre, fading: 'dynamic' };
}
// The reference's crane values as our camera (L, d + tau, beta, eta).
function cameraOf(inp) {
    return [inp['CAM_CRANE_RIG.CraneGimbal.Distance'], -inp['CAM_CRANE_RIG.CraneGimbal.Origin'][0],
        inp['CAM_CRANE_RIG.CraneGimbal.Pitch'] * rad, inp['CAM_CRANE_RIG.Frustum.HorizontalFOV'] * rad / 2];
}
const NOLAT = { left: 'INACTIVE', right: 'INACTIVE', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' };

// Our scene from one reference state's inputs; the recorded ops.
function scene(ref, opts) {
    // The captures have the scene file's own colours, no theme's.
    tokens.fromFile(true);
    try { return sceneOps(ref, opts); } finally { tokens.fromFile(false); }
}
function sceneOps(ref, opts) {
    const inp = ref.inputs, buf = ref.buffers;
    const c = recorder(() => 0);
    const sc = new Scene3D(c, { info() {}, warn() {} });
    const cam = cameraOf(inp);
    const preview = inp['CAM_CRANE_RIG.CraneGimbal.Distance'] > 100;
    sc.state.camState = preview ? 'PREVIEW' : 'DEFAULT';
    sc.camera([[0].concat(cam)]);
    sc.build();
    // A dynamic scene at full brightness, as the reference's defaults.
    const st = new SceneTypes().update({ roadVisible: true, living: false, dynamicActive: true, adas: true,
        laneLayer: false, lateralWarning: false, guidance: false, mppOnRoute: true }, 0);
    sc.sceneType(Object.assign({}, st, { ms: 0, mask: 'NO_MASK' }), 0);
    if (opts && opts.vignette === false) sc.vignette(0);
    if (opts && opts.screenMask === false) sc.screenMask(false);
    sc.road(roadModel(buf));
    sc.pose([0, 0, 0], 0);
    const lsa = inp['LSA_Lines.CommonSettings.Visibility'];
    const lateral = lsa ? { left: 'ACTIVE', right: 'ACTIVE', nextLeft: 'INACTIVE', nextRight: 'INACTIVE' } : NOLAT;
    // The camera state the reference was set to (its crane values are the
    // state's own): our state machine asked for it, settled by render time.
    sc.cameraInput({ guidance: preview ? { mode: 'PREVIEW_CAM', remaining: 500, uid: 1 } : null, projected: false,
        scene: 'DYNAMIC', laneLayer: false, joyRoadbook: false, living: false }, 0, 0);
    // ManualDrive.PitchAngle is the scene default (0) in the references.
    sc.icon.update({ keepDistance: 'OFF', lateral, accActive: false, yawRate: 0, steering: 0, warningLevel: 0,
        pitch: inp['IconicElement.ManualDrive.PitchAngle'] || 0 }, 0);
    if (inp['Rabbits.Rabbit.1.RabbitObject.Vehicle_ID']) {
        sc.rabbits.update([{ x: -inp['Rabbits.Rabbit.1.RabbitObject.PositionX'], y: inp['Rabbits.Rabbit.1.RabbitObject.PositionZ'],
            lane: 'EGO', classification: 'CAR_WITHOUT_TRAILER', state: 'ACTIVE', ends: 2 }, null, null, null], 'DYNAMIC', 0);
    }
    if (inp['Guiding.CommonSettings.Visibility']) {
        const X = (k) => buf['VertexBuffer_Guiding_b_CP' + k + '_PositionX'], Z = (k) => buf['VertexBuffer_Guiding_b_CP' + k + '_PositionZ'];
        const pieces = X(0).map((_, i) => [0, 1, 2, 3].map((k) => [-X(k)[i], Z(k)[i]]));
        const p = inp['ManeuverPoints.ManeuverPoints.1.PointPosition'];
        sc.ribbon.update({ visible: true, pieces, lengths: buf.VertexBuffer_Guiding_b_Length, route: { short: false, final: null, secondaryStart: null },
            laneChange: false, points: p ? [-p[0]] : [], ms: 0 }, 0);
    }
    if (lsa) {
        const tip = [inp['ALC_Arrow.Arrow.Tip.PositionX'], inp['ALC_Arrow.Arrow.Tip.PositionZ']];
        sc.lateral.update({ lateral, style: 'NORMAL', lcw: 'NONE', emergency: 'NONE',
            laneChange: tip[1] > 0 ? 'ACTIVE_LEFT' : 'ACTIVE_RIGHT', alg: 'OFF', scene: 'DYNAMIC', mask: 'NO_MASK', path: null,
            tip: [inp['ALC_Arrow.Arrow.Tip.PositionX'], inp['ALC_Arrow.Arrow.Tip.PositionZ']],
            tail: [inp['ALC_Arrow.Arrow.Tail.PositionX'], inp['ALC_Arrow.Arrow.Tail.PositionZ']],
            lsa: { length: inp['LSA_Lines.LSA.Left.TotalLength'], offset: Math.abs(inp['LSA_Lines.LSA.Left.Position'][2]) } }, 0);
        // The road's step back behind the big arrow is the app's, not in
        // the scene file the captures were made from.
        sc.bigArrow(false, 0);
    }
    sc.tick(10000);
    return c.ops;
}
// The HUD frame of a rendered 800x480 target.
function frameOf(r) {
    const out = Buffer.alloc(FRAME.w * FRAME.h * 4);
    for (let y = 0; y < FRAME.h; ++y) r.rgba.copy(out, y * FRAME.w * 4, ((y + FRAME.y) * r.w + FRAME.x) * 4, ((y + FRAME.y) * r.w + FRAME.x + FRAME.w) * 4);
    return { w: FRAME.w, h: FRAME.h, rgba: out };
}
// Metrics of ours against the reference: mean absolute error (0-255, of
// the pixels either shows as content), the share of those over a
// threshold, and each one's bbox of non-black pixels. The black surround
// is not content, so it is not counted.
const LIT = 6, OVER = 24;
function metrics(a, b) {
    const box = (img) => {
        let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
        for (let y = 0; y < img.h; ++y) for (let x = 0; x < img.w; ++x) {
            const i = (y * img.w + x) * 4;
            if (Math.max(img.rgba[i], img.rgba[i + 1], img.rgba[i + 2]) > LIT) {
                x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
            }
        }
        return x1 < 0 ? null : [x0, y0, x1, y1];
    };
    let n = 0, sum = 0, over = 0;
    for (let i = 0; i < a.rgba.length; i += 4) {
        const la = Math.max(a.rgba[i], a.rgba[i + 1], a.rgba[i + 2]), lb = Math.max(b.rgba[i], b.rgba[i + 1], b.rgba[i + 2]);
        if (la <= LIT && lb <= LIT) continue;
        const d = (Math.abs(a.rgba[i] - b.rgba[i]) + Math.abs(a.rgba[i + 1] - b.rgba[i + 1]) + Math.abs(a.rgba[i + 2] - b.rgba[i + 2])) / 3;
        n++;
        sum += d;
        if (d > OVER) over++;
    }
    return { mae: n ? sum / n : 0, over: n ? over / n : 0, pixels: n, ours: box(a), ref: box(b) };
}
function sideBySide(a, b) {
    const w = a.w * 2 + 8, out = Buffer.alloc(w * a.h * 4);
    for (let y = 0; y < a.h; ++y) {
        a.rgba.copy(out, y * w * 4, y * a.w * 4, (y + 1) * a.w * 4);
        b.rgba.copy(out, (y * w + a.w + 8) * 4, y * b.w * 4, (y + 1) * b.w * 4);
        for (let x = a.w; x < a.w + 8; ++x) out.fill(255, (y * w + x) * 4, (y * w + x) * 4 + 4);
    }
    return { w, h: a.h, rgba: out };
}
// Renders state n (1..5, or a control name with its options) from dir.
function run(dir, n, opts) {
    const ref = JSON.parse(fs.readFileSync(path.join(dir, n + '.json'), 'utf8'));
    const r = render(scene(ref, opts), 10000);
    if (r.errors.length) throw new Error('state ' + n + ': ' + r.errors.join('\n'));
    return frameOf(r);
}
const STATES = ['1', '2', '3', '4', '5'];
// Controls: state 2 with one stage off (reference controls/<name>.png).
const CONTROLS = { novig: { vignette: false }, noedge: { screenMask: false } };
// Pixels that differ between two pictures.
function changed(a, b) {
    let n = 0;
    for (let i = 0; i < a.rgba.length; i += 4) if (a.rgba[i] !== b.rgba[i] || a.rgba[i + 1] !== b.rgba[i + 1] || a.rgba[i + 2] !== b.rgba[i + 2]) n++;
    return n;
}
// A coarse fingerprint: the mean RGB of each TILE x TILE square.
const TILE = 40;
function tiles(img) {
    const out = [];
    for (let ty = 0; ty < img.h / TILE; ++ty) for (let tx = 0; tx < img.w / TILE; ++tx) {
        const sum = [0, 0, 0];
        for (let y = ty * TILE; y < (ty + 1) * TILE; ++y) for (let x = tx * TILE; x < (tx + 1) * TILE; ++x) {
            const i = (y * img.w + x) * 4;
            for (let c = 0; c < 3; ++c) sum[c] += img.rgba[i + c];
        }
        out.push(sum.map((v) => Math.round(v / (TILE * TILE))));
    }
    return out;
}
// The largest per-channel difference between two fingerprints.
function tileDiff(a, b) {
    let m = 0;
    a.forEach((t, i) => t.forEach((v, c) => { m = Math.max(m, Math.abs(v - b[i][c])); }));
    return m;
}
// The numbers the parity test holds our scene to, from the reference
// pictures: each state's lit box and fingerprint, and how many pixels
// each control changes.
function targets(dir) {
    const t = { tile: TILE, states: {}, controls: {} };
    for (const n of STATES) {
        const ref = readPng(path.join(dir, n + '.png'));
        t.states[n] = { bbox: metrics(ref, ref).ref, tiles: tiles(ref) };
    }
    const base = readPng(path.join(dir, '2.png'));
    for (const c of Object.keys(CONTROLS)) t.controls[c] = { changed: changed(base, readPng(path.join(dir, 'controls', c + '.png'))) };
    return t;
}
module.exports = { readPng, roadModel, cameraOf, scene, frameOf, metrics, sideBySide, run, changed, tiles, tileDiff, targets,
    STATES, CONTROLS, LIT, OVER };

if (require.main === module) {
    const dir = process.argv[2], out = process.argv[3];
    if (!dir) { console.error('usage: parity3d.js <reference dir> [out dir | --targets <file>]'); process.exit(2); }
    if (out === '--targets') {
        fs.writeFileSync(process.argv[4], JSON.stringify(targets(dir)) + '\n');
        process.exit(0);
    }
    if (out) fs.mkdirSync(out, { recursive: true });
    const write = (name, img) => fs.writeFileSync(path.join(out, name), png(img.w, img.h, img.rgba));
    const ours = {};
    for (const n of STATES) {
        const ref = readPng(path.join(dir, n + '.png'));
        ours[n] = run(dir, n);
        const m = metrics(ours[n], ref);
        console.log(n, 'MAE', m.mae.toFixed(2), 'over', (m.over * 100).toFixed(1) + '%', 'px', m.pixels,
            'bbox ours', JSON.stringify(m.ours), 'ref', JSON.stringify(m.ref), 'tiles', tileDiff(tiles(ours[n]), tiles(ref)));
        if (out) { write(n + '-ours.png', ours[n]); write(n + '-side.png', sideBySide(ours[n], ref)); }
    }
    const base = readPng(path.join(dir, '2.png'));
    for (const c of Object.keys(CONTROLS)) {
        const o = run(dir, '2', CONTROLS[c]), ref = readPng(path.join(dir, 'controls', c + '.png'));
        const m = metrics(o, ref);
        console.log(c, 'changed ours', changed(ours['2'], o), 'ref', changed(base, ref), 'MAE', m.mae.toFixed(2),
            'over', (m.over * 100).toFixed(1) + '%');
        if (out) { write(c + '-ours.png', o); write(c + '-side.png', sideBySide(o, ref)); }
    }
}
