'use strict';

// Included only in the opt-in source package. The runner must grant access.
const services = {
  Guidance: ['de.bmw.infotainment.navigation.guiding.Guidance', 'Main_Instance',
    ['guidanceState', 'guidingProvider', 'visualizationInKombiNonNaviEnabled']],
  CarPlayManager: ['de.bmw.infotainment.a4a.carplay.CarPlayManager', 'CarPlayManagerInst1',
    ['projectedGuidanceActive', 'projectedGuidanceMetadataAvailable']]
};

function manifest() {
  const proxies = {};
  for (const [name, instance, keys] of Object.values(services)) {
    const attributes = {};
    for (const key of keys) attributes[key] = 'r';
    proxies[name] = {instances: [instance], attributes, methods: []};
  }
  return proxies;
}

function create(build, timeout = 1200) {
  let closed = false, running = null;
  const releases = new Set();

  async function collect(name) {
    const [service, instance, keys] = services[name];
    let proxy, expired = false, timer, released;
    function release() {
      expired = true;
      if (!proxy) return Promise.resolve();
      if (!released) released = Promise.resolve().then(() => proxy.shutdown()).catch(() => {});
      return released;
    }
    let finish;
    const stop = new Promise(resolve => { finish = resolve; });
    const cancel = () => { finish(null); return release(); };
    releases.add(cancel);
    const task = async () => {
      proxy = await build(service, instance);
      if (expired || closed) { release(); return null; }
      await proxy.init();
      if (expired || closed) { release(); return null; }
      await proxy.waitUntilAvailable(timeout);
      if (expired || closed) { release(); return null; }
      const allowed = {};
      for (const key of keys) allowed[key] = proxy[key];
      // Discovery and reads have separate budgets. A slow field must not
      // discard the other completed reads from this service.
      clearTimeout(timer);
      const result = await require('./navigation_status.js').readNavigationStatus({[name]: allowed}, timeout);
      return result[name];
    };
    try {
      timer = setTimeout(cancel, timeout);
      return await Promise.race([task(), stop]);
    } catch (_) {
      return null;
    } finally {
      clearTimeout(timer);
      release();
      releases.delete(cancel);
    }
  }

  return {
    sample() {
      if (closed) return Promise.reject(new Error('Closed'));
      if (!running) running = Promise.all(Object.keys(services).map(collect)).then(values => {
        running = null;
        if (closed) return null;
        return {Guidance: values[0], CarPlayManager: values[1]};
      });
      return running;
    },
    close() {
      closed = true;
      for (const cancel of releases) cancel();
    }
  };
}

function rows(report) {
  if (!report.Guidance && !report.CarPlayManager)
    return {result: 'Navigation services unavailable'};
  function text(group, key) {
    const item = group && group[key];
    if (!item) return '?';
    if (item.status !== 'ok') return {
      timeout:'Late', error:'Error', missing:'N/A', unknown:'?'
    }[item.status] || '?';
    if (typeof item.value === 'boolean') return item.value ? 'On' : 'Off';
    return item.value.replace(/_/g, ' ');
  }
  const g = key => text(report.Guidance, key);
  const c = key => text(report.CarPlayManager, key);
  return {
    sourceStatus: 'Snapshot  /  ' + g('guidingProvider') + '  /  ' + g('guidanceState'),
    result: 'Phone ' + c('projectedGuidanceActive') + '  /  Metadata ' +
      c('projectedGuidanceMetadataAvailable') + '  /  Non-navi ' + g('visualizationInKombiNonNaviEnabled')
  };
}

module.exports = {manifest, rows, create, open: () =>
  create(require('oap-sdk/src/someip/someipBuilders').buildTypedProxy)};
