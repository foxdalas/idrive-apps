// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// What the car's display needs of our messages (the drives of 24 and 25
// Dec 2026, on which the lane lines, the ribbon, the ACC carpet and the
// icon never showed): array uniforms whole, no animation that never moves,
// one animation number for each part's uniform, and every value left as
// the uniform's own once its animation is over.
const assert = require('assert');
const { Adapter } = require('../package/javascript/scene3d/adapter');
const { Scene3D } = require('../package/javascript/scene3d/scene');
const camera = require('../package/javascript/scene3d/camera');
const preview = require('../tools/preview3d');
const scenes = require('../tools/preview3d-scenes');

const STATE = require('../package/javascript/scene3d/pack').open().element('Mesh_BoundaryMarkings').state;
const VS = 'uniform vec4 u_rows[3];\nuniform float u_op;\nuniform vec4 u_v;\nvoid main() {}\n';
function layer(clock) {
    const c = preview.recorder(clock || (() => 0)), a = new Adapter(c, { info() {}, warn() {} }), l = a.mesh({ z: 1 });
    for (const no of [1, 2]) a.part(l, no, { vs: VS, fs: 'void main() {}\n', state: STATE, use: { Position: 'xyz' } });
    const from = c.ops.length;
    return { c, a, l, sent: () => c.ops.slice(from).map((e) => e.o) };
}
// An array goes whole, zeros after the rows in use.
{
    const { a, l, sent } = layer();
    a.uniform(l, 1, 'u_rows', 'vec4', [1, 2, 3, 4]);
    assert.strictEqual(sent()[0].v, '1 2 3 4 0 0 0 0 0 0 0 0');
    a.uniform(l, 1, 'u_rows', 'vec4', new Array(16).fill(1));
    assert.strictEqual(sent()[1].v.split(' ').length, 12, 'never longer either');
}
// Another mesh for a part soon after one waits: the renderer takes one a
// second, counted as they arrive. In the order of a frame, the mesh before
// the tick and later than its start, and before any tick at all.
for (const start of [0, 12050, 12500]) for (const wait of [50, 150, 900]) {
    let now = start;
    const { a, l, c } = layer(() => now), body = require('../package/javascript/scene3d/pack').open().mesh('ACC_Target');
    if (start) a.tick(12000);
    for (now = start; now <= start + 4000; now += 50) {
        if (now === start || now === start + wait) a.geometry(l, 1, body);
        a.tick(now - 20);
    }
    const sent = c.ops.filter((e) => e.bin === 0x4d).map((e) => e.t - start);
    assert.deepStrictEqual(sent, [0, 1500], 'after ' + wait + ' ms: ' + sent);
}
// Two parts' animations play at once; each rests as the uniform's own value.
{
    const { a, l, sent } = layer();
    a.animateUniform(l, 1, 'u_op', [[0, 0], [500, 1]]);
    a.animateUniform(l, 2, 'u_op', [[0, 0], [500, 1]]);
    a.animateUniform(l, 1, 'u_v', [[0, 0, 0, 0, 0], [900, 1, 1, 1, 1]]);
    assert.strictEqual(new Set(sent().map((o) => o.anim)).size, 3, 'a number each');
    a.tick(1000);
    a.tick(1500);
    assert.strictEqual(sent().length, 3, 'still playing');
    a.tick(1900);
    assert.deepStrictEqual(sent().slice(3).map((o) => [o.op, o.part || o.anim, o.v]),
        [['uniform', 1, '1'], ['stop', 1, undefined], ['uniform', 2, '1'], ['stop', 2, undefined]]);
    a.tick(5000);
    const n = sent().length;
    a.tick(9000);
    assert.strictEqual(sent().length, n, 'nothing more once at rest');
    // At once: set, not animated, and nothing when it is so already.
    a.animateUniform(l, 1, 'u_op', [[0, 1]]);
    a.animateUniform(l, 1, 'u_op', [[0, 1], [300, 1]]);
    assert.strictEqual(sent().length, n);
    a.animateUniform(l, 1, 'u_op', [[0, 0.5]]);
    assert.deepStrictEqual(sent().slice(n).map((o) => [o.op, o.v]), [['uniform', '0.5']]);
    // Cut while it plays: its value, then the end of the animation.
    a.animateUniform(l, 1, 'u_op', [[0, 0.5], [500, 1]]);
    a.animateUniform(l, 1, 'u_op', [[0, 0]]);
    assert.deepStrictEqual(sent().slice(-2).map((o) => o.op), ['uniform', 'stop']);
    // A blink never rests.
    a.animateUniform(l, 1, 'u_op', [[0, 0], [500, 1], [1000, 0]], 'linear', true);
    const m = sent().length;
    a.tick(10000); a.tick(99999);
    assert.strictEqual(sent().length, m);
}
// A shared value the same.
{
    const { a, sent } = layer();
    const v = a.value('float', [0]);
    a.animate(v, 1, [[0, 0]]);
    a.animate(v, 1, [[0, 0], [200, 1]]);
    a.tick(0); a.tick(600);
    assert.deepStrictEqual(sent().map((o) => [o.op, o.v]), [['value', '0'], ['animate', undefined], ['value', '1'], ['stop', undefined]]);
}
// Every scene, drawn by a display that comes to it only after all of its
// animations are over, looks as on one that played them.
if (preview.chrome()) {
    for (const s of scenes.SCENES) {
        let now = 0;
        const c = preview.recorder(() => now), sc = new Scene3D(c, { info() {}, warn(m) { throw new Error(m); } });
        sc.camera([[0].concat(camera.params(camera.STATES.DEFAULT))]);
        sc.build();
        s.setup(sc, (ms) => { now += ms; });
        for (const end = now + 5000; now < end; now += 100) sc.tick(now);
        const played = preview.render(c.ops, now), late = preview.render(c.ops, now, true);
        assert.deepStrictEqual([played.errors, late.errors], [[], []], s.name);
        assert.ok(played.rgba.equals(late.rgba), s.name + ': the late display differs');
        assert.ok(late.rgba.some((x, i) => i % 4 !== 3 && x > 60), s.name + ': dark');
    }
} else console.log('scene3d_display: no headless Chromium, render check skipped');
console.log('scene3d_display ok');
