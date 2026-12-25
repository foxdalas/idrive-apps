// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The converted G65 scene package: format, counts, per-blob hashes and
// refusal of damaged packages.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Pack, open, FILE } = require('../package/javascript/scene3d/pack');

const buf = fs.readFileSync(FILE);
const pack = open();
assert.ok(pack.verify());
assert.deepStrictEqual(pack.counts, { meshes: 63, textures: 10, elements: 1520, nodes: 3270, blobs: 292 });

// Template meshes the instanced shaders bend: sizes as in the scene file.
const shape = (name) => { const m = pack.mesh(name); return [m.vertices, m.indices ? m.indices.length : 0]; };
assert.deepStrictEqual(shape('RoadSegments_SubdivPlane_4'), [10, 24]);
assert.deepStrictEqual(shape('RoadSegments_SubdivPlane_BoundaryMarkings'), [15, 48]);
assert.deepStrictEqual(shape('SubdivisionPlane_35'), [74, 216]);
assert.deepStrictEqual(shape('SAB_Sedan'), [5996, 26232]);
assert.deepStrictEqual(shape('O_ALC_Arrow'), [688, 3060]);
assert.deepStrictEqual(Object.keys(pack.mesh('O_ALC_Arrow').attrs).sort(),
    ['Color', 'Position', 'TextureCoordinate', 'TextureCoordinate1', 'TextureCoordinate2']);
// Tangents and bitangents are not shipped: no shader reads them.
for (const name of Object.keys(pack.manifest.meshes))
    assert.ok(!pack.manifest.meshes[name].attrs.Tangent && !pack.manifest.meshes[name].attrs.Bitangent, name);
// Indices fit u16 and stay below the vertex count.
for (const name of Object.keys(pack.manifest.meshes)) {
    const m = pack.mesh(name);
    if (m.indices) assert.ok(m.indices.every((i) => i < m.vertices), name);
}
const tex = pack.texture('T_Vignette_sHUD_Mask01');
assert.deepStrictEqual([tex.w, tex.h, tex.format, tex.wrapU, tex.wrapV], [400, 240, 'r8', 'Mirror', 'Clamp']);
assert.strictEqual(pack.texture('T_Paint_HDR').format, 'rgb8');
// Source resources are traceable: index and SHA-256 of the decoded payload.
const sedan = pack.manifest.meshes.SAB_Sedan;
assert.ok(Number.isInteger(sedan.attrs.Position.source) && /^[0-9a-f]{64}$/.test(sedan.attrs.Position.sourceSha));
// Scene data: render states and uniform defaults of the elements.
const lanes = pack.element('PIVOT_Translation_BG/LaneSegments/Mesh_LaneSegments');
assert.strictEqual(lanes.mesh, 'RoadSegments_SubdivPlane_4');
assert.deepStrictEqual([lanes.state.blending.srcColor, lanes.state.blending.dstColor, lanes.state.depthFunc],
    ['SrcAlpha', 'Zero', 'Less']);
assert.deepStrictEqual(pack.data().interfaces['sHUD_Driving.Interface_RoadSegments'].Common_Settings.BoundaryBG.Width,
    0.2199999988079071);
// The logic wiring is data: which input drives which uniform, and the
// defaults of inputs nothing drives.
const d = pack.data();
assert.ok(d.links.some((l) => l[0] === 'sHUD_Driving.ColorMixer:Road.RoadSurface' &&
    l[1] === 'Mesh_LaneSegments_AppearanceBinding:u_Color_Lane'));
assert.deepStrictEqual(d.scripts['sHUD_Driving.ColorMixer'].SceneStateColorization.BasicPlus.RoadSurface, [0, 0, 0, 0]);
assert.strictEqual(d.bindings.Mesh_LaneSegments_AppearanceBinding.kind, 'AppearanceBinding');

// The extract the head unit reads in place of all the data (tools/
// slim-g65-scene.js) is this package's, up to date, and small.
{
    const { USED } = require('../package/javascript/scene3d/pack');
    const text = fs.readFileSync(USED, 'utf8');
    assert.ok(text === JSON.stringify(require('../tools/slim-g65-scene').slim()) + '\n',
        'g65scene-used.json is out of date: node tools/slim-g65-scene.js');
    assert.ok(text.length < 400000, String(text.length));
    // The whole data is never read for the scene or a car's model.
    const { Scene3D } = require('../package/javascript/scene3d/scene');
    const sc = new Scene3D(require('../tools/preview3d').recorder(() => 0), { info() {}, warn(m) { throw new Error(m); } });
    sc.build();
    for (const id of Object.keys(require('../package/javascript/scene3d/rabbits').MODELS)) assert.ok(sc.rabbits.model(+id).body || +id === 5, id);
    assert.strictEqual(sc.pack._data, undefined);
    // Another package: its own data.
    const other = new Pack(buf);
    other.manifest.data.sha256 = 'x';
    other._data = { mine: 1 };
    assert.strictEqual(other.used().mine, 1);
}

// Damage is refused: a flipped byte in a blob fails its hash when used,
// stray bytes and wrong counts fail at once.
const damaged = Buffer.from(buf);
const n = damaged.readUInt32LE(8);
const e = pack.manifest.meshes.SAB_Sedan.attrs.Position;
damaged[12 + n + e.offset + 10] ^= 0xff;
const bad = new Pack(damaged);
assert.throws(() => bad.mesh('SAB_Sedan'), /corrupt|incorrect|invalid|unexpected/i);
assert.throws(() => new Pack(Buffer.concat([buf, Buffer.alloc(4)])), /stray bytes/);
const head = JSON.parse(buf.toString('utf8', 12, 12 + n));
head.counts.meshes += 1;
const h2 = Buffer.from(JSON.stringify(head)), pre = Buffer.from(buf.slice(0, 12));
pre.writeUInt32LE(h2.length, 8);
assert.throws(() => new Pack(Buffer.concat([pre, h2, buf.slice(12 + n)])), /counts/);
assert.throws(() => new Pack(Buffer.from('NOPE00000000')), /not a G65/);
// A blob whose inflated size is right but content differs fails its hash.
const swap = JSON.parse(JSON.stringify(head));
swap.counts.meshes -= 1;
swap.meshes.UnitPlane.attrs.Position.sha256 = '0'.repeat(64);
const h3 = Buffer.from(JSON.stringify(swap)), pre3 = Buffer.from(buf.slice(0, 12));
pre3.writeUInt32LE(h3.length, 8);
assert.throws(() => new Pack(Buffer.concat([pre3, h3, buf.slice(12 + n)])).mesh('UnitPlane'), /corrupt/);
assert.ok(zlib.inflateSync);

// The converter is deterministic: where the parsed export is present,
// it rebuilds the shipped package byte for byte.
const work = process.env.G65_SCENE_WORK;
if (work && fs.existsSync(path.join(work, 'scene28.json'))) {
    const { build } = require('../tools/convert-g65-scene');
    assert.ok(build(work).equals(buf), 'the shipped package is not the converter output');
}
console.log('scene3d_pack ok');
