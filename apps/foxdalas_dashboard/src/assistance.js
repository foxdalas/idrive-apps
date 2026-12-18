'use strict';

// Normalized, synchronized observations. No wire decoding or vehicle control.
// An independent host clock supplies observed and epoch. Never compare the
// source clock with host milliseconds without a measured clock relationship.
const steps = ['ONE_STEP','TWO_STEPS','THREE_STEPS','FOUR_STEPS'];
const modes = ['OFF','STANDBY','ACTIVE','OVERRULED','TAKE_OVER_REQUEST'];
const following = ['FOLLOWING','NOT_FOLLOWING','OVERRULED','REQUEST_START_DRIVING','TAKE_OVER_REQUEST'];

function inspect(link) {
  const data = link.assistance;
  const unknown = {reason:'unknown',withdraw:true};
  if (!data || !Number.isSafeInteger(link.observed) || link.observed < 0 ||
      !Number.isSafeInteger(link.epoch) || link.epoch < 1 ||
      data.epoch !== link.epoch || data.observed !== link.observed) return unknown;
  const scene = data.scene, view = data.assistViewStatus;
  const acc = scene && scene.egoVehicle && scene.egoVehicle.accState;
  if (!acc || !view || !modes.includes(acc.accState) || !following.includes(acc.followingState))
    return unknown;
  const step = steps.indexOf(acc.desiredDistanceSteps);
  const takeover = acc.accState === 'TAKE_OVER_REQUEST' || acc.followingState === 'TAKE_OVER_REQUEST';
  const visible = view.assistViewVisible;
  const size = view.assistViewSize;
  // Optional independent bench observation. Never infer this from view size.
  const tracked = Object.prototype.hasOwnProperty.call(data,'clusterSA');
  const cluster = data.clusterSA;
  const synchronized = tracked && cluster && cluster.epoch === link.epoch &&
    cluster.observed === link.observed;
  let reason = 'unknown';
  if (takeover) reason = 'takeover';
  else if (tracked && !synchronized) reason = 'cluster-unknown';
  else if (tracked && cluster.latency === 'Exceeded') reason = 'cluster-latency';
  else if (tracked && cluster.visible === true) reason = 'cluster-visible';
  else if (tracked && (cluster.latency !== 'Okay' || cluster.visible !== false)) reason = 'cluster-unknown';
  else if (visible === true && ['FULLSCREEN','SPLITSCREEN'].includes(size)) reason = size;
  else if (visible === false && scene.displayState === 'DO_NOT_DISPLAY') reason = 'inactive-view';
  else if (['DISPLAY','DISPLAY_REDUCED'].includes(scene.displayState)) reason = 'pending-view';
  return {reason,withdraw:reason !== 'inactive-view',mode:acc.accState,following:acc.followingState,
    gapStep:step < 0 ? null : step+1,
    desiredRaw:Number.isFinite(acc.desiredDistance) ? acc.desiredDistance : null,
    actualRaw:Number.isFinite(acc.actualDistance) ? acc.actualDistance : null};
}

module.exports={inspect};
