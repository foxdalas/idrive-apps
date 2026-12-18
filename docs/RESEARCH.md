# CarPlay map on the iDrive 7 instrument cluster: what is known

Date: 2026-12-17. Based on reading the source and documentation of public projects.
Nothing was checked on a car. Codex researched the platform limits independently and reached the same
conclusions on cruise control and on access to another app's map. See the later cruise display findings and the [bench review](BENCH.md) for updated evidence.

Labels: **[code]** seen in a project's source or tests; **[authors]** stated by a project's authors;
**[inferred]** our conclusion; **[unknown]** has to be measured on the car.

## Sources

| Project | What it gives |
|---|---|
| [robertnisipeanu/idrive-apps](https://github.com/robertnisipeanu/idrive-apps) (`f726a23`) | `waze-on-cluster` (the map), `cluster-render` (drawing on the cluster) |
| [robertnisipeanu/mgu-store](https://github.com/robertnisipeanu/mgu-store) | installs apps and tools |
| [cauliflowermossgrape/idrive7-apps](https://github.com/cauliflowermossgrape/idrive7-apps) | a kit for building apps, reading vehicle signals |
| [isaakbruno2/carplay-map-cluster](https://github.com/isaakbruno2/carplay-map-cluster) | fallback: captures the centre screen |
| [JustAnotherPU/waze-hud](https://github.com/JustAnotherPU/waze-hud) | Waze arrows on the head-up display |
| [ALMSTRA/idv7lol](https://github.com/ALMSTRA/idv7lol) | signal catalogue, cluster themes |
| [FidelisClayton/awesome-bmw-mgu](https://github.com/FidelisClayton/awesome-bmw-mgu) | project index with safety labels |

## SDK

We found no public official SDK for iDrive 7. There are three layers to build on:

1. **OAP app.** Node 8, runs on the head unit, uses BMW's own `oap-sdk`. The repositories
   do not carry that SDK: it is taken from your own car. [authors]
2. **RHMI.** Settings pages made of stock iDrive widgets. [code]
3. **cluster-render.** A socket, `/dev/shm/cluster-render/render.sock`, through which an app
   draws layers on the cluster and the head-up display. [code]

Root SSH is required. Getting it flashes a debug image, which **wipes the head unit's coding and
BMW Digital Key pairings**: back up the coding first. [authors]

## How the reference project sends the map to the cluster

1. A patch of the `carplay` process, in memory, turns on CarPlay's second display. The file on
   disk is not changed.
2. The iPhone sends the map as H.264 video, with no map data.
3. The video is decoded and drawn in slot `0x100`, 1088x480. [code]

Apple also allows HEVC for CarPlay video. Which codec a given iDrive 7 car negotiates is to be
checked; our receiver handles H.264 only. [unknown]

It works with Apple Maps, Google Maps, Waze and Yandex Maps. [authors]
The patch is made for cluster coding `KI_KOMBI_VARIANT` 7 (`high_4_1`). On 9 and 10 the map is
built in. [code]

See the [scene and interface audit](SCENE.md) for Dashboard’s own integration boundary.

## Cluster layers

| Target | Slot | Size | Position |
|---|---|---|---|
| `map` | 0x100 | 1088x480 | under the gauges |
| `panel` | 0x203 | 1920x720 | over the gauges, under the telltales |
| BMW's assisted driving view | 0x111 | 704x480 | over the middle of the map |

So we draw only in the `map` slot. Speed, cruise control, speed limit and telltales then stay BMW's own
drawing instead of a redrawn copy, which is the most accurate way to keep the stock look. [inferred]

## Adaptive cruise control

- The later idv7lol review found set-speed and status mappings. See the cruise display evidence below. Actual range to the vehicle ahead remains unverified.
- We therefore must not draw our own cruise display: it could disagree with the car. [inferred]
- Whether the assisted driving view is showing is visible: slot `0x111`, content `0x01000360`. [code]
- Today the map disappears for that time and comes back 1.5 s after. [code]
- A layer with `yield: 0` keeps the map under that view; their test covers it:
  `a layer with yield 0 keeps the map shown under the view`. [code]
- How readable cruise control is over the map. [unknown]
- Where exactly the 704x480 view sits on the map. [unknown]

## Route guidance

- `waze-on-cluster` already draws a turn card, the arrival time and the time left. [authors]
- BMW's own turn box is hidden while the map shows; this can be turned off. [code]
- While BMW navigation guides its own route, the phone's map steps aside. [code]
- Waze sends CarPlay no route guidance, so its turn card can be empty. [authors]

## Our app

A standalone app that shares no code with these projects: see [ARCHITECTURE.md](ARCHITECTURE.md).

## What we need to know about the car

1. Model, year and software version (I-step).
2. The value of `KI_KOMBI_VARIANT`.
3. Whether it has root and a coding backup.
4. The `carplay` version, and whether other cluster apps are installed (they would compete for the same slot).

## Cruise display evidence, 18 December 2026

**Confirmed in local resource strings.** SWFL 000056E8, sdip-ar contains the following FunctionalLibraryData field names. These are display candidates, not a verified telemetry stream.

| Build | Service | Speed and status | Following and assistance |
|---|---|---|---|
| 030_016_002 | DisplayDataServer | CruiseCtrlSpeedHUD, LdmSymColor | ActiveCruiseControl includes AccBarsHUD, BarsColorACC and SymbolACC |
| 036_010_004 | DisplayDataServer2 | LdmSetSpeed includes LdmSetSpeedValue and LdmSetSpeedColour | LdmAccBars, LdmIconState, AssistData includes LdmAssistSymbolACC |

Both samples contain TrafficJamAssist fields for lane markings, arrows and steering wheel. The 036 sample also contains distance labels, target-present and target-absent labels, override and takeover labels. Adjacency alone does not establish a numeric mapping or the parent field of each label.

**Independent corroboration.** The [idv7lol signal definitions](https://github.com/ALMSTRA/idv7lol/blob/1479c8feadf72d731c6b34781174ef741a1628a4/apps/idv7lol/signals.js#L252-L296) interpret two generations of displayed set speed and status. This makes set-speed availability a testable hypothesis. It does not show access on this vehicle. No implementation was imported.

**Unknown.** Permissions, instance selection, value encodings, speed units, update frequency, latency, vehicle distance in metres and the owner of the actual assistance graphic. A gap bar is not a range measurement. A speed indication alone cannot distinguish every cruise mode. Neither is sufficient to enable an overlay or replace a stock warning.

## What the reference implementation establishes for Dashboard

The [map service description](https://github.com/robertnisipeanu/idrive-apps/blob/f726a238ff0fd5933f6be4c9b9d73b533b4a7c73/native/waze-on-cluster/README.md) describes changing the running CarPlay service on supported head units to obtain a phone display. The project separately decodes video and draws layers. The [renderer documentation](https://github.com/robertnisipeanu/idrive-apps/blob/f726a238ff0fd5933f6be4c9b9d73b533b4a7c73/native/cluster-render/README.md) reports that showing the panel can displace the stock media widget and releasing it restores the widget. Neither finding demonstrates control of the widget's internal layout or the cluster's cruise graphics.

| Question | Evidence | Dashboard decision |
| --- | --- | --- |
| Can a phone supply a persistent map independently of guidance? | [Observed in CarPlay Simulator](CARPLAY.md#free-drive-on-the-same-connection) | Permit free drive when a fresh map and independent display grant exist. |
| Can this MGU select that image? | Both inspected builds contain cluster references. The newer configuration includes a map-specific suggestion. The installed build and actual negotiation are unknown. | Keep selection unverified until a matched observation. |
| Can we add our own turn card? | The bench can compose it. The phone can also supply its own. | Require independent absence of phone and stock cues, reliable guidance and a clear region. |
| Can drawing a panel preserve media? | The community report describes displacement. | Keep the panel out of the rendering path. Record both candidate mappings independently. |
| Can we move stock widgets or change ACC through the same mechanism? | No evidence that the CarPlay service owns those elements. | Restrict experiments to Dashboard artwork and leave assistance and warnings to BMW. |

A vehicle test would need the actual MGU and cluster software identifiers, the negotiated content, a synchronized view of the cluster and display ownership evidence. No live process modification is implemented or validated by these tests.
