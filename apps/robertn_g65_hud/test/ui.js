'use strict';
// Run every ID7 page through the same command stream as the app and replay
// in the kit's software renderer. No car services or host graphics needed.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { context } = require('./fixture');
const kit = require('../package/javascript/kit/record');
const { Canvas } = require('../package/javascript/kit/canvas');
const themes = require('../package/javascript/kit/themes');
const cfg = require('../package/javascript/page_config');
const Page = require('../package/javascript/page');
const Projection = require('../package/javascript/projection');
const { SCENES } = require('../package/javascript/showroom');
const { palette } = require('../package/javascript/art030');
const fonts = require('../package/javascript/kit/fonts');
const sensors = require('../package/javascript/sensors');
const ctx = context(), hud = new Projection(ctx);
// Keep offline readout examples in sync with the Daily layout thumbnail.
hud._now = () => ({ getHours: () => 16, getMinutes: () => 28 });
class MenuRecorder extends kit.Recorder {
    text(str, x, y, size, color, opts) {
        const font = fonts.get(opts && opts.font || 'label', size * this.textScale, String(str));
        for (const ch of String(str)) {
            assert(font.glyphs[ch.codePointAt(0)], 'Unsupported glyph ' + ch + ' in ' + str);
        }
        return super.text(str, x, y, size, color, opts);
    }
}
ctx.theme = () => themes.theme('m_tricolour');
ctx.canvas = (w, h) => new MenuRecorder(w, h);
ctx.ui = { image(id, cv) { assert.strictEqual(id, 'MAIN_GFX'); return cv; } };
const page = new Page(ctx, hud, cfg);
const out = process.argv[2];
if (out) fs.mkdirSync(out, { recursive: true });
function render(name) {
    const r = page.render();
    for (const t of r.targets) {
        assert(t.x >= 0 && t.x + t.w <= 1601 && t.y >= 0 && t.y + t.h <= 550, t.key + ' outside ' + name + ' ' + JSON.stringify(t));
        assert.strictEqual(r.targets.filter((p) => p.key === t.key).length, 1, 'Duplicate target ' + t.key);
    }
    if (out && name) {
        const cv = new Canvas(1600, 520);
        kit.play(r.words(), cv);
        fs.writeFileSync(path.join(out, name + '.png'), cv.png());
    }
    return r;
}
function tap(key) {
    const target = render().targets.find((t) => t.key === key);
    assert(target, 'Missing ' + key + ' on ' + page.tab);
    target.run();
}
try {
    assert.strictEqual(page.tabValue('position'), 'Centred · 100 %');
    assert.strictEqual(page.sensorText(sensors.get('time')), '16:28');
    assert.strictEqual(page.sensorText(sensors.get('power')), '-- kW');
    assert.strictEqual(page.sensorText(sensors.get('torque')), '-- Nm');
    for (const tab of cfg.tabs) { tap('tab:' + tab); render(tab); }
    tap('tab:windshield');
    for (const scene of SCENES) {
        tap('scene:' + scene);
        assert.strictEqual(page.scene, scene);
        assert(render('projection-' + scene.toLowerCase()).images.size > 0);
        assert.strictEqual(hud.pictures.size, 0);
        assert.strictEqual(hud.client.ready, false);
    }
    tap('set:roadView'); assert(hud.setting('roadView')); tap('set:roadView');
    tap('set:bmwCameras'); assert(!hud.setting('bmwCameras')); tap('set:bmwCameras');
    tap('tab:settings'); tap('set:accent'); render('palette');
    for (const key of Object.keys(palette)) {
        tap('pick:accent:' + key);
        assert.strictEqual(hud.setting('accent'), key);
        tap('set:accent');
    }
    tap('pick:cancel'); tap('tab:windshield'); tap('set:projection'); assert(!hud.setting('projection'));
    tap('set:projection'); tap('tab:look'); tap('page:1'); render('more');
    tap('layout:mview'); assert.strictEqual(hud._chosenName(), 'mview');
    tap('set:inElectric'); render('mode'); tap('pick:inElectric:g65');
    tap('set:byMode'); hud.drivePhev = 'electric'; assert.strictEqual(hud._chosenName(), 'g65');
    tap('set:byMode'); tap('tab:position'); tap('dn:hudScale'); tap('move:right');
    assert.strictEqual(hud.setting('hudScale'), 95);
    assert.strictEqual(page.tabValue('position'), 'Moved · 95 %');
    tap('move:centre'); assert.strictEqual(hud.setting('hudX'), 0);
    assert.strictEqual(page.tabValue('position'), 'Centred · 95 %');
    tap('tab:readouts'); tap('slots:choose'); render('slots'); tap('pick:slots:daily');
    assert.strictEqual(page.editLayout(), 'daily');
    assert.deepStrictEqual(ctx.errors, []);
    console.log('ID7 UI · all pages, controller actions, 23 colours, drive mode and 5 separate centre previews OK');
} finally { ctx.cleanup(); }
