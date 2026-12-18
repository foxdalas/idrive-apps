'use strict';

const map = require('./map.js');
const examples = [
  {kind: 'exit', meters: 850, road: 'Exit 12 · C-31', lanes: 'right'},
  {kind: 'left', meters: 140, road: 'Carrer de Pau Claris', lanes: [
    {direction:'left',recommended:true}, {direction:'straight',recommended:false}
  ]},
  {kind: 'roundabout', meters: 210, road: 'Third exit'},
  {kind: 'right', meters: 80, road: 'Gran Via'},
  {kind: 'straight', meters: 2400, road: 'Avinguda Diagonal'}
];

class Dashboard {
  constructor() {
    this.settings = {night: true, guidance: true, compact: false};
    this.index = 0;
    this.result = 'Select Run self-test';
  }

  compose(snapshot) {
    return map.compose(snapshot, this.settings);
  }

  action(name) {
    if (name === 'guidance') this.settings.guidance = !this.settings.guidance;
    if (name === 'palette') this.settings.night = !this.settings.night;
    if (name === 'layout') this.settings.compact = !this.settings.compact;
    if (name === 'sample') this.index = (this.index + 1) % examples.length;
    this.result = 'Select Run self-test';
    if (name === 'check') {
      const turn = examples[this.index];
      const ok = map.cue(turn, this.settings.night, this.settings.compact).includes('id="guidance"') &&
        !map.cue({kind: 'unknown', meters: 8}, false) && this.compose(null) === null;
      this.result = ok ? 'Cue and fallback checks passed' : 'Self-test failed';
    }
  }

  rows() {
    return {
      sourceStatus: 'Offline preview  /  No vehicle link',
      guidance: 'Maneuver guidance  /  ' + (this.settings.guidance ? 'On' : 'Off'),
      palette: 'Brightness  /  ' + (this.settings.night ? 'Night' : 'Day'),
      layout: 'Guidance layout  /  ' + (this.settings.compact ? 'Compact' : 'Detailed'),
      sample: 'Sample  /  ' + examples[this.index].kind + '  /  ' + examples[this.index].meters + ' m',
      check: 'Run self-test',
      result: this.result
    };
  }
}

module.exports = {Dashboard, examples};
