# Maps on cluster – combined preview

Personal test build for iDrive 7 and iDrive 8. This combination has only been checked offline. Test while parked. Do not rely on the experimental lane indications.

In mgu Store, refresh the GitHub source **foxdalas/idrive-apps**, branch **card-preview**. Update **Maps on cluster (card preview)** to **0.10.6** and check **waze-on-cluster** is **0.18.8**. Keep the installed **cluster-render 0.9.2 or newer**. The trip strip stays on the map without the optional eta102 target. Only the clock-area test needs the preview renderer 0.10.2. Keep mgu-deploy from the built-in source. These packages share IDs with the official versions.

- iDrive 7 / 030: select **At the top** and try the size slider. CarPlay turns, close pairs, numbered roundabouts, fork geometry and lanes use the map overlay. On 030_016_002 with active CarPlay guidance the trip strip tries slot 0x102 when free. It returns to the map after 2.5 seconds without a shown event. It yields to media and preloaded panels and can retry twice at one-minute intervals. Arrival times follow the iDrive clock format. Check the media widget and save logs. Choose Below the arrow or Off to stop the test. The compact card stays one line.
- iDrive 8 / 036: the map remains native. During active CarPlay navigation the app can offer a guide panel on a compatible renderer. The cluster decides whether to display it. Trip information is inside the panel. No iDrive 7 slider or Android Auto patch on iDrive 8.
- Lane guidance checks the local catalogue at startup. Unknown formats, ambiguous rows and missing data can leave it hidden. The distance to the destination is optional. Save logs after the test to check delivery.

## Corresponding source

Built from [the combined preview source](https://github.com/foxdalas/idrive-apps/tree/33f32f3001b10eb33fd85ac4a9f6887d8f109204) by Robert Nisipeanu and contributors with preview modifications. Run `node release/release.js build robertn_waze_cluster waze-on-cluster cluster-render` with the project build dependencies. This branch unpacks the three artifacts and points the native component manifest at the prebuilt files for the Store's repo tree format. See LICENSE and bundled third-party notices.
