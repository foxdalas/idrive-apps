'use strict';

// Local observation model. The adapter assigns a generation at request time.
// Status names come from two separate catalogue types. Ordering is a bench
// hypothesis. No method here calls an MGU service or authorizes a surface.
class Projection {
  constructor() {
    this.generation = 0;
    this.reset('Stopped');
  }

  reset(label) {
    this.active = false;
    this.status = null;
    this.channel = null;
    this.crop = false;
    this.label = label;
  }

  observe(event) {
    if (!event || !Number.isSafeInteger(event.generation) || event.generation < 1)
      return this.reset('Invalid observation');
    const {generation,kind,value} = event;
    if (generation < this.generation) return;
    if (kind === 'requestStream' || kind === 'resizeStream') {
      const resize = kind === 'resizeStream';
      if (generation === this.generation || (resize && !this.active)) {
        this.generation = generation;
        return this.reset('Unexpected request');
      }
      this.generation = generation;
      this.reset(resize ? 'Resizing' : 'Requested');
      this.active = true;
      return;
    }
    if (generation !== this.generation) {
      this.generation = generation;
      return this.reset('Missing request');
    }
    if (kind === 'stopStream') return this.reset('Stopped');
    if (!this.active) return;
    if (kind === 'projection') {
      if (!['AVAILABLE','INITIALIZING_STREAM','STREAMING'].includes(value))
        return this.reset('Projection unavailable');
      if (this.status === 'STREAMING' && value !== 'STREAMING')
        return this.reset('Projection interrupted');
      this.status = value;
    } else if (kind === 'channel') {
      if (!['READY','ENABLED','VALID'].includes(value))
        return this.reset('Channel interrupted');
      if (this.channel === 'VALID' && value !== 'VALID')
        return this.reset('Channel interrupted');
      this.channel = value;
    } else if (kind === 'crop' && value === true) {
      this.crop = true;
    } else return this.reset('Invalid observation');
    this.label = this.status !== 'STREAMING' ? 'Awaiting stream' :
      this.channel !== 'VALID' ? 'Awaiting channel' : this.crop ? 'Confirmed' : 'Awaiting crop';
  }

  snapshot() {
    return {generation:this.generation, status:this.status, channel:this.channel, crop:this.crop,
      label:this.label, eligible:this.active && this.status==='STREAMING' && this.channel==='VALID' && this.crop};
  }
}

module.exports = {Projection};
