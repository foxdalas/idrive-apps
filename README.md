# Maps on cluster – combined preview

Personal test build for iDrive 7 and iDrive 8. This combination has only been checked offline. Test while parked. Do not rely on the experimental lane indications.

In mgu Store, refresh the GitHub source **foxdalas/idrive-apps**, branch **card-preview**. Update **Maps on cluster (card preview)** to **0.10.3** and check **waze-on-cluster** is **0.18.5**. Keep the built-in sources for cluster-render and mgu-deploy. Both components use the same IDs as the official versions.

- iDrive 7 / 030: select **At the top** and try the size slider. CarPlay turns, close pairs, numbered roundabouts, fork geometry and a separate trip bar use the app's map overlay. The compact card stays one line.
- iDrive 8 / 036: the map remains native. During active CarPlay navigation the app can offer a guide panel on a compatible renderer. The cluster decides whether to display it. Trip information is inside the panel. No iDrive 7 slider or Android Auto patch on iDrive 8.
- Lane guidance checks the local catalogue at startup. Unknown formats, ambiguous rows and missing data can leave it hidden. The distance to the destination is optional. Save logs after the test to check delivery.

## Corresponding source

Built from [the combined preview source](https://github.com/foxdalas/idrive-apps/tree/c39ad7264c681a38151460e359cfdf48fac59f4d) by Robert Nisipeanu and contributors with preview modifications. Run `node release/release.js build robertn_waze_cluster waze-on-cluster` with the project build dependencies. This branch unpacks both artifacts and points the native component manifest at the prebuilt files for the Store's repo tree format. See LICENSE and bundled third-party notices.
