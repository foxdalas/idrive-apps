# Dashboard on an iDrive 7 head unit

## Decision

One app package would contain an RHMI settings page and a native display adapter. The page has no demonstrated right to the instrument cluster. The adapter would need an authorized secondary video source, a display grant, fresh ownership observations and a verified crop. Navigation metadata is optional. None of those grants can be inferred from a firmware string or a successful RHMI launch.

The [reference project](https://github.com/robertnisipeanu/idrive-apps/blob/f726a238ff0fd5933f6be4c9b9d73b533b4a7c73/native/waze-on-cluster/README.md) describes a change in the MGU CarPlay process for some configurations. That concerns negotiation of a second display. It does not show that the cluster's resident widgets can be rearranged. Dashboard has no process patcher. Where the source is missing, the desired phone map remains unavailable. A separate native map made from another data source would be a different product.

## Static scene audit

Local reference set: PSdZData 4.62.12, G4.1 resources 160_002_002. The local 7.raw export contains six main scene variants. The audit counts distinct length-prefixed path strings beneath displayAdjust, excluding the branch itself, with suffixes below 900 bytes including the root. The intersection contains 1,425 paths across the six variants. A path is evidence of a named resource. It cannot establish current visibility, a callable interface, runtime parent transforms or a provider of pixels.

| Group | Common / union | What the labels support |
|---|---:|---|
| Navigation | 12 / 18 | Map and junction descendants share NaviMask. The mask differs for M. |
| FAS / NavigationContainer | 5 / 5 | Coming road, two label variants, sport road and lane guidance have separate names. |
| FSR_SA | 3 / 3 | A plane, its shape and geometry. Full assistance is a candidate use. |
| speedometer / ACCContainer | 368 / 372 | Four bars and separate speed digits. The varying paths concern secondary digits. |
| FAS / ACCBars_MinStatus_SA | 55 / 55 | Four additional minimum-status bars, vehicle and warning branches. |
| revmeter / RevPanelContainer / ContentOnTop | 7 / 7 | Widget, speech, list, message and other peer containers. |
| FAS / CCPanelContainer | 26 / 26 | Separate panel names. |
| KI_2D / KI_2D_Telltales | 355 / 355 | Separate indicators. |

The two bar groups support separate compact representations. No trigger or numeric binding has been verified. Retain the stock indicators. The right widget has width, height and opacity labels, with no demonstrated text reflow API. The [community renderer's observations](https://github.com/robertnisipeanu/idrive-apps/blob/f726a238ff0fd5933f6be4c9b9d73b533b4a7c73/native/cluster-render/README.md#targets) include media disappearing under a full panel and a reported mapping without visible pixels. The simulator tests independent right panel interruptions and rejects missing visibility confirmation. The compact widget and split view remain design studies.

## MGU interface audit

SWFL 000056EE 036_010_004 contains two versions of the same preinstalled oap-cdc-2018 app, 3.31.43 and 3.32.51. In both manifest.json files the ProjectedModeGuiding proxy lists activeRouteChange, currentLaneGuiding, currentRoad and waypoints. The broadcast is streamCommandChanged. The methods array is empty. The CarPlay program strings in 000056E8 030_016_002 and 036_010_004 include matching names. These declarations do not establish which navigator populates them, a turn distance, a usable video channel or third-party access.

Dashboard's own manifest does not declare this proxy. The inspected declarations belong to that specific stock app. No permissions have been copied. The actual producer of right widget text and the controller of its geometry remain unresolved. The best-supported model is distributed composition with display groups in KOMBI and some data and video originating on MGU.

Run the read-only check on the verified resource export and the reference telematics image with Python 3. It rejects unknown file hashes and prints only counts, selected labels and metadata.

```sh
python3 tools/scene_inventory.py "$RESOURCE_DIR/7.raw" "$SWFL_DIR/swfl_000056ee.bin.036_010_004"
```

## Verification boundary

1. Identify the actual MGU and cluster software. A match with a reference image is still insufficient to assert support.
2. On an authorized bench, compare synchronized stock display footage and permitted session observations. Check whether a separate map already appears, whether an independent video stream is exposed and which phone apps supply guidance.
3. Establish access and actual visibility separately. Without both, the adapter must remain inactive. A static image, an OAP manifest and a simulated grant cannot prove either.
4. Only after those checks measure clear times, latency and resource use. Keep the vehicle in charge of all warnings and assistance. Any plan to reposition native widgets needs separate evidence of a supported layout interface.

## Projected guidance and display status

The inventory command also reads the two stock bundle.js files as text and compares selected value names with each matching manifest entry. The selected sets agree in 3.31.43 (SDK 26.23.1) and 3.32.51 (SDK 50.23.1). An asterisk is a literal manifest entry for that stock app. No Dashboard permissions follow from it.

| Interface | Selected evidence | Limits |
|---|---|---|
| CarPlayManager | projectedGuidanceActive and projectedGuidanceMetadataAvailable in both value lists, manifest * | No isVideoStreaming in either inspected CarPlay list. Activity and availability cannot identify a maneuver or show which screen has video. |
| AndroidAutoProjectedManager | Both guidance names and isVideoStreaming in both lists and manifests | Matching the suffix of a property without its manager can misidentify the source. |
| KombiIF | statusKombiExternalDisplay, statusKombiSelection and statusKombiSelectionAvailability in both lists and manifests | No verified link to map visibility, ownership or crop. |
| FASuS | displayDriverAssistenceSystemLongitudinalGuidance, displayDrivingAssistentSystemsMode and statusDisplayFASManeuver in both lists, manifest * | Candidates for display state. No verified units, ACC speed, distance, update rate or takeover semantics. |

These observations apply to two copies of one stock application in one software image. The inventory reads no live properties. The [bench](BENCH.md#replay-with-independent-display-observations) uses independently supplied normalized observations and keeps vehicleVerified false.
