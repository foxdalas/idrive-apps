// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// APPROXIMATE preview of the 3D scene on a build host. Not the renderer.
//
// It replays the exact messages our scene sends (recorded from a fake
// cluster-render client) in a small emulator of the protocol-1 subset
// the scene uses (canvases, mesh and effect layers, parts, geometry,
// uniforms, shared values with linear keys, links, binds, render state,
// instancing), drawn with WebGL 2 in a headless Chromium (SwiftShader).
// So our own GLSL runs as written, but nothing here is RAMSES or the
// MGU's GPU: no MSAA, no KOMBI compositing, no optics, other precision.
// Use it to see the scene and to catch shader errors, not to sign off.
//
// What the car refuses or does not play is refused or not played here too
// (the drives of 24 and 25 Dec 2026 lost the lane lines, the ribbon and
// the icon to things this preview drew happily):
//   an array uniform of another length than the shader declares is an error;
//   an animation is its layer's by number, whatever part it plays;
//   an animation that ends when it starts is never applied;
//   with `late`, the display first draws the scene at tEnd: an animation
//   already over by then was never applied either.
//
//   G65_CHROME=<headless chrome> node tools/preview3d.js   (writes previews)
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

function chrome() {
    if (process.env.G65_CHROME && fs.existsSync(process.env.G65_CHROME)) return process.env.G65_CHROME;
    const base = path.join(os.homedir(), 'Library/Caches/ms-playwright');
    const tries = [];
    try {
        for (const d of fs.readdirSync(base)) {
            if (/^chromium_headless_shell/.test(d)) tries.push(path.join(base, d, 'chrome-mac/headless_shell'), path.join(base, d, 'chrome-linux/headless_shell'));
        }
    } catch (e) { /* none */ }
    return tries.find((f) => fs.existsSync(f)) || null;
}
// A fake client: what the scene sends, in order, with the clock.
function recorder(clock) {
    const ops = [];
    let next = 1;
    const caps = { ev: 'hello', canvas: 1, values: 1, nodes: 1, draw: 1, instances: 1, render_state: 1, samplers: 1, curves: 1,
        attributes: 2, part_set: 1, part_order: 1, canvas_samples: 4, canvas_share: 1, uniform_vectors: 256,
        fragment_uniform_vectors: 224 };
    // An event emitter as the real client is: tests play the renderer's
    // scene_layer and scene_refused events through it.
    const c = Object.assign(new (require('events').EventEmitter)(), {
        caps, ready: true, g65: true, ops, retired: [], clock,
        sceneRef: () => next++,
        retire: (ref) => c.retired.push(ref),
        send: (o) => { ops.push({ t: clock(), o }); return true; },
        sendBinary: (type, body) => { ops.push({ t: clock(), bin: type, b: body.toString('base64') }); return true; }
    });
    return c;
}
const EMULATOR = String.raw`
const W = 800, H = 480;
const out = document.getElementById('out'), errs = [];
const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
const gl = cv.getContext('webgl2', { antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true });
const F = { zero: gl.ZERO, one: gl.ONE, src_alpha: gl.SRC_ALPHA, one_minus_src_alpha: gl.ONE_MINUS_SRC_ALPHA, dst_alpha: gl.DST_ALPHA, one_minus_dst_alpha: gl.ONE_MINUS_DST_ALPHA };
const OP = { add: gl.FUNC_ADD, subtract: gl.FUNC_SUBTRACT, reverse_subtract: gl.FUNC_REVERSE_SUBTRACT, min: gl.MIN, max: gl.MAX };
const DF = { less: gl.LESS, less_equal: gl.LEQUAL, equal: gl.EQUAL, not_equal: gl.NOTEQUAL, greater: gl.GREATER, greater_equal: gl.GEQUAL, always: gl.ALWAYS, never: gl.NEVER };
const PRE = { alpha: ['src_alpha', 'one_minus_src_alpha', 'one', 'one_minus_src_alpha', 'add', 'add'], add: ['src_alpha', 'one', 'one', 'one', 'add', 'add'], premultiplied: ['one', 'one_minus_src_alpha', 'one', 'one_minus_src_alpha', 'add', 'add'] };
const objs = new Map(), values = new Map(), canvases = [], layers = [];
let seq = 0;
function prog(vs, fs, tag) {
  const p = gl.createProgram();
  for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) errs.push(tag + (t === gl.VERTEX_SHADER ? ' vs: ' : ' fs: ') + gl.getShaderInfoLog(sh));
    gl.attachShader(p, sh);
  }
  ['a_position', 'a_normal', 'a_texcoord', 'a_color', 'a_texcoord1', 'a_texcoord2', 'a_color1'].forEach((n, i) => gl.bindAttribLocation(p, i, n));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) errs.push(tag + ' link: ' + gl.getProgramInfoLog(p));
  return p;
}
function look(o) {
  const b = PRE[o.blend || 'alpha'] || PRE.alpha;
  return { blend: o.blend !== 'none', src: o.blend_src || b[0], dst: o.blend_dst || b[1], srca: o.blend_src_alpha || b[2], dsta: o.blend_dst_alpha || b[3], op: o.blend_op || b[4], opa: o.blend_op_alpha || b[5],
    depth: o.depth === undefined ? 1 : +o.depth, dfunc: o.depth_func || 'less_equal', dwrite: o.depth_write === undefined ? 1 : +o.depth_write, cull: o.cull || 'back' };
}
function texture(w, h, fmt, data) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  if (fmt === 'r8') gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, data);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  return t;
}
function sampler(t, s, wu, wv) {
  gl.bindTexture(gl.TEXTURE_2D, t);
  const f = /bilinear|linear|trilinear/.test(s || '') ? gl.LINEAR : gl.NEAREST;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
  const W_ = { clamp: gl.CLAMP_TO_EDGE, repeat: gl.REPEAT, mirror: gl.MIRRORED_REPEAT };
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, W_[wu || 'clamp']); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, W_[wv || 'clamp']);
}
function b64(s) { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
function sampleKeys(keys, ms, loop) {
  const k = keys.trim().split(/\s+/).map((x) => { const [t, v] = x.split(':'); return [+t].concat(v.split(',').map(Number)); });
  if (loop) ms %= k[k.length - 1][0];
  if (ms <= k[0][0]) return k[0].slice(1);
  for (let i = 1; i < k.length; i++) if (ms <= k[i][0]) { const a = k[i - 1], b = k[i], f = (ms - a[0]) / (b[0] - a[0]); return a.slice(1).map((x, j) => x + (b[j + 1] - x) * f); }
  return k[k.length - 1].slice(1);
}
function apply(e, T) {
  const o = e.o;
  if (e.bin === 0x46) {
    const b = b64(e.b), dv = new DataView(b.buffer), ref = dv.getUint32(0, true), a = objs.get(ref);
    a.tex = texture(a.w, a.h, a.format, b.subarray(14)); sampler(a.tex, a.sampling, a.wrap_u || a.wrap, a.wrap_v || a.wrap); return;
  }
  if (e.bin === 0x4d) {
    const b = b64(e.b), dv = new DataView(b.buffer), ref = dv.getUint32(0, true), part = dv.getUint32(4, true);
    const nv = dv.getUint32(8, true), ni = dv.getUint32(12, true), mask = b[16];
    const L = objs.get(ref), P = L.parts.get(part);
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    let off = 17; const widths = [[0, 3, 0], [1, 3, 1], [2, 2, 2], [3, 4, 4], [4, 2, 8], [5, 2, 16], [6, 4, 32]];
    for (const [loc, w, bit] of widths) {
      if (bit && !(mask & bit)) continue;
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(b.buffer.slice(off, off + nv * w * 4)), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, w, gl.FLOAT, false, 0, 0); off += nv * w * 4;
    }
    const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(b.buffer.slice(off, off + ni * 2)), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    P.vao = vao; P.count = ni; return;
  }
  switch (o.op) {
  case 'value': if (!values.has(o.ref)) values.set(o.ref, { v: o.v.split(' ').map(Number), anims: new Map() }); else values.get(o.ref).v = o.v.split(' ').map(Number); break;
  case 'asset': objs.set(o.ref, Object.assign({ kind: 'asset' }, o)); break;
  case 'canvas': { const c = Object.assign({ kind: 'canvas', seq: seq++ }, o); c.k = +o.samples === 4 ? 2 : 1; c.fb = gl.createFramebuffer(); c.tex = texture(o.w * c.k, o.h * c.k, 'rgba8', null); sampler(c.tex, c.k > 1 ? 'bilinear' : 'nearest');
    gl.bindFramebuffer(gl.FRAMEBUFFER, c.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, c.tex, 0);
    if (+o.depth) { const rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, o.w * c.k, o.h * c.k); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, rb); }
    c.copyFb = gl.createFramebuffer(); c.copy = texture(o.w, o.h, 'rgba8', null); sampler(c.copy, o.sampling, o.wrap, o.wrap);
    gl.bindFramebuffer(gl.FRAMEBUFFER, c.copyFb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, c.copy, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); objs.set(o.ref, c); canvases.push(c); break; }
  case 'layer': { const l = Object.assign({ seq: seq++, parts: new Map(), uniforms: new Map(), binds: new Map(), links: new Map(), played: new Map() }, o);
    if (o.kind === 'effect') { l.prog = prog(o.vs, o.fs, 'effect ' + o.ref); l.look = look(o); }
    objs.set(o.ref, l); layers.push(l); break; }
  case 'part': { const L = objs.get(o.ref); L.parts.set(o.part, { no: o.part, prog: prog(o.vs, o.fs, 'layer ' + o.ref + ' part ' + o.part), look: look(o), instances: o.instances || 1, drawn: o.count === undefined ? (o.instances || 1) : o.count, visible: o.visible === undefined ? 1 : o.visible, uniforms: new Map(), links: new Map(), binds: new Map(), anims: new Map() }); break; }
  case 'part_set': { const P = objs.get(o.ref).parts.get(o.part); if (o.count !== undefined) P.drawn = o.count; if (o.visible !== undefined) P.visible = o.visible; break; }
  case 'uniform': { const L = objs.get(o.ref), P = o.part ? L.parts.get(o.part) : L; if (sized(P.prog, o)) P.uniforms.set(o.name, { type: o.type, v: o.v.split(' ').map(Number) }); break; }
  case 'link': { const L = objs.get(o.ref), P = o.part ? L.parts.get(o.part) : L; P.links.set(o.name, o.value); break; }
  case 'bind': { const L = objs.get(o.ref), P = o.part ? L.parts.get(o.part) : L; P.binds.set(o.sampler, o.asset); break; }
  case 'animate': { if (values.has(o.ref)) values.get(o.ref).anims.set(o.anim, { keys: o.keys, t: e.t, loop: +o.loop });
    else { const L = objs.get(o.ref); if (!L.played.has(o.anim) && L.played.size >= 16) errs.push('layer ' + o.ref + ': more than 16 animations'); L.played.set(o.anim, { part: o.part || 0, name: o.name, keys: o.keys, t: e.t, loop: +o.loop }); } break; }
  case 'stop': { const a = values.has(o.ref) ? values.get(o.ref).anims : objs.get(o.ref).played; if (!a.delete(o.anim)) errs.push('stop ' + o.ref + ': no such animation ' + o.anim); break; }
  case 'set': { const L = objs.get(o.ref); if (L) Object.assign(L, o); break; }
  case 'drop': objs.delete(o.ref); break;
  }
}
// RAMSES sets an array uniform only whole.
const WIDTHS = { [gl.FLOAT]: 1, [gl.FLOAT_VEC2]: 2, [gl.FLOAT_VEC3]: 3, [gl.FLOAT_VEC4]: 4 };
function sized(p, o) {
  for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
    const u = gl.getActiveUniform(p, i), want = u.size * (WIDTHS[u.type] || 0), got = o.v.split(' ').length;
    if (u.size > 1 && want && u.name.replace(/\[0\]$/, '') === o.name && got !== want) {
      errs.push('layer ' + o.ref + ' part ' + o.part + ' ' + o.name + ': ' + got + ' numbers for ' + want);
      return false;
    }
  }
  return true;
}
// Whether the display ever applied the animation by T.
function plays(a, T) {
  const t = a.keys.trim().split(/\s+/).map((k) => +k.split(':')[0]), end = t[t.length - 1];
  return end > t[0] && !(LATE && !a.loop && a.t + end <= T);
}
function valueAt(ref, T) {
  const v = values.get(ref); let cur = v.v;
  for (const a of v.anims.values()) if (plays(a, T)) cur = sampleKeys(a.keys, T - a.t, a.loop);
  return cur;
}
function setUniforms(p, P, T, L) {
  const all = new Map(P.uniforms);
  for (const a of L.played.values()) if (a.part === (P === L ? 0 : P.no) && plays(a, T)) all.set(a.name, { v: sampleKeys(a.keys, T - a.t, a.loop) });
  for (const [n, ref] of P.links) all.set(n, { v: valueAt(ref, T) });
  const cnt = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < cnt; i++) {
    const info = gl.getActiveUniform(p, i), name = info.name.replace(/\[0\]$/, ''), loc = gl.getUniformLocation(p, info.name);
    const u = all.get(name); if (!u) continue;
    const v = new Float32Array(u.v);
    switch (info.type) {
    case gl.FLOAT: gl.uniform1fv(loc, v); break; case gl.FLOAT_VEC2: gl.uniform2fv(loc, v); break;
    case gl.FLOAT_VEC3: gl.uniform3fv(loc, v); break; case gl.FLOAT_VEC4: gl.uniform4fv(loc, v); break;
    case gl.FLOAT_MAT4: gl.uniformMatrix4fv(loc, false, v); break;
    }
  }
}
function state(lk) {
  if (lk.blend) { gl.enable(gl.BLEND); gl.blendFuncSeparate(F[lk.src], F[lk.dst], F[lk.srca], F[lk.dsta]); gl.blendEquationSeparate(OP[lk.op], OP[lk.opa]); } else gl.disable(gl.BLEND);
  if (lk.depth) { gl.enable(gl.DEPTH_TEST); gl.depthFunc(DF[lk.dfunc]); gl.depthMask(!!lk.dwrite); } else { gl.disable(gl.DEPTH_TEST); gl.depthMask(false); }
  if (lk.cull === 'none' || NOCULL) gl.disable(gl.CULL_FACE); else { gl.enable(gl.CULL_FACE); gl.cullFace(lk.cull === 'front' ? gl.FRONT : gl.BACK); }
}
function binds(p, P) {
  let unit = 0;
  for (const [s, ref] of P.binds) { const a = objs.get(ref); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, a.kind === 'canvas' ? a.copy : a.tex); gl.uniform1i(gl.getUniformLocation(p, s), unit); unit++; }
}
const quad = (() => { const vao = gl.createVertexArray(); gl.bindVertexArray(vao); const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null); return vao; })();
const flip = prog('#version 300 es\nin vec2 a_position; out vec2 v; void main(){ v = a_position; gl_Position = vec4(a_position * 2.0 - 1.0, 0.0, 1.0); }',
  '#version 300 es\nprecision highp float; uniform sampler2D s; in vec2 v; out vec4 o; void main(){ o = texture(s, vec2(v.x, 1.0 - v.y)); }', 'flip');
const KL = { ambient: 0, content: 1, overlay: 2, alert: 3 };
function ordered(list) { return list.slice().sort((a, b) => (KL[a.class || 'content'] - KL[b.class || 'content']) || ((a.z || 0) - (b.z || 0)) || (a.seq - b.seq)); }
function drawLayer(l, fbH, T) {
  if (l.visible === 0) return;
  if (l.kind === 'mesh') {
    gl.clear(gl.DEPTH_BUFFER_BIT);
    for (const no of Array.from(l.parts.keys()).sort((a, b) => a - b)) {
      const P = l.parts.get(no); if (!P.vao || !P.visible || !P.drawn) continue;
      gl.useProgram(P.prog); state(P.look); setUniforms(P.prog, P, T, l); binds(P.prog, P);
      gl.bindVertexArray(P.vao); gl.drawElementsInstanced(gl.TRIANGLES, P.count, gl.UNSIGNED_SHORT, 0, P.drawn);
    }
  } else if (l.kind === 'effect') {
    gl.useProgram(l.prog); state(Object.assign({}, l.look, { depth: 0, cull: 'none' }));
    const w = l.w, h = l.h, x = l.x, y = l.y; // u_mvp: unit quad onto the rect, top-left origin, viewport = rect
    l.uniforms.set('u_mvp', { v: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, -1, -1, 0, 1] });
    setUniforms(l.prog, l, T, l); binds(l.prog, l);
    gl.bindVertexArray(quad); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}
function viewport(l, tw, th) { const x = l.x || 0, y = l.y || 0, w = l.w || tw, h = l.h || th; gl.viewport(x, th - y - h, w, h); }
function frame(T) {
  for (const c of canvases.sort((a, b) => a.seq - b.seq)) {
    // samples 4: drawn 2x2 a pixel, the copy their box average (the
    // bilinear tap at the centre of each 2x2 block).
    gl.bindFramebuffer(gl.FRAMEBUFFER, c.fb); gl.viewport(0, 0, c.w * c.k, c.h * c.k);
    const cc = (c.clear || '0 0 0 0').split(' ').map(Number); gl.clearColor(cc[0], cc[1], cc[2], cc[3]); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    for (const l of ordered(layers.filter((x) => x.canvas === c.ref && objs.has(x.ref)))) { gl.viewport(0, 0, c.w * c.k, c.h * c.k); drawLayer(l, c.h, T); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, c.copyFb); gl.viewport(0, 0, c.w, c.h); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    gl.useProgram(flip); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, c.tex); gl.uniform1i(gl.getUniformLocation(flip, 's'), 0);
    gl.bindVertexArray(quad); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 1); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  for (const l of ordered(layers.filter((x) => !x.canvas && objs.has(x.ref)))) { viewport(l, W, H); drawLayer(l, H, T); }
}
try { for (const e of OPS) apply(e, T_END); frame(T_END); } catch (e) { errs.push('emulator: ' + e.stack); }
if (NOCULL) for (const c of canvases) { gl.bindFramebuffer(gl.FRAMEBUFFER, c.fb); const q = new Uint8Array(c.w * c.h * 4); gl.readPixels(0, 0, c.w, c.h, gl.RGBA, gl.UNSIGNED_BYTE, q); const m = [0, 0, 0, 0]; let n = 0; for (let i = 0; i < q.length; i += 4) { for (let k = 0; k < 4; k++) m[k] = Math.max(m[k], q[i + k]); if (q[i] || q[i + 1] || q[i + 2]) n++; } errs.push('canvas ' + c.ref + ' max ' + m + ' lit ' + n); }
gl.bindFramebuffer(gl.FRAMEBUFFER, null);
const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
let s = ''; for (let i = 0; i < px.length; i += 30000) s += String.fromCharCode.apply(null, px.subarray(i, i + 30000));
out.textContent = JSON.stringify({ errors: errs, glErr: gl.getError(), px: btoa(s) });
`;
// Renders the recorded ops at time tEnd (ms on the recorder's clock);
// late: the display draws them for the first time then.
function render(ops, tEnd, late) {
    const bin = chrome();
    if (!bin) throw new Error('no headless Chromium: set G65_CHROME');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g65pv-'));
    const html = path.join(dir, 'p.html');
    fs.writeFileSync(html, '<html><body><pre id="out"></pre><script>const NOCULL=' + (process.env.NOCULL ? 1 : 0) + ';const LATE=' + (late ? 1 : 0) + ';const OPS=' + JSON.stringify(ops) + ';const T_END=' +
        tEnd + ';' + EMULATOR + '</script></body></html>');
    const dom = execFileSync(bin, ['--headless', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
        '--disable-gpu-sandbox', '--allow-file-access-from-files', '--dump-dom', 'file://' + html],
    { maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    fs.rmSync(dir, { recursive: true, force: true });
    const m = /<pre id="out">([^<]*)<\/pre>/.exec(dom);
    if (!m) throw new Error('preview: no output');
    const r = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
    const raw = Buffer.from(r.px, 'base64');
    // GL rows are bottom-up.
    const rgba = Buffer.alloc(raw.length);
    for (let y = 0; y < 480; ++y) raw.copy(rgba, y * 3200, (479 - y) * 3200, (480 - y) * 3200);
    return { errors: r.errors, rgba, w: 800, h: 480 };
}
function png(w, h, rgba) {
    const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
    const crc = (b) => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
    const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
    const raw = Buffer.alloc((w * 4 + 1) * h);
    for (let y = 0; y < h; ++y) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// The keys a message gives a uniform or a value: an animation's, or the
// one of a value set at once.
const keysOf = (o) => o.keys || '0:' + o.v.split(' ').join(',');
module.exports = { chrome, recorder, render, png, keysOf };

if (require.main === module) {
    const scenes = require('./preview3d-scenes');
    const outDir = process.argv[2] || path.join(process.cwd(), 'previews');
    fs.mkdirSync(outDir, { recursive: true });
    for (const s of scenes.list()) {
        const r = scenes.run(s);
        if (r.errors.length) { console.error(s.name, r.errors.join('\n')); process.exitCode = 1; }
        const f = path.join(outDir, s.name + '.png');
        fs.writeFileSync(f, png(r.w, r.h, r.rgba));
        console.log(f);
    }
}
