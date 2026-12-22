# G65 HUD for iDrive 7

Preview for CarPlay firmware 030.016.002 and the High3 HUD. This is a separate
autostart app with its own turn renderer, instrument layouts and settings.
It uses the Cluster renderer service. Maps on cluster is optional.

## What appears where

| Destination | Content |
| --- | --- |
| Windshield, optional 800×480 HUD slot | A turn with lanes, optional road and camera cues, a position marker, an instrument layout or parked alignment |
| Instrument cluster map | The Maps on cluster app continues to draw the upper card and the ETA |
| Central display | Settings, signal status and five design previews on sample inputs |
| Local reference renderer | Speed, limits, cruise, coaching, warning states, colours and guidance in an 800×240 viewport |

KOMBI owns the base HUD. The 030 service can request the ordinary popup
slot 0x323. An interface for replacing scene 200 from the head unit has
not been confirmed. Vehicle speed, speed limit signs and factory alerts
remain in that scene. The full composition in `glass.js` is for the bench only.
It has no connection to the renderer socket. The five centre previews use
the same optional layers as the app with example values. The windshield
path only takes live inputs. GNSS supplies fix validity for the optional
idle marker. No coordinates are stored.

## Install from the preview source

In mgu Store, refresh `foxdalas/idrive-apps` on `card-preview`. Install
**G65 HUD 0.1.2** with **Cluster renderer 0.10.14**. For the upper lane
card also update **Maps on cluster 0.11.9** and **waze-on-cluster 0.19.10**.
The app includes the art. No second source or file transfer is needed.

1. With the vehicle parked, select the standard BMW HUD mode. If Maps is
   installed, keep its **Show on** setting on **Cluster** for this check.
   An explicit HUD map takes priority over the new app.
2. Open **G65 HUD**. **Preview** cycles the centre display only.
   **Layouts** selects the active profile. **Readouts** assigns 26 possible
   readings to the nine configurable fields. **Settings** includes startup,
   guidance, unit, position, threshold and drive mode options. Cars with a
   compatible full-screen touch renderer can also use the interactive page.
3. In **Layouts** choose **Guidance**. Wait for the warning and emergency
   status fields. Start a route and check the first turn and lane directions.
   **Idle position marker** is off by default. When enabled it needs a fresh
   fix and has no heading information.
4. **BMW camera alerts** starts on. **Road view (test)** starts off. Enable
   the latter in **Settings** while parked to try the same-lane schematic.
   Check the source status separately from the popup status. An empty
   picture cannot tell you whether the lane is clear or cameras are absent.
5. To withdraw the app, switch off **Enable HUD app**. This returns the
   optional windshield cues to Maps if they were enabled there. Its own
   G65 switches are independent. If installed, Maps **Save logs** includes
   the renderer log. The renderer logs changes of programme and source
   state at most once per second per category, independently of slot
   status. These codes omit positions, distances and street names.

## What matches the G65 sHUD

The reference is the windshield guidance panel in SlopeHudDiApp and the
phone step selection in ProjectedModesApp, data set 4.62.12. The lower
Panoramic Vision display is a separate surface. This port uses bitmap
masks, BMW Numerals and BMW Type Next UI glyph metrics from the included
artwork. Unsupported glyphs can cause a label to be omitted.

| Element | G65 reference | High3 adaptation |
| --- | --- | --- |
| New turn | 500 ms, fade in, 75 to 100 percent, 21 px right and 43 px down | Same timing and horizontal motion. Vertical travel is 10 px to fit the grid |
| Replacement | Old cue fades, moves 28 px right and 57 px down, scales to 133 percent in 500 ms as the new cue arrives | Retire the previous instruction immediately. Animate only the new one |
| Lane arrows | Below the street, 32 px masks, 1000 ms fade in | 24 px masks on the right, same entrance time. Invalid or withdrawn data clears immediately |
| Phone label | First step, current road above 3 km, maneuver cue up to 3 km | Uses the displayed distance, which may be rounded. Uses current road when cue text is missing |
| Road and camera | Full appearance and transitions unverified | App-specific schematic and amber symbol |

A distance or street update leaves the turn in place. The physical popup
can still arrive late or be displaced by the car. Timing checks use the
app and renderer on a bench. Optical timing on the glass is unverified.

## Runtime behaviour

- `sources030.js` checks the HUD selection and typed FASuS fields.
  A warning or missing status withdraws all optional pictures. A reserved
  value never clears an observed warning. On provider loss the app waits
  for both fresh clear states. GNSS expires at 2500 ms.
- `nav.js` reads Guidance, ProjectedModeGuiding and the phone navigation
  flags. It polls GuidanceEventList while routing. A route change discards
  previous queries. A phone step expires after three seconds. Confirmed
  lane recommendations follow the step until a change or an explicit clear.
- `nav.js` also asks the BMW event list for speed and section cameras in
  a separate query, with or without a route. The app requires an affirmative
  `speedLimitWarningsEnabled` flag. This is a conservative filter. It cannot
  establish whether a particular BMW camera service is available. The nearest
  reliable event within 1 km can appear. A section in progress is marked
  without an estimated remaining distance. Information expires at 1750 ms.
  The car logs examined so far contain no verified example of this event.
- `traffic030.js` uses two advancing `SichtAbsicht` frames, a confirmed
  ego lane and plausible vehicle dimensions. It uses positive longitudinal
  positions up to 160 m for perspective. The sign and scale still need
  confirmation on the vehicle. It omits adjacent lanes, hides reduced or
  warning frames and drops stale data after 300 ms. The illustrative
  road has no registration to road geometry or the driver's line of sight.
- `projection.js` sends one turn with optional lanes and context, a separate
  context picture without a turn, or an upper instrument layout.
  Twelve layouts are included. The two alignment views require fresh
  stationary and Park readings. Extra engine diagnostics default to off.
  Readout availability depends on the car.
- The service suppresses only the optional Maps cues while the app holds
  them. A missing heartbeat releases the connection after 500 ms with moving
  road data and 2500 ms otherwise. Other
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
node test/events030.js
node test/transitions.js
node test/comparison.js
node test/fit030.js
node test/boot.js
node test/controller.js
node test/ui.js
node test/socket.js
node test/glass.js
node tools/build.js
node tools/gallery.js /tmp/g65-hud-preview
```

Open `index.html` in the output directory for the gallery. `motion.html`
compares the adapted placement with reconstructed reference geometry
using the same example inputs. Select the comparison mode to see both
at the same instant. Open `motion.html#transition` or `motion.html#together`
for the midpoint of a turn change with separate or simultaneous lane
updates. Those event schedules are examples. They do not establish the
timing of BMW's lane messages on a particular route.

The 63 pixel references compare the JS viewport with the bench C++
compositor when both receive the same navigation buffers. This is not a
comparison against photographs or firmware output. `tools/previews.js`
regenerates the 12 readout illustrations with Chrome and the app's shaders.
The source package contains no donor SDK, test captures or car logs.

Adapted from [HUD Widgets](https://github.com/bimmer-lab/apps/tree/bfecc14c23053159a461fe39f8977fa9686d66bf/apps/idrive_hud_widgets).
See [NOTICE](package/NOTICE) and [licences](package/LICENSES).
