# G65 HUD for iDrive 7

Preview for CarPlay firmware 030.016.002 and a High3 head-up display.
G65 HUD reads guidance directly from the head unit. It requires Cluster
renderer. It works with or without Maps on cluster. Both apps use the same
display service and have separate settings.

## Install from the preview source

In mgu Store, refresh `foxdalas/idrive-apps` on `card-preview`. Update
**Cluster renderer 0.10.15** and **G65 HUD 0.1.4**. The app includes the art.

1. With the car parked, enable the normal BMW HUD mode. Open **G65 HUD**.
2. Select **Show G65 HUD** and **Turn guidance → Entire route**. Enable
   **Street names** and **Lane guidance**. If an old layout was disabled,
   check **Show G65 HUD** after updating. A disabled layout in a saved
   driving profile leaves the new master switch off until you enable it.
3. **BMW camera alerts** starts on. **Road view (experimental)** and
   **Position marker without a route** start off. Road view needs fresh
   signals. An empty picture cannot indicate that the road is clear.
4. To stop the app's display, clear **Show G65 HUD**. **Start with the car**
   controls automatic startup. When disabled, opening the page starts it.

For the instrument cluster card and ETA, separately install **Maps on
cluster 0.11.10** and **waze-on-cluster 0.19.11**. Choose **Show on →
Cluster**. A HUD video selected explicitly in Maps has priority over the
G65 HUD popup. The old Maps guidance module is off by default, including
when its saved turn preferences used to be enabled.

## Read the HUD log

While parked, open **G65 HUD → HUD log** and choose **Refresh snapshot**.
The latest eight events from one UTC date and app version appear newest
first. Scan the QR code to copy those lines as plain text, or photograph
the page. No network, external service, or second app is required. The
code contains timestamps, the build version and fixed display events.
It cannot encode an address, coordinates, SDK messages or a phone ID.

If Maps is installed, open its **Logs** page after the test and choose
**Save logs**. The snapshot can include up to 700 recent display events
in `g65-hud.log` if the app log is present and readable. The snapshot is
taken when the logging service starts. The archive also includes independent
renderer logs captured at save time. Check both timestamps.

| Event | Interpretation |
| --- | --- |
| `mode turn` | The app has an active turn to draw |
| `wait roadbook` | The renderer is negotiating with normal BMW guidance |
| `wait popup` | The BMW popup has priority |
| `turn shown`, `lanes shown` | The renderer reported this specific layer shown |
| `road expired` | Moving road data stopped refreshing, so only the context expired |
| `renderer disconnected` | All app layers need a new connection and fresh decision |

KOMBI owns the base HUD. The app can request the ordinary popup slot
`0x323`. Vehicle speed, speed limit signs and factory alerts stay in
BMW's scene. A reported grant of `0x01000400` in `0x323` cannot establish
what was legible on the windshield. Full example scenes are available in
the desktop gallery only and have no display connection.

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

The entrance starts on a reported grant. A turn at or below 300 metres
that has already waited at least 500 ms appears at full opacity.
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
- `projection.js` sends a turn with optional lanes and context, a separate
  context picture without a turn or an optional marker. When traffic
  heartbeats stop for 500 ms, the renderer removes only the moving context.
  After 2500 ms without any heartbeat it removes all app layers. An
  observed BMW warning withdraws the whole optional composition.
- A failed first load can be retried up to three times while the original
  conditions still hold. A genuine withdrawal or priority message still
  gives way to BMW. Other active HUD apps and an explicit map take priority.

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
node test/hud_log.js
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
comparison against photographs or firmware output.
The source package contains no donor SDK, test captures or car logs.

Adapted from [HUD Widgets](https://github.com/bimmer-lab/apps/tree/bfecc14c23053159a461fe39f8977fa9686d66bf/apps/idrive_hud_widgets).
See [NOTICE](package/NOTICE) and [licences](package/LICENSES).
