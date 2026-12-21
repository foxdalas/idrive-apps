# Maps on cluster – combined preview

Personal test build for iDrive 7 and iDrive 8. This combination has only been checked offline. Test while parked. Do not rely on the experimental lane indications.

In mgu Store refresh **foxdalas/idrive-apps** on **card-preview**. Install **Cluster renderer 0.10.9** from this source, then **Maps on cluster (card preview) 0.11.2**. Check **waze-on-cluster 0.19.3**. Keep mgu-deploy from the built-in source.

## Parked test on iDrive 7 with CarPlay 030.016.002

1. Set **Show on** to **Cluster**. Leave the BMW HUD on in its normal mode. With the phone showing the map and no active route, enable **G65 position marker** under **Head-up display**. It starts off. Look for a stationary blue-white arrow and a faint blue line. An up-to-date GPS fix is required. The arrow shows neither direction nor lane centring.
2. Open and close a media list. The arrow should yield and return after a quiet interval. Check the HUD status row, including when a BMW message or navigation is active. The renderer can confirm a layer, but only a look at the glass confirms where it appears.
3. Enable **CarPlay turns**, **Street name**, **Lane recommendations** and **Turn animation**. The first switch remembers the other three choices. Set the cluster turn card to **At the top** and enable **Hide BMW's turn box**. Start a route, wait 30 seconds, then change the destination. The idle marker should disappear. The HUD can show a turn on the right when the phone supplies one and BMW leaves room. Selecting the HUD map disables this overlay. The settings are shared across drivers.
4. Check the cluster card and ETA when BMW panels open and close. On 030 the preview reacts earlier to a normal turn when the replacement is ready. Brief stock panels are still possible, especially during route startup and in the reduced layout. The turn card sizing example now yields at route start even between maneuvers.
5. Stop guidance, check for the idle marker again and use **Save logs**. The archive includes HUD selection, the reason an overlay waited, position fix quality and the available boot HUD details. An unknown HUD variant may mean the boot log was unavailable. The new status messages omit coordinates and speed values.

Speed, speed limits, warnings and driver assistance remain with KOMBI. Turn the marker and CarPlay turns off separately to remove both experimental HUD overlays.

## Optional graphics for the 030 HUD

The GitHub update works on its own and includes built-in artwork. No BMW scene files, fonts or graphics are distributed here. If you have the separate local **G65 HUD graphics 1.0.0** pack for this preview, put its `mgu-repo/shud030-art` folder under `mgu-repo` at the USB drive root. Install **G65 HUD graphics** from USB in mgu Store. The pack supplies only artwork for the marker, turn panel and lanes on iDrive 7. It does not replace the speed display.

Close and reopen the relevant overlay to reload the artwork. Check **Save logs** for `hud030: art=shud030-v1`. A missing or rejected pack leaves the built-in version working. To return to it, remove only **G65 HUD graphics** in mgu Store and reopen the overlay.

## Other configurations

- iDrive 8 / 036: the map remains native. During active CarPlay navigation the app can offer a guide panel on a compatible renderer. The cluster decides whether to display it. Trip information is inside the panel. No iDrive 7 slider or Android Auto patch on iDrive 8.
- Lane guidance checks the local catalogue at startup. Unknown formats, ambiguous rows and missing data can leave it hidden. The distance to the destination is optional. Save logs after the test to check delivery.

## Corresponding source

Built from [the combined preview source](https://github.com/foxdalas/idrive-apps/tree/183d98c92ba4b52fa78cbbbba9e649fa77a21f44) by Robert Nisipeanu and contributors with preview modifications. Run `node release/release.js build robertn_waze_cluster waze-on-cluster cluster-render` with the project build dependencies. This branch unpacks the three artifacts and points the native component manifest at the prebuilt files for the Store's repo tree format. See LICENSE and bundled third-party notices.
