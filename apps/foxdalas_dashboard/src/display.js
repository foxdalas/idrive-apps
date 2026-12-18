'use strict';

const DisplaySession = require('./session.js').DisplaySession;

// Boundary for an authorized display provider. No assumptions about BMW SDK events.
class Display {
  constructor(model, sink, clock, lifetime) {
    this.model = model;
    this.clock = clock;
    this.epoch = 0;
    this.session = new DisplaySession(model, frame => {
      this.last = frame ? (frame.guidance ? 'Guidance' : 'Map') : 'Hidden';
      sink(frame);
    }, clock, lifetime);
    this.closed = false;
    this.token = null;
  }

  connect() {
    if (this.closed || this.epoch) return null;
    this.token = this.session.connect();
    return this.token;
  }

  // Bind observed input separately from the legacy prevalidated fixture API.
  // Never reuse an epoch after a display change, even across disconnects.
  connectObserved(epoch) {
    if (this.closed || !Number.isSafeInteger(epoch) || epoch <= this.epoch) return null;
    this.epoch = epoch;
    this.token = this.session.connect(this.clock.now());
    return this.token;
  }

  observe(source, captured, link, snapshot) {
    if (!this.epoch || !source || source !== this.token) return;
    const valid = link && link.track === 'carplay-cluster' && link.epoch === this.epoch &&
      link.observed === captured && Object.prototype.hasOwnProperty.call(link,'clusterContent');
    const input = valid ? require('./provider.js').projected(
      link, snapshot, this.session.visibleSince, this.clock.now()) : null;
    this.session.update(source, captured, input);
  }

  changing(source) {
    if (this.epoch) {
      this.disconnect(source);
      return null;
    }
    const next = this.session.changeView(source);
    if (next) this.token = next;
    return next;
  }

  confirm(source) {
    this.session.confirmView(source);
  }

  frame(source, captured, snapshot) {
    this.session.update(source, captured, this.epoch ? null : snapshot);
  }

  disconnect(source) {
    if (!source || source !== this.token) return;
    this.token = null;
    this.session.disconnect(source);
  }

  close() {
    this.closed = true;
    this.disconnect(this.token);
  }
}

module.exports = {Display};
