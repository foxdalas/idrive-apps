# Maps on cluster – adaptive card preview for iDrive 7

Personal test build. Untested in a car. No upstream release or release-check certification.

In mgu Store, add GitHub source **foxdalas/idrive-apps**, choose **Branch** and select **card-preview**. Keep the built-in sources enabled for cluster-render and mgu-deploy. Install **Maps on cluster (card preview)** 0.10.2 with **waze-on-cluster** 0.18.4.

The native service has the same ID as the official one. If already installed from another source, save your settings first and remove that app and its waze-on-cluster tool before switching. To switch back, remove this app and tool and install from the original source. Leave shared dependencies in place.

On a parked car, open Turn card, select At the top or Below the arrow, and try Size (75–150%).

## Corresponding source

Based on [idrive-apps a6b3843](https://github.com/foxdalas/idrive-apps/tree/a6b38435f905ecc059ba4371b6895536828a2103) by Robert Nisipeanu and contributors. Apply version.patch to that checkout with git apply, then run
`node release/release.js build robertn_waze_cluster waze-on-cluster` with the project's build dependencies. This branch unpacks both artifacts and points the native component manifest at the prebuilt files for the Store's repo tree format. See LICENSE and bundled third-party notices.
