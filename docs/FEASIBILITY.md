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

## Source geometry from the MGU

The local 000056E8 036_010_004 image contains separate carplay.conf and carplay_bmw_m.conf records. Only the KOMBI_DISPLAY measurements enter the [simulator data](../tools/sim/layouts.json). The audit verifies the two complete image hashes and both 036 configuration hashes before comparing measured rectangles. No configuration or executable is bundled. None of the six profiles has been matched to the user's vehicle.

| Configuration | Source frame | View (x, y, w, h) | Safe area (x, y, w, h) | Centered crop test |
|---|---|---|---|---|
| AZV_HIGH | 1920 × 900 | 0, 0, 1920, 900 | 514, 192, 612, 526 | 80 px beyond right edge |
| AZV_MID | 1920 × 720 | 0, 0, 1920, 720 | 708, 153, 504, 456 | Fits with 6 px spare per side |
| M Road without CCM | 1920 × 900 | 328, 148, 1544, 644 | 794, 192, 612, 526 | Fits |
| M Road with CCM | 1920 × 900 | 328, 148, 1544, 644 | 794, 336, 612, 382 | 64 px above top edge |
| M Sport without CCM | 1920 × 900 | 34, 204, 672, 526 | 64, 204, 610, 526 | View narrower than 1088 px |
| M Sport with CCM | 1920 × 900 | 34, 204, 672, 526 | 64, 336, 610, 394 | View narrower than 1088 px |

**Assumptions for this calculation.** Treat both offsets as source-frame pixels. Center an unscaled 1088 × 480 crop in the view. Require the whole crop inside the view and the card plus its 16 px margin inside the safe area. The padded rectangle is [298,790) × [42,170) in crop coordinates. The safe area is a source-side constraint. It cannot locate a physical sensor or establish which part of a phone image reaches KOMBI.

For AZV_HIGH, centering gives origin (416,210) and padded right edge 1206. The safe area ends at 1126. Origin (336,210) is the nearest mathematical fit. For M Road the two feasible origin ranges intersect at x=496…616 and y=294…312. Keeping one origin such as (556,294) would satisfy both tests without jumping between CCM states. These positions are hypotheses. No live crop changes are made. The Sport result rules out this particular 1:1 model only.

**Version limits.** The 030_016_002 image lacks the same two named configuration records and contains a diagnostic about ignoring resize. The 036 executable contains diagnostics about ignoring resize outside BMW M and falling back to a default layout when a safe area is no longer a viewport. A static scan found candidate code references to these diagnostics. This is insufficient to establish the conditions for every execution path. The earlier simulator polygon is an independent clearance test. The six measured profiles all use rectangles. Do not rely on arbitrary polygon negotiation or on an M-only layout for a standard car.

**KOMBI state comparison.** The 160_002_002 exports independently name NormalView and ReducedView under the unlocked timeline and Extended and Reduced under unlocked lane guidance. Each pair also occurs in the corresponding unlock labels. Both groups have separate asset and visibility states. An unlocked mode cannot establish that its contents are visible. No matching reduced widget unlock pair appeared in the inspected widget branch. Height, width and opacity labels occur for five right-side containers. The rev-counter transition lists Widget separately from PopUp_Big and PopUp_Small. These observations support testing a reduced native navigation presentation before replacing BMW artwork. They do not establish which scene node it controls, animation duration or an OAP selector.

Run `make layout-audit MGU_DIR="$MGU_DIR"` with the directory holding both 000056E8 files. The output is build/mgu-layouts.json. Run `make cluster-audit RESOURCE_DIR="$RESOURCE_DIR"` to verify the independent KOMBI labels.

## Scene bindings and the missing transform

Run `make scene-geometry RESOURCE_DIR="$RESOURCE_DIR"` on the verified 00005C57 export. The reader joins scene geometry handles to positions and texture coordinates by resource key across packs. It uses a separate node-to-transform table for local vectors. All six main scenes agree on the following observations in build/scene-geometry.json.

| Scene object | Local X, Z vector | Mesh span |
|---|---|---|
| Navigation mask parent | +6, 0 | Parent only |
| Map inside mask | 0, −14 | 1088 × 480 |
| Junction inside mask | −258, −249 | 506 × 420 |
| Assistance plane | 0, −20 | 704 × 480 |
| Guiding labels and DCS labels | −253, −179 for both | No measured panel extent |
| Lane guidance | −186, −288 | No measured panel extent |
| Right widget and list | −328, −214 and −280, −287 | Separate local anchors |

These values are an interpretation of the serialized scene records. They are relative to different parents. They must not be used as absolute screen coordinates. In particular, assigning a node identifier directly to a transform index gives spurious variant-dependent shifts. The join yields identical guidance anchors for both label variants.

The map, mask, junction and assistance quads use the complete unit square of texture coordinates in all 24 bindings. The inspected static map coordinates contain no subrectangle that identifies a crop of the MGU image. An upstream crop, texture replacement, runtime transform, projection or mask can still change the visible result. No MGU origin is selected by this audit.

## Assistance scene evidence

The 036_010_004 catalogue links SichtAbsicht.cyclicSceneUpdate to Scene, then egoVehicle and an Acc structure. The [OAP audit](../tools/oap_audit.py) follows these type references. Both inspected 030 and 036 sdip-ar programs contain the collector and distance labels. Only the 036 catalogue was used to verify the structure. None of the six stock manifests checked or the staged Dashboard manifest declares SichtAbsicht. Runtime access is unknown.

- The Acc structure has distinct Float members desiredDistance and actualDistance. Their names give no unit, scale, special values or physical accuracy. desiredDistanceSteps has four named choices and INVALID. It is separate from the FASuS display value. No target speed was identified in Acc.
- accState includes OFF, STANDBY, ACTIVE, OVERRULED and TAKE_OVER_REQUEST. followingState also has a takeover value. Source timestamps have seconds and nanoseconds. Their clock relationship to Dashboard is unknown.
- The event's displayState includes DISPLAY_REDUCED. A separate assistViewStatus describes visibility, FULLSCREEN or SPLITSCREEN, and AssistView or PDC content. The widget configuration has assistViewChecked, roadbookChecked and mapChecked. Preferences cannot establish current visibility.
- The G4.1 middle navigation branch names Map, Timeline and Both. The assistance lock has separate Lock and Unlock states. Neither the catalogue nor the inspected scene records show a transition binding DISPLAY_REDUCED or SPLITSCREEN to the timeline's ReducedView. Treat all three as separate observations. A useful bench comparison would hold the route and vehicle configuration constant while recording those three values and the actual card bounds together.

The [simulator](SIMULATOR.md#assistance-scene) uses synthetic inputs. An assistance observation can withdraw Dashboard. It cannot grant a display, replace stock indicators or command the car.

### Which display owns the split view?

The verified MGU 036 catalogue has four types with an exact SPLITSCREEN item. Three describe map types and one describes assistance view size. The latter belongs to a status with Touch or ZBE input, parking context and extensions. Its named members contain no explicit target display. A center display interpretation is plausible but unconfirmed. See `assistanceScene.splitTypes` and `inputModality` in the local OAP audit.

The verified G4.1 exports distinguish cluster event names for Map, Timeline, LaneGuiding, Widget, Popup and SA. Each group includes Enable, Disable, On and Off. SA also has LatencyExceeded and LatencyOkay. Separate HUD labels mention SichtUndAbsicht. The exports name minimum stability and maximum tolerance timers plus limits for scene drops and drop time. Run the cluster audit to inspect `clusterEvents`, `hudEvents`, `assistanceTimers` and `assistanceLimits`.

These names identify useful observations for a bench recording. They establish neither readable application events nor timing values. Record the center display and cluster together, vary the center view while holding the route fixed, then vary cluster assistance with the center view fixed. Compare actual visibility and bounds against the scene, view and cluster observations separately. Keep the Dashboard layer withdrawn on a conflict. An okay timing observation alone cannot grant access.

### What ReducedView tells us

The G4.1 audit joins verified exports 16 and 17 before checking the logic labels. The hidden map label straddles the file boundary. Reading each export independently misses that state.

| Verified label hierarchy | Consequence for the bench |
|---|---|
| Map, Timeline and SA each have separate Allowed, Unlocked and Shown branches | Observe visibility independently of permission and lock state. |
| NormalView and ReducedView sit under Timeline Unlocked. Hidden and Shown belong to Visibility. | Keep the mode fixed while varying visibility. A mode alone gives no screen bounds. |
| Navi, SA_Popup and DCSM_SA_Proxy occur under the same middle branch. Both occurs under navigation On alongside Map and Timeline. | Treat an assistance popup or proxy as a conflict. Both provides no evidence of simultaneous navigation and SA. |
| Map has a JunctionViewLock and an UnlockWithoutJunction label | Require a separate observation of a visible junction view. Unlocking the map cannot establish this. |
| SA has SceneNormal, SceneDegraded and SlotLockedPermanent, plus a separate latency error image | Test scene condition and error visibility independently. No recovery interval is known. |

The labels describe structure. No trigger from SA to ReducedView, exact pixel rectangle, event ordering or supported subscription was established. To test that relationship, keep a maneuver active and record timeline mode, actual cue bounds, middle owner and SA visibility through entry and exit. Repeat with a junction view. A change of owner without a change of mode would rule out mode alone as an ownership signal.

### Can the existing card move around the assistance view?

Under a translation-only model, no. The six verified main scenes agree on the mesh bounds and local vectors. The audit checks both parent branches for the same zero vector record, treats omitted translations as zero, adds the mask parent offset to its children and subtracts the translated map minimum. The map and mask bounds then coincide. The model assumes one Dashboard unit per scene unit and reserves each obstacle's entire rectangle. It ignores clipping, transparency, camera projection and runtime changes.

| Obstacle | X interval relative to map | Z interval relative to map | Widest side strip | Tallest end strip |
|---|---|---|---:|---:|
| Assistance | 186 to 890 | −6 to 474 | 198 | 6 |
| Junction | 291 to 797 | 5 to 425 | 291 | 55 |

The audit reads the card dimensions from Dashboard. The 460 × 96 card with 16 units of clearance on each edge requires 492 × 128. For two axis-aligned rectangles to avoid overlap, their horizontal or vertical intervals must separate. Neither strip fits that card, even before accounting for gauges or the sensor. Reversing the vertical axis still leaves the entire guard inside the assistance rectangle and at least 492 × 115 inside the junction rectangle.

These are upper bounds for a hypothetical layout. A side cue next to assistance would have at most 166 units of content width at the same clearance. There is no evidence that either strip is visible or safe for text. Dashboard continues to withdraw on a conflicting view. The next useful evidence is a synchronized observation of both slot assignments and actual screen pixels during a transition. A background map assignment by itself cannot establish what the driver sees.

### What can Dashboard change?

The application changes its own card design, brightness and visibility through RHMI on the bench. The existing simulator also changes the mock drive mode and right widget. Those controls belong to the simulator shell. They do not change a BMW setting.

The local MGU 036 catalogue distinguishes three fields on KombiIF. The audit counts a nonzero identifier as a declared accessor. A zero identifier is treated as a placeholder. This is a static catalogue convention for this comparison. It does not demonstrate runtime permissions.

| Field | Declaration | Interpretation |
|---|---|---|
| basicConfigKombi | Getter and notifications | Setup information |
| statusConfigurationKombi5 | Getter and notifications | Reported selections |
| operationConfigKombi | Setter | A distinct configuration operation exists in the catalogue |

Both CDC manifests in the six-package sample list the status field. None lists the operation field. Dashboard declares no KombiIF proxy. The separate SichtAbsicht widgetConfiguration field has a getter and notifications only. Run the [OAP audit](SCENE.md#catalogue-and-package-comparison) and inspect `fields` and `clusterChoices` in the local report.

The operation and status structures name standard, reduced, individual and M presets, navigation off, map, board and vehicle surroundings, entertainment on the HUD or cluster, tachometer or power meter, and brightness offsets. The gauge status uses the same operation-labelled enum as the request. The instrument content word has no decoded layout here. No selection proves that a setting is supported on a specific car, active on screen or combinable with another view.

The inspected configuration members expose no explicit widget coordinates, dimensions, textures or animation curves. The Width, Height and Opacity labels in the G4.1 right panel resources are evidence of internal properties only. A supported interface for changing them remains unverified. Keep the requested layout, acknowledged selection and visible result separate in any comparison. In particular, a map preference cannot establish a free surface or override an assistance warning.

### Can Dashboard identify or replace a right-hand widget?

The MGU 036 catalogue has three distinct interfaces of interest. Run the OAP audit and inspect `widgetContracts` and `roles` in `build/oap-audit.json`. These results describe the verified export and six reference packages only.

| Question | Catalogue evidence | Limit |
|---|---|---|
| Which widget is selected? | HMIContext.currentICWidget returns UInt32. HMIContext2.currentICWidget returns VisualContext2 with signed StateID and AppletID. Both fields have getter and notification declarations. | No translation from the older number to the newer pair was established. Neither value establishes pixel visibility or position. |
| Is the widget still in view? | HMIContext2.currentICGraphicalContext includes the same VisualContext2 type alongside focus and list information. | A shared type does not establish that the contexts refer to the same panel during an interruption. |
| Can the selection change? | HMIControl.showNextICWidget takes an initiator. Possible outcomes include NOT_ALLOWED, NO_CHANGE and OK. | No target widget, placement or size argument appears. None of the six stock manifests declares this proxy. |
| Can an app publish its own content? | EntryPoint2.setWidgetData groups named resources under ENTRY_POINT, PREVIEW and CONFIG. The resource types include strings and resource handles. | These categories identify no instrument cluster destination. Dashboard uses the older EntryPoint interface, which lacks this method. |

The two CDC packages declare wildcard access to both HMIContext versions. Dashboard declares only currentDisplayLanguage on the original HMIContext. Its manifest was left unchanged. No read, selection or replacement of a real cluster widget has been demonstrated.

A useful read-only comparison would record the widget identity, graphical context, active panel occupant and an optical observation on the same clock. Compare a stable widget, a call, a changed selection while the call is visible and the first unobstructed frame after the call. If the selected identity persists during the call, it cannot serve as a visibility check. The simulator tests this distinction with synthetic inputs.

### Do the widget identifiers match a graphics container?

No direct mapping was established. The three sources below have different versions and roles. Keep their identifiers separate.

| Source | Finding | Limit |
|---|---|---|
| MGU HMI data 000056A7, 001_034_044 | Of 174 application PBA paths, one has zero declared length. The other 173 contain six records with the exact LT_State_IC_Widget label in two packages. | A schema-free decode identifies numeric fields by nesting. Their runtime meaning is unverified. |
| MGU CarPlay 000056E8, 036_010_004 | The program contains Get CurrentICWidget, Get CurrentICGraphicalContext, HMIContext2Proxy and VisualContext2. These four markers were absent in 030_016_002. | Static labels provide no evidence of when the program reads a value, how it interprets a particular pair or whether an OAP app can read it. |
| KOMBI G4.1, 00005C58, 160_002_002 | Exports 16 and 17 contain RightContentWidgetBBM and StateID strings. The literal AppletID, currentICWidget and LT_State_IC_Widget strings were absent. | A StateID string alone does not identify a widget. A missing string cannot exclude a compiled numeric association. |

The legacy media record has outer field 2 equal to 50095 and a nested value of 50096. Drive information, efficiency and consumption history use separate records. The two G-force records share a table label but have different outer values (49492 and 49503). This rules out using that label as a unique record key. None of these numbers is treated as an AppletID or a runtime StateID. The audit found no literal RightContentWidgetBBM, currentICWidget or AppletID in the 173 decoded application payloads.

For design work, retain a separate compact presentation for each widget type. Keep a call or message in control until independent observations confirm that the selected widget has returned. See [the offline checks](BENCH.md#widget-identity-and-visible-content).

### Where does media widget content come from?

The strongest link found so far is within the **001_034_044 HMI data**. The media application record and the property mapping use the same IC-specific template names. The mapping for LT_State_IC_Widget names PositionOffsetX, PositionOffsetY and BackgroundVisible. The mapping for LT_Table_IC_MediaWidget names three text rows, second-row visibility, cover art, cover background, progress and time. The separate progress control names opacity, progress and timestamp text. These are named properties in the older data. The mapping supplies neither a coordinate system nor an application permission. The generic small and big media tables have different property sets. Their names alone cannot justify applying them to the cluster.

The **036_010_004 catalogue** separately describes MediaPadData with title, subtitle, image resource reference, timebar model reference and validity. MediaPad3Data embeds that structure and adds extra text. RICService2018 pad data and RICServiceList list data accept the same union containing these models. Guidance uses a different union. Neither Dashboard nor the six sampled stock app manifests declares these three proxies. The catalogue makes a structured content path plausible. It does not bind the models to the legacy template, identify a live sender or establish which unit produces the final pixels.

The **036_010_004 personalization schema** describes a widget array with a numeric entry ID, a UUID and three booleans for Road, Sport and Track. It contains no observed values. These flags describe eligibility in a view. They provide no mapping to AppletID, StateID or a particular screen rectangle.

In the two **030 and 036 AVB samples**, both source lists and both diagnostic records name CarPlay, MapViewer and JunctionView cluster sources. No AVB_MGU_ label containing Widget was found. Other source names, shared textures and different transports remain possible. The evidence cannot distinguish local composition in KOMBI from an already composed MGU surface.

**Design decision.** Keep separate controls for eligibility, layout size and content. For example, hiding a secondary text row can preserve the main text size, while scaling the entire texture shrinks both. Test this in the existing comparison model only. Dashboard has no verified write path for BMW widget properties. A useful next observation would correlate a title change, a progress-only change and a transition to a call with the same widget identity and independently observed panel pixels.

### Can Dashboard move a stock widget through RHMI setProperty?

The four inspected SDK versions reject the names `PositionOffsetX` and `PositionOffsetY` in the checked setter. Dashboard cannot request those offsets through this method. Whether the vehicle exposes another layout interface remains unknown.

The 036_010_004 catalogue (000056EE) contains six bundled applications with an SDK check for property names in PropertyIds. The following counts exclude Invalid.

| SDK | Applications | Named properties | Offset pair |
| --- | ---: | ---: | --- |
| 24.10.2 | 3 | 17 | Absent |
| 26.23.1 | 1 | 21 | Absent |
| 50.23.1 | 1 | 23 | Absent |
| 50.24.2 | 1 | 23 | Absent |

Width, Height and BackgroundVisible are also absent. The presence of icPriority establishes neither ownership nor access to another application's components. The runner version on the target MGU is unknown.

The older HMI Core image 000056A7 (001_034_044) provides a separate observation. In hmimappings/mappings.pbm, 32 decoded template names have both offsets. Seven have the LT_State_IC_ prefix, covering Call, Detail, Popup, SourceBar, Speech, Widget and XOffroad. Overlay exposes only BackgroundOverlayVisible. No decoded Roadbook or LaneGuidance name has both offsets. The lane guidance label has Graphic and GraphicVisible. The combined road and lane label includes FontSize, IndentLeft and LaneGuidanceVisible. These mappings alone cannot identify the active cluster layout or show that an OAP application can change it.

The available PSdZData Full 4.62.12 archive contains 000056A7 binaries for 001_032_079 and 001_034_044. The later samples lack a matching HMI Core image. The [literal survey](BENCH.md#widget-offset-survey) therefore cannot establish whether later HMI implementations retained the offsets.

Keep compact layout experiments confined to Dashboard's own content in the simulator. Reserve space for the stock widget and withdraw Dashboard layers when display ownership or cluster state is uncertain. A successful simulation gives no evidence of vehicle display access.
