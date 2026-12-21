# Maps on cluster – combined preview

Personal test build for iDrive 7 and iDrive 8. This combination has only been checked offline. Test while parked. Do not rely on the experimental lane indications.

In mgu Store refresh **foxdalas/idrive-apps** on **card-preview**. Install **Cluster renderer 0.10.12** from this source, then **Maps on cluster (card preview) 0.11.6**. Check **waze-on-cluster 0.19.7**. Keep mgu-deploy from the built-in source.

The optional HUD layout needs both updated components. During an upgrade, either old component leaves the new cues off. On the High3 desktop scene the normal HUD uses the upper band with lanes on the left and the turn on the right. Sport display options, M View, off-road, the map and detected warnings take priority. Actual optical limits and vehicle-specific messages still need a parked check.

## Parked checks on iDrive 7 with CarPlay 030.016.002

1. Set **Show on** to **Cluster**, the turn card to **At the top** and **Hide BMW's turn box** to on. Check ETA and the turn card together. On supported CarPlay routes, look for the lane arrows under the street name. Compare the highlighted lanes with the phone. The top card supports up to seven lanes, including shared lanes with a slight exit. With ETA showing, the renderer can fetch the lane scene before a junction. The normal BMW strip beside ETA should yield once the card shows recommendations. The first frame still depends on the display. Missing, ambiguous or conflicting rows and the reduced Check Control layout still use BMW's display.
2. Stop guidance, start a new route a few seconds later and change the destination. Check for flashes of the ordinary BMW turn box. Opening a BMW panel should leave the message readable.
3. With the BMW HUD on in its normal mode, select **G65 position marker** under **Head-up display** between routes. It starts off. A recent GPS fix is required. Look for a steady blue-white pointer and faint blue line even without phone video. The pointer has a fixed position and carries no heading information. Open and close a media list and check the HUD status row.
4. Enable **G65 turns**, **Street name**, **Lane recommendations** and **Turn animation**. The first switch remembers the other three choices. Start a phone route, then try a separate BMW route with the phone disconnected. The marker should close. A supported phone instruction needs its live map. A BMW instruction must come from the HUD roadbook. When BMW is already showing navigation, the overlay stays transparent until the display grants the handoff. If the car keeps the roadbook, its own instructions should remain. A HUD map takes priority over both overlays.
5. Stop guidance and use **Save logs**. The archive records lane decoding, the selected lane count, HUD source, overlay state and reasons for waiting. Check optical placement on the windscreen separately. If a cue blinks, overlaps or disagrees with BMW, switch that cue off and save logs.

KOMBI retains speed, speed limits, warnings and driver assistance. Brake warning and emergency stop display requests suspend the overlay independently. Check Control messages still use the original BMW artwork. Turn the marker and G65 turns off separately to remove both experimental HUD overlays.

## Optional graphics for the 030 HUD

The GitHub update works on its own and includes built-in artwork. No BMW scene files, fonts or graphics are distributed here. If you have the separate local **G65 HUD graphics 1.0.0** pack for this preview, put its `mgu-repo/shud030-art` folder under `mgu-repo` at the USB drive root. Install **G65 HUD graphics** from USB in mgu Store. The pack supplies only artwork for the marker, turn panel and lanes on iDrive 7. It does not replace the speed display.

Close and reopen the relevant overlay to reload the artwork. Check **Save logs** for `hud030: art=shud030-v1`. A missing or rejected pack leaves the built-in version working. To return to it, remove only **G65 HUD graphics** in mgu Store and reopen the overlay.

## Other configurations

- iDrive 8 / 036: the map remains native. During active CarPlay navigation the app can offer a guide panel on a compatible renderer. The cluster decides whether to display it. Trip information is inside the panel. No iDrive 7 slider or Android Auto patch on iDrive 8.
- Lane guidance checks the local catalogue at startup. Unknown formats, ambiguous rows and missing data can leave it hidden. The distance to the destination is optional. Save logs after the test to check delivery.

## Corresponding source

Built from [the combined preview source](https://github.com/foxdalas/idrive-apps/tree/48c1b309e4317c97c598a612867c2b72a5a3b56f) by Robert Nisipeanu and contributors with preview modifications. Run `node release/release.js build robertn_waze_cluster waze-on-cluster cluster-render` with the project build dependencies. This branch unpacks the three artifacts and points the native component manifest at the prebuilt files for the Store's repo tree format. See LICENSE and bundled third-party notices.
