// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65 3D scene on the HUD: canvases, composites and the elements,
// built on each renderer connection and fed with state changes only.
// Per-frame motion (camera, road pose, fades) is renderer animation.
const { Adapter } = require('./adapter');
const pack = require('./pack');
const road = require('./road');
const compose = require('./compose');
const mix = require('./mix');
const anim = require('./anim');
const sweep = require('./lanesweep');
const camera = require('./camera');
const { EDGES } = require('./bend');

// Lane boundary width scale per camera, inner / outer (AppSettingsModel
// camera.laneBoundaryWidth).
const WSCALE = { DEFAULT: [0.8, 0.9], MANEUVER: [1, 1.4], PREVIEW: [0.8, 1.2], HIGHWAY: [0.8, 1.2] };
// The dashes' motion (travel()): one animation's length, how long before its
// end the next is sent, the change of speed (m/s) that sends one sooner, at
// most every DASH_EVERY; standing below DASH_MIN, moving
// again from DASH_START.
const DASH_MS = 20000, DASH_LEAD = 5000, DASH_STEP = 0.3, DASH_EVERY = 250, DASH_MIN = 0.3, DASH_START = 0.5;
// The dynamic road under the big lane change arrow (Part C §5.1).
const ARROW_DIM = 0.5, ARROW_DIM_MS = 500;
const ROAD_LAYER_Z = { background: 100, lanes: 150, markings: 200, markingsFade: 201, highlight: 300, cover: 350, ramps: 500 };
// Scene settings the G65 app writes once (Part C §5–6; donor
// defaults.json AppSettingsModel: msaaMask, colorMask, screenMask).
const SETTINGS = {
    boundaryBG: { Width: 1, WidthExtension: -1, Gradient: 1 },
    rampsDepth: 0.15,
    spotMask: { position: [0, 0], scale: [1, 0.5], fading: [1, 2] },
    colorMask: [-1, -1],
    screenMask: { visible: 1, gradientLength: 50, positionY: 13, opacity: 1 }
};

function uniformDefaults(el, src) {
    const out = {};
    const names = new Set();
    src.replace(/uniform\s+\w+\s+(u_\w+)\s*;/g, (m, n) => names.add(n));
    for (const n of Object.keys(el.uniforms)) {
        if (!names.has(n)) continue;
        const u = el.uniforms[n];
        if (u.value === null) continue;
        const v = Array.isArray(u.value) ? u.value : [typeof u.value === 'boolean' ? (u.value ? 1 : 0) : u.value];
        out[n] = v.map(Number);
    }
    return out;
}
const TYPE = { 1: null, 2: 'vec2', 3: 'vec3', 4: 'vec4' };

// The bend's sections (bend.js) of a straight road.
const STRAIGHT = EDGES.slice(1).map(() => 0);
class Scene3D {
    constructor(client, log, file) {
        this.client = client;
        this.log = log || { info() {}, warn() {} };
        this.pack = pack.open(file);
        this.adapter = new Adapter(client, this.log);
        this.state = { wscale: WSCALE.DEFAULT.concat([0]), camState: 'DEFAULT', camera: camera.params(camera.STATES.DEFAULT), pose: [0, 0, 0], bend: STRAIGHT, brightness: 0, scene: 'EMPTY',
            colorize: [0, 0, 0], mask: 'NO_MASK', road: null, roadFading: 'dynamic', vignette: 1, maskAll: 0, screenMask: SETTINGS.screenMask.visible };
        // Its canvases drawn the lighter way (a test): taken when made.
        this.light = false;
        this.built = false;
        // Being made: some of it is on the renderer.
        this.partial = false;
        this.gaps = new (require('./gaps').Gaps)(this.log);
        const { Icon } = require('./icon');
        const { Carpet } = require('./acc');
        this.icon = new Icon(this);
        this.carpet = new Carpet(this);
        const { Lateral } = require('./lateral');
        this.lateral = new Lateral(this);
        const { Ribbon } = require('./ribbon');
        this.ribbon = new Ribbon(this);
        const camstate = require('./camstate');
        this.cams = new camstate.CameraStates();
        const wt = {};
        for (const k of Object.keys(WSCALE)) wt[k] = WSCALE[k].concat([0]);
        this.wlink = new camstate.Linked(wt);
        const { Rabbits } = require('./rabbits');
        this.rabbits = new Rabbits(this);
        const { StopLine } = require('./stopline');
        this.stopLine = new StopLine(this);
        this.elements = [this.lateral, this.ribbon, this.carpet, this.rabbits, this.stopLine, this.icon];
    }
    // A scene texture as a renderer asset, once per connection.
    texture(name) {
        if (this.textures.has(name)) return this.textures.get(name);
        const t = this.pack.texture(name);
        let px = t.pixels, format = 'r8';
        if (t.format !== 'r8') {
            format = 'rgba8';
            const n = t.w * t.h, out = Buffer.alloc(n * 4, 255);
            for (let i = 0; i < n; ++i) px.copy(out, i * 4, i * 3, i * 3 + 3);
            px = out;
        }
        const wrap = (w) => ({ Repeat: 'repeat', Mirror: 'mirror' })[w] || 'clamp';
        const ref = this.adapter.asset({ format, w: t.w, h: t.h, sampling: 'bilinear', wrap_u: wrap(t.wrapU), wrap_v: wrap(t.wrapV) }, px);
        this.textures.set(name, ref);
        return ref;
    }
    // Whether the renderer offers what the scene needs at all.
    able() {
        const missing = this.adapter.missing();
        if (missing.length) this.adapter.note('protocol', '3D scene off: the renderer lacks ' + missing.join(', '));
        return !missing.length;
    }
    // A new connection: make everything again from the state we hold, at
    // once. The app makes it a step at a time (making()).
    build() {
        this.adapter.reset();
        this.built = false;
        if (!this.able()) return false;
        for (const s = this.making(); !s.next().done;);
        return true;
    }
    // The same in steps, one a next(), so that the app's timers (its
    // heartbeat, the 3D lease) run between them. Nothing else of the scene
    // may be used until it is done. Left part way: teardown() drops what
    // was sent.
    * making() {
        this.built = false;
        yield* this.checking();
        this.adapter.reset();
        this.partial = true;
        yield* this._make();
        this.partial = false;
        this.built = true;
        this._applyRoad(true);
    }
    // Preflight: the whole scene made against the hello's limits with
    // nothing sent, so a part the display would refuse stops the scene
    // before any canvas or layer exists. Once for a renderer's limits:
    // made again, the scene is the same.
    * checking() {
        const a = this.adapter;
        a.reset();
        const limits = JSON.stringify(a.caps);
        if (this.passed === limits) return;
        a.dry = [];
        a.dryRef = 0;
        try {
            this.pack.used();
            yield;
            yield* this._make();
        } finally {
            a.dry = null;
            a.reset();
        }
        this.passed = limits;
        yield;
    }
    * _make() {
        const a = this.adapter;
        this.sent = new Map();
        this.camVal = a.value('vec4', this.state.camera);
        this.poseVal = a.value('vec4', [this.state.pose[0], this.state.pose[1], this.state.pose[2], this.state.bend[0]]);
        this.bendVal = a.value('vec4', this.state.bend.slice(1));
        this.roadVal = a.value('vec4', [0, 0, 0, 0]);
        this.onRoad = [];               // the parts that lie on the road
        this.lineRows = null;
        this.lined = false;
        this.brightVal = a.value('float', [this.state.brightness]);
        this.dashVal = a.value('float', [0]);
        this.frontVal = a.value('vec3', sweep.REST);
        this.shiftTrack = null;
        this.arrowBig = this.dimmed = false;
        this.dash = { phase: 0, rate: 0, speed: 0, period: null, sent: null };
        // The G65 driving frame (PROTOCOL.md "Canvas passes"): R the road,
        // D what drives over it, in R's buffers.
        this.canvasR = a.canvas({ w: 800, h: 240, depth: 1, clear: '0 0 0 1', samples: 4, light: this.light });
        this.canvasD = a.canvas({ w: 800, h: 240, depth: 1, clear: '0 0 0 0', samples: 4, share: this.canvasR, light: this.light });
        this.roadLayers = new Map();
        this.textures = new Map();
        this._buildComposites();
        yield;
        for (const e of this.elements) {
            e.build();
            yield;
        }
        this._buildVignette();
        // The road's parts come with the road; the preflight makes one of each.
        if (a.dry) for (const e of road.ELEMENTS) this._roadPart(e, this._roadLayer(e), 0);
        yield;
    }
    // What places a part on the road (glsl.js POSE).
    linkPose(l, no) {
        this.adapter.link(l, no, 'u_pose', this.poseVal);
        this.adapter.link(l, no, 'u_bend', this.bendVal);
        this.adapter.link(l, no, 'u_along', this.roadVal);
        this.onRoad.push([l, no]);
        if (this.lineRows) this.adapter.uniform(l, no, 'u_line', 'vec4', this.lineRows);
    }
    // The road along the car's map (mapline.js): its points for every part on
    // the road, with the car's place on them, in one frame.
    line(u, now) {
        if (!this.built) return;
        this.lined = true;
        if (u.points) {
            this.lineRows = [].concat(...u.points.map((p) => [Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000]));
            for (const [l, no] of this.onRoad) this.adapter.uniform(l, no, 'u_line', 'vec4', this.lineRows);
        }
        this.adapter.animate(this.roadVal, 1, u.keys);
    }
    // Everything on the renderer dropped; build() makes it again.
    teardown() {
        if (this.built || this.partial) this.adapter.dropAll();
        this.built = this.partial = false;
    }
    _buildComposites() {
        const a = this.adapter, F = compose.FRAME;
        const el = this.pack.element('RoadMasking/pivot_Rotation/pivot_Position/MaskingPath');
        this.maskLayer = a.mesh({ x: F.x, y: F.y, w: F.w, h: F.h, class: 'content', z: -20, long: true });
        a.part(this.maskLayer, 1, { vs: compose.MASK_VS, fs: compose.MASK_FS, state: el.state, instances: compose.MASK_CAP });
        a.link(this.maskLayer, 1, 'u_cam', this.camVal);
        this.linkPose(this.maskLayer, 1);
        a.bind(this.maskLayer.ref, 1, 'u_road', this.canvasR);
        const s = SETTINGS.screenMask;
        this._uniforms(this.maskLayer, 1, { u_IsSceneMask: [this.state.screenMask], u_GradientLength: [s.gradientLength],
            u_MaskPositionY: [s.positionY], u_SceneMaskOpacity: [s.opacity] });
        a.geometry(this.maskLayer, 1, this.pack.mesh(el.mesh));
        this.maskWidth = null;
        this._applyMask(0);
        const off = this.pack.element('Offscreen_MSAA/OffscreenPlane');
        const st = require('./adapter').partState(off.state);
        this.driveLayer = a.effect({ x: F.x, y: F.y, w: F.w, h: F.h, class: 'content', z: -19, long: true, vs: compose.DRIVE_VS,
            fs: compose.DRIVE_FS, blend: st.blend, blend_src: st.blend_src, blend_dst: st.blend_dst,
            blend_src_alpha: st.blend_src_alpha, blend_dst_alpha: st.blend_dst_alpha, blend_op: st.blend_op,
            blend_op_alpha: st.blend_op_alpha });
        a.bind(this.driveLayer, 0, 'u_drive', this.canvasD);
    }
    // The vignette (compose.js R352) in the driving canvas at its G65
    // order 420: Interface_Vignette Opacity vignetteOpacityShud 1, Scale
    // (1, 1) inverted by its logic, Offset (0, 0), mirrored; MaskAll
    // follows the scene type (sceneType()).
    _buildVignette() {
        const a = this.adapter, el = this.pack.element('Vignette_sHUD/TRANSFORM_Vignette01/Vignette'), u = el.uniforms;
        const l = this.vignetteLayer = a.mesh({ canvas: this.canvasD, class: 'content', z: 420, long: true });
        a.part(l, 1, { vs: compose.VIGNETTE_VS, fs: compose.VIGNETTE_FS, state: el.state, use: { Position: 'xyz' } });
        const inv = (v) => v.map((x) => (x ? 1 / x : 0));
        this._uniforms(l, 1, { u_Scale: inv(u.u_Scale.value), u_Offset: u.u_Offset.value, u_IsMirrored: [u.u_IsMirrored.value ? 1 : 0] });
        a.bind(l.ref, 1, 'u_VignetteTexture', this.texture('T_Vignette_sHUD_Mask01'));
        a.geometry(l, 1, compose.VIGNETTE_QUAD);
        // Opacity is only ever set, never animated: a plain uniform, no
        // animation for the renderer to keep.
        a.uniform(l, 1, 'u_Opacity', null, this.state.vignette);
        a.animateUniform(l, 1, 'u_SceneMask', [[0, this.state.maskAll || 0]]);
    }
    // Vignette opacity (Interface_Vignette Opacity), at once.
    vignette(v) {
        this.state.vignette = v;
        if (this.built) this.adapter.uniform(this.vignetteLayer, 1, 'u_Opacity', null, v);
    }
    // The screen mask at the top of the frame (RoadMasking.ScreenMask.Visibility).
    screenMask(on) {
        this.state.screenMask = on ? 1 : 0;
        if (this.built) this._uniforms(this.maskLayer, 1, { u_IsSceneMask: [this.state.screenMask] });
    }
    _uniforms(layer, no, dict) {
        for (const n of Object.keys(dict)) {
            const v = dict[n], key = layer.ref + ':' + no + ':' + n, s = v.join(' ');
            if (this.sent.get(key) === s) continue;
            this.sent.set(key, s);
            this.adapter.uniform(layer, no, n, v.length > 4 ? 'vec4' : TYPE[v.length], v.length === 1 ? v[0] : v);
        }
    }
    // A camera state machine sample (camstate.js): u_cam keys, the icon's
    // per-camera scale and the lane boundary widths follow it.
    cameraInput(i, travel, now) {
        const r = this.cams.update(i, travel, now);
        if (!r) return null;
        this.camera(r.keys);
        this.icon.camera(r, now);
        // Lane boundary widths: linear in the shared progress.
        const st = this.state;
        st.camState = r.state;
        const keys = this.wlink.step(r);
        st.wscale = this.wlink.cur;
        if (keys.length > 1 || keys[0].slice(1).join() !== (st.wsent || '')) {
            st.wsent = keys[keys.length - 1].slice(1).join();
            for (const [key, l] of this.roadLayers) {
                if (key !== 'markings' && key !== 'markingsFade') continue;
                for (let no = 1; no <= l.made; ++no) this.adapter.animateUniform(l, no, 'u_wscale', keys);
            }
        }
        for (const e of this.elements) if (e.camera && e !== this.icon) e.camera(r, now);
        return r;
    }
    // Camera (L, d + τ, β, η) along keys [[ms, …], …] (camstate.js).
    camera(keys) {
        this.state.camera = keys[keys.length - 1].slice(1);
        if (this.built) this.adapter.animate(this.camVal, 1, keys);
    }
    // Road pose in scene terms (Px, Pz, θ°), moved to over ms linearly.
    // The road is straight again at once.
    pose(p, ms, now) {
        const from = this.state.pose;
        this.state.pose = p;
        this.unbend();
        if (this._shifted(now)) {
            this.poseTrack = { keys: ms > 0 ? anim.linear(from, p, ms) : [[0].concat(p)], start: now };
            return this._poseSend(now);
        }
        if (!this.built) return;
        if (ms > 0) this.adapter.animate(this.poseVal, 1, anim.linear(from.concat([0]), p.concat([0]), ms));
        // At once: one key ends any running animation (Adapter.animate).
        else this.adapter.animate(this.poseVal, 1, [[0].concat(p, [0])]);
    }
    // A dynamic road update (dynamic.js): new rows and/or the pose,
    // interpolated by the renderer along the given keys.
    dynamic(u, now) {
        // The road's edges with its rows, in one frame: a lane that comes
        // or goes (lanesweep.js).
        if (u.sweep) this.state.edges = u.sweep.edges;
        if (u.model) this.road(u.model);
        else if (u.sweep) this._applyRoad();
        if (u.sweep && this.built) this.adapter.animate(this.frontVal, 1, u.sweep.keys);
        if (!u.pose) return;
        const p = u.pose;
        this.state.pose = p.pose;
        // A bent road: the pose and the bend share the value, so its keys
        // carry both from where each is.
        this.poseTrack = { keys: p.keys || [[0].concat(p.pose)], start: now };
        if (this.bendTrack || this._shifted(now)) return this._poseSend(now);
        if (!this.built) return;
        if (!p.keys) return this.adapter.animate(this.poseVal, 1, [[0].concat(p.pose, [0])]);
        this.adapter.animate(this.poseVal, 1, p.keys.map((k) => k.concat([0])));
    }
    // The road's bend (bend.js: its sections, 1/m, left positive) moved to ks
    // over ms linearly from where it is: u_pose.w and u_bend, which every
    // road-frame shader bends by (glsl.js roadToScene).
    bend(ks, ms, now) {
        this.bendTrack = { keys: anim.linear(this._bendAt(now), ks, ms), start: now };
        this.state.bend = ks;
        this._poseSend(now);
        if (this.built) this.adapter.animate(this.bendVal, 1, this.bendTrack.keys.map((k) => [k[0]].concat(k.slice(2))));
    }
    // The road moved sideways, z metres to the left, eased over ms: an
    // emergency corridor's (Part C §1), on top of the pose.
    shift(z, ms, now) {
        const at = this.shiftTrack ? anim.sample(this.shiftTrack.keys, now - this.shiftTrack.start) : [0];
        this.shiftTrack = { keys: anim.eased(at, [z], ms), start: now, ms };
        this._poseSend(now);
    }
    _shifted(now) {
        const s = this.shiftTrack;
        return !!s && (now - s.start < s.ms || s.keys[s.keys.length - 1][1] !== 0);
    }
    // Not along the map any more, at once.
    unline() {
        if (this.built && this.lined) this.adapter.animate(this.roadVal, 1, [[0, 0, 0, 0, 0]]);
        this.lined = false;
    }
    // Straight at once, where the pose is.
    straighten(now) {
        this.unline();
        if (!this.bendTrack && this.state.bend === STRAIGHT) return;
        this.bendTrack = { keys: [[0].concat(STRAIGHT)], start: now };
        this._poseSend(now);
        this.unbend();
    }
    // Straight; its first section, in the pose's value, is sent by whoever
    // sets the pose next.
    unbend() {
        if (this.built && this.state.bend !== STRAIGHT) this.adapter.animate(this.bendVal, 1, [[0].concat(STRAIGHT.slice(1))]);
        this.bendTrack = this.poseTrack = null;
        this.unline();
        this.state.bend = STRAIGHT;
    }
    _bendAt(now) {
        const b = this.bendTrack;
        return b ? anim.sample(b.keys, now - b.start) : this.state.bend;
    }
    // One animation of the pose value from its tracks (pose, bend, shift):
    // a key wherever one of them has one left.
    _poseSend(now) {
        if (!this.built) return;
        const P = this.poseTrack || { keys: [[0].concat(this.state.pose)], start: now };
        const B = this.bendTrack || { keys: [[0].concat(this.state.bend)], start: now };
        const S = this.shiftTrack || { keys: [[0, 0]], start: now };
        const tp = now - P.start, tb = now - B.start, ts = now - S.start;
        const times = new Set([0]);
        for (const k of P.keys) if (k[0] > tp) times.add(Math.round(k[0] - tp));
        for (const k of B.keys) if (k[0] > tb) times.add(Math.round(k[0] - tb));
        for (const k of S.keys) if (k[0] > ts) times.add(Math.round(k[0] - ts));
        this.adapter.animate(this.poseVal, 1, Array.from(times).sort((a, b) => a - b).map((t) => {
            const p = anim.sample(P.keys, tp + t);
            return [t, p[0], p[1] + anim.sample(S.keys, ts + t)[0], p[2], anim.sample(B.keys, tb + t)[0]];
        }));
    }
    // Road brightness (Part C §5.1) towards `to` over ms, from where it is.
    brightness(to, ms, now) {
        const at = this._brightAt(now);
        this.state.brightness = to;
        this.brightAnim = { keys: anim.eased([at], [to], ms), start: now };
        if (this.built) this.adapter.animate(this.brightVal, 1, this.brightAnim.keys);
    }
    // The dashes stand on the road, as the G65's do in its map: they come
    // towards the car at its speed (m/s). The renderer plays it: one
    // animation of DASH_MS, sent again when the speed has changed by
    // DASH_STEP or it is about to end. Without a dashed line painted, or
    // standing, nothing moves and nothing is sent. A stop is sent at once,
    // a start no sooner than DASH_EVERY after it.
    travel(speed, now) {
        if (!this.built) return;
        const d = this.dash, period = this.state.road && this.state.road.dashPeriod;
        const v = period && Number.isFinite(speed) && speed > (d.speed ? DASH_MIN : DASH_START) ? speed : 0;
        const age = d.sent === null ? Infinity : now - d.sent;
        if (period === d.period && !(v && age >= DASH_MS - DASH_LEAD)) {
            if (v === d.speed) return;
            if (v && (age < DASH_EVERY || (d.speed && Math.abs(v - d.speed) < DASH_STEP))) return;
        }
        // Where the running animation is now; whole periods look the same.
        if (d.sent !== null) d.phase = (d.phase + d.rate * Math.min(Math.max(0, age), DASH_MS)) % 1;
        d.rate = v ? v / period / 1000 : 0;
        d.speed = v;
        d.period = period;
        d.sent = now;
        this.adapter.animate(this.dashVal, 1, v ? anim.linear([d.phase], [d.phase + d.rate * DASH_MS], DASH_MS) : [[0, d.phase]], null, now);
    }
    _maskAllAt(now) {
        const m = this.maskAllAnim;
        return m ? anim.sample(m.keys, now - m.start)[0] : this.state.maskAll || 0;
    }
    _brightAt(now) {
        const b = this.brightAnim;
        return b ? anim.sample(b.keys, now - b.start)[0] : this.state.brightness;
    }
    // Scene colours of the road (§6.2), set at once.
    colorize(cs) {
        this.state.colorize = cs;
        this._applyRoad(false);
    }
    // Another theme: the road's colours are all that differs between the
    // G65's themes in the scene (test/tokens033.js), set at once.
    theme() { this._applyRoad(); }
    // A road model (road.js), with its fading kind ('static'/'dynamic').
    road(model) {
        this.state.road = road.build(model);
        this.state.roadFading = model.fading || 'dynamic';
        this.state.centre = model.centre || null;
        this._applyRoad(false);
    }
    mask(type, now) {
        this.state.mask = type;
        this.maskAt = now;
        if (this.built) this._applyMask(now);
    }
    _applyMask(now) {
        const a = this.adapter, l = this.maskLayer, m = compose.MASK[this.state.mask];
        const rows = m && this.state.centre ? compose.maskRows(compose.reduced(this.state.centre)) : [];
        const parts = road.chunks(rows, 3, compose.MASK_CAP);
        const key = JSON.stringify(rows);
        if (key !== this.maskKey) {
            this.maskKey = key;
            if (parts.length) parts[0].arrays.forEach((v, i) => a.uniform(l, 1, 'u_i' + i, 'vec4', v));
        }
        this._uniforms(l, 1, { u_IsPathMasking: [rows.length ? 1 : 0] });
        a.count(l, 1, rows.length || 1);
        if (m) {
            // From where it is; road pieces that come meanwhile leave it be.
            const w = this.maskWidth, to = m.join(' ');
            if (w && w.to === to) return;
            const from = w ? anim.sample(w.keys, now - w.start) : m;
            this.maskWidth = { to, keys: anim.eased(from, m, w ? compose.MASK.ANIMATION_MS : 0), start: now };
            a.animateUniform(l, 1, 'u_mask', this.maskWidth.keys);
        }
    }
    _roadUniforms(e) {
        const colors = mix.road(this.pack, this.state.colorize), cs = this.state.colorize;
        const f = road.fading(this.state.roadFading);
        const T = road.CONFIG.dashLength + road.CONFIG.dashSpacing, edges = this.state.roadFading === 'dynamic' && this.state.edges || sweep.NONE;
        switch (e.key) {
        case 'lanes': return { u_Color_Lane: colors.RoadSurface, u_Opacity: [1], u_edge: edges };
        case 'background': return { u_Color_Lane: colors.RoadSurface, u_Opacity: [1], u_edge: edges, u_Width: [SETTINGS.boundaryBG.Width],
            u_AddWidth: [SETTINGS.boundaryBG.WidthExtension], u_EdgeGradient: [SETTINGS.boundaryBG.Gradient] };
        case 'markings': case 'markingsFade': return { u_Color_BoundaryMarkings: colors.LaneMarking,
            u_Color_BoundaryMarkingsTwo: colors.LaneMarkingTwo, u_Dash_TotalLength: [T], u_Dash_Limit: [road.CONFIG.dashLength / T],
            u_DashGradient: [road.CONFIG.dashGradient], u_Opacity: [1], u_EnableColorGradient: [cs[1]],
            u_EnableColorGradient2: [cs[2]], u_ColorGradient: SETTINGS.colorMask, u_ColorGradientOffsetY: [0],
            u_MaskPosition: SETTINGS.spotMask.position, u_MaskScale: SETTINGS.spotMask.scale,
            u_MaskFade: SETTINGS.spotMask.fading, u_Resolution: this.adapter.caps.msaa ? [1600, 480] : [800, 240], u_wscale: this.state.wscale, u_edge: edges };
        case 'highlight': return { u_Opacity: [f.highlightOpacity] };
        case 'cover': {
            const c = f.cover || { position: 3, smoothness: 0.05, width: 100 };
            return { u_Opacity: [f.coverOpacity], u_Width_Left: [c.width], u_Width_Right: [c.width],
                u_Gradient_Position_Left: [c.position], u_Gradient_Position_Right: [c.position],
                u_Gradient_Smoothness_Left: [c.smoothness], u_Gradient_Smoothness_Right: [c.smoothness] };
        }
        case 'ramps': return { u_Depth: [SETTINGS.rampsDepth], u_Opacity: [1] };
        }
        return {};
    }
    _roadLayer(e) {
        let l = this.roadLayers.get(e.key);
        if (l) return l;
        l = this.adapter.mesh({ canvas: this.canvasR, class: 'content', z: ROAD_LAYER_Z[e.key], long: true });
        l.made = 0;
        l.el = this.pack.element(e.element);
        l.defaults = uniformDefaults(l.el, e.vs + e.fs);
        l.arrays = [];
        this.roadLayers.set(e.key, l);
        return l;
    }
    _roadPart(e, l, k) {
        const a = this.adapter;
        while (l.made <= k) {
            const no = ++l.made;
            a.part(l, no, { vs: e.vs, fs: e.fs, state: l.el.state, instances: e.per, use: e.use });
            a.link(l, no, 'u_cam', this.camVal);
            this.linkPose(l, no);
            if (/u_Brightness/.test(e.fs)) a.link(l, no, 'u_Brightness', this.brightVal);
            if (/u_DashShift/.test(e.vs)) a.link(l, no, 'u_DashShift', this.dashVal);
            if (/u_front/.test(e.vs)) a.link(l, no, 'u_front', this.frontVal);
            this._uniforms(l, no, Object.assign({}, l.defaults, this._roadUniforms(e)));
            a.geometry(l, no, this.pack.mesh(l.el.mesh));
        }
    }
    _applyRoad() {
        if (!this.built || !this.state.road) return;
        const a = this.adapter, r = this.state.road;
        for (const e of road.ELEMENTS) {
            const rows = r[e.source || e.key] || [];
            let l = this.roadLayers.get(e.key);
            if (!l && !rows.length) continue;
            l = this._roadLayer(e);
            let parts = road.chunks(rows, e.arrays, e.per);
            // A layer takes 32 links: as many parts as their links allow.
            const links = 4 + /u_Brightness/.test(e.fs) + /u_DashShift/.test(e.vs) + /u_front/.test(e.vs), most = Math.floor(32 / links);
            if (parts.length > most) {
                a.note('roadparts:' + e.key, 'road ' + e.key + ': ' + rows.length + ' pieces, ' + most * e.per + ' drawn (32 links a layer)');
                parts = parts.slice(0, most);
            }
            if (parts.length) this._roadPart(e, l, parts.length - 1);
            for (let k = 0; k < l.made; ++k) {
                const no = k + 1, p = parts[k];
                this._uniforms(l, no, this._roadUniforms(e));
                if (p) {
                    const key = JSON.stringify(p.arrays);
                    if (l.arrays[k] !== key) {
                        l.arrays[k] = key;
                        p.arrays.forEach((v, i) => a.uniform(l, no, 'u_i' + i, 'vec4', v));
                    }
                }
                a.count(l, no, p ? p.count : 0);
            }
        }
        if (this.maskLayer) this._applyMask(this.maskAt || 0);
    }
    // A scene type entered (scenetype.js): colours at once, brightness
    // over its duration, the generic road for STATIC and BASIC, the road
    // cleared once an EMPTY fade is over.
    sceneType(s, now) {
        this.state.scene = s.type;
        // MaskAll towards the scene's value over its duration, from where
        // it is (restart from current).
        const from = this._maskAllAt(now), to = s.maskAll || 0;
        this.maskAllAnim = { keys: anim.eased([from], [to], s.ms || 0), start: now };
        this.state.maskAll = to;
        if (this.built) this.adapter.animateUniform(this.vignetteLayer, 1, 'u_SceneMask', this.maskAllAnim.keys);
        this.clearAt = null;
        if (s.type === 'STATIC' || s.type === 'BASIC') {
            this.pose([0, 0, 0], 0, now);
            this.road(road.staticModel(s.length));
        } else if (s.type === 'EMPTY') this.clearAt = now + s.ms;
        this.colorize(s.colorize);
        this.mask(s.mask, now);
        this.shown = s;
        this.dimmed = false;
        if (!this._dim(now)) this.brightness(s.brightness, s.ms, now);
    }
    // The big lane change arrow is shown, or no longer: the dynamic road
    // under it at half brightness, and back over the scene's own transition.
    bigArrow(on, now) {
        this.arrowBig = on;
        if (!this.shown || this._dim(now) || !this.dimmed) return;
        this.dimmed = false;
        this.brightness(this.shown.brightness, this.shown.ms, now);
    }
    _dim(now) {
        const on = this.arrowBig && this.shown.type === 'DYNAMIC' && !this.shown.laneLayer;
        if (on && !this.dimmed) this.brightness(ARROW_DIM, ARROW_DIM_MS, now);
        if (on) this.dimmed = true;
        return on;
    }
    tick(now) {
        if (this.clearAt !== null && this.clearAt !== undefined && now >= this.clearAt) {
            this.clearAt = null;
            this.road({ lanes: [], boundaries: [], highlight: [] });
        }
        if (!this.built) return;
        for (const e of this.elements) if (e.tick) e.tick(now);
        this.adapter.tick(now);
    }
}
module.exports = { Scene3D, SETTINGS, uniformDefaults };
