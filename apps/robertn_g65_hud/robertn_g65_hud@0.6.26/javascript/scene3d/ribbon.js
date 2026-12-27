// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The guiding ribbon (route carpet) with its floor glow, and the two
// manoeuvre points (scene-spec Part C §7, Part D R363/R334/R349). Our
// logic and GLSL. The ribbon's geometry is the route's centre line from
// the ego; its length grows by the renderer at 150 m/s, its opacity
// follows the scene transition, and the lane-change running light is a
// looping renderer animation.
const glsl = require('./glsl');
const anim = require('./anim');
const spline = require('./spline');
const tokens = require('./tokens');
const RIB = require('./profile').value('guiding');

// Width and thickness are the profile's (profile.js).
const CFG = { width: RIB.width, thickness: RIB.thickness, hover: 0.1, brightness: 1, highlightLength: 0.15, growSpeed: 150,
    tolerance: 1, fade: 2, laneChangeMs: 2500, laneChangeLength: 100, shortLength: 9, finalOffset: 1,
    pointRadius: 0.28, pointScaleX: 5, maxPieces: 200 };
// G65's 200 pieces in slices: three vec4 arrays of 67 fit the display's
// 256 vertex uniform vectors (PROTOCOL.md "Instance data"), so glow and
// route are three parts each (glow 1-3, route 4-6), drawn in that order.
const SLICE = 67, SLICES = Math.ceil(CFG.maxPieces / SLICE);
const GLOWS = [1, 2, 3].slice(0, SLICES), ROUTES = GLOWS.map((n) => n + SLICES), ALL = GLOWS.concat(ROUTES);

const HEAD = glsl.CAMERA + glsl.POSE + glsl.BEZIER + glsl.CULL + `
uniform vec4 u_i0[67];
uniform vec4 u_i1[67];
uniform vec4 u_i2[67];    // piece length, accumulated length
uniform float u_TotalLength;
uniform float u_Width;
out float v_u;
out float v_v;
out float v_end;
vec3 ribbonAt(float extra, float y) {
    int i = gl_InstanceID;
    float t = clamp(A_UV0.x, 0.0, 1.0);
    vec3 a = vec3(u_i0[i].x, 0.0, u_i0[i].y), b = vec3(u_i0[i].z, 0.0, u_i0[i].w);
    vec3 c = vec3(u_i1[i].x, 0.0, u_i1[i].y), d = vec3(u_i1[i].z, 0.0, u_i1[i].w);
    vec3 p = bez(a, b, c, d, t);
    vec2 n = side2(dbez(a, b, c, d, t).xz);
    p.xz += n * A_POS.z * (u_Width + extra);
    p.y = y;
    v_u = (t * u_i2[i].x + u_i2[i].y) / max(u_TotalLength, 0.0001);
    v_v = A_UV0.y;
    v_end = g65End() + u_pose.x;
    return roadToScene(p);
}
`;
const ROUTE_VS = HEAD + `
uniform float u_Thickness;
uniform float u_HoverHeight;
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    gl_Position = g65Clip(ribbonAt(0.0, A_POS.y * u_Thickness + u_HoverHeight));
}
`;
const GLOW_VS = HEAD + `
uniform float u_GlowWidth;
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    gl_Position = g65Clip(ribbonAt(u_GlowWidth, A_POS.y));
}
`;
const COMMON_FS = `
uniform float u_GlobalOpacity;
uniform float u_Brightness;
uniform float u_Distance;
uniform float u_TotalLength;
uniform float u_FadeIn;
uniform float u_FadeOut;
in float v_u;
in float v_v;
in float v_end;     // metres the road is known for
out vec4 o_color;
float lengthFade() {
    float k = 1.0 / max(u_TotalLength, 0.0001), d = min(u_Distance, v_end) * k;
    return (1.0 - smoothstep(d - u_FadeOut, d, v_u)) * smoothstep(0.0, u_FadeIn, v_u);
}
`;
const ROUTE_FS = COMMON_FS + `
uniform vec4 u_Color_Fill_Primary;
uniform vec4 u_Color_Fill_Secondary;
uniform vec4 u_Color_Side;
uniform vec4 u_Color_Side_Secondary;
uniform vec4 u_Color_Highlight;
uniform float u_HighlightAnimation;
uniform float u_HighlightLength;
uniform float u_EnableSecondary;
uniform float u_Distance2nd;
void main() {
    if (u_GlobalOpacity <= 0.01) discard;
    float k = 1.0 / max(u_TotalLength, 0.0001);
    float len = u_HighlightLength * k;
    float head = u_HighlightAnimation * max(u_TotalLength + u_HighlightLength, 0.0001) * k * k;
    float mask = smoothstep(head - len, head, v_u) * (1.0 - smoothstep(head - 0.005, head, v_u));
    vec4 fill = u_Color_Fill_Primary, side = u_Color_Side;
    if (u_EnableSecondary > 0.5) {
        float s = smoothstep(u_Distance2nd * k - 0.005, u_Distance2nd * k, v_u);
        fill = mix(fill, u_Color_Fill_Secondary, s);
        side = mix(side, u_Color_Side_Secondary, s);
    }
    vec4 c = mix(v_v < 0.5 ? fill : side, u_Color_Highlight, mask);
    o_color = vec4(c.rgb * u_Brightness, c.a * u_GlobalOpacity * lengthFade());
}
`;
const GLOW_FS = COMMON_FS + `
uniform vec4 u_InnerColor;
uniform vec4 u_EdgeColor;
uniform float u_GlowFade;
uniform float u_GlowEdgeThickness;
uniform float u_Width;
void main() {
    if (u_GlobalOpacity <= 0.01) discard;
    float e = abs(2.0 * v_v - 1.0);
    float fade = max(u_GlowFade / max(u_Width, 0.001), 0.001);
    vec4 c = mix(u_InnerColor, u_EdgeColor, smoothstep(0.499 - u_GlowEdgeThickness, 0.5 + u_GlowEdgeThickness, e));
    o_color = vec4(c.rgb * u_Brightness, c.a * smoothstep(0.0, fade, 1.0 - e) * 0.25 * u_GlobalOpacity * lengthFade());
}
`;
const POINT_VS = glsl.CAMERA + glsl.POSE + glsl.CULL + `
uniform vec4 u_point;   // x, z (road frame, scene), radius, scale x
out vec2 v_uv;
void main() {
    if (g65Unused()) { gl_Position = G65_GONE; return; }
    vec3 p = A_POS * vec3(2.0 * u_point.z * u_point.w, 1.0, 2.0 * u_point.z) + vec3(u_point.x, 0.0, u_point.y);
    v_uv = 2.0 * A_UV0 - 1.0;
    gl_Position = g65Clip(roadToScene(p));
}
`;
const POINT_FS = `
uniform vec4 u_Color;
uniform vec4 u_pointLook;   // opacity, brightness, AA, radius
in vec2 v_uv;
out vec4 o_color;
void main() {
    float aa = max(u_pointLook.z / max(2.0 * u_pointLook.w, 0.01), 0.0001);
    float disc = 1.0 - smoothstep(1.0 - aa, 1.0, length(v_uv));
    o_color = vec4(u_Color.rgb * u_pointLook.y, u_Color.a * disc * u_pointLook.x);
}
`;

// Ribbon length (§7.1): SHORT → 9 m; final destination → its distance
// + 1 m; else the whole chain.
function ribbonLength(chain, route) {
    if (route.short) return Math.min(chain, CFG.shortLength);
    if (route.final !== null && route.final !== undefined) return Math.min(chain, route.final + CFG.finalOffset);
    return chain;
}

class Ribbon {
    constructor(scene) { this.s = scene; }
    build() {
        const s = this.s, a = s.adapter, pack = s.pack;
        const route = pack.element('Guiding/TRANSFORM/Guiding_Route'), glow = pack.element('Guiding/TRANSFORM/Guiding_Glow');
        const p1 = pack.element('ManeuverPoints/TRANSFORM/Point1');
        this.layer = a.mesh({ canvas: s.canvasD, class: 'content', z: 260, long: true });
        const use = { Position: 'xyz', TextureCoordinate: 'xy' };
        for (const no of GLOWS) a.part(this.layer, no, { vs: GLOW_VS, fs: GLOW_FS, state: glow.state, instances: SLICE, use });
        for (const no of ROUTES) a.part(this.layer, no, { vs: ROUTE_VS, fs: ROUTE_FS, state: route.state, instances: SLICE, use });
        const gu = glow.uniforms;
        for (const no of ALL) {
            a.link(this.layer, no, 'u_cam', s.camVal);
            s.linkPose(this.layer, no);
            a.uniform(this.layer, no, 'u_Width', null, CFG.width);
            a.uniform(this.layer, no, 'u_Brightness', null, CFG.brightness);
        }
        for (const no of ROUTES) {
            a.uniform(this.layer, no, 'u_Thickness', null, CFG.thickness);
            a.uniform(this.layer, no, 'u_HoverHeight', null, CFG.hover);
            a.uniform(this.layer, no, 'u_HighlightLength', null, CFG.highlightLength);
        }
        const tok = (k) => tokens.token(pack, 'Surface.Scene.Guiding.' + k);
        const colours = { u_Color_Fill_Primary: tok('Main.primary'), u_Color_Fill_Secondary: tok('Main.secondary'),
            u_Color_Side: tok('edge'), u_Color_Side_Secondary: tok('edgeSecondary'), u_Color_Highlight: tok('runningLight') };
        for (const no of ROUTES) for (const n of Object.keys(colours)) a.uniform(this.layer, no, n, 'vec4', colours[n]);
        for (const no of GLOWS) {
            a.uniform(this.layer, no, 'u_InnerColor', 'vec4', tok('Main.glow'));
            a.uniform(this.layer, no, 'u_EdgeColor', 'vec4', tok('edgeGlow'));
            for (const n of ['u_GlowWidth', 'u_GlowFade', 'u_GlowEdgeThickness']) a.uniform(this.layer, no, n, null, gu[n].value);
        }
        const gm = pack.mesh(glow.mesh), rm = pack.mesh(route.mesh);
        for (const no of GLOWS) a.geometry(this.layer, no, gm);
        for (const no of ROUTES) a.geometry(this.layer, no, rm);
        this.points = a.mesh({ canvas: s.canvasD, class: 'content', z: 280 });
        const pointColours = [tokens.token(pack, 'Surface.Scene.Guiding.ManeuverPoint.upComing'), tokens.token(pack, 'Surface.Scene.Guiding.ManeuverPoint.nextComing')];
        for (const no of [1, 2]) {
            a.part(this.points, no, { vs: POINT_VS, fs: POINT_FS, state: p1.state, counted: true, use: { Position: 'xyz', TextureCoordinate: 'xy' } });
            a.link(this.points, no, 'u_cam', s.camVal);
            s.linkPose(this.points, no);
            a.uniform(this.points, no, 'u_Color', 'vec4', pointColours[no - 1]);
            a.uniform(this.points, no, 'u_pointLook', 'vec4', [1, CFG.brightness, p1.uniforms.u_AA.value, CFG.pointRadius]);
            a.geometry(this.points, no, pack.mesh(p1.mesh));
        }
        this.key = null; this.total = 0; this.dist = null; this.opacity = null; this.lane = null; this.pointKey = null;
        this.visible = false;
        this._opacity(0, 0, 0, true);
    }
    _opacity(to, ms, now, force) {
        const from = force ? to : this._at(this.opacity, now);
        this.opacity = { from, to, start: now, ms };
        for (const no of ALL) this.s.adapter.animateUniform(this.layer, no, 'u_GlobalOpacity', anim.eased([from], [to], ms));
    }
    _at(x, now) {
        if (!x) return 0;
        const f = x.ms > 0 ? Math.min(1, Math.max(0, (now - x.start) / x.ms)) : 1;
        return x.from + (x.to - x.from) * anim.ease(f);
    }
    _distance(target, now) {
        const cur = this._at(this.dist, now), running = this.dist && now < this.dist.start + this.dist.ms;
        if (this.dist && Math.abs(this.dist.to - target) < 0.01) return;
        let ms = 0;
        if (target < cur + CFG.tolerance) ms = 0;
        else if (running && target <= this.dist.to + CFG.tolerance) return;
        else ms = (target - cur) / CFG.growSpeed * 1000;
        this.dist = { from: ms ? cur : target, to: target, start: now, ms };
        for (const no of ALL) this.s.adapter.animateUniform(this.layer, no, 'u_Distance', anim.eased([this.dist.from], [target], ms));
    }
    // More of the road is known than the `from` metres it had: the ribbon grows on
    // from there, as the G65's does with a longer route.
    grow(from, now) {
        from = Math.max(0, from);
        if (!this.visible || !this.dist || this.dist.to - from < CFG.tolerance || from > this._at(this.dist, now)) return;
        const to = this.dist.to, ms = (to - from) / CFG.growSpeed * 1000;
        this.dist = { from, to, start: now, ms };
        for (const no of ALL) this.s.adapter.animateUniform(this.layer, no, 'u_Distance', anim.eased([from], [to], ms));
    }
    // i: { visible, path: SAND [[x, y], …] from the ego, route: { short,
    // final (m) | null, secondaryStart (m) | null }, laneChange, points:
    // [distance, …] (destinations, nearest first), ms (scene transition) }.
    update(i, now) {
        if (!this.layer) return;
        const a = this.s.adapter;
        // i.pieces: the route as cubic pieces (SAND control points, with
        // i.lengths their lengths), as the G65's Guiding rows carry it;
        // else the polyline i.path, cut to the ribbon length and splined.
        const want = !!(i.visible && ((i.pieces && i.pieces.length) || (i.path && i.path.length > 1)));
        let shown = null;
        if (want) {
            let pts, given = null;
            if (i.pieces && i.pieces.length) {
                given = i.pieces.slice(0, CFG.maxPieces);
                pts = [];
                for (const p of given) for (let k = pts.length ? 1 : 0; k <= 16; ++k) pts.push(spline.at(p, k / 16));
            } else {
                const chainLen = i.path.reduce((s, p, k) => k ? s + Math.hypot(p[0] - i.path[k - 1][0], p[1] - i.path[k - 1][1]) : 0, 0);
                pts = trim(i.path, ribbonLength(chainLen, i.route || {}));
            }
            shown = pts;
            const key = JSON.stringify(pts.map((p) => p.map((v) => Math.round(v * 100) / 100)));
            if (key !== this.key) {
                this.key = key;
                const pieces = given || (pts.length === 2 ? spline.along(pts[0], pts[1]) : spline.chain(pts)).slice(0, CFG.maxPieces);
                const i0 = [], i1 = [], i2 = [];
                let acc = 0;
                for (let n = 0; n < pieces.length; ++n) {
                    const p = pieces[n];
                    const q = p.map((v) => [-v[0], v[1]]);
                    i0.push(q[0][0], q[0][1], q[1][0], q[1][1]);
                    i1.push(q[2][0], q[2][1], q[3][0], q[3][1]);
                    const l = given && i.lengths ? i.lengths[n] : spline.chord(p);
                    i2.push(l, acc, 0, 0);
                    acc += l;
                }
                this.total = acc;
                const f = acc > 0 ? CFG.fade / acc : 0.01;
                const sec = i.route && i.route.secondaryStart;
                ALL.forEach((no) => {
                    const k = (no - 1) % SLICES, n = Math.max(0, Math.min(SLICE, pieces.length - k * SLICE));
                    if (n) {
                        const cut = (v) => v.slice(k * SLICE * 4, (k * SLICE + n) * 4);
                        a.uniform(this.layer, no, 'u_i0', 'vec4', cut(i0));
                        a.uniform(this.layer, no, 'u_i1', 'vec4', cut(i1));
                        a.uniform(this.layer, no, 'u_i2', 'vec4', cut(i2));
                        a.uniform(this.layer, no, 'u_TotalLength', null, acc);
                        a.uniform(this.layer, no, 'u_FadeIn', null, f);
                        a.uniform(this.layer, no, 'u_FadeOut', null, f);
                        if (no > SLICES) {
                            a.uniform(this.layer, no, 'u_EnableSecondary', null, sec !== null && sec !== undefined ? 1 : 0);
                            a.uniform(this.layer, no, 'u_Distance2nd', null, sec || 0);
                        }
                    }
                    a.count(this.layer, no, n);
                });
            }
            this._distance(this.total, now);
        }
        if (want !== this.visible) {
            this.visible = want;
            this._opacity(want ? 1 : 0, i.ms || 0, now);
        }
        // Lane change: the running light loops 0 → 100 m / total, 2500 ms.
        const lane = want && i.laneChange ? Math.min(1, Math.max(0, CFG.laneChangeLength / Math.max(this.total, 0.0001))) : 0;
        if (lane !== this.lane) {
            this.lane = lane;
            const keys = lane ? anim.eased([0], [lane], CFG.laneChangeMs, 32) : [[0, 0]];
            for (const no of ROUTES) a.animateUniform(this.layer, no, 'u_HighlightAnimation', keys, 'linear', !!lane);
        }
        // Destinations on the ribbon as points (§7.5): two slots, the
        // first bright.
        const pts = shown && !(i.route && i.route.short) ? (i.points || []).map((d) => pointOn(shown, d)).filter(Boolean).slice(0, 2) : [];
        const pk = JSON.stringify(pts.map((p) => p.map((v) => Math.round(v * 20) / 20)));
        if (pk !== this.pointKey) {
            this.pointKey = pk;
            [1, 2].forEach((no, k) => {
                const p = pts[k];
                if (p) a.uniform(this.points, no, 'u_point', 'vec4', [-p[0], p[1], CFG.pointRadius, CFG.pointScaleX]);
                a.count(this.points, no, p ? 1 : 0);
            });
        }
    }
    tick(now) {
        // Faded out: the next appearance grows from the ego again.
        const o = this.opacity;
        if (o && o.to === 0 && now >= o.start + o.ms && this.dist && this.dist.to !== 0) {
            this.dist = { from: 0, to: 0, start: now, ms: 0 };
            for (const no of ALL) this.s.adapter.animateUniform(this.layer, no, 'u_Distance', [[0, 0]]);
            this.key = null;
        }
    }
}
// The polyline cut to length L.
function trim(path, L) {
    const out = [path[0]];
    let acc = 0;
    for (let k = 1; k < path.length; ++k) {
        const a = path[k - 1], b = path[k], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (acc + l >= L) {
            const t = l > 0 ? (L - acc) / l : 0;
            out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            return out;
        }
        out.push(b);
        acc += l;
    }
    return out;
}
// The point at distance d along the path, or null past its end.
function pointOn(path, d) {
    let acc = 0;
    for (let k = 1; k < path.length; ++k) {
        const a = path[k - 1], b = path[k], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (acc + l >= d) {
            const t = l > 0 ? (d - acc) / l : 0;
            return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        }
        acc += l;
    }
    return null;
}
module.exports = { Ribbon, CFG, ribbonLength, trim, pointOn };
