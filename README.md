# Maps on cluster – combined preview

Personal test build for iDrive 7 and iDrive 8. This combination has only been checked offline. Test while parked. Do not rely on the experimental lane indications.

In mgu Store refresh **foxdalas/idrive-apps** on **card-preview**. Update **Maps on cluster (card preview)** to **0.10.11** and check **waze-on-cluster 0.18.13** is installed. Cluster renderer 0.10.5 is unchanged. Keep mgu-deploy from the built-in source.

- On iDrive 7 CarPlay 030.016.002 this preview subscribes to read-only HUD diagnostics. No new graphics. While parked, start a CarPlay route with the central map, wait 30 seconds, then save logs. If available, repeat with Assisted Driving View, then restore your preferred view. Diagnostic lines start with hud030 and contain route event counts, geometry validity, warning flags, mode and fix quality. No coordinates or speed values are recorded by this diagnostic.
- iDrive 8 / 036: the map remains native. During active CarPlay navigation the app can offer a guide panel on a compatible renderer. The cluster decides whether to display it. Trip information is inside the panel. No iDrive 7 slider or Android Auto patch on iDrive 8.
- Lane guidance checks the local catalogue at startup. Unknown formats, ambiguous rows and missing data can leave it hidden. The distance to the destination is optional. Save logs after the test to check delivery.

## Corresponding source

Built from [the combined preview source](https://github.com/foxdalas/idrive-apps/tree/f79b899763325639387c130183a75405e8ac0de1) by Robert Nisipeanu and contributors with preview modifications. Run `node release/release.js build robertn_waze_cluster waze-on-cluster cluster-render` with the project build dependencies. This branch unpacks the three artifacts and points the native component manifest at the prebuilt files for the Store's repo tree format. See LICENSE and bundled third-party notices.
