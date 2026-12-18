'use strict';

// Normalized provider contract, independent of the wire encoding. The provider
// must establish units, source identity and a route revision before submission.
function matches(item, route, now) {
  return item && item.revision === route.revision &&
    item.source === route.source &&
    Number.isSafeInteger(item.observed) && item.observed >= 0 && item.observed <= now &&
    Number.isSafeInteger(item.expires) && now < item.expires;
}

function guidance(data, now) {
  if (!Number.isSafeInteger(now) || !data || !data.route) return null;
  const {route, maneuver, lanes} = data;
  if (typeof route.source !== 'string' || !route.source.trim() ||
      !Number.isSafeInteger(route.revision) || route.revision < 0 ||
      !matches(route,route,now) || route.active !== true || route.supported !== true ||
      !Number.isSafeInteger(route.next) || route.next < 0 || !matches(maneuver,route,now) ||
      maneuver.index !== route.next || maneuver.unit !== 'm' ||
      !Number.isInteger(maneuver.remaining) || maneuver.remaining < 0 || maneuver.remaining > 999000)
    return null;
  const turn = {kind:maneuver.kind, meters:maneuver.remaining, road:maneuver.afterRoad};
  let expires = Math.min(route.expires, maneuver.expires);
  if (route.showLanes === true && matches(lanes,route,now) && lanes.forTurn === route.next &&
      Number.isSafeInteger(maneuver.laneIndex) && maneuver.laneIndex >= 0 &&
      lanes.index === maneuver.laneIndex && lanes.index === route.currentLaneIndex &&
      Array.isArray(lanes.rows)) {
    turn.lanes = lanes.rows;
    expires = Math.min(expires, lanes.expires);
  }
  return {turn, expires};
}

module.exports = {guidance};
