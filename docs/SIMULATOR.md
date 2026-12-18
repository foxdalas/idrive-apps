# Dashboard simulator

Run `make simulator` from the repository root and open [Dashboard](http://127.0.0.1:8077/). Use Node.js 20 or later, a C++14 compiler, Python 3, Make, librsvg and FFmpeg with libx264 and libx265. No npm dependencies are required. Set `PORT` or `FFMPEG` to override the defaults. Stop with Ctrl+C.

The default view shows the application's 1088 × 480 map and cue surface. A private G4.1 comparison model can wrap it on the development Mac. That model is read from the ignored file `build/cluster.html` and is also available under **Compare layouts**. The project does not distribute BMW textures. Only use the trusted local comparison model because its script runs in the browser.

## Try a drive

1. **Play drive** runs 18 events. Choose an event or press Left or Right to take control. Full assistance and warnings withdraw the application surface. The optional split layout in the comparison model is a separate design study.
2. Select an iDrive row with Up, Down or the wheel over the list. Enter activates the focused row. Clicking also works. Choose **Guidance layout** to switch between Detailed and Compact. Change the sample, toggle guidance or brightness and run the RHMI self-test. Turning guidance off preserves the current layout. A new tab starts in Detailed.
3. Switch between H.264 and HEVC. The simulator generates a four-second loop from the synthetic map and predecodes 20 frames of each codec. **Pause video** repeats the current frame with fresh timestamps. **Step** advances by one frame. **Freeze input** stops delivery so the existing 650 ms lifetime expires.
4. Choose **Root** for unknown phone cue presence, **Map** for a confirmed clear band with a 40 px inset or **Inset** for 64 px. Only Map permits an added cue among these three profiles. These inputs model the [three lab profiles](BENCH.md#apple-simulation-inputs) offline. There is no live CarPlay session.
5. Try **Resize**, **Phone lost** and **Service down**, then **Restored**. Changes to application JavaScript or RHMI data reload the page with a fresh session. Restart the server after changing the Node host, C++ code or video generator.

## What runs

Each tab loads the app source modules from the manifest, including the Dashboard entry point. The mock supplies OnlineApp lifecycle events and RHMI components from the actual UI description. The app produces the SVG. A separate local C++ process passes the same simulated input to selectLayers. The presenter checks map and cue visibility, position and deadline before committing a frame. A stale response, mismatch or unavailable selector withdraws the frame. The simulator models presentation and ownership without implementing a RAMSES runtime.

Output rate counts application submissions, including setting changes. JS composition measures synchronous host-side frame processing. Selector round trip includes local process communication. Neither timing includes FFmpeg decoding, browser painting, transport to a car or a BMW GPU. Vehicle signals and ownership are simulated. The fixture route stays fixed when testing different maneuver labels.

Run `make test` to check two independent sessions, all three profiles, RHMI actions, takeover, disconnects, frame expiry and deliberately mismatched native decisions. Use `make bench layers` for video replay and pixel-level withdrawal checks.

With a running simulator, Chrome and playwright-core available to Node, run `node test/simulator_browser.js` for the optional end-to-end test. It checks all 18 events, including the actual SVG cue inside the display, controller input, playback and mobile layout.

## Scene inspector

Open **Scene inspector** below the cluster. Select **Route** and pause video to compare an identical frame. The inputs are simulated, including the grant and visibility signals.

- **Video + maneuver** lets the application decide whether to show the cue.
- **BMW already shows the map** leaves the simulated stock scene in control.
- **No cluster video**, **No display grant** and **Mapped but hidden** each clear the Dashboard layer.
- **Sensor · 42 px** and **Sensor · 43 px** compare simulated polygon cutouts. With the Map profile and Route event, the first leaves 16 px above the cue and the second leaves 15 px. The second keeps the map and hides the cue. These are boundary tests, not measurements of a BMW sensor.
- **Guidance without metadata** suppresses the maneuver even if the demo contains a sample turn.
- **Road and lanes only** keeps the video and removes the maneuver. This models incomplete metadata. No exact vehicle payload is assumed.

### Right widget visibility

With the G4.1 shell, choose **Media** under **Driving events → Right widget**. In **Scene inspector**, choose **Sport** under **Cluster view** and clear **Show Media in Sport**. The media panel disappears. Choose **Road** or **Track** to see it again. Each widget has its own setting in each view. A call or vehicle message can still occupy the panel. Returning from the interruption respects the latest choice.

The three view names follow the [preference schema](BENCH.md#widget-content-and-display-preferences). They are independent of the drive theme. The simulator starts with all widgets enabled and retains choices only in this tab until reload or **Restore inputs**. A hidden widget leaves the space empty in this model. Real fallback behavior is unknown.

### Right widget size

With the local G4.1 model, open **Scene inspector → Widget size · simulation**. **Compact with guidance** is the default. It uses the smaller widget while Dashboard displays a maneuver. **Compact with map** also keeps it small during free drive. **Full size** restores the original presentation. Choose the content under **Driving events → Right widget**. The media, torque and power, G meter, journey and efficiency views reuse the comparison model. The switch is disabled when the model is unavailable.

Widget size and the iDrive **Guidance layout** setting are independent. Only the simulator changes widget size. The application still controls its own cue. See [the catalogue evidence](FEASIBILITY.md#can-dashboard-identify-or-replace-a-right-hand-widget).

With the local cluster model, choose Station list, Panel locked, Vehicle message, Waiting for assets and Restored. Switch the selected widget while the panel is locked. The restored panel should show the latest selection. **Restore inputs** returns to the Route event and the normal input and panel settings. See [the scene audit](SCENE.md).

## Projection replay

Choose **Route**, the **Map · 40 px** profile and **Video + maneuver**. Open **Scene inspector**, then choose **Start replay** and **Next step**. The first map appears at step 5. Try **No display grant** there to see how independent access affects the same projection. Restore **Video + maneuver**, continue through resize, failure and stop, then select **Exit replay**. **Restore inputs** also exits the replay. Other scene inputs remain independent. This sequence is synthetic.

The [feasibility report](FEASIBILITY.md) explains the status names and limits. Standalone playback uses the same observation model as the strict clip checks. If any record supplies a projectionEvents array, the strict trace requires a valid projection before displaying frames. Each event has a kind, a generation matching the display epoch and an optional value. Older generations are ignored. Advance the display epoch with resize or reconnect. See build/projection-h264.json after running make bench for a complete example.

## CarPlay geometry

Open **CarPlay geometry** below Scene inspector. Select a 036 profile and compare **Centered in view** with **Nearest position that fits**. The frame uses source coordinates. Green marks the configured safe area, dashed blue the hypothetical 1088 × 480 map crop and amber the cue including its clearance. The nearest position minimizes movement from the center under the 1:1 assumption. Sport profiles cannot contain this crop at unit scale. The diagram leaves the simulated drive unchanged. See [measurements and limitations](FEASIBILITY.md#source-geometry-from-the-mgu).

## Assistance scene

Choose **Route** and open **Scene inspector**. Under **MGU input and display access**, compare these synthetic ACC profiles. Each row starts with the same route. A hidden view and no scene request are the baseline.

| Profile | Change from baseline | Dashboard |
| --- | --- | --- |
| Following | Active cruise, cluster assistance hidden, timing okay | Map and guidance |
| Split only | Visible split view, target screen unknown | Cleared |
| Reduced scene only | Reduced scene requested, view still hidden | Cleared |
| Split + reduced | Both signals present | Cleared |
| Cluster visible | Only the cluster reports visible assistance | Cleared |
| Cluster delay | Only the cluster reports excessive latency | Cleared |
| Takeover request | Following state requests driver takeover | Cleared |

Switch from **Cluster delay** back to **Following** to check recovery. These controls supply observations without drawing a substitute BMW assistance screen.

The displayed raw distances and step are invented test values. The separate ACC gap slider is a manual control for the optional comparison shell. No numeric mapping to the car is implied. Select **Restore inputs** to leave the test.

## Middle display conflicts

In **Route → Scene inspector → MGU input and display access**, switch between **BMW · compact cue visible** and **BMW · compact cue hidden**. Both select the same simulated ReducedView. The first leaves only the map. The second permits the Dashboard arrow if all other checks pass. **BMW · lanes visible** also suppresses the extra arrow.

The junction, assistance popup, degraded scene, permanent slot lock and delay warning profiles withdraw the whole Dashboard layer. The selector simulates observations, so it displays the effect on Dashboard without drawing the corresponding BMW warning or claiming to reset a real lock.

## Live layout comparison

Open [Sport with CCM](http://127.0.0.1:8077/#SPORT_WITH_CCM) or [AZV Mid](http://127.0.0.1:8077/#AZV_MID) while the simulator is running. The URL fragment selects any of the six source profiles. **Inspect safe area** magnifies the diagram. **Show full frame** restores the original context.

The comparison mirrors accepted frames. At 1:1, an out-of-bounds guard hides the turn. An unavailable crop hides the entire comparison surface. **Separate turn above map** reserves a fixed 492 × 128 region including clearance and fits the entire video below it, preserving aspect ratio. The map stays in place when guidance expires. The comparison never creates a missing cue. The main simulated drive retains its original layout.

| Source profile | Map scale in separate layout | Turn scale |
| --- | ---: | ---: |
| AZV High | 56.3% | 100% |
| AZV Mid | 46.3% | 100% |
| Road without CCM | 56.3% | 100% |
| Road with CCM | 52.9% | 100% |
| Sport without CCM | 56.1% | 100% |
| Sport with CCM | 55.4% | 100% |

These ratios are relative to the synthetic 1088 × 480 video. Small labels lose detail during downscaling. The design needs a source rendered for the target region or a legibility check at physical display size. The inspector does not establish a physical sensor mask, display access or vehicle support for independent layers.

## Staged signal loss

Select **Route**, Detailed guidance, the first maneuver and **Signal loss · staged expiry** in Scene inspector. Each synthetic capture loses lane arrows after 200 ms, the maneuver after 430 ms and the map after 650 ms. The next cycle starts on the first regular tick after 1.5 seconds. These timings are test inputs.

The simulator keeps the original capture time across replacements. Its C++ bridge checks the cue and map lifetimes and limits the lifetime of artwork containing lanes. The browser uses deadlines from the same development machine to retire expired parts even if messages silently stop. An explicit connection error clears everything immediately. Browser scheduling and host clock changes can affect timing. This is a local simulation, with no real-time guarantee.

## Map labels at different scales

Open [AZV Mid with the vector study](http://127.0.0.1:8077/#AZV_MID/vector) or [Sport with CCM](http://127.0.0.1:8077/#SPORT_WITH_CCM/vector). Toggle **Map source** while **Separate turn above map** is enabled. Video scales the entire decoded frame. The vector study draws the local route fixture with a fixed 18 px label size, repositioned road names and a 54 px marker in source coordinates. It follows the accepted frame index and withdraws with the map. This requires an authored map source. The study has no access to Apple Maps labels or live routes.

On AZV Mid the fixture's original 16 px text would scale to 7.4 px. A fixed-size label needs additional space. The browser test checks all three labels and the marker for mutual overlap and a minimum four-pixel inset on all six profiles. These are geometric tests for this route only. They do not measure text legibility on a physical display.

## Phone content controls

Under **Scene inspector**, pick one of the four **CarPlay cluster content** options. These reproduce the [observed policy inputs](CARPLAY.md#live-content-selection-with-apple-maps-guidance) using synthetic data. They show only Dashboard's contribution. No phone-rendered card is recreated. In Map, switch from the clear inset to Root to verify that an unknown phone cue suppresses the extra card.

The optional clusterContent observation is a normalized input for a trusted adapter. It must be confirmed and match the current epoch and sample time. Unknown kinds or inconsistent observations withdraw the output. Navigation App strips turn metadata before composition. Selecting Map never overrides a grant, visibility, freshness or clearance check. Older inputs without this observation retain the existing checks. A suggested URL alone must never populate this observation.

**Free drive** uses a separate decoded frame for each codec, with a position dot and no route line or turn. The vector comparison removes the route geometry and moving highlight too. Switching to **Route** restores the animated loop. This is a stationary synthetic fixture. The simulator never edits an incoming phone video. Rerouting and stock cues can still show the existing route without an extra card.

## GPU replay

Run `make metal-test` on macOS, then `make simulator`. Open [GPU replay](http://127.0.0.1:8077/#gpu) and use the slider or arrow buttons to inspect the verified HEVC frames. **Decoded input** shows the map before composition. **GPU output** shows the native result. The checkerboard represents a transparent surface. This separate recording leaves the interactive drive controls unchanged.

Compare frames 1 and 2 for detailed and compact turns, 5 and 6 for assistance and warning takeover, 13 and 14 for the one-pixel clearance boundary, 15 and 16 for mismatched sessions and 21 for free drive. See the [native test procedure](BENCH.md#native-gpu-replay-on-macos) for the full input path and limitations. With Chrome and playwright-core installed, run `node test/metal_browser.js` against the server.
