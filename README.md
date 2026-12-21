# Maps on cluster – combined preview

Personal test build for iDrive 7 and iDrive 8. This combination has only been checked offline. Test while parked. Do not rely on the experimental lane indications.

In mgu Store refresh **foxdalas/idrive-apps** on **card-preview**. Install **Cluster renderer 0.10.8** from this source, then **Maps on cluster (card preview) 0.10.16**. Check **waze-on-cluster 0.18.18**. Keep mgu-deploy from the built-in source.

- On 030, Save logs now includes `hud-coding.txt` with the HUD presence marker and the boot provider's HUD_RES name when available. An unknown value can mean that the boot log was unavailable. The name alone cannot confirm which scene is loaded. The stock speedometer, speed limit and warning graphics remain unchanged.
- A stock turn panel can still appear during route startup and in the reduced layout. The preview keeps an existing parked guide ready behind that layout and waits 120 ms before restoring the custom card.
- While parked, start a route with the top card at 150%. Check that there is only one turn arrow during a BMW seat-belt reminder and that the custom card returns when the reminder clears. Stock warnings retain priority. Use **Save logs** after the route to check GNSS decoding and HUD arbitration.
- Under **Head-up display** on the supported 030 firmware, check **CarPlay turns**, **Street name**, **Lane recommendations** and **Turn animation**. The first switch turns guidance on and off without changing the last three choices. Turn animation applies to the next maneuver. Settings are shared across drivers. Select **Cluster** only to edit them.
- On iDrive 7 CarPlay 030.016.002, while parked, select **Cluster** only under **Show on**. Enable **At the top** and **Hide BMW's turn box**. Leave the car's head-up display on. Start CarPlay guidance, wait 30 seconds, then change the destination. Check the turn, street, ETA and any lane recommendations supplied by the phone. Inspect the right side of the HUD for a turn cue. The experiment requires the standard HUD and yields to BMW guidance, calls and lists. A blank HUD is possible.
- Open and close a media list. Check the return of guidance. The HUD map takes priority if selected. Stop the route and check that the cue disappears. Use **Save logs**. The hud030 diagnostics report projection state, route events, mode, warning flags and fix quality without storing coordinates or speed values. These diagnostics do not draw warnings, speed, traffic or road geometry.
- This build uses the bundled app icons and fonts. It does not contain proprietary vehicle graphics. Do not rely on the experimental display for driving.
- iDrive 8 / 036: the map remains native. During active CarPlay navigation the app can offer a guide panel on a compatible renderer. The cluster decides whether to display it. Trip information is inside the panel. No iDrive 7 slider or Android Auto patch on iDrive 8.
- Lane guidance checks the local catalogue at startup. Unknown formats, ambiguous rows and missing data can leave it hidden. The distance to the destination is optional. Save logs after the test to check delivery.

## Corresponding source

Built from [the combined preview source](https://github.com/foxdalas/idrive-apps/tree/a665c6ce1a7e96369296047d79abbc4aea6ecbae) by Robert Nisipeanu and contributors with preview modifications. Run `node release/release.js build robertn_waze_cluster waze-on-cluster cluster-render` with the project build dependencies. This branch unpacks the three artifacts and points the native component manifest at the prebuilt files for the Store's repo tree format. See LICENSE and bundled third-party notices.
