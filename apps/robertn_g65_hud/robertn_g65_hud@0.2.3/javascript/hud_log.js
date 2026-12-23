// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The private app log also holds SDK errors and provider output. Only
// these purpose-built, timestamped display events may leave that log.
const fs = require('fs');
const path = require('path');
const ALLOWED = {
    app: 'start ready stop disabled unsupported failed',
    renderer: 'ready unsupported disconnected refused',
    grant: 'under-250ms under-1s at-least-1s',
    slot: 'idle waiting acquiring parked shown suspended blocked failed loading',
    wait: 'roadbook popup list unknown occupied quiet',
    mode: 'off connecting unsupported waiting-hud hud-off hud-mode waiting-alerts warning no-fix no-turn no-marker vehicle busy error context turn marker',
    phase: 'none preannouncement announcement high-guiding high-guiding-detail passed',
    view: 'highway preview maneuver fixed',
    guide: 'gs0 gs1 gs2 gs31 gs32 single first middle last pedestrian-zone restricted-area',
    panel: 'single section inside tunnel border tollgate cleared',
    junction: 'shown cleared',
    bend: 'shown cleared',
    road: 'expired stale timing geometry down hidden reduced warning invalid',
    layer: 'waiting shown suspended stalled hidden error removed'
};
function valid(event) {
    const parts = event.split('.');
    if (parts.length !== 2) return false;
    if (parts[0] === 'layer') return false;
    const type = ['turn', 'lanes', 'context', 'marker'].includes(parts[0]) ? 'layer' : parts[0];
    return typeof ALLOWED[type] === 'string' && ALLOWED[type].split(' ').includes(parts[1]);
}

function readEvents(file) {
    const events = [];
    for (const suffix of ['.1', '']) {
        try {
            const st = fs.lstatSync(file + suffix);
            if (!st.isFile() || st.size > 512 * 1024) continue;
            for (const line of fs.readFileSync(file + suffix, 'utf8').split('\n')) {
                const m = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)\.\d{3}Z HUD (\d{1,3}\.\d{1,3}\.\d{1,3}) ([a-z0-9.\-]{3,30})$/.exec(line);
                if (m && valid(m[4])) events.push({ date: m[1], time: m[2], version: m[3], event: m[4] });
            }
        } catch (e) { /* first launch or rotation */ }
    }
    return events;
}

function snapshot(events) {
    const last = events[events.length - 1];
    if (!last) return { rows: ['No HUD events yet'], text: '' };
    const rows = [];
    for (let i = events.length - 1; i >= 0 && rows.length < 8; --i) {
        const e = events[i];
        if (e.date !== last.date || e.version !== last.version) break;
        rows.push(e.time + '  ' + e.event.replace('.', ' '));
    }
    return { rows, text: ['G65 HUD ' + last.version + '  ' + last.date + ' UTC'].concat(rows).join('\n') };
}

// Same ID7 preview geometry as the native Logs page. Leave the lower
// 220 px free for the RHMI caption. The code is text, never a URL.
function graphic(text) {
    const { Canvas } = require('./kit/canvas');
    const { QrCode } = require('./kit/qrcodegen');
    const code = QrCode.encodeText(text, QrCode.Ecc.MEDIUM);
    const cv = new Canvas(957, 639);
    const w = Math.floor(400 / (code.size + 8)), side = w * (code.size + 8);
    const x = Math.floor((957 - side) / 2), y = Math.floor((419 - side) / 2);
    cv.fillRect(x, y, side, side, '#ffffff');
    for (let j = 0; j < code.size; ++j) for (let i = 0; i < code.size; ++i)
        if (code.getModule(i, j)) cv.fillRect(x + (4 + i) * w, y + (4 + j) * w, w, w, '#000000');
    return cv.png();
}

function install(ctx) {
    const { ui, log } = ctx;
    const rhmi = ui.rhmi, page = ui.comp('HUD_LOG'), preview = ui.comp('LOG_PREVIEW');
    let active = null, folder, count = 0, pending = false, visible = false;
    let resources = null, restored = false, reopen = false, opening = false;
    // A lost RHMI reply must not disable every subsequent tap on HUD log.
    async function reply(op, promise) {
        let timer;
        try {
            return await Promise.race([promise, new Promise((resolve, reject) => {
                timer = setTimeout(() => reject(new Error(op + ' timed out')), 4000);
            })]);
        } finally { clearTimeout(timer); }
    }
    async function release(file) {
        if (!file) return;
        try { await reply('release', rhmi.getResourceBundle().destroyResourceHandles([file])); }
        catch (e) { log.warn('HUD log handle: ' + e); }
        try { fs.unlinkSync(file); } catch (e) { /* already removed */ }
    }
    function prepare() {
        // The raw RHMI application opens an ID. The menu's resource pass
        // covers MAIN only. Preload this state too before app.initialized().
        if (!resources) resources = Promise.resolve().then(() => reply('resources', page.updateResources()))
            .then(() => true).catch((e) => {
                resources = null;
                log.warn('HUD log resources: ' + e);
                return false;
            });
        return resources;
    }
    async function render(open) {
        if (!await prepare()) return;
        const current = snapshot(readEvents(path.join(ctx.dataDir, ctx.spec.id + '.log')));
        const caption = (s) => reply('caption', preview.setValue(0, 'Description', s, 'Text'));
        const image = (s) => reply('image', preview.setValue(0, 'Illustration', s, 'ResourceId'));
        const old = active;
        // Clear an old QR in the same batch as the new rows. Publish
        // the text first, even if the image provider is unavailable.
        if (old && preview) {
            try { await image('hud-log-empty.png'); }
            catch (e) { log.warn('HUD log image reset: ' + e); }
        }
        await Promise.all(Array.from({ length: 8 }, (_, i) => ui.text('LOG_LINE_' + i, current.rows[i] || '')));
        await reply('rows', rhmi.flush());
        if (open) await reply('open', rhmi.openState('HUD_LOG'));
        if (!preview) return;
        active = null;
        await release(old);
        let file;
        try {
            if (!current.text) {
                await caption('No events recorded');
                return reply('empty page', rhmi.flush());
            }
            if (!folder) {
                folder = fs.mkdtempSync(path.join(process.env.SCREEN_DIR || '/dev/shm', 'g65-log-'));
                fs.chmodSync(folder, 0o755);
            }
            file = path.join(folder, 'hud-' + (++count) + '.png');
            fs.writeFileSync(file, graphic(current.text), { flag: 'wx' });
            fs.chmodSync(file, 0o644);
            await reply('register', rhmi.getResourceBundle().createResourceHandles([file]));
            await image(file);
            await caption('Scan while parked to copy these events. Times in UTC, newest first.');
            await reply('preview', rhmi.flush());
            active = file;
        } catch (e) {
            await release(file);
            log.warn('HUD log image: ' + e);
            await caption('QR unavailable. Photograph the events on the left. Times in UTC.');
            await reply('fallback', rhmi.flush());
        }
    }
    function refresh(open) {
        if (pending) {
            // Going back and reopening while the previous QR is still
            // being registered must not swallow a tap or stack pages.
            if (open && !opening && !visible) reopen = true;
            return;
        }
        pending = true;
        opening = open;
        return render(open).catch((e) => log.warn('HUD log page: ' + e)).then(() => {
            pending = opening = false;
            const showAgain = reopen && !visible, repaint = restored && visible;
            reopen = restored = false;
            if (showAgain || repaint) return refresh(showAgain);
        });
    }
    ui.onClick('OPEN_LOG', () => refresh(true));
    ui.onClick('LOG_REFRESH', () => refresh(false));
    if (page) page.on('visible', (ev) => {
        visible = !!ev && (ev.visible === true || ev.visible === 1 || ev.visible === 'true');
        if (visible) reopen = false;
        else opening = false;
        if (visible && !pending) refresh(false);
    });
    rhmi.on('restoreHmi', () => {
        resources = null;
        if (pending) restored = true;
        else if (visible) refresh(false);
        else prepare();
    });
    process.once('exit', () => {
        if (active) try { fs.unlinkSync(active); } catch (e) {}
        if (folder) try { fs.rmdirSync(folder); } catch (e) {}
    });
    return prepare();
}
module.exports = { valid, readEvents, snapshot, graphic, install };
