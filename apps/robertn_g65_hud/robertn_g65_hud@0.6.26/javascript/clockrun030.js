// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// A source whose clock started again marks its frames from below. RUN of
// those in a row, over RUN_MS at least (not one queue read at once) and as
// fast as time went, prove it.
const RUN = 64, RUN_MS = 1500, RUN_GAP_MS = 1000;
class ClockRun {
    // next(a, b): mark a goes on from b; paced(run, now): a whole run went
    // on as time did.
    constructor(next, paced) {
        this.next = next;
        this.paced = paced;
        this.run = null;
    }
    clear() { this.run = null; }
    // A frame that is not newer. The run, when this one ends it: the
    // source's clock starts anew.
    step(mark, now) {
        const r = this.run;
        if (r && mark === r.last) return null;
        if (!r || !this.next(mark, r.last) || now < r.at || now - r.at >= RUN_GAP_MS) {
            this._begin(mark, now);
            return null;
        }
        r.n++;
        r.last = mark;
        r.at = now;
        r.least = Math.min(r.least, now - mark);
        if (r.n < RUN || now - r.from < RUN_MS) return null;
        if (!this.paced(r, now)) {
            this._begin(mark, now);
            return null;
        }
        this.clear();
        return r;
    }
    // least: arrival minus mark, of the one that came quickest.
    _begin(mark, now) { this.run = { n: 1, first: mark, last: mark, from: now, at: now, least: now - mark }; }
}
module.exports = { ClockRun, RUN, RUN_MS };
