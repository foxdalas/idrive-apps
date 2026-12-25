// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The car asks the driver to take over: from then on nothing of ours is
// shown, until the same source says that it no longer does. Its messages
// carry a mark (a counter, a time), and may come late, twice or unreadable.
// So the request keeps the newest mark known when it came, and only a whole,
// valid message later than that, which itself says there is none, ends it.
// A source that started again marks from below: it needs CLEAR_RUN of those
// in a row, over RUN_MS at least (not one queue read at once), so the HUD
// does not stay dark for good. One that says nothing of it ends nothing.
const CLEAR_RUN = 64, RUN_MS = 1500, RUN_GAP_MS = 1000;
class Takeover {
    // later(a, b, ms): mark a is certainly after b, which came ms ago;
    // next(a, b): a goes on from b.
    constructor(later, next) {
        this.later = later;
        this.next = next;
        this.clear();
    }
    clear() {
        this.on = false;
        this.mark = null;
        this.since = 0;
        this.broken();
    }
    // A message that is no such word, or out of order: the run starts over.
    broken() {
        this.last = null;
        this.n = 0;
        this.from = this.at = 0;
    }
    // mark: the newest known, or null.
    ask(mark, now) {
        if (!this.on || (mark !== null && (this.mark === null || this.later(mark, this.mark, now - this.since)))) {
            this.mark = mark;
            this.since = now;
        }
        this.on = true;
        this.broken();
    }
    // A whole, valid message that says there is no request. True when it
    // ended one by a long run from below: the source's marks start anew.
    release(mark, now) {
        if (!this.on) return false;
        if (this.mark !== null && this.later(mark, this.mark, now - this.since)) {
            this.clear();
            return false;
        }
        if (this.n && mark === this.last) return false;
        const goes = this.n && this.next(mark, this.last) && now >= this.at && now - this.at < RUN_GAP_MS;
        this.n = goes ? this.n + 1 : 1;
        if (!goes) this.from = now;
        this.last = mark;
        this.at = now;
        if (this.n < CLEAR_RUN || now - this.from < RUN_MS) return false;
        this.clear();
        return true;
    }
}
module.exports = { Takeover, CLEAR_RUN, RUN_MS };
