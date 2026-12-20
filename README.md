# Maps on cluster – combined preview

Personal test build for iDrive 7 and iDrive 8. This combination has only been checked offline. Test while parked. Do not rely on the experimental lane indications.

In mgu Store refresh **foxdalas/idrive-apps** on **card-preview**. Update **Cluster renderer** to **0.10.5** from this source first, then **Maps on cluster (card preview)** to **0.10.9**. Check **waze-on-cluster 0.18.11** is installed. Renderer 0.10.5 is needed for the new lane hold and Check Control changes. Keep mgu-deploy from the built-in source. These tools share IDs with the official versions.

- iDrive 7 / CarPlay 030_016_002. Select **At the top**, enable **Hide BMW’s turn box** and start a route with music playing. Check for ETA near the clock and the media widget at the same time. The strip uses the existing automatic turn-box hold and hides during stock alerts. Check whether normal BMW lane arrows disappear only while recommendations are visible above the map. The reduced lane layout remains available during Check Control. Verify that warnings are unobstructed while parked. End the route and save logs. Switch off Hide BMW’s turn box to keep ETA on the map.
- iDrive 8 / 036: the map remains native. During active CarPlay navigation the app can offer a guide panel on a compatible renderer. The cluster decides whether to display it. Trip information is inside the panel. No iDrive 7 slider or Android Auto patch on iDrive 8.
- Lane guidance checks the local catalogue at startup. Unknown formats, ambiguous rows and missing data can leave it hidden. The distance to the destination is optional. Save logs after the test to check delivery.

## Corresponding source

Built from [the combined preview source](https://github.com/foxdalas/idrive-apps/tree/b615bab7dc90119c817bd28bf83ae9aa4bd769be) by Robert Nisipeanu and contributors with preview modifications. Run `node release/release.js build robertn_waze_cluster waze-on-cluster cluster-render` with the project build dependencies. This branch unpacks the three artifacts and points the native component manifest at the prebuilt files for the Store's repo tree format. See LICENSE and bundled third-party notices.
