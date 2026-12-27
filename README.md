# G65 HUD and Maps on cluster preview

In mgu Store, refresh **foxdalas/idrive-apps** on **card-preview**. Use
the built-in source for mgu-deploy. This ID7 preview was tested offline.
Check the settings and display with the vehicle parked.

**BMW safety warnings can disappear from the windshield.** This includes
collision and pedestrian alerts, requests to take over and Check Control
messages. The app does not reproduce all of them. With Road view off,
there is no replacement 3D alert. Warning coverage on the instrument
cluster and audible alerts have not been verified on a car.
To keep the stock HUD, leave **Show G65 HUD** off.

| What to install | Components from this branch |
| --- | --- |
| Windshield directions | G65 HUD 0.6.27 and Cluster renderer 0.11.26 |
| Cluster card and ETA | Maps on cluster (card preview) 0.11.13, waze-on-cluster 0.21.7 and Cluster renderer 0.11.26 |
| Both | All four components with one shared renderer |

## Cluster renderer 0.11.26

Install the renderer first. If the cluster drops a turn before mapping it,
the renderer makes up to three quick retries. Each starts after at least
250 ms and may wait for release confirmation. After a refusal, the retry
interval grows from 8 to 128 seconds.

Restart the head unit once after installing this update. A new helper
can then put G65 HUD in its own CPU group with a scheduling weight
no higher than Maps on cluster. This is intended to reduce stalls on a
busy head unit. Actual CPU time depends on load. Tested offline only.

When an animation arrives late, the renderer can start it partway through.
This helps keep moving lane markings in sync. If the HUD app stalls,
the road and the position icon can remain visible for up to 2.4 seconds
after the last update. Other vehicles, following distance cues and 3D
warnings disappear after 1.2 seconds. Tested offline only.

The renderer skips a second colour selection pass when the fitted colours
stay the same. The packed map bytes matched the previous version in
offline comparisons.

**Show over BMW HUD content** is on by default. It lets the renderer
request the HUD over any BMW pop-up or list, including warnings. After
a refusal the renderer retries at intervals of 2, 4, 8, 16 and then
32 seconds. Turning this setting off stops those attempts. It does
not restore the previous behaviour for warnings on the cluster.

If G65 HUD stops responding, the renderer hides its picture after
2.5 seconds and keeps its layers and slot for up to 5 seconds in total.
Other apps can keep
displaying their own content while G65 HUD is silent.

When the cluster briefly disables the HUD during a layout change,
the renderer hides the scene and waits up to 300 ms for the unmap.
It releases the slot if stock navigation takes the display during
that wait. The timing has been tested on computers only.

The renderer reuses packed blocks when neighbouring map pixels and
their chroma samples match. It also stops reading the connection table
once it finds the display connection. CPU savings on the car still
need measuring.

During a brief app stall the last 3D frame can
stay visible for up to 1.2 seconds without a renewal. When the scene
returns while the HUD slot is still held, the renderer can reuse the
slot.
Tested on computers only.

For other rendering failures the HUD retries after 5 and 10 seconds.
Moving turn panels switch back from still images at a new step.
The renderer log now reports scene and panel status.

Version 0.11.17 supports
**Lighter drawing (test)** in the classic HUD settings. It changes how the
3D scene smooths edges and lets idle canvases rest. It starts off each time.
This preview has only been tested on computers.

The renderer reuses a compiled
shader program across parts and keeps up to 48 unused programs for the next
scene build. This reduces repeated work when the HUD reconnects.

The cluster decides whether to grant the HUD slot. A pending turn stays
hidden until the renderer confirms the grant.

If KOMBI disables the HUD slot, the renderer hides the layer immediately.
It waits for an enabled slot with its own scene mapped before resuming.

## G65 HUD 0.6.27

Road view follows the car's map through roundabouts, junctions and forks.
It can use CarPlay guidance to choose the exit. If the car supplies no
geometry for the side road, the drawn road ends at the exit. Side-road
geometry has yet to be verified on a car.

With waze-on-cluster 0.21.7 installed, the HUD can also use CarPlay's
distance, turn angle and junction arms. Without it, the HUD uses the
guidance supplied by BMW.

On a roundabout, Road view can keep following a short stretch of mapped
road once it has started. The route line grows as more geometry arrives.
The view can extend the last segment straight to 20 m ahead of the car.

Near a turn, an empty CarPlay description leaves the street line blank.
The exported log counts words and records whether the text fits without
including the words themselves.

G65 HUD can keep the turn, road and speed row visible during a BMW
warning. With fresh assistance data, Road view can show a marked car
in red for a takeover request or change the colour of a lane line.
These cues depend on the data available and the active view. This
version has only been tested offline.

Road view now turns earlier as the car approaches a bend. During guidance,
the blue route line can appear even before the next turn card. Within
150 m of a phone manoeuvre, the HUD compares it with the path BMW expects.
If they disagree, the blue line disappears. A missing step or distance
alone cannot bring it back. A new route starts a fresh comparison.

On motorways and city motorways the HUD can show lanes even without
guidance. On other roads, without guidance or when the paths disagree,
it shows one straight lane. Tested offline only.

With projection enabled, the app requests the new CPU group. Turning
projection off stops further requests. The process can stay in that group
until the app restarts or BMW moves it. Check `processor group` in the
app log to see the result.

With **Record road data in logs** enabled, the app also asks the map for
a side road at a fork and logs point counts, distances and angles. These
measurements can reveal parts of a route. Side roads are not drawn.

When the car can match its position and direction to the map, Road view
can show several bends ahead. Otherwise it uses the visible stretch of
the camera's lane line. The map can predict a different road at a fork.
The log records why map data was unavailable. Tested offline only.

The HUD skips unused parts of road messages. After three seconds with
only a stationary position icon, it checks the display every 100 ms.
The performance summary now includes message counts by source.

On a route, the estimated stop line at a red light stays visible when
BMW switches to a reduced view and G65 HUD shows a generic road.
The line is an estimate based on the light's position.

Optional recording version 18 includes junction diagnostics. As in version 17, it omits LaneBoundariesLegacy,
LaneBoundariesLegacy2 or GapVehicleAhead. The offline readers still
decode those records from older drives.

The recorder combines the map points sent separately
for the first link and reports why the car's lane could not be drawn.
Lane measurements and the rejection reason now refer to the same frame. Tested on computers only.



Since version 14, the recorder counts
missing, invalid and out-of-range map points without logging their
coordinates. It reports three distance estimates in metres. To compare
them with the first link, divide its raw length by 100, as NavController
does. These estimates are diagnostic only. Tested on computers only.

Lanes now open and close from ahead. At a red light the HUD estimates
a stop line 10 m before the light detected by the camera. Its position
can be several metres off. Tested on computers only.

G65 HUD keeps the slot when a new turn follows a short gap in guidance.
The settings page opens in smaller steps so HUD updates can run between
them. The app can retry a stalled log write up to twice. Road recording
now includes diagnostic data about stalled writes and settings delays.
Tested on computers only.

With **Record road data in logs** on, stalls now include processor
time, time waiting for a processor and major page faults when available.
The HUD logs missing speed values when the reason changes.

The HUD reuses the road calculation within a frame and spaces out
3D vehicle shape updates when the car changes its classification.
The diagnostic log includes a performance summary once a minute
even with road recording off. Tested offline only.

With **Record road data in logs** enabled, the HUD checks which map and
camera data the car provides with and without route guidance. Recorder
version 17 logs road type, path shape summaries and lane information
when available. These checks are read-only and do not change the display.
Availability on this car still needs testing. Keep the logs private.

Road view uses the order of lanes reported by BMW to place adjacent lanes.
It draws each lane 3.5 m wide and keeps the road visible when the car
changes to a known adjacent lane. Tested on computers only.

Optional road recording adds lane positions in the list and timing details
for app stalls. Replaying older road16 logs can understate lateral movement.

When the HUD uses camera measurements for bends, it suppresses bends
against the manoeuvre within 100 m of a turn and straightens the road
within 60 m of a roundabout. BMW pop-ups can cover
different events. The HUD may cover a stock camera warning without a
matching camera alert of its own when **Show over BMW HUD content** is on.
Unconfirmed cameras stay out of the panel.

The app prepares turn graphics in small steps and reuses unchanged pictures.
Road recording is optional. Version 11 includes turn and lane details and a
minute-by-minute summary of CPU usage, memory and timing. It omits street
names, but turn sequences and distances may reveal your route. Keep the
log archive private.

Version 0.6.6 added animated turn panels, lane markings and colour themes.
Road view can show a straight placeholder without cars when BMW withholds
lane geometry. The placeholder does not describe the actual road.
The experimental speed row starts off. BMW's own speed stays visible.
This build has been tested offline only.

Since 0.6.5 the HUD prepares the road view in short steps so its timers can run
during the build. Turning off the projection cancels a pending build.
Tested offline. We have not confirmed whether this prevents the pauses
observed in the car.

Version 0.6.4 fixed how the HUD sends 3D graphics and animations to
the renderer. It also adjusts the camera when approaching a turn and
fits long street names on the turn card. These changes were tested
offline. Brief interruptions under load still need investigation.

Version 0.6.3 fixed missing pairs of left and right lane measurements
in optional road recordings. It also logs road curvature and the
vehicle's validity flags for offline analysis. The HUD still uses the
same checks before drawing the road. Tested offline.

The HUD now renews its 3D scene while sending it to the renderer.
On older renderers, if removing an expired scene fails, the HUD retries cleanup before
rebuilding with fresh data. The HUD log records scene state changes.
These fixes were tested offline.

The app sends fewer updates while driving. The renderer now checks for
a waiting heartbeat before disconnecting a delayed HUD client. The
speed-cover test still expires after 500 ms without renewal. These changes
have passed offline tests. Recovery under load still needs a car test.

The new settings page on the central screen needs an optional mgu-render
installation with wide layout, touch routing and pixmaps. The classic
list remains available and opens if the page cannot be shown.
The new page and controller mapping have not been verified in a car.

Road view can use driver assistance signals for lane markings, lane
change arrows, emergency corridors and warning bands. The app checks
that the counters advance before using coordinated display signals.
Availability on the car remains unverified. The app checks object IDs on each drive before highlighting a car. **Calls on the HUD** starts on.

The renderer keeps a turn and the road together when the HUD slot
remains granted without competing BMW content. It checks queued
renewals before hiding the road and skips unchanged shader values.

The experimental 3D road view requires fresh driving data. If the
renderer stops receiving updates for 1200 ms, it hides the 3D scene.
The HUD updates the hidden scene before requesting its return.

For iDrive 7 with High3 and firmware 030.016.002. Art and glyphs are
included. No separate graphics pack is required. Maps is optional.

1. Choose the normal BMW HUD mode. In **G65 HUD** select **Show G65 HUD**,
   **Turn guidance → Entire route**, **Street names** and **Lane guidance**.
   A previously disabled layout can leave the master switch off.
2. Check that the turn and lane arrows remain visible after a brief
   interruption. Leave **Hide BMW speed (test)** off during normal use.
3. **BMW camera alerts** requires a confirmed event and an enabled signal.
   **Road view (experimental)** starts off. It indicates BMW lane searches,
   changes and confirmed ACC following. Adjacent traffic can appear immediately. Lateral calibration is experimental.
   Do not initiate manoeuvres for this check.
   Missing graphics cannot rule out a vehicle or camera.
4. BMW can still disable the HUD slot. To return to the stock HUD,
   clear **Show G65 HUD**.

## Maps on cluster 0.11.13

**waze-on-cluster 0.21.7** shares CarPlay manoeuvres with local apps
through a read-only socket. The data includes distances and angles.
It excludes street names and geographic coordinates.

With **waze-on-cluster 0.21.6**, Save logs includes the road source
reported by G65 HUD 0.6.26. It also records the street label's word
count category and whether it fits. These events contain no street
names. Earlier versions of the service omit these events.

The service clears old directions when Android Auto restarts. If saving
a layout fails, the previous registration stays in place. The app follows
quick changes of the map destination and reloads driver settings and
restart status when you return to its page.

The service lets idle decoder threads sleep longer. It checks the
connection table every ten seconds while disconnected without incoming
packets. CPU savings still need measuring in a car.

Update **waze-on-cluster to 0.21.7** and **Maps on cluster to 0.11.13**.
Restart the head unit once after updating. The service now follows the
diagnostic log only during a manual recording. This reduces background
work during wireless CarPlay and Android Auto sessions. The update also
restores Android Auto maps over 2.4 GHz Wi-Fi at up to 1280×720.
This build has been tested offline only.

Maps works without G65 HUD. Its legacy embedded HUD directions are
off by default. Choose **Show on → Cluster** if using the standalone
app. Selecting a HUD video explicitly gives the map priority.

On 030 the clock row is the only place for ETA, remaining time and
trip distance. The map shows only the next instruction, road and lanes.
If the clock row is unavailable, the trip summary waits. Choose **At
the top** and **Hide BMW's turn box** for the custom guidance card.
Priority BMW messages can still interrupt the display.

## Road replay (optional)

When parked, enable **Record road data in logs** alongside Road view.
With **Record road** enabled, version 11 can also log nearby objects,
including pedestrians and cyclists, and traffic light codes. These are
diagnostic readings only. The HUD does not draw them. Their availability
and units on this car are unconfirmed.

The recorder logs lane marking types, lane measurements, local curve start points,
speed and heading changes, map curvature statistics and the detected
speed limit to the diagnostic journal. These records can reveal driving
patterns. They omit absolute GPS headings, geographic coordinates and
map link IDs. The experimental speed row can display a speed limit independently of recording.
With BMW camera alerts enabled, version 11 also records counts of nearby
navigation events when BMW content appears. Use the journal for replay.
The renderer no longer writes road samples to its rotating log file.

Only G65 HUD 0.6.27 and Cluster renderer 0.11.26
are needed for recording. Switch recording off after the trip.
The setting persists. The diagnostic journal can include relative
positions, relative speed, selected ACC gap, anonymous track numbers,
marking states and limited curvature diagnostics. Maps can export
these records using Save logs. Save soon after stopping and keep
the archive private. Bend the road is on by default within Road view. It uses the map when the car has a reliable position and heading,
otherwise camera lane measurements. The new rendering has not been tested on a car.
See the [offline replay tool](https://github.com/foxdalas/idrive-apps/tree/card-preview-source/apps/robertn_g65_hud#experimental-traffic-and-local-recording).

## Logs

- **G65 HUD → HUD log → Save logs** requests a shared diagnostic
  archive. Scan the download QR while connected to the car hotspot.
  Without the service the offline QR copies only recent events.
- If Maps is installed, open **Logs** after the issue and select **Save
  logs**. The archive includes the renderer logs. If available, the
  startup snapshot of the logging service also includes up to 700
  filtered events from the HUD app in `g65-hud.log`.

## Other configurations

- On iDrive 8 / 036 the map remains native. During active CarPlay navigation the app can offer a guide panel on a compatible renderer. The cluster decides whether to display it. Trip information is inside the panel. No iDrive 7 slider or Android Auto patch on iDrive 8.
- Lane guidance checks the local catalogue at startup. Unknown formats, ambiguous rows and missing data can leave it hidden. The distance to the destination is optional. Save logs after the test to check delivery.

## Corresponding source

[G65 HUD source](https://github.com/foxdalas/idrive-apps/tree/707572e9099246ec91a757b10956106d4ecddc99) and [Cluster renderer source](https://github.com/foxdalas/idrive-apps/tree/0af1d23dc9e80e5f5a242191bcbc4c369f4f2210) by Robert Nisipeanu and contributors with preview modifications. Run `node release/release.js build robertn_g65_hud` or `node release/release.js build cluster-render` at the respective commit with the project build dependencies. Build the [Maps app](https://github.com/foxdalas/idrive-apps/tree/b7206b951b5c433fd234154793390048c5b422da) with `node release/release.js build robertn_waze_cluster`. Build the [Maps service](https://github.com/foxdalas/idrive-apps/tree/707572e9099246ec91a757b10956106d4ecddc99) with `node release/release.js build waze-on-cluster`. The Store tree unpacks the artifacts and points the native component manifest at the prebuilt files. See LICENSE and bundled third-party notices.
