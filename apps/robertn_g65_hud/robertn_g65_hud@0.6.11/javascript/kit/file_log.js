'use strict';
// The app's log file, written off the main thread: the head unit's flash can
// take seconds over one write, and the HUD has 2.5 s to say it is alive. One
// write at a time, in order; what comes meanwhile goes with the next.
const fs = require('fs');
// Bytes. The log's readers refuse a file over 512 KB: no file gets beyond
// LIMIT, but for a write still under way as the process ends (QUEUE more).
const LIMIT = 256 * 1024, QUEUE = 240 * 1024;
class FileLog {
    constructor(file) {
        this.file = file;
        this.queue = this.writing = '';
        this.bytes = this.busy = 0;     // of the queue, of the write under way
        this.lost = 0;                  // lines neither written nor on their way
        this.done = false;
    }
    write(line) {
        if (this.done) return this._sync(line);
        const n = Buffer.byteLength(line);
        if (this.busy + this.bytes + n > QUEUE) { this.lost++; return; }
        this.queue += line;
        this.bytes += n;
        if (!this.writing) this._next();
    }
    _marker() { return this.lost ? new Date().toISOString() + ' WARN ' + this.lost + ' log lines lost\n' : ''; }
    _next() {
        this.writing = '';
        this.busy = 0;
        if (!this.queue || this.done) return;
        const lost = this.lost, text = this.writing = this.queue + this._marker();
        this.busy = Buffer.byteLength(text);
        this.queue = '';
        this.bytes = this.lost = 0;
        const append = () => fs.appendFile(this.file, text, (e) => {
            // Part of it may be there: said as lost all the same.
            if (e) this.lost += lost + text.split('\n').length - 1 - (lost ? 1 : 0);
            this._next();
        });
        fs.stat(this.file, (e, st) => {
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
        const rest = this.writing + this.queue + this._marker();
        this.queue = this.writing = '';
        this.lost = 0;
        if (rest) this._sync(rest);
    }
}
module.exports = { FileLog, LIMIT, QUEUE };
