# Dashboard 0.1.0

## Components

The root manifest follows the [MGU Store source tree contract](https://github.com/robertnisipeanu/mgu-store/blob/main/docs/PUBLISHING.md#source-packages-mgu-appjson). The staged app uses an ID7 RHMI description and a single entry point. The loader must supply its own compatible OAP runner and SDK. The SDK version in the staged metadata is a compatibility target. No BMW software is redistributed.

The RHMI controller holds session-only settings for maneuver visibility, card layout and brightness, cycles sample maneuvers and checks cue generation and fallback. The page has no vehicle controls. The bundled 24.10.2 export and entry mapping were checked statically (see [bench report](BENCH.md)). Launcher behavior, permissions and layout remain unverified on hardware. Host tests use a mock, including early entry activation and shutdown.

The C++ receiver, codec and display policy remain independent host-tested components. The package does not include host executables. The JavaScript compositor uses the conservative Stock policy. Tests compare 128 input combinations across all three legacy preferences with the native implementation. All preferences yield to assistance.

## Display boundary

The design uses a single 1088 × 480 area. Separate PHEV and combustion resource geometry gave matching local vertex spans for map (1088 × 480), junction (506 × 420) and assistance (704 × 480). These spans do not establish pixel placement or runtime access. The nominal maneuver bounds are x=314…774, y=58…154 in map coordinates. Gauge, widget, warning and ACC graphics are deliberately out of scope for this renderer.

**Guidance layout** switches between Detailed (460 × 96) and Compact (272 × 78). Compact keeps the arrow and distance, drops the road and lanes, and reduces the bounding area by 52%. It retains the same center, clearance and withdrawal rules. Both designs require a clear 492 × 128 region including margins. Neither fits the modeled side strips next to assistance. The layout belongs to Dashboard and is independent of the BMW ReducedView label.

The illustrative map, icon, paths and labels are original. No firmware textures or phone screenshots are bundled. The source package includes [Liberation Sans 2.1.5](https://github.com/liberationfonts/liberation-fonts/releases/tag/2.1.5) Regular and Bold with their SIL OFL 1.1 license in package/fonts. The bench selects these files through tools/fonts.conf. A vehicle renderer must load the packaged files explicitly. Validate text fallback, long names, international scripts, actual clipping and day/night contrast before choosing a vehicle renderer.

## Input and output

`Dashboard.compose(snapshot)` accepts a trusted local PNG Buffer plus a coherent set of booleans. It returns an SVG string in `svg` and a `guidance` flag, or null to withdraw. PNG validation checks the envelope and dimensions only. This snapshot compositor is not a real-time video codec.

| Input | Effect |
|---|---|
| fresh, mapLive | Both must be true. The caller owns timestamps and expiry. |
| slotLocked, bmwGuiding, assistView | All must explicitly be false. Missing data withdraws the layer. |
| phoneGuiding, turnFresh, bandClear | All must be true for a maneuver. The provider must confirm that the next bend and important labels lie outside the maneuver band. |
| safeArea | A confirmed unobstructed rectangle in map pixels with integer x, y, width and height. The provider must exclude the sensor housing. A missing, invalid or too-small rectangle suppresses the maneuver. |
| stockCue, sourceCue | Both must be false. A BMW cue, an arrow in the phone image or unknown ownership suppresses the added maneuver. |
| turn | kind is left, right, straight, exit or roundabout. meters is an integer from 0 to 999000. road is optional. Lanes can use the legacy right pattern or an ordered array of one to three entries with direction left, straight or right and a boolean recommended. Missing, ambiguous or oversized sets hide the entire lane diagram. |
| guidance, night | Optional host settings. Both default to true. |

The frame must be dropped on a timeout or interrupted source. The optional DisplaySession module schedules expiry with a supplied clock. The RHMI entry point has no live adapter. A live implementation requires a verified source of display state, a decoder, actual frame timing and an authorized display adapter. A finished map image alone cannot establish clear space for the cue. Do not infer availability from an empty-looking panel.

## Interface review

- A fixed maneuver band keeps direction and distance steady while the right panel changes.
- The example shows a 41 px distance, a 23 px road line and separate lane arrows. The secondary text is shortened before the lane region.
- The map fades at both sides. No warning colors or moving ornaments are added to the maneuver.
- The assisted-driving view takes the whole center. On withdrawal there is no replacement arrow in another slot.
- A clean host build verifies metadata consistency, input handling, SDK event order, the state matrix and the rendered exit fixture. Vehicle integration remains untested.

## Physical sensor clearance

The upper center of the cluster is occupied by hardware. The 1088 × 480 map mesh does not define the usable display area. The scene and HMI resource search did not establish exact sensor coordinates. CarPlay configuration labels for safe-area offsets and sizes are present, but no values for this vehicle were verified.

The offline fixture assumes a 1920 × 720 panel, map origin (416, 120), and a conservative exclusion from (720, 0) to (1200, 160) estimated from a parked photo. Excluding the entire first 40 map rows gives a single usable rectangle. The cue starts at map y=58, leaving 18 px below that estimate. These are simulation coordinates only.

For a real layout, intersect the mapped surface with the physical display and exclude any occlusions before supplying safeArea. Do not pass an enclosing rectangle that spans a cutout. The renderer requires 16 px of clearance on every side of the cue plus separate route clearance. If those checks fail it keeps the map without the extra cue. No sensor graphic is drawn into the map.

## Display adapter

The entry exports attach(sink, clock, lifetime). The host supplies a synchronous sink accepting a frame or null and the clock described in [CarPlay](CARPLAY.md). The returned Display accepts connect, changing, confirm, frame, disconnect and close. Associate each decoded image with its original connection token. Replace that token with the return value of changing when the view changes. Confirm only after observing the new view. An old callback cannot restore the cleared surface.

Both RHMI actions and the provider use the same Dashboard instance. Palette and guidance settings take effect on the next fresh frame. Replacing the provider or shutting down clears the layer. The production SDK binding for video input and display output remains unverified. No adapter is attached at startup.

## Joining navigation updates

Both 030 and 036 CarPlay samples name the active maneuver list, remaining distance to the next maneuver and its display units, subsequent road name, lane index, visibility, angle and highlighted angle. These diagnostics distinguish distance to the destination from distance to the next maneuver. They establish neither an app subscription nor the timing or numeric encoding on a particular vehicle.

DisplaySession accepts optional guidanceData inside a snapshot. This is a normalized adapter input. Each object carries a source string, a nonnegative route revision, observed and expires in monotonic milliseconds. The adapter must advance the revision on a reroute or navigation app change.

- route requires supported and active, plus next for the current maneuver index. Optional showLanes and currentLaneIndex authorize the linked lane group.
- maneuver requires a matching index, kind, remaining in whole metres and unit equal to m. The optional afterRoad is the maneuver label. laneIndex identifies a matching lane group.
- lanes requires matching index and forTurn. Supply normalized rows as above or currentLaneGuiding. The latter takes precedence even if invalid. It accepts a single row of up to three lanes with confirmed order and highlight meaning (orderConfirmed and highlightsConfirmed). Only unambiguous LEFT, RIGHT and STRAIGHT_ON arrows are drawn. A special lane, conflicting directions or incomplete highlight information removes the entire lane diagram. The synthetic example is generated by test/observed.js.

When guidanceData is supplied it takes precedence over a stale legacy turn in the same snapshot. A mismatched route suppresses the maneuver. A mismatched lane update suppresses the lane diagram. When only lanes expire, the distance and turn remain until their own deadline. A delayed timer skips all expired stages. If linked guidance expires between video frames, the host reverts to a map-only frame until a fresh update or the original map deadline. Freshness deadlines are supplied by the provider. No time in this contract was derived from BMW firmware.

## Font provenance

The [upstream TTF archive](https://github.com/liberationfonts/liberation-fonts/files/7261482/liberation-fonts-ttf-2.1.5.tar.gz) has SHA-256 `7191c669bf38899f73a2094ed00f7b800553364f90e2637010a69c0e268f25d0`. Both files report version 2.1.5 in name ID 5 and SIL Open Font License 1.1 in name ID 13. The archive's LICENSE is stored unchanged as LICENSE_LIBERATION. The package check pins all three file hashes. When updating, verify the embedded license fields against the new archive, update the hashes and regenerate the metrics before running `make typography package`.

## Observed input in the packaged application

The simulator now submits normalized inputs through the same Display object returned by the Dashboard entry point. The package checks the provider evidence itself. The host still supplies the clock, decoded samples and display sink. No vehicle service connection is implied.

1. Call connectObserved with a strictly increasing positive integer epoch. Keep its opaque token. The first accepted capture must be at or after the connection time on the same monotonic clock.
2. Call observe with the token, capture time, link and snapshot. The link needs the carplay-cluster track, a matching epoch and observation time, and an explicit clusterContent observation. The adapter must supply a coherent sample. A requested configuration is insufficient.
3. On loss of ownership, disconnect the active token. On resize, changing retires the observed connection. Start a higher epoch after independent confirmation of the new view. An old callback cannot clear the new connection.
4. Once a display enters observed mode, the legacy connect and frame methods cannot publish prevalidated snapshots on it. Close retires the display.

The separate native selector in the simulator derives cue eligibility from the synthetic inputs. This lets the browser detect disagreements with the package. Run make test for the deterministic clock checks and the combined trip. Run the [browser suite](SIMULATOR.md) against the local simulator for rendered output.
