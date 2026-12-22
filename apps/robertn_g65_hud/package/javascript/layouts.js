'use strict';
// This application uses only packaged and validated instrument profiles.
const data = require('./hud_data');
const visible = require('./visible');
const sensors = require('./sensors');

const TYPES = {
    text: ['text', 'font'],
    scale: ['font'],
    stripe: [],
    shiftbar: [],
    arc: ['signal', 'min', 'max'],
    revbar: ['barH'],
    lights: [],
    badge: ['text', 'font', 'tone'],
    fill: [],
    box: [],
    grid: [],
    gridlabels: ['font'],
    segbar: ['signal', 'max'],
    mdash: [],
    sdash: ['geo', 'k', 'band', 'ticks', 'fuelSeg', 'oilSeg', 'strip', 'topEnd'],
    mview: ['path', 'scale', 'dial', 'dialAng', 'line'],
    vdash: ['tach', 'segs'],
    mtach: ['side', 'y0', 'y8', 'ym', 'xm', 'kTop', 'kBot', 'wBot', 'wTop'],
    icon: ['icon'],
    swatch: [],
    swatchimg: [],
    boxes: ['boxes'],
    atext: ['text', 'font'],
    dial: ['measure'],
    meter: ['signal', 'min', 'max'],
    gmeter: [],
    tiles: ['tiles'],
    revarc: ['center', 'r', 'start', 'sweep'],
    ribbon: ['curve', 'span'],
    deco: [],
    nav: [],
};
const CLASSES = ['ambient', 'content', 'overlay', 'alert'];

class Layouts {
    /** size: the target's [w, h] (800x480 HUD, 1920x720 cluster); widgets must fit on it. */
    constructor(dataDir, log, size) {
        this.size = size || [800, 480];
        this.log = log;
    }

    /** The layout called `name`, checked; throws with the reason when it can't be used. */
    load(name) {
        if (!/^[a-z0-9_-]+$/i.test(String(name))) throw new Error('bad layout name "' + name + '"');
        const raw = data.json('layouts/' + name + '.json');
        if (!raw || !Object.keys(raw).length) throw new Error('Missing layout "' + name + '"');
        this._validate(raw, name);
        // Warn (never refuse) about widgets the driver cannot see: under the hood, under BMW's
        // gear box or belt light on the cluster, outside the windshield window on the HUD.
        const target = this.size[0] === 1920 ? 'panel' : 'hud';
        // once per warning per run: layouts are loaded again and again (previews, the page), and repeating the same
        // lines rotated the app's log away in seconds on the car (Nov 10 2026)
        if (!this._warned) this._warned = new Set();
        visible.check(raw.widgets, target).forEach((w) => {
            const line = 'layout "' + name + '": ' + w;
            if (this._warned.has(line)) return;
            this._warned.add(line);
            this.log.warn(line);
        });
        return raw;
    }

    _validate(p, name) {
        const bad = (why) => { throw new Error('layout "' + name + '": ' + why); };
        if (!p || typeof p !== 'object') bad('not an object');
        if (p.schemaVersion !== 2) bad('schemaVersion must be 2 (got ' + p.schemaVersion + ')');
        if (!Array.isArray(p.widgets)) bad('missing widgets array');
        if (p.slots !== undefined) {
            if (!Array.isArray(p.slots)) bad('"slots" must be a list');
            p.slots.forEach((sl, i) => {
                if (!sl || !sl.id) bad('slots[' + i + '] has no id');
                if (!sensors.get(sl.default)) bad('slot "' + sl.id + '": default "' + sl.default + '" is not a sensor (shared/sensors.js)');
            });
        }
        const ids = {};
        p.widgets.forEach((w, i) => {
            const at = 'widgets[' + i + '] ("' + w.id + '")';
            if (!w.id) bad('widgets[' + i + '] has no id');
            if (ids[w.id]) bad('two widgets are called "' + w.id + '"');
            ids[w.id] = true;
            if (!TYPES[w.type]) bad(at + ' has unknown type "' + w.type + '"');
            ['x', 'y', 'w', 'h'].forEach((k) => { if (typeof w[k] !== 'number' || w[k] < 0) bad(at + ' needs a number ' + k); });
            if (w.x + w.w > this.size[0] || w.y + w.h > this.size[1]) bad(at + ' runs off the ' + this.size[0] + 'x' + this.size[1] + ' display');
            if (w.x < 120 || w.y < 100 || w.x + w.w > 680 || w.y + w.h > 228) bad(at + ' exceeds the instrument area');
            if (w.conn) bad(at + ' needs an additional connection');
            if (w.class && CLASSES.indexOf(w.class) < 0) bad(at + ' has unknown class "' + w.class + '"');
            if (w.exclusive) bad(at + ' sets exclusive, which would hide everything under it (the CarPlay / Android Auto map too)');
            if (w.conn !== undefined && !(Number.isInteger(w.conn) && w.conn >= 0 && w.conn <= 3)) bad(at + ' "conn" must be 0..3 (the connection to cluster-render)');
            if (w.toggle !== undefined && !/^!?[a-zA-Z0-9_]+(=[a-zA-Z0-9_]+)?$/.test(String(w.toggle))) bad(at + ' has a bad toggle "' + w.toggle + '"');
            if (w.hole !== undefined && !(Array.isArray(w.hole) && w.hole.length === 4 && w.hole.every((n) => typeof n === 'number'))) bad(at + ' "hole" must be [x, y, w, h]');
            TYPES[w.type].forEach((k) => { if (w[k] === undefined) bad(at + ' (' + w.type + ') needs "' + k + '"'); });
        });
    }

}

module.exports = Layouts;
