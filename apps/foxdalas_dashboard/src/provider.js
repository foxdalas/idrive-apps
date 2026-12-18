'use strict';

// Translate observations supplied by a trusted adapter. This does not discover
// vehicle capabilities or grant access. An absent observation remains unknown.
function assess(link) {
  if (!link || link.stockMap !== false) return 'stock';
  if (link.video !== true) return 'video';
  if (link.granted !== true) return 'grant';
  if (link.visible !== true) return 'visibility';
  return link.maneuver === true ? 'ready' : 'map';
}

function prepare(link, snapshot) {
  const reason = assess(link);
  if (!snapshot || (reason !== 'ready' && reason !== 'map')) return null;
  if (reason === 'ready') return snapshot;
  // A road name or lane update cannot supply a missing maneuver.
  const limited = Object.assign({}, snapshot, {turn:null, turnFresh:false});
  delete limited.guidanceData;
  return limited;
}

module.exports = {assess, prepare};
