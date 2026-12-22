// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Developer tool only. Capture the profiles before transport, compile the
// actual GLES fragment programs and blend each framebuffer in z order.
// The in-memory fixture never starts the producer or opens a display socket.
const { context } = require('../test/fixture');
const Projection = require('../package/javascript/projection');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const assert = require('assert');
const { execFileSync } = require('child_process');
const out = path.resolve(__dirname, '../package/javascript/hud/previews');
const chrome = process.env.CHROME || (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'chromium');

function collect() {
    const ctx = context(), hud = new Projection(ctx), client = hud.client;
    const readings = { rpm: 4250, stage: 'D', gear: 3, oil: 95, coolant: 90, boost: 1.1, torque: 290,
        range: 310, ambient: 18, gLat: 0.42, gLong: -0.3, tyreP: 2.4, tyreT: 30, fuelL: 38, intake: 24 };
    const profiles = {};
    // The position page applies fit, scale and translation after loading
    // this thumbnail. Store it in design coordinates exactly once.
    hud._place = () => {};
    try {
        hud.car.data = () => readings;
        hud.tripMs = 3600000;
        hud.tripKm = 43;
        const raw = hud._raw.bind(hud);
        hud._raw = (k) => Object.prototype.hasOwnProperty.call(readings, k) ? readings[k] : raw(k);
        hud._now = () => new Date(2026, 9, 15, 16, 28);
        hud.sources.block = () => null;
        hud.started = client.ready = client.g65 = true;
        ctx.settings.set('hudTheme', 'classic');
        for (const profile of Projection.PROFILES) {
            ctx.settings.set('hudLayout', profile);
            hud._sync(true);
            hud._tick();
            assert(!client.sock && !hud.failed && !ctx.errors.length, ctx.errors.join(' '));
            profiles[profile] = Array.from(client.layers, ([ref, l]) => ({
                ref, kind: l.kind, opts: l.opts, uniforms: l.uniforms, binds: l.binds,
                raw: l.image && l.image.toString('base64')
            }));
        }
        return profiles;
    } finally { ctx.cleanup(); }
}

// This function is serialised into a local HTML file with all inputs inline.
function compose(profiles) {
    const surface = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
    const gpu = surface(1, 1);
    const gl = gpu.getContext('webgl', { alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL unavailable');
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const vert = 'attribute vec2 p; varying vec2 v_uv; void main(){v_uv=vec2(0.5+p.x*0.5,0.5-p.y*0.5);gl_Position=vec4(p,0.,1.);}';
    const shader = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
    };
    const raw = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const effect = (layer, list) => {
        const o = layer.opts, program = gl.createProgram();
        gpu.width = o.w; gpu.height = o.h;
        gl.viewport(0, 0, o.w, o.h);
        gl.attachShader(program, shader(gl.VERTEX_SHADER, vert));
        gl.attachShader(program, shader(gl.FRAGMENT_SHADER, o.fs));
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
        gl.useProgram(program);
        const point = gl.getAttribLocation(program, 'p');
        gl.enableVertexAttribArray(point);
        gl.vertexAttribPointer(point, 2, gl.FLOAT, false, 0, 0);
        const sizes = { [gl.FLOAT]: 1, [gl.FLOAT_VEC2]: 2, [gl.FLOAT_VEC3]: 3, [gl.FLOAT_VEC4]: 4 };
        const n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; ++i) {
            const info = gl.getActiveUniform(program, i);
            const name = info.name.replace(/\[0\]$/, ''), loc = gl.getUniformLocation(program, info.name);
            if (info.type === gl.SAMPLER_2D) {
                const b = layer.binds['0:' + name], asset = list.find((l) => l.ref === b.asset);
                if (asset.opts.format !== 'r8') throw new Error('Unsupported texture');
                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, asset.opts.w, asset.opts.h, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, raw(asset.raw));
                gl.uniform1i(loc, 0);
            } else {
                const u = layer.uniforms['0:' + name] || layer.uniforms['0:' + info.name];
                if (!u) continue;
                const width = sizes[info.type], values = u.v.trim().split(/\s+/).map(Number);
                gl['uniform' + width + 'fv'](loc, new Float32Array(values.slice(0, width * info.size)));
            }
        }
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        if (gl.getError() !== gl.NO_ERROR) throw new Error('GL error');
        return gpu;
    };
    const result = {};
    for (const [name, list] of Object.entries(profiles)) {
        const surface0 = surface(800, 480), ctx = surface0.getContext('2d');
        ctx.fillStyle = '#070e18'; ctx.fillRect(0, 0, 800, 480);
        list.sort((a, b) => (a.opts.z || 0) - (b.opts.z || 0) || a.ref - b.ref);
        for (const layer of list) {
            const o = layer.opts;
            if (layer.kind === 'asset') continue;
            const pic = layer.kind === 'effect' ? effect(layer, list) : surface(o.iw, o.ih);
            if (layer.kind === 'image') {
                const rgba = new Uint8ClampedArray(raw(layer.raw));
                pic.getContext('2d').putImageData(new ImageData(rgba, o.iw, o.ih), 0, 0);
            }
            ctx.drawImage(pic, o.x, o.y, o.w, o.h);
        }
        const data = ctx.getImageData(120, 100, 560, 128).data;
        const parts = [];
        for (let i = 0; i < data.length; i += 8192) parts.push(String.fromCharCode(...data.slice(i, i + 8192)));
        result[name] = btoa(parts.join(''));
    }
    return result;
}

function pack(w, h, raw) {
    return { w, h, z: zlib.deflateSync(raw, { level: 9 }).toString('base64') };
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g65-local-'));
try {
    const file = path.join(dir, 'preview.html');
    const data = JSON.stringify(collect()).replace(/</g, '\\u003c');
    fs.writeFileSync(file, '<!doctype html><body><pre></pre><script>try {document.querySelector("pre").textContent=JSON.stringify((' +
        compose.toString() + ')(' + data + '))}catch(e){document.querySelector("pre").textContent=e.stack}document.currentScript.remove()</script>');
    const page = execFileSync(chrome, ['--headless', '--no-first-run', '--disable-background-networking', '--disable-extensions',
        '--user-data-dir=' + path.join(dir, 'local'), '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
        '--dump-dom', require('url').pathToFileURL(file).href], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 60000,
        stdio: ['ignore', 'pipe', 'pipe'] });
    const payload = (page.match(/<pre>([\s\S]*?)<\/pre>/) || [null, ''])[1];
    if (!payload.startsWith('{')) throw new Error(payload.slice(0, 500));
    const all = JSON.parse(payload);
    fs.mkdirSync(out, { recursive: true });
    for (const name of Projection.PROFILES) {
        const pixels = Buffer.from(all[name], 'base64');
        assert.strictEqual(pixels.length, 560 * 128 * 4);
        assert(pixels.some((n, i) => i % 4 !== 3 && n > 160), 'Blank ' + name);
        fs.writeFileSync(path.join(out, name + '.json'), JSON.stringify({ small: pack(560, 128, pixels) }) + '\n');
    }
    console.log('Captured ' + Object.keys(all).length + ' instrument profiles from the HUD image and shader layers');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
