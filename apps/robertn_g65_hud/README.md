# G65 HUD for iDrive 7

Preview for CarPlay firmware 030.016.002 and the High3 HUD. This is a separate
autostart app with its own turn renderer, instrument layouts and settings.
It uses the Cluster renderer service. Maps on cluster is optional.

## What appears where

| Destination | Content |
| --- | --- |
| Windshield, optional 800×480 HUD slot | A turn with lanes, a position marker, an instrument layout or a parked alignment view |
| Instrument cluster map | The Maps on cluster app continues to draw the upper card and the ETA |
| Central display | Settings, signal status and five design previews on sample inputs |
| Local reference renderer | Speed, limits, cruise, coaching, warning states, colours and guidance in an 800×240 viewport |

KOMBI owns the base HUD. The 030 service can request the ordinary popup
slot 0x323. An interface for replacing scene 200 from the head unit has
not been confirmed. Vehicle speed, speed limit signs and factory alerts
remain in that scene. The full composition in `glass.js` is used on the
centre display and the bench only. It has no connection to the renderer
socket. The app does not project simulated data, a reconstructed lead
vehicle or an inferred emergency stage. GNSS supplies fix validity for the
marker. No coordinates are stored.

## Install from the preview source

In mgu Store, refresh `foxdalas/idrive-apps` on `card-preview`. Install
**G65 HUD 0.1.0** with **Cluster renderer 0.10.13**. For the upper lane
card also update **Maps on cluster 0.11.9** and **waze-on-cluster 0.19.10**.
The app includes the art. No second source or file transfer is needed.

1. With the vehicle parked, select the standard BMW HUD mode. If Maps is
   installed, keep its **Show on** setting on **Cluster** for this check.
   An explicit HUD map takes priority over the new app.
2. Open **G65 HUD**. **Preview** cycles the centre display only.
   **Layouts** selects the active profile. **Readouts** assigns 27 possible
   readings to the nine configurable fields. **Settings** includes startup,
   guidance, unit, position, threshold and drive mode options. Cars with a
   compatible full-screen touch renderer can also use the interactive page.
3. In the G65 layout wait for the warning and emergency status fields.
   The marker requires a current position fix. Start a route and check
   the turn, street name and lane directions. If the route was running
   before the renderer started, check the first turn as well.
4. To withdraw the app, switch off **Enable HUD app**. This returns the
   optional windshield cues to Maps if they were enabled there. Its own
   G65 switches are independent. If installed, Maps **Save logs** includes
   the renderer log. The app logs only a state code to the renderer at
   most once per second, independently of slot status.

## Runtime behaviour

- `sources030.js` checks the HUD selection and typed FASuS fields.
  A warning or missing status withdraws all optional pictures. A reserved
  value never clears an observed warning. On provider loss the app waits
  for both fresh clear states. GNSS expires at 2500 ms.
- `nav.js` reads Guidance, ProjectedModeGuiding and the phone navigation
  flags. It polls GuidanceEventList while routing. A route change discards
  previous queries. A phone step expires after three seconds. Confirmed
  lane recommendations follow the step until a change or an explicit clear.
- `projection.js` sends one turn pair or one upper instrument layout.
  Twelve layouts are included. The two alignment views require fresh
  stationary and Park readings. Extra engine diagnostics default to off.
  Readout availability depends on the car.
- The service suppresses only the optional Maps cues while the app holds
  them. A missing heartbeat releases the connection after 2500 ms. Other
  active HUD apps and an explicit map take priority. `G65 HUD: programme`
  reports the client's selection. Look for an independent grant of
  `0x01000400` in `0x323` for evidence of mapping. A grant alone cannot
  establish what was legible on the windshield.

## Developer checks

Run in this directory with a current desktop Node.js. The installed app
also targets Node 8. The socket test uses the real local service with
a test display port and synthetic vehicle events.

```sh
make -C ../../native/cluster-render build/host/host_service
node test/logic.js
node test/boot.js
node test/controller.js
node test/ui.js
node test/socket.js
node test/glass.js
node tools/build.js
node tools/gallery.js /tmp/g65-hud-preview
```

The 63 pixel references compare the JS viewport with the bench C++
compositor when both receive the same navigation buffers. This is not a
comparison against photographs or firmware output. `tools/previews.js`
regenerates the 12 readout illustrations with Chrome and the app's shaders.
The source package contains no donor SDK, test captures or car logs.

Adapted from [HUD Widgets](https://github.com/bimmer-lab/apps/tree/bfecc14c23053159a461fe39f8977fa9686d66bf/apps/idrive_hud_widgets).
See [NOTICE](package/NOTICE) and [licences](package/LICENSES).
