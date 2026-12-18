# CarPlay and the iDrive 7 instrument cluster

## What the public API can establish

| Feature | Evidence | Consequence for Dashboard |
|---|---|---|
| Multiple displays | Apple described separate H.264 streams in [WWDC19](https://developer.apple.com/videos/play/wwdc2019/252/). [WWDC23](https://developer.apple.com/videos/play/wwdc2023/10150/) distinguishes iAP2 guidance from cluster video and describes HEVC and H.264. | Determine the actual track and codec independently of maneuver availability. |
| Navigation app on the cluster | The [CarPlay Developer Guide](https://developer.apple.com/download/files/CarPlay-Developer-Guide.pdf) describes cluster scenes from iOS 15.4 in supported vehicles. An approved navigation app uses its CarPlay navigation entitlement, CPTemplateApplicationInstrumentClusterScene and CPInstrumentClusterController. | The app draws its own map in the supplied window and responds to settings, safe area and zoom. This gives Dashboard no public handle to the Apple Maps or Waze window. |
| Maneuvers | The guide describes navigation sessions and mapTemplateShouldProvideNavigationMetadata. | Lane and maneuver information may be available separately. Never infer that the phone image lacks arrows from the presence of metadata. |
| Route sharing | [WWDC26](https://developer.apple.com/videos/play/wwdc2026/212/) describes iOS 26.4+, a compatible vehicle, driver consent, application opt-in via mapTemplateShouldProvideRouteSharing and per-trip eligibility. CPRouteSegment supplies geographic information. | An eligible vehicle can receive route geometry. No documented path from that receiver to an arbitrary OAP app was established. This API does not export map pixels. |
| Session flags | [Support](https://developer.apple.com/documentation/carplay/cpnavigationsession/isroutesharingsupported) and [enablement](https://developer.apple.com/documentation/carplay/cpnavigationsession/isroutesharingenabled) are separate properties introduced in iOS 27, also checked in SDK 27.3. | Both can be true without proof of a delivered trip. Missing properties on earlier systems mean unknown. New primary map template panels give no control over BMW widgets. |

## Local evidence and limits

Read-only comparison of the CarPlay executables from MGU 000056E8. Entries are case-insensitive literal observations. They cannot establish runtime negotiation.

| Marker | 030_016_002 | 036_010_004 |
|---|---|---|
| Instrument cluster URI prefix, video/H264, iAP lane and maneuver handlers | present | present |
| Instrument cluster URI ending in /map, VIEW_SAFE_AREAS, checkAndProcessThirdPartyApps | absent | present |
| RouteSegmentItem among maneuver and traffic item names | present | present |
| RouteSharing, HEVC, H265 | no match | no match |

RouteSegmentItem alone cannot identify the newer Apple API. Neither build establishes support for route sharing. Missing strings cannot rule out another component implementing a feature. The newer URI also appears in Apple's standard and widescreen cluster simulator configurations. Matching a URI establishes no shared geometry.

MGU 000056E5 lists separate CarPlay, MapViewer and JunctionView cluster streams in both versions. Simultaneous use is unknown. Cluster scenes 00005C57 and 00005C58 version 160_002_002 place the map and junction under NaviMask. The assistance branch contains road, lane and label nodes. RightContentWidgetBBM shares a parent with list, speech and message content. Width, height and opacity names give no guarantee of text reflow. Combined map and timeline labels suggest a layout to observe. Arrow ownership, keyframe timing, ACC telemetry and actual occlusion bounds remain unknown.

## Interface review

- Keep the cue steady below the estimated housing. A window safe area in UIKit points must be transformed and checked against the physical panel before use. A scale factor alone cannot supply the origin or crop.
- Keep the right widget at stock size until its content producer is identified. Shrinking a complete texture reduces text size. The existing mockup tests a compact layout with secondary content removed.
- During a takeover clear the layer immediately. A fading stale arrow can conflict with the new maneuver. Never add a second cue when either producer is unknown.
- The existing local mockup passed 50,778 render checks and 5,832 panel states. In 1,296 comparisons the map group stayed identical across widget and dial changes. Selected raster masks showed no foreground intersections with the cue or sensor guard. This excludes internal text metrics and does not validate physical fit. The full mockup and proprietary assets remain outside this source package.

## Reproducible host checks

Run make test preview package, then make video-test. The latter creates eight changing synthetic frames per codec and compares decoded hashes for the H.264 track after packetization, fragment loss, a sequence gap and a source switch. Both codecs also pass through final-frame PNG extraction and SVG composition.

Use tools/video.py with h264 or hevc for trusted Annex B elementary streams. For rtp-h264 use one ordered dynamic payload type per source with [RFC 4571](https://www.rfc-editor.org/rfc/rfc4571.html) length framing, [RFC 3550](https://www.rfc-editor.org/rfc/rfc3550.html) headers and [RFC 6184](https://www.rfc-editor.org/rfc/rfc6184.html) single NAL, STAP-A or FU-A packets. This is a lab recording format. No BMW transport framing is assumed. The replay tool expects a final marker and in-band SPS, PPS and IDR together at recovery. Out-of-band configuration, reorder buffering and HEVC over RTP are unsupported. Start a new process for a new connection reusing an SSRC. Supply state matching the final frame. Discard output and clear on any nonzero exit, including exit 2 for withdrawal.

DisplaySession accepts a model, synchronous publish function, clock with now/schedule/cancel and a positive frame lifetime in milliseconds. Use a single monotonic time base. Connect returns a token for update(token, captured, snapshot) and disconnect(token). Submit strictly increasing capture times. Duplicate times clear the layer. The adapter must supply coherent fresh state, report takeover immediately and clear on null. The 200 ms test lifetime is illustrative. This module has no connection to the vehicle.

## Remaining bench checks

1. Match the actual vehicle software and cluster variant. Record the negotiated codec, dimensions and crop on an authorized bench.
2. Run make probe with the iOS 27 SDK. In an entitled navigation test app call DashboardCapabilities on the main thread after layout, on window changes and on sharing changes. Pass only that app's session and controller. Missing keys mean unknown. Compare permission denied, permitted and trip excluded. Verify delivery separately using Apple's route sharing diagnostics. Compilation alone supplies no vehicle result.
3. Compare synchronized stock recordings during projected guidance, BMW guidance, lane changes, calls, assistance and disconnect. Identify which surface retains each arrow. Measure real latency and confirm clearance before enabling overlays.
4. Verify the source package with the actual OAP SDK, display adapter and teardown on a bench. No runtime patch, installer or vehicle write is included.

## Audi comparison and a BMW test hypothesis

Reviewed [mib2q-carplay at e6aaee5](https://github.com/kamgurgul/mib2q-carplay/tree/e6aaee55d52d8cad82c908d02e59c7140fd85d39). The following observations concern MHI2Q. No implementation or assets were imported.

- [Phone surface selection](https://github.com/kamgurgul/mib2q-carplay/blob/e6aaee55d52d8cad82c908d02e59c7140fd85d39/docs/deploy/altscreen-mhi2q.md#L196-L214) distinguishes the root instrument cluster URI from the map-only variant. The authors report that layout can reserve space even with a hidden card. A request alone cannot establish that the phone removed its cue.
- [Maneuver rendering](https://github.com/kamgurgul/mib2q-carplay/blob/e6aaee55d52d8cad82c908d02e59c7140fd85d39/docs/cluster/maneuver-renderer.md#L81-L93) follows the visible crop. [Native arrow trials](https://github.com/kamgurgul/mib2q-carplay/blob/e6aaee55d52d8cad82c908d02e59c7140fd85d39/docs/cluster/native-arrows.md#L25-L39) left an empty reserved region on tested cars. Check for both the arrow and its reserved space.
- [Display ownership](https://github.com/kamgurgul/mib2q-carplay/blob/e6aaee55d52d8cad82c908d02e59c7140fd85d39/docs/cluster/display-contexts.md#L64-L106) is serialized. Audi context numbers, display sizes and transition timings have no established BMW equivalents.

The 036 BMW sample contains both maps:/car/instrumentcluster and maps:/car/instrumentcluster/map plus ShowUI, view-area availability and safe-area configuration labels. The 030 sample contains the root URI and ICSafeAreaProvider. Neither sample establishes the active URI, the meaning of each view on BMW, or which component owns the arrow. The view-area labels could also concern the primary display.

For matched recordings, hold the maneuver and phone app constant. Compare observed URI, phone cue and ETA, reserved margins, actual cluster crop, BMW arrow and right widget across transitions. Repeat separately for Apple Maps, Google Maps and Waze. A changed URI with identical frames is inconclusive. A clear map with a separate surviving arrow is evidence for independent layers. Retain the sourceCue and stockCue checks regardless of the requested URI.

In the host adapter, call changeView(currentToken) when the crop changes and keep its returned token with work for that view. It withdraws the previous frame. Call confirmView(newToken) only once the visible crop is observed. Supply the intersection of the physical safe area and observed crop in map coordinates as safeArea. Old confirmations, expired timers and frames captured before confirmation cannot restore the old overlay. If the cue no longer fits, keep the map alone. The fixed position avoids a moving arrow crossing the route or sensor during a transition.

## Alternate display signals in 030 and 036

Both executables contain alternate display streaming, safe area and keyframe references. The 030 sample includes a video parameter call referencing safeAreaResolution. The 036 sample references a DisplayAreaProvider and contains the following additional AlternateDisplays method names in its readable diagnostics.

| 036 observation | Controlled comparison for an authorized recording |
|---|---|
| onStatusHUDChanged, handleSuggestUiUrls, setShowUiUrl | Hold phone, app, route and cluster view constant. Compare HUD active and inactive. Record the observed URI, maneuver position and whether a card remains in the phone image. |
| resizeStream, onStreamCommandChanged | Compare the decoded image size, active crop and visual margins before and after the same display change. A crop can change without a resolution change. |
| onKeyFrameTimeout, handleDecoderError, recoverProjectionBridge | Compare the last complete frame and first valid recovered frame against the time at which stale guidance disappears. |

These observations do not establish call order, a HUD-to-URI dependency, selectable map-only mode, or availability through OAP. The absence of a particular diagnostic in 030 cannot exclude the corresponding behavior.

## Dashboard demo

Run `make demo` to export nine deterministic checkpoints to `build/demo.json`. The output contains one synthetic PNG data URI, deduplicated SVG layers and a scene list. Replace the @FRAME@ placeholder with the URI in the indexed SVG. An empty layer means immediate withdrawal. For a trusted alternative 1088 × 480 PNG matching the fixture, run `node tools/demo.js path/to/frame.png`.

The local comparison model places these layers at the simulated map origin. Only the map and its optional cue are application output. The surrounding instruments, right panel and assistance graphics are model inputs. The timing between checkpoints is for review. The script advances an injected clock, so playback duration does not measure decoder latency. No BMW assets are required to run the export.

Design checks keep the speed and route constant during the comparison, avoid a second arrow while ownership is unknown, and omit unverified arrival estimates. Inspect the change from media to list, the immediate handover to assistance and the return after a fresh frame. The clearance case changes only the confirmed usable rectangle. It does not simulate physical resizing of the phone image.

## Distinguishing three display sources

Offline comparison of PSdZData Full 4.62.12, MGU 000056E5, found these labels across the source and diagnostic records in both samples. The table pairs names by meaning. It does not assert a runtime binding.

| Source label | Format label |
|---|---|
| AVB_MGU_CarPlay_Kombi | CF_H264_CarPlay_Kombi |
| AVB_MGU_MapViewer_Kombi | CF_H264_MapView_Kombi |
| AVB_MGU_JunctionView_Kombi | CF_H264_JunctionView_Kombi |

The raw protobuf decode of AVBSourceSinkMGU.bin differed in one header field. The logInfo.bin descriptions include unmanaged dummy entries and transport labels that vary between versions, including reuse across formats. Without a verified schema or live correlation, neither a label nor an H.264 picture proves a particular source is active or available to Dashboard. The [bench](BENCH.md#replay-with-independent-display-observations) therefore requires independent track and visibility observations.

| Software sample | SHA-256 of logInfo.bin |
|---|---|
| 030_016_002 | 4c4edd37dbe8c6e9093ffe031a727ead80c61bf483ccff795e8035f24129a684 |
| 036_010_004 | 5d2e0b03791275a64e2dff41505e59a9f2543bf6b3605ac97aec1747cdfb0269 |

## Source frame versus window coordinates

The [Apple CarPlay Developer Guide](https://developer.apple.com/download/files/CarPlay-Developer-Guide.pdf) describes configuring cluster geometry in CarPlay Simulator and rendering the navigation app's map in the supplied cluster window. The [system integration session](https://developer.apple.com/videos/play/wwdc2023/10150/) covers vehicle-side navigation UI streams. Neither establishes that the Dashboard OAP app can resize a phone stream, edit Apple Maps labels or obtain another navigation app's window.

The 036_010_004 display records in 000056E8 use a consistent source-frame interpretation. Subtract the view origin from the safe origin to express the same rectangle in local coordinates. Interpreting the raw offsets as local contradicts containment in all four offset views.

| Profile | Local safe area (x, y, width, height) | Overflow if raw offsets were local (right, bottom) |
| --- | --- | --- |
| AZV High | 514, 192, 612, 526 | 0, 0 |
| AZV Mid | 708, 153, 504, 456 | 0, 0 |
| Road without CCM | 466, 44, 612, 526 | 0, 74 |
| Road with CCM | 466, 188, 612, 382 | 0, 74 |
| Sport without CCM | 30, 0, 610, 526 | 2, 204 |
| Sport with CCM | 30, 132, 610, 394 | 2, 204 |

Run `make layout-audit MGU_DIR="$MGU_DIR"` to reproduce the measurements in `build/mgu-layouts.json`. Both 036 configurations name root and map suggestion URLs. Their presence does not establish a selected URL. Raw physical sizes are 234 × 110 for High and M, and 244 × 91 for Mid. No physical unit or calibrated screen transform is assumed.

### Offline controls and a real observation

1. Run `make simulator-profiles probe` with the local Apple tools. The six Frame YAML files under build/simulator preserve the source frame, view and safe origins. Four additional View files use the view dimensions and a zero origin. The installed template lacks a physical size field on its alternate panel. The files retain the template's map URL. They are local pixel geometry experiments. Loading them in a live session remains unverified.
2. In an entitled navigation app, collect DashboardCapabilities after layout. Supply one dictionary serialized as JSON to `node tools/window_geometry.js < observation.json`. The comparison subtracts the window bounds origin in UIKit points, multiplies by screen scale and checks all six numbers against the stored rectangles with a half-pixel tolerance per component.
3. Missing windows and malformed geometry yield unknown. No agreement yields unmatched. A compatible result lists every matching frame or view hypothesis. Even an exact match cannot establish the transform to the physical panel, identify the vehicle, or authorize presentation. Never feed this result into the display policy.

The automated tests use synthetic observations at three scales and also round-trip all ten generated YAML geometries through the JSON comparator. The Objective-C probe is syntax-checked only.

## Paired iPhone observations

First live baseline on the development Mac, with a physical iPhone over USB. Widescreen Navigation showed an inactive Navigation inspector and an accessible Route Sharing inspector with no route points. Switching to Standard Instrument Cluster required reconnecting the simulated session. Once connected, its separate 640 × 480 window reported no cluster content without an active route, including after opening Maps on the main display. The Route Sharing toolbar item was disabled for that configuration. These observations describe the simulator only.

The installed Standard and Widescreen presets each have a matched Navigation and Instrument Cluster pair. Within either pair, the only differing top-level fields were name and carpConfig. The Navigation preset sets carpIdentifier to Navigation. Both use the same map URL. The URL alone cannot predict Route Sharing availability. The profile generator checks the paired inputs. It does not enable sharing or grant access to data.

### Live content selection with Apple Maps guidance

The initial empty cluster was inconclusive. The cluster toolbar's Content control was set to None. Even with active maneuver data the window remained empty until a content mode was selected. In the 640 × 480 Standard Instrument Cluster session the following modes were observed with the same route.

| Content | Observed on the second display | Dashboard policy for a confirmed sample |
| --- | --- | --- |
| None | Empty cluster | Withdraw |
| Instruction Card | Direction and instruction without map | Withdraw the Dashboard surface |
| Map | Route line and position marker without the turn card | Require independent evidence before adding a turn |
| Navigation App | Map with a maneuver in the upper left | Suppress the Dashboard turn |

The Navigation inspector reported a maneuver list and fields for current guidance, distance, ETA and lane visibility. After returning to Widescreen Navigation, the Map view changed among 1920 × 720, 800 × 480 and 1024 × 600. Navigation App also showed an integrated turn at 1024 × 600. Enabling ETA in Map added a lower overlay and disabling it removed the overlay. The Route Sharing inspector reported no route points on two checks during active guidance. The cause was not established. No pairing reset was attempted.

These are visible results on a paired phone and Apple simulator. The window dimensions describe selected view areas. The experiment did not inspect encoded frame dimensions, identify a transport command, prove a URI-to-mode mapping, or establish which controls BMW exposes. No live location, destination, route points or screenshots are included.

In Widescreen Navigation the inspector identified Maps and reported Visible in App true, Lane Guidance Visible false and Source Supports Route Guidance true while Map had no maneuver card. Visible in App cannot be used as evidence of a cue in the cluster image. Compass and Speed Limit toggles accepted both values, but their visual effect was inconclusive in this stationary sample. All three options were returned to off.

### Free drive on the same connection

After the driver ended guidance, Navigation reported no active navigation and Route Sharing showed an inactive route. Widescreen Navigation remained connected. The 1920 × 720 Map view still displayed roads and a position dot without the highlighted route. Navigation App also displayed a map without a turn. Instruction Card showed category suggestions in this sample. Setting None cleared the display. Selecting Map again restored the map without a new route.

With Automaker UI on the main screen the second display still showed the map and responded to a view change to 800 × 480 and back to 1920 × 720. The main screen was restored to CarPlay. This establishes that a visible main CarPlay map and active guidance were both unnecessary for this simulator configuration. Whether BMW requests and retains that stream in free drive is unresolved. The result does not grant Dashboard access to the stream.

## Selecting the alternate display on MGU

The 000056E8 CarPlay executables contain diagnostic expressions for GetDisplaySource, ShowUI, StopUI and ForceKeyframe. In **both** builds, each operation appears with alternateDisplayUuid() in the same string. There is also a generic GetDisplaySource expression. A source name alone cannot identify the target. These are static observations, with no evidence of a live call or of access from Dashboard.

| Diagnostic evidence | 030_016_002 | 036_010_004 |
|---|---|---|
| ShowUI URL expression for the alternate display | alternateDisplayUrl() | mShowUiUrl |
| Input to video parameter creation | safeAreaResolution | displayAreaProvider |
| DisplayAreaProvider right-hand-drive configuration marker | Absent | Present |
| SHOW_UI_OPTIONS key in program | Absent | Present |

036 has a separate selector for the display and a URL for the content. The CarPlayManager proxy in the 036_010_004 catalogue exposes requestProjectedScreen(url) and configureScreen(widthPixels, heightPixels). Neither signature carries a separate display selector. Both bundled CDC versions list those methods in their generated definition, accounting for the only literal occurrence of each name per package. The six JS packages contain none of alternateDisplayUuid, GetDisplaySource, instrumentcluster/map or showETA. A URL may still have routing semantics. No observed OAP call establishes that it targets the cluster.

### Geometry and overlay implications

In 036 both carplay.conf and carplay_bmw_m.conf specify showCompass=user, showETA=yes, showSpeedLimit=no and DRAW_UI_OUTSIDE_SAFE_AREA=false. Their view rectangles differ. These settings cannot establish the URL sent, what the phone honors or where the panel crops the image. Right-hand-drive handling is another reason to confirm the visible rectangle. Do not infer a mirror transform.

In the earlier paired iPhone observation, ETA added a bottom overlay even in Map. A map-only URI therefore cannot by itself establish an unobstructed lower region. Compare a stock recording against the phone view with particular attention to ETA, the turn card and the BMW widget independently. A change in one does not prove a change in the others.

**Integration decision.** Treat a verified alternate display identity and observed content as separate requirements. Keep Dashboard off the display until both the output grant and actual visible region are established. The evidence favors checking native presentation first. It gives no reason to switch the main screen or assume a second decoder is required.

Reproduce with the [catalogue checks](SCENE.md#which-component-handles-projected-video) and the two verified 000056E8 files.

```sh
make layout-audit MGU_DIR="$MGU_DIR"
python3 test/check_display_options.py "$MGU_DIR"
```

## Separating a route stop from a display stop

The 030 and 036 programs both contain RouteGuidanceService start and stop update signatures, a separate AlternateDisplays stopStream signature and capability diagnostics for the phone and cluster variant. In 036 the alternate display diagnostics also mention native guidance, closure in a NATIVE graphical context, decoder and keyframe timeouts, and disabling alternate displays after failed recovery. These exact markers are checked by test/check_display_options.py. Their absence in 030 gives no guarantee of different behavior.

The native context diagnostic does not establish that pressing Home always triggers it. A useful comparison holds the phone route active across a main-screen change, then ends the route with the main screen held fixed. Record the center image separately at each transition. A vanished arrow with a remaining map differs from loss of the complete image. A delayed loss alone cannot diagnose a decoder timeout.

The G4.1 exports independently name Both, Map and Timeline in the middle navigation branch. The map branch has variants with and without a timeline. Separate assistance and timeline locks, junction lock and right content events occur in the same exports. These are names of possible states. They do not prove that Both takes CarPlay pixels or that a third-party application can select any state.

| Layer | Evidence to compare | Dashboard boundary |
|---|---|---|
| Phone | Map, integrated turn and ETA vary in the paired Apple test | Treat cues already baked into video as part of the picture |
| MGU | Alternate display identity, URL, video area and recovery diagnostics | Confirm actual content and visible crop independently |
| KOMBI | Map mask, timeline, lanes, assistance and right panel branches | Preserve the stock layout until observed ownership is available |

The five-field status action supplies no decoder status, actual context, display grant or widget identity. Keep these questions open when interpreting its output.
