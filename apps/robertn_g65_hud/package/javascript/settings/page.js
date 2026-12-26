// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The settings page drawn by mgu-render in the app's own HMI page (embed,
// wide layout). The native RHMI list stays the fallback: the page is
// offered only while mgu-render runs, speaks mgu-render/1, offers the wide
// layout with touch routing and pixmaps and has granted it; on any error
// it says so ('fallback') and the app opens the list instead.
//
// Cost: a frame is built and sent only after a change and while something
// eases (at most the display's rate); at rest the page sends one 8-byte
// keep-alive a second while it is shown and nothing while it is not.
// A frame is the whole draw list (mgu-render has no partial frame), built
// in one reused buffer from text laid out once (faces.js). The picture of
// the head-up display is four parts, each drawn and sent only when its
// content is new to the pixmap it goes to (preview.js).
const fs = require('fs');
const EventEmitter = require('events');
const P = require('./protocol');
const { RenderConnection, SOCKET } = require('./client');
const { Ops } = require('./ops');
const { Animator } = require('./animator');
const { groups: buildGroups, Focus } = require('./model');
const Faces = require('./faces');
const View = require('./view');
const Art = require('./art');
const Preview = require('./preview');
const { stalls, PAGE } = require('../stall030');

const PIX = { BG: View.ID.BG, GLOW: View.ID.GLOW, PREVIEW: [20, 21] };
const BG_SIZE = { w: 480, h: 158 }, GLOW_SIZE = 128;
const MS = { focus: 240, nav: 280, enter: 320, help: 260, toggle: 200, seg: 240, press: 90, release: 240, preview: 260 };
const RETRY_MS = [2000, 5000, 15000, 30000];
const UNOFFERED_RETRY_MS = 60000;
const KEEPALIVE_MS = 1000, PREVIEW_POLL_MS = 500, PREVIEW_MIN_MS = 250, TICK_TIMEOUT_MS = 250;
// The renderer confirms the wide layout (X_STATE) within GRANT_MS of our
// X_MODE, and a shown page (any X_STATE) within CONFIRM_MS of SHOW;
// silence either time means the classic list.
const GRANT_MS = 2000, CONFIRM_MS = 2500;
// FrontCCU RotaryEncoderStateFront, from the 030 catalogue's enums.
// Deflection (tilt): 0 centre, up 1/2, right 4/5, down 7/8, left 10/11
// (short, long push); 3/6/9/12 ineffective, 15 invalid (signal invalid).
// Press: 0 idle, 1 short, 2 long; 3 ineffective, 15 invalid.
// The knob (operation, U16) counts up turning right; 0xffff, its
// default, means no valid position.
// Press and tilt act only from a clean neutral: a press arms on 0 -> 1/2
// and acts on 1/2 -> 0; any other value cancels it, and nothing arms
// again until 0 has been seen. A tilt acts once when it leaves centre;
// an ineffective or invalid value blocks tilts until centre again.
const TILT = { 1: 'up', 2: 'up', 4: 'right', 5: 'right', 7: 'down', 8: 'down', 10: 'left', 11: 'left' };
const TILT_IGNORED = { 3: 1, 6: 1, 9: 1, 12: 1, 15: 1 }, KNOB_INVALID = 0xffff, KNOB_MAX_STEP = 64;
const TOUCH_SLOP = 28;
// The wide box's x < 104 stays the HMI's back arrow.
const BACK_W = 104;

class SettingsPage extends EventEmitter {
    constructor(deps) {
        super();
        this.settings = deps.settings;
        this.spec = deps.spec;
        this.log = deps.log;
        this.hud = deps.hud || (() => null);
        this.clock = deps.clock || Date.now;
        this.path = deps.path || process.env.MGU_RENDER_SOCKET || SOCKET;
        this.retryMs = deps.retry || RETRY_MS;
        this.grantMs = deps.grantMs || GRANT_MS;
        this.confirmMs = deps.confirmMs || CONFIRM_MS;
        this.unofferedMs = deps.unofferedRetry || UNOFFERED_RETRY_MS;
        this.timers = deps.timers || { setTimeout, clearTimeout, setInterval, clearInterval };
        // The HUD's artwork while it runs, else one of our own, loaded once.
        this.makeArt = deps.art || (() => {
            const h = this.hud();
            return h && h.art || this.ownArt || (this.ownArt = new (require('../art030').Art030)());
        });
        this.groups = buildGroups(this.spec);
        this.focus = new Focus(this.groups);
        this.anim = new Animator(this.clock);
        this.conn = null;
        this.available = false;
        this.shown = false;        // our RHMI state is visible
        this.front = false;        // mgu-render: the HMI shows our screen (an X_STATE since this showing)
        this.confirmed = false;    // an X_STATE came since this showing
        this.granted = false;
        this.grabbed = false;
        this.uploaded = false;
        this.inflight = false;
        this.dirty = true;
        this.settled = true;
        this.demoCall = false;
        this.statusText = '';
        this.press = null;
        this.ccu = null;
        this.tiltSeen = new Set();
        this.failures = 0;
        this.stopped = true;
        this.frames = 0;
        // have: per pixmap, the key of each part of the picture it holds (null: never written).
        this.previewState = { key: null, slot: -1, at: 0, live: false, off: false, note: '', have: [null, null] };
        this.animReady = false;     // the faces and values load on the first showing
        this.building = null;       // the showing whose steps still run (_show)
        this.settings.onChange((key) => this._settingChanged(key));
    }

    // -------- lifecycle --------
    start() {
        this.stopped = false;
        this._connect();
        return this;
    }
    stop() {
        this.stopped = true;
        this._clear('retry');
        this._drop(false);
    }
    // The RHMI page is shown or gone.
    visible(on) {
        on = !!on;
        if (on === this.shown) return;
        this.shown = on;
        if (!on) return this._hide();
        if (!this.available) return this._fallback('the renderer is not ready');
        try { this._show(); } catch (e) { this._fallback('show: ' + (e && e.message || e)); }
    }
    status(text) {
        if (text === this.statusText) return;
        this.statusText = text;
        if (this.groups[this.focus.group].id === 'about') this._invalidate();
    }

    // -------- connection --------
    _connect() {
        if (this.stopped || this.conn) return;
        if (!fs.existsSync(this.path)) return this._retry(this.retryMs[this.retryMs.length - 1], false);
        const c = this.conn = new RenderConnection({ path: this.path, appId: this.spec.id, clock: this.clock });
        c.on('ready', (info) => this._ready(c, info));
        c.on('state', (s) => this._state(c, s));
        c.on('tick', () => this._tick(c));
        c.on('refusal', (text) => this._refusal(c, text));
        c.on('touch', (phase, x, y) => this._touch(phase, x, y));
        c.on('ccu', (b) => this._ccu(b));
        c.on('drain', () => this._kick());
        c.on('close', (e) => {
            if (this.conn !== c) return;
            this.log.info('settings page: renderer connection ' + (e && e.message || 'closed'));
            this._drop(true);
            this._retry(null, true);
        });
        c.connect();
    }
    _retry(ms, failed) {
        if (this.stopped || this.timers.retry) return;
        if (failed) this.failures++;
        const list = this.retryMs, wait = ms || list[Math.min(list.length - 1, Math.max(0, this.failures - 1))];
        this.timers.retry = this._timer(() => { this.timers.retry = null; this._connect(); }, wait);
    }
    _ready(c, info) {
        if (!info) return this._unoffered(c, 'an older renderer (no mgu-render/1)');
        const wide = info.layouts & (1 << P.LAYOUT.WIDE);
        if (!(info.modes & 2) || !wide) return this._unoffered(c, 'no wide embed layout offered');
        if (!(info.caps & P.CAP.TOUCH)) return this._unoffered(c, 'no touch routing');
        if (!(info.caps & P.CAP.PIXMAP) || info.pixmapSide < Preview.W) return this._unoffered(c, 'no pixmaps');
        const box = info.wide && info.wide.w ? info.wide : { x: 0, y: 88, w: View.BOX.w, h: View.BOX.h };
        if (box.w !== View.BOX.w || box.h !== View.BOX.h) return this._unoffered(c, 'wide box ' + box.w + 'x' + box.h);
        this.info = info;
        c.send(P.encode.mode(P.MODE.EMBED, P.LAYOUT.WIDE));
        c.send(P.encode.place(box));
        c.send(P.encode.fps(60));
        c.send(P.encode.claim([{ x: BACK_W, y: 0, w: box.w - BACK_W, h: box.h }]));
        c.send(P.encode.show(false));
        // Granted only once X_STATE says embed/wide; silence is no grant.
        this._clear('grant');
        this.timers.grant = this._timer(() => { this.timers.grant = null; this._unoffered(c, 'no wide layout confirmed'); }, this.grantMs);
    }
    _state(c, s) {
        if (c !== this.conn) return;
        // Before the grant, a state can still be the one from before our
        // X_MODE; a refusal comes as an ERROR (_refusal).
        if (s.mode === P.MODE.EMBED && s.layout === P.LAYOUT.WIDE) this._grant(c);
        else if (this.granted) return this._unoffered(c, 'the renderer moved us to mode ' + s.mode + ' layout ' + s.layout);
        else return;
        // Only a state that comes while our page is shown counts: one from
        // before (the list in front, a hidden page, one not made yet: SHOW
        // goes out after its last step) is stale.
        if (!this.shown || this.building) return;
        // Only an on-screen report confirms a showing: the answer to an
        // earlier hide (onScreen 0) must not stop the new confirm timer.
        // On screen but covered (onScreen 1, front 0) is a confirmation.
        if (!this.confirmed && s.onScreen) {
            this.confirmed = true;
            this._clear('confirm');
            if (this.showAt) this.log.info('settings page: on screen ' + Math.round(this.clock() - this.showAt) + ' ms after SHOW');
        }
        const front = !!(s.onScreen && s.front);
        if (front !== this.front) {
            this.front = front;
            this._grab();
            if (!front) this._cancelPress();
            else this._invalidate();
        }
    }
    _grant(c) {
        if (c !== this.conn || this.granted) return;
        this._clear('grant');
        this.granted = true;
        this._setAvailable(true);
        if (this.shown) { try { this._show(); } catch (e) { this._fallback('show: ' + e.message); } }
    }
    // Any ERROR ends the page on this connection: before the grant it is a
    // refusal; after it something we sent (an upload past the renderer's
    // room, a frame) was not taken, and the page cannot be trusted to show.
    // The list opens (once, if shown) and the page is offered again later.
    _refusal(c, text) {
        this.log.warn('settings page: renderer error: ' + text);
        if (c !== this.conn) return;
        if (!this.granted) return this._unoffered(c, 'refused: ' + text);
        this._drop(true);
        this._retry(null, true);
    }
    _unoffered(c, why) {
        if (c !== this.conn) return;
        this.log.info('settings page: the classic list only (' + why + ')');
        this._drop(true);
        this._retry(this.unofferedMs, false);
    }
    // Forget the connection; a shown page falls back.
    _drop(fallback) {
        const c = this.conn;
        this.conn = this.building = null;
        this._clear('grant');
        this._stopTimers();
        this.granted = this.uploaded = this.inflight = this.grabbed = this.front = this.confirmed = false;
        this.press = this.ccu = null;
        this.previewState.slot = -1;
        this.previewState.key = null;
        this.previewState.have = [null, null];
        if (c) c.close();
        this._setAvailable(false);
        if (fallback && this.shown) this._fallback('renderer gone');
    }
    _setAvailable(on) {
        if (on === this.available) return;
        this.available = on;
        this.log.info('settings page ' + (on ? 'available (mgu-render, wide)' : 'unavailable: the classic list opens'));
        this.emit('available', on);
    }
    _fallback(why) {
        this.log.warn('settings page: back to the classic list: ' + why);
        this._hide();
        this.emit('fallback', why);
        // The list opens over us: a later showing starts afresh.
        this.shown = false;
    }

    // -------- showing --------
    // The first showing makes its glyphs and pictures: 240 ms of processor
    // time on a computer, a second or more on the head unit, and the app's one
    // thread also says that the HUD is alive. So each step gives way to
    // whatever waits; the page is shown after the last.
    _show() {
        const c = this.conn;
        if (!c || !this.granted) throw new Error('not granted');
        const token = this.building = {}, first = !this.uploaded;
        const steps = [() => { if (!this.animReady) this._initAnim(); }];
        if (first) steps.push(() => Faces.load(), () => this._uploadType(c), () => this._uploadPictures(c));
        for (let i = 0; i < Preview.PARTS; ++i) steps.push(() => this._warmPreview(i));
        steps.push(() => { this.building = null; this._present(c); });
        const next = () => setImmediate(() => {
            if (this.building !== token) return;
            try { stalls.run(PAGE, steps.shift()); } catch (e) { return this._fallback('show: ' + (e && e.message || e)); }
            if (steps.length) next();
        });
        next();
    }
    // One part of the preview drawn ahead; _updatePreview finds it kept.
    _warmPreview(i) {
        try { Preview.parts(this.makeArt(), Preview.model((k) => this.settings.get(k), this.hud(), this.demoCall))[i].pixels(); }
        catch (e) { /* _updatePreview says it */ }
    }
    _present(c) {
        this._updatePreview(true);
        this.dirty = true;
        if (this.grabbed) c.send(P.encode.grab(false));
        this.grabbed = this.front = this.confirmed = false;
        this.ccu = null;
        c.send(P.encode.show(true));
        this.showAt = this.clock();
        this._stopTimers();
        // No word from the renderer after SHOW: it does not show us. The
        // list opens, and the tile keeps opening it until the page is
        // offered again.
        this.timers.confirm = this._timer(() => {
            this.timers.confirm = null;
            if (!this.confirmed) this._unoffered(c, 'the renderer did not confirm the page');
        }, this.confirmMs);
        this.timers.keep = this._every(() => this._keepAlive(), KEEPALIVE_MS);
        this.timers.poll = this._every(() => this._updatePreview(false), PREVIEW_POLL_MS);
        this.inflight = false;
        this._kick();
    }
    _hide() {
        this.building = null;
        this._stopTimers();
        this._cancelPress();
        if (this.conn && this.granted) {
            if (this.grabbed) this.conn.send(P.encode.grab(false));
            this.conn.send(P.encode.show(false));
        }
        // The next showing needs a fresh X_STATE before input or the grab.
        this.grabbed = this.front = this.confirmed = false;
        this.ccu = null;
        this.inflight = false;
    }
    // Hold the controller only while our page is in front.
    _grab() {
        const want = !!(this.shown && this.confirmed && this.front && this.info && (this.info.caps & P.CAP.CONTROLLER));
        if (want === this.grabbed || !this.conn) return;
        this.grabbed = want;
        this.ccu = null;
        this.conn.send(P.encode.grab(want, 0));
        this.log.info('settings page: controller ' + (want ? 'held' : 'released'));
    }
    _keepAlive() {
        const c = this.conn;
        if (!c || !this.shown) return;
        if (this.clock() - c.lastSent >= KEEPALIVE_MS - 100) c.send(P.encode.grab(this.grabbed, 0));
    }
    // As it is: packing its 1.2 MB for a socket of the same unit cost 40 times
    // the copy.
    _uploadType(c) {
        const { atlas } = Faces.load();
        c.send(P.encode.atlas(View.ID.ATLAS, atlas.w, atlas.h, atlas.alpha));
        c.send(P.encode.ramp(View.ID.RAMP_FOCUS, [0x0088ff57, 0x0088ff26, 0x0088ff0d]));
        c.send(P.encode.ramp(View.ID.RAMP_NAV, [0x0088ff3d, 0x0088ff12]));
    }
    _uploadPictures(c) {
        c.send(P.encode.pixmap(PIX.BG, BG_SIZE.w, BG_SIZE.h, P.PIX.OPAQUE, true));
        c.send(P.encode.pixels(PIX.BG, 0, 0, BG_SIZE.w, BG_SIZE.h, Art.backdrop(BG_SIZE.w, BG_SIZE.h)));
        c.send(P.encode.pixmap(PIX.GLOW, GLOW_SIZE, GLOW_SIZE, P.PIX.PREMUL, true));
        c.send(P.encode.pixels(PIX.GLOW, 0, 0, GLOW_SIZE, GLOW_SIZE, Art.glow(GLOW_SIZE, [0, 136, 255])));
        for (const id of PIX.PREVIEW) c.send(P.encode.pixmap(id, Preview.W, Preview.H, P.PIX.PREMUL, true));
        this.uploaded = true;
    }

    // -------- frames --------
    _invalidate() { this.dirty = true; this._kick(); }
    _kick() {
        if (!this.shown || this.building || !this.conn || !this.granted || this.inflight || this.conn.congested) return;
        if (!this.dirty && this.settled) return;
        this._frame();
    }
    _frame() {
        // One list, built anew in place: the message is a copy of it.
        const ops = this.ops ? this.ops.reset() : (this.ops = new Ops());
        this.hits = View.draw(ops, this._viewState());
        this.dirty = false;
        this.settled = !this.anim.busy();
        this.inflight = true;
        this.frames++;
        this.conn.send(P.encode.frame(ops.bytes()));
        this._clear('tick');
        this.timers.tick = this._timer(() => { this.timers.tick = null; this.inflight = false; this._kick(); }, TICK_TIMEOUT_MS);
    }
    _tick(c) {
        if (c !== this.conn) return;
        this.failures = 0;          // a frame was taken: the backoff starts over
        this._clear('tick');
        this.inflight = false;
        this._kick();
    }
    _viewState() {
        const { faces } = Faces.load();
        const ps = this.previewState;
        const mix = this.anim.get('pv', 0);
        return {
            faces, groups: this.groups, focus: this.focus, get: (k) => this.settings.get(k), demoCall: this.demoCall,
            anim: (name, def) => this.anim.get(name, def),
            info: { version: this.spec.version, status: this.statusText || '—', previewNote: ps.note,
                controller: !!(this.info && this.info.caps & P.CAP.CONTROLLER) },
            preview: { off: ps.off, live: ps.live, slots: ps.slot < 0 ? [] : [{ id: PIX.PREVIEW[0], alpha: 1 - mix }, { id: PIX.PREVIEW[1], alpha: mix }] }
        };
    }

    // -------- preview --------
    _updatePreview(force) {
        if (!this.shown || this.building || !this.conn || !this.uploaded) return;
        const now = this.clock(), ps = this.previewState;
        if (!force && now - ps.at < PREVIEW_MIN_MS) return;
        const get = (k) => this.settings.get(k);
        let m;
        try { m = Preview.model(get, this.hud(), this.demoCall); } catch (e) { this.log.warn('settings preview: ' + e); return; }
        const key = Preview.key(m);
        if (key === ps.key) return;
        ps.key = key;
        ps.at = now;
        ps.off = !!m.off;
        ps.live = !!m.live;
        ps.note = m.off ? 'G65 HUD is off: the windshield shows BMW\'s own display.' :
            m.live ? 'Your current guidance, with these settings.' :
            !m.turn ? (get('navDirections') === 'off' ? 'Turn guidance is off.' : '') : 'An example: a right turn with lanes.';
        const first = ps.slot < 0;
        const slot = first ? 0 : 1 - Math.round(this.anim.target('pv'));
        // Only the parts this pixmap does not hold already are drawn and
        // sent; its first picture is sent whole (a new pixmap's pixels
        // are undefined).
        let message = null;
        try {
            const parts = Preview.parts(this.makeArt(), m), have = ps.have[slot];
            if (!have) message = P.encode.pixelRects(PIX.PREVIEW[slot], [{ x: 0, y: 0, w: Preview.W, h: Preview.H }], (out, at) => {
                out.fill(0, at);
                for (const part of parts) if (part.key) Preview.place(out, at, part);
            });
            else {
                const changed = parts.filter((part) => have[part.name] !== part.key);
                let at = 0;
                const offsets = changed.map((part) => { const o = at; at += part.w * part.h * 4; return o; });
                if (changed.length) message = P.encode.pixelRects(PIX.PREVIEW[slot], changed, (out, start) => changed.forEach((part, i) => {
                    const px = part.pixels(), o = start + offsets[i];
                    if (px) out.set(px, o); else out.fill(0, o, o + part.w * part.h * 4);
                }));
            }
            ps.have[slot] = {};
            for (const part of parts) ps.have[slot][part.name] = part.key;
        } catch (e) { this.log.warn('settings preview: ' + (e && e.stack || e)); return; }
        if (message) this.conn.send(message);
        ps.slot = slot;
        if (first) this.anim.set('pv', slot);
        else this.anim.to('pv', slot, MS.preview);
        this._invalidate();
    }

    // -------- input --------
    _touch(phase, x, y) {
        if (!this.shown || !this.confirmed || !this.front) return;
        if (phase === 1) {
            const hit = this._hit(x, y);
            this._cancelPress();
            if (!hit || hit.kind === 'preview') return;
            this.press = { hit, x, y, name: this._pressName(hit) };
            this.anim.to(this.press.name, 1, MS.press);
            this._invalidate();
        } else if (phase === 2) {
            if (this.press && Math.hypot(x - this.press.x, y - this.press.y) > TOUCH_SLOP) this._cancelPress();
        } else if (phase === 3) {
            const p = this.press;
            if (!p) return;
            this._cancelPress();
            const hit = this._hit(x, y);
            if (!hit || hit.kind !== p.hit.kind || hit.group !== p.hit.group || hit.row !== p.hit.row) return;
            if (hit.kind === 'group') this._focus(hit.group, null);
            else {
                this._focus(hit.group, hit.row);
                const seg = hit.segments && hit.segments.find((s) => x >= s.x && x < s.x + s.w && (s.y === undefined || y >= s.y && y < s.y + s.h));
                this._activate(seg ? seg.value : undefined);
            }
        }
    }
    _pressName(hit) { return hit.kind === 'group' ? 'press:g' + hit.group : 'press:' + this.groups[hit.group].id + hit.row; }
    _cancelPress() {
        if (!this.press) return;
        this.anim.to(this.press.name, 0, MS.release);
        this.press = null;
        this._invalidate();
    }
    _hit(x, y) {
        return (this.hits || []).find((h) => x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h) || null;
    }
    // FrontCCU RotaryEncoderStateFront: [0] sequence, [1..2] knob (BE), [3] press, [4] tilt.
    _ccu(b) {
        if (!this.shown || !this.confirmed || !this.front || !this.grabbed || b.length < 5) return;
        const prev = this.ccu;
        const knob = b.readUInt16BE(1), press = b[3], tilt = b[4];
        if (!prev) {
            // The first event is the reference; a press or tilt already
            // under way when the page took the controller does not count.
            this.ccu = { knob, press: press === 0 ? 'neutral' : 'blocked', tilt: tilt === 0 ? 'neutral' : 'blocked' };
            return;
        }
        const now = { knob, press: prev.press, tilt: prev.tilt };
        this.ccu = now;
        let moved = false;
        if (knob !== KNOB_INVALID && prev.knob !== KNOB_INVALID) {
            const turn = ((knob - prev.knob + 0x8000) & 0xffff) - 0x8000;
            // A jump this large is a resync (wrap, restart), not a turn.
            if (turn && Math.abs(turn) <= KNOB_MAX_STEP) { this._move(turn); moved = true; }
        }
        if (this._ccuTilt(now, tilt)) moved = true;
        // Any accepted turn or tilt while the button is held (also in the
        // same event as its release) cancels the press: it was a move,
        // not a click. Nothing arms again until the button is back at 0.
        if (moved) this._ccuStray(now);
        this._ccuPress(now, press);
    }
    _ccuPress(now, press) {
        if (press === 0) {
            const armed = now.press === 'armed', p = this.press;
            now.press = 'neutral';
            if (armed) {
                this._cancelPress();
                if (p && p.controller && p.hit.group === this.focus.group && p.hit.row === this.focus.row) this._activate();
            }
        } else if (press === 1 || press === 2) {
            if (now.press !== 'neutral') return;
            now.press = 'armed';
            this.press = { hit: { kind: 'row', group: this.focus.group, row: this.focus.row }, x: -1e6, y: -1e6, name: 'press:' + this.groups[this.focus.group].id + this.focus.row, controller: true };
            this.anim.to(this.press.name, 1, MS.press);
            this._invalidate();
        } else {
            if (now.press === 'armed' && this.press && this.press.controller) this._cancelPress();
            now.press = 'blocked';
        }
    }
    // An accepted movement blocks the button until it is back at 0, also
    // from neutral: a press starting in the same event as a turn or tilt
    // is part of that movement, not a click.
    _ccuStray(now) {
        if (now.press === 'armed' && this.press && this.press.controller) this._cancelPress();
        now.press = 'blocked';
    }
    _ccuTilt(now, tilt) {
        if (tilt === 0) { now.tilt = 'neutral'; return false; }
        const dir = TILT[tilt];
        if (!dir) {
            if (!TILT_IGNORED[tilt] && !this.tiltSeen.has(tilt)) { this.tiltSeen.add(tilt); this.log.info('settings page: controller tilt ' + tilt + ' ignored'); }
            now.tilt = 'blocked';
            return false;
        }
        // Short turning long keeps the direction: one action per push.
        if (now.tilt !== 'neutral') return false;
        now.tilt = dir;
        if (dir === 'up') this._move(-1);
        else if (dir === 'down') this._move(1);
        else this._tilt(dir === 'left' ? -1 : 1);
        return true;
    }
    _move(steps) {
        const g = this.focus.group;
        if (this.focus.move(steps)) this._focusChanged(g);
    }
    _tilt(dir) {
        const row = this.focus.current();
        if (row && row.kind === 'choice') {
            const i = row.options.findIndex((o) => o.value === this.settings.get(row.key)) + dir;
            if (i >= 0 && i < row.options.length) this.settings.set(row.key, row.options[i].value);
            return;
        }
        const g = this.focus.group;
        if (this.focus.switchGroup(dir)) this._focusChanged(g);
    }
    _focus(group, row) {
        const g = this.focus.group;
        if (this.focus.select(group, row)) this._focusChanged(g);
    }
    _activate(value) {
        const row = this.focus.current();
        if (!row) return;
        if (row.kind === 'bool') this.settings.set(row.key, !this.settings.get(row.key));
        else if (row.kind === 'choice') {
            if (value === undefined) {
                const i = row.options.findIndex((o) => o.value === this.settings.get(row.key));
                value = row.options[(i + 1) % row.options.length].value;
            }
            if (value !== this.settings.get(row.key)) this.settings.set(row.key, value);
        } else if (row.kind === 'action') {
            if (row.id === 'demoCall') {
                this.demoCall = !this.demoCall;
                this.anim.to('switch:demoCall', this.demoCall ? 1 : 0, MS.toggle);
                this._updatePreview(true);
                this._invalidate();
            } else this.emit('action', row.id);
        }
    }

    // -------- animation targets --------
    _initAnim() {
        this.animReady = true;
        this.anim.set('focusY', View.rowY(this.focus.row));
        this.anim.set('navY', View.navY(this.focus.group));
        this.anim.set('enter', 1);
        this.anim.set('help', 1);
        this.anim.set('switch:demoCall', 0);
        const { faces } = Faces.load();
        for (const g of this.groups) for (const r of g.rows) {
            if (r.kind === 'bool') this.anim.set('switch:' + r.key, this.settings.get(r.key) ? 1 : 0);
            if (r.kind === 'choice') this._segTarget(faces, r, false);
        }
    }
    _segTarget(faces, row, ease) {
        const seg = View.segments(faces, row);
        const s = seg.parts.find((p) => p.value === this.settings.get(row.key)) || seg.parts[0];
        for (const k of ['x', 'y', 'w']) {
            if (s[k] === undefined) continue;
            if (ease) this.anim.to('seg:' + row.key + ':' + k, s[k], MS.seg);
            else this.anim.set('seg:' + row.key + ':' + k, s[k]);
        }
    }
    _focusChanged(previousGroup) {
        this.anim.to('focusY', View.rowY(this.focus.row), MS.focus);
        if (this.focus.group !== previousGroup) {
            this.anim.to('navY', View.navY(this.focus.group), MS.nav);
            this.anim.set('enter', 0);
            this.anim.to('enter', 1, MS.enter);
        }
        this.anim.set('help', 0);
        this.anim.to('help', 1, MS.help);
        this._invalidate();
    }
    _settingChanged(key) {
        if (!this.animReady) return;
        const row = this.groups.reduce((f, g) => f || g.rows.find((r) => r.key === key), null);
        if (row && row.kind === 'bool') this.anim.to('switch:' + key, this.settings.get(key) ? 1 : 0, MS.toggle);
        if (row && row.kind === 'choice') this._segTarget(Faces.load().faces, row, true);
        if (this.shown) {
            this._invalidate();
            this.previewState.at = 0;
            this._updatePreview(false);
        }
    }

    // -------- timers --------
    _timer(fn, ms) { const t = this.timers.setTimeout(fn, ms); if (t && t.unref) t.unref(); return t; }
    _every(fn, ms) { const t = this.timers.setInterval(fn, ms); if (t && t.unref) t.unref(); return t; }
    _clear(name) {
        const t = this.timers[name];
        if (!t) return;
        if (name === 'keep' || name === 'poll') this.timers.clearInterval(t); else this.timers.clearTimeout(t);
        this.timers[name] = null;
    }
    _stopTimers() { for (const n of ['keep', 'poll', 'tick', 'confirm']) this._clear(n); }
}

module.exports = { SettingsPage, TILT, MS, BACK_W, PIX };
