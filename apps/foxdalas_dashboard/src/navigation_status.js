'use strict';

// 000056EE 036_010_004. These values describe separate signals, never a display grant.
const enums = {
  GuidanceState: ['INACTIVE', 'CALCULATING_ROUTE', 'ACTIVE'],
  ProjectedModeGuidingProvider: ['NONE', 'CAR_PLAY', 'ANDROID_AUTO', 'CAR_LIFE', 'OTHER'],
  StartStopGuidanceCaller: ['UNDEFINED', 'HMI', 'APP', 'PROJECTED_MODE', 'CTRL'],
  StateChangeReason: ['OTHER', 'RESUME', 'TRIP_MODIFICATION', 'FRESH_GUIDING',
    'SWITCH_TO_RELATED_ROUTE', 'MANUALLY_STOPPED', 'CONFIGURATION_CHANGED', 'DESTINATION_REACHED',
    'LOGOUT_REQUEST', 'ROUTE_CRITERIA_CHANGED'],
  StreamStatusType: ['READY', 'ENABLED', 'VALID', 'INVALID', 'HALTED', 'CHANNEL_ERROR',
    'INVALID_COMMAND', 'VIDEO_RESOLUTION_CHANGED'],
  AssistViewSize: ['FULLSCREEN', 'SPLITSCREEN'],
  AssistViewContent: ['PDC', 'AssistView']
};

function decode(type, value) {
  if (type === 'Bool') return typeof value === 'boolean' ? value : null;
  const labels = enums[type];
  if (Number.isInteger(value) && value >= 0 && value < labels.length) return labels[value];
  return labels.includes(value) ? value : null;
}

const fields = {
  Guidance: {
    guidanceState: 'GuidanceState',
    guidanceStateWithReason: {guidanceState: 'GuidanceState', reason: 'StateChangeReason',
      caller: 'StartStopGuidanceCaller'},
    guidingProvider: 'ProjectedModeGuidingProvider',
    visualizationInKombiNonNaviEnabled: 'Bool',
    junction3dViewInKombiEnabled: 'Bool',
    guidingPopupsEnabled: 'Bool'
  },
  CarPlayManager: {projectedGuidanceActive: 'Bool', projectedGuidanceMetadataAvailable: 'Bool'},
  ProjectedModeGuiding: {videoStatus: {streamStatusState: 'StreamStatusType'}},
  SichtAbsicht: {assistViewStatus: {assistViewVisible: 'Bool', assistViewSize: 'AssistViewSize',
    assistViewContent: 'AssistViewContent'}}
};

function normalize(spec, value) {
  if (typeof spec === 'string') return decode(spec, value);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const result = {};
  for (const key of Object.keys(spec)) {
    result[key] = decode(spec[key], value[key]);
    if (result[key] === null) return null;
  }
  return result;
}

// The caller owns already initialized proxies and their lifecycle. No discovery,
// subscriptions, retries or writes. Independent reads are not a synchronized frame.
async function readNavigationStatus(proxies, timeoutMs) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 5000)
    throw new RangeError('Expected timeout in 1..5000 ms');
  const result = {};
  const reads = [];
  for (const name of Object.keys(fields)) {
    result[name] = {};
    for (const field of Object.keys(fields[name])) {
      const row = result[name][field] = {status: 'missing'};
      reads.push((async () => {
        const proxy = proxies && proxies[name];
        const attribute = proxy && proxy[field];
        if (!attribute || typeof attribute.getValue !== 'function') return;
        let timer;
        const expired = Symbol();
        const deadline = new Promise(resolve => {
          timer = setTimeout(() => resolve(expired), timeoutMs);
        });
        try {
          const value = await Promise.race([attribute.getValue(timeoutMs), deadline]);
          if (value === expired) return void (row.status = 'timeout');
          const clean = normalize(fields[name][field], value);
          if (clean === null) return void (row.status = 'unknown');
          row.status = 'ok';
          row.value = clean;
        } finally {
          clearTimeout(timer);
        }
      })().catch(() => { row.status = 'error'; }));
    }
  }
  await Promise.all(reads);
  return result;
}

for (const group of [fields, enums]) {
  for (const item of Object.values(group)) {
    for (const spec of Object.values(item)) if (typeof spec === 'object') Object.freeze(spec);
    Object.freeze(item);
  }
  Object.freeze(group);
}

module.exports = {readNavigationStatus, fields, enums};
