'use strict';

// Translate observations supplied by a trusted adapter. This does not discover
// vehicle capabilities or grant access. An absent observation remains unknown.
// Optional normalized observations of the middle of the cluster. A layout
// mode or an unlock is never proof of visibility or permission to draw.
function middleState(link) {
  if (!Object.prototype.hasOwnProperty.call(link,'middle')) return 'untracked';
  const m = link.middle;
  if (!m || !Number.isSafeInteger(link.observed) || link.observed < 0 ||
      !Number.isSafeInteger(link.epoch) || link.epoch < 1 ||
      m.epoch !== link.epoch || m.observed !== link.observed) return 'middle-unknown';
  if (m.owner !== 'Navi' || m.sa !== 'Hidden' || m.latency !== 'SceneNormal' ||
      m.errorImage !== false || m.junctionVisible !== false) return 'middle-busy';
  if (m.timeline !== 'Hidden' || m.lanes !== 'Hidden') return 'stock-cue';
  return 'clear';
}

function assess(link) {
  if (!link || link.stockMap !== false) return 'stock';
  if (Object.prototype.hasOwnProperty.call(link,'projection') &&
      (!link.projection || link.projection.eligible !== true)) return 'projection';
  if (Object.prototype.hasOwnProperty.call(link,'assistance') &&
      require('./assistance.js').inspect(link).withdraw) return 'assistance-scene';
  // A normalized observation of delivered content can only narrow eligibility.
  // Never infer it from a requested URL, UI selection or route metadata.
  let embedded = false;
  if (Object.prototype.hasOwnProperty.call(link,'clusterContent')) {
    const content = link.clusterContent;
    if (!content || !Number.isSafeInteger(link.observed) || link.observed < 0 ||
        !Number.isSafeInteger(link.epoch) || link.epoch < 1 ||
        content.epoch !== link.epoch || content.observed !== link.observed ||
        content.confirmed !== true || (content.kind !== 'map' && content.kind !== 'navigation'))
      return 'cluster-content';
    embedded = content.kind === 'navigation';
  }
  const middle = middleState(link);
  if (middle === 'middle-unknown' || middle === 'middle-busy') return middle;
  if (link.video !== true) return 'video';
  if (link.granted !== true) return 'grant';
  if (link.visible !== true) return 'visibility';
  return !embedded && middle !== 'stock-cue' && link.maneuver === true ? 'ready' : 'map';
}

function prepare(link, snapshot) {
  const reason = assess(link);
  if (!snapshot || (reason !== 'ready' && reason !== 'map')) return null;
  if (Object.prototype.hasOwnProperty.call(link, 'streamConfig') &&
      (link.mapLocalPixels !== true || !require('./clearance.js').fits(link.streamConfig)))
    snapshot = Object.assign({}, snapshot, {bandClear:false});
  if (reason === 'ready') return snapshot;
  // A road name or lane update cannot supply a missing maneuver.
  const limited = Object.assign({}, snapshot, {turn:null, turnFresh:false});
  delete limited.guidanceData;
  return limited;
}

// A projection status is only a veto. The adapter supplies the session,
// timestamps and source identity independently of any stock field names.
function projected(link, snapshot, start, now) {
  const prepared = prepare(link, snapshot);
  if (!prepared || link.maneuver !== true) return prepared;
  const data = prepared.guidanceData;
  const current = item => Number.isSafeInteger(link.epoch) && link.epoch > 0 &&
    Number.isSafeInteger(start) && start >= 0 && Number.isSafeInteger(link.observed) &&
    link.observed <= now && item && item.source === 'carplay' &&
    item.epoch === link.epoch && Number.isSafeInteger(item.observed) &&
    item.observed >= start && item.observed <= link.observed;
  if (link.guidanceActive !== true || link.metadataAvailable !== true ||
      !data || !current(data.route) || !current(data.maneuver) ||
      !require('./guidance.js').guidance(data, now)) {
    return prepare(Object.assign({}, link, {maneuver:false}), prepared);
  }
  const linked = Object.assign({}, data, {lanes:current(data.lanes) ? data.lanes : null});
  return Object.assign({}, prepared, {turn:null, turnFresh:false, guidanceData:linked});
}

module.exports = {assess, prepare, projected};
