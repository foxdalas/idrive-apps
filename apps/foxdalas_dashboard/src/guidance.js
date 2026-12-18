'use strict';

// Normalized provider contract, independent of the wire encoding. The provider
// must establish units, source identity and a route revision before submission.
function matches(item, route, now) {
  return item && item.revision === route.revision &&
    item.source === route.source &&
    Number.isSafeInteger(item.observed) && item.observed >= 0 && item.observed <= now &&
    Number.isSafeInteger(item.expires) && now < item.expires;
}

// A normalized single row. Ordering and highlight meaning must be confirmed
// by the provider. Never reduce a compound arrow to one convenient direction.
function projectedLanes(lanes) {
  const view = lanes.currentLaneGuiding;
  if (!view || lanes.orderConfirmed !== true || lanes.highlightsConfirmed !== true ||
      !Array.isArray(view.rows) || view.rows.length !== 1 || !view.rows[0]) return null;
  const items = view.rows[0].lanes;
  if (!Array.isArray(items) || !items.length || items.length > 3) return null;
  const directions = {LEFT:'left', RIGHT:'right', STRAIGHT_ON:'straight'};
  const rows = [];
  for (const item of items) {
    if (!item || typeof item.directionToFollow !== 'string' ||
        !Object.prototype.hasOwnProperty.call(directions,item.directionToFollow) ||
        typeof item.isHighlighted !== 'boolean' || item.additionalLaneInfo !== 'NONE' ||
        !Array.isArray(item.otherDirections) || item.otherDirections.length ||
        !Array.isArray(item.directionsToFollow) || item.directionsToFollow.length !== 1 ||
        item.directionsToFollow[0] !== item.directionToFollow) return null;
    rows.push({direction:directions[item.directionToFollow],recommended:item.isHighlighted});
  }
  return rows.some(item=>item.recommended) ? rows : null;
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
  const expires = Math.min(route.expires, maneuver.expires);
  let laneExpiry = expires;
  if (route.showLanes === true && matches(lanes,route,now) && lanes.forTurn === route.next &&
      Number.isSafeInteger(maneuver.laneIndex) && maneuver.laneIndex >= 0 &&
      lanes.index === maneuver.laneIndex && lanes.index === route.currentLaneIndex) {
    const rows = Object.prototype.hasOwnProperty.call(lanes,'currentLaneGuiding') ?
      projectedLanes(lanes) : lanes.rows;
    if (Array.isArray(rows)) {
      turn.lanes = rows;
      laneExpiry = Math.min(expires, lanes.expires);
    }
  }
  return {turn, expires, laneExpiry};
}

module.exports = {guidance};
