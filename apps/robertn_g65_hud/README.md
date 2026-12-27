# G65 HUD for iDrive 7

Preview for CarPlay firmware 030.016.002 and a High3 head-up display.
G65 HUD reads guidance directly from the head unit. It requires Cluster
renderer. It works with or without Maps on cluster. Both apps use the same
display service and have separate settings.

## Install from the preview source

In mgu Store, refresh `foxdalas/idrive-apps` on `card-preview`. Update
**Cluster renderer** first, then **G65 HUD**, each to its latest version
(0.11.11 and 0.6.0 or later). The app includes the art.

1. With the car parked, enable the normal BMW HUD mode. Open **G65 HUD**.
2. Select **Show G65 HUD** and **Turn guidance → Entire route**. Enable
   **Street names** and **Lane guidance**. If an old layout was disabled,
   check **Show G65 HUD** after updating. A disabled layout in a saved
   driving profile leaves the new master switch off until you enable it.
3. **BMW camera alerts**, **Lane countdown bar** and **Own lane marker**
   (the G65's moving own-lane arrow) start on. **Next junction lanes**,
   **Road view (experimental)** and **Position marker without a route**
   start off.
   **ACC status in road view** starts on and only applies with Road view.
   **Bend the road**, on the classic list only (About → Classic list),
   starts on: the road follows the lane shape the car's camera reports.
   Road view needs fresh
   signals. An empty picture cannot indicate that the road is clear.
   **Show over BMW HUD content** and **Calls on the HUD** start on: see below.
4. To stop the app's display, clear **Show G65 HUD**. **Start with the car**
   controls automatic startup. When disabled, opening the page starts it.

For the instrument cluster card and ETA, separately install **Maps on
cluster 0.11.11** and **waze-on-cluster 0.20.1**. Choose **Show on →
Cluster**. On 030, ETA and remaining trip time and distance stay in the
clock area. A busy clock area delays these values. The map only shows
the manoeuvre, distance to it, street and lanes.
A HUD video selected explicitly in Maps has priority over the
G65 HUD popup. The old Maps guidance module is off by default, including
when its saved turn preferences used to be enabled.

## Settings page

With [mgu-render](https://github.com/robertnisipeanu/mgu-store/tree/main/native/mgu-render)
installed and offering its wide page layout, the tile opens a settings
page that the app draws itself inside its own HMI page, under BMW's
title bar.

![Settings page: Display](docs/media/settings/1-display.png)

- **Left**: the groups (Display, Navigation, Lanes, Road view, Calls,
  Colours, About). **Middle**: the selected group's settings as switches
  and choices (Turn guidance, Theme), the one in focus lit. Settings that
  depend on another one (the lane extras, Cruise control, Your colour) dim
  while it does not apply.
- **Colours** picks the G65 theme: Efficient, Sport, Pure, or Personal
  with one of its 20 colours, shown as colour discs. It sets the light
  under a turn and the colours of the 3D road, at once and without a
  restart. The car does not report its own mode, so the theme does not
  follow it.
  **Right**: the head-up display as it would look with these settings,
  drawn with the HUD's own artwork, and help for the setting in focus.
  While a route runs, the picture is your current turn and lanes
  (**Live**); otherwise an example. **Calls → Preview a call** adds an
  example call card to the picture only.
- **Touch**: tap a group, a setting (a switch flips, a choice takes the
  option you tapped). The HMI's back arrow stays at the left edge.
- **iDrive controller** (where mgu-render can hold it): turn to move
  through the settings, on into the next group; press to change; tilt
  left or right to switch group, or, on Turn guidance, the option. BACK
  leaves the page as usual. The controller goes back to the HMI whenever
  anything of BMW's covers the page.
- **About** has the version, the HUD status, the **HUD log** and the
  **Classic list**, the same settings as a BMW list.

Every change goes through the same settings as the list: it is saved at
once and the HUD follows it. The page sends drawing only while something
changes or moves, at most 60 frames a second for the short animations,
and nothing at rest beyond a keep-alive once a second; the preview is
redrawn at most a few times a second, and only when it changes.

mgu-render stays optional. The page needs an mgu-render that offers the
embed **wide** layout (it needs a head-unit restart after mgu-render's
install), routes touch to the page and takes images (pixmaps) at least as
wide as the preview; the iDrive controller is used only where it can be
held. Without any of these, or whenever the renderer stops, reports an
error (an upload it has no room for, for one) or does not confirm that it
shows the page, the tile opens the classic settings list exactly as
before; a page that was open switches to it, once, and the drawn page is
offered again after a while. Set `G65_SETTINGS_PAGE=0` in the app's
environment to keep the list only.

More screenshots: [docs/media/settings](docs/media/settings); the motion
(focus, a switch, a group change, a choice) at 30 frames a second:
[motion.gif](docs/media/settings/motion.gif).

## Show over BMW HUD content

With **Show over BMW HUD content** on (the default), a G65 turn asks for
the HUD while BMW's own HUD navigation, a BMW pop-up (such as a camera
alert) or the media list is on it, instead of waiting for them to go.
The car decides. The turn stays invisible until the car reports that it
has moved BMW's content out of the way, and appears only then. The page
shows **Over BMW content**. If the car keeps BMW's content in front, the
turn is withdrawn at once, the page shows **BMW refused, asking again**,
and the app does so after 2 s, then after 4, 8, 16 and 32 s, for as long as
that content stays (Cluster renderer 0.11.26; before, not until it had gone).

Without a turn the road picture and the speed row ask in the same way over
a BMW pop-up or the media list (Cluster renderer 0.11.21 or newer), not over
BMW's navigation. A BMW pop-up that comes up over the app's picture is taken
off the HUD at once (Cluster renderer 0.11.22 or newer); the car locks the
HUD for about 0.75 s then, so the picture is away that long. With 0.11.21 the
pop-up shows for a second or two first. What it said
is then not on the HUD unless the app shows it itself, as it does a call or
a camera alert it has data for. Clear the setting to keep BMW's pop-ups.

**This holds for BMW's messages of every level, safety warnings included**
(from 0.6.25): a collision or pedestrian warning, a request to take over, a
lane departure or a Check Control message takes nothing of the app's off the
HUD. The app no longer asks the car for these warnings and does not show them
itself, except what the G65's scene has: the car ahead, its light and the
lane lines turn yellow or red. They stay on the instrument cluster and as
sounds. The instrument cluster can still switch the HUD slot off by itself
for a message of its own; the app cannot prevent that, and is back as soon as
the slot is.

BMW's call pop-up uses the same pop-up container as a camera alert, so it
is covered too; the app's own call card then shows the call (see Calls on
the HUD). Clear the setting to give way to BMW's pop-ups, lists and
navigation as before. The setting needs Cluster renderer with `over_stock`
support; an older renderer ignores it.

## Speed row (experimental)

The G65's dock row: the speed with its unit, the set speed with its
function's icon and the speed limit, in the G65's place, size, faces and
colours. Off by default; it is on the classic list only (About → Classic
list). **Do not rely on it.** No car has shown yet that it sends an app
these numbers, and KOMBI draws its own speed right below, which stays: the
row covers nothing and has nothing to do with the test below.

The row is in x 180-520, y 236-286 of the 800 x 480 slot and KOMBI's speed
starts at y 286. It shows only beside what the HUD draws anyway (a turn, a
road, the position) and never asks for the HUD itself.

| What | From | Shows only if |
| --- | --- | --- |
| Speed, unit | StatusDisplayXADAndSpeed `statusDisplaySpeed` | the unit is km/h or mph, the value is one, and the message counter moved within 0.6 s |
| Set speed, icon | TrafficSignDisplayControl `displayDriverAssistanceLongitudinal` | the same within 1 s; the car says it shows one; it is certainly ACC or the speed limiter; its unit flag agrees with the speed's unit |
| Limit | TrafficSignDisplayControl `displaySpeedLimitAndNoPassingRestriction` | a plain European sign, no condition (rain, time, exit, trailer), sure, in the speed's unit; the same service's counter moved within 1 s |

Anything else is an empty place, at once: missing, old, invalid, unknown or
contradicting. The numbers need Cluster renderer's 3D lease, so they are
gone within 0.5 s if the app itself stops, and nothing read after a stall of
the app counts for 0.3 s. The app only subscribes to these fields; it reads
or sets nothing else there. DisplayDataServer2 has the same numbers but
nothing to tell an old one by, so it is not used.

`displaySpeedLimit` may be the limit or an index of 5 km/h steps, where 20
means 100. A value that is no multiple of five proves the index, and the
app then shows no limit until it is started again; values below 30 count
only once one of 30 or more has been seen.

The status line says what is missing (`Speed row: limit no signal`), and the
HUD log has `dockrow` events with the same. Neither ever holds a speed.

Motion is the G65's and runs in the renderer: ACC fades in over 599 ms after
467 ms and its gauge sweeps after 633 ms; a new set speed nudges 6 px up or
down in 50 ms and returns in 300 ms, or shrinks to 0.9 and back when the
limit assistant set it; the block and the sign fade out in 500 ms when the
car says they are over. Different from the G65: which of these a change is
comes from the number, as 030 does not say; cruise control without distance
control and hill descent show nothing, as 030 does not name them clearly;
no "LIMIT", repeal, error or US signs; and the row does not show without
anything else on the HUD.

The faces and icons are in `hud/dock030.bin`, baked by `tools/bake-dock.py`.

## Lighter drawing (test)

A switch on the classic settings list, off at every start. The 3D road is
drawn at four samples a pixel in two pictures of 800 x 240, sixty times a
second. With the switch on, each picture's samples are averaged by one
filtered read instead of four, and a picture in which nothing has moved for
a second is not drawn again until something changes. It should look the
same (an edge may differ by one step of 255). The display says nothing of
its load, so the test is by eye: with the road shown, switch it on and off,
look at the edges of the lines and cars, then stand still and drive off and
see that nothing hangs. The scene is made again at each switch, so the
road is away for about two seconds. The HUD log says `scene.light` or `scene.full`. Needs Cluster renderer 0.11.14; with
an older one nothing changes.

## Hide BMW speed (test)

A test, not a feature. The setting is off whenever the app starts and is
never saved. It fails closed: the box needs positive evidence that the
car stands: the car's own confirmed driving direction "standing", and a
standstill speed. That is either a fresh Road view ego speed (an accepted
sample that arrived less than 300 ms ago and whose own source time is
less than 300 ms old, so a sample delivered late never counts; valid, not
negative, below 0.3 m/s) or, as BMW reduces Road view just when the car
crawls or stands, the car's own speed message: near a standstill, a raw
speed of exactly 0, the qualifier "valid, secured and plausible", its
alive counter moving, less than 1 s old, and no Road view speed saying
otherwise in that second (`chassis.SpeedAcceleration` `drivingDirection`
and `vehicleSpeed`, read only while the test is on), and our turn
actually visible (not held, not waiting for its grant). Unknown, stale,
invalid or negative speed, or any other direction, means no box. While
all of that holds, the app draws an opaque black box over the place where KOMBI draws its own speed
and speed limit sign (x 157-397, y 286-377 of the 800 x 480 HUD slot,
with a 6 px margin), a 2 px dim white outline just outside it and the
word TEST to its right. Any evidence of motion (0.3 m/s or more either
way, a moving direction, or "not near a standstill"), however short, removes the box at once, in the same moment
the signal arrives, and switches the setting off; the box stays off until
the setting is turned on again, even if the car stands again. The app tells the renderer the test runs only while the box
is allowed, at least every 100 ms; the renderer removes the box at once
when that stops, or after 500 ms without it, and lets nothing else draw
in its rectangle. The log has the setting going on and off,
each time the box is shown or hidden and why (`speed test: ...`).
The exported HUD log has the same as `cover` events (`cover allowed` is
the app's decision, `cover shown` the renderer's report), and the status line
on the settings page says it while the test is on. Up to 0.6.5 neither
did, and the box needed the Road view speed, so on the drive of 25 Dec
2026 it can hardly have appeared: below 10 km/h Road view was missing for
113 of 137 s.

On the HUD black adds no light, so the box shows nothing by itself. Look
at the windshield while it is on; there are three outcomes:

1. **The outline and TEST are visible and the speed has gone.** Our layer
   is drawn above KOMBI's speed: a later version can draw its own speed
   and limit there.
2. **The outline and TEST are visible and the speed is still there.**
   KOMBI draws its speed above our slot: it cannot be covered.
3. **Neither the outline nor TEST is visible.** The box was not shown:
   see the log for the reason, or that part of the slot is not projected.

It needs the matching Cluster renderer, which lets this one box stand
beside the turn over BMW content only while the app flags the test.

## Calls on the HUD

The G65 sHUD has no call card (its calls are on the cluster and the
Panoramic display), so this card is our own design in SlopeHud's panel
grammar and the G65 colour tokens. With **Calls on the HUD** on (the
default) the HUD shows a phone call while it rings, is dialled, is
active or is on hold:

- a handset icon: white with sound waves while it rings, white with
  three dots while it dials, green (global_fn_green) while you talk,
  grey-blue (textcolors_secondary) with a pause mark while it is held;
- ringing or dialling: the caller's name, else the number;
- talking or held: the call time (m:ss, h:mm:ss from an hour) and the
  caller below it.

With a turn shown, the card takes the companion place left of the turn
(the same rectangle as a camera alert, part of the over-stock handoff)
and the turn arrow stays. Without a route it takes the SOLO place as
ordinary content. BMW's own call pop-up is then covered or given way to
as **Show over BMW HUD content** says. A BMW camera alert keeps its place; the card comes back after it. A
call card replaces bend chevrons, a passive road label and Road view's
picture while it shows.

Sources on 030: `ConnectivityAggregator.aggregatedCallState` (watched
while the setting is on; DISCONNECTED, INCOMING, ACTIVE, DIALING, HELD)
and, only while a call is on and 30 s after it, the `VoiceCall`
instances `Call1` to `Call9` for `state`, `name`, `number` and
`duration`, read and subscribed. The call time is VoiceCall's `duration`
(read as seconds), else the time since the call became active. While a
call is on and the aggregate has been silent for a second, its getter is
read, once a second at most.

It fails closed. Each call session (the aggregate leaving or reaching
DISCONNECTED) forgets every caller and duration and reads the instances
again; the card names only the instance in exactly the aggregate's state,
with what was read in this session. Each instance on its own forgets
its caller when its call ends, takes no name, number or duration while
it is disconnected, and reads them again when it starts a call, so a
late name of the last call never labels the next. A getter reply is
dropped if a notification, a new session or a new call of that instance
came while it was asked. Switching the setting off and on starts a new
generation: nothing from an earlier subscription, nor from a watch still
being set up then, is taken. Only the aggregate and the instance in the
aggregate's state confirm a call; another call's events do not. A ring
(incoming) that nothing confirms for 90 s ends; any other state
(dialling, active, held) that nothing confirms for 10 s ends; and the
aggregate going unavailable ends the card at once. With the setting off nothing is watched, and switching it
off forgets the call and the card's cached pixels. The log records only
state changes, never a name or a number.

Unverified in a car: whether `duration` is seconds, which `CallN`
instance the car uses, whether the over-stock handoff moves BMW's call
pop-up, and the card's legibility.

## Experimental traffic and local recording

**Road view (experimental)** is the G65's 3D driving scene, drawn by the
Cluster renderer from the G65 scene's own models, textures and settings
(`hud/g65scene.bin`, made by `tools/convert-g65-scene.js`; what the scene
reads of its data is repeated in `hud/g65scene-used.json`, made by
`tools/slim-g65-scene.js`, so the app need not parse 4.7 MB), with our own
shaders and logic: the road and lanes in perspective, the ego icon, the
ACC carpet, the car ACC follows, the lane-keeping lines, the lane-change
arrow, the route ribbon and the G65 camera moves. See "The 3D road scene"
below for what 030 lets it show.

The lanes beside the ego lane, and the cars on them, show from the second
sample that has them. SichtAbsicht sends the lanes from left to right and
their middles as 0, so the one before the car's own in the list is the left
one and the one after it the right one, as the stock HMI has it; the car's
place is a share of the lane's width. In a change to a lane that was sent
the road goes on under the car without a break. A lane that begins
or ends does so from ahead: the place where the road widens or narrows runs
from the far end to behind the car within a second, as the G65's map brings
it. SichtAbsicht says only what lies beside the car now, so ours comes later
than the G65's would.

At a red traffic light the scene shows the G65's stop line across your lane,
and the ACC carpet ends at it. The car has no stop line for us: its camera
reports the lights ahead, half a metre a unit, and the line is drawn 10 m
before a red one (the distance seen while standing first in the queue), then
placed by the G65's own rule: 4 m further on and never nearer than 11.75 m.
It can be metres off. With a light of another colour beside the red one, a light with
an arrow, a yellow one, one more than 125 m away or no road on the HUD there
is no line. Below some 8 km/h BMW withholds its road; on a route the line then
stays on the generic one, for as long as the light is red.

Do not manoeuvre to provoke a display. The geometry
is experimental and unverified in a car.

For a diagnostic run, enable **Record road data in logs** while parked.
This separate setting starts off and persists until switched off. It only
records with Road view active. Turn it off after a run. Recent frames
rotate with the renderer logs. Use **Maps → Logs → Save logs** soon after
stopping. Maps is optional for display. Only share the archive privately.
It can include vehicle diagnostics outside this app, and the recorded
turns and distances together can show the route driven. Recording increases
log volume and shortens the time retained.

For a quick offline check, open [check-recording.html](tools/check-recording.html)
locally in a browser and select one exported tar.gz or both renderer log
files from a single export. The page counts road frames, discontinuities,
object observations and samples from each geometry source without sending
data anywhere. A numeric zero is a reading. It does not confirm calibration.

From this directory, replay a local log with a current desktop Node:

```sh
node tools/replay-road.js cluster-render.log
node tools/replay-road.js cluster-render.log new-output-dir
```

The second command produces transparent PNGs, timeline.json and a
local index.html with playback, stepping and speed control. For paired
playback append a previous output directory from the same recording
as the third argument. Frame timestamps and reset flags must match. The
first reports the retained observation count, breaks and geometry source
statistics. Combine rotated logs oldest first if needed. The replay uses
quantized inputs and one frame per observation, not an optical recording.
It does not infer a trajectory across missing batches. No replay or
synthetic scene input is installed in the app.

Three read-only geometry observers run only during recording. In order
they measure RoadOutputAssistedDrivingView.roadSegmentUpdate (first ego
centreline vertex), DAADataServer.RoadModel (first ego clothoid) and
LaneBoundaries.LaneBoundaries (a valid front boundary). The offline checker also pairs BMW popup 600 with a HUD removal
within one second and a remap within 30 seconds after closure. It uses
the renderer and incident journals. The window alone cannot identify
a camera or establish optical visibility.

The diagnostics
distinguish no notification, unavailable, stale, rejected qualifier,
unknown shape and a numeric sample. The new checker decodes
the reserved curve16 triplet 200000,0,160000+bits as diagnostic data.
Bits 0–4, 5–9 and 10–14 index the three rejection fields in geometry030.js.
Every fifth failed poll with a field error can carry this record when
no source supplies a measurement. Older readers miscount it as samples.
The units, timing and association with
the navigation lane are unverified. The recorded values never steer the
picture; only a wholly valid clothoid bends the 3D road ("The bend of the
road" below).

A road probe (`roadprobe030.js`, version 2: kind 30 says so) shares the same line. On a poll with
no numeric sample, once any of its four sources has arrived or reported
availability (the version record alone does not count), it sends one due
record `200000,K,P` (K 1–30, P below 200000; `KINDS` names each K).
Invalid masks are reported as AND + 257 × OR over the interval (256:
not an integer), so always-set and sometimes-set bits differ. Kinds 11
and 12 carry the curvature that the strict check discards because of a
lane- or boundary-level mask. Kind 17 holds the availability of
RoadOutputAssistedDrivingView, DAADataServer and LaneBoundaries (two
bits each: none,
up, down, subscription error: a failed proxy or a subscribe call that
threw, kept for the rest of the run); kinds 18–21 hold arrivals and the
longest gap per minute for each source, including
egoVehiclePositionUpdate. Kinds 22 to 29 are of earlier versions
(LaneBoundariesLegacy, the ids of SichtAbsicht's scene extensions). An unchanged mask is repeated every two minutes at most.
`replay-road.js` and `check-recording.html` list the records apart
from the samples.

#### Recording, second part: geo16

With Cluster renderer 0.11.11 or later (its hello says `geo16`), the same
recording also sends `geo16` records (`roadrecord030.js`), because one
curve16 record every 900 ms cannot carry them. With an older renderer
none are sent and the rest of the recording is unchanged. Everything here
is collected and logged; nothing of it is drawn or decided on. A record
is integers separated by commas, the first its type, at most 24 of them
and 128 bytes. -1 means "not there". No geographic coordinates, link or object IDs,
offsets or names are read into a record.

| Type | What | Fields after the type |
|---|---|---|
| 1, until version 16 | LaneBoundariesLegacy: the ego lane's left (event 0x8003) and right (0x8004) boundary of one cycle, raw. Up to about 5 a second | `seq` (0–99999, a gap means lost records); for left then right: `alive`, `cHL`, `positionY` (10 bits), `length` (6), `angle` (10), `curvature` (10), `curvaturechange` (12), `age` in ms at pairing; then `yaw`, `yawUnit`, `speed`, and as sent `yawRaw`, `yawQualifier`, `steering` |
| 2 | RoadModel, every 10 s: exact counts over the interval's samples | `seconds`, `seen`, samples with `egoLane.invalidFlags` exactly 0, with `segments[0].invalid_flags` exactly 0, with both; `numSegments` 0, 1, 2, 3, 4, 5, other |
| 3 | LaneBoundaries front entry, every 10 s, one record for each of entries 0–3 | `entry`, `seconds`, `seen`, entries present, with `laneBoundaryInvalidFlags` exactly 0; `modelQualifier` 0, 1, 2, 255, other; `clean` (that mask 0, both clothoid masks 0 and the qualifier 0) |
| 4 | LaneBoundaries front, every 10 s | `seconds`, `seen`, fewest and most entries in a sample, samples with at least one clean entry, with two or more |
| 5 | RoadOutputAssistedDrivingView, every 30 s and when it changes | `seconds`, `available`, availability changes to offered and to not offered, `subscription`, arrivals of roadSegmentUpdate and of egoVehiclePositionUpdate |
| 6 | Map curvature, every 60 s, for MapApiLinksSD (source 0) and MapApiLinksSDLow (1), `linksFrame.linkAttributes.curvatureOnLinkPool` | `source`, `seconds`, `available`, `subscription`, `frames`, the last event and extended qualifier, the largest pool and refs array, values looked at, negative, zero, positive; values by size below 1e-4, 3e-4, 1e-3, 3e-3, 1e-2 and from 1e-2 1/m; not numbers; smallest and largest in 1e-6 1/m (clamped to ±99999) |
| 7 | The speed limit the car's sign recognition displays (TrafficSignDisplayControl `displaySpeedLimitAndNoPassingRestriction`), when it changes (2 s apart at least) and every 60 s | `seconds`, `available`, `subscription`, `arrivals`, `changes`, `displaySpeedLimit`, unit (0 km/h, 1 mph, 2 not available), `invalidFlag` |
| 8 | The recorder's version and what the icon's tilt has made of the raw yaw rate and steering angle, at the start, every minute and when either is proven or lost | `version` (18; 17 had no `which` 9 in source 11 of type 9; 16 had also type 1 and source 3 of type 9, and no source 13 there; 15 had the newest frame's lane beside `what` 2 of source 9 in type 9; 14 had no `idForm` 6 to 9 there, and of source 11 only the first point of a shape; 13 had no `which` 8 in source 11 of type 9; 12 had no source 12 in type 9; 11 had three fields less in source 10 of type 9; 10 had no source 11, 9 less in sources 9 and 10; 8 had no source 9 and 10 in type 9; 7 no source 8; 6 had no source 6 and 7 in type 9; 5 no source 4 and 5; 4 no source 3 in type 9, no `yawRaw` to `steering` in type 1 and nothing after `version` here; 3 no fields after `speed` in type 9); `source` (1 YawSpeedVehicle, 2 YawRateProvision), `proven` (0 no, 1 by the lane, 2 by GNSS, 3 by both), `still` (the raw value while the car stands); then the fit to the lane and the fit to GNSS, each: slope in 1e-6 deg/s a unit, zero in the raw unit, r² × 100, samples of left turns, straight on and right turns; then `steering` (1 degrees, 57 radians, negative: right is positive, 0 not proven), its gain for 1/m, r² × 100 and samples; `interval` of the yaw messages in ms. 999999 or -1: none |
| 9 | The road clothoid as sent, about three a second: RoadModel's ego lane, first segment (source 1), and LaneBoundaries' front entries, first segment, the filled ones in turn (source 2). Only while a mask is not all ones (255) | `source`, `entry`, `model` (numSegments, or modelQualifier), `flags` (invalidFlags, or laneBoundaryInvalidFlags), `baseFlags` (invalid_flags, or the base's), `parameterFlags` (-1 for RoadModel), `pointFlags` of the start point; `curvature` in 1e-6, `change` in 1e-8, `angle` in 1e-4, `length` in 0.1, start point `x` and `y` in 0.01 of the unit sent; `yaw`, `yawUnit`, `speed` as in type 1. 999999: no number there. Then, for LaneBoundaries: `lineType`, the entry's `typeInfo.type` (0 unknown, 1 dashed, 2 solid, 3 dotted, 4 road edge, 5 to 8 double and multiple lines, 9 kerb, 10 snow edge, 11 structure, 255 not filled), `legacyType`, until version 16 LaneBoundariesLegacy's own type of the ego's left or right line, since then -1, `dash`, the length of a dash in 0.1 m; and SichtAbsicht's `lanes` and how many of them are `available`; `status`, the entry's `statusMeasurement` (0 to 3 measured, 4 and 5 predicted, 255 not filled), and `odds`, its existence probability × 1000 plus its type's: 0 to 100 for 0 to 1, 101 to 200 for above 1 to 100, 999 none. -1: not there |
| 9, source 3, until version 16 | The car ahead as the car's sensors have it (`de.bmw.dass.GapVehicleAhead`), raw, once a second while anything arrives, else every 30 s and when the offer changes | `source` (3), `offer` (ten times `available`, plus `subscription` for its three events: 1, or 2 when one failed), arrivals of GapVehicleDrivingAhead, DataFrontVehicle and DataFrontVehicleExtended; `gapQualifier`, `measured`, `gap`, `vehicle`; `eventQualifier`, `extendedQualifier`, `gapX`, `gapY`, `speedX`, `speedY`; `changes` of the object followed; `object` (3 car, 4 truck, bus or van, 1 and 2 two-wheelers, 0 pedestrian), `moves`, `width`; `age` of DataFrontVehicle in ms; the car SichtAbsicht shows ahead, `sceneX` in 0.1 m and `sceneY` in 0.01 m from the ego (-1 none, -2 no road view); `speed` as in type 1 |
| 9, source 4 | The turn this HUD shows, to play a drive back with: at once when it changes, every 2 s while there is one, every 30 s without. No street name | `source` (4), `state` (0 none, 1 a turn, 2 the route being worked out, 3 again), `step` counting the turns, `kind` and `dir` (their places in `KINDS` and `DIRS`), `metres` to it, `phase` (`PHASES`), `exit`, `exitAngle` in degrees (999 none), `side` (0 left, 1 right); the turn after it, `thenKind`, `thenDir`, `gap` in metres; `lanes` in the row, `recommended`, `own`, `bar` in percent, and `lane1` to `lane6`: the direction to follow × 10 plus one other of the lane (0 to 8 as `DIRS`, 9 none), + 100 highlighted, + 200 closed |
| 9, source 5 | What the app costs the head unit (`load030.js`), once a minute, with the recording or without: the recording is itself part of the cost | `source` (5), `seconds`, `ticks` and those with a `road`, `cpu` of the process in thousandths of a core; a tick's `mean` in µs, ticks of 5, 20 and 50 ms or more, the longest in 0.1 ms; its four parts (sources and decision, turn and lanes, 3D scene, rest), each its mean in µs, then each its longest in 0.1 ms; the timer's worst lateness in ms and how often it was 25 ms or more; bytes a second to the renderer; resident memory and heap in MB |
| 9, source 6 | One object of the list the car's assistance works with (`de.bmw.dass.pad.communication.ObjectListSuAAR`), raw, twice a second while the list arrives: in turn a pedestrian or bicycle, one SichtAbsicht has too, and any. A list faster than 30 a second is dropped | `source` (6), `offer` as source 3's, `quality` (1000 × the event qualifier + the extended one), `arrivals` of the list, `objects` in it; `kind` (0 car, 1 truck, 2 motorcycle, 3 other vehicle, 4 bicycle, 5 pedestrian, 6 stationary, 7 unknown) and `sure`, its probability; `exists`; `x`, `y`, `heading`, `reference` point (8 centre); `speedX`, `speedY`; `length`, `width`, `height`; `moves` (10 × the movement status + the direction: 1 oncoming, 2 crossing, 3 the same way); `lane` (3 ego, 2 left, 4 right); `same`, `sceneX`, `sceneY`: SichtAbsicht's metres (0.1 m, 0.01 m) for the object of the same ID (1), for its car ahead beside the nearest one in the ego lane (2), or none (0; -1 no road view); `speed` as in type 1. 999999: no number |
| 9, source 7 | A traffic light as the front camera reports it (`de.bmw.environmentalmodel.TrafficLightRecognitionFrontCameraLegacy`), raw: each change of one, and the newest once a second | `source` (7), `offer`, `arrivals`, `changes`, `light` (numbered as they were first seen; -1 the camera reports none), `x`, `y`, `z`, `status`, `arrow`, `direction`, `colour`, `quality`, `held` (0.1 s in this state), `known` lights, `speed` as in type 1 |
| 9, source 9 | What the road view leaves out of SichtAbsicht, raw, twice a second at most: the lanes beside the car's own and the objects not in it, in turn; and frames refused | `source` (9), `what` (0 a lane, 1 an object, 2 frames refused), `all` (how many the message has; refused since the last such record), `no`, `idForm` (0 a valid ID, 1 larger, 2 none, 3 the own lane's, 4 another lane sent; for 2 why: 1 no scene, 2 its state, time or lists, 3 the lane or cruise state, 4 an object's marking, 5 only an object left out; from version 15, with `available`, `egoY`, `ownWidth` and `lanes` of the frame refused (in version 15 the newest one's), that the car has no lane to draw: 6 its lane is not in the list, or twice, 7 it is not available, 8 its width is not 2 to 6 m, 9 the car's place is outside the road), `available`, `kind`, `centre` and `y` from the car in cm (an object: `centre` is how far ahead), `width`, `highlight`, `egoY`, the own lane's `own` and `ownWidth`, `lanes`, `speed`, `place` in the list from the own lane (-1 the one before it, on the left; 1 the one after it; 999999 not in it). `y`, `egoY` and `own`, sent as shares of a lane's width, are in hundredths of it |
| 9, source 10 | The app stood still for a second or more (`stall030.js`) | `source` (10), `ms`, `where` (0 in no step it times, 1 a HUD tick, 2 a native SOME/IP call, 3 a step of making the 3D scene, 4 a signal's handler, 5 a step of opening the drawn settings page; 5 from version 13), `longest` step in ms, `cpu` time the app used meanwhile in ms, `call` (which native call since the start), `age` of the app in s, `steps` it timed meanwhile and their `total` ms (many short ones have no `where`; -1 before version 10); `ran` and `waited`, ms the app's main thread was on a processor and ms it was ready to run but had none, and `faults`, major page faults: pages the app had to have read from swap or from a file, its program's own among them (-1 before version 12, or unknown). `age` to `faults` come again after a reconnection: the same `age` is the same stop |
| 9, source 13 | How many messages of the car the app was handed in the minute of source 5, and where from (`load030.js`): each one costs a wake-up and its decoding, whatever becomes of it. Right after source 5's (from version 17) | `source` (13), `seconds`, `all`, `tickCpu`, what the app's ticks took of the processor in thousandths of a core (source 5's `cpu` is the whole process); then the messages of each interface: `scene` SichtAbsicht, `lines` LaneBoundaries, `model` DAADataServer, `lights` TrafficLightRecognitionFrontCameraLegacy, `seen` Lanes, `lateral`, `avoidance`, `coordinated` the assistants' displays, `yaw`, `steering`, `chassis` SpeedAcceleration, `place` Positioning, `kombi` KombiIF, `fasus` FASuS (0 from 0.6.25, which does not read it); what is of others is in `all` alone |
| 9, source 12 | The app's own log file is in trouble (`kit/file_log.js`), once a minute while it is (from version 13) | `source` (12), `writing` s its write has been under way (0: none is), `given` up as hung, `lost` lines |
| 9, source 11 | What the car's map and camera say of the road and its lanes, with a route and without (`maproad030.js`): each source at once when it says something new (a second apart at least), every 10 s while it arrives, else every 30 s. Nothing for a source never heard of | `source` (11), `which`, `offer` as source 3's, `got` (its getter: 0 not asked or no answer yet, 1 answered, 2 failed), `arrivals` since its last record, `route` when they arrived (0 none, 1 BMW's, 2 a phone's, 3 BMW works one out, -1 nothing heard yet; never two in one record, and what arrived under one is not repeated under another), `match` then (Positioning's MapMatchingStatus: 1 on a road, 2 off, 4 off the map), `speed`; then by `which`: |
| | 0: CurrentLinkInfo, the road the car is on | `valid`, `roadClass`, `streetType` (NDSTypes' numbers: 18 to 21 a motorway), `changes` of these, `links` passed |
| | 1: MapData `mpp`, the path ahead | links of the `main` path and of `side` roads, length of the `first` and in `total` as sent, roads leaving the first (`next`), `links` passed |
| | 2: MapData's attribute 7 of the path's first links, taken to be their shape; one record a query, `arrivals` 1 when the car answered, `route` -1 when it changed meanwhile | `error` (0 none, 1 to 3 and 255 the car's, 1000 no reply, 1001 no list), `took` ms, links `asked` and answered (`links`), `values`, `kind` of the first (its place in `KINDS`, 9 a list of coordinates), `points` of all (each value has carried one so far); of the first link asked for, all its values' points in turn (before version 15 the first value's alone, so 1), `usable` points, `metres`, `turn` in 0.1° (right positive, in the order sent), `sharpest` bend in 1e-5 1/m, `forward` (1 the car goes in that order) |
| | 3: DAADataServer LaneInformation, raw | `event`, `extended`; type and probability of the lane to the left, the own and the right one, then of the same further ahead |
| | 4: foresight.LanePosition, the lane on the map | `event`, `extended` (100 no map data, 101 no position, 102 off road), `rightHand`, `lanes`, `lines`, `ego` lane and how `sure`; one lane in turn: `no`, `type`, `curb`, `middle`, first and last line on the curb's and the middle's side |
| | 5: the lines of the same message | `lines`, types of the first twelve |
| | 6: adasng.CCP, the place on the map | arrivals and last value of laneNumber, roadClass (two), urbanFlag, roundaboutFlag and rampFlag |
| | 7: environmentalmodel.Lanes, the lanes the car sees | `event`, `extended`; for the lanes next to the left one, left, own, right and next to the right one: 1000 × the mask + the type (1 hard shoulder, 2 carpool, 3 oncoming, 4 own direction), the lane's probability in thousandths |
| | 8: why points of the first link's shape were not used, beside a record of `which` 2 where some were not (from version 14); counts and metres, no place | its `points`, its `length` as the path sent it, points `missing` a coordinate, points with something `odd` for one (`oddType`: 1 a string, 2 a bigint, 3 other), `refused` by their coordinatesValid and `unsaid` (it is neither true nor false), out of `range` of degrees and the most `digits` such a number has, `zero` (both 0), `same` as the one before, place of the `first` usable one; metres along the points whatever coordinatesValid says (`unflagged`), with each a step from the one before (`steps`), and in parts of 2^32 a turn (`scaled`): the one near `length` / 100 (it is sent in cm, going by how the head unit's navigation reads it) is how they are meant |
| | 9: a roundabout the path goes round (from version 18), each time what is made of it changes | `links` and `metres` of it, `turn` in degrees, `open` (what is left open of it, in hundredths of its length); `exits` the map names and those with points (`shaped`); the phone's `exit` and `exitAngle` (999 none); `chosen` of the places to leave it (-1 none), `known` (1 that road's points are there), `off` in degrees between it and the phone's angle; `gap` in metres from the phone's place to it (999 not known). From the phone itself: `arms`, how many other roads it gives an angle for (-1 it says nothing); `fit`, the degrees a road these are off the map's (-1 not compared); `by` (0 no exit, 1 by number and angle, 2 by the arms); `exact` (1 its metres are known); `steps` it names ahead; `next`, metres from this one to the one after (-1 not known) |

`available`: 0 nothing heard yet, 1 offered, 2 not offered (the binding's
availability callback). `subscription`: 0 not made yet, 1 made and no
call threw, 2 the first event's subscribe call threw, 3 the second's,
4 both, 5 the proxy could not be built, 6 dropped by the recorder for its
rate. The binding reports no acknowledgement of a subscription, so 1
means only that nothing failed on this side.

Notes on what each can and cannot tell:

- **Type 1 and type 9's source 3** are no longer recorded. The drives of
  24 to 27 Dec 2026 have them, and the offline tools still read them:
  LaneBoundariesLegacy's lines are those of LaneBoundaries, and
  GapVehicleAhead's car is there to be scaled against SichtAbsicht's.
  Together they sent some 130 messages a second while recording, more than
  half of all the app was handed, and half the records.
- **`yaw`, `yawUnit`, `speed` of type 9.** `yaw` is the car's turning from
  the one source the app watches anyway, the GNSS heading of
  `rawPositionData`: its change per second times 1000 (99999: none in the
  last 2.5 s). The catalogue types that heading as a Double without a
  unit: `yawUnit` 1 means a value above 2π was seen, so degrees, and the
  change is taken the short way round; 0 means the plain difference. The
  heading itself is never recorded. `speed` is the ego speed from
  SichtAbsicht in cm/s. The fix comes about once a second and is noise
  while standing, so this gives the sign and rough size of a bend, not a
  calibration.
- **Types 2 to 4.** The first probe's AND and OR of a mask over an
  interval cannot show whether any single sample was 0; these count it.
  "Exactly 0" is no measure of validity: see type 9.
- **Type 9, source 11.** On the drives of 25 Dec 2026
  RoadOutputAssistedDrivingView and both MapApiLinks gave nothing, with a
  turn shown and without. These are other sources of the 030 catalogue.
  Which of them the car offers, whether it lets an app read them and
  whether they need a route is what the recording is to show: compare
  `arrivals` with `route` 0 and 1. Only CurrentLinkInfo is known to be
  offered by the head unit itself. The app reads, subscribes and asks one
  query (`getDataAttributesForLinks`: one at a time, 5 s apart, 30 s after a
  failure, a slow answer or one without a shape, none after three failures); it never calls `configureMpp`, which changes what the
  map sends. That attribute 7 is the shape is inferred from the navigation's
  own use of it. A link's ID, tile and coordinates are compared or measured
  in memory and never recorded. navigation.ADAS is left out: it has no
  field an app could read. Tested with synthetic values only.
- **Type 9.** On the drives of 24 and 25 Dec 2026 no mask was ever 0. They
  were 255 without a model and, with one, 252 (egoLane.invalidFlags and
  the clothoid masks), 240 (segments[0].invalid_flags) and 254
  (laneBoundaryInvalidFlags): one bit for each member that can be invalid
  (2, 4 and 1 of them filled), the unused bits always set. The recorded
  numbers bear it out: with those masks the lines lie where
  LaneBoundariesLegacy has them (median difference 1 cm on the left, 5 cm
  on the right). Whether the car fills in `lineType` or `legacyType` is
  not known: no drive has recorded them yet.
- **Type 6.** A candidate for comparing the sensed lane with the map,
  nothing more. At most 2000 values of a frame are looked at, and a
  source that sends more than 40 frames in a minute is unsubscribed for
  the rest of the recording (the binding decodes each whole frame, up to
  10000 values on MapApiLinksSD), which shows as subscription 6.
- **Type 9, sources 6 and 7.** Whether this car sends either is not known,
  and the catalogue gives no scale, reference or code for them. Where an
  object is SichtAbsicht's too, its raw `x` beside the metres gives the
  scale; the colours of a light follow from when the car stood and went.
  A person is a class, a place beside the car and a size, nothing more.
- **Type 7.** Recorded only. The Speed row reads the same field by its own,
  stricter rules (`dockdata030.js`), whether or not this records. Which raw values mean "no limit" is
  not established.

The recorder sends one record every 150 ms at the soonest, the
clothoids and the rest in turn: in a test with the clothoids flowing that
is 3 to 4 lines and about 440 bytes of log a second, 26 KB a minute,
beside road16 and curve16. The renderer
takes at most one every 140 ms. Its log file takes 512 bytes a second
after a 64 KB reserve, which road16 alone already passes, and rotates at
512 KB: the file holds the first minutes and then notes how many lines it
left out, and the complete recording is in the journal the log export
keeps. That limit is unchanged.

`check-recording.html` and `replay-road.js` sum the records up: the
pairs of earlier versions, exact-zero counts, what
RoadOutputAssistedDrivingView and the map sources offered, the limits
shown. Tested on a computer with synthetic values
(`test/roadrecord030.js`, `test/recording.js`, `test/socket.js` through
the renderer); none of these sources has been recorded in a car with
this version, and whether MapApiLinksSD, MapApiLinksSDLow or
TrafficSignDisplayControl is offered to an app at all is unknown.

The 3D scene takes each new SichtAbsicht frame once; between frames the
renderer moves the road and the car along G65's own interpolation. An
object needs a continuous matching ID, vehicle class and lane. The ACC
carpet and the followed car's bracket show only for consistent ACC pairs
over two consecutive frames: STANDBY with a following state, or OFF with
OVERRULED, draws nothing. ACTIVE with REQUEST_START_DRIVING is the G65's
GO_REQUEST: the green carpet with the G65's waves running out over it,
one every 1500 ms. It is the car's prompt to the driver, as BMW's own; it
does not say that driving off is clear.
TAKE_OVER_REQUEST in either field, by name or number, still withdraws
the whole road view. **ACC status in road view** removes all ACC cues. The ACC set
speed exists only in `DisplayDataServer2.functionalLibraryData`, a
large unreliable notifier that also carries vehicle speed; it is not
subscribed. The bend speed warning uses the ego speed in SichtAbsicht's
frames instead: only from an accepted, fresh, new frame, for at most
1 s, and dropped whenever Road view clears (withdrawal, outage, an
invalid frame or Road view off).

## The 3D road scene

The scene is our implementation of the G65 sHUD driving scene
(`package/javascript/scene3d/`): the elements, their colours, sizes,
lengths, fades and timings are the G65's; the shaders are our own GLSL ES 3.00 written from the G65
maths. The CPU only sends what changed: lengths grow, opacities fade, the
camera moves and the road follows the car by renderer animations. A value
that has reached its place is set as the uniform's own and its animation
ended, so a display that comes to the scene late (after a BMW pop-up) shows
the same picture.

Every timed change follows the G65's one curve, accelerate and
decelerate, sampled into linear keys, and one that is cut short goes on
from where it is. The emergency corridor moves the road and everything on
it 0.25 m over 500 ms while its band stays. Under the big lane change
arrow the road dims to half in 500 ms, unless the lane layer shows, and
during the change the light runs along the route ribbon every 2500 ms.

The
whole scene is dropped while the HUD shows nothing of ours (off, another
app) and built again when the road returns.

What 030 does not carry is not drawn, and each missing input is logged
once per run as `3D scene 030 gap: …`:

- No lane geometry from the map: lanes come from SichtAbsicht (their
  widths and places), and no ramps. Their painted lines come from the
  camera ("The painted lines" below), their bends from the shape of the
  road on the car's map or the camera's lane clothoid ("The bend of the
  road").
- Objects have no heading, height or G65 class beyond car, van, truck,
  bus, motorbike and bicycle; pedestrians are only recorded (type 9,
  source 6), as are traffic lights (source 7). The G65 ACC auxiliary target has no 030
  source.
- No CP60 style and no next-left/right lane states.
- The lane change arrow knows no target car or progress: it points at the
  next lane 20 m ahead.
- No route spline or camera request: the route ribbon runs straight along
  the lane to the destination, and the camera follows the next turn's
  distance (no HIGHWAY view).
- The bend warning tinting the icon is our formula from the navigation's
  estimated bend speed: 200 x (speed - estimate) / estimate, 0 to 100, in
  steps of 5. The G65 gets it from its navigation.

### Which road is drawn

As on the G65 (`scene3d/scenetype.js`, `scene3d/onroute.js`):

- **On a route**, while the way the car's map expects is the route's: the road
  with its bends, its lanes and the route's ribbon.
- **On a motorway or city motorway**, with a route or without: the road and its
  lanes. The ribbon only while the first line holds. On an entry or exit it
  stays as it was before. The type of the road comes from
  RoadOutputAssistedDrivingView or, that being silent on the car so far, from
  `CurrentLinkInfo` (`road from the map: street type 18`). That names only the
  road the car is on, so the G65's look ahead (from 300 m before the motorway to
  150 m before its end) is missing with it.
- **Else** one plain straight lane, 3.5 m wide, with solid lines and no ribbon;
  the car ahead and the assistants' cues stay.

One goes over into the other through the G65's 700 ms out and 700 ms in.

BMW's own route is the map's. A phone tells no more than its next manoeuvre, so
within 150 m of that it is compared with the map's likely path: the side it
turns to, or at a roundabout the way it leaves by, to within a radian of the
angle the phone gives, whatever the exit road does after that. Where they differ, or the
phone does not say which way, the plain lane is drawn until the map's path is
the way the car took, or the car has gone on along it (`3D scene: the map's
likely path leaves the route in … m`). A step or distance that is missing
meanwhile changes nothing; another route starts anew. Without a route from BMW the map mostly
expects the car to go straight on; the road is then led the phone's way, as below, and
this happens only where the map does not name that road. With no
place on the map there is nothing to compare, and the road stays.

### The bend of the road

The road bends as on the G65. **Bend the road** (on by default, on the
classic settings list only, About → Classic list) switches it off: the
same bend is then worked out and logged every 10 s while a shape is
followed (`3D scene bend not drawn (Bend the road is off): along the map,
turning … deg 25 50 100 m ahead; LaneBoundaries k … c … valid … m`, 40
lines a run), and the road stays straight.

The G65 draws its road from its map. So does this scene while the map is
sure of the road (`roadahead030.js`): `MapData.mpp` names the links ahead,
`getDataAttributesForLinks` (attribute 7) gives their points, once a link,
and `Positioning.currentLocation` the car's place on them, moved on by its
speed in between. The map comes with a phone's route, with BMW's or with
none. It is used only while the car is matched to a road, within 15 m of
the line and 35° of its direction, with 50 m of it known ahead to begin
with; otherwise the road follows the camera, as below. Once followed it stays
to the line's end: before and in the roundabouts of the drive of 27 Dec 2026 the
map named no more than 17 to 60 m ahead, and the next links up to 8 s later. Up to
0.6.25 the road went over to a straight lane there.

That was not all the map knew: without a route from BMW its likely path goes round
a roundabout until it is back where it came in, and names the road out only once
the car has taken it. All 13 of those drives ended there, and 0.6.26 drew the way
round and back. So where a phone guides, its exit (`exitNumber`, `exitAngle`) says where
the road leaves the ring, and the map gives the rest: each link names the roads on
from it (`nextLinks`), whose points are asked for as the path's are. The exit is the
one of that number within a radian of the angle, unless another fits it better by
half a radian; without it the one nearest to the angle. The same goes for a crossing the
phone turns off at, where the likely path goes on another way: the road to that side
nearest to the phone's distance, within 30 m, or where it rounds to 100 m the only one;
and for a fork or a motorway's exit: the road furthest to that side.
Past it the path itself takes over, along the same points.
The phone goes on to its next step as the car gets there, and the road stays for that;
a step for the same place (within 20 m), another route or BMW's own is taken at once,
and with no step for 5 s the road is the map's path again. Where the map has no points
for the road out, the road ends in the ring at the exit; where the exit is not to be told, or
the phone says nothing of the ring, the plain lane is drawn. Whether the map gives
the points of such side roads was not seen on a drive before 0.6.27; the recording says
so (type 9, source 11, `which` 9).

The G65 itself draws none of this for a phone's route: by its own code it shows its plain
lane then, with no ribbon and the default camera. This HUD goes further on purpose, to
come near what the G65 does with BMW's route.

For that it also asks the phone's own data of Maps on cluster (0.21.7 or later;
`phoneroute030.js`, its README "The phone's next manoeuvres"): BMW's service rounds
CarPlay's distance, and names one angle. A step of the phone's is taken for the turn
BMW's service names only where kind, side, exit and angle agree and the distances are
within 110 m and a tenth, and it stays that turn's: the two go on to the next one up to a
second apart, either first. Then its metres replace the rounded ones for the road and the
camera (the panel shows the phone's own text as before), for 2 s or until BMW's change; the angles of a roundabout's other
roads are laid over the map's in the order one passes them, and the exit is the one that
fits, if they lie 25 degrees a road off at most and no other exit is near as good; angles
that do not fit are left aside, and number and angle decide as above. At a crossing the
street is the one nearest to the phone's angle. The manoeuvre camera comes with the
phone's metres too, by the car's place on the road between two of them. How the phone
counts the angles is taken from how Maps on cluster draws its turn card; no drive has
confirmed those of the other roads (`arms` and `fit` of `which` 9 will). Without Maps on
cluster, and for Android Auto, nothing changes.

The road then runs along the map's points (`scene3d/mapline.js`), so a 90°
corner and the way round a roundabout have their shape, and the road just
driven turns away behind the car. It is seen from where and which way the G65
looks at its own: 3 m and 0.7 s of the car's way ahead of its place, along the
chord from as many metres behind that to as many ahead as the car goes in a
second (10 to 30). So the road turns well before the car is in the corner, by
49° at 10 m and 30 km/h. As on the G65, nothing is drawn for the
junction itself, and the other roads at it are missing. Corners are rounded
over 10 m each way: the G65 runs a curve through its map's points, but through
a corner that is one point, as here, that swings out by 1.5 m first. The renderer
gets 54 points, 4 m apart, from 40 m behind that place, again every 24 m, and one
animated value: the place on them and the way the car looks.
The car goes along the line at its own speed, and the place the map gives
changes that by 30 % at most, so an uneven position does not shake the road.
The road ends where the map's does, but no nearer than 20 m ahead of the place
above, with a plain edge as the G65's, and begins at the first of the 54 points. When
more of it becomes known, it is there within the G65's 100 ms, and the blue line grows on
along it at 150 m a second. A line that goes on differently ahead is first taken
back to where they part; another road right at the car takes the old one's place
at once, as on the G65. With none, the road goes over to the camera's bend in
600 ms.

Of a long link only the points from 100 m behind the car to 600 m ahead are
made into a line. A shape with points over 5 km apart, or half as long again
as the path says the link is, is not taken.

All of it is read-only, and no place is logged, only `road from the map: …`
with the reason when it is not used. In the drive of 27 Dec 2026 the points
measured as long as their link in 9 of 11 answers. Drawn along them on a car:
not yet tried; the pictures and tests use made-up maps. While road data is recorded, it also asks for one road that
leaves the path at a fork (`nextLinks`), once all of the path is there, and
logs `side road from the map: …`: how many ways lead on, the points that came,
their gap to the fork and the angles. Whether the map answers for such links is
not known yet; nothing is drawn from them.

While Road view is on, `geometry030.js` watches the ego lane's clothoid:
`LaneBoundaries.LaneBoundaries`, the camera's lines, and
`DAADataServer.RoadModel` (egoLane.centerLine, first segment) only while
the lines have given no shape for 3 s. LaneBoundaries carries no lane assignment, so its shape comes
from the ego lane's two boundaries alone: the valid one nearest the ego
on each side by its start point (pointSegment1, valid, 2 to 6 m apart),
and only while the two agree (curvature within 0.0015 1/m, heading within
0.035 rad). A lone boundary, another lane's, or two that bend differently
give no shape. Opposite curves are never averaged into a straight road:
once either side is above 0.0003 1/m (a radius under 3.3 km, taken as the
noise floor below which a sign means nothing; not measured on a car) the
two must bend the same way. A boundary without a valid heading cannot be
compared, so the pair gives no shape. While Record road
geometry is on, the recorder's subscriptions serve instead; never two on
one event. Road view off: nothing is watched.

A message gives a shape only when it is valid throughout: event qualifier
EVENT_DATA_AVAILABLE (0), extended qualifier NORMAL_OPERATION_MODE (0),
every invalid-flags mask on the way to the curvature valid
(egoLane.invalidFlags and the segment's invalid_flags; or
laneBoundaryInvalidFlags, both clothoid masks and modelQualifier
LANE_BOUNDARY_MODEL_AVAILABLE). A mask has one bit for each member that can
be invalid; the bits beyond them carry nothing and are all set on the car
(see "Type 9" above). So `lines030.js` takes a mask as valid when the bits
of the members read are 0 and the spare ones are all 0 or all 1: 252 for
two members, 240 for four, 254 for a boundary itself. Up to 0.6.5 only 0
was accepted, and every message the car sent was thrown away. A reduced
qualifier (1) still rejects it: the provider calls its data degraded and
nothing says which member is.

Only a new measurement renews the shape, by the source's own progression:
RoadModel's timestamp (seconds and nanoseconds, not with sync_state
INVALID), LaneBoundaries' E2E counter together with its timestamp. A
message is new only when it is a step ahead of the highest one taken (a
timestamp by up to 2 s; a counter by 1 to 256 with its timestamp ahead).
The same stamp again renews nothing however often it is delivered, so a
cached or replayed message lets the shape run out after 400 ms; an older
one is ignored; one without a usable stamp gives no shape. The last 1024
stamps of each source are remembered, across outages too: one that comes
again is a replay, whatever order or loop it comes in, and is never part
of a new sequence.

A sequence that does not continue the old one is taken over only with
evidence of a restart, and after forward messages never seen before with
nothing else between them: after the provider went away or 1 s without a
message, two of them when it goes on ahead of the old mark and three when
it starts below it; without an outage, three of them, and only on a jump
far beyond reordering (a timestamp more than 10 s back, a counter more
than 1024 back, either ahead by more than a step) or a changed
sync_state. A little below the mark with none of that is reordering or a
replay, and nothing is taken until the stream passes the mark: the road
stays straight meanwhile. A replay of messages older than both 10 s and
the remembered stamps cannot be told from a restart and would be drawn
once.

What stops a message is logged with what the car sent there: the field,
its value, both qualifiers and every mask the check reads (numbers and
enum names only, no curvature or coordinate):

```
road geometry RoadModel rejected at egoLane.invalidFlags=4: event=0 extended=0 egoLane.invalidFlags=4 left=255 right=255 numSegments=1 segments.invalid_flags=0 startPoint=0
road geometry LaneBoundaries rejected at laneBoundaryInvalidFlags=255: event=0 extended=0 laneBoundaryInvalidFlags=255/255/255/255 modelQualifier=0/0/2/2 base=0/0/3/3 parameters=0/0/3/3 recognition=0
road geometry RoadModel accepted: event=0 extended=0 egoLane.invalidFlags=0 …
road geometry RoadModel valid but not taken (the same timestamp again): event=0 …
road geometry LaneBoundaries no drawable shape (the ego boundaries disagree in curvature): event=0 …
```

A line when a source's picture changes, at most one a source in 10 s, an
unchanged one again after 5 minutes, 60 a run.

Without the map, the dynamic road bends in five sections of one curvature
each (`scene3d/bend.js`), from the ego to 12, 28, 50, 85 and 150 m. The
camera's clothoid k + c·s gives each its mean up to its valid length and nothing past it:
the road runs straight on where the camera sees no more. (Up to 0.6.20 one
arc met it 60 m ahead and went on to 150 m, no tighter than a 100 m radius.
In the drive of 27 Dec 2026 the camera saw 35 to 50 m in town, where the
road's bends had radii down to 20 m.) A clothoid is weighed down below 30 m
of valid length (nothing below 15 m). A section turns by at most 0.07 1/m,
all of them together by one radian. They are low-passed (350 ms) and
slew-limited (0.02 1/m a second). The lane's heading (±8°)
turns the road about the ego, but not along the map. A shape
older than 400 ms is not followed: the bend holds for 1 s, then eases back
to straight; a road that comes back after a withdrawal starts straight. The
renderer does the bending: the vertex shaders take the road frame as arc
length and offset along the map's points or those arcs (`glsl.js`
roadToScene, with existing protocol ops only, so every renderer that draws the scene bends it), so lanes, ACC
carpet, cars, lane lines and the route ribbon turn together, a change costs
one animation, and the road's rows are sent once more (cut into 13 pieces
ahead of the ego and 6 behind). Nothing shows or hides by it: which cues
show, their colours and every withdrawal are decided without the geometry.

Left is positive, and RoadModel's angle is in radians, LaneBoundaries' in
degrees. The recording of 25 Dec 2026 bears this out: the arc from the
camera's two lines went the way the car then turned in 19 of its 26 bends
of over 5° in the 15 to 40 m ahead, RoadModel's in 54 of 65. Of the pairs
of lines recorded while moving, 205 of 237 pass the comparison above. Not
verified: how it looks against the road from the driver's seat. The
clothoid's lateral start point is not drawn: SichtAbsicht places the lanes.

### Without a route

With **Position marker without a route** on, a fresh position and no
route, the HUD shows what the G65 shows with no road (its EMPTY scene in
the DEFAULT camera): the ego icon with its shadow, alone, in the 3D
scene. It is the same icon that stands on the road, so a road that comes
or goes leaves it where it is. Up to 0.6.5 this was a flat arrow over a
wide blue bar, higher up; the G65 has no such bar. With that setting or
Road view on, the icon is also there on a route from the start, before
the first road.

### The generic lane

The G65 draws a generic lane where it has no road geometry: 3.5 m wide,
straight, solid lines, fading into the distance (`DEGRADED_GEOMETRY`). On
030 the only geometry is SichtAbsicht's, and BMW withholds it for long
stretches: on the drive of 25 Dec 2026, 31 % of the time, up to 79 s at
once. While a turn is shown and BMW reduces its view, or is not sure of
the lane, the app now draws that generic lane instead of nothing, through
the G65's own 700 ms transitions. It stays up to 3 s while the road is
taken up again. No cars, no assistance state, no route ribbon and no
moving dashes are drawn on it, since none of them is known.

A withdrawn view and a feed that stopped still empty the road. A warning
of the car's does not (from 0.6.25). Without a turn it stays
empty. On the G65 the road on a route comes from the map, bends included;
030 gives the app no such map.

Only a frame with a source time newer than any before counts as BMW's
word, for 1 s; a stopped feed, a replayed frame or one without a time
(`road unstamped` in the log) shows no generic lane.

A road along the map (above) stays instead while it is known, as the G65's own does:
it needs nothing of the driver assistance. The car's pace is then taken from its
places on the map, as BMW withholds the speed too.

### The painted lines

The G65 has each boundary's type from its map. Here it comes from the
camera: `lines030.js` reads the type of the four front entries of
`LaneBoundaries` (`laneBoundaryPropertiesFront[].typeInfo.type`), works out
where each runs beside the car (an entry may start up to 17 m ahead: back
along its angle and curvature) and takes the nearest on each side as the
ego lane's lines and the next ones as the neighbouring lanes'. Dashed,
dotted, solid, double lines, kerbs and road edges become the G65 markings
of the same name; of a double line that may be crossed the dashed one is
drawn on the ego's side. A line or a type with a valid probability of 0 is
not there, and a line that is only predicted confirms no type. A
measurement status that is not filled drops nothing: whether the car fills
it is not known, and the recording now shows it. `scene3d/lines.js` takes a type once two messages
agree and holds it for as many metres as the camera had seen the line; only
messages that agree on that type again renew it. A
line that jumps sideways by more than 1.5 m is another one (a lane
change): both sides start again. A line nobody sees, or without a type,
stays the G65 UNKNOWN boundary: the lane surface and its edge band, no
paint. The dashes stand on the road, so they come towards the car at its
speed; that is one animation of one value, renewed every 15 s or when the
speed changes.

Each change is logged, 60 a run: `3D scene lines DASHED | SOLID, seen at
1.31 m | -1.46 m`. A line `UNKNOWN` with a place beside it was seen, but
the car named no type. That it names them is not verified on a car.

SichtAbsicht's lateral positions grow to the left as well: the ego's
offset had the sign of the camera's in each of the five stretches of that
drive, so neighbouring lanes and the cars on them show at once.

### Assistance state from 030

While Road view is on (and only then), `drivingview030.js` subscribes,
read-only, to four 030 sources, and the scene maps them as the G65 maps
SAND DriverAssistanceLateral (`g65scene/data-map.md` §2, §4.2):

| 030 source | G65 input | Scene element |
|---|---|---|
| AssistedDrivingViewLateralFunctionInput `algFunctionStates` | activeLaneGuidingState: STANDBY / GAPSYNC_REQUEST → UPCOMING, SELECTED / COMPLETED (+ LATERALOFFSET) → SELECTED; `algObjectIDAhead1` | ALC arrow colour, side and size; the lane-guiding rabbit once its ID is proven (below) |
| same, `lsaFunctionStates.lsaState` 22 / 21 | emergencyLaneState LEFT / RIGHT | RGA band and the 0.25 m offset |
| same, `swaFunctionStates.swaPhase` | laneChangeState: PREPARATION → SEARCH, LANECHANGE → ACTIVE, CANCELLATION → BLOCKED (used when it reports a change; else SichtAbsicht) | ALC arrow, LSA LANE_CHANGE_ACTIVE |
| AssistedDrivingViewLateralCollisionAvoidance `statusLaneChangeWarning` | neighborLaneWarning: ACUTE on one side, function active; its objects | LCW band; the LCW rabbit once its ID is proven (below) |
| DisplayDriverAssistanceLateralCoordinated `displayArrows` | which side the arrow shows (none or both: hidden) | ALC arrow |
| same, `displayHooSymbol` | keepLaneStyle: ACTIVE → HOO, READY → HOO_AVAILABLE | hands-off walls |
| same, `displayLaneMarkings` | KeepLaneState: STANDARD → ACTIVE, REDUCED → STANDBY, EMPHASIZED → WARNING | LSA lines |
| same, `displaySteeringWheel` | takeoverRequestState (wheel in warning colour, or a lateral warning) | the ego icon hides, as on the G65 |
| SichtAbsicht `accState`, `followingState` TAKE_OVER_REQUEST | keepDistanceState TAKE_OVER_REQUEST | the car ahead and its bracket red and blinking, the carpet and the ego icon red |
| RoadOutputAssistedDrivingView `roadSegmentUpdate` `roadType` | street type along the MPP | lane layer: motorway, entry ≤ 100 m, exit within 150 m hides (G65 rule); CurrentLinkInfo stands in ("Which road is drawn") |

Every value fails closed: an unknown enum, an invalid qualifier or
timestamp, a provider that goes away, a duplicate (same source time, or
the same E2E counter), a source time that goes back or arrives more than
400 ms late are all unknown, and unknown draws nothing. An E2E counter
must move forward (1 to 256 steps, modulo 65536) from the newest one
seen; a frozen counter never renews a value, and after an outage or a
second without samples the counter is trusted only from its second
forward sample. Hard cutoffs:
600 ms for the two source-timed events, 1 s for the Coordinated fields
(which have no source time), 2 s for the street type.

The lane-guiding and lane change warning rabbits are cars found by ID
among the SichtAbsicht objects. 030 does not say that the two sources
number cars alike, so each run proves it (`IdProof` in
`scene3d/drive.js`): a rabbit shows only while its ID has been found, on
the side its state names, in at least 5 new SichtAbsicht samples running.
A sample without it, or with it in the ego lane, starts the count again.
One found on the opposite side ends that role for the run. The matches
are logged as `3D scene ids: …` (12 lines a run), and the HUD log says
`scene.alg-proven`, `scene.lcw-proven`, or `-off`. Nothing runs per
frame: the HUD tick samples the newest values. roadSegmentUpdate is large;
if the last 20 arrivals came more often than every 250 ms on average, it is
no longer decoded for the street type and its own subscription goes for the
run. While Record road geometry is on, the recorder's subscription feeds
the street type too: one subscription between them, never two.

Verified: only in tests (names, types and access from the 030
catalogue; every mapping; expiry). Not verified, needs a drive:

- whether each source reaches the MGU and our app may subscribe (the log
  says `drivingview: <source>: nothing received` after 10 s otherwise);
- enum meanings beyond their names, especially the arrow colour and size,
  the ALG mapping and the CANCELLATION → BLOCKED guess;
- that the ALG and LCW object IDs are SichtAbsicht's objectId (proven or
  not on each run, see above; no drive has done either yet);
- whether the Coordinated fields notify cyclically (logged as
  `drivingview: <field> arrives every N ms`); if they notify only on
  change, their cues will go after 1 s;
- whether roadSegmentUpdate arrives at all (it never did on earlier
  drives), and its rate.

Each source logs its raw values when they change, up to 8 lines a run.
`DisplayDataServer2.ldmIconState` is not read: under this app's rules
every state it adds draws the same as now (GO_REQUEST comes from
SichtAbsicht, a
takeover too, BRAKE_ONLY tints the icon as OFF does), and
it is a large, frequent notifier.

The renderer draws the scene through one adapter
(`scene3d/adapter.js`), in the G65 driving frame the Cluster renderer
describes: a 4-sample road canvas, the elements' canvas in its buffers,
the instances drawn set per part, and every part's shaders within the
display's uniform vectors (large instance sets are split across parts).
A Cluster renderer without one of these features gets the older form,
and the log says so once.

The scene is made in steps, one a turn of the event loop (`Drive3D._work`,
`Scene3D.making`), so the heartbeat and the lease renewal below go out in
between. Before that it is made once with nothing sent, against the limits
in the renderer's hello; that check is repeated only for other limits. With
Road view on, the check and the models of the usual vehicles are done as
soon as the renderer is there, before the first road (`warm`). If the
projection stops, the renderer goes, or the lease lapses part way, no step
follows and what was made is dropped.

A Cluster renderer that leases 3D composites (hello `scene_lease`) hides
the scene when 1200 ms pass without a renewal, as the G65 empties its own
after 1200 ms without data (500 ms before renderer 0.11.17). While connected the client
renews it every 200 ms (`scene_refresh`, skipped right after a heartbeat,
which renews it too); also without a scene, since such a renderer wakes
every millisecond once a leasing client's deadline passes with nothing
to hide. After a lapse (`scene_expired`) the
renderer refuses every update but drop. The next frame drops the old
scene, answers with the lapse's epoch and `discard: 1` (the renderer
leaves what it hid hidden, so no write of ours that arrives later can
find the old scene shown), and makes the scene again only while the
projection draws and from a sample newer than the last one drawn, at the
scene type it had. Refusals for the lapse, and any other until it is
answered, are not counted as failures; a flat layer's sheet refused
meanwhile (renderers before 0.11.15) is bound again after the answer.
So that a slow tick does not cause a lapse, the heartbeat leaves before
the tick's pictures are drawn, and the lease is renewed again after them
and between the steps of the making.

Any other refusal or error takes away only what it hit: the 3D scene, the
moving 2D panels (the turn is an image at rest meanwhile) or the dock row.
Each is made again 5 s later, then 10 s; the third failure in a row leaves
it off until the renderer connects again, and a minute without one starts
the count over for the scene and the panels. The panels come back only
with the next step, so that the image on the display does not blink. Each
heartbeat names what is up (`scene`, `panels`), for the renderer's log.

The renderer counts our turn as a HUD hand-off only while the HUD holds
no other layer of ours; a change of that, while shown, gives the HUD up to
stock content for its quiet interval ("yielded to a pop-up"). So whenever
the scene goes while the projection still draws (a failure, a write
backlog, a lapsed lease), a hidden empty mesh layer stands in first, and
goes once the scene is made again or the projection stops.

**The icon's tilt.** The G65 banks its icon into a bend: 0.2 of the yaw
rate (deg/s) or 0.1 of the steering angle (degrees), whichever is larger
when they agree, the steering when they do not, through a cubic
saturation to at most 15° of roll, a fifth of it as yaw, over a constant
pitch of -2°, written at once with every update. 030 has both signals but
says neither their unit, their offset nor their sign, so
`turning030.js` proves them on each drive before the icon uses them. The
yaw rate (`SpeedAcceleration.YawSpeedVehicle`, a raw UInt16; if that gives
nothing for 10 s of driving, `YawRateProvision`) is fitted to the ego speed
times the lane's curvature and, separately, to the change of the GNSS
heading. A fit counts with 15 samples each of left and right turns, 60 in
all, half a second apart, an r² of 0.85, and a zero within 1 deg/s of what
the car sends while it stands. Fits that disagree by more than 30 % count
as none. The steering angle (`SteeringAngleProvision`) is fitted to the
curvature driven: the gain is the steering ratio times the wheelbase, so
it tells degrees from radians, and the sign. Until a fit holds, or once
it no longer does (r² under 0.6), the icon stays level. The HUD log says
`tilt.yaw`, `tilt.steering`, or `-lost`. Neither signal has been seen on a
car yet.

Where the scene file and the G65 app's run-time settings disagree
(colour tokens, dash pattern, the sizes of the route ribbon, lane-keeping
lines, lane change arrow and ACC bracket),
`scene3d/profile.js` picks one source for all of them. It picks the
scene file's values: reference pictures of the G65 scene show those, and
nothing shows the app's.

`node tools/preview3d.js <dir>` renders approximate previews of the scene
with a headless Chromium (WebGL2): useful for review, not a reference for
the car's anti-aliasing.

`node tools/parity3d.js <reference dir> [out dir]` renders our scene from
the inputs of reference captures of the G65 scene (800 x 240, each state
a JSON of interface inputs and road rows) and prints how far each state
is from the reference picture. `test/scene3d_parity.js` holds the scene to
numbers taken from those pictures (`test/parity3d/`), and compares every
pixel when `G65_PARITY_DIR` names them.

## Read the HUD log

While parked, open **G65 HUD → HUD log** and choose **Save logs**.
Connect your phone to the car hotspot and scan the download QR. Choose
the newest archive after the save completes. The page shows the running
HUD version and recent events in UTC. Keep the download URL private.

This uses the optional waze-on-cluster archive service. The Maps app
does not need to be open. The archive includes the same diagnostics as
**Maps → Logs**, including other components. With no service, the offline
QR only copies the last eight filtered HUD events as text. Projection
runs independently of the export service.

After a timing gap, Road view waits for 500 ms of continuous observations
on both the source and arrival clocks. The 300 ms expiry still applies.
A bare cursor alone cannot open a standalone road popup with Position off.
Turn instructions and camera notices do not wait for road recovery.

It says which road was drawn (`scene.road-map`, `road-camera`, `road-plain`)
and of each turn's street line how many words it has and whether it fits
(`street.words-2`, `street.cut`), never the words. Maps on cluster before 0.21.6
leaves these two out of the archive.
The snapshot can include up to 700 recent display events
in `g65-hud.log` if the app log is present and readable. The snapshot is
taken when the logging service starts. The archive also includes independent
renderer logs captured at save time. Check both timestamps.

Run `node tools/hud-stats.js g65-hud.log` on one snapshot at a time.
The output counts direct transitions from a grant to a wait, short
grants under 250 ms, stalled road layers and reported state durations.
The clock comes from log timestamps. A silent interval can include
unobserved changes. Incomplete intervals at startup, version changes,
clock reversals and the end of the snapshot are counted separately.
Layer and slot times overlap and must not be added together. Snapshots
can overlap too.

The renderer can log eight road counters while Road view is on. They are
cumulative for this run and capped at 65535. `gaps` counts breaks in
fresh data, `jumps` counts clock resets, `late` counts delayed packets,
`switches` counts target replacements and `losses` counts target drops
between usable frames. A switch may include a class or lane change.
`withdrawals` and `rejected` count changes to hidden or reduced display and
to invalid or mismatched geometry. `cautions` counts the times the car
began to warn (a lane departure, a request to take over); from 0.6.25 the
road stays meanwhile.
These counts do not measure optically visible changes or distinct cars.

| Event | Interpretation |
| --- | --- |
| `mode turn` | The app has an active turn to draw |
| `wait roadbook` | The renderer is negotiating with normal BMW guidance |
| `wait popup` | A BMW pop-up is up and the renderer has not got the HUD over it yet |
| `turn shown`, `lanes shown` | The renderer reported this specific layer shown |
| `road expired` | Moving road data stopped refreshing, so only the context expired |
| `road stale`, `road timing` | The observation expired or the source clock changed |
| `road reduced`, `road hidden` | BMW requested reduced display or withdrawal; on a route the generic lane follows a reduced one |
| `route calculating`, `route ready` | The route card stands in for the first turn, and has gone |
| `road warning`, `mode warning` | Up to 0.6.24: a warning of the car's stopped the road, or everything |
| `dockrow on`, `off`, `built`, `shown` | The Speed row was switched, made, and confirmed by the renderer |
| `dockrow no-speed`, `no-cruise`, `no-limit` | That number is missing, old, invalid or unclear; never which number |
| `dockrow lapsed`, `refused`, `error` | The row was taken down: the 3D lease ran out, the renderer refused a part, or it failed |
| `renderer disconnected` | All app layers need a new connection and fresh decision |

KOMBI owns the base HUD. The app can request the ordinary popup slot
`0x323`. BMW's speed, speed limit signs and factory alerts stay in
BMW's scene, also with the Speed row on. A reported grant of `0x01000400` in `0x323` cannot establish
what was legible on the windshield. Full example scenes are available in
the desktop gallery only and have no display connection.

When a list or pop-up temporarily takes the slot, the renderer waits
for it to clear. The compact navigation content can stay mapped behind
the normal roadbook. To resume in this case the renderer requires both
a parked content notification and a matching foreground/background
pair in the slot table. A list or pop-up status alone carries no message,
icon or severity to redraw. The cluster retains priority.

## What matches the G65 sHUD

The reference is the windshield guidance in SlopeHudDiApp and the phone
step selection in ProjectedModesApp, data set 4.62.12. The G65's own 2D
overlays are drawn from its own artwork, in its own layout: the G65's
800 x 240 frame is placed unscaled at (0,46) of the 800 x 480 HUD slot
(`G65_FRAME` in `frame030.js`, one origin for every G65 overlay and the
3D scene), so it ends at y 286, exactly where KOMBI's own speed and limit
sign begin. Positions below are the G65's; in the slot add 46 to y.
The panels and lane row come from `hud/g65hud.bin`, which
`tools/bake-g65.py` bakes from the donor set (the G65 manoeuvre arrows,
lane icons and fonts) and the app pins by SHA-256. Unsupported glyphs
can cause a label to be omitted. The G65's road scene (road, lanes in
perspective, vehicles, route carpet, ACC) is 3D, and so is ours: see
"The 3D road scene".

| Element | G65 reference | High3 adaptation |
| --- | --- | --- |
| Primary panel | ManeuverPanelView at (487,115), 286 x 65: arrow at (7,7) 52 x 52, text from 65, 221 wide, line 2 at 28; soft blur background, no outline | Same place, size and tokens. The background is the G65's blur (core inset 20 px, a ramp of 28 px that reaches 8 px outside). The arrow is the G65 file for the manoeuvre (`maneuver/`, `_row` set, roundabouts by side and the nearest exit angle), baked at 52 px. Line 1 the distance (BMW Numerals UI 24/33) with its unit (BMW TN UI Medium 24/33, textcolors_unit); line 2 the street (BMW TN UI Medium 24/33), clipped as on the G65: it fades to black from x 260 to 270, with no dots and no scrolling. The text is the same field as on the G65: CarPlay's `maneuverDescription`, the phone's own wording, so a long one loses its end there too. More than 3 km before the turn it is the road the car is on. Ours: the arrow dimmed to textcolors_secondary in the preannouncement, the line boxes laid out as Compose does with the fonts' hhea metrics, and a manoeuvre with no G65 file drawn with our own arrow. Road signs before the street: see `roadicons030.js` below |
| Secondary panel | At (466,72), 0.75 scale, its own dimmer text colour | Same place and scale (about the panel's top left corner, which the entrance animation confirms), the arrow baked at 39 px. Its label is the gap to it when the distances to the destination measure one, otherwise its own distance as navigation formats it, in textcolors_secondary |
| New turn | 500 ms, linear: fade in, 75 to 100 percent, from 21 px left and 43 px up; the secondary panel the same way at its scale | The same, for both panels at once |
| Replacement | The first panel fades in place; the secondary one flies 21 px right and 43 px down to the first one's place, growing to its size, and fades; the new ones come in over them, 500 ms | The same, at any distance. One replaced half way leaves from where it is. The motion setting turns it off |
| Lane row | LaneGuidingView from (513,198), 35 high, 32 px icons, offset by count (2-4: 54, 5: 36, 6: 15), 4 px between icons, 2 px padding, no backplate; in 1000 ms, out 500 ms; the lanes change at once | Same, with the G65 lane icons (`laneguiding/`, first row) composed per lane: one icon, or two or three of the double and triple sets. Which `pos_up/mid/down` icon belongs to which combination is not in the donor set: gentler turns branch higher, a turn beside straight on branches low (double) or in the middle (triple). Seven lanes start at 2 px (no G65 offset); more lanes, lane classes (BUS, HOV, toll), a blocked lane and combinations with no G65 icon use our own drawing. No lane markings between lanes |
| Bargraph | 11 x 30 in the bargraph tokens, after the last lane | The same place, active from the top; the outline tokens are references to other tokens and not resolved |
| Next junction | second_row icons, bargraphSecondRow | Off by default. The G65 second-row icons at 24 px right of the bargraph when they fit; tinted textcolors_secondary (bargraphSecondRow is a reference, not resolved). Its place is not in the donor set |
| Own-lane arrow | CCP arrow 19 x 20 px, ccpFill / ccpOutline, over the lower part of the icons: rises 20 px into place in 1000 ms after 500 ms; a paler copy runs to the recommended lane every 1500 ms; a lane change glides in 2500 ms; FastOutSlowIn | The same size, tokens, place and timing. With no lane known, no arrow |
| Phone label | First step, current road above 3 km, maneuver cue up to 3 km | Uses the displayed distance, which may be rounded. Uses current road when cue text is missing |
| Road | 3D scene | The G65 scene's models, textures and settings with our own shaders and logic, in the same frame; see "The 3D road scene" |
| Halo | Soft dark BlurBackground behind panels and chevrons | The same behind the panels; the halo of our own behind our context panels and the chevrons |
| Dock | 50 px band at the bottom of the 800 x 240 viewport (y 190, slot 236), the G65 mask in surface_dock_defaultone; SHUD setVisible switches with no fade | Same place, mask and colour, 40 rows (all its coverage). Shown at once with the turn, without a fade. The G65 dock also holds the speed, the set speed (LdmDockedBlock, its ±6 nudge in 50 + 300 ms and 0.9 scale in 100 + 250 ms, StandardEasy) and the limit sign; on High3 KOMBI draws those, so they are not drawn here |
| Visibility | SHUD setVisible jumps to its target; fades only on the panel entrance and exit, lanes and CCP | The same: bend chevrons and the dock appear and go at once. Our own context panels (camera, call card, Road view) keep their entrances |
| Layers | — | Each layer keeps a clear 1 px border, so in the slot the turn layer is (465,117) 310 x 110, the row (512,243) 288 x 43 and the dock (0,236) 800 x 40. With a renderer that has 3D (0.11.9) the panels, the lane row and the chevrons are eight effect layers sampling one sheet of 608 x 184 pixels, and the renderer plays their motion; the turn layer is then an empty picture that only carries the hand-off. An older renderer, or one that refuses a layer, gets the turn and the row as pictures, without motion. The renderer must say `g65_frame` in its hello to take these as handoff parts. With an older one (0.11.8) the turn and row are plain layers, so the HUD still draws but gives way to BMW content instead of standing over it, and there is no dock and no speed test. A rectangle the renderer refuses is drawn again as a plain layer (the dock and the cover are left out); it never stops the HUD |
| Colours | ID10 SHUD design tokens per theme (23 dark AG themes); manoeuvre description in the navigation's descriptionColor | The same tokens, in `hud/palette.json` (built by `tools/tokens.js`), with gradients (CSS angles). 030 reports neither the theme nor day or night, and only the dark themes exist, so the driver picks the theme (**Colours** on the settings page); it starts as efficient, the G65's default BMW mode. Only the dock light and six road colours differ between the themes. personal01's separate day values are not used. 030 navigation sends no description colour: descriptions use textcolors_content. Tokens defined only as references to another token are not resolved. Our camera amber has no G65 token |
| Text | BMW TN UI 22/30 and 24/33, BMW Numerals UI 24/33 and 41/56 (OTF) | The OTFs rasterised once at build time at those sizes, with the fonts' pair kerning, in `hud/g65hud.bin`; positions round to whole pixels. Arabic and Thai (they need shaping) are left out. Our context panels and the call card keep the bitmap glyphs of `hud/shud030.bin` |
| KOMBI | — | KOMBI's own speed and limit sign stay in the slot right below the G65 frame (x 157-397, y 286-377); nothing of ours reaches y 286 above x 397.  The rows above the frame (y 0-45) stay empty |
| Camera | Full appearance and transitions unverified | Amber symbol with a 500 ms entrance and moving section brackets. Clear immediately on loss |

The 3D camera follows the G65 CameraStateUseCase: its four views
(DEFAULT, MANEUVER, PREVIEW, HIGHWAY) and their crane settings, the
3000 ms moves (7000 ms leaving HIGHWAY), the approach to a turn from
200 m reaching the turn view after two thirds of the way, and the 3 s
preview of a next turn more than 80 m away, ended below 70 m. 030 has
no G65 camera request: our request is the next turn and its distance.

The motion of the panels, the lane row and the chevrons runs in the
renderer (`overlay030.js`): the app sends each animation once, with its
whole curve, and nothing per frame. At rest nothing plays.

![The 2D overlays in motion](docs/media/hud/overlay.gif)

A burst of navigation updates schedules one immediate refresh. The
50 ms timer continues to handle animation and expiry; with the ego icon
alone and still for 3 s it runs every 100 ms, with nothing to show at most
every 250 ms, and any change ticks at once. A previously
displayed turn interrupted by a pop-up resumes with
current pixels at full opacity on the same route. Long street labels
can abbreviate common Spanish, Catalan, English and Russian street
types. A trailing route number or compass direction is kept if it fits.

The entrance starts on a reported grant. A turn at or below 300 metres
that has already waited at least 500 ms appears at full opacity.
A distance or street update leaves the turn in place. The physical popup
can still arrive late or be displaced by the car. Timing checks use the
app and renderer on a bench. Optical timing on the glass is unverified.

## Runtime behaviour

- `sources030.js` checks the HUD selection and the vehicle's state.
  GNSS expires at 2500 ms.
- As in the G65, BMW navigation's `guidingStep` sets the phase: GS0 and
  GS1 PREANNOUNCEMENT, GS2 ANNOUNCEMENT, GS31 HIGH_GUIDING and GS32
  HIGH_GUIDING_DETAIL. This mapping is unverified, so a step can move the
  phase at most one rank away from the one the distance gives, and the
  app log records each new raw step with its distance. Without a step,
  the cue starts in PREANNOUNCEMENT beyond 3 km. It enters ANNOUNCEMENT
  at 3 km, HIGH_GUIDING at 300 m and HIGH_GUIDING_DETAIL at 80 m. The
  thresholds are local choices for High3, not measured donor thresholds.
  Retreat requires more than 3200, 350 or 100 m respectively on the same
  step. Missing distance and step give NONE and the normal cue. The
  existing Near turns filter still applies. A phase change alone never
  restarts the entrance animation. In HIGH_GUIDING_DETAIL, and for 3 s
  after a turn is passed, no bend chevrons appear, as in the G65.
- When BMW's own route goes from ACTIVE to CALCULATING_ROUTE
  (`Guidance.guidanceState`), the turn that was shown stays, unchanged,
  for 3 s, as the G65 keeps its high-guiding state for its hiding
  delay. A cancelled route and phone routes (guidanceState stays
  INACTIVE) keep nothing.
- A route without its first turn shows a card of our own: a route line
  and three dots, without words, as the app cannot read the car's
  language. It appears while BMW reports CALCULATING_ROUTE (after the 3 s
  above), and while a confirmed route, BMW's or a phone's, has named no
  step since it began. Before, the app drew nothing then, gave the HUD
  back, and KOMBI brought BMW's own route panel (0x01000210 in 0x300)
  forward with its message until the first turn. The card uses the turn's
  layer, so the hand-off is the turn's and the first turn replaces it in
  place. It stays 60 s at most and goes once the app gives way to BMW.
  It is not from the G65: how the G65 shows a first calculation is not
  known. **Near turns** and **Off** never show it.
- PASSED is a transition in the diagnostic log when the advertised
  successor becomes the primary cue on the same route and source.
  Zero distance, a new ID alone or a withdrawn step do not qualify.
  No previous turn is overlaid on the next one.
- `nav.js` reads Guidance, ProjectedModeGuiding and the phone navigation
  flags. It polls GuidanceEventList while routing. A route change discards
  previous queries. A phone step expires after three seconds. Confirmed
  lane recommendations follow the step until a change or an explicit clear.
- Up to two explicit numbered road icons can become shields when they fit.
- Road signs (`roadicons030.js`), before the street in both panels: the G65 draws
  the finished pictures navigation gives it, and 030 has the same. A leading
  road icon of a description has a resource handle, and
  `NavigationUtils.resolveResource`, a read-only question, returns its
  picture. The module asks for each sign once, one at a time, reads the PNG
  and scales it to the G65's 28 px height. No sign is made up: until its
  picture is there, or if it is refused or not a PNG, the road stays text.
  The log has the outcome (`roadicon shown`, `refused`, `svg`, ...), never
  the road. No car has shown yet what it answers.
  Lane rows use reported solid and dashed separators, closure marks
  and special lane labels where available.
  As in the G65, a second manoeuvre appears whenever BMW lists two,
  however far apart: its arrow at 0.75 scale of the first, right of the
  first turn. On phone guidance the pair must be ordered and reliable,
  so the step just taken never shows. The plus distance (m or km, yd or
  ft or mi in the turn's units) uses route distances before display
  rounding and is printed only when they are known.
  A roundabout without a known angle or driving side shows a ring and
  the available exit number. A preferred lane must also be highlighted.
- A second `currentLaneGuiding` row that is valid on its own appears at
  half scale right of the first row when it fits. Seven lanes leave no
  room, and it is omitted. It lasts 10 s after the packet that carried
  it, even while the first row stays with its step. **Next junction
  lanes** switches it off.
- The countdown bar uses `bargraphProgress` from BMW navigation only. It
  needs two changes in the same direction on the same lane layout, never
  refills, and hides on a reversal or after 3 s without a change. The
  remaining share is drawn in 16 steps. Only BMW's own route draws it:
  on a CarPlay or Android Auto route even BMW's mirrored row never does.
  On the CarPlay drive of 23 December the value stayed at 0.
- **Own lane marker** reads `carPositionLaneIndex` from BMW navigation
  only, on BMW's own route, as a 0-based index like
  `recommendedCarPositionLaneIndex`. It appears once an index of 0 and
  another in-range value have been seen and two equal notifications
  came in a row; two values without a 0 could be a 1-based count. It
  hides 3 s after the last confirming notification. 3 s without a
  valid in-range index (255 and other values do not count) starts the
  learning over. 255 is unknown. Any value outside the row
  disables it until the next route. The convention is unverified on a car.
  The renderer log records `index=<raw>/<lanes>` on the lane status line.
  It is drawn as SlopeHud's CCP arrow (see "Own-lane arrow" above). The
  lane its copy runs to is `recommendedCarPositionLaneIndex`, else the
  first highlighted (BEST) lane, else the nearest lane with a direction
  of its own (POSSIBLE). With motion off the arrow stands still and there
  is no copy. A car lane outside the seven drawn lanes shows no arrow,
  and a target outside them is not used.
- With street names enabled, BMW Road view can show a named junction
  within 500 m before the main turn. Cameras and bends take priority.
  The same Road view cell can show a tunnel, toll or border symbol
  with a confirmed approach distance within 500 m. These are local
  symbols. Cameras and bends have priority. If BMW rejects the view,
  polling falls back to junctions and bends, then bends alone for a
  minute if necessary. Timeouts and malformed replies retry the same
  query after five seconds. Availability on a car is unverified.
  The HUD log tracks perspective and junction changes. BMW maneuver
  groups and restrictions are diagnostic only.
- Road view requests BMW dangerous curves during native guidance only.
  A confirmed left or right bend within 200 m and before the next turn
  can appear with the SlopeHudDiApp chevrons, as in the G65. They fade
  in over 500 ms with motion enabled. When BMW stops listing the bend,
  the chevrons stay 3 s without a distance, as SlopeHud's delayHiding
  does; a new route clears them at once. While ACC regulates (Road view
  reports it active, following or overridden), no chevrons appear, even
  with **ACC status in road view** off: in the G65 the ACC symbol takes
  over. Data expires after 1750 ms. A `LEFT_RIGHT` or `RIGHT_LEFT` event, or two
  opposite bends at most 150 m apart, draws both chevron groups at 3/5
  scale, the second dimmer. With `isInsideEvent` the chevrons stay
  without a distance. Cameras take priority. Event availability on
  the vehicle is unverified.
- **Bend tightness.** SlopeHud draws its chevrons in four tightness
  variants from navigation's curve severity: 0 default, 1–2 min, 3–4
  medium, 5 and more max. 030 sends no severity. **Not read from 0.2.9:**
  on 030 the `navigation.ADAS` NavGraph2 profiles are setter-only (the
  head unit writes them for the car, getter id 0), and asking to read
  them in the manifest made the app manager refuse the 0.2.8 install
  (`UPDATE_FAILED: generateSomeipInterfaces`). Chevrons show the default
  tightness until another curvature source is wired; the code below stays
  dormant (`Adas030.READABLE`) and is tested. As designed: while chevrons are up
  and the car moves (Road view's ego speed above 5 km/h, or unknown),
  the app reads `navigation.ADAS.curveProfileNavGraph2` once a second and
  takes the smallest radius of a segment that reaches from the bend to
  100 m beyond it. Severity from that radius: under 50 m 6, under 80 m 5,
  under 130 m 4, under 200 m 3, under 300 m 2, under 500 m 1, else 0.
  Each tightness uses SlopeHud's own raster for that side and level
  (default, min, medium, maximum), included in the app, and an S-bend's
  small chevrons are filtered from the same raster. Only if that file
  fails validation are the variants our own art: the default chevrons
  squeezed to 88, 76 and 64 % of their width. **Unverified:** the radius is an undocumented
  UInt8, read here as tens of metres (0 and 255: none); the app log
  records each new raw profile (24 lines per run) to calibrate it. When
  the getter returns nothing, the default chevrons stay and the log says
  so once. An S-bend's second group keeps the default art. Only a
  segment with a confirmed length (not missing, 0 or 65535) counts. The
  read values belong to one route: a new route, a recalculation, no bend
  shown or a stop drops them, and a late reply for an older route is
  ignored. A held bend (the 3 s after it) keeps the tightness last read
  for it.
- **Bend speed warning (telemetry only, not read from 0.2.9, see above).** Nothing is drawn until the
  level below is calibrated on a car: the app logs
  `bend warning (not drawn): none|below|yellow|red level W at V km/h,
  estimate E km/h, R m` when the band changes. SlopeHud tints its ACC symbol with
  navigation's JoyRoadbook warning level: yellow = clamp((w−30)/30),
  red = clamp((w−60)/40), and up to 30 % larger at level 70. Without an
  ACC symbol here, the first bend's chevrons take the tint and the size.
  030 sends no warning level. The app derives it: in the same 1 Hz poll
  it reads `navigation.ADAS.estimatedSpeedProfileNavGraph2`, takes the
  upper edge of the slowest 5 km/h band of a segment that reaches from
  the bend to 100 m beyond it (E), and would compare Road view's ego speed
  (V, m/s × 3.6) with it: w = 200 × (V − E) / E, clamped to 0–100 and
  rounded down to steps of 5. So 15 % over E is 30 (yellow begins),
  30 % over is 60 (fully yellow, red begins), 50 % over is 100 (red).
  No estimate, a band over 250 km/h or not available, or no ego speed:
  no warning. `navGraphSpeedHazardEvent` carries hazard IDs and offsets
  but no speed, so it is not used. **Unverified:** whether the getter
  is filled without predictive ACC coding, and the ego speed unit.
- `nav.js` also asks the BMW event list for speed and section cameras in
  a separate query, with or without a route. The app requires an affirmative
  `speedLimitWarningsEnabled` flag. This is a conservative filter. It cannot
  establish whether a particular BMW camera service is available. The nearest
  reliable event within 1 km can appear. A section in progress is marked
  without an estimated remaining distance. Information expires at 2500 ms,
  so one timed-out or skipped poll keeps the panel. A failed query is
  retried on the next poll, then after 2 s, then every 5 s. An empty
  reply clears the panel at once.
  The car logs examined so far contain no verified example of this event.
  To find out why, the app log records the raw element count of each
  event list query (`event list manoeuvres|cameras|road: N elements`),
  when it changes. Once per route, one camera query also sets
  `ENABLE_UNRELIABLE` (option 4) and asks for `INCLUDE_ALERTS` (16), and
  the log gets one `camera probe` line with the element kinds, how many
  were unreliable and what the panel would make of it. The probe is
  latched when it is sent and its reply never reaches the panel, so it
  changes nothing on the HUD; the panel's 2.5 s lease covers the one
  camera poll it takes. A timeout ends it. Only an explicit
  `INVALID_VIEW_PARAMS` earns one more probe, without the alerts.
  Until a route provides a first readable turn, independently confirmed
  camera or road content can use the normal context slot. That content
  has no navigation priority. A provider conflict or explicit yield
  still suppresses it.
- `traffic030.js` uses two advancing `SichtAbsicht` frames, a confirmed
  ego lane and plausible vehicle dimensions. It uses positive longitudinal
  positions up to 160 m for perspective. The sign and scale still need
  confirmation on the vehicle. Reduced frames clear the view.
  Observations expire after 300 ms.
  Each vehicle needs two samples with the same ID and class. A unique
  FOLLOWING vehicle takes precedence. Animation uses a 100 ms delay and
  bounded interpolation between observations. Relative speed shapes the
  curve only when consistent with measured displacement. Missing samples
  are never extrapolated. The view is not optically registered to the road.
  The 20 fps submission limit is not a measured frame rate.
  The optional vehicle atlas can be rebuilt with
  `node tools/bake-vehicles.js <asset-root> <output-file>` using a local
  copy of the donor data. Its absence disables only the road view.
- `projection.js` sends a turn with optional lanes and context, a separate
  context picture without a turn or an optional marker. When traffic
  heartbeats stop for 1200 ms, the renderer removes only the moving context.
  After 2500 ms without any heartbeat it hides all app layers and keeps
  them, with the HUD's slot, until 5000 ms: the next heartbeat shows them
  again. After that it removes them.
- A failed first load can be retried up to three times while the original
  conditions still hold. Other active HUD apps and an explicit map take priority.

### The app's share of the processor

BMW gives all Store apps together about a quarter of the weight of its
standard services. While the G65 projection is on, the app asks Cluster
renderer 0.11.25 or newer to put its process on the level of Maps on cluster
(`level030.js`; the renderer's README, "The HUD app's processor share"). It
looks every 10 s whether it is still there. The log says `processor group: …`
with the group, its weight and the answer. With an older renderer the app
stays in BMW's group and asks again every 5 minutes.
Switching the projection off ends the asking, not the share: the process
stays there until BMW's app manager moves it or the app restarts.

## Bend chevron artwork

The app includes SlopeHud's eight bend chevron rasters in
`package/javascript/hud/chevrons030.bin`, next to the other G65 artwork,
pinned by its digest. It was built from the eight PNGs with:

```sh
node tools/bake-chevrons.js <png-dir> package/javascript/hud/chevrons030.bin
```

If the file is missing or fails validation the app keeps its own
chevrons; the app log says which (`bend chevrons: ...`).

## Developer checks

Run in this directory with a current desktop Node.js. The installed app
also targets Node 8. The socket test uses the real local service with
a test display port and synthetic vehicle events.

```sh
make -C ../../native/cluster-render build/host/host_service
node test/logic.js
node test/events030.js
node test/traffic.js
node test/assisted.js
node test/transitions.js
node test/overlay034.js
node test/fit030.js
node test/boot.js
node test/hud_log.js
node test/dockdata.js
node test/dockrow.js
node test/roadicons.js
node test/controller.js
node test/ui.js
node test/settings_model.js
node test/settings_page.js
node test/settings_app.js
node test/socket.js
node test/over030.js
node test/glass.js
node tools/build.js
node tools/gallery.js /tmp/g65-hud-preview
node tools/settings-shots.js
node tools/settings-motion.js
node tools/overlay-film.js
```

`tools/settings-shots.js` draws the settings page through a fake
mgu-render (`test/settings_fake.js`) and a host rasteriser for its draw
list (`test/settings_raster.js`) into `docs/media/settings`.
`tools/bake-settings-faces.py` bakes its larger faces from the donor
set's BMW TN UI Medium. `tools/bake-dock.py <fonts> <svg> <out>` bakes the
speed row's digits, units and icons.

Open `index.html` in the output directory for the gallery. Its
`motion.gif` is `tools/overlay-film.js`: a made-up drive past two turns
through the app's own projection, drawn by the tests' stand-in for the
renderer. It is not a recording of a car.

The 63 pixel references compare the JS viewport with the bench C++
compositor when both receive the same navigation buffers. This is not a
comparison against photographs or firmware output.
The source package contains no donor SDK, test captures or car logs.

Adapted from [HUD Widgets](https://github.com/bimmer-lab/apps/tree/bfecc14c23053159a461fe39f8977fa9686d66bf/apps/idrive_hud_widgets).
See [NOTICE](package/NOTICE) and [licences](package/LICENSES).
