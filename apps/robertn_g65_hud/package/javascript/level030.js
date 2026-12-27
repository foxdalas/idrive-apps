// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The HUD's share of the processor. BMW runs Store apps in oap.slice, which
// a loaded head unit gives little: the road stood still for up to 2.2 s
// (27 Dec 2026). Cluster renderer 0.11.25 has a helper that moves this app's
// process, and no other's, to where Maps on cluster and the renderer run
// (standard.slice), and no higher. BMW's app manager may move it back when
// the app's page opens or closes: so the group is read every CHECK_MS and
// asked for again.
const { group } = require('./load030');

const SOCKET = '/dev/shm/cluster-render/level.sock', THERE = '/standard.slice/robertn_g65_hud';
// Refused or no helper (an older renderer): again after some minutes.
// So also after TRIES moves that did not last until the next look.
const CHECK_MS = 10000, REFUSED_MS = 300000, ANSWER_MS = 5000, LINES = 20, TRIES = 3;

class Level030 {
    // read(file) and connect(path): node's own, except in tests.
    constructor(now, log, read, connect) {
        this.now = now;
        this.log = log;
        this.read = read || ((f) => require('fs').readFileSync(f, 'utf8'));
        this.connect = connect || ((p) => require('net').connect(p));
        this.next = -Infinity;
        this.said = '';
        this.lines = 0;
        this.sock = null;
        this.tries = 0;
    }
    // From the HUD's tick.
    tick() {
        const now = this.now();
        if (now < this.next || this.sock) return;
        this.next = now + CHECK_MS;
        const at = group(this.read);
        if (at.split(',')[0] === THERE) {
            this.tries = 0;
            return this._say('processor group: ' + at);
        }
        if (!/^\/oap\.slice(\/|,)/.test(at)) {
            this.next = now + REFUSED_MS;
            return this._say('processor group: ' + at + '; left there');
        }
        if (this.tries++ >= TRIES) this.next = now + REFUSED_MS;
        this._ask(at);
    }
    _ask(at) {
        let text = '', over = false;
        const sock = this.sock = this.connect(SOCKET);
        const end = (why) => {
            if (over) return;
            over = true;
            clearTimeout(timer);
            this.sock = null;
            sock.destroy();
            const said = why || text.trim().slice(0, 200) || 'no answer';
            if (!/^ok /.test(said)) this.next = this.now() + REFUSED_MS;
            this._say('processor group: ' + at + '; asked for the services\' share: ' + said);
        };
        const timer = setTimeout(() => end('no answer'), ANSWER_MS);
        if (timer.unref) timer.unref();
        this.stop = () => { over = true; clearTimeout(timer); this.sock = null; sock.destroy(); };
        sock.on('data', (b) => { if (text.length < 1000) text += b; });
        sock.on('error', (e) => end(e.code === 'ENOENT' ? 'no helper (Cluster renderer before 0.11.25)' : e.code || 'failed'));
        sock.on('close', () => end());
    }
    close() {
        if (this.sock) this.stop();
    }
    _say(what) {
        if (what === this.said || this.lines >= LINES) return;
        this.said = what;
        this.lines++;
        this.log.info(what);
    }
}
module.exports = { Level030, SOCKET, CHECK_MS, REFUSED_MS };
