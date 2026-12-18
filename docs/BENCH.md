# Dashboard bench report

## Scope and evidence

Host measurements use an arm64 Mac, Node 25 and FFmpeg software decoding. The staged application targets iDrive 7. The test unpacked its source archive in a temporary directory, ran the packaged display and controller modules, checked the output of each frame and removed that directory. The RHMI lifecycle used a simulated SDK. No head unit was connected.

| Input | Evidence | Unresolved |
|---|---|---|
| MGU 000056E8 030_016_002 and 036_010_004 | Both have alternate-display checks for the instrument variant, head unit and phone. The newer sample includes a map-specific URI and native guidance stop diagnostics. | Actual vehicle versions, negotiated URI, whether the phone draws a cue and how the HUD affects the choice |
| G4.1 00005C57 and 00005C58 160_002_002 | Map and timeline combinations, timeline lock, separate assistance proxy and extended/reduced lane guidance names | Runtime ownership, whether the arrow is in the timeline, coexistence of map and assistance, transition timing |
| Right panel | Widget, speech, list and message nodes share a parent. Size and opacity labels exist. | Text reflow, independent positioning and access through OAP |
| Public startup recording | Two RTP sources and four identical decoded pictures | Visible map, screen identity, vehicle configuration and synchronized display state |

The static comparison is documented in [CarPlay](CARPLAY.md). An I-step range or another vehicle's SVT cannot identify the installed software on this vehicle.

## Host commands

Use Node 20 or later for host tools, Python 3, FFmpeg with libx264 and libx265 and the dependencies in the README. Set the FFMPEG environment variable for a custom binary. Run from the repository root.

```sh
make endurance
node tools/bench.js h264 build/sample.h264 build/timeline.json build/review
```

The output path must be new. A successful run writes report.json and an indexed SVG for each visible layer. A hidden layer has no file. Discard the directory if the command fails. Use trusted recordings only. The tool expects H.264 or HEVC Annex B with exactly one JSON record per decoded picture in presentation order. Each record requires a strictly increasing positive integer at in simulated milliseconds and a state object matching the [snapshot contract](DASHBOARD.md). Optional event values are resize, confirmed and reconnect. The virtual clock expires a frame after 200 ms. Presentation time is supplied by the test. This does not measure source freshness on a car.

The eight-frame test cycles through guidance, an existing phone cue, assistance, a pending view change, confirmation, a locked slot after a gap, reconnection and BMW guidance. Invalid sequence lengths and repeated timestamps fail. The endurance run repeats the cycle 30 times per codec. It exercises state changes on a fixed clip, with separate loss tests in test/video.py.

| Codec | Frames | Layer clears | Wall time | Node CPU time | Node peak RSS | Composition p95 |
|---|---:|---:|---:|---:|---:|---:|
| H.264 | 240 | 90 | 5.30 s | 138 ms | 69,088 KiB | 0.275 ms |
| HEVC | 240 | 90 | 9.18 s | 172 ms | 74,080 KiB | 0.330 ms |

One run on the development Mac. Wall time includes decoder startup, decoding, PNG transfer and SVG file writes. CPU and memory exclude the FFmpeg child. Composition measures the synchronous display update only. These numbers cannot predict end-to-end delay, memory or sustained throughput on MGU.

## Independent recording check

A [public test fixture](https://github.com/robertnisipeanu/idrive-apps/blob/f726a238ff0fd5933f6be4c9b9d73b533b4a7c73/native/waze-on-cluster/test/data/stream15_start.rtp) was inspected as data only. It is not bundled. Run `make reference CAPTURE=/path/to/stream15_start.rtp` to validate the pinned Git blob with the local receiver and FFmpeg.

The file contains ten datagrams with little-endian 32-bit lengths. It begins mid-fragment, switches source and marks SPS and PPS packets. The optional --le32-timestamps profile groups by timestamp and omits the unconfirmed final group. Exit 2 means withdraw. Only the diagnostic verifies previously completed groups. All four 1920 × 900 pictures were uniformly dark and had identical decoded hashes. They establish neither a cluster resolution nor an acceptable map crop. Never stretch these frames to the 1088 × 480 model.

## Physical bench acceptance

1. Record the vehicle-specific MGU and cluster software identifiers and hardware variant from an authorized inventory. Compare them with the evidence table. Mark unmatched combinations unverified.
2. Check SDK linkage, entry activation, settings, shutdown and teardown on an isolated bench. [MGU Store](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md) and the [iDrive kit](https://github.com/cauliflowermossgrape/idrive7-apps) describe a separately supplied BMW SDK. The archive here contains source only.
3. Match a timestamped video track with independent view, cue and assistance observations. Confirm resolution, safe area and sensor placement at every crop. Include changes to HUD, phone navigation, lane guidance, native navigation, warnings and calls.
4. Measure capture-to-display latency, dropped frames, process and decoder memory, thermal stability and time to clear on loss. Confirm no stale cues after switching views, source or app.
5. Verify the stock scene after shutdown, power cycle, removal and interrupted startup. No installer or vehicle rollback has been validated. Keep the hardware release blocked until those results exist.

## Apple simulation inputs

On a Mac with the CarPlay Simulator app in Applications, run `make simulator-profiles`. The generator reads the two installed instrument cluster examples and produces local YAML inputs under build/simulator. The examples on the test Mac use the map URI. The generated inputs keep the primary display unchanged and use the proposed 1088 × 480 alternate surface.

| Input | Variable | Expected Dashboard result with all other fixture checks satisfied |
|---|---|---|
| Root | Base instrument cluster URI, 40 px top exclusion | Until phone cue presence is observed, keep map only |
| Map | Map URI, same exclusion | Only add a cue after confirming no embedded or stock cue |
| Inset | Map URI, 64 px exclusion | No added cue because the 16 px clearance cannot fit |

The generator verifies structural round trips. No profile was installed, accepted by a running simulator or validated on an iPhone. The local device service was unavailable. [Apple's testing guide](https://developer.apple.com/documentation/carplay/testing-your-app-in-carplay-simulator) describes the connected iPhone workflow. A successful lab session would still leave BMW-specific negotiation unverified.

## Design review

The same local comparison model offers Map + ACC in Smart right. It frames the map to the left of the assistance corridor and keeps the vehicle, steering and gap graphics at their original illustrative size. The first pass cut street labels at the edge, so the narrow synthetic map now omits those labels. The compact media widget uses brighter time text, and the trip widget groups the distance and unit. This is a layout proposal. The packaged app still withdraws during full assistance.

The mockup passed 50,778 rendering checks, 5,832 panel states and 1,404 additional split-view combinations. Pixel checks on 27 split views found no overlap between the masked route panel and the assistance, guidance or widget groups. These checks cover selected simulated masks and do not establish legibility in a vehicle. No original font metrics or BMW animation timing were established.

## Review follow-up

Native RTP tests include switching sources inside a fragment, a source restart with 500 subsequent frames, rejection of unrelated payload types and recovery from a large sequence jump within one source. The receiver uses the dropout and misorder thresholds and restart confirmation in [RFC 3550 Appendix A.1](https://www.rfc-editor.org/rfc/rfc3550.html#appendix-A.1). Reordered packets are discarded. A new source epoch also resets the replay decoder's eligibility gate. The default type is 96. A caller must supply the negotiated dynamic type. The replay file tool takes that type from the first datagram of each explicitly selected track.

The receiver counts accepted SSRC changes separately from same-source sequence restarts. Replay reports ssrc_changes across its per-track receiver instances. The first source counts as zero. A switch back counts again. Interleaved sources can interrupt the current frame. The count alone cannot identify retransmissions.

Run `make typography` with Pillow and Fontconfig installed. The bench uses a process-local Fontconfig configuration and checks the paths of both packaged Liberation Sans faces. It verifies the generated advance table and measures 328 regular label cases with and without lanes plus the bold distance. Regenerate the table with `python3 tools/metrics.py > apps/foxdalas_dashboard/src/metrics.js` after a font change. The 23 px table rounds individual advances up and reserves 32 px for unlisted characters. Complex scripts and loading the faces on BMW hardware remain unverified.

The local CarPlay Simulator process was confirmed running separately. The development command session could compile against the iOS SDK but could not contact CoreDevice or CoreSimulator. A second session could enumerate paired devices but observed no USB iPhone. No CarPlay display session was confirmed.

## Software inventory

Run `python3 tools/inventory.py software-header.xml --fields exported-names.txt` against a single local SWFL header and a text export with one full field path per line. The tool requires exact identifiers, separates the two display service generations and rejects conflicting headers. Both MGU reference files matched all five selected fields for their respective generation. The 00005C57 and 00005C58 headers matched the cluster reference version. A match proves only that the supplied files contain those names. The tool never marks the vehicle verified.

## Local OAP compatibility check

Ten additional 036_010_004 images matched their archive CRCs. The Application Telematics image 000056EE (CRC32 15BFD5FD) contained six preinstalled app archives. Static inspection identified three apps declaring oap-sdk 24.10.2, including x_call 4.25.3. Other manifests declared 26.23.1, 50.23.1 and 50.24.2. Firmware version alone cannot select the runner. The inspected archives contained bundled modules without a standalone OnlineApp.js file. No BMW JavaScript was executed or included in Dashboard.

The 24.10.2 bundle exports the OnlineApp constructor directly. It exposes appStatusProxyReady, entryPointExecute with UUID first, initialized and shutdown. Its RHMI lookup includes containers and converts their keys to numbers. The raw mapEntryState call accepts an entry UUID and either a number or an object exposing getId(). Passing the state name as the second argument would fail. Dashboard passes the DashboardHome component itself so a runner can resolve its ID even if it requires a component. The mock accepts both forms, rejects a state name and checks the resolved ID against the UI description. A shutdown listener takes responsibility for bundle cleanup. The test verifies a single release on repeated shutdown. Process termination remains up to the host and requires runner validation.

The evidence is in `swfl_000056ee.bin.036_010_004`, archive `/usr/lib/oap-mainapp/preinstalled_apps/x_call@4.25.3.tgz`, member `javascript/app.js` (SHA-256 `3c6c4543e06b5c1b3ce8e013426513c426d46485b50aa1ef9619658590499385`). Locations refer to the unformatted file with one-based lines and columns.

From the repository root, set SWFL_DIR to the local directory containing the reference image. The command checks the image digest, decompresses the zlib record wrapping the application archive in memory and reads only the manifest and script from that archive. It verifies the script digest and prints the argument selection expression. It writes no files and runs no application code. Other images are rejected before decompression.

```sh
python3 tools/check_rhmi.py "$SWFL_DIR/swfl_000056ee.bin.036_010_004"
```

| Module | Line | Column | Observation |
|---|---:|---:|---|
| 553 | 2055 | 3208 | OnlineApp identifies SDK 24.10.2 |
| 594 | 2367 | 7218 | RhmiApplication looks up a component by name |
| 594 | 2367 | 14062 | mapEntryState uses a number directly and calls getId on the other branch |
| 594 | 2367 | 14278 | The proxy receives the resolved remoteStateId |

This verifies argument handling in one SDK bundle. It does not establish that the head unit accepts an entry or grants access to the cluster.

The font BMWTA-LG.ttf appeared under updatescreen in 00005685. This does not identify a cluster font. The package inventory does not establish a display grant, signal subscription rights or a compatible installed runner.

## Replay with independent display observations

Run `make bench` to generate two synthetic traces and a local review in `build/observed-review.md`. To repeat one run in a new directory with FFmpeg on PATH, use

```sh
node tools/bench.js --observed h264 build/sample.h264 build/observed-h264.json build/checked
```

The strict switch rejects legacy arrays. A version 1 object contains `schema: 1`, the lowercase SHA-256 of the entire elementary video file in `sha256`, and one item in `frames` per decoded picture in presentation order. The digest catches accidental clip substitution. It cannot authenticate the observations, prove synchronization or identify the pixels. Only replay trusted local files. Discard partial runs without a final report.

- Each item has increasing positive `at` in monotonic milliseconds, a Dashboard `state` snapshot and a separate `evidence` object. See the generated JSON for a complete example.
- Evidence includes `observed` on the same clock, `epoch` starting at 1, `track` equal to `carplay-cluster`, `stockMap: false`, and independent positive `video`, `granted` and `visible` flags. Without `maneuver: true` only the map is eligible. The tool reads these claims from the trace. It has no connection to a vehicle.
- Optional `event` values reconnect and resize advance the epoch. A resize blocks output until confirmed. The observation must follow the previous accepted observation or withdrawal and cannot predate the current connection or confirmation. The 200 ms lifetime is a bench setting measured from observation time.
- Supply the expected `scene` and numeric `tag` independently of `slots`, a hex string containing one complete length-prefixed slot list. The [community slot model](https://github.com/robertnisipeanu/idrive-apps/blob/f726a238ff0fd5933f6be4c9b9d73b533b4a7c73/native/cluster-render/dcsm/DCSM.md#slots-one-shown-the-rest-parked) is a test profile. The bench requires a unique occupied mapping in 256, suppresses the extra cue for a mapped 259 or 261, and withdraws for mapped assistance in 273. Actual assignments require separate validation.
- In `report.json`, `slots` describes the decoded list, `reason` describes the evidence check and `output` records the final renderer decision. A mapped slot alone cannot establish visibility. Hidden means Dashboard contributes no layer. It says nothing about the underlying BMW screen.

For the optional turn card, the strict replay now also requires positive `evidence.guidanceActive` and `evidence.metadataAvailable`, plus `state.guidanceData` with a linked route and maneuver. The two flags are normalized bench inputs inspired by [stock field names](SCENE.md#projected-guidance-and-display-status). Their wire representation and accessibility remain unknown. Neither flag establishes video, permission or a specific turn.

Each guidance item must identify the source as `carplay`, match the connection epoch and carry an observation between the latest session boundary and the frame evidence timestamp. The session checks expiry, route revision, maneuver index and distance units. Invalid lane provenance removes the lane diagram independently. Missing or invalid guidance leaves an otherwise eligible map visible. A standalone preview turn cannot restore the arrow. Regenerate older test traces with `make bench` to include linked observations.

### Geometry in observation traces

If any frame supplies `evidence.streamConfig`, every cue requires a valid configuration in its own snapshot and `mapLocalPixels: true`. The latter is an independent confirmation of the coordinate system. The adapter only accepts the 1088 × 480 model. Both the category rectangle and the safe area must contain the entire padded cue. The area may be a rectangle or a simple polygon of 3 to 128 distinct vertices in either winding order, with no repeated closing point. The vertex limit is local to this implementation. Unknown transforms, invalid shapes and narrow notches entering the band suppress the cue. The independent physical clearance, route and visibility checks still apply. Legacy traces without stream geometry retain the explicit rectangular check.

The [catalogue comparison](SCENE.md#catalogue-and-package-comparison) documents the field shapes. The test assumes a normalized map-local category rectangle acts as a further restriction. Its actual meaning on the MGU remains unknown. No configuration automatically confirms a resize.

### Optional source crop evidence

The [geometry inspector](SIMULATOR.md#carplay-geometry) and strict replay share the 036 measurements. If any row includes evidence.sourceCrop, a card requires an independently confirmed crop on every applicable frame. A missing, mismatched or unsupported transform vetoes the card. Other display gates still apply. The diagram's proposed origin never becomes a recorded observation automatically.

Run make bench for synthetic examples in build/source-crop-h264.json and build/source-crop-hevc.json. Each sourceCrop specifies profile, frameWidth, frameHeight, x, y, width, height, scale, confirmed, epoch and observed. Only integer origins, exact source dimensions, scale 1, an unrotated 1088 × 480 view, matching epoch and observation time, and explicit confirmation are supported. The input clip already contains the map-sized frames. The test verifies declared geometry and cue output. It does not derive a crop from image pixels.

### Optional synchronized assistance observations

Run make bench to generate build/assistance-h264.json and build/assistance-hevc.json with matching reports. Evidence includes a normalized assistance snapshot with scene, assistViewStatus, epoch and observed. The last two values refer to the adapter's coherent observation, independent of the source clock. If any row includes assistance, missing, stale or conflicting assistance observations withdraw the layer. The only eligible combination in this model is a known cruise and following state without takeover, a hidden assistance view and DO_NOT_DISPLAY. All other ownership checks remain active.

The scene fields and current limitations are documented in [Assistance scene evidence](FEASIBILITY.md#assistance-scene-evidence). These samples are separate from the raw FASuS display trace and do not supply metric distances or control inputs.

For independent cluster timing tests, include `assistance.clusterSA` with the same adapter `epoch` and `observed` as its parent, boolean `visible` and `latency` of `Okay` or `Exceeded`. Once any frame includes this object, the whole trace requires it, including after a reconnect. Only an explicit hidden observation with okay timing passes this additional check. The names are local test inputs. No hardware threshold or automatic timeout recovery is assumed.

Compare the baseline observed trace with `build/cluster-delay-{h264,hevc}-report.json` after running `make bench`. Frame 3 loses its map even though the view is hidden and the scene requests no display. Frame 7 has fresh evidence and restores guidance. The intervening frames have independent vetoes.

### Middle display observations

Run `make bench` to generate `build/middle-{h264,hevc}.json` and matching reports. The adapter supplies a normalized `evidence.middle` object. When one frame contains it, every frame must supply a coherent sample matching the evidence epoch and observation time.

- Require owner `Navi`, SA visibility `sa` set to `Hidden`, latency `SceneNormal`, and explicit false values for `errorImage` and `junctionVisible`. Anything else withdraws the layer.
- Require both `timeline` and `lanes` to be `Hidden` before adding a turn. A visible or unknown cue leaves only the independently authorized map.
- Record `timelineMode` for comparison. In the example it stays at `ReducedView` while frame 0 has a stock cue, frame 3 has a latency warning, and frame 7 has room for Dashboard guidance.

These fields are synthetic observations defined by the bench. See [the resource findings](FEASIBILITY.md#what-reducedview-tells-us).

### Simultaneous slot assignments

For scene identifiers above the JSON safe integer range, supply a decimal string without leading zeroes, up to 18446744073709551615. The reader rejects unsafe numeric values. Scene zero is invalid as the expected map identity.

Run `make bench` and open `build/observed-review.md`. At 80 ms the synthetic sample assigns the expected map to the background and assistance to the foreground. Both codecs must withdraw Dashboard. The JSON reports retain `mapping` even when another check rejects a frame.

- `map` and `assistance` summarize eligible slot rows as foreground, background, both or none. Both means two mapping statuses within the same slot. A malformed record yields a null mapping.
- `occupiedMatches` counts occupied map entries matching the expected scene and tag. `mapCheck` retains the map and cue verdict before the assistance veto.
- A mapping is a property of the supplied list. Check timestamps, session identity and independent optical observations before interpreting it. The fixture provides no vehicle evidence.

### Widget identity and visible content

Use Python 3 and `protoc` with the verified local images. Set HMI_IMAGE to the path of `swfl_000056a7.bin.001_034_044`, MGU_DIR to the directory containing both 000056E8 builds and RESOURCE_DIR to the G4.1 export directory.

```sh
make widget-audit HMI_IMAGE="$HMI_IMAGE" MGU_DIR="$MGU_DIR" RESOURCE_DIR="$RESOURCE_DIR"
python3 test/widget_observations.py
```

The audit checks `build/widget-templates.json`, `build/mgu-layouts.json` and `build/cluster-states.json`. It uses the legacy template records only for structural comparisons. No private image is needed to run the synthetic observation test.

Run `python3 tools/widget_observations.py trace.json` on normalized, independently synchronized observations. This example uses invented identifiers.

```json
{
  "software": "036_010_004",
  "samples": [
    {
      "at": 100, "epoch": 1,
      "widget": {"at": 100, "epoch": 1, "AppletID": 1, "StateID": 2},
      "visual": {"at": 100, "epoch": 1, "AppletID": 1, "StateID": 2},
      "occupant": "widget", "label": "media"
    },
    {
      "at": 200, "epoch": 1,
      "widget": {"at": 200, "epoch": 1, "AppletID": 1, "StateID": 2},
      "visual": {"at": 200, "epoch": 1, "AppletID": 1, "StateID": 3},
      "occupant": "call"
    }
  ]
}
```

Use a strictly increasing host time in milliseconds and a new positive epoch on reconnect. Supply the selected pair from currentICWidget and the visual pair from currentICGraphicalContext.VisualContext. Annotate occupant independently as widget, call, list, message or blank. Record a consistent content category for each visible widget. Do not copy previous readings into gaps.

The report groups samples by epoch and both signed identifiers. It counts missing or conflicting contexts and records interruptions and distinct visible labels. Multiple labels challenge a one-to-one interpretation. A match never grants visibility, permission or a target container. The tool has no connection to the renderer or the vehicle.

### Widget content and display preferences

Run the offline comparison with the same HMI image and cluster directory as the widget identity audit. MGU_DIR must also contain the 000056E5 images for 030_016_002 and 036_010_004. IMAGE points to the 036_010_004 000056EE catalogue image, and PREFERENCES_IMAGE points to 000056EC from the same software version.

```sh
make widget-content HMI_IMAGE="$HMI_IMAGE" MGU_DIR="$MGU_DIR" RESOURCE_DIR="$RESOURCE_DIR" \
  IMAGE="$IMAGE" PREFERENCES_IMAGE="$PREFERENCES_IMAGE"
```

Check the properties in `build/widget-templates.json`, the media structure in `build/oap-audit.json` under widgetContracts, the schema in `build/widget-preferences.json` and the selected AVB labels in `build/cluster-sources.json`. These reports describe independent observations. The checks do not join identifiers across builds or export graphics. See [the evidence and limits](FEASIBILITY.md#where-does-media-widget-content-come-from).

### Widget offset survey

Run the widget-content command above for the decoded mappings and SDK checks. For the independent literal survey, place the 19 files listed in `tools/widget_samples.json` across the parent directories of HMI_IMAGE and IMAGE and the directory MGU_DIR. Each filename must resolve to one file with the recorded SHA-256 digest.

```sh
make widget-survey HMI_IMAGE="$HMI_IMAGE" MGU_DIR="$MGU_DIR" IMAGE="$IMAGE"
```

The report in `build/widget-survey.json` counts records containing each ASCII string in a path or directly inflated payload. It skips nested archive decoding and numeric references. The 406-record legacy control must match all six search strings. Four 030_016_002 images (1,837 records) and fourteen 036_010_004 images (4,868 records) have zero matches. Neither later set includes 000056A7.

The simulator checks declared container and component property names against the pinned 24.10.2 profile in `tools/rhmi_properties.json`. The package check also compares XML identifiers and values with JSON. These checks do not model runtime permissions, component-specific restrictions or the vehicle's installed SDK. See [the SDK comparison](FEASIBILITY.md#can-dashboard-move-a-stock-widget-through-rhmi-setproperty).

### Panel and media comparison

The offline slot report records panel (515) and media (512) as separate entries in mapping, using the same plane labels as map and assistance. These are candidate assignments from the [community renderer](RESEARCH.md#what-the-reference-implementation-establishes-for-dashboard). A missing or background mapping cannot establish what the driver saw. Compare the same widget before, during and after a panel transition with synchronized optical evidence. A change of widget, an incoming call or a missing sample makes attribution uncertain. The report never requests a layer.

When a trace includes clusterContent, the reviewer requires it throughout the trace, including after reconnects. A missing sample produces cluster-content and withdraws output. A new complete sample can restore eligibility. Legacy traces without this field retain their original semantics.

## Native GPU replay on macOS

Run `make metal-test` on a Mac with Metal, the macOS SDK, FFmpeg, librsvg, Node and Python with Pillow. The optional target builds a local Objective-C++ executable. No Apple framework or test executable is added to the OAP package.

1. The generator creates 20 guided frames and one stationary free-drive frame at 5 fps for each codec. The raw HEVC fixture disables B-frames to avoid ambiguous presentation timing when remuxing an elementary stream. The separate H.264 RTP fixture goes through the native depacketizer. FFmpeg remuxes each compressed stream into a local movie without re-encoding.
2. AVFoundation decodes into BGRA pixel buffers. Core Video exposes them as Metal textures. The probe does not determine whether decoding uses a dedicated hardware unit. The input and output frame counts must match. Relative presentation timestamps must match the test timeline to the nearest millisecond. Capture age is a separate synthetic input. These fixture timestamps do not measure transport latency.
3. The application generates two maneuver textures once, before playback. The existing native selectLayers function checks ownership, epoch, age, assistance, guidance and clearance. A Metal compute pass renders either transparent pixels, the unchanged map, or the map with a separate straight-alpha maneuver texture. The test isolates compositing and excludes browser-specific decoration and brightness.
4. Synchronous readback permits a per-pixel comparison with Pillow using the same decoded source. Alpha must match exactly. RGB can differ by one level for a blend and must otherwise match exactly. The test rejects malformed rows, duplicate times, shifted times, missing frames and excess frames. Discard all output from any failed run.
5. The generated review contains only the synthetic HEVC cases. It is published after all three paths pass. The local MP4 slows playback to two frames per second and flattens transparency to black. Inspect the lossless frames in the simulator for transparency.

The test submits a new state at each decision point. It does not implement a continuously running display service, a wall-clock watchdog, live CarPlay capture or a vehicle GPU backend. The Metal code is specific to the Mac. The presentation policy remains portable C++.

## Private OAP link check

The [Store build contract](https://github.com/robertnisipeanu/mgu-store/blob/5b6de4dc96ea51f6e6898bab046284d0e3b05aec/docs/PUBLISHING.md#3-repo-tree) distinguishes repository sources from flat OAP packages. The [linker](https://github.com/robertnisipeanu/mgu-store/blob/5b6de4dc96ea51f6e6898bab046284d0e3b05aec/tools/oap_link.js) supplies the SDK closure and an entry point. The [packer](https://github.com/robertnisipeanu/mgu-store/blob/5b6de4dc96ea51f6e6898bab046284d0e3b05aec/tools/oap_pack.js) enumerates package.json files. Omitting that list caused packaging to fail after successful linking. It now includes javascript, both manifests for access and permissions, RHMI resources, config, fonts and package metadata.

Use a trusted local checkout at the linked revision, Python with tarfile data filtering, a current host Node and an isolated Node 8.16.2 executable for compatibility checks. The command accepts the verified offline 000056EE 036_010_004 file. No head unit connection is used.

```sh
make oap-link OAP_IMAGE="$SWFL_DIR/swfl_000056ee.bin.036_010_004" MGU_STORE="$STORE_CHECKOUT" NODE8="$NODE8_BIN"
```

The build pins the two external scripts by SHA-256. It tests all three local donors declaring SDK 24.10.2 independently. Both profiles linked against x_call 4.25.3 and ts_diagnostic_service 4.20.2. The ts_battery_guard 4.22.1 bundle did not resolve the required OnlineApp import. A matching SDK version alone is insufficient.

The retained packages in build/oap use x_call. Each has 556 linked modules, a donor runner, runnerConfig.json and an app bundle. The linker adds the Certification wildcard to the manifest. The verifier checks the other declarations and original resource bytes. The manual profile still requests only five navigation fields for reading. Keep linked packages local because they include BMW software. Only sources and tests are published. The fixed build timestamp enables repeatable comparisons.

Node 8.16.2 syntax-checks the runner and full bundle. The smoke test checks the entry ID and module dependencies against the linked output, runs the matched Dashboard source modules and substitutes SDK objects. It exercises RHMI startup, the manual button and shutdown. It never executes the BMW runner or service code. The resulting evidence covers packaging and the app-side lifecycle only. The runner, authorizations, native modules, resource rendering and cleanup on a real unit remain untested.
