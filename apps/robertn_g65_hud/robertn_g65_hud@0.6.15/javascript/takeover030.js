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
    // next(a, b): a goes on from b; paced(run, now): a whole run went on as
    // time did (optional).
    constructor(rules) {
        this.rules = rules;
        this.clear();
    }
    clear() {
        this.on = false;
        this.mark = null;
        this.since = 0;
        this.unsure = false;
        this.run = null;
    }
    // A message that is no such word, or out of order: the run starts over.
    broken() { this.run = null; }
    // mark: the newest known, or null.
    ask(mark, now) {
        if (!this.on || (mark !== null && (this.mark === null || this.rules.later(mark, this.mark, now - this.since)))) {
            this.mark = mark;
            this.since = now;
        }
        this.on = true;
        this.broken();
    }
    // The source paused, or it is not clear when the request was made: what
    // comes next may be from before the request,
    // and only a long run tells, whatever else comes until it is over.
    paused() { if (this.on) this.unsure = true; }
    // A whole, valid message that says there is no request. When it ended
    // one by a long run from below, the run: the source's marks start anew.
    release(mark, now) {
        if (!this.on) return null;
        if (!this.unsure && this.mark !== null && this.rules.later(mark, this.mark, now - this.since)) {
            this.clear();
            return null;
        }
        const r = this.run;
        if (r && mark === r.last) return null;
        if (!r || !this.rules.next(mark, r.last) || now < r.at || now - r.at >= RUN_GAP_MS) {
            this._begin(mark, now);
            return null;
        }
        r.n++;
        r.last = mark;
        r.at = now;
        r.least = Math.min(r.least, now - mark);
        if (r.n < CLEAR_RUN || now - r.from < RUN_MS) return null;
        if (this.rules.paced && !this.rules.paced(r, now)) {
            this._begin(mark, now);
            return null;
        }
        this.clear();
        return r;
    }
    // least: arrival minus mark, of the one that came quickest.
    _begin(mark, now) { this.run = { n: 1, first: mark, last: mark, from: now, at: now, least: now - mark }; }
}
module.exports = { Takeover, CLEAR_RUN, RUN_MS };
