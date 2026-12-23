'use strict';
// Cooperate with other HUD applications. This app announces availability
// in a standing file and yields while another app has a fresh active claim.
const fs = require('fs');
const path = require('path');

/** Write a file whole or not at all: a temp file renamed over it (a reader or a power cut never sees half). */
function writeWhole(file, text) {
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
}

const DIR = process.env.MGU_HUD_CLAIMS || '/dev/shm/mgu-hud';
const TOUCH_MS = 2000, FRESH_MS = 6000;
const STANDING = '.standing';

/*
 * The claims' folder, made if it is not there (Node 8: no recursive mkdir; /dev/shm is there). Every app writes in
 * it, each as its own user, so it is opened as /tmp is (1777, sticky: anyone writes, only a file's owner removes
 * it); mkdir's mode alone would lose the group and other write to the umask. Only the app that made the folder can
 * open it: the others' chmod fails, and once tried it is not tried again until the folder is made anew.
 */
let opened = false;
function folder() {
    let made = false;
    try { fs.mkdirSync(DIR); made = true; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    if (opened && !made) return;
    opened = true;
    try { fs.chmodSync(DIR, 0o1777); } catch (e) { /* another app's folder: it opens it */ }
}

class HudClaim {
    static others(id) {
        let names = [];
        try { names = fs.readdirSync(DIR); } catch (e) { return []; }
        const now = Date.now();
        return names.filter((n) => {
            if (n === id || n.endsWith(STANDING) || n.endsWith('.tmp')) return false;     // .tmp: a claim being written
            try {
                const f = path.join(DIR, n);
                return now - fs.statSync(f).mtimeMs < FRESH_MS && JSON.parse(fs.readFileSync(f, 'utf8')).held === true;
            } catch (e) { return false; }
        });
    }

    static standing(id, on) {
        const f = path.join(DIR, id + STANDING);
        try {
            if (JSON.parse(fs.readFileSync(f, 'utf8')).on === !!on) return;
        } catch (e) { /* not written yet */ }
        try { folder(); writeWhole(f, JSON.stringify({ on: !!on }) + '\n'); } catch (e) { /* tmpfs gone */ }
    }
}
module.exports = { HudClaim };
