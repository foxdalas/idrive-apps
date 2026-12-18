'use strict';

const guidance = require('./guidance.js').guidance;

// The adapter owns the monotonic millisecond clock and the display sink.
// Null means clear immediately. Each connection gets a separate token.
class DisplaySession {
  constructor(model, publish, clock, maxAge) {
    if (!Number.isSafeInteger(maxAge) || maxAge <= 0 || maxAge > 2147483647)
      throw new RangeError('Invalid frame lifetime');
    this.model = model;
    this.publish = publish;
    this.clock = clock;
    this.maxAge = maxAge;
    this.token = null;
    this.timer = null;
    this.revision = 0;
  }

  clear() {
    this.presented = null;
    this.revision++;
    if (this.timer !== null) this.clock.cancel(this.timer);
    this.timer = null;
    this.publish(null);
  }

  connect(start = 0) {
    this.token = {};
    this.latest = -1;
    if (!Number.isSafeInteger(start) || start < 0) {
      this.disconnect(this.token);
      return null;
    }
    this.visibleSince = start;
    this.clear();
    return this.token;
  }

  // Retire outstanding decodes as soon as the crop starts changing.
  changeView(token) {
    if (!token || token !== this.token) return null;
    this.token = {};
    this.visibleSince = null;
    this.latest = -1;
    this.clear();
    return this.token;
  }

  // Confirm only after observing the new crop, never on a request alone.
  confirmView(token) {
    if (!token || token !== this.token || this.visibleSince !== null) return;
    const now = this.clock.now();
    if (!Number.isSafeInteger(now) || now < 0) return this.disconnect(token);
    this.visibleSince = now;
  }

  disconnect(token) {
    if (!token || token !== this.token) return;
    this.token = null;
    this.clear();
  }

  update(token, captured, snapshot) {
    if (!token || token !== this.token) return;
    const now = this.clock.now();
    if (!Number.isSafeInteger(captured) || captured < 0 ||
        !Number.isSafeInteger(now) || captured > now) return this.disconnect(token);
    if (this.visibleSince === null || captured < this.visibleSince || captured < this.latest) return;
    const repeated = captured === this.latest;
    if (repeated && !this.presented) return;
    this.latest = captured;
    const remaining = this.maxAge - (now - captured);
    if (remaining <= 0) return this.clear();
    const linked = snapshot && Object.prototype.hasOwnProperty.call(snapshot, 'guidanceData');
    const info = linked && guidance(snapshot.guidanceData, now);
    const input = linked ? Object.assign({}, snapshot, {
      turn:info ? info.turn : null,
      turnFresh:!!info
    }) : snapshot;
    const frame = this.model.compose(input);
    if (!frame) return this.clear();
    const cueUntil = info && frame.guidance ? Math.min(remaining, info.expires-now) : remaining;
    const lanesUntil = info && frame.guidance ? Math.min(cueUntil, info.laneExpiry-now) : cueUntil;
    // Keep every deadline relative to the original capture. A late callback
    // skips expired stages and never extends the video lifetime.
    const stages = [{until:lanesUntil, frame}];
    if (lanesUntil < cueUntil) {
      const turn = Object.assign({}, input.turn, {lanes:null});
      stages.push({until:cueUntil, frame:this.model.compose(Object.assign({},input,{turn}))});
    }
    if (cueUntil < remaining) {
      stages.push({until:remaining, frame:this.model.compose(Object.assign({},input,{turnFresh:false}))});
    }
    // A duplicate may only preserve the current pixels and their existing
    // expiration plan. Never re-arm a timer or revive a withdrawn frame.
    if (repeated) {
      const current = this.presented;
      const same = current && current.length === stages.length && stages.every((stage,i) => {
        const previous = current[i];
        return previous.until === now + stage.until && stage.frame &&
          typeof previous.svg === 'string' && previous.svg === stage.frame.svg && previous.guidance === stage.frame.guidance;
      });
      if (same && this.clock.now() < current[0].until) return;
      return this.clear();
    }
    if (this.timer !== null) this.clock.cancel(this.timer);
    this.timer = null;
    const present = (index, age) => {
      if (!Number.isSafeInteger(age) || age < (index ? stages[index-1].until : 0)) return this.clear();
      while (index < stages.length && age >= stages[index].until) index++;
      if (index === stages.length || !stages[index].frame) return this.clear();
      this.presented = stages.slice(index).map(stage => ({
        until:now + stage.until, svg:stage.frame && stage.frame.svg,
        guidance:stage.frame && stage.frame.guidance
      }));
      const revision = ++this.revision;
      this.timer = this.clock.schedule(() => {
        if (revision === this.revision) present(index+1, this.clock.now()-now);
      }, stages[index].until-age);
      this.publish(stages[index].frame);
    };
    present(0,this.clock.now()-now);
  }
}

module.exports = {DisplaySession};
