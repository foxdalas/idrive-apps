# G65 HUD and Maps on cluster preview

Refresh **foxdalas/idrive-apps** on **card-preview** in mgu Store. Keep mgu-deploy from the built-in source. These builds were tested offline. Check them while parked.

## G65 HUD 0.1.3

This standalone app targets iDrive 7, 030.016.002 and a High3 head-up display. Install **Cluster renderer 0.10.14** and **G65 HUD 0.1.3** from this source. The graphics are included. Maps on cluster is optional.

1. Choose the standard BMW HUD mode. If Maps is present, set **Show on** to **Cluster**. A HUD map has priority over the app.
2. Open **G65 HUD** and choose **Guidance** under **Layouts** for the windshield cues. **Preview** cycles five examples on the centre display only. Instrument layouts have their own readouts. On the touch screen the position and size now refer to the centred layout. Alignment requires fresh Park and zero speed readings.
3. Check the warning signal status and start a route. The turn fades in over half a second and lane arrows appear below the street. The High3 adaptation shortens vertical travel and reduces the lane masks. The separate idle marker now starts off.
4. **BMW camera alerts** starts on. It requires a confirmed BMW event and an enabled warning signal. **Road view (test)** starts off. Enable it in **Settings** while parked to try the same-lane schematic. Neither camera delivery nor the geometry of the detected vehicles has been verified in this car. The pictures are supplementary. Missing pictures say nothing about the road or camera coverage.
5. The app withdraws its layers on a detected brake or emergency warning or missing status. BMW decides when to grant slot 0x323. Speed, signs, assistance and alerts remain in the factory base HUD. The preview has been tested offline. Stable display on the windshield still needs confirmation.
6. To withdraw the app, switch off **Enable HUD app** in **Settings**. The optional G65 switches in Maps can take effect again. Disable them too if you want to show only the BMW HUD. Use **Save logs** in Maps to collect the renderer log after a check.

See the [app guide](https://github.com/foxdalas/idrive-apps/tree/944ae19568e9fde615b3b4234e2c52022b392df6/apps/robertn_g65_hud) for details. The instruments adapt [HUD Widgets](https://github.com/bimmer-lab/apps/tree/main/apps/idrive_hud_widgets) under the MIT licence.

## Maps on cluster 0.11.9

For the upper turn card and ETA install **Maps on cluster (card preview) 0.11.9** with **waze-on-cluster 0.19.10** and the same **Cluster renderer 0.10.14**. This update handles a route already active at renderer startup, current roundabout lanes and eight-byte warning events on 030. Check the indicated directions against the navigation provider.

With the standalone app off, the Maps position marker and turn panel use the upper band of the High3 desktop reference. Lanes appear on the left and the turn on the right. Sport display options, M View, off-road, the map and detected warnings take priority. Actual optical limits and vehicle-specific messages still need a parked check.

## Parked checks for Maps with the standalone HUD app switched off

1. Set **Show on** to **Cluster**, the turn card to **At the top** and **Hide BMW's turn box** to on. Check ETA and the turn card together. On supported CarPlay routes, look for the lane arrows under the street name. Compare the highlighted lanes with the phone. The top card supports up to seven lanes, including shared lanes with a slight exit. With ETA showing, the renderer can fetch the lane scene before a junction. The normal BMW strip beside ETA should yield once the card shows recommendations. The first frame still depends on the display. Missing, ambiguous or conflicting rows and the reduced Check Control layout still use BMW's display.
2. Stop guidance, start a new route a few seconds later and change the destination. Check for flashes of the ordinary BMW turn box. Opening a BMW panel should leave the message readable.
3. For the next two Maps-only checks, disable the separate G65 HUD app. With the BMW HUD on in its normal mode, select **G65 position marker** under **Head-up display** between routes. It starts off. A recent GPS fix is required. Look for a steady blue-white pointer and faint blue line even without phone video. The pointer has a fixed position and carries no heading information. Open and close a media list and check the HUD status row.
4. Enable **G65 turns**, **Street name**, **Lane recommendations** and **Turn animation**. The first switch remembers the other three choices. Start a phone route, then try a separate BMW route with the phone disconnected. The marker should close. A supported phone instruction needs its live map. A BMW instruction must come from the HUD roadbook. When BMW is already showing navigation, the overlay stays transparent until the display grants the handoff. If the car keeps the roadbook, its own instructions should remain. A HUD map takes priority over both overlays.
5. Stop guidance and use **Save logs**. The archive records lane decoding, the selected lane count, HUD source, overlay state and reasons for waiting. Check optical placement on the windscreen separately. If a cue blinks, overlaps or disagrees with BMW, switch that cue off and save logs.

KOMBI retains speed, speed limits, warnings and driver assistance. Brake warning and emergency stop display requests suspend the overlay independently. Check Control messages still use the original BMW artwork. Turn the marker and G65 turns off separately to remove both experimental HUD overlays.

## Bundled 030 HUD graphics

This preview installs the marker, navigation symbols, lane arrows and bitmap text with the background tool. You only need the **card-preview** source. Existing settings are kept. A separately installed G65 HUD graphics pack can stay in place. The bundled copy takes precedence.

After updating, open a fresh marker or turn layer. **Save logs** records `hud030: art=shud030-v1 source=package` after the bundled file has passed validation. If a separate pack was already active the artwork will look the same. The cluster continues to draw speed, signs and warnings. The graphics file contains no firmware or instrument cluster scenes.

## Other configurations

- On iDrive 8 / 036 the map remains native. During active CarPlay navigation the app can offer a guide panel on a compatible renderer. The cluster decides whether to display it. Trip information is inside the panel. No iDrive 7 slider or Android Auto patch on iDrive 8.
- Lane guidance checks the local catalogue at startup. Unknown formats, ambiguous rows and missing data can leave it hidden. The distance to the destination is optional. Save logs after the test to check delivery.

## Corresponding source

Built from [the combined preview source](https://github.com/foxdalas/idrive-apps/tree/944ae19568e9fde615b3b4234e2c52022b392df6) by Robert Nisipeanu and contributors with preview modifications. Run `node release/release.js build robertn_g65_hud robertn_waze_cluster waze-on-cluster cluster-render` with the project build dependencies. This branch unpacks the four artifacts and points the native component manifest at the prebuilt files for the Store's repo tree format. See LICENSE and bundled third-party notices.
