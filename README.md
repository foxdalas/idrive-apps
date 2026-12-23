# G65 HUD and Maps on cluster preview

In mgu Store, refresh **foxdalas/idrive-apps** on **card-preview**. Use
the built-in source for mgu-deploy. This ID7 preview was tested offline.
Check the settings and display with the vehicle parked.

| What to install | Components from this branch |
| --- | --- |
| Windshield directions | G65 HUD 0.2.7 and Cluster renderer 0.11.7 |
| Cluster card and ETA | Maps on cluster (card preview) 0.11.11, waze-on-cluster 0.20.1 and Cluster renderer 0.11.7 |
| Both | All four components with one shared renderer |

## Cluster renderer 0.11.7

Update Cluster renderer first, then G65 HUD. **Show over BMW HUD content**
is on by default. On High3, the app can request a turn while BMW navigation,
a pop-up or the media list is visible. The turn appears only if KOMBI grants
the slot and moves the previous content out of view. If it refuses, the
renderer yields for that episode. Turn the setting off to keep BMW pop-ups
in front. The app does not replace BMW warning graphics.

## G65 HUD 0.2.7

Road view buffers 400 ms of observations to smooth uneven delivery.
The app drops expired vehicles and withdraws ACC indicators when the
source stops confirming them. New options include the next junction's
lane row, a countdown bar and an experimental own-lane marker (off by
default). The bar and marker require BMW guidance. A recalculation
symbol can appear for up to 20 seconds while BMW updates the route.

While parked, open HUD log and choose Save logs. Connect to the car
hotspot and scan the download code. This uses the optional archive
service from waze-on-cluster. Offline codes only contain recent events.
After a long outage, Road view waits for at least 500 ms of steady data before
returning. Turn guidance does not wait for the road.

A delayed BMW reply no longer disables landmark or junction queries
for a minute. A rejected frame update withdraws the app and logs the
failure instead of marking the image as delivered.

Navigation changes are coalesced immediately. Short-range instructions
enter faster, and interrupted guidance resumes at full opacity. Road
view filters small measurement reversals with motion enabled. Long
street labels use common abbreviations when needed.

Motion now gives a confirmed successor a 500 ms transition when more
than 80 m away. Road view can show tunnel, toll and border symbols during
BMW guidance. Availability depends on the events supplied by the car.

Enable Road view and motion for adaptive perspective on fresh traffic
data. The view can briefly pull back between linked turns. Turn motion
off for fixed perspective. Native BMW guidance can add a named junction
with Road view and street names enabled. Directions support two labelled
route icons and explicit lane dividers and special lane labels.
These features were checked offline, not on a vehicle.

While parked, open HUD log and choose Save logs. Connect to the car
hotspot and scan the download code. This uses the optional archive
service from waze-on-cluster. Offline codes only contain recent events.
After a long outage, Road view waits for at least 500 ms of steady data before
returning. Turn guidance does not wait for the road.

A delayed BMW reply no longer disables landmark or junction queries
for a minute. A rejected frame update withdraws the app and logs the
failure instead of marking the image as delivered.

Navigation changes are coalesced immediately. Short-range instructions
enter faster, and interrupted guidance resumes at full opacity. Road
view filters small measurement reversals with motion enabled. Long
street labels use common abbreviations when needed.

Motion now gives a confirmed successor a 500 ms transition when more
than 80 m away. Road view can show tunnel, toll and border symbols during
BMW guidance. Availability depends on the events supplied by the car.

Enable Road view and motion for adaptive perspective on fresh traffic
data. The view can briefly pull back between linked turns. Turn motion
off for fixed perspective. Native BMW guidance can add a named junction
with Road view and street names enabled. Directions support two labelled
route icons and explicit lane dividers and special lane labels.
These features were checked offline, not on a vehicle.

A delayed BMW reply no longer disables landmark or junction queries
for a minute. A rejected frame update withdraws the app and logs the
failure instead of marking the image as delivered.

Navigation changes are coalesced immediately. Short-range instructions
enter faster, and interrupted guidance resumes at full opacity. Road
view filters small measurement reversals with motion enabled. Long
street labels use common abbreviations when needed.

Motion now gives a confirmed successor a 500 ms transition when more
than 80 m away. Road view can show tunnel, toll and border symbols during
BMW guidance. Availability depends on the events supplied by the car.

Enable Road view and motion for adaptive perspective on fresh traffic
data. The view can briefly pull back between linked turns. Turn motion
off for fixed perspective. Native BMW guidance can add a named junction
with Road view and street names enabled. Directions support two labelled
route icons and explicit lane dividers and special lane labels.
These features were checked offline, not on a vehicle.

Navigation changes are coalesced immediately. Short-range instructions
enter faster, and interrupted guidance resumes at full opacity. Road
view filters small measurement reversals with motion enabled. Long
street labels use common abbreviations when needed.

Motion now gives a confirmed successor a 500 ms transition when more
than 80 m away. Road view can show tunnel, toll and border symbols during
BMW guidance. Availability depends on the events supplied by the car.

Enable Road view and motion for adaptive perspective on fresh traffic
data. The view can briefly pull back between linked turns. Turn motion
off for fixed perspective. Native BMW guidance can add a named junction
with Road view and street names enabled. Directions support two labelled
route icons and explicit lane dividers and special lane labels.
These features were checked offline, not on a vehicle.

Motion now gives a confirmed successor a 500 ms transition when more
than 80 m away. Road view can show tunnel, toll and border symbols during
BMW guidance. Availability depends on the events supplied by the car.

Enable Road view and motion for adaptive perspective on fresh traffic
data. The view can briefly pull back between linked turns. Turn motion
off for fixed perspective. Native BMW guidance can add a named junction
with Road view and street names enabled. Directions support two labelled
route icons and explicit lane dividers and special lane labels.
These features were checked offline, not on a vehicle.

Enable Road view and motion for adaptive perspective on fresh traffic
data. The view can briefly pull back between linked turns. Turn motion
off for fixed perspective. Native BMW guidance can add a named junction
with Road view and street names enabled. Directions support two labelled
route icons and explicit lane dividers and special lane labels.
These features were checked offline, not on a vehicle.

Road view reuses the unchanged road and camera or bend panel. It still
redraws moving vehicles on each new frame. No settings have changed.

The cue grows in stages as the maneuver approaches and emphasizes
the distance in the final 80 m. The 3 km, 300 m and 80 m thresholds
are High3 adaptations based on displayed distance. The app does not
infer completion from zero distance.

Street names include a compact shield for a leading route icon with a
readable number. A plus sign gives the distance after the first turn.
Only confirmed close pairs get the distance. For BMW guidance, Road view
can show chevrons for a reported single bend before the next instruction.
Their shape does not measure severity. A camera takes precedence.

For iDrive 7 with High3 and firmware 030.016.002. Art and glyphs are
included. No separate graphics pack is required. Maps is optional.

1. Choose the normal BMW HUD mode. In **G65 HUD** select **Show G65 HUD**,
   **Turn guidance → Entire route**, **Street names** and **Lane guidance**.
   A previously disabled layout can leave the master switch off.
2. **Animate guidance and traffic** controls the entrances of the turn,
   lane arrows, lane schematic and lead vehicle, and motion between
   confirmed positions. A late turn close to the car appears immediately.
3. **BMW camera alerts** requires a confirmed event and an enabled signal.
   **Road view (experimental)** starts off. It indicates BMW lane searches,
   changes and confirmed ACC following. Adjacent traffic requires two
   matching opposite changes. Lateral calibration is experimental.
   Do not initiate manoeuvres for this check.
   Missing graphics cannot rule out a vehicle or camera.
4. After a normal BMW pop-up, the renderer can now resume navigation
   when the cluster reports the compact card parked and the ordinary
   one back in front. The BMW HUD mode and priority messages still apply.
   BMW owns the base HUD, speed, signs and alerts. Clear **Show G65 HUD**
   to stop the optional cues.

## Maps on cluster 0.11.11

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
Only the two new components, G65 HUD 0.2.7 and Cluster renderer 0.11.7,
are needed for recording. Switch recording off after the trip.
The setting persists. The rotating renderer log can include relative
positions, relative speed, selected ACC gap, anonymous track numbers,
marking states and limited curvature diagnostics. Maps can export
these records using Save logs. Save soon after stopping and keep
the archive private. There is no live road curvature display.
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

Built from [the combined preview source](https://github.com/foxdalas/idrive-apps/tree/5c82cf9900e10401fe4d7f29af877928a9029051) by Robert Nisipeanu and contributors with preview modifications. Run `node release/release.js build robertn_g65_hud robertn_waze_cluster waze-on-cluster cluster-render` with the project build dependencies. This branch unpacks the four artifacts and points the native component manifest at the prebuilt files for the Store's repo tree format. See LICENSE and bundled third-party notices.
