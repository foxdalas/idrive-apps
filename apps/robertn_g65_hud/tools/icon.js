// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Transparent launcher icon, with the position symbol of the 030 artwork.
const path = require('path');
const fs = require('fs');
const { Canvas } = require('../package/javascript/kit/canvas');
const { Art030 } = require('../package/javascript/art030');
const c = new Canvas(140, 140);
const marker = new Art030().buf.subarray(8, 8 + 800 * 31 * 4);
const edges = [[9, 94], [20, 45], [26, 34], [34, 30], [65, 27], [75, 27], [106, 30], [114, 34],
    [120, 45], [131, 94], [128, 100], [123, 102], [17, 102], [12, 100], [9, 94]];
for (let i = 0; i < edges.length - 1; ++i) {
    const a = edges[i], b = edges[i + 1];
    c.line(a[0], a[1], b[0], b[1], 3, '#e3edff');
}
for (let x = 0; x < 104; ++x) {
    const t = 1 - Math.abs(x - 51.5) / 52;
    for (let y = -1; y < 15; ++y) {
        const a = Math.round(t * (y < 1 ? 245 : 185 * Math.exp(-y / 5)));
        c.fillRect(x + 18, y + 79, 1, 1, [54, 153, 255, a]);
    }
}
c.blit({ w: 800, h: 31, d: marker }, -330, 43);
fs.writeFileSync(path.resolve(__dirname, '../package/rhmiData/variantGroups/Common/images/robertn_g65_hud_icon.png'), c.png());
