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
    wait: 'roadbook popup list unknown occupied quiet refused',
    mode: 'off connecting unsupported waiting-hud hud-off hud-mode no-fix no-turn no-marker vehicle busy error context turn marker',
    phase: 'none preannouncement announcement high-guiding high-guiding-detail passed',
    view: 'highway preview maneuver fixed',
    guide: 'gs0 gs1 gs2 gs31 gs32 single first middle last pedestrian-zone restricted-area',
    panel: 'single section inside tunnel border tollgate cleared',
    junction: 'shown cleared',
    bend: 'shown cleared',
    road: 'expired stale timing geometry down hidden reduced invalid unstamped',
    layer: 'waiting shown suspended stalled hidden error removed',
    // 'allowed' and the reasons are the app's, the rest the renderer's.
    cover: 'on off allowed moving no-speed no-valid no-standstill no-turn unsupported waiting shown suspended stalled hidden error removed',
    route: 'calculating ready',
    scene: 'built shown lapsed answered dropped refused error alg-proven alg-off lcw-proven lcw-off road-map road-camera road-plain',
    // The turn's street line: how many words, and whether they fit.
    street: 'none words-1 words-2 words-3 words-more fits cut',
    dockrow: 'on off built shown lapsed refused error no-speed no-cruise no-limit',
    roadicon: 'shown refused unavailable bad svg jpeg bmp',
    // The icon's tilt: proven, or no longer (turning030.js).
    tilt: 'yaw yaw-lost steering steering-lost'
};
function valid(event) {
    const parts = event.split('.');
    if (parts.length !== 2) return false;
    if (parts[0] === 'layer') return false;
    const type = ['turn', 'lanes', 'context', 'marker'].includes(parts[0]) ? 'layer' : parts[0];
    return typeof ALLOWED[type] === 'string' && ALLOWED[type].split(' ').includes(parts[1]);
}

// more: lines on their way to the file, perhaps in it already.
function readEvents(file, more) {
    const events = [], add = (line) => {
        const m = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)\.\d{3}Z HUD (\d{1,3}\.\d{1,3}\.\d{1,3}) ([a-z0-9.\-]{3,30})$/.exec(line);
        if (m && valid(m[4])) events.push({ date: m[1], time: m[2], version: m[3], event: m[4] });
    };
    let last = [];
    for (const suffix of ['.1', '']) {
        try {
            const st = fs.lstatSync(file + suffix);
            if (!st.isFile() || st.size > 512 * 1024) continue;
            last = fs.readFileSync(file + suffix, 'utf8').split('\n');
            last.forEach(add);
        } catch (e) { /* first launch or rotation */ }
    }
    if (more) more.split('\n').filter((line) => !last.includes(line)).forEach(add);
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
// 220 px free for the RHMI caption. The code holds the local download URL or an offline event summary.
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

// Use the same socket-activated archive service as Maps. Only a tap
// may request a save. Never send a queued save again on reconnect.
class Archives {
    constructor(update, socketPath) {
        this.update = update;
        this.path = socketPath || '/dev/shm/waze-on-cluster/logs.sock';
    }
    open(save) {
        if (this.socket) {
            if (save && this.state && !this.state.saving) this.save();
            else if (save && !this.state) this.pending = true;
            return;
        }
        this.pending = !!save;
        const sock = this.socket = require('net').createConnection(this.path);
        let buffer = '';
        sock.setEncoding('utf8');
        sock.setTimeout(4000, () => sock.destroy());
        sock.on('error', () => sock.destroy());
        sock.on('close', () => {
            if (sock !== this.socket) return;
            this.close();
            this.update();
        });
        sock.on('data', data => {
            if (sock !== this.socket) return;
            buffer += data;
            if (buffer.length > 32768) return sock.destroy();
            let end;
            while ((end = buffer.indexOf('\n')) >= 0) {
                let s;
                try { s = JSON.parse(buffer.slice(0,end)); } catch (e) { return sock.destroy(); }
                buffer = buffer.slice(end+1);
                if (!s || s.ev !== 'state' || typeof s.saving !== 'boolean') continue;
                sock.setTimeout(0);
                clearTimeout(this.timer);
                const url = typeof s.url === 'string' &&
                    /^http:\/\/(?:[0-9]{1,3}\.){3}[0-9]{1,3}:8475\/[a-f0-9]{32}\/$/.test(s.url) ? s.url : null;
                const count = Array.isArray(s.archives) ? s.archives.length : 0;
                this.state = {url, saving:s.saving, count, error:!!s.error};
                const request = this.pending;
                this.pending = false;
                if (request && !s.saving) this.save();
                else this.update();
            }
        });
    }
    save() {
        this.state.saving = true;
        this.socket.write('{"cmd":"save"}\n');
        // A rate-limited save may not produce a reply. Refresh state once.
        this.timer = setTimeout(() => { this.close(); this.open(false); }, 4000);
        this.update();
    }
    close() {
        clearTimeout(this.timer);
        if (this.socket) this.socket.destroy();
        this.socket = this.state = null;
        this.pending = false;
    }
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
    let activeUrl = null;
    const archives = new Archives(() => {
        if (!visible) return;
        if (pending) restored = true;
        else refresh(false);
    });
    async function render(open) {
        if (!await prepare()) return;
        const current = snapshot(readEvents(path.join(ctx.dataDir, ctx.spec.id + '.log'), log.unwritten && log.unwritten()));
        const service = archives.state;
        const url = service && service.url;
        const status = !service ? 'Offline events only' : service.saving ? 'Saving logs…' :
            service.error ? 'Save failed' : !url ? 'Enable car hotspot' : 'Saved logs • ' + service.count;
        current.rows.splice(1, 0, 'HUD ' + ctx.spec.version + '  ·  ' + status);
        const caption = (s) => reply('caption', preview.setValue(0, 'Description', s, 'Text'));
        const image = (s) => reply('image', preview.setValue(0, 'Illustration', s, 'ResourceId'));
        const old = active;
        // Clear an old QR in the same batch as the new rows. Publish
        // the text first, even if the image provider is unavailable.
        const reuse = !!(old && url && url === activeUrl && !open);
        if (old && preview && !reuse) {
            try { await image('hud-log-empty.png'); }
            catch (e) { log.warn('HUD log image reset: ' + e); }
        }
        await Promise.all(Array.from({ length: 8 }, (_, i) => ui.text('LOG_LINE_' + i, current.rows[i] || '')));
        await reply('rows', rhmi.flush());
        if (open) await reply('open', rhmi.openState('HUD_LOG'));
        if (!preview || reuse) return;
        activeUrl = null;
        active = null;
        await release(old);
        let file;
        try {
            if (service && !url || !service && !current.text) {
                await caption(service ? 'Connect to the car hotspot to download logs.' : 'No events recorded');
                return reply('empty page', rhmi.flush());
            }
            if (!folder) {
                folder = fs.mkdtempSync(path.join(process.env.SCREEN_DIR || '/dev/shm', 'g65-log-'));
                fs.chmodSync(folder, 0o755);
            }
            file = path.join(folder, 'hud-' + (++count) + '.png');
            fs.writeFileSync(file, graphic(url || current.text), { flag: 'wx' });
            fs.chmodSync(file, 0o644);
            await reply('register', rhmi.getResourceBundle().createResourceHandles([file]));
            await image(file);
            await caption(url ? 'Save logs, connect to the car hotspot and scan to download the archive.' :
                'Offline QR • events only. Archive service unavailable.');
            await reply('preview', rhmi.flush());
            if (url && (!visible || !archives.state || archives.state.url !== url)) {
                await release(file);
                return;
            }
            active = file;
            activeUrl = url;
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
    // The drawn settings page opens the log too.
    ctx.openLog = () => refresh(true);
    ui.onClick('LOG_REFRESH', () => {
        archives.open(true);
        if (!archives.state) return refresh(false);
    });
    if (page) page.on('visible', (ev) => {
        visible = !!ev && (ev.visible === true || ev.visible === 1 || ev.visible === 'true');
        if (visible) {
            reopen = false;
            archives.open(false);
        } else {
            opening = false;
            archives.close();
            if (activeUrl) {
                const old = active;
                activeUrl = active = null;
                release(old);
            }
        }
        if (visible && !pending) refresh(false);
    });
    rhmi.on('restoreHmi', () => {
        resources = activeUrl = null;
        if (pending) restored = true;
        else if (visible) refresh(false);
        else prepare();
    });
    process.once('exit', () => {
        archives.close();
        if (active) try { fs.unlinkSync(active); } catch (e) {}
        if (folder) try { fs.rmdirSync(folder); } catch (e) {}
    });
    return prepare();
}
module.exports = { Archives, valid, readEvents, snapshot, graphic, install };
