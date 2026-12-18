'use strict';

const {readNavigationStatus} = require('./navigation_status.js');
const service = 'de.bmw.infotainment.navigation.projectedmodeguiding.ProjectedModeGuiding';

// A requested canvas does not imply delivered frames or display ownership.
function command(event) {
  const cmd = event && (event.streamCommand || event);
  if (!cmd || Object.keys(cmd).length !== 1) return 'Unknown command';
  const key = Object.keys(cmd)[0];
  if (key === 'stopStream') return 'Stop';
  if (key !== 'requestStream' && key !== 'resizeStream') return 'Unknown command';
  const config = cmd[key] && cmd[key].config;
  const size = config && config.renderSize;
  const kind = key === 'requestStream' ? 'Request' : 'Resize';
  if (!size || ![size.horizontalSize,size.verticalSize].every(n=>Number.isInteger(n) && n>0 && n<=65535))
    return kind + ' size unknown';
  return kind + ' ' + size.horizontalSize + 'x' + size.verticalSize;
}

function listen(emit, build) {
  let stopped = false, proxy, timer, watchdog, subscription, previous;
  function close() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    clearTimeout(watchdog);
    if (!proxy) return;
    if (subscription != null)
      Promise.resolve().then(()=>proxy.streamCommandChanged.unsubscribe(subscription)).catch(()=>{});
    Promise.resolve().then(()=>proxy.shutdown()).catch(()=>{});
  }
  async function poll() {
    let state = 'Error';
    try {
      const field = proxy.videoStatus;
      const result = await readNavigationStatus({ProjectedModeGuiding:{videoStatus:field}},1200);
      const item = result.ProjectedModeGuiding.videoStatus;
      state = item.status === 'ok' ? item.value.streamStatusState : item.status;
    } catch (_) {}
    if (stopped) return;
    if (state !== previous) emit('Video ' + state);
    previous = state;
    if (!stopped) timer = setTimeout(poll,2000);
  }
  async function connect() {
    if (!build) build = require('oap-sdk/src/someip/someipBuilders').buildTypedProxy;
    proxy = await build(service,'Main_Instance');
    if (stopped) return proxy.shutdown();
    await proxy.init();
    if (stopped) return;
    await proxy.waitUntilAvailable(1500);
    if (stopped) return;
    clearTimeout(watchdog);
    poll();
    try {
      subscription = await proxy.streamCommandChanged.subscribe(value=>{
        if (!stopped) emit(command(value));
      });
      if (!stopped) emit('Listening');
    } catch (_) {
      if (!stopped) emit('Subscription failed');
    }
  }
  function failed() {
    if (stopped) return;
    close();
    emit('Service unavailable');
  }
  watchdog = setTimeout(failed,4000);
  connect().catch(failed);
  return {close};
}

module.exports = {listen, command, service};
