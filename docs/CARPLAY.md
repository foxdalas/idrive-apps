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
