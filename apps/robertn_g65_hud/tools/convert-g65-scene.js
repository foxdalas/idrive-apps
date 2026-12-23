// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Offline converter for the G65 3D scene package (build host only).
//
//   node tools/convert-g65-scene.js <scene work dir> [out.bin]
//
// The work dir is the parsed sHUD_Driving.ramses export: scene28.json,
// scene28_raw.json (node topology), logic28.json (interface defaults)
// and resbin/<index>_*.bin (the decoded resources). Only meshes,
// textures and data (transforms, render states, uniform defaults,
// interface defaults, morph tables) are converted. No shader text and
// no Lua leaves the export: our GLSL and logic are written separately.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { MAGIC, VERSION } = require('../package/javascript/scene3d/pack');

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

function load(dir) {
    const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const scene = read('scene28.json'), raw = read('scene28_raw.json'), logic = read('logic28.json');
    const bins = new Map();
    for (const f of fs.readdirSync(path.join(dir, 'resbin'))) {
        const m = /^(\d+)_/.exec(f);
        if (m) bins.set(+m[1], path.join(dir, 'resbin', f));
    }
    return { scene, raw, logic, bins };
}

// Resources: one mesh is the set "<mesh>_MeshVertexData_a_<attr>" plus
// "<mesh>_MeshIndexData". Tangent and bitangent are never read by any
// shader of the scene and are left out.
const ATTRS = ['Position', 'Normal', 'TextureCoordinate', 'TextureCoordinate1', 'TextureCoordinate2', 'Color', 'Color1'];
function meshes(src) {
    const out = new Map();
    for (const r of src.scene.resources) {
        let m = /^(.*)_MeshVertexData_a_(\w+)$/.exec(r.name), mesh, attr;
        if (m) { mesh = m[1]; attr = m[2]; } else if ((m = /^(.*)_MeshIndexData$/.exec(r.name))) { mesh = m[1]; attr = 'index'; }
        else continue;
        if (attr !== 'index' && ATTRS.indexOf(attr) < 0) continue;
        mesh = mesh.replace(/_MeshData$/, '');
        if (!out.has(mesh)) out.set(mesh, {});
        const data = fs.readFileSync(src.bins.get(r.index));
        if (data.length !== r.size) throw new Error('resource ' + r.index + ': ' + data.length + ' bytes, table ' + r.size);
        out.get(mesh)[attr] = { index: r.index, data };
    }
    const result = [];
    for (const [name, parts] of out) {
        if (!parts.Position) throw new Error(name + ': no positions');
        const vertices = parts.Position.data.length / 12;
        if (!Number.isInteger(vertices) || vertices < 1 || vertices > 65535) throw new Error(name + ': ' + vertices + ' vertices');
        const attrs = {}, blobs = [];
        for (const a of ATTRS) {
            if (!parts[a]) continue;
            const comps = parts[a].data.length / 4 / vertices;
            if (!Number.isInteger(comps) || comps < 1 || comps > 4) throw new Error(name + '.' + a + ': not whole elements');
            attrs[a] = { comps, source: parts[a].index, sourceSha: sha(parts[a].data) };
            blobs.push([a, parts[a].data]);
        }
        let indices = null;
        if (parts.index) {
            const u32 = new Uint32Array(parts.index.data.buffer.slice(parts.index.data.byteOffset,
                parts.index.data.byteOffset + parts.index.data.length));
            const u16 = Buffer.alloc(u32.length * 2);
            u32.forEach((v, i) => {
                if (v >= vertices) throw new Error(name + ': index ' + v + ' past ' + vertices + ' vertices');
                u16.writeUInt16LE(v, i * 2);
            });
            indices = { count: u32.length, source: parts.index.index, sourceSha: sha(parts.index.data) };
            blobs.push(['index', u16]);
        }
        result.push({ name, vertices, attrs, indices, blobs });
    }
    return result.sort((a, b) => (a.name < b.name ? -1 : 1));
}

function textures(src) {
    const list = [];
    for (const s of Object.values(src.scene.textureSamplers)) {
        if (!s.texture || s.texture.resourceIndex == null) continue;
        const t = s.texture, data = fs.readFileSync(src.bins.get(t.resourceIndex));
        const res = src.scene.resources[t.resourceIndex];
        if (data.length !== res.size) throw new Error(s.name + ': size');
        const comps = data.length / (t.width * t.height);
        if (comps !== 1 && comps !== 3) throw new Error(s.name + ': ' + comps + ' bytes a pixel');
        list.push({ name: s.name, w: t.width, h: t.height, format: comps === 1 ? 'r8' : 'rgb8',
            wrapU: s.wrapU, wrapV: s.wrapV, filter: s.minFilter, anisotropy: s.anisotropy,
            source: t.resourceIndex, sourceSha: sha(data), data });
    }
    return list.sort((a, b) => (a.name < b.name ? -1 : 1));
}

// Node topology from the raw low-level node list (handles), names and
// transforms from the resolved list: the resolved parent is a name and
// names repeat (14 rabbit slots).
function tree(src) {
    const ll = src.raw.ll.nodes, nodes = src.scene.nodes;
    if (Object.keys(ll).length !== nodes.length) throw new Error('node lists differ');
    const kids = nodes.map((n, h) => ll[String(h)].children);
    const parent = nodes.map((n, h) => ll[String(h)].parent);
    nodes.forEach((n, h) => {
        if (n.children.length !== kids[h].length || kids[h].some((c, i) => nodes[c].name !== n.children[i]))
            throw new Error('node ' + h + ': topology does not match its names');
    });
    return { nodes, kids, parent };
}
function pathOf(t, h) {
    const p = [];
    for (let i = h; i != null; i = t.parent[i]) p.unshift(t.nodes[i].name);
    return p.join('/');
}
function local(n) {
    return { t: n.translation || [0, 0, 0], r: n.rotation || [0, 0, 0], s: n.scaling || [1, 1, 1] };
}
function interfaces(src) {
    const out = {};
    const walk = (p) => {
        if (p.type === 'Struct') {
            const o = {};
            for (const c of p.children || []) o[c.name] = walk(c);
            return o;
        }
        if (p.type === 'Array') return (p.children || []).map(walk);
        return p.value === undefined ? null : p.value;
    };
    for (const i of src.logic.objects.LuaInterface) out[i.name] = walk(i.inputs);
    return { interfaces: out, walk };
}
// What the logic layer connects: every link (source and target property
// paths), the bindings' scene objects, and each script's input defaults
// (the values its unlinked inputs keep). Script source is not read.
function wiring(src, walk) {
    const o = src.logic.objects, bindings = {}, defaults = {};
    for (const kind of ['AppearanceBinding', 'NodeBinding', 'MeshNodeBinding', 'CameraBinding'])
        for (const b of o[kind] || []) bindings[b.name] = { kind, object: b.ramsesObjectId };
    for (const s of o.LuaScript) defaults[s.name] = walk(s.inputs);
    return { links: o.Link.map((l) => [l.source, l.target]), bindings, defaults };
}
function animations(src) {
    const arrays = new Map(src.logic.objects.DataArray.map((a) => [a.name, a.data]));
    const out = {};
    for (const a of src.logic.objects.AnimationNode) {
        if (out[a.name]) continue;
        out[a.name] = a.channels.map((c) => ({ name: c.name, interpolation: c.interpolation,
            timestamps: arrays.get(c.timestamps), keyframes: arrays.get(c.keyframes) }));
    }
    return out;
}
// Every mesh node: its path, geometry inputs (mesh and per-instance
// buffers), render state, uniform defaults and samplers. Semantic
// uniforms (matrices, camera, resolution) are the renderer's.
function elements(src, t) {
    const geo = src.scene.geometries, app = src.scene.appearances, smp = src.scene.textureSamplers;
    const list = [];
    t.nodes.forEach((n, h) => {
        if (n.kind !== 'MeshNode') return;
        const g = geo[n.mesh.geometryIndex], a = app[n.mesh.appearanceIndex];
        const pos = g.inputs.find((i) => i.input === 'a_Position');
        const mesh = pos && pos.resourceName ? pos.resourceName.replace(/_MeshVertexData_a_Position$/, '').replace(/_MeshData$/, '') : null;
        const uniforms = {}, samplers = {};
        for (const u of a.uniforms) {
            if (u.semantic) continue;
            if (/^Sampler/.test(u.type)) {
                const s = u.sampler != null ? smp[String(u.sampler)] : null;
                samplers[u.name] = s ? s.name : null;
            } else uniforms[u.name] = { type: u.type, value: u.value === undefined ? null : u.value };
        }
        list.push({ path: pathOf(t, h), node: h, mesh, effect: n.mesh.effect, effectResource: n.mesh.effectResource,
            indexCount: n.mesh.indexCount, instanceCount: n.mesh.instanceCount, visibility: n.visibility,
            renderable: n.mesh.renderableVisibility, local: local(n), state: a.state, uniforms, samplers,
            buffers: g.inputs.filter((i) => i.dataBuffer).map((i) => i.input) });
    });
    return list;
}
function transforms(t) {
    return t.nodes.map((n, h) => ({ name: n.name, parent: t.parent[h], visibility: n.visibility, local: local(n),
        children: t.kids[h] }));
}

function build(dir) {
    const src = load(dir), t = tree(src);
    const blobs = [];
    let offset = 0;
    const add = (data) => {
        const z = zlib.deflateSync(data, { level: 9 });
        const entry = { offset, stored: z.length, bytes: data.length, sha256: sha(data) };
        blobs.push(z);
        offset += z.length;
        return entry;
    };
    const manifest = { format: MAGIC, version: VERSION, source: src.scene.format,
        meshes: {}, textures: {}, counts: {} };
    for (const m of meshes(src)) {
        const e = { vertices: m.vertices, indices: m.indices ? m.indices.count : 0, attrs: {} };
        for (const [a, data] of m.blobs) {
            if (a === 'index') e.index = Object.assign(add(data), { source: m.indices.source, sourceSha: m.indices.sourceSha });
            else e.attrs[a] = Object.assign(add(data), m.attrs[a]);
        }
        manifest.meshes[m.name] = e;
    }
    for (const x of textures(src)) {
        manifest.textures[x.name] = Object.assign(add(x.data), { w: x.w, h: x.h, format: x.format, wrapU: x.wrapU,
            wrapV: x.wrapV, filter: x.filter, anisotropy: x.anisotropy, source: x.source, sourceSha: x.sourceSha });
    }
    const ifs = interfaces(src), wire = wiring(src, ifs.walk);
    const data = { elements: elements(src, t), nodes: transforms(t), interfaces: ifs.interfaces,
        scripts: wire.defaults, links: wire.links, bindings: wire.bindings,
        animations: animations(src), passes: src.scene.renderPasses, groups: src.scene.renderGroups };
    manifest.data = add(Buffer.from(JSON.stringify(data)));
    manifest.counts = { meshes: Object.keys(manifest.meshes).length, textures: Object.keys(manifest.textures).length,
        elements: data.elements.length, nodes: data.nodes.length, blobs: blobs.length };
    const body = Buffer.concat(blobs);
    manifest.bodySha256 = sha(body);
    const head = Buffer.from(JSON.stringify(manifest));
    const pre = Buffer.alloc(12);
    pre.write(MAGIC, 0, 'ascii');
    pre.writeUInt32LE(VERSION, 4);
    pre.writeUInt32LE(head.length, 8);
    return Buffer.concat([pre, head, body]);
}

if (require.main === module) {
    const dir = process.argv[2];
    if (!dir) {
        console.error('usage: convert-g65-scene.js <scene work dir> [out.bin]');
        process.exit(2);
    }
    const out = process.argv[3] || path.join(__dirname, '../package/javascript/hud/g65scene.bin');
    const bin = build(dir);
    fs.writeFileSync(out, bin);
    const m = require('../package/javascript/scene3d/pack').open(out);
    console.log(JSON.stringify({ out: path.basename(out), bytes: bin.length, sha256: sha(bin), counts: m.counts }));
}
module.exports = { build };
