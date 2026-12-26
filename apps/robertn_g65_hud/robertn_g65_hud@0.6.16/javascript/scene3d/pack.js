// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 3D scene package, hud/g65scene.bin, written offline by
// tools/convert-g65-scene.js:
//
//   "G65S" | u32 version | u32 manifest bytes | manifest JSON | blobs
//
// Each blob is deflated; the manifest gives its offset in the blob area,
// stored and raw sizes and the SHA-256 of its raw bytes. A blob is
// inflated and checked once, when first used, so start-up costs only
// what the scene draws. Nothing here runs a decoder of the BMW file.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const MAGIC = 'G65S', VERSION = 1;
const FILE = path.join(__dirname, '..', 'hud', 'g65scene.bin');
// What the scene reads of the package's data, by tools/slim-g65-scene.js:
// the data is 4.7 MB of JSON, and parsing it held the app up when the scene
// was first built.
const USED = path.join(__dirname, '..', 'hud', 'g65scene-used.json');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const ATTRS = { Position: 3, Normal: 3, TextureCoordinate: 2, TextureCoordinate1: 2, TextureCoordinate2: 2,
    Color: 4, Color1: 4 };

class Pack {
    constructor(buf, name) {
        this.name = name || 'package';
        if (buf.length < 12 || buf.toString('ascii', 0, 4) !== MAGIC) throw new Error(this.name + ': not a G65 scene package');
        if (buf.readUInt32LE(4) !== VERSION) throw new Error(this.name + ': version ' + buf.readUInt32LE(4));
        const n = buf.readUInt32LE(8);
        if (12 + n > buf.length) throw new Error(this.name + ': short manifest');
        this.manifest = JSON.parse(buf.toString('utf8', 12, 12 + n));
        this.body = buf.slice(12 + n);
        this.cache = new Map();
        this.found = new Map();
        this.counts = this.manifest.counts;
        this._check();
    }
    _check() {
        const m = this.manifest;
        if (m.format !== MAGIC || m.version !== VERSION) throw new Error(this.name + ': manifest format');
        let end = 0, blobs = 0;
        const span = (e, what) => {
            if (!e || !Number.isInteger(e.offset) || !Number.isInteger(e.stored) || e.offset < 0 ||
                e.offset + e.stored > this.body.length || !/^[0-9a-f]{64}$/.test(e.sha256))
                throw new Error(this.name + ': ' + what + ' outside the package');
            end = Math.max(end, e.offset + e.stored);
            blobs++;
        };
        for (const name of Object.keys(m.meshes)) {
            const mesh = m.meshes[name];
            if (!Number.isInteger(mesh.vertices) || mesh.vertices < 1 || mesh.vertices > 65535)
                throw new Error(this.name + ': mesh ' + name + ' vertices');
            if (!mesh.attrs.Position) throw new Error(this.name + ': mesh ' + name + ' has no positions');
            for (const a of Object.keys(mesh.attrs)) {
                const e = mesh.attrs[a];
                if (!ATTRS[a] || e.bytes !== mesh.vertices * e.comps * 4) throw new Error(this.name + ': mesh ' + name + '.' + a + ' size');
                span(e, name + '.' + a);
            }
            if (mesh.index) {
                if (mesh.index.bytes !== mesh.indices * 2 || mesh.indices % 3) throw new Error(this.name + ': mesh ' + name + ' indices');
                span(mesh.index, name + ' indices');
            }
        }
        for (const name of Object.keys(m.textures)) {
            const t = m.textures[name], px = t.format === 'r8' ? 1 : t.format === 'rgb8' ? 3 : 0;
            if (!px || t.bytes !== t.w * t.h * px) throw new Error(this.name + ': texture ' + name + ' size');
            span(t, 'texture ' + name);
        }
        span(m.data, 'data');
        if (end !== this.body.length) throw new Error(this.name + ': ' + (this.body.length - end) + ' stray bytes');
        if (blobs !== m.counts.blobs || Object.keys(m.meshes).length !== m.counts.meshes ||
            Object.keys(m.textures).length !== m.counts.textures) throw new Error(this.name + ': counts do not match');
    }
    blob(e) {
        let b = this.cache.get(e.offset);
        if (b) return b;
        b = zlib.inflateSync(this.body.slice(e.offset, e.offset + e.stored));
        if (b.length !== e.bytes || sha(b) !== e.sha256) throw new Error(this.name + ': blob at ' + e.offset + ' is corrupt');
        this.cache.set(e.offset, b);
        return b;
    }
    data() {
        if (!this._data) {
            this._data = JSON.parse(this.blob(this.manifest.data).toString('utf8'));
            if (this._data.elements.length !== this.counts.elements) throw new Error(this.name + ': element count');
        }
        return this._data;
    }
    // The part of data() the scene uses; all of it where the file is not
    // this package's.
    used() {
        if (this._used) return this._used;
        let u = null;
        try { u = JSON.parse(fs.readFileSync(USED, 'utf8')); } catch (e) { /* all of it */ }
        this._used = u && u.data === this.manifest.data.sha256 ? u : this.data();
        return this._used;
    }
    has(name) { return !!this.manifest.meshes[name]; }
    // A mesh's arrays as typed arrays (little-endian host: the MGU and
    // build hosts are). Floats per vertex in .comps.
    mesh(name) {
        const m = this.manifest.meshes[name];
        if (!m) throw new Error(this.name + ': no mesh ' + name);
        const f32 = (b) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
        const out = { name, vertices: m.vertices, indices: null, attrs: {} };
        for (const a of Object.keys(m.attrs)) out.attrs[a] = { comps: m.attrs[a].comps, data: f32(this.blob(m.attrs[a])) };
        if (m.index) {
            const b = this.blob(m.index);
            out.indices = new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
        }
        return out;
    }
    texture(name) {
        const t = this.manifest.textures[name];
        if (!t) throw new Error(this.name + ': no texture ' + name);
        return Object.assign({ pixels: this.blob(t) }, t);
    }
    // Every blob, for the build-time check.
    verify() {
        const m = this.manifest;
        if (sha(this.body) !== m.bodySha256) throw new Error(this.name + ': body hash');
        for (const name of Object.keys(m.meshes)) this.mesh(name);
        for (const name of Object.keys(m.textures)) this.texture(name);
        this.data();
        return true;
    }
    element(pathSuffix) {
        if (this.found.has(pathSuffix)) return this.found.get(pathSuffix);
        const at = (d) => d.elements.filter((x) => x.path === pathSuffix || x.path.endsWith('/' + pathSuffix));
        let e = at(this.used());
        if (!e.length) e = at(this.data());
        if (e.length !== 1) throw new Error(this.name + ': ' + e.length + ' elements ' + pathSuffix);
        this.found.set(pathSuffix, e[0]);
        return e[0];
    }
}

function open(file) {
    const f = file || FILE;
    return new Pack(fs.readFileSync(f), path.basename(f));
}
module.exports = { Pack, open, MAGIC, VERSION, FILE, USED, sha };
