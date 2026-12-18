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
    this.revision++;
    if (this.timer !== null) this.clock.cancel(this.timer);
    this.timer = null;
    this.publish(null);
  }

  connect() {
    this.token = {};
    this.latest = -1;
    this.visibleSince = 0;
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
    // A conflicting snapshot at the same instant cannot restore a withdrawn layer.
    if (captured === this.latest) return this.clear();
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
    const lifetime = info && frame.guidance ? Math.min(remaining, info.expires-now) : remaining;
    // Retain a map-only fallback for a cue that expires before its frame.
    const fallback = lifetime < remaining ?
      this.model.compose(Object.assign({},input,{turnFresh:false})) : null;
    const delay = lifetime - (this.clock.now() - now);
    if (!Number.isSafeInteger(delay) || delay <= 0 || delay > lifetime) return this.clear();
    if (this.timer !== null) this.clock.cancel(this.timer);
    const revision = ++this.revision;
    this.timer = this.clock.schedule(() => {
      if (revision !== this.revision) return;
      const age = this.clock.now() - now;
      if (!fallback || !Number.isSafeInteger(age) || age < lifetime || age >= remaining)
        return this.clear();
      const last = ++this.revision;
      this.timer = this.clock.schedule(() => {
        if (last === this.revision) this.clear();
      }, remaining - age);
      this.publish(fallback);
    }, delay);
    this.publish(frame);
  }
}

module.exports = {DisplaySession};
