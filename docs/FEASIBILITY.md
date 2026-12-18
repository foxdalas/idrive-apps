# Dashboard feasibility on iDrive 7

The current development package can compose a map layer and a separate maneuver cue on a host. The open integration question is whether an authorized MGU host can deliver a secondary image and a verified output surface to this app. No vehicle session or firmware change was part of this review.

## Decisions for the existing layout

| Element | Evidence | Implementation decision |
|---|---|---|
| Phone map | The MGU catalogue separates projection requests, status, channel information and geometry. No inspected status supplies pixels. | Accept an independently identified cluster frame. Keep the surface empty when access or visibility is unknown. A built-in BMW map takes priority. |
| Map with BMW guidance | The KOMBI With_Map branch includes both Timeline and WithoutTimeline. The timeline has lock states. | Coexistence is plausible. Which elements are visible and whether OAP can select a combination remain unknown. Suppress the extra card when BMW or the phone already shows one. |
| Custom turn and lanes | Dashboard controls its own cue. KOMBI also names extended and reduced lane guidance. | Keep one maneuver below the housing and remove stale lanes independently. Only the simulated guard has been measured. |
| Junction illustration | The scene contains a separate junction descendant under NaviMask. | Its position and transitions remain with BMW. A separate name does not prove a separately assignable surface. |
| ACC speed and gap | A longitudinal display notification includes a request value and a gap choice. KOMBI has two sets of four bars, visibility states and fade labels. | Preserve original indicators. No conversion to physical speed, measured distance or adaptive mode was verified. |
| Full assistance and warnings | A separate assistance plane and warning groups are present. | Clear the application layer during takeover. A compact split view is a design study. |
| Right widget | RightContent lists ten states including small and big popups, a list, overlay and widget. A temporary lock timer is named. | Keep the current selection in the simulator while interrupted. SmallPopupActive is insufficient evidence of a compact media widget. Independent text reflow, transforms and runtime size controls remain unknown. |
| Animation | ACC labels distinguish FadeInst and FadeNormal. The exports contain separate filter diagnostics for cluster and HUD bar counts. | Timing, curves and actual update order are unknown. Avoid imitating a delayed warning or measuring the HUD as a proxy for the cluster. |

## Projection lifecycle

**Catalogue evidence.** The 036_010_004 ProjectedModeGuiding command union has request, resize and stop alternatives. Both configuration-bearing alternatives reference render size, a category rectangle and a safe area. The projected stream status is a method input. The video channel state is a separate field member. A method input alone cannot serve as a received event. The CarPlay screen-owner labels NATIVE and PROJECTED contain no cluster identity. None of these declarations establishes that Dashboard can request a second display or receive a video surface.

**Bench policy.** The [observation model](../apps/foxdalas_dashboard/src/projection.js) tracks a local generation for each request and resize. It allows projection to proceed only after STREAMING, VALID and an independent crop confirmation for that generation. Any order of these three observations is permitted. An error, stop or resolution change withdraws eligibility. A new request or a resize from a still active session starts a new generation. Retired observations are ignored. This is a conservative test interpretation of two status vocabularies. No mandatory BMW event sequence is claimed.

The normal video, grant, visibility, freshness, slot, map ownership and assistance checks still apply. The model cannot create access. In the 18-step replay with Route, Map and default settings, only steps 5, 10 and 16 show guidance. Step 7 delivers an old crop, step 12 delivers video after failure and step 18 delivers a late crop after stop. All three keep the layer empty.

## Longitudinal display data

The inspected FASuS field has a notification and no getter. The table describes local catalogue types before any transformation by a provider.

| Member | Bits | Default | Interpretation limit |
|---|---:|---:|---|
| activeFunctionDriverAssistenceSystemLDM | 4 | 15 | XCC, HDC, SLD and inactive have distinct names. XCC alone cannot distinguish adaptive cruise. |
| displayGapChoiceMode | 2 | 3 | Includes an adaptive gap mode label. |
| displayGapInformation | 2 | 3 | Visibility information. |
| displayGapChoice | 4 | 15 | No verified mapping to the four displayed bars or a time interval. |
| displayRequestSpeed | 4 | 15 | Separate from the requested value. |
| valueRequestSpeed | 12 | 4095 | No verified scale or unit. |
| displayXCC | 12 | 4095 | No verified association with a physical speed. |

The offline checker preserves raw values, treats declared defaults as unknown and rejects out-of-range values. A default is not proven to be a universal wire sentinel. Its median interval measures supplied sample spacing within sessions. Transport latency needs a synchronized independent time reference. No interval from the synthetic example describes a real car.

## OAP reachability

The [package comparison](SCENE.md#catalogue-and-package-comparison) covers six stock manifests and the staged Dashboard archive. The two CDC versions account for both references to CarPlayManager, ProjectedModeGuiding and FASuS. Four stock manifests declare KombiIF with differing field sets. Neither CDC manifest lists videoStatus. No stock example targeting SDK 24.10.2 in this set declares ProjectedModeGuiding.

Dashboard declares RemoteHmiApplication. Its seven catalogue methods concern initialization, state, entry mapping, activation and updates. KombiIF and FASuS each list zero methods in this catalogue, though they have fields. The packaged app declares none of the four additional proxies above. No general right to read stock data, select a KOMBI layout or publish a cluster texture follows from RHMI. The SDK compatibility target remains 24.10.2.

## Reproduce the checks

Use the verified 000056EE image and the existing display16.dat and display17.dat exports from G4.1 160_002_002. The local readers verify digests and print selected metadata. The repository excludes those resources.

```sh
make cluster-audit RESOURCE_DIR="$RESOURCE_DIR"
make oap-audit IMAGE="$SWFL_DIR/swfl_000056ee.bin.036_010_004"
make bench layers endurance
python3 tools/acc_observations.py build/acc-synthetic.json
```

The generated JSON reports are in build/cluster-states.json, build/oap-audit.json and build/projection-*-report.json. The two video replays use synthetic clips. The [interactive simulator](SIMULATOR.md#projection-replay) runs independently of the proprietary inputs.

## Next hardware evidence

On an authorized stationary bench, document software versions, runner and granted capabilities. Compare the stock cluster image with independent frame timestamps during a route, resize and disconnect. Confirm the real sensor contour, cue ownership and whether navigation and assistance coexist. For cruise data, correlate each observed value with an independent display reading and unit. Until these links are observed, keep Dashboard in preview mode.
