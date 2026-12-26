'use strict';
// The app's log file, written off the main thread: the head unit's flash can
// take seconds over one write, and the HUD has 2.5 s to say it is alive. One
// write at a time, in order; what comes meanwhile goes with the next.
const fs = require('fs');
// Bytes. The log's readers refuse a file over 512 KB: no file gets beyond
// LIMIT, but for a write still under way as the process ends (QUEUE more).
const LIMIT = 256 * 1024, QUEUE = 240 * 1024;
// A write this long under way is given up and sent again, twice in all: each
// one that hangs keeps a thread of the process's pool. On 26 Dec 2026 the log
// ended after a stall of the head unit although the app ran on for 9 minutes.
const STUCK_MS = 30000, TRIES = 2;
const ms = () => { const t = process.hrtime(); return t[0] * 1000 + t[1] / 1e6; };
class FileLog {
    constructor(file, now) {
        this.file = file;
        this.now = now || ms;
        this.turn = 0;                  // of the write whose end counts
        this.again = 0;                 // writes given up
        this.since = this.sent = 0;     // the write under way: first sent, last sent
        this.queue = this.writing = '';
        this.bytes = this.busy = 0;     // of the queue, of the write under way
        this.lost = 0;                  // lines neither written nor on their way
        this.done = false;
    }
    write(line) {
        if (this.done) return this._sync(line);
        const n = Buffer.byteLength(line);
        // Before the queue is found full: a hung write is what fills it.
        if (this.writing && this.again < TRIES && this.now() - this.sent >= STUCK_MS) this._retry();
        if (this.busy + this.bytes + n > QUEUE) { this.lost++; return; }
        this.queue += line;
        this.bytes += n;
        if (!this.writing) this._next();
    }
    // What was under way goes first; should it end after all, its lines are
    // there twice, never lost.
    _retry() {
        const since = this.since;
        this.again++;
        this.queue = this.writing + this.queue;
        this.bytes += this.busy;
        this._next();
        this.since = since;
    }
    // For the road recording: s the write under way has taken, writes given
    // up, lines lost; null while all is well.
    trouble() {
        const s = this.writing ? Math.floor((this.now() - this.since) / 1000) : 0;
        return s >= 5 || this.again || this.lost ? [s, this.again, this.lost].map((n) => Math.min(99999, n)) : null;
    }
    _marker() { return this.lost ? new Date().toISOString() + ' WARN ' + this.lost + ' log lines lost\n' : ''; }
    _next() {
        const turn = ++this.turn;
        this.writing = '';
        this.busy = 0;
        if (!this.queue || this.done) return;
        this.since = this.sent = this.now();
        const lost = this.lost, text = this.writing = this.queue + this._marker();
        this.busy = Buffer.byteLength(text);
        this.queue = '';
        this.bytes = this.lost = 0;
        // Each step only while this write still counts: not after _retry or
        // finish, which send its lines themselves.
        const append = () => {
            if (turn !== this.turn) return;
            fs.appendFile(this.file, text, (e) => {
                if (turn !== this.turn) return;
                // Part of it may be there: said as lost all the same.
                if (e) this.lost += lost + text.split('\n').length - 1 - (lost ? 1 : 0);
                this._next();
            });
        };
        fs.stat(this.file, (e, st) => {
            if (turn !== this.turn) return;
            if (!e && st.size && st.size + this.busy > LIMIT) fs.rename(this.file, this.file + '.1', append);
            else append();
        });
    }
    // What may not be in the file yet (its first part may be already).
    unwritten() { return this.writing + this.queue; }
    _sync(text) {
        try {
            let size = 0;
            try { size = fs.statSync(this.file).size; } catch (e) { /* the first line */ }
            if (size && size + Buffer.byteLength(text) > LIMIT) fs.renameSync(this.file, this.file + '.1');
            fs.appendFileSync(this.file, text);
        } catch (e) { /* data dir not writable (host preview) */ }
    }
    // The process ends: no write of ours finishes any more, so what is left
    // is written here, and every later line at once. A line under way may
    // then be there twice, never lost.
    finish() {
        if (this.done) return;
        this.done = true;
        this.turn++;
        const rest = this.writing + this.queue + this._marker();
        this.queue = this.writing = '';
        this.lost = 0;
        if (rest) this._sync(rest);
    }
}
module.exports = { FileLog, LIMIT, QUEUE, STUCK_MS, TRIES };
