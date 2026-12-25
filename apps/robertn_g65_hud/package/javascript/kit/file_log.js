'use strict';
// The app's log file, written off the main thread: the head unit's flash can
// take seconds over one write, and the HUD has 2.5 s to say it is alive. One
// write at a time, in order; what comes meanwhile goes with the next.
const fs = require('fs');
const LIMIT = 256 * 1024, QUEUE = 256 * 1024;
class FileLog {
    constructor(file) {
        this.file = file;
        this.queue = this.writing = '';
        this.lost = 0;
    }
    write(line) {
        if (this.queue.length + line.length > QUEUE) { this.lost++; return; }
        if (this.lost) {
            this.queue += new Date().toISOString() + ' WARN ' + this.lost + ' log lines lost\n';
            this.lost = 0;
        }
        this.queue += line;
        if (!this.writing) this._next();
    }
    _next() {
        this.writing = this.queue;
        this.queue = '';
        if (!this.writing) return;
        const append = () => fs.appendFile(this.file, this.writing, () => this._next());
        fs.stat(this.file, (e, st) => {
            if (!e && st.size > LIMIT) fs.rename(this.file, this.file + '.1', append);
            else append();
        });
    }
    // What may not be in the file yet (its first part may be already).
    unwritten() { return this.writing + this.queue; }
    // The process ends: no write of ours finishes any more. A line under way
    // may then be there twice, never lost.
    finish() {
        const rest = this.writing + this.queue;
        this.queue = '';
        try { if (rest) fs.appendFileSync(this.file, rest); } catch (e) { /* data dir not writable (host preview) */ }
    }
}
module.exports = { FileLog };
