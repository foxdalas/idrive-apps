// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The car asks the driver to take over: from then on nothing of ours is
// shown, until the same source says that it no longer does. Its messages
// carry a mark (a counter, a time), and may come late, twice or unreadable.
// So the request keeps the newest mark known when it came, and only a whole,
// valid message later than that ends it. A source that started again marks
// from below; it, and one that no longer speaks of a request at all, needs
// CLEAR_RUN good messages in a row, so the HUD does not stay dark for good.
const CLEAR_RUN = 64, RUN_GAP_MS = 1000;
class Takeover {
    // later(a, b): mark a is certainly after b; next(a, b): a goes on from b.
    constructor(later, next) {
        this.later = later;
        this.next = next;
        this.clear();
    }
    clear() {
        this.on = false;
        this.mark = null;
        this.broken();
    }
    // An unreadable message: the run starts over.
    broken() {
        this.last = null;
        this.n = 0;
        this.at = 0;
    }
    // mark: the newest known, or null.
    ask(mark) {
        if (!this.on) this.mark = mark;
        else if (mark !== null && (this.mark === null || this.later(mark, this.mark))) this.mark = mark;
        this.on = true;
        this.broken();
    }
    // A good message without a request; plain: it says so itself.
    release(mark, now, plain) {
        if (!this.on) return;
        if (plain && this.mark !== null && this.later(mark, this.mark)) return this.clear();
        if (this.n && mark === this.last) return;
        const goes = this.n && this.next(mark, this.last) && now >= this.at && now - this.at < RUN_GAP_MS;
        this.n = goes ? this.n + 1 : 1;
        this.last = mark;
        this.at = now;
        if (this.n >= CLEAR_RUN) this.clear();
    }
}
module.exports = { Takeover, CLEAR_RUN };
