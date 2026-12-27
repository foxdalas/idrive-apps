// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Animation keys for the renderer. The G65 animates with Android's
// AccelerateDecelerate curve, e(t) = 0.5 − 0.5·cos(πt) (scene-spec Part
// F §8); the renderer plays linear keys, so the curve is sampled.
const ease = (t) => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, t)));

// Keys from `from` to `to` (arrays) over ms, eased, `steps` segments.
function eased(from, to, ms, steps) {
    if (!(ms > 0)) return [[0].concat(to)];
    const n = Math.max(1, Math.min(255, steps || Math.ceil(ms / 33)));
    const keys = [];
    for (let i = 0; i <= n; ++i) {
        const e = ease(i / n);
        keys.push([ms * i / n].concat(from.map((x, k) => x + (to[k] - x) * e)));
    }
    return keys;
}
function linear(from, to, ms) {
    return ms > 0 ? [[0].concat(from), [ms].concat(to)] : [[0].concat(to)];
}
// Where an animation made by eased()/linear() is at elapsed ms.
function sample(keys, ms) {
    if (ms <= keys[0][0]) return keys[0].slice(1);
    for (let i = 1; i < keys.length; ++i) {
        if (ms <= keys[i][0]) {
            const a = keys[i - 1], b = keys[i], f = (ms - a[0]) / (b[0] - a[0]);
            return a.slice(1).map((x, k) => x + (b[k + 1] - x) * f);
        }
    }
    return keys[keys.length - 1].slice(1);
}
module.exports = { ease, eased, linear, sample };
