// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The one place that knows what the renderer can do for the 3D scene.
//
// Everything the scene sends goes through here: canvases, mesh layers,
// parts with G65 render states, geometry, uniforms, shared values,
// links, binds and assets, in cluster-render protocol 1 (PROTOCOL.md).
// Features the renderer may not have are used only when its hello
// advertises them, each behind one flag below; without one the scene
// runs on what the older protocol has, and the difference is logged once:
//
//   canvas_samples 4  canvases drawn 2x2 supersampled; else single-sampled
//   canvas_share 1    canvas D draws in canvas R's buffers (one depth and
//                     colour memory); else D has buffers of its own
//   attributes 2      `M` mask bits 8, 16, 32 for a_texcoord1 (vec2),
//                     a_texcoord2 (vec2), a_color1 (vec4); else extra
//                     attributes are packed into unused components of
//                     a_normal, a_texcoord, a_color
//   part_set 1        a part's `count` (instances drawn) by `part_set`,
//                     the index bounds counting what is drawn; else
//                     unused instances are collapsed in the vertex shader
//                     (u_count) and idle parts hold a 3-index stub
//   uniform_vectors, fragment_uniform_vectors
//                     a part's shaders are checked against them before
//                     they are sent (256 and 224 when absent)
//
// Limits the scene works within: 32 links and 16 animations a layer, so
// each element is a mesh layer of its own in canvas D (ordered by its G65
// render order as z); a mesh layer's pass clears depth, so elements do not
// depth-test against each other.
// Nothing here runs per frame: the renderer animates.
const MASK = { normal: 1, texcoord: 2, color: 4, texcoord1: 8, texcoord2: 16, color1: 32 };
const WIDTH = { position: 3, normal: 3, texcoord: 2, color: 4, texcoord1: 2, texcoord2: 2, color1: 4 };
const ORDER = ['normal', 'texcoord', 'color', 'texcoord1', 'texcoord2', 'color1'];
// Logical attributes of the converted meshes and their natural slots.
const LOGICAL = { Position: 'position', Normal: 'normal', TextureCoordinate: 'texcoord',
    TextureCoordinate1: 'texcoord1', TextureCoordinate2: 'texcoord2', Color: 'color', Color1: 'color1' };
const MACRO = { Position: 'A_POS', Normal: 'A_NRM', TextureCoordinate: 'A_UV0', TextureCoordinate1: 'A_UV1',
    TextureCoordinate2: 'A_UV2', Color: 'A_COL0', Color1: 'A_COL1' };
const FACTOR = { Zero: 'zero', One: 'one', SrcAlpha: 'src_alpha', OneMinusSrcAlpha: 'one_minus_src_alpha',
    DstAlpha: 'dst_alpha', OneMinusDstAlpha: 'one_minus_dst_alpha' };
const OP = { Add: 'add', Subtract: 'subtract', ReverseSubtract: 'reverse_subtract', Min: 'min', Max: 'max' };
const DEPTH = { Less: 'less', LessEqual: 'less_equal', Equal: 'equal', NotEqual: 'not_equal', Greater: 'greater',
    GreaterEqual: 'greater_equal', Always: 'always', Never: 'never' };
const CULL = { Disabled: 'none', BackFacing: 'back', FrontFacing: 'front' };
// Protocol 1 bounds (PROTOCOL.md "Draw modes and instances").
const BOUND = { part: 196605, layer: 393216, target: 786432 };
// The renderer refuses a part's geometry within 1000 ms of the last as it
// gets them, and a refusal costs the scene (drive.js fail()): the rest is for
// a first message that waited longer on its way than the second.
const STUB_AFTER_MS = 10000, GEOMETRY_MS = 1500;
const mono = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };
// The animations a layer plays at once (PROTOCOL.md "Animations").
const ANIMATIONS = 16;
// An animation is replaced by its last value this long after its end.
const REST_MS = 300;

// G65 render state (scene28 appearance state) to part fields.
function partState(state) {
    const out = {}, b = state.blending;
    if (state.depthFunc === 'Disabled') out.depth = 0;
    else {
        if (!DEPTH[state.depthFunc]) throw new Error('depth function ' + state.depthFunc);
        out.depth = 1;
        out.depth_func = DEPTH[state.depthFunc];
        out.depth_write = state.depthWrite ? 1 : 0;
    }
    if (!CULL[state.cull]) throw new Error('cull ' + state.cull);
    out.cull = CULL[state.cull];
    if (b.opColor === 'Disabled') out.blend = 'none';
    else {
        for (const f of [b.srcColor, b.dstColor, b.srcAlpha, b.dstAlpha])
            if (!FACTOR[f]) throw new Error('blend factor ' + f);
        Object.assign(out, { blend: 'alpha', blend_src: FACTOR[b.srcColor], blend_dst: FACTOR[b.dstColor],
            blend_src_alpha: FACTOR[b.srcAlpha], blend_dst_alpha: FACTOR[b.dstAlpha],
            blend_op: OP[b.opColor], blend_op_alpha: OP[b.opAlpha] });
    }
    if (state.colorWriteMask && state.colorWriteMask !== 'RGBA') out.color_mask = state.colorWriteMask.toLowerCase();
    return out;
}

// Where each logical attribute's used components go. `use` maps a
// logical name to the components the shader reads ('xyz', 'xy', 'x'...).
// Returns { mask, slots: {physical: [[logical, comp] per component]},
// macros: {logical: GLSL expression} }.
function layout(use, ext) {
    const slots = { position: [] }, macros = {};
    const free = {};
    for (const p of ORDER) if (ext || MASK[p] < 8) free[p] = WIDTH[p];
    const place = (logical, comps, phys) => {
        const start = (slots[phys] || []).length;
        slots[phys] = (slots[phys] || []).concat(comps.split('').map((c) => [logical, c]));
        free[phys] -= comps.length;
        return 'xyzw'.slice(start, start + comps.length).split('').map((c) => 'a_' + phys + '.' + c);
    };
    const names = Object.keys(use).filter((n) => n !== 'Position');
    const parts = {};
    if (use.Position) { slots.position = 'xyz'.split('').map((c) => ['Position', c]); parts.Position = ['a_position.x', 'a_position.y', 'a_position.z']; }
    // Natural slots first, then whatever room is left, largest first.
    const rest = [];
    for (const n of names) {
        const phys = LOGICAL[n], comps = use[n];
        if (free[phys] !== undefined && !(slots[phys] || []).length && comps.length <= free[phys]) parts[n] = place(n, comps, phys);
        else rest.push(n);
    }
    rest.sort((a, b) => use[b].length - use[a].length);
    for (const n of rest) {
        let comps = use[n], got = [];
        for (const p of ORDER) {
            if (!comps.length) break;
            if (!free[p]) continue;
            const take = comps.slice(0, free[p]);
            got = got.concat(place(n, take, p));
            comps = comps.slice(take.length);
        }
        if (comps.length) throw new Error('attributes do not fit: ' + n);
        parts[n] = got;
    }
    let mask = 0;
    for (const p of Object.keys(slots)) if (p !== 'position' && slots[p].length) mask |= MASK[p];
    for (const n of Object.keys(parts)) {
        const e = parts[n], t = e.length === 1 ? 'float' : 'vec' + e.length;
        // Swizzles of one attribute collapse; mixed ones build a vector.
        const one = e.every((x) => x.split('.')[0] === e[0].split('.')[0]);
        macros[n] = e.length === 1 ? e[0] : one ? e[0].split('.')[0] + '.' + e.map((x) => x.split('.')[1]).join('') :
            t + '(' + e.join(', ') + ')';
    }
    return { mask, slots, macros };
}
function prelude(lay) {
    const decl = ['position'].concat(ORDER).filter((p) => p === 'position' || lay.mask & MASK[p])
        .map((p) => 'in vec' + WIDTH[p] + ' a_' + p + ';');
    const defs = Object.keys(lay.macros).map((n) => '#define ' + MACRO[n] + ' ' + lay.macros[n]);
    return decl.concat(defs).join('\n') + '\n';
}
// One `M` body from a mesh (pack.js shape: attrs as Float32Arrays), a
// component at a time: a car is some 6,000 vertices of 10 numbers, and
// this runs when it is first seen. Little-endian hosts, as pack.js.
function geometryBody(ref, part, mesh, lay) {
    const n = mesh.vertices, idx = mesh.indices;
    const phys = ['position'].concat(ORDER).filter((p) => p === 'position' || lay.mask & MASK[p]);
    let floats = 0;
    for (const p of phys) floats += WIDTH[p] * n;
    const b = Buffer.alloc(17 + floats * 4 + idx.length * 2);
    b.writeUInt32LE(ref, 0);
    b.writeUInt32LE(part, 4);
    b.writeUInt32LE(n, 8);
    b.writeUInt32LE(idx.length, 12);
    b[16] = lay.mask;
    const out = new Float32Array(floats);
    let o = 0;
    for (const p of phys) {
        const w = WIDTH[p], cols = lay.slots[p] || [];
        for (let c = 0; c < cols.length; ++c) {
            const a = mesh.attrs[cols[c][0]];
            if (!a) continue;
            const data = a.data, step = a.comps, from = 'xyzw'.indexOf(cols[c][1]);
            for (let v = 0; v < n; ++v) out[o + v * w + c] = data[v * step + from];
        }
        o += w * n;
    }
    Buffer.from(out.buffer).copy(b, 17);
    Buffer.from(Uint16Array.from(idx).buffer).copy(b, 17 + floats * 4);
    return b;
}
// Uniform vectors a shader's declarations take (PROTOCOL.md "Instance
// data"): a scalar or vector one, matN N, arrays times their size,
// samplers none; comments and # lines left out.
const VEC = { float: 1, int: 1, bool: 1, uint: 1, vec2: 1, vec3: 1, vec4: 1, ivec2: 1, ivec3: 1, ivec4: 1,
    bvec2: 1, bvec3: 1, bvec4: 1, mat2: 2, mat3: 3, mat4: 4 };
function vectors(src) {
    const body = src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/\/\/.*$/, ''))
        .filter((l) => !/^\s*#/.test(l)).join('\n');
    let n = 0;
    const re = /\buniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+([^;]+);/g;
    let m;
    while ((m = re.exec(body))) {
        const per = VEC[m[1]] || 0;
        for (const d of m[2].split(',')) {
            const arr = /\[\s*(\d+)\s*\]/.exec(d);
            n += per * (arr ? +arr[1] : 1);
        }
    }
    return n;
}
// The array uniforms a part's shaders declare: name → numbers in all.
const WIDE = { float: 1, vec2: 2, vec3: 3, vec4: 4, mat4: 16 };
function arrays(src) {
    const out = new Map(), re = /\buniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+(\w+)\s*\[\s*(\d+)\s*\]/g;
    let m;
    while ((m = re.exec(src))) if (WIDE[m[1]]) out.set(m[2], WIDE[m[1]] * +m[3]);
    return out;
}
const keysText = (keys) => keys.map((k) => fmt(Math.round(k[0])) + ':' + k.slice(1).map(fmt).join(',')).join(' ');
// Keys that move something: over some time, between values that differ.
const moves = (keys) => Math.round(keys[keys.length - 1][0]) > Math.round(keys[0][0]) &&
    keys.some((k) => k.slice(1).some((x, i) => x !== keys[0][i + 1]));
const fmt = (v) => (Number.isInteger(v) ? String(v) : String(Math.fround(v)));

// A canvas drawn lighter rests this long after its last animation ended.
const LIGHT_REST_MS = 1000;
class Adapter {
    // owner: whose objects these are, for the client's events (sceneRef).
    constructor(client, log, owner) {
        this.client = client;
        this.owner = owner;
        this.log = log || { info() {}, warn() {} };
        // When a mesh is sent, read as it is sent: within a frame that comes
        // before the tick or long after its start. A recording client (tools,
        // tests) has the clock of what it plays.
        this.clock = client.clock || mono;
        this.reset();
    }
    // A fresh connection: nothing the renderer had is there any more.
    reset() {
        const c = this.client.caps || {};
        this.caps = {
            msaa: +c.canvas_samples >= 4, share: c.canvas_share === 1, light: c.canvas_light === 1, attrs: c.attributes === 2,
            since: c.animation_since === 1, long: c.scene_long > 0, liveCount: c.part_set === 1, parts: c.part_set === 1 ? 256 : 16, links: 32,
            vectors: +c.uniform_vectors > 0 ? +c.uniform_vectors : 256,
            fragmentVectors: +c.fragment_uniform_vectors > 0 ? +c.fragment_uniform_vectors : 224
        };
        this.layers = new Map();
        this.values = new Map();
        this.refs = { layer: [], canvas: [], asset: [], value: [] };
        this.noted = this.noted || new Set();
        this.drawn = 0;
        // Animations the renderer has and that have not come to rest.
        this.moving = new Set();
        // A write the client would not queue (its backlog is full).
        this.lost = false;
    }
    // What protocol 1 must offer for the scene at all.
    missing() {
        const c = this.client.caps || {};
        return ['canvas', 'values', 'nodes', 'draw', 'instances', 'render_state', 'samplers']
            .filter((k) => c[k] !== 1);
    }
    note(key, text) {
        if (this.noted.has(key)) return;
        this.noted.add(key);
        this.log.warn('3D scene: ' + text);
    }
    _send(o) {
        if (this.dry) return this.dry.push(o);
        const ok = this.client.send(o);
        if (!ok && this.client.sock) this.lost = true;
        return ok;
    }
    _binary(type, body) {
        if (this.dry) return true;
        const ok = this.client.sendBinary(type, body);
        if (!ok && this.client.sock) this.lost = true;
        return ok;
    }
    // A drop goes even past a full backlog, and its ref is retired.
    _drop(ref) {
        if (this.dry) return;
        this.client.send({ op: 'drop', ref }, true);
        if (this.client.retire) this.client.retire(ref);
    }

    _ref(kind) {
        const ref = this.dry ? ++this.dryRef : this.client.sceneRef(this.owner);
        this.refs[kind].push(ref);
        return ref;
    }
    // Everything this scene made, gone: layers, then canvases, assets and
    // values (each only once nothing uses it).
    // Newest first, each kind in turn, without reordering the lists: a ref
    // leaves its list once its drop is sent, so a drop that throws leaves
    // the rest, in their order, for the next try (Drive3D._cleanup).
    dropAll() {
        for (const kind of ['layer', 'canvas', 'asset', 'value']) {
            const list = this.refs[kind];
            while (list.length) {
                this._drop(list[list.length - 1]);
                list.pop();
            }
        }
        this.reset();
    }
    asset(o, pixels) {
        const ref = this._ref('asset');
        this._send(Object.assign({ op: 'asset', ref, target: 'hud' }, o));
        if (this.dry) return ref;
        const m = Buffer.alloc(14 + pixels.length);
        m.writeUInt32LE(ref, 0);
        pixels.copy(m, 14);
        this._binary(0x46, m);
        return ref;
    }
    canvas(o) {
        const ref = this._ref('canvas'), msg = Object.assign({ op: 'canvas', ref, target: 'hud' }, o);
        if (o.samples) {
            if (this.caps.msaa) msg.samples = o.samples;
            else {
                delete msg.samples;
                this.note('msaa', 'canvases are single-sampled: the renderer offers no canvas_samples (G65 draws 4 samples)');
            }
        }
        if (o.share) {
            if (this.caps.share) msg.share = o.share;
            else {
                delete msg.share;
                this.note('share', 'canvas D has buffers of its own: the renderer offers no canvas_share');
            }
        }
        // The lighter drawing under test (Scene3D.light).
        delete msg.light;
        if (o.light) {
            if (this.caps.light) Object.assign(msg, { resolve: 'filter', rest_ms: LIGHT_REST_MS });
            else this.note('light', 'no lighter drawing: the renderer offers no canvas_light');
        }
        this._send(msg);
        return ref;
    }
    effect(o) {
        const ref = this._ref('layer');
        this._send(Object.assign({ op: 'layer', kind: 'effect', ref, target: 'hud', yield: 1, guide_hold: 0,
            contend: 0, exclusive: 0 }, this._long(o)));
        return ref;
    }
    // long: the layer outlives a lapse of the 3D lease a little (hello
    // scene_long): the road and the ego on it, whose motion the renderer
    // plays by itself, and nothing of other cars or warnings.
    _long(o) {
        const out = Object.assign({}, o);
        delete out.long;
        if (o.long && this.caps.long) out.scene_long = 1;
        return out;
    }
    // A mesh layer; its camera is unused (our vertex shaders project).
    mesh(o) {
        const ref = this._ref('layer');
        this._send(Object.assign({ op: 'layer', kind: 'mesh', ref, target: 'hud', yield: 1, guide_hold: 0,
            contend: 0, exclusive: 0 }, this._long(o)));
        const layer = { ref, parts: new Map(), links: 0, anims: new Map(), own: new Map() };
        this.layers.set(ref, layer);
        return layer;
    }
    // A part: vs and fs bodies after the attribute prelude; `use` the
    // logical attributes the vertex shader reads; `state` a G65 state.
    part(layer, no, o) {
        if (layer.parts.size >= this.caps.parts) throw new Error('layer ' + layer.ref + ' has ' + this.caps.parts + ' parts');
        const lay = layout(o.use || { Position: 'xyz' }, this.caps.attrs);
        const instances = o.instances || 1;
        const count = instances > 1 || o.counted ? '#define U_COUNT 1\nuniform float u_count;\n' : '';
        const head = '#version 300 es\nprecision highp float;\n';
        const vs = head + prelude(lay) + count + o.vs, fs = head + o.fs;
        const vv = vectors(vs), fv = vectors(fs);
        if (vv > this.caps.vectors || fv > this.caps.fragmentVectors)
            throw new Error('part ' + no + ' of layer ' + layer.ref + ' takes ' + vv + '/' + fv + ' uniform vectors; the display takes ' +
                this.caps.vectors + '/' + this.caps.fragmentVectors);
        const msg = Object.assign({ op: 'part', ref: layer.ref, part: no, vs, fs, instances }, partState(o.state));
        if (count && this.caps.liveCount) msg.count = 0;
        if (o.parent) msg.parent = o.parent;
        this._send(msg);
        const p = { no, lay, instances, mesh: null, loaded: null, sentAt: -Infinity, idleSince: 0, active: false,
            count: instances, indices: 0, arrays: arrays(vs + '\n' + fs) };
        layer.parts.set(no, p);
        if (count) this.count(layer, no, 0);
        return p;
    }
    // Uniform: values a number or an array; type for arrays. An array
    // uniform goes whole, the elements not in use zero: RAMSES refuses one
    // of fewer elements than the shader declares ("Appearance::set failed,
    // element count does not match", the drives of 24 and 25 Dec 2026),
    // which leaves the uniform at zero and the part with nothing to draw.
    uniform(layer, no, name, type, v) {
        const arr = Array.isArray(v) || ArrayBuffer.isView(v) ? Array.from(v) : [v];
        const part = layer.parts.get(no), size = part && part.arrays.get(name);
        if (size) {
            if (arr.length > size) {
                this.note('array:' + layer.ref + ':' + no + ':' + name, name + ' takes ' + size + ' numbers, ' + arr.length + ' given');
                arr.length = size;
            }
            while (arr.length < size) arr.push(0);
        }
        const msg = { op: 'uniform', ref: layer.ref, part: no, name, v: arr.map(fmt).join(' ') };
        if (type) msg.type = type;
        this._send(msg);
    }
    // How many instances draw: 0 hides the part.
    count(layer, no, n) {
        const p = layer.parts.get(no);
        if (!p) return;
        n = Math.max(0, Math.min(p.instances, n | 0));
        if (n === p.count) return;
        p.count = n;
        if (this.caps.liveCount) {
            if (this.client.partSet && !this.dry) { if (!this.client.partSet(layer.ref, no, { count: n }) && this.client.sock) this.lost = true; }
            else this._send({ op: 'part_set', ref: layer.ref, part: no, count: n });
        }
        this.uniform(layer, no, 'u_count', null, n);
        this.active(layer, no, n > 0);
    }
    // The mesh a part draws while active (pack.js mesh shape).
    geometry(layer, no, mesh) {
        const p = layer.parts.get(no);
        p.mesh = mesh;
        p.indices = mesh.indices.length;
        p.dirty = true;
        if (p.instances === 1 && p.count === 1) p.active = true;
        this.pump(layer, no);
    }
    active(layer, no, on) {
        const p = layer.parts.get(no);
        if (!p || p.active === on) return;
        p.active = on;
        if (!on) p.idleSince = this.clock();
        this.pump(layer, no);
    }
    // Send what is due: the full mesh for an active part, a stub for one
    // idle long enough, each at most once in GEOMETRY_MS.
    pump(layer, no) {
        const p = layer.parts.get(no);
        if (!p || !p.mesh || this.dry) return;
        let want = p.active ? 'full' : p.loaded === 'full' && !this.caps.liveCount && this.clock() - p.idleSince >= STUB_AFTER_MS ? 'stub' : p.loaded;
        if (!p.loaded && !p.active) want = null;
        if (!want || (want === p.loaded && !(want === 'full' && p.dirty))) return;
        const now = this.clock();
        if (now - p.sentAt < GEOMETRY_MS) return;
        const cost = (want === 'full' ? p.indices : 3) * p.instances;
        const old = (p.loadedIndices || 0) * p.instances;
        let inLayer = 0;
        for (const q of layer.parts.values()) if (q !== p && q.loaded) inLayer += (q.loadedIndices || 0) * q.instances;
        if (cost > BOUND.part || inLayer + cost > BOUND.layer || this.drawn - old + cost > BOUND.target) {
            this.note('budget:' + layer.ref + ':' + no, 'part ' + no + ' of layer ' + layer.ref + ' waits: the renderer\'s index bounds are full');
            return;
        }
        const mesh = want === 'full' ? p.mesh : stub(p.mesh);
        this._binary(0x4d, geometryBody(layer.ref, no, mesh, p.lay));
        this.drawn += cost - old;
        p.loaded = want;
        p.loadedIndices = want === 'full' ? p.indices : 3;
        if (want === 'full') p.dirty = false;
        p.sentAt = now;
    }
    tick(now) {
        for (const l of this.layers.values()) for (const no of l.parts.keys()) this.pump(l, no);
        for (const m of Array.from(this.moving)) {
            if (m.loop) continue;
            if (m.at === null) m.at = now;
            else if (now - m.at >= m.ms + REST_MS) m.rest();
        }
    }
    transform(layer, no, t) { this._send(Object.assign({ op: 'transform', ref: layer.ref, part: no }, t)); }
    value(type, v) {
        const ref = this._ref('value');
        const val = { ref, type, anims: new Map(), own: v.map(fmt).join(' ') };
        this.values.set(ref, val);
        this._send({ op: 'value', ref, target: 'hud', type, v: v.map(fmt).join(' ') });
        return val;
    }
    set(val, v) {
        val.own = v.map(fmt).join(' ');
        this._send({ op: 'value', ref: val.ref, v: val.own });
    }
    // Animations. What is animated must still come out right on a display
    // that did not play it: RAMSES never applies an animation whose end is
    // not after its start, nor one already over when the display first
    // draws it, and it plays them only while the scene is on screen (not
    // behind a BMW pop-up). So a value that does not move is set, not
    // animated, and an animation that has ended is replaced by its last
    // value, set as the uniform's (or value's) own, which holds however
    // late the display comes to it.
    //
    // keys: [[t, v...], ...] ms ascending; anim: the caller's number for it,
    // replaced in place.
    // since: the time (ms, process.hrtime) the first key stands for: a message
    // that waited plays on from where the value is by then.
    animate(val, anim, keys, interp, since) {
        const last = keys[keys.length - 1].slice(1);
        const rest = () => {
            if (val.own !== last.map(fmt).join(' ')) this.set(val, last);
            if (this._still(val.anims, anim)) this._send({ op: 'stop', ref: val.ref, anim });
        };
        if (!moves(keys)) return rest();
        const msg = { op: 'animate', ref: val.ref, anim, keys: keysText(keys), loop: 0, interp: interp || 'linear' };
        if (since > 0 && this.caps.since) msg.since = Math.round(since);
        this._send(msg);
        this._moves(val.anims, anim, anim, keys, false, rest);
    }
    // A part uniform (float, vec3 or vec4) animated by the renderer. The
    // renderer numbers animations by layer, not by part: one sent with a
    // number in use moves that animation to the new part and uniform. So
    // each part's uniform has a number of its own here.
    animateUniform(layer, no, name, keys, interp, loop) {
        const last = keys[keys.length - 1].slice(1), key = no + ':' + name;
        const rest = () => {
            const own = last.map(fmt).join(' ');
            if (layer.own.get(key) !== own) {
                layer.own.set(key, own);
                this.uniform(layer, no, name, last.length > 1 ? 'vec' + last.length : null, last);
            }
            const was = this._still(layer.anims, key);
            if (was) this._send({ op: 'stop', ref: layer.ref, anim: was.id });
        };
        if (!moves(keys)) return rest();
        const id = this._number(layer.anims, key);
        if (!id) {
            this.note('anims:' + layer.ref, 'layer ' + layer.ref + ' plays ' + ANIMATIONS + ' animations: ' + name + ' set at once');
            return rest();
        }
        this._send({ op: 'animate', ref: layer.ref, part: no, anim: id, property: 'uniform', name, keys: keysText(keys),
            loop: loop ? 1 : 0, interp: interp || 'linear' });
        this._moves(layer.anims, key, id, keys, !!loop, rest);
    }
    _number(anims, key) {
        if (anims.has(key)) return anims.get(key).id;
        const used = new Set(Array.from(anims.values(), (m) => m.id));
        for (let id = 1; id <= ANIMATIONS; ++id) if (!used.has(id)) return id;
        return 0;
    }
    _moves(anims, key, id, keys, loop, rest) {
        this._still(anims, key);
        const m = { id, ms: Math.round(keys[keys.length - 1][0]), at: null, loop, rest };
        anims.set(key, m);
        this.moving.add(m);
    }
    _still(anims, key) {
        const m = anims.get(key);
        if (!m) return null;
        anims.delete(key);
        this.moving.delete(m);
        return m;
    }
    link(layer, no, name, val) {
        if (layer.links >= this.caps.links) throw new Error('layer ' + layer.ref + ' has ' + this.caps.links + ' links');
        layer.links++;
        this._send({ op: 'link', ref: layer.ref, part: no, name, value: val.ref });
    }
    bind(ref, no, sampler, asset) {
        const msg = { op: 'bind', ref, sampler, asset };
        if (no) msg.part = no;
        this._send(msg);
    }
    setLayer(ref, o) { this._send(Object.assign({ op: 'set', ref }, o)); }
    drop(ref) {
        const l = this.layers.get(ref);
        if (l) for (const m of l.anims.values()) this.moving.delete(m);
        this.layers.delete(ref);
        this.refs.layer = this.refs.layer.filter((r) => r !== ref);
        this._drop(ref);
    }
}
// Three indices at one point: draws nothing, carries every attribute.
function stub(mesh) {
    const attrs = {};
    for (const a of Object.keys(mesh.attrs)) attrs[a] = { comps: mesh.attrs[a].comps, data: new Float32Array(mesh.attrs[a].comps) };
    return { vertices: 1, indices: new Uint16Array([0, 0, 0]), attrs };
}
module.exports = { Adapter, partState, layout, prelude, geometryBody, vectors, BOUND, MASK };
