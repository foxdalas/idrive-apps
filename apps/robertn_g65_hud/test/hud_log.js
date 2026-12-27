// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const { valid, snapshot, readEvents, graphic } = require('../package/javascript/hud_log');
const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'g65-log-'));
const file = path.join(dir, 'hud.log');
const day = '2026-01-03T', prefix = 'T10:01:00.001Z HUD 0.1.4 ';
try {
    assert.deepStrictEqual(snapshot(readEvents(file)).rows, ['No HUD events yet']);
    fs.writeFileSync(file + '.1', '2026-01-02' + prefix + 'marker.shown\n2026-01-03' + prefix + 'mode.turn\n');
    fs.writeFileSync(file, '2026-01-03' + prefix + 'turn.shown\n' +
        day + '10:01:01.001Z SDK_ERROR private name\n' +
        ['turn.shown Street', 'turn.shown.extra', 'mode.private', 'constructor', 'lanes.shown']
            .map((s) => '2026-01-03' + prefix + s).join('\n'));
    const events = readEvents(file);
    assert.deepStrictEqual(events.map((e) => e.event), ['marker.shown', 'mode.turn', 'turn.shown', 'lanes.shown']);
    const late = '2026-01-03T10:01:02.001Z HUD 0.1.4 turn.removed\n';
    assert.deepStrictEqual(readEvents(file, '2026-01-03' + prefix + 'lanes.shown\n' + late).map((e) => e.event),
        ['marker.shown', 'mode.turn', 'turn.shown', 'lanes.shown', 'turn.removed'], 'a line not yet written, none twice');
    const current = snapshot(events);
    assert.deepStrictEqual(current.rows, ['10:01:00  lanes shown', '10:01:00  turn shown', '10:01:00  mode turn']);
    assert.strictEqual(current.text, ['G65 HUD 0.1.4  2026-01-03 UTC'].concat(current.rows).join('\n'));
    assert(!valid('layer.shown') && !valid('lanes.private') && valid('road.expired'));
    assert(['built', 'shown', 'lapsed', 'answered', 'dropped', 'refused', 'error'].every((n) => valid('scene.' + n)) && !valid('scene.private'));
    assert(['none', 'words-1', 'words-more', 'fits', 'cut'].every((n) => valid('street.' + n)) && !valid('street.Bernstrasse'));
    const long = snapshot(Array(100).fill(Object.assign({}, events[2], { event: 'renderer.disconnected' })));
    assert.strictEqual(long.rows.length, 8);
    const png = graphic(long.text);
    assert.strictEqual(png.readUInt32BE(16), 957);
    assert.strictEqual(png.readUInt32BE(20), 639);
    console.log('PASS offline HUD log, filtered rotation, UTC boundary, bounded QR with no route data');
} finally {
    fs.unlinkSync(file);
    fs.unlinkSync(file + '.1');
    fs.rmdirSync(dir);
}
