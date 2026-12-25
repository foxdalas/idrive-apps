// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// Road signs: navigation's own pictures at the G65's size, read-only, and
// text wherever a picture is missing.
const assert = require('assert');
const zlib = require('zlib');
const R = require('../package/javascript/roadicons030');
const Nav = require('../package/javascript/nav');
const { valid } = require('../package/javascript/hud_log');
const { Canvas } = require('../package/javascript/kit/canvas');

const handle = (id, over) => Object.assign({ valid: true, id, url: '', cache: true, variant: 'NOT_USED' }, over);
const icon = (text, id, over) => ({ icon: { text, iconHandle: handle(id, over) } });
const body = (...elements) => ({ description: { elements } });

// The line: leading signs with a picture, then the words.
{
    const l = R.roadLine(body(icon('A8', 'a8'), { spacer: 'SLASH' }, icon('E52', 'e52'), { spacer: 1 }, { text: 'Stuttgart' }, icon('B10', 'b10')));
    assert.deepStrictEqual(l.roads.map((r) => [r.text, r.handle.id]), [['A8', 'a8'], ['E52', 'e52']]);
    assert.deepStrictEqual(l.rest, ['A8 / E52 Stuttgart B10', 'E52 Stuttgart B10', 'Stuttgart B10']);
    for (const b of [null, {}, body(), body({ text: 'Ringstrasse' }, icon('A8', 'a8')), body({ icon: { text: 'A8' } }), body({ icon: { text: 'A8', iconHandle: 12 } }),
        body(icon('A8', 'a8', { valid: false })), body(icon('A8', '')), body(icon('A8', 'x'.repeat(3000)))]) assert.strictEqual(R.roadLine(b), null);
    const e = Nav.decodeEvent({ branch: Object.assign({ branchType: 'BRANCH_RIGHT' }, body(icon('A8', 'secret'), { text: 'Ulm' })) });
    assert.strictEqual(e.roadLine.rest[1], 'Ulm');
    assert.strictEqual(e.road, 'A8 Ulm', 'the text stays whole');
    assert(!Nav.describe(e).includes('secret'));
    assert.strictEqual('roadLine' in Nav.decodeEvent({ branch: { branchType: 'BRANCH_RIGHT' } }), false);
}
// PNGs: every filter, palette, grey, few bits, 16 bits, transparency.
const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; ++k) c = c >>> 1 ^ (c & 1 ? 0xedb88320 : 0); } return ~c >>> 0; };
function png(w, h, depth, type, lines, extra, other) {
    const chunk = (kind, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(kind, 4, 'latin1'); d.copy(b, 8); b.writeUInt32BE(crc(b.slice(4, 8 + d.length)), 8 + d.length); return b; };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = depth; head[9] = type; head[12] = other || 0;
    return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head)].concat((extra || []).map(([k, d]) => chunk(k, Buffer.from(d))),
        [chunk('IDAT', zlib.deflateSync(Buffer.from([].concat(...lines)))), chunk('IEND', Buffer.alloc(0))]));
}
const px = (b) => Array.from(R.decodePng(b).rgba);
assert.deepStrictEqual(px(png(2, 1, 8, 6, [[0, 1, 2, 3, 4, 5, 6, 7, 8]])), [1, 2, 3, 4, 5, 6, 7, 8]);
assert.deepStrictEqual(px(png(2, 5, 8, 0, [[0, 10, 20], [1, 10, 10], [2, 1, 1], [3, 5, 5], [4, 1, 1]])).filter((v, i) => i % 4 === 0),
    [10, 20, 10, 20, 11, 21, 10, 20, 11, 21]);
assert.deepStrictEqual(px(png(3, 1, 2, 3, [[0, 0x18]], [['PLTE', [255, 0, 0, 0, 255, 0, 0, 0, 255]], ['tRNS', [0]]])), [255, 0, 0, 0, 0, 255, 0, 255, 0, 0, 255, 255]);
assert.deepStrictEqual(px(png(2, 1, 1, 0, [[0, 0x40]], [['tRNS', [0, 1]]])), [0, 0, 0, 255, 255, 255, 255, 0]);
assert.deepStrictEqual(px(png(1, 1, 16, 2, [[0, 200, 1, 100, 2, 50, 3]])), [200, 100, 50, 255]);
assert.deepStrictEqual(px(png(1, 1, 8, 4, [[0, 90, 128]])), [90, 90, 90, 128]);
{
    const cv = new Canvas(90, 56);
    cv.roundRect(0, 0, 90, 56, 10, [0, 70, 160, 255]);
    const good = cv.png(), a = R.decodePng(good);
    assert(Buffer.from(cv.d).equals(a.rgba), 'our own encoder reads back');
    for (const bad of [Buffer.alloc(0), Buffer.alloc(99), good.slice(0, good.length - 30), good.slice(0, 40), png(2, 1, 8, 6, [[0, 1]]), png(2, 1, 8, 6, [[9, 1, 2, 3, 4, 5, 6, 7, 8]]),
        png(5000, 1, 8, 6, [[0]]), png(1, 1, 8, 6, [[0, 1, 2, 3, 4]], [], 1), png(1, 1, 8, 3, [[0, 7]], [['PLTE', [1, 2, 3]]]), png(1, 1, 8, 3, [[0, 0]])]) assert.throws(() => R.decodePng(bad));
    // 28 high, the width rounded down, the colour kept to the soft edge.
    const f = R.fit(a);
    assert.deepStrictEqual([f.w, f.h, f.rgba.length], [45, 28, 45 * 28 * 4]);
    const at = (x, y) => Array.from(f.rgba.slice(4 * (y * f.w + x), 4 * (y * f.w + x) + 4));
    assert.deepStrictEqual(at(22, 14), [0, 70, 160, 255]);
    assert(at(0, 0)[3] < 60 && at(1, 1)[2] >= 158, 'no dark fringe');
    assert.strictEqual(R.fit({ w: 10, h: 10, rgba: Buffer.alloc(400, 255) }).w, 28);
    assert.strictEqual(R.fit({ w: 1000, h: 10, rgba: Buffer.alloc(40000) }), null);
}
const sign = (w) => { const cv = new Canvas(w, 40); cv.roundRect(0, 0, w, 40, 6, [0, 70, 160, 255]); return cv.png(); };
const rest = () => new Promise((done) => setTimeout(done, 2));
function rig(answer) {
    const r = { now: 0, calls: [], events: [], logs: [], proxies: 0, shut: 0 };
    const signals = { proxy: () => { r.proxies++; return r.down ? Promise.reject(new Error('no')) : Promise.resolve({ shutdown: () => { r.shut++; } }); },
        call: (p, method, params, ms) => { r.calls.push([method, params, ms]); return Promise.resolve().then(() => answer(params.resourceID.id)); } };
    r.icons = new R.RoadIcons(signals, { info: (m) => r.logs.push(m) }, (e) => r.events.push(e), () => r.now);
    return r;
}
const ok = (data) => ({ ResolveResourceError: 'NO_ERROR', resource: { type: 'PNG', data } });
(async () => {
    // Text first, then sign by sign from the left; each asked for once.
    const two = R.roadLine(body(icon('A8', 'a8'), icon('E52', 'e52'), { text: 'Ulm' }));
    {
        const r = rig((id) => ok({ data: sign(id === 'a8' ? 60 : 80) }));
        assert.deepStrictEqual(r.icons.line(two), { icons: [], text: 'A8 E52 Ulm' });
        r.icons.line(two);
        await rest();
        assert.deepStrictEqual(r.calls, [['resolveResource', { resourceID: handle('a8') }, 900]]);
        const one = r.icons.line(two);
        assert.deepStrictEqual([one.icons.map((i) => [i.w, i.h]), one.text], [[[42, 28]], 'E52 Ulm']);
        await rest();
        assert.strictEqual(r.calls.length, 1, 'not in one go');
        r.now = 300;
        r.icons.line(two);
        await rest();
        const both = r.icons.line(two);
        assert.deepStrictEqual([both.icons.map((i) => i.w), both.text], [[42, 56], 'Ulm']);
        assert.notStrictEqual(both.icons[0].key, both.icons[1].key);
        r.now = 1e6;
        r.icons.line(two);
        await rest();
        assert.deepStrictEqual([r.calls.length, r.proxies, r.events], [2, 1, ['roadicon.shown']]);
        assert(!/a8|e52/i.test(r.logs.join()), 'no road in the log');
        // The cache is bounded.
        for (let i = 0; i < 100; ++i) r.icons.line(R.roadLine(body(icon('B' + i, 'b' + i))));
        assert(r.icons.signs.size <= R.CACHE);
        r.icons.stop();
        assert.strictEqual(r.shut, 1);
    }
    // Every plain form of the bytes.
    for (const form of [(b) => b, (b) => new Uint8Array(b), (b) => Array.from(b), (b) => b.toString('base64'), (b) => b.toString('latin1'), (b) => JSON.parse(JSON.stringify(b)), (b) => ({ data: b })]) {
        const r = rig(() => ({ resource: { type: 1, data: form(sign(60)) } }));
        r.icons.line(two);
        await rest();
        assert.strictEqual(r.icons.line(two).icons.length, 1, String(form));
    }
    // No picture we can draw: text for good, and the log says which kind.
    for (const [reply, code] of [[{ resource: { type: 'SVG', data: { data: Buffer.from('<svg/>') } } }, 'svg'], [{ resource: { type: 3 } }, 'jpeg'], [{ resource: { type: 255 } }, 'bad'], [ok({ data: Buffer.alloc(80) }), 'bad'], [ok(null), 'bad']]) {
        const r = rig(() => reply);
        for (let i = 0; i < 5; ++i) { assert.strictEqual(r.icons.line(two).text, 'A8 E52 Ulm'); await rest(); r.now += R.SIGN_RETRY_MS; }
        assert.deepStrictEqual([r.calls.length, r.events], [1, ['roadicon.' + code]]);
    }
    // Refused or timed out: three tries, a minute apart.
    for (const answer of [() => ({ ResolveResourceError: 'INVALID_RESOURCE_ID' }), () => ({ ResolveResourceError: 1, resource: ok({ data: sign(60) }).resource }), () => null, () => { throw new Error('timeout'); }]) {
        const r = rig(answer);
        for (let i = 0; i < 8; ++i) { r.icons.line(two); await rest(); r.now += R.SIGN_RETRY_MS / 2; }
        assert.deepStrictEqual([r.calls.length, r.events], [R.TRIES, ['roadicon.refused']]);
    }
    // The service missing: asked for again after half a minute.
    {
        const r = rig(() => ok(sign(60)));
        r.down = true;
        r.icons.line(two);
        await rest();
        r.now = R.PROXY_RETRY_MS - 1;
        r.icons.line(two);
        await rest();
        assert.deepStrictEqual([r.proxies, r.calls.length, r.events], [1, 0, ['roadicon.unavailable']]);
        r.down = false;
        r.now++;
        r.icons.line(two);
        await rest();
        assert.strictEqual(r.icons.line(two).icons.length, 1);
        // Stopped while it connects: closed again, nothing asked.
        const s = rig(() => ok(sign(60)));
        s.icons.line(two);
        s.icons.stop();
        await rest();
        assert.deepStrictEqual([s.calls.length, s.shut], [0, 1]);
    }
    for (const c of 'shown refused unavailable bad svg jpeg bmp'.split(' ')) assert(valid('roadicon.' + c), c);
    console.log('PASS road signs: navigation\'s pictures at 28 px, else text');
})().catch((e) => { console.error(e); process.exit(1); });
