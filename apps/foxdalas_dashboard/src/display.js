'use strict';

const DisplaySession = require('./session.js').DisplaySession;

// Boundary for an authorized display provider. No assumptions about BMW SDK events.
class Display {
  constructor(model, sink, clock, lifetime) {
    this.model = model;
    this.session = new DisplaySession(model, frame => {
      this.last = frame ? (frame.guidance ? 'Guidance' : 'Map') : 'Hidden';
      sink(frame);
    }, clock, lifetime);
    this.closed = false;
    this.token = null;
  }

  connect() {
    if (this.closed) return null;
    this.token = this.session.connect();
    return this.token;
  }

  changing(source) {
    const next = this.session.changeView(source);
    if (next) this.token = next;
    return next;
  }

  confirm(source) {
    this.session.confirmView(source);
  }

  frame(source, captured, snapshot) {
    this.session.update(source, captured, snapshot);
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
