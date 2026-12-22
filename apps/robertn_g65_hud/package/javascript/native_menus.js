// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The four RHMI actions work with the iDrive controller and no touch daemon.
// Use the same settings, slot ids and live state as the interactive page.
const sensors = require('./sensors');
const previews = require('./previews');
const showroom = require('./showroom');

class NativeMenus {
    constructor(page) {
        this.page = page;
        this.hud = page.hud;
        this.ui = page.ctx.ui;
        this.profiles = page.item('hudLayout').options.map(([id]) => ({ id, key: 'PROFILE_' + id.toUpperCase() }));
        this.fields = [];
        for (const { id } of this.profiles) {
            for (const slot of this.hud.slotsOf(id)) {
                this.fields.push({ layout: id, slot: slot.id, key: 'FIELD_' + id.toUpperCase() + '_' + slot.id });
            }
        }
        this.selection = null;
    }

    start() {
        const { page, ui } = this;
        ui.onClick('BTN_SCENE', () => {
            const scenes = showroom.SCENES;
            page.scene = scenes[(scenes.indexOf(page.scene) + 1) % scenes.length];
            page.kick();
        });
        ui.onClick('BTN_LAYOUT', () => this.openProfiles());
        for (const p of this.profiles) {
            ui.onClick(p.key, () => {
                if (!this.supports(p.id)) return;
                page.chooseLayout(page.lookKey(), p.id);
                return ui.close('PROFILES');
            });
        }
        ui.onClick('BTN_SLOTS', () => this.openFields());
        for (const f of this.fields) ui.onClick(f.key, () => {
            this.selection = f;
            return ui.open('MEASURES');
        });
        ui.onClick('RESET_G', () => { this.hud.resetG(); page.kick(); });
        ui.onClick('VALUE_DEFAULT', () => this.assign(null));
        for (const sensor of sensors.LIST) ui.onClick('VALUE_' + sensor.id.toUpperCase(), () => this.assign(sensor.id));
    }
    supports(id) {
        return this.page.item(this.page.lookKey()).options.some((o) => o[0] === id);
    }
    async openProfiles() {
        const chosen = this.hud._chosenName();
        await Promise.all(this.profiles.map(async (p) => {
            await this.ui.visible(p.key, this.supports(p.id));
            await this.ui.cells(p.key, 0, { Text2ndCol: p.id === chosen ? 'Selected' : '' });
        }));
        return this.ui.open('PROFILES');
    }
    reading(f) {
        const s = this.hud.slotSensor(f.layout, f.slot, this.hud.slotsOf(f.layout), true);
        return this.ui.cells(f.key, 0, { Text2ndCol: s ? s.name : 'Default' });
    }
    async openFields() {
        this.selection = null;
        await Promise.all(this.fields.map((f) => this.reading(f)));
        return this.ui.open('FIELDS');
    }
    async assign(value) {
        const f = this.selection;
        this.selection = null;
        if (!f) return;
        this.hud.setSlot(f.layout, f.slot, value);
        this.page.kick();
        await this.reading(f);
        return this.ui.close('MEASURES');
    }

    paint(cv) {
        const { page, hud } = this;
        const chosen = hud._chosenName();
        const text = (s, x, y, px, opt) => cv.text(s, x, y, px, opt && opt.color || '#eef3fa',
            Object.assign({ literal: true }, opt));
        const small = { color: '#a3b2c7' }, bold = { font: 'bold' };
        const accent = { font: 'bold', color: '#92cbff' };
        text('HUD examples', 36, 90, 23, bold);
        text(page.scene, 828, 90, 21, Object.assign({ align: 'right' }, accent));
        cv.fillRect(32, 112, 800, 1, '#3a506b');
        try {
            cv.image(showroom.image(hud.art, page.scene, (k) => page.get(k)), 32, 121, 800, 240);
        } catch (e) { text('Preview unavailable', 432, 237, 22, { align: 'center' }); }
        const dots = showroom.SCENES;
        dots.forEach((v, i) => cv.circle(432 + 21 * (i - (dots.length - 1) / 2), 82, 4,
            v === page.scene ? '#95ceff' : '#354863'));
        text('Sample data', 36, 410, 22, accent);
        text('Choose Preview to see the next example.', 36, 452, 21, small);
        const x = 896;
        text('Windshield', x, 90, 23, bold);
        text(page.layoutName(chosen), 1560, 90, 21, Object.assign({ align: 'right' }, accent));
        cv.fillRect(x, 112, 664, 1, '#3a506b');
        const preview = previews.get(chosen, 'small');
        if (preview) {
            text('Layout preview', x, 151, 19, small);
            cv.image(preview.id, x + 50, 180, 560, 128);
        } else {
            const source = hud.sources;
            const sourceState = (v) => v == null ? 'Waiting' : v > 0 ? 'Active' : 'Clear';
            const rows = [
                ['Guidance', page.valueText('navDirections')],
                ['Road view', page.get('roadView') ? hud.roadStatus() : 'Off'],
                ['BMW cameras', page.get('bmwCameras') ? hud.cameraStatus() : 'Off'],
                ['Vehicle alerts', sourceState(source.brake) + ' / ' + sourceState(source.emergency)]
            ];
            rows.forEach(([key, value], i) => {
                text(key, x, 156 + i * 52, 22, small);
                text(value, 1560, 156 + i * 52, 22, { align: 'right' });
            });
        }
        cv.fillRect(x, 361, 664, 1, '#3a506b');
        text('BMW continues to display speed, speed limits', x, 410, 21);
        text('and vehicle alerts on the windshield.', x, 446, 21);
    }
}

module.exports = NativeMenus;
