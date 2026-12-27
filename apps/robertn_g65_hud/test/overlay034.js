// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The G65's 2D animations, played by the renderer (overlay030.js): the
// panels, the lane row with its own-lane arrow, the bend chevrons.
const assert = require('assert');
const O = require('../package/javascript/overlay030');
const G65 = require('../package/javascript/g65030');
const { Canvas } = require('../package/javascript/kit/canvas');
const { harness } = require('./harness');
const { Glass } = require('./overlay_glass');

const near = (a, b, e, what) => assert(Math.abs(a - b) <= (e || .01), (what || '') + ' ' + a + ' is not ' + b);
function start(settings) {
    const h = harness(Object.assign({ roadView: false, motion: true }, settings));
    const glass = new Glass(h.client, () => h.clock.now);
    const tick = (ms) => { h.tick(ms); glass.answer(); };
    return Object.assign({}, h, { glass, tick, look: (n) => glass.look(n, h.clock.now), run: (ms) => { for (let t = 0; t < ms; t += 50) tick(50); } });
}
const L = (d, hi) => ({ follow: hi ? d : 'NONE', others: hi ? [] : [d], hi: !!hi });
const A = { kind: 'turn', dir: 'RIGHT', dist: '300', unit: 'm', road: 'Main', routeEpoch: 1, src: 'events', uid: 5 };
const B = { kind: 'turn', dir: 'LEFT', dist: '900', unit: 'm', road: 'Side', routeEpoch: 1, src: 'events', uid: 6 };
const C = { kind: 'turn', dir: 'RIGHT', dist: '1,5', unit: 'km', road: 'Third', routeEpoch: 1, src: 'events', uid: 7 };

// FastOutSlowIn, the cubic Bézier (0.4, 0, 0.2, 1): its points at the
// parameters 1/4, 1/2 and 3/4.
near(O.ease(.2125), .15625, 1e-6); near(O.ease(.35), .5, 1e-6); near(O.ease(.5625), .84375, 1e-6);
assert.deepStrictEqual([O.ease(0), O.ease(1)], [0, 1]);

// Every layer is an effect: an image that is no instruction part would
// cost the hand-off. The turn image is the instruction, and empty.
{
    const h = start();
    h.nav.show = Object.assign({}, A, { then: B });
    h.tick();
    const layers = h.glass.log.filter((m) => m.op === 'layer');
    assert.strictEqual(layers.length, 8);
    for (const l of layers) assert(l.kind === 'effect' && l.hud_instruction === undefined && l.visible === 0 && l.yield === 1, JSON.stringify(l).slice(0, 90));
    assert.strictEqual(h.glass.log.filter((m) => m.op === 'asset').length, 1, 'one sheet');
    assert(h.last('turn').every((v) => v === 0) && h.last('turn').length === G65.TURN.w * G65.TURN.h * 4, 'the instruction image is empty');
    assert(!h.hud.pictures.has('row'));
    // Both panels come in together from up and left, at 0.75, in 500 ms.
    const t0 = h.clock.now;
    h.glass.answer();
    const at = (ms) => [h.glass.look('first0', t0 + ms), h.glass.look('second0', t0 + ms)];
    for (const [ms, a] of [[0, 0], [125, .25], [250, .5], [500, 1]]) {
        const [f, s] = at(ms);
        near(f.alpha, a); near(f.x, -21 * (1 - a)); near(f.y, -43 * (1 - a)); near(f.scale, .75 + .25 * a);
        near(s.alpha, a); near(s.x, -21 * .75 * (1 - a)); near(s.y, -43 * .75 * (1 - a)); near(s.scale, .75 + .25 * a);
    }
    h.run(1000);
    assert.strictEqual(h.look('first0').layer.anims.size, 0, 'at rest nothing plays');
    near(h.look('first0').alpha, 1);
    // A distance alone: the pixels, in its rows only, and no animation.
    const n = h.glass.log.length;
    h.nav.show = Object.assign({}, A, { dist: '250', then: B });
    h.tick();
    const news = h.glass.log.slice(n);
    assert(news.length === 1 && news[0].op === 'frame' && news[0].bytes < 50000, JSON.stringify(news.map((m) => [m.op, m.bytes])));
    // The next manoeuvre: the first leaves in place, the second flies to
    // the first's place at the first's size, the new ones come in.
    h.nav.show = Object.assign({}, B, { then: C });
    h.tick();
    const t1 = h.clock.now, look = (name, ms) => h.glass.look(name, t1 + ms);
    for (const [ms, a] of [[0, 0], [250, .5], [499.9, 1]]) {
        const out = look('first0', ms), two = look('second0', ms);
        near(out.alpha, 1 - a); near(out.x, 0); near(out.y, 0); near(out.scale, 1);
        near(two.alpha, 1 - a); near(two.x, 21 * a); near(two.y, 42.75 * a); near(two.scale, 1 + a / 3);
        near(look('first1', ms).alpha, a); near(look('second1', ms).alpha, a);
        near(look('first1', ms).x, -21 * (1 - a));
    }
    // It lands there: (466,72) + (21,42.75) is (487,114.75), 0.75 x 4/3 is 1.
    near(466 + look('second0', 499.99).x, 487); near(72 + look('second0', 499.99).y, 114.75); near(.75 * look('second0', 499.99).scale, 1, .001);
    assert(look('first1', 0).z > look('first0', 0).z && look('first0', 0).z > look('second1', 0).z, 'the new one on top, the first panel over the second');
    h.run(900);
    assert(!h.look('first0').on && !h.look('second0').on, 'what left is hidden');
    assert.strictEqual(h.look('second0').layer.anims.size, 0);
    // No second one any more: it leaves the same way, the first stays.
    h.nav.show = Object.assign({}, B);
    h.tick();
    near(h.glass.look('second1', h.clock.now + 250).x, 10.5);
    near(h.glass.look('first1', h.clock.now + 250).alpha, 1);
    // Another mode: everything at once.
    h.hud.sources.block = () => 'vehicle';
    h.tick();
    assert(!h.hud.overlay.active, 'another mode clears the panels');
    h.ctx.cleanup();
}
// A manoeuvre replaced half way in leaves from where it is.
{
    const h = start();
    h.nav.show = A;
    h.tick(); h.run(200);
    const before = h.look('first0').alpha;
    assert(before > .2 && before < .6, String(before));
    h.nav.show = B;
    h.tick();
    near(h.look('first0').alpha, before + .1, .02);
    h.run(900);
    assert(!h.look('first0').on);
    h.nav.show = C;
    h.tick(); h.run(900);
    near(h.look('first0').alpha, 1); assert(!h.look('first1').on);
    h.ctx.cleanup();
}
// Road signs come before the street in both panels, once there are pictures
// of them: the pixels change, nothing plays.
{
    const h = start();
    const sign = (key, w, rgba) => ({ key, w, h: 28, rgba: Buffer.concat(Array(w * 28).fill(Buffer.from(rgba))) });
    const blue = sign('a8', 40, [0, 0, 255, 255]), green = sign('e52', 50, [0, 128, 0, 255]), wide = sign('w', 215, [255, 0, 0, 255]);
    let there = false;
    h.hud.roadIcons = { stop() {}, line: (l) => ({ icons: there ? l.signs : [], text: there ? 'Ulm' : 'A8 E52 Ulm' }) };
    h.nav.show = Object.assign({}, A, { road: 'A8 E52 Ulm', roadLine: { signs: [blue, green] }, then: Object.assign({}, B, { roadLine: { signs: [blue] } }) });
    h.tick(); h.run(1000);
    const px = (x, y, second) => { const c = O.CELL[second ? 'second0' : 'first0'], o = ((c.y + y) * O.SHEET.w + c.x + x) * 4; return Array.from(h.glass.sheet.d.slice(o, o + 3)); };
    const seen = () => [px(8 + 65 + 2 + 20, 8 + 33 + 14), px(8 + 65 + 2 + 40 + 6 + 25, 8 + 33 + 14)];
    assert.notDeepStrictEqual(seen(), [[0, 0, 255], [0, 128, 0]]);
    const n = h.glass.log.length;
    there = true;
    h.tick();
    assert.deepStrictEqual(seen(), [[0, 0, 255], [0, 128, 0]]);
    assert.deepStrictEqual(px(6 + Math.round(67 * .75) + 15, 6 + Math.round(33 * .75) + 10, true), [0, 0, 255], 'and in the second, at its scale');
    // 2 px round each and 2 between them: nothing of a sign there.
    assert.deepStrictEqual([72, 73, 74, 75, 114, 115, 120, 121].map((x) => px(x, 55)[2] > 200 || px(x, 55)[1] > 100), [false, false, false, true, true, false, false, true]);
    assert(h.glass.log.slice(n).every((m) => m.op === 'frame'), 'only pixels');
    // Longer than the line: it fades out by x 270, as text does.
    h.nav.show = Object.assign({}, A, { road: 'A8 E52 Ulm', roadLine: { signs: [wide] } });
    h.tick();
    assert(px(8 + 255, 55)[0] > 240 && px(8 + 269, 55)[0] < 40 && px(8 + 272, 55)[0] < 5, 'faded: ' + [px(263, 55), px(277, 55)]);
    // Street names off: no signs either.
    h.ctx.settings.set('street', false);
    h.nav.show = Object.assign({}, A, { road: 'A8 E52 Ulm', roadLine: { signs: [blue, green] } });
    h.tick();
    assert.notDeepStrictEqual(seen()[0], [0, 0, 255]);
    h.ctx.cleanup();
}
// The lane row and its arrow.
{
    const h = start();
    const lanes = (ccp, rec, extra) => Object.assign({ lanes: [L('LEFT'), L('STRAIGHT_ON'), L('RIGHT', rec === 2), L('RIGHT', rec === 3)], rec, ccp }, extra);
    h.nav.show = Object.assign({}, A, { lanes: lanes(0, 2) });
    h.tick();
    const t0 = h.clock.now, row = (ms) => h.glass.look('row', t0 + ms);
    near(row(0).alpha, 0); near(row(500).alpha, .5); near(row(1000).alpha, 1);
    // Under the car's lane: 54 + 7.5 whole; from 20 px lower, after 500 ms.
    const x = (i) => 54 + 7.5 + 36 * i;
    for (const [ms, y] of [[0, 33], [500, 33], [1000, 33 - 20 * O.ease(.5)], [1500, 13]]) { near(row(ms).own[0], 61); near(row(ms).own[1], y, .1); }
    assert.strictEqual(row(0).own[2], 1);
    // The copy runs to the recommended lane, waits, fades, and again.
    for (const ms of [100, 400, 900, 1300, 1499, 1900]) {
        const p = O.ease((ms % 1500) / 1500), want = O.ghostAt(p, x(0), x(2));
        near(row(ms).ghost[0], want[0], .8, 'ghost at ' + ms); near(row(ms).ghost[1], want[1], .05, 'ghost at ' + ms);
    }
    h.run(3000);
    // The car changes lane: 2500 ms, no jump. The lanes change at once.
    h.nav.show = Object.assign({}, A, { lanes: lanes(1, 2) });
    h.tick();
    const t1 = h.clock.now, later = (ms) => h.glass.look('row', t1 + ms);
    near(later(0).own[0], 61); near(later(1250).own[0], 61 + 36 * O.ease(.5), .3); near(later(2500).own[0], 97);
    near(later(0).alpha, 1);
    h.run(3000);
    // In the lane to take: no copy.
    h.nav.show = Object.assign({}, A, { lanes: lanes(2, 2) });
    h.tick();
    near(h.look('row').ghost[1], 0);
    h.run(3000);
    // Another count of lanes: no glide.
    h.nav.show = Object.assign({}, A, { lanes: { lanes: [L('LEFT'), L('STRAIGHT_ON'), L('STRAIGHT_ON'), L('RIGHT'), L('RIGHT', true)], rec: 4, ccp: 3 } });
    h.tick();
    near(h.look('row').own[0], Math.trunc(36 + 7.5 + 108));
    // Gone: 500 ms, then off.
    h.nav.show = A;
    h.tick();
    near(h.look('row').alpha, 1); near(h.glass.look('row', h.clock.now + 250).alpha, .5);
    h.run(900);
    assert(!h.look('row').on);
    h.ctx.cleanup();
}
// Chevrons: in and out 500 ms, a change of side crosses, tightness and
// numbers at once, the distance only with its presence.
{
    const h = start();
    const bend = (o) => Object.assign({ kind: 'curve', side: 'right', range: 120, dist: '120', unit: 'm' }, o);
    h.nav.show = Object.assign({}, A, { dist: '800' });
    h.nav.curve = bend();
    h.tick();
    assert(!h.hud.pictures.has('context'), 'no image for the chevrons');
    near(h.glass.look('right', h.clock.now + 250).alpha, .5); near(h.glass.look('distance', h.clock.now + 250).alpha, .5);
    h.run(900);
    const n = h.glass.log.length;
    h.nav.curve = bend({ range: 110, dist: '110' });
    h.tick();
    assert.deepStrictEqual(h.glass.log.slice(n).map((m) => m.op), ['frame'], 'a number: pixels alone');
    h.nav.curve = bend({ side: 'left', range: 100, dist: '100' });
    h.tick();
    near(h.glass.look('right', h.clock.now + 125).alpha, .75); near(h.glass.look('left', h.clock.now + 125).alpha, .25);
    near(h.glass.look('distance', h.clock.now + 125).alpha, 1);
    h.run(900);
    h.nav.curve = null;
    h.tick();
    near(h.glass.look('left', h.clock.now + 250).alpha, .5);
    h.run(900);
    assert(!h.look('left').on && !h.look('right').on && !h.look('distance').on);
    h.ctx.cleanup();
}
// Motion off: everything in its place at once, no animation at all.
{
    const h = start({ motion: false });
    h.nav.show = Object.assign({}, A, { then: B, lanes: { lanes: [L('LEFT'), L('RIGHT', true)], rec: 1, ccp: 0 } });
    h.tick(); h.tick();
    near(h.look('first0').alpha, 1); near(h.look('second0').alpha, 1); near(h.look('row').alpha, 1);
    assert.deepStrictEqual(h.look('row').own, [61, 13, 1]);
    h.nav.show = B;
    h.tick();
    near(h.look('first1').alpha, 1); assert(!h.look('first0').on);
    assert.strictEqual(h.glass.log.filter((m) => m.op === 'animate').length, 0);
    h.ctx.cleanup();
}
// A gap of one poll: transparent, then the same step at once, no entrance.
{
    const h = start();
    h.nav.show = A;
    h.nav.routing = () => true;
    h.tick(); h.run(1000);
    h.nav.show = null;
    h.tick();
    assert(h.hud.held, 'held');
    near(h.look('first0').alpha, 0);
    h.nav.show = A;
    const n = h.glass.log.length;
    h.tick();
    near(h.look('first0').alpha, 1);
    assert(!h.glass.log.slice(n).some((m) => m.op === 'animate'));
    h.ctx.cleanup();
}
// A gap that ends with another step, or another route's: the image that
// holds the slot stays, the old panel is gone and never seen again, the new
// one comes in as after any step (the drive of 26 Dec 2026, 19:03:20: the
// slot went back to BMW for 2.6 s).
for (const next of [B, Object.assign({}, B, { routeEpoch: 2 }), Object.assign({}, A, { uid: 9 })]) for (const gap of [1, 8]) {
    const h = start();
    h.nav.show = Object.assign({}, A, { then: C, lanes: { lanes: [L('LEFT'), L('RIGHT', true)], rec: 1, ccp: 0 } });
    h.nav.routing = () => true;
    h.tick(); h.run(1000);
    const ref = h.hud.pictures.get('turn').ref;
    h.nav.show = null;
    for (let i = 0; i < gap; ++i) h.tick();
    assert(h.hud.held, 'held');
    h.nav.show = next;
    const n = h.glass.log.length;
    h.tick();
    assert.strictEqual(h.hud.pictures.get('turn').ref, ref, 'the slot keeps its image');
    assert(!h.glass.log.slice(n).some((m) => m.op === 'drop' || m.op === 'layer'), 'nothing dropped, nothing made');
    assert(!h.hud.held && !h.hud.pictures.get('turn').held && h.hud.pictures.get('turn').alpha === 1);
    assert(!h.look('second0').on && !h.look('second1').on && !h.look('row').on, 'the old one\'s other parts are gone');
    const t0 = h.clock.now;
    near(h.glass.look('first0', t0 + 250).alpha, .5); assert(!h.look('first1').on);
    h.run(700);
    near(h.look('first0').alpha, 1);
    h.ctx.cleanup();
}
// Longer than the hold: the slot is given back.
{
    const h = start();
    h.nav.show = A;
    h.nav.routing = () => true;
    h.tick(); h.run(1000);
    h.nav.show = null;
    h.run(2200);
    assert(!h.hud.pictures.has('turn'));
    h.ctx.cleanup();
}
// Behind a BMW pop-up an animation runs out: back, all is at rest.
{
    const h = start();
    h.nav.show = A;
    h.tick(); h.run(1000);
    h.nav.show = B;
    h.tick();
    h.client.emit('layer', h.hud.pictures.get('turn').ref, 'waiting');
    near(h.look('first1').alpha, 1); assert(!h.look('first0').on);
    assert(!h.hud.overlay.layers.some((s) => s.tracks.size), 'nothing left to play');
    h.ctx.cleanup();
}
// The renderer refuses one, or never shows a panel: images, at rest.
for (const how of ['refused', 'late', 'error']) {
    const h = start();
    h.nav.show = Object.assign({}, A, { lanes: { lanes: [L('LEFT'), L('RIGHT', true)], rec: 1, ccp: 0 } });
    if (how === 'late') h.glass.answer = () => {};
    h.tick();
    const ref = h.hud.overlay.first && h.hud.overlay.first.slots[0].ref;
    if (how === 'refused') h.client.emit('refused', 'layer', ref, 'too many layers');
    if (how === 'error') h.client.emit('layer', ref, 'error', 'shader');
    h.run(1300);
    assert(h.hud.overlay.failed, how);
    assert.strictEqual(h.glass.layers.size, 0, how + ': none of them left');
    assert(h.last('turn').equals(h.hud.art.turn(h.hud.programme.turn, true)), how + ': the turn as an image');
    assert(h.hud.pictures.has('row'), how + ': and its lanes');
    assert(!h.hud.failed, how + ': the HUD goes on');
    // Made again after 5 s, then 10 s; the third failure is the last word.
    if (how === 'refused') {
        for (const [s, next] of [[5, B], [10, C]]) {
            h.run(s * 1000);
            h.nav.show = Object.assign({}, h.nav.show, { dist: '200' });
            h.run(1000);
            assert(h.hud.overlay.failed, 'the image of a step on the display stays');
            h.nav.show = Object.assign({}, next, { lanes: { lanes: [L('LEFT'), L('RIGHT', true)], rec: 1, ccp: 0 } });
            h.run(1000);
            assert(h.hud.overlay.able && h.hud.overlay.visible, 'moving again with the next step after ' + s + ' s');
            assert(!h.hud.pictures.has('row'), 'its lanes with it');
            h.client.emit('refused', 'layer', h.hud.overlay.first.slots[0].ref, 'too many layers');
            h.run(100);
            assert(h.hud.overlay.failed);
        }
        h.run(120000);
        h.nav.show = Object.assign({}, A);
        h.run(1000);
        assert(h.hud.overlay.failed, 'three failures: images until the renderer connects again');
    }
    h.ctx.cleanup();
}
// At rest the display shows what the images would.
{
    const h = start();
    h.nav.show = Object.assign({}, A, { then: B, lanes: { lanes: [L('LEFT'), L('STRAIGHT_ON', true)], rec: 1, ccp: 1, bar: .5 } });
    h.tick(); h.run(3000);
    const a = h.glass.draw(new Canvas(800, 480), h.clock.now), b = new Canvas(800, 480);
    b.blit({ w: G65.TURN.w, h: G65.TURN.h, d: h.hud.art.turn(h.nav.show, true) }, G65.TURN.x, G65.TURN.y);
    b.blit({ w: G65.ROW.w, h: G65.ROW.h, d: G65.laneRow(h.hud.art, h.nav.show.lanes) }, G65.ROW.x, G65.ROW.y);
    let worst = 0;
    // An image ends at its rectangle, in the panels' soft edge; outside it
    // only that shadow may be there.
    const inside = (x, y) => [G65.TURN, G65.ROW].some((r) => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h);
    for (let y = 0; y < 480; ++y) for (let x = 0; x < 800; ++x) {
        const i = (y * 800 + x) * 4;
        if (!inside(x, y)) { assert(!a.d[i] && !a.d[i + 1] && !a.d[i + 2], 'ink at ' + x + ',' + y); continue; }
        for (let k = 0; k < 4; ++k) worst = Math.max(worst, Math.abs(a.d[i + k] * (k < 3 ? a.d[i + 3] / 255 : 1) - b.d[i + k] * (k < 3 ? b.d[i + 3] / 255 : 1)));
    }
    assert(worst <= 4, 'worst difference ' + worst);
    for (let y = 286; y < 480; ++y) for (let x = 0; x < 800; ++x) assert(!a.d[(y * 800 + x) * 4 + 3], 'nothing over KOMBI');
    h.ctx.cleanup();
}
// The socket is full: pixels wait, commands do not. Whatever the settings,
// no layer shows a cell whose pixels have not been sent.
{
    const { ClusterRender } = require('../package/javascript/cluster_render_client');
    const crypto = require('crypto'), hash = (b) => crypto.createHash('sha1').update(b).digest('hex');
    const cellOf = (d, c) => { const b = Buffer.from(d.buffer, d.byteOffset, d.byteLength), out = [];
        for (let y = 0; y < c.h; ++y) out.push(b.slice(((c.y + y) * O.SHEET.w + c.x) * 4, ((c.y + y) * O.SHEET.w + c.x + c.w) * 4)); return hash(Buffer.concat(out)); };
    const rows = (hi) => ({ lanes: [L('LEFT', hi === 0), L('RIGHT', hi === 1)], rec: hi, ccp: hi ? 0 : 1 });
    const C2 = Object.assign({}, C, { dir: 'LEFT' });
    for (const motion of [true, false]) {
        const h = start({ motion, lanes: true, laneCcp: true }), o = h.hud.overlay, STALL = 150;
        h.client.queued = ClusterRender.prototype.queued;
        const honest = (what) => {
            const l = h.client.layers.get(o.sheet);
            for (const name of ['first0', 'first1', 'second0', 'second1', 'row']) {
                const at = h.look(name);
                if (at && at.alpha > 0) assert.strictEqual(cellOf(h.glass.sheet.d, O.CELL[name]), cellOf(l.image, O.CELL[name]), what + ': ' + name + ' shows old pixels');
            }
        };
        const names = (n) => [n + '0', n + '1'], up = (n) => names(n).filter((x) => h.look(x).alpha > 0);
        const settle = () => h.run(1800);
        const full = () => { h.client.blocked = true; }, drain = () => { h.client.blocked = false; h.client._pump(); h.client.emit('drained'); };
        h.nav.show = Object.assign({}, A, { then: B, lanes: rows(1) }); settle(); honest('A');
        h.nav.show = Object.assign({}, B, { then: C, lanes: rows(0) }); settle(); honest('B');
        const old = up('first'); assert.strictEqual(old.length, 1);
        // A new step while it is full: the old one a moment longer, then nothing.
        full();
        h.nav.show = Object.assign({}, C2, { lanes: rows(1) }); h.tick(50);
        assert.deepStrictEqual(up('first'), old, 'the old panel until the new one can come');
        h.run(STALL + 100); honest('C waits');
        assert.deepStrictEqual([up('first'), up('second'), h.look('row').alpha], [[], [], 0], 'then none');
        assert(!o.visible && !o.lanesShown);
        h.run(3000);
        assert(!o.failed && !up('first').length, 'a full socket is no refusal');
        // Another takes its place before it was ever shown.
        h.nav.show = Object.assign({}, A, { uid: 9, road: 'Fourth', then: C2, lanes: rows(0) }); h.run(300); honest('superseded');
        assert(!up('first').length && !up('second').length);
        drain();
        for (let i = 0; i < 40; ++i) { h.tick(50); honest('drained'); }
        assert(o.visible && o.lanesShown && up('first').length === 1 && up('second').length === 1);
        near(h.look('row').alpha, 1); near(h.look(up('first')[0]).alpha, 1);
        // Held, and back with another distance while it is full.
        o.hold();
        full();
        for (let i = 0; i < 10; ++i) { h.nav.show = Object.assign({}, h.nav.show, { dist: '120' }); h.tick(50); honest('back'); }
        assert(!o.visible && !up('first').length, 'not back with the old distance');
        drain(); h.tick(50); honest('back, drained');
        assert(o.visible && up('first').length === 1); near(h.look(up('first')[0]).alpha, 1);
        // The same step's distance: gone too, once it has waited too long.
        full();
        h.nav.show = Object.assign({}, h.nav.show, { dist: '90' }); h.run(STALL + 150); honest('distance');
        assert(!up('first').length);
        drain(); near(h.look(up('first')[0]).alpha, 1); honest('distance, drained');
        // A warning while it is full: all of it goes, and nothing comes back.
        full();
        h.nav.show = Object.assign({}, B, { lanes: rows(1) }); h.tick(50);
        o.clear(); drain();
        assert.strictEqual(h.glass.layers.size, 0);
        h.ctx.cleanup();
    }
}
console.log('PASS the G65 2D animations: panels, lane row, own-lane arrow and its copy, chevrons; at once for warnings, at rest without a renderer that can');
