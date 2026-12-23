// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// G65 donor viewport. This module has no socket, display service or vehicle
// input. Only the settings page and the desktop checker use these pixels.
const zlib = require('zlib');
const G65 = require('../package/javascript/g65030');
const palette = require('../package/javascript/tokens030').accents;
const EMERGENCY = ['NoDisplay', 'PreWarning1', 'PreWarning2', 'DisplayEmergencyStop', 'DisplayWarningStop',
    'DisplayWarningStopHor', 'DisplayWarningStandstill', 'DisplayWarningStandstillAdcall'];
const ASSIST = { Cruise: 'acc', Dynamic: 'dcc', Limit: 'limiter', CruiseSpeed: 'acc-speed', CruiseChina: 'acc-china' };
const sq = (n) => Number.isInteger(n) && n >= 0 && n <= 999;
const byte = (n) => n & 255;
const cache = new Map();

function load(name, count) {
    if (!cache.has(name)) {
        const table = require('./glass.json');
        if (!Object.prototype.hasOwnProperty.call(table, name)) throw new Error('Missing artwork ' + name);
        const data = zlib.inflateSync(Buffer.from(table[name], 'base64'));
        if (data.length !== count) throw new Error('Wrong mask size ' + name);
        cache.set(name, data);
    }
    return cache.get(name);
}

// Keep the integer coverage and rounding of the 800x240 reference compositor.
function viewport(input, source) {
    const s = Object.assign({ accent: 'personal01', severity: 'NoDisplay', assist: 'Hidden', coach: 'Hidden', sign: 'None' }, input);
    if (!s.verified || !s.fresh || !Object.prototype.hasOwnProperty.call(palette, s.accent) ||
        EMERGENCY.indexOf(s.severity) < 0 || !['None', 'PrimaryECE', 'SecondaryECE'].includes(s.sign) ||
        !['Hidden', 'Active', 'Confirmed'].includes(s.coach)) return null;
    if (s.showSpeed && !sq(s.indicated)) return null;
    if (s.sign !== 'None' && (!s.showSpeed || !sq(s.signValue) || !s.signValue)) return null;
    if (s.assist !== 'Hidden' && (!s.showSpeed || s.sign === 'PrimaryECE' || !sq(s.target) ||
        !Object.prototype.hasOwnProperty.call(ASSIST, s.assist))) return null;
    if (s.coach !== 'Hidden' && s.sign === 'None') return null;
    const frame = Buffer.alloc(800 * 240 * 4);
    const get = source || load;
    const blend = (pos, r, g, b, a) => {
        if (!a) return;
        const bg = Math.floor((frame[pos + 3] * (255 - a) + 127) / 255), sum = a + bg, half = sum >> 1;
        frame[pos] = Math.floor((a * r + bg * frame[pos] + half) / sum);
        frame[pos + 1] = Math.floor((a * g + bg * frame[pos + 1] + half) / sum);
        frame[pos + 2] = Math.floor((a * b + bg * frame[pos + 2] + half) / sum);
        frame[pos + 3] = sum;
    };
    const mask = (name, col, columns, w, h, x, y, color) => {
        const data = get(name, columns * w * h);
        const r = byte(color >> 16), g = byte(color >> 8), b = byte(color);
        for (let j = 0; j < h; ++j) for (let i = 0; i < w; ++i)
            blend(4 * ((y + j) * 800 + x + i), r, g, b, data[(j * columns + col) * w + i]);
    };
    const insert = (data, w, h, x, y, green) => {
        if (!Buffer.isBuffer(data) || data.length !== w * h * 4) throw new Error('Invalid RGBA');
        let p = 0;
        for (let j = 0; j < h; ++j) for (let i = 0; i < w; ++i, p += 4) {
            if (data[p + 3] && y + j < 240) blend(4 * ((y + j) * 800 + x + i), green ? 23 : data[p], green ? 242 : data[p + 1],
                green ? 18 : data[p + 2], data[p + 3]);
        }
    };
    const number = (n, cx, limit) => {
        const digits = String(n), w = limit ? 11 : 38, x = cx - Math.floor(w * digits.length / 2);
        for (let i = 0; i < digits.length; ++i) mask(limit ? 'sli_digits' : 'speed_digits', +digits[i], 10, w,
            limit ? 20 : 42, x + i * w, limit ? 205 : 193, limit ? 0 : 0xffffff);
    };
    const center = s.sign === 'PrimaryECE' ? 312 : 213;
    if (s.showSpeed) {
        mask('dock', 0, 1, 800, 50, 0, 190, parseInt(palette[s.accent].slice(1), 16));
        number(s.indicated, 400, false);
        mask('units', s.miles ? 1 : 0, 2, 44, 24, 462, 203, 0xffffff);
        if (s.sign !== 'None') {
            insert(get('ece', 46 * 46 * 4), 46, 46, center - 23, 192);
            number(s.signValue, center, true);
        }
    }
    if (s.assist !== 'Hidden') {
        const digits = String(s.target), pitch = digits.length === 3 ? 23 : 27;
        let x = 341 - digits.length * pitch;
        insert(get(ASSIST[s.assist], 4096), 32, 32, x - 35, 197, true);
        for (const ch of digits) {
            insert(get((pitch === 23 ? 'w' : 'v') + ch, pitch * 34 * 4), pitch, 34, x, 198, true);
            x += pitch;
        }
    }
    if (s.coach !== 'Hidden') insert(get(s.coach === 'Active' ? 'pedal' : 'confirm', 54 * 40 * 4), 54, 40, center - 27, 148);
    if (s.marker) {
        const idle = get('idle', 800 * 72 * 4);
        insert(s.showSpeed ? idle.slice(0, 800 * 36 * 4) : idle, 800, s.showSpeed ? 36 : 72, 0, 154);
    }
    if (s.maneuver) {
        // The G65 panels and lane row at their own place in the G65 frame
        // (the own-lane arrow below 240 is cut off).
        const T = G65.TURN, R = G65.ROW, F = G65.G65_FRAME, n = T.w * T.h * 4;
        insert(s.maneuver.slice(0, n), T.w, T.h, T.x - F.x, T.y - F.y);
        insert(s.maneuver.slice(n), R.w, R.h, R.x - F.x, R.y - F.y);
    }
    if (s.severity !== 'NoDisplay' && s.severity !== 'DisplayEmergencyStop') {
        insert(get('warning-mask', 800 * 240 * 4), 800, 240, 0, 0);
        insert(get('heart', 80 * 80 * 4), 80, 80, 360, 0);
    }
    return frame;
}

// Only for a locally owned, full surface. No last-good warning or stale
// speed is cached. The caller must pass the owner's *current* base frame.
function present(input, now, ownerFrame, source) {
    if (!Buffer.isBuffer(ownerFrame) || ownerFrame.length !== 800 * 480 * 4) throw new Error('Full owner frame required');
    if (!input || !Number.isFinite(now) || !Number.isFinite(input.stamp) || now < input.stamp ||
        now - input.stamp >= 2500 || input.withdraw) return ownerFrame;
    try {
        const view = viewport(input, source);
        if (!view) return ownerFrame;
        const plane = Buffer.alloc(ownerFrame.length);
        for (let y = 0; y < 240; y++) view.copy(plane, (359 - y) * 3200, y * 3200, (y + 1) * 3200);
        return plane;
    } catch (e) { return ownerFrame; }
}

module.exports = { viewport, present, EMERGENCY, ASSIST, load };
