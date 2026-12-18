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

## Catalogue and package comparison

Run the following offline check with the same verified 000056EE image. It rebuilds the Dashboard source archive, reads the local type catalogue and six stock manifests, and compares them with the manifest inside the archive. No stock code runs. The report in `build/oap-audit.json` includes the catalogue and archive digests. The catalogue SHA-256 is `a892d3143d75477fe573718beec33e837f7ac6a64a900dbb122ce20660ab2f61`.

```sh
make oap-audit IMAGE="$SWFL_DIR/swfl_000056ee.bin.036_010_004"
```

All nine standard Dashboard proxy names and its AppStatus service name appear in this catalogue. The standard manifest has no CarPlayManager, ProjectedModeGuiding, KombiIF or FASuS proxy. Matching a name does not verify the runner, access decision, actual notifications or display ownership.

| Stock package | CarPlayManager and FASuS | ProjectedModeGuiding | Selected KombiIF fields |
|---|---|---|---|
| oap-cdc-2018 3.31.43 and 3.32.51 | Wildcard entries | Road, lanes, waypoints, route change and stream command event. Both omit videoStatus. | Both listed |
| x_call 4.25.3 and ts_diagnostic_service 6.26.2 | Absent | Absent | Other fields only |
| ts_diagnostic_service 4.20.2 and ts_battery_guard 4.22.1 | Absent | Absent | Interface absent |

The following conclusions come from following type references, including the distinction between similarly named fields.

- **CarPlayManager** uses Boolean values for guidance activity and metadata availability. Neither carries a map.
- **ProjectedModeGuiding.videoStatus** describes a stream state, a channel identifier and attributes. No video buffer is part of this structure. The streamCommandChanged event describes a request, resize or stop. Request and resize configurations include renderSize, categoryRect and a rectangular or polygonal safeArea. A requested configuration cannot confirm actual output.
- **KombiIF.statusKombiExternalDisplay** carries outside temperature, range and a temperature unit. It cannot confirm map visibility. The selection structure contains instrument content, trip computer, preselection and brightness fields. No observed association with specific displayed pixels is available.
- **FASuS** has a notification and no getter for the longitudinal display structure. It contains activeFunctionDriverAssistenceSystemLDM, displayGapChoice, displayGapInformation, displayRequestSpeed and valueRequestSpeed. This supports investigating a display setting. It does not identify a measured following distance, confirm that cruise is adaptive, or establish speed units, scale or delivery delay. Dashboard leaves BMW assistance graphics intact.

The three stock packages declaring the same SDK version as Dashboard (24.10.2) provide no example of a ProjectedModeGuiding declaration. The sample cannot establish a general SDK prohibition. Keep access unknown until an authorized host supplies observations.

## Which component handles projected video?

The 036_010_004 navigation catalogue in SWFL 000056EE describes complementary interfaces. The comparison below uses fully qualified type references. Android Auto also has a type named ProjectedModeStreamConfig with different members.

| Guidance | ProjectedModeGuiding | Relationship |
|---|---|---|
| requestStream and resizeStream inputs | streamCommandChanged alternatives | Both config members use the exact same ProjectedModeStreamConfig as the respective method input. |
| stopStream with no arguments | stopStream alternative | The event wraps a dummy boolean. Wire layouts differ. |
| streamStatusChanged output | setStreamStatus input | Both use ProjectedModeStreamStatus. |
| setVideoStatus input | videoStatus field | Both use VideoStatusType. This is separate from the stream state above. |

**Static interpretation.** A navigation service could relay requests to the native CarPlay client and relay status back. The table establishes type compatibility only. The relay implementation, actual sender, ordering and display ownership remain unverified.

**Native client evidence.** In both 000056E8 builds (030_016_002 and 036_010_004), the CarPlay program contains an AlternateDisplays command handler signature and a single runtime type name linking the ProjectedModeGuiding proxy, event subscription and all three command alternatives. Both have an AVB H.264 URI literal. Only 036 matched the corresponding attribute subscription type for VideoStatusType. Absence of that marker in 030 cannot rule out another status path. No packet capture was used.

**Application evidence.** Both CDC packages declare a wildcard Guidance proxy. Their generated Guidance and ProjectedModeGuiding definitions have empty function lists. The former marks guidingProvider and streamStatusChanged optional, the latter marks streamCommandChanged optional. Across all six bundled packages, JS literal counts for requestStream, resizeStream, setStreamStatus and setVideoStatus are zero. This check cannot exclude dynamic dispatch or native code. The wildcard alone does not demonstrate callable methods.

**Dashboard decision.** Prioritize checking whether the authorized host exposes the existing secondary display. A separate decoder is unnecessary if the native path can supply the map directly. For a read-only observation, correlate Guidance.guidingProvider (CAR_PLAY is 1 in this catalogue) with stream status and independently observed cluster visibility. The provider has a getter and notifier. It identifies neither Apple Maps specifically nor an active image. GuidanceRenderedContent.viewContentChanged reports a scene ID, sequence and related metadata. No verified mapping from that ID to a CarPlay surface exists. Keep Dashboard's manifest unchanged until access is verified.

Reproduce with the local 000056EE image and the directory containing both 000056E8 files. The tools verify all three hashes and inspect data offline. The negative checks substitute the Android Auto configuration and interchange the two status types in memory in the parsed catalogue only.

```sh
python3 tools/projection_contract.py "$SWFL_DIR/swfl_000056ee.bin.036_010_004" "$MGU_DIR"
python3 test/check_projection_contract.py "$SWFL_DIR/swfl_000056ee.bin.036_010_004" "$MGU_DIR"
```

## Navigation status reader

Dashboard exports `readNavigationStatus(proxies, timeoutMs)` for a host that already owns authorized and initialized typed proxies. Pass a subset of Guidance, CarPlayManager, ProjectedModeGuiding and SichtAbsicht keyed by short name, and a timeout from 1 to 5000 ms. No proxy is created on startup. The default Dashboard manifest does not request these interfaces, so the standalone package does not start reading the vehicle.

| Interface | Requested fields | Interpretation limits |
|---|---|---|
| Guidance | guidanceState, guidanceStateWithReason, guidingProvider | The caller of a route transition and the current provider can differ. PROJECTED_MODE does not identify a particular phone app. |
| Guidance | visualizationInKombiNonNaviEnabled, junction3dViewInKombiEnabled, guidingPopupsEnabled | All three are optional in both CDC definitions. The first is a candidate for comparison during free drive. Its name alone cannot establish that it affects projected maps. |
| CarPlayManager | projectedGuidanceActive, projectedGuidanceMetadataAvailable | Guidance and metadata availability do not establish video visibility. |
| ProjectedModeGuiding | videoStatus | Retain only streamStatusState. VALID does not identify a surface. |
| SichtAbsicht | assistViewStatus | Visibility, size and content distinguish PDC from AssistView. Neither establishes ACC engagement or which display is occupied. |

In 000056EE 036_010_004 the guidanceStateWithReason structure contains guidance state, caller and reason. The reason enumeration extends StartStopGuidanceReason. The CDC 3.32.51 definition marks this field optional and 3.31.43 lacks it in its optional list. The reader keeps the plain guidance state independent. A route may end while a phone map remains visible.

Each field returns ok with a value, missing, unknown, timeout or error. A local timeout abandons the result without cancelling the underlying SDK operation. No automatic retries, writes or subscriptions occur. The host owns cleanup. The report excludes destinations, raw attributes, messages and exception text. Independent reads are neither atomic nor suitable for granting display access. The reader has no connection to display selection.

Run `make test package` for host lifecycle and error tests. With the verified local image, run the following to compare all ten getters, selected structure members, enum codes including inherited values, CDC optional lists and the bundled 24.10.2 getter signature.

```sh
python3 test/check_navigation_status.py "$SWFL_DIR/swfl_000056ee.bin.036_010_004"
```

Actual SDK return shapes, runtime authorization and timing remain unverified. Unknown shapes stay unknown.

### Optional read-only OAP build

Run `make navigation-package` to stage the same app ID with a manual RHMI action in place of Run self-test. The archive is `build/dashboard-navigation-source.tar.gz`. The stage replaces the inert navigation profile, adds the SDK builder dependency and requests five read-only attributes. It leaves the original source tree and default manifest intact. This is source for a compatible authorized runner. No BMW SDK, installed runtime, vehicle access or display permission is bundled.

| Interface | Instance in both CDC bundles | Fields requested with r |
|---|---|---|
| Guidance | Main_Instance | guidanceState, guidingProvider, visualizationInKombiNonNaviEnabled |
| CarPlayManager | CarPlayManagerInst1 | projectedGuidanceActive, projectedGuidanceMetadataAvailable |

The action **Read navigation status** captures one snapshot. The top line shows provider and guidance state. Phone denotes projected guidance activity, Metadata denotes availability and Non-navi denotes the BMW visualization preference. A question mark means no usable value. The last snapshot stays on the page until another request or shutdown. No continuous monitoring occurs. A preference or active guidance cannot confirm a visible phone map.

Only an explicit action loads the proxy builder. Each proxy has a 1200 ms local budget covering creation, initialization, availability and reads. Duplicate taps during a request share the pending work. Timeout, failure and shutdown trigger best-effort cleanup. Underlying SDK calls may finish later. Raw values and error messages are not saved. No route, location, display switch, method invocation on the navigation services or setter is requested. The settings page uses the existing RHMI controls. Neither snapshot line feeds the layer policy.

The package test uses simulated SDK responses. Independently compare the staged manifest with the verified offline stock packages and catalogue using the following command.

```sh
python3 test/check_navigation_status.py "$SWFL_DIR/swfl_000056ee.bin.036_010_004" build/dashboard-navigation-source.tar.gz
```

The stock references confirm names and getter declarations. Only a compatible runner can establish actual access, payload shape and timing. ProjectedModeGuiding.videoStatus is omitted by the two CDC proxy definitions and no matching SichtAbsicht instance was verified in those definitions. Neither is requested here.
