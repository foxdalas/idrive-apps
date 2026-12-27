# Changelog

## Unreleased

## 0.6.27

**Roundabouts no longer look like a U-turn.** Without a route of its own the car's
map expects you to go all the way round, and 0.6.26 drew just that. The road now
leaves the roundabout by the exit CarPlay names:

- The shape of the ring and of the road out comes from the car's map, the exit from
  the phone. The road stays the same one all the way through, instead of being
  redrawn as you leave.
- The same at a turn: the road bends into the street the phone names. Before, there was
  a plain straight lane until you had turned.
- And at forks and exits of a motorway: the road takes the side the phone names.
- Where the map has no shape for the road out, the road ends in the ring at your
  exit. Where the exit is not known, the plain lane is drawn, never the way round and back.

**More from the phone itself**, with Maps on cluster 0.21.7 or later installed. This goes
beyond the G65, which draws neither road nor blue line for a phone's route:

- CarPlay's distance to the turn in metres, not rounded to 100 m, places the road's bend.
- The angles of all roads of a junction, where the phone gives them, are laid over the
  map's: that tells two exits or two streets close together apart.
- The view goes in on the turn as you get near, as the G65's does with BMW's own route.

Without Maps on cluster, or with Android Auto, the HUD uses what BMW passes on, as before.
Whether an iPhone fills in all the angles has not been seen on a drive yet.

**A steadier picture:**

- Standing or crawling, the road stays as it is. Before, it changed into a
  straight lane and back at every stop, because BMW withholds its own then.
- No more jerk after a turn off a long straight road: the part behind the car went
  missing there, and the view turned at once.
- On a long road, the map's next streets are now known in time. Before, only once the
  car had left it.

## 0.6.26

**Roundabouts.** On the drive of 27 Dec 2026 the road broke up in them:

- The road now keeps the shape of the roundabout all the way through. Before, it
  turned into a straight lane as soon as the car's map named less than 50 m
  ahead, which it does in nearly every roundabout.
- No more stray pieces of road: the road ends where the map's ends, as on the
  G65, instead of running straight on across the picture, and the part behind the
  car ends too.
- When the map gives more of the road, it is there at once and the blue line grows
  on along it, as on the G65.
- An exit that bends right after the roundabout is no longer taken for leaving
  the route, which showed the plain lane without the blue line.

Where CarPlay gives no text for a turn, the line under the distance stays empty,
as on the G65. Before, it named the road you were on.

The exported log now says which road was drawn, and whether the street name of a
turn fitted its panel, without the name itself.

Not yet tried on a car.

## 0.6.25

**BMW's messages no longer take the HUD, of whatever level.** Until now a
collision or pedestrian warning, a request to take over, a lane departure or
a Check Control message made the app clear the HUD for BMW's own picture. Now
the turn, the road and the speed row stay. **BMW's warnings then stay off the
windshield where the app has the HUD: watch the instrument cluster and listen
for the sounds.** The instrument cluster can still take the HUD by itself.

- When the car asks you to take over, the 3D scene shows it as the G65's does:
  the car ahead blinks red, and so do its bracket and the light on the lane.
  When it warns of leaving the lane, that lane line changes its colour.
- The turn no longer stays away for a whole route after one failed attempt.
  On the drive of 27 Dec 2026 BMW's own card stood on the HUD for seven
  minutes because of that. Needs Cluster renderer 0.11.26.
- With **Show over BMW HUD content** on, the app asks again over a pop-up that
  stays, instead of once.

Not yet tried on a car.

## 0.6.24

The 3D road now goes by the G65's own rules for which road it shows and how it
turns:

- A turn is seen coming: the road starts to turn well before the car is in the
  corner. In 0.6.23 it turned only right at it.
- Without a route, and off the motorway, there is one plain straight lane, as on
  the G65. The lanes beside yours and the bends are gone there. On motorways they
  stay, with a route or without.
- Where a phone's route leaves the way the car's map expects, the plain lane is
  shown without the blue line. As long as only the phone has a route, this can
  happen at many turns.
- With only near turns shown, the road and its blue line are also there while the
  next turn is still far off.
- Changes of the road's shape are eased as the G65's animations are.

Tested on made-up maps, not yet on a car.

## 0.6.23

The 3D road now runs along the points of the car's own map, as on the G65, so a
90° turn and a roundabout have their real shape, and the road just driven turns
away behind the car. Before, it could only curve gently.

- Where a phone's route leaves the way the car expects, the road is drawn
  straight on from just before the turn.
- When the car is not sure of its place on the map, the road follows the
  camera's lane line as before, without a jump.
- As before, the other roads at a junction are not drawn.
- When Cluster renderer restarts during a drive, the 3D road comes back. Before,
  it stayed away until the road was next lost and found.

Tested on made-up maps, not yet on a car.

## 0.6.22

With the G65 projection on, the app now gets as much of the processor as Maps on
cluster, no more. Switched off again, it keeps that until it restarts. Before, a busy head unit let it wait for up to 2.2 s
and the road stood still. Needs Cluster renderer 0.11.25; restart the head unit
once after the update. The log says whether it worked (`processor group: …`).

Record road data in logs: at a junction the app asks the car's map for the shape
of one road that leaves yours, and logs whether it came. The G65 shows the start of
such roads. Nothing changes on the HUD yet.

Not yet tested on a car.

## 0.6.21

From the drive of 27 Dec 2026, on which the picture stuttered, went out three
times and showed bends that were not the road's:

- The road's bends come from the car's own map, as on the G65, while the car is
  sure of its place on it. They start where the road's do, also in town, and
  one can follow another. Otherwise the camera's lane line is used, now only
  as far as it was seen.
- The lines' dashes no longer jump when the head unit is busy (with Cluster
  renderer 0.11.24).
- When the app has to wait for the processor, the road stays: it first reads
  what the car sent meanwhile. Before, it took the road away for up to a
  second after each such wait. The road and the car on it now outlast a wait of up to
  2.4 s (with Cluster renderer 0.11.24), cars and distance cues 1.2 s as before.

The log now says which processor group the app runs in, and why the map is not
used when it is not. Not yet tested on a car.

## 0.6.20

Record road data in logs: when the car's own lane could not be drawn, the
recording shows that lane and no longer a newer one. Nothing changes on the HUD.

The app takes less of the head unit's processor, with the same picture:

- Record road data in logs no longer listens to two of the car's sources whose
  questions the last drives have answered. They sent some 130 messages a second,
  more than half of all the app received.
- Of the two largest messages, the road view and the lane lines, the parts that
  the app never used are no longer unpacked.
- With only the car's icon on the HUD, standing still, the app wakes up half as
  often.

The log now says once a minute how many messages the app received and from where.
Not yet tested on a car.

## 0.6.19

Fixed: the G65's stop line went away just as the car came to stand at the
red light. Below some 8 km/h the car's own road view is withheld, and the
line went with it. On a route it now stays, on the generic road that stands
in, until the light changes.

Record road data in logs: the shape of the road ahead from the car's map is
now read whole. The map gives one point in each value of its answer and the
app read the first value alone. It is recorded in metres and degrees, as
before; the HUD does not use it yet. The recording also says why a road was
not drawn when the car reports no usable lane of its own.

## 0.6.18

Record road data in logs: the car's map gives the shape of the road ahead
without a route too, but the app could use only one point of each answer.
The recording now says why, in counts and metres; no place is recorded.
Nothing changes on the HUD.

## 0.6.17

A lane that begins or ends now comes from ahead, as on the G65: the road
widens or narrows in the distance and that place runs towards the car
within a second. It used to appear or vanish along its whole length at
once. A lane the car reports for a moment only goes back the way it came.

Fixed: in a lane change the road could vanish for a second, and come back,
because the car sets its place in the new lane to the middle at that
moment. The road now goes on.

New: the G65's stop line. At a red light the camera sees ahead, a bright
bar lies across your lane where to stop, and the ACC carpet ends at it. A
green light, a yellow one or a light for a turn lane alone shows nothing,
as on the G65. The G65 has the line's place from its map; here it is
worked out from the distance to the light, so it can be some metres off:
stop where the road tells you to.

New: **Show over BMW HUD content** also works without a turn, for the road
picture and the speed row, over BMW's pop-up and the media list. On 26 Dec
2026 such a pop-up kept the HUD for 58 s. It needs Cluster renderer 0.11.21;
BMW's safety warnings always stay. Clear the setting to keep the pop-ups.

Not yet tried on a car.

## 0.6.16

From a drive on 26 Dec 2026 with 0.6.15:

- A new turn right after a short gap in the guidance no longer costs the
  HUD. The slot was given back to BMW's own display then, and the picture
  was gone for 2.6 s.
- Opening the settings page no longer holds up the HUD in one go. Its
  first opening is made in short steps, the longest 48 ms instead of 172
  on a computer. It is the likeliest cause of a stall of 2.4 s, not a
  proven one.
- The log goes on when a write to the flash never ends. Such a write
  probably ended the log of that drive after a minute and a half.
- With **Record road data in logs** on, a stall also names the settings
  page, and trouble with the log file is recorded.

Not yet tried on a car.

## 0.6.15

For finding the last stops of the app: with **Record road data in logs**
on, a stop of a second or more now also says how long the app had no
processor and how many memory pages had to be read from storage for it.

The HUD log no longer repeats every minute that the car sends no speed, set
speed or limit for the speed row. It says so once.

Best with Cluster renderer 0.11.19, which has the HUD back about a second
sooner after a layout change of the instrument cluster. Not yet tested on a
car.

## 0.6.14

Fixed: a vehicle could keep its old shape in the 3D scene when the car
named it twice within a second, for example first a car and then a lorry.

Changed: the road is worked out once for each picture, not twice. What is
shown stays the same.

Changed: once a minute the log now says how much of the processor the app
uses, also with **Record road data in logs** off. The recording has the car
send over three times as much, so leave it off when you are not collecting
a drive for the logs. Not yet tested on a car.

## 0.6.13

With Cluster renderer 0.11.17 the 3D scene stays up to
1200 ms through a stall of the app, as on the G65.

**Record road data in logs** now also records other sources of the car's map
and camera, to find out which of them tell the road and its lanes without a
route: the kind of road the car is on, the path ahead and its shape, the lane
on the map, and up to five lanes the camera sees side by side. Each record
says whether a route ran. No place, road number or name is recorded, nothing
is changed in the car and nothing new is shown. Whether this car offers any of
them is not known yet. Not yet tested on a car.

## 0.6.12

Fixed: the lanes beside the car's own are now drawn. The car sends their
middles as 0 and places them by their order, from left to right, so the road
view had dropped every one. Not yet tested on a car.

Fixed: in a lane change the road now moves under the car by the whole width
of a lane and goes on into the new one, when the car reports that lane too.
It had moved by about a third of that and then vanished for a second.

Changed: lanes are drawn 3.5 m wide, as on the G65, instead of following each
change in the measured width, so the road is rebuilt far less often.

Changed: **Record road data in logs** also keeps each lane's place in the
car's list and, when the app stood still, how many steps it took meanwhile.

## 0.6.11

Changed: the app writes its log in the background. Three times on one day
the app stood still for 4 to 6 seconds, once just after its start, and the
projection went dark until it was back. Twice it had just written to that
log, which had it wait for the head unit's storage; whether that was the
cause is not proven. **Record road data in logs** now records how long such
a stop took and in which step of the app. Not yet tested on a car.

Fixed: one object in the car's data without a place, or two under one
number, took the whole road off the projection. Now only that object is
left out, as on the G65. The recording says why a frame was turned down.

**Record road data in logs** now also records the lanes beside your own and
the objects on them as the car sends them. The car named a second lane now
and then in the drives so far, but the HUD never drew one: its check of the
lane's place turned down every one, and no log said why. Not yet tested on
a car.

## 0.6.10

Fixed: the projection flickered and the lanes were missing on the motorway.
Whenever the app stood still for half a second the renderer hid the 3D
road, and the app made all of it again, which took up to three seconds and
loaded the head unit further. The road now stays as it is and shows again
at once. Needs Cluster renderer 0.11.16; with an older one it works as
before.

Fixed: just before a turn the road could bend the other way, because the
camera follows the road you are about to leave. Within 100 m of a turn the
road no longer bends against it, and within 60 m of a roundabout it is
straight.

BMW's own speed-camera warning is now covered like the other pop-ups while
**Show over BMW HUD content** is on. The HUD's own camera panel had nothing
to show in that drive: the navigation did not name the camera BMW warned
of. With **BMW camera alerts** and **Record road data** on, the log now says
what the navigation had, unreliable cameras included, when BMW content
comes up. Those are not shown. Not yet tested on a car.

## 0.6.9

Fixed: the 3D road and the moving turn panels could disappear until the
app was started again. When the app stood still for half a second, the
renderer hid the 3D scene, as it should, and refused what was sent until
the app had caught up; the app took those refusals for a defect and gave
up on both. In a drive on 25 Dec 2026 the panels went at the start of a
route and the road ten seconds later, for the rest of the drive. Now both
come back on their own within seconds. Another failure of the road, the
panels or the dock row is tried again too, up to three times in a row.

The app also stands still for the renderer less often: it reports before it
draws a turn's pictures, not after, and while it makes the 3D scene.

The renderer's log now says whether the 3D scene and the moving panels are
up. Not yet tested on a car.

## 0.6.8

**Record road data** now also records two things the car may know and this
HUD does not show yet: the objects around the car, with people on foot and
on bicycles and the way each faces, and the traffic lights the camera sees.
A drive with them in the log will tell whether the car sends them and in
what units and codes; without that they are not drawn. A person is recorded
as a class, a place beside the car and a size, nothing more.

**Lighter drawing (test)**, on the classic settings list, has the display
draw the 3D road with less work: a cheaper way to smooth the edges, and no
redrawing while nothing moves. It should look the same, and is there to be
compared on the windshield; it is off again at every start. Needs Cluster
renderer 0.11.14. Not yet tested on a car.

## 0.6.7

The first turn after the start no longer waits for its pictures. The
own-lane arrow was worked out pixel by pixel at that moment, and the
panels' fonts and backgrounds were made then too; the arrow now comes with
the app and the rest is made ahead, a little at a time. Pictures that have
not changed are no longer compared with the last ones on every tick. In a
replay of the drive of 25 Dec 2026 on a computer the work of a usual tick
fell by about half. Nothing looks different.

**Record road data** now also records the turn the HUD shows (its kind,
direction, distance and lanes, never a street name), so that a drive can
be played back with its route, and once a minute what the app costs the
head unit: time, processor load and memory. The turns and distances
together can show which way you drove, so share such a log only privately. Neither is measured or kept
with the recording off. Not yet tested on a car.

## 0.6.6

The turn panels, the lane row and the bend chevrons now move as the G65's
do, and the renderer plays it, so the motion no longer depends on how busy
the app is. A new turn grows into its place; when a turn is passed, the
next one flies down from the small panel and takes over; the lane row
fades in and out. The panels have the G65's soft dark background and no
outline any more. Needs the Cluster renderer that Road view needs; with
an older one the panels are drawn as before, without motion.

Road numbers show as navigation's own signs in the turn panels, where it
has a picture of them; otherwise they stay text.

**Own lane marker** is now on by default and drawn as the G65 has it: a
blue arrow over the lanes, with a paler copy that runs to the lane to
take. Only BMW's own route has it. **Next junction lanes** is now off by
default, as the G65 shows no such row there.

The car's icon alone no longer takes the HUD on a route while there is no
turn to show. A BMW warning is no longer lifted by a road frame that is
older than it.

A panel is never shown with the previous turn's picture when the renderer
is slow to take the new one: the old panel then goes, and the new one
comes in once its picture has arrived.

**Hide BMW speed (test)** now also gives way when the car's speed comes in
a frame that has no road to draw. It takes the car's word that it stands
only from messages that count on without a gap, not from a few old ones
said again and again.

**Record road data** also records the car ahead as the car's own sensors
report it. Nothing of it is shown. BMW hides the cars together with the
road when it is not sure of the lane; the recording is to show whether
this source could fill that gap.

None of this has been tested on a car.

New and off by default: **Speed row (experimental)**, on the classic
settings list. It draws the G65's dock row: your speed, the speed you set
for cruise control with its icon, and the speed limit, with the G65's
animations. It stands right above BMW's own speed, which stays, so trust
that one. Whether a car sends an app these numbers is not known yet. What is
missing, old or unclear is left out at once, and the status line says what
that is. It never asks for the HUD by itself. Not yet tested on a car.

When the car asks you to take over, everything of ours now goes at once,
the turn and the car icon too, until the car takes the request back. Before,
only the road went. The app hears of it with Road view or the speed row on.
Not yet tested on a car.

The 3D road view now draws the painted lane lines, as the G65 does:
dashed, solid and double lines, kerbs and road edges. Dashes come towards
the car as it drives. The car's camera had reported the lines all along;
the app threw every report away because it misread the marks that say
which values are valid, and it never asked for the kind of line.

The road also bends the way the lane ahead does. **Bend the road** is now
on by default; it can be switched off on the classic settings list.
Neighbouring lanes and the cars on them appear at once. Before, the app
first waited for two lane changes to learn which side is left.

The places and bends of the lines were checked against the recording of
the drive of 25 Dec 2026. That recording does not hold the kind of line,
so whether the car reports it is not known yet: without it the lane stays
unpainted. The road recording now includes it. Not yet tested on a car.

**Position without a route** shows the G65's own car icon, in 3D with its
shadow, at its place in the scene. The flat arrow over a wide blue bar is
gone: the G65 has no such bar. The icon now also stands there on a route
from the start, not only once the road has been seen.

The car icon leans into bends, as the G65's does. BMW's data does not say
in which unit or direction it reports the turning, so the app works it out
on each drive from the lane ahead and the GPS heading. The icon stays
level until that fits, which takes some bends each way. Not yet tested on
a car.

The road view's animations now follow the G65's more closely. The green
distance carpet and the lane lines speed up and slow down as they grow.
The road dims under the big lane change arrow, and shifts gently for an
emergency corridor. When ACC asks you to drive off, waves run out over
the carpet; this is BMW's own prompt and does not mean the way is clear.

The car a lane change waits for, and the car a lane change warning is
about, can now be marked on the road. BMW's data does not say whether its
two sources number cars the same way, so the app checks this on each
drive and marks a car only while it holds. Not yet tested on a car.

**Colours** is a new group on the settings page: the G65 themes Efficient,
Sport, Pure and Personal, the last with its 20 colours. A theme sets the
light under a turn and the colours of the 3D road, at once. The HUD now
starts with Efficient, the G65's own default, so the light under a turn is
a deeper blue than before; Personal with colour 1 is the old light. The 3D
road and what lies on it now use the theme's colours, as on the G65: the
road is lighter than before. Not yet tested on a car.

**Hide BMW speed (test)** can now show its box when the car stands. It
relied on the road view for the car's speed, and BMW withholds that view
when the car crawls or stands. It now also uses the car's own standstill
signal. The status line says why the box is or is not shown, and so does
the HUD log. It is still only a test: it goes off when the car moves. Not
yet tested on a car.

The road no longer disappears for long stretches on a route. BMW withholds
its road view when it is not sure of the lane, for 31 % of the drive of
25 Dec 2026. As the G65 does without road geometry, the HUD then shows a
plain straight lane. It is not the real road: no cars and no bends. BMW's
warnings still clear it at once. Not yet tested on a car.

While a route is being calculated, the HUD shows a card in the G65 style
instead of BMW's own message. The app had nothing to show between the
start of a route and its first turn, so it gave the HUD back and BMW's
route panel came forward. The logs of 25 Dec 2026 show that panel appear
0.1 seconds after the app let go; they do not record what it said. Not
yet tested on a car.

## 0.6.5

The app no longer stands still while it makes the 3D road view. It read
and checked all of the view's data and sent the whole view in one go, and
again after every interruption; meanwhile it could not tell the renderer
that it was still there. It now reads only the data it uses, prepares it
before the first road appears, and makes the view in short steps. In a
test on a computer the longest single piece of work fell from about 145 ms
to about 25 ms of processor time. What is drawn is unchanged.

The logs of the drive of 25 Dec 2026 show the app silent for 2.5 seconds
twice, once right after the view was made again. That this work was the
cause is likely but not proven. Not yet tested on a car.

## 0.6.4

The 3D road view now shows what was missing on the car: the own-position
icon, the lane keeping lines, the route ribbon, the ACC carpet and the car
ahead. Up to 0.6.3 only the road itself appeared. The head-up display
refused some of the data because it was not complete, dropped values that
were sent as a movement but did not move, and kept only one of several
movements that shared a number. The view also starts from the normal
distance when it appears on the way to a turn, and closes in as the turn
comes nearer.

Long street names on the turn card are abbreviated (Carretera to Ctra.),
then drawn slightly smaller, and only then cut, keeping the road number at
the end. A name without a distance uses both lines.

Found in the logs and photos of the drives of 24 and 25 Dec 2026. Tested
with the app's tests and a preview that now follows the display's rules,
not yet on a car. The 3D view can still disappear for about a second when
the head unit is busy.

## 0.6.3

The optional road recording (Record road data in the log) now records
the left and right lane boundaries together. Since 0.6.0 those records
were lost: the renderer refused them because one number in them had a
fraction. It also records the road's curve as the car sends it. On the
drive of 24 Dec 2026 the car did send a road model, but marked it in a
way the app takes for "invalid"; the next recording is to show whether
the numbers can be trusted. Nothing on the HUD changes: the 3D road
still bends only from data the car marks fully valid. Tested on a
computer, not yet in a car.

## 0.6.2

Road view's 3D road no longer vanishes right after it appears. On the
head unit the Cluster renderer takes longer to read a new 3D scene than
the half second it waits for the app's "still alive" signal, so it hid
the scene while it was still being made (the drive of 24 Dec 2026 on
0.6.1). The app now repeats that signal inside the scene as it sends it.
If the renderer hides the scene anyway, the app now always answers it,
removes the old scene (trying again up to three times if that fails) and
makes it again from new data; before, the 3D road could stay away until
the next reconnection. The HUD log (Maps →
Logs) now also names the 3D scene's states: made, shown, hidden by the
renderer, answered, and why it stopped. Tested on a computer, not yet
in a car.

## 0.6.1

Stopping road recording now closes each map subscription only once,
even if the HUD already stopped that feed because updates arrived too
quickly. Tested on a computer. Still to be checked in a car.

## 0.6.0

The HUD does less work on the head unit. With Road view it sends the
Cluster renderer about 60% fewer bytes and a quarter of the socket
writes while driving, and with nothing on the HUD it wakes about half
as often. A new distance on the turn card takes about a fifteenth of
the drawing it took. Nothing on the HUD looks different.

A new settings page on the central display, drawn by mgu-render inside
the app's own page: the settings in six groups, switches and choices
that move as you change them, help for the setting in focus, and a live
picture of the head-up display with your settings (your current turn
and lanes while a route runs, an example otherwise). Touch and the iDrive
controller both work. mgu-render stays optional: the page needs
mgu-render with its wide page layout, touch routing and images, and
without them, or whenever the renderer stops, reports an error or does
not confirm the page, the app opens the familiar settings list, which
stays under About → Classic list. The page is light on the head unit:
its picture of the head-up display redraws and sends only the part a
change touches (a tenth to a fifth of it for one setting or a new
distance), and each frame of its motion takes a quarter of the work to
build.

Experimental Road view can bend its road: a new setting, **Bend the road
(experimental)**, off by default, on the classic settings list (About →
Classic list). With it on, when the car reports a
valid and new lane shape, the road, the lanes, the cars and the ACC and
lane cues follow it smoothly, and the road eases back to straight when
the shape stops being valid. It is unverified on a car and may bend the
wrong way. With it off the road stays straight as before. Either way the
app's log now names the field and the value the car sent when a shape is
rejected, and the bend it would draw.

**Record road data in logs** records more, for working out the shape of
the road and for a speed limit later on. With Cluster renderer 0.11.11 it
also logs: the left and right edge of your lane as the car's older lane
signal sends them, five times a second, beside how the car is turning;
exact counts of how often the newer road signals were fully valid; whether
the assisted driving view's road data is offered at all; how curved the
map says the roads around are; and the speed limit the car reads from
signs. Numbers only: no positions, road or link names, or identifiers.
Nothing of it appears on the HUD, the speed limit included, and nothing
is recorded unless you turn recording on with Road view.
`tools/check-recording.html` and `tools/replay-road.js` read the new
records. Tested on a computer with made-up values; nothing of it has been
recorded in a car yet, and some of these signals may not be available to
an app.

On the head unit the app now measures how much it still has to send to
the Cluster renderer. The head unit's Node.js does not report it the way
newer versions do, so the limits on it never applied in the car: a
3D road scene could pile up without bound, and the app's "still alive"
messages had no limit either. Now both work in the car: the scene stops
queueing past 4 MB and the "still alive" messages keep going behind it,
stopping only when the renderer has stopped reading. Tested on a
computer with the head unit's Node.js 8 and with Node.js 18, not yet in a
car.

## 0.4.0

Experimental Road view uses fresh driver assistance signals for lane
markings, lane change arrows, the emergency corridor, lane change
warning bands and the motorway lane layer. A steering takeover or lane
departure warning temporarily hides the road. The app does not highlight
cars by assistance object ID because the IDs have not been verified on
the car. Road view remains off by default.

Optional road recording now logs source availability, sample timing and
the reasons for discarding lane geometry. It also checks older lane
marking feeds. Turn recording off after the test.

## 0.3.0

With the Cluster renderer that is installed now, the HUD keeps drawing
the turn and lanes in the new layout instead of stopping; standing over
BMW's own HUD content, the dock band and the speed test need the
matching renderer.

The call card never shows a caller from an earlier call, never comes
back after the call ended, and goes if the phone stops reporting the
call. With Calls on the HUD off, the app reads nothing about calls.
Turning the setting off and on, a late name after a call ended, or
another call's events can no longer bring back an old caller or keep a
finished call on screen.

The second manoeuvre's panel now always shows a distance when navigation
gives one: the distance between the two turns when it can be measured,
otherwise its own distance. Its text is in the G65's dimmer colour.

New **Hide BMW speed (test)**, off by default and off again at every
start: while the car stands, a black box with a TEST label covers the
cluster's own speed on the HUD, to find out whether the app can draw
there. It needs the car to confirm that it stands and the turn to be on
screen, and switches itself off when the car moves. A speed reading
that reaches the app late never counts as standing, motion removes the
box the moment it is reported, and once the car moved the box stays off
until you turn the setting on again. Needs the matching Cluster renderer.

Bend chevrons and the dock band now appear at once, as in the G65,
instead of fading in. The turn panel and lanes still animate in.

The HUD now draws the G65's own manoeuvre panels and lane row, in the
G65's own places, its whole HUD picture set just above the cluster's own
speed: its arrows and lane icons, the BMW TN UI and BMW
Numerals UI fonts at the G65 sizes, its panel backgrounds and lane
backplates, the countdown bar beside the lanes and the own-lane arrow
below them, at full G65 size. The second manoeuvre sits above the first,
smaller, as in the G65, and a new manoeuvre enters from there. Needs the
matching Cluster renderer.

New **Calls on the HUD** (on by default): a call card in the G65 style
shows a ringing, dialled, active or held call with the caller and the
call time. During a route it sits left of the turn arrow, which stays.
Names and numbers are never written to the log.

Colours now come from the G65's own HUD design tokens: lane arrows,
the own-lane arrow, the countdown bar, the dock band, the dark halo,
bend warnings, secondary text and the Road view scene. Lanes you should
not take are drawn in the G65's grey-blue.

While a turn is shown, the G65's dock band glows faintly across the
HUD behind the lane arrows, as in the G65. It stays above the
cluster's own speed and speed limit. Needs the matching Cluster renderer.

Bend chevrons now use the G65's own artwork for each of the four
tightness steps, included in the app.

**Own lane marker (experimental)** is now the G65's own-lane arrow: it
starts under your lane and glides over 2.5 s to the lane navigation
wants you in. With motion off it goes there at once.
The app installs again. 0.2.8 asked the head unit to read two
navigation profiles that on iDrive 7 030 can only be written, and the app
manager refused the whole update (generateSomeipInterfaces), keeping the
older version. The request is gone and a test now checks every manifest
attribute against what 030 offers. Bend chevrons show the default
tightness until another curvature source is wired.
The app now carries the G65 head-up display's 3D scene: its road, vehicle,
ribbon and assistance models and textures, converted from the G65 scene and
checked against their hashes before use.

The 3D scene draws the G65's camera view and its generic road (one lane
from behind the car to 150 m ahead), faded in and out with the G65's
scene types and masked at the top of the frame as in the G65.

With driving assistance on, the 3D road shows the lanes the car reports:
your lane and the lanes beside it, following the car sideways smoothly
between reports. The car does not say what kind of line separates the
lanes, so no lane lines are painted (as in the G65 for unknown lines).

The G65 ego icon floats above the road, leaning into turns, tinted green
while the assistance holds the car and yellow to red ahead of a sharp
bend; with ACC on, the G65 distance carpet runs from the icon to the
car ahead, growing and fading as in the G65.

The car the ACC follows appears on the 3D road as the G65 draws it: the
G65 model of its class (car, van, truck, motorbike or bicycle) with its
ground shadow and the green ACC bracket; it blinks red on a takeover
request.

With route guidance, the G65 blue route ribbon runs along your lane from
the car, growing ahead and fading in and out as in the G65, with a white
point at the destination and a running light during lane changes. The 3D
camera moves as the G65's does: it swings down towards a turn as you
approach it, previews the next turn, and widens the outer lane lines.

Lane keeping shows as the G65 draws it: a line on each edge of your lane,
growing ahead and fading in and out, white on standby, green while the
car keeps the lane and yellow when it warns, wider in the turn and
preview views. An automatic lane change shows the G65 lane-change arrow
(grey while the car waits for a gap, green while it changes lanes). The
G65 lane-change warning bands, emergency-corridor band and hands-off
walls are ready but stay hidden: the car's feed for them is not read yet.

Road view is now the G65 3D scene on the HUD, in place of the 2D road
picture: the road and lanes, the car ACC follows, the ACC carpet, the
lane lines and the route ribbon, with the G65 camera moving towards a
turn. Camera, bend and call panels stay where they were, over it. The
bend warning now tints the 3D icon yellow to red. The scene is removed
while BMW shows a warning or another app uses the HUD.

The 3D scene is drawn with the Cluster renderer's 3D pipeline: smoothed
edges (four samples a pixel), and only the parts of the scene in use
cost the display anything.

In the 3D road view the car ACC follows, its ACC carpet and the lane
lines now show (they never appeared on the car), and a car whose data
has run out goes at once instead of staying on the road. If the 3D scene
fails or the Cluster renderer refuses it, only the 3D road goes; the
rest of the HUD keeps running. The app reports the road view as shown
only once the HUD really shows it.

The 3D road view now looks as the G65 scene draws it: the dark blue
road, lane lines with the G65's dash pattern, the edges fading into the
screen's border, the narrower route ribbon, the slimmer lane-keeping
lines and lane change arrow, the brighter ACC car, and the icon's shadow
under it. A test compares the scene with reference pictures of the G65
scene.

With a Cluster renderer that leases the 3D road, the road is hidden
within half a second if the app stops responding, instead of standing
frozen on the HUD, and comes back by itself once the app runs again,
drawn from new data: the old, frozen picture never shows again.

When the 3D road is made again while a turn is on the HUD (after a
renderer hiccup or a pause of the app), the HUD no longer gives way to
BMW's own content for a moment and the turn stays.

## 0.2.8

The turn's approach phase now follows BMW navigation's guiding step, as
in the G65, within one phase of what the distance shows. Bend chevrons
hide when the turn is right ahead and for 3 s after it is passed.

Bend chevrons now appear only within 200 m, stay 3 s after the bend,
and do not appear while ACC is regulating, as in the G65.

Bend chevrons get steeper for tighter bends, in four steps as in the G65,
from the curve radius BMW navigation prepares for the driver assistance.
Where the car sends no radius, the usual chevrons stay, and a radius is
never carried over to another route.

The app log records how much faster than BMW navigation's estimated
speed you approach a bend, the G65's bend speed warning level. It is
not shown on the HUD until it has been checked in a car.

Turns, bend chevrons and camera notices have a soft dark halo behind
them, as in the G65, so they stay legible over BMW content on the HUD.

The following manoeuvre now shows next to the turn whenever navigation
lists one, however far away, slightly larger, with the distance between
the two when it is known, as the G65's second panel does.

Lane arrows are larger, 32 px as in the G65, below the turn. Rows of
seven lanes are reduced to fit. This needs the next Cluster renderer.

A new turn replaces the previous one in a single 500 ms animation, as in
the G65: the old arrow moves down to the right and grows as it fades
while the new one comes in, also close to the turn. Turn off Motion to
skip it.

When BMW navigation recalculates the route, the HUD keeps the last turn
for 3 s and then clears until the new route's first turn, as the G65
does, instead of showing a circular arrow for up to 20 s.

For diagnosing missing speed camera notices, the app log now records
how many events BMW navigation returns for each query, and once per
route what a camera query with unreliable events and alerts returns.
Nothing new is shown on the HUD.

## 0.2.7

Road view flickers far less. It is drawn 0.4 s behind the car's
camera data and moves smoothly between two received frames, so a late
frame no longer blanks the lanes and the car ahead. After a short gap
the picture continues without fading in again. A vehicle disappears as
soon as the next received frame no longer has it. When frames stop
coming, vehicles keep moving for at most 0.2 s while they fade out, and
are never drawn more than 0.3 s past their data.

New setting **Show over BMW HUD content**, on by default. G65 turns now
stand over BMW's own HUD navigation, BMW pop-ups such as camera alerts
and the media list instead of waiting for them to go. The car decides:
if it keeps BMW's content in front, the app gives way until that content
goes, and the status says "BMW refused, yielding". BMW safety warnings
always stay. Switch the setting off for the previous behaviour.

The lane row can show the lanes of the following junction, smaller,
beside the current ones, and a countdown bar that empties as you
approach the junction. The bar appears only on BMW navigation, once
its value moves steadily, and disappears when it stops. An optional
blue marker under your own lane (Own lane marker, off by default)
appears only when BMW navigation reports a lane position that has
proven consistent and zero-based on the route, and hides 3 s after BMW
stops confirming it. The next junction's lanes go 10 s after BMW last
sent them. Each can be switched off separately.

Bend chevrons now cover S-bends, shown as the first bend's chevrons
followed by the opposite ones, and stay while you are inside a bend,
without a distance.

While BMW navigation recalculates the route, the HUD shows a
recalculation symbol in place of the turn instead of going blank, for
up to 20 s, until the new route's first turn arrives.

Road view shows more ACC states: the selected gap as green bars ahead
of your car while ACC regulates without a vehicle ahead, grey bars on
standby and dimmer while you override it. Contradictory states and the
drive-off request draw nothing. Takeover requests stay BMW's own
warning. ACC status in road view switches all ACC cues off.

Lane arrows that combine several directions, lane class labels and lane
separators are no longer cut off at the top or bottom of the lane row.

## 0.2.6

Keep the turn arrow and lane row through a step that lapses for one
poll. They become transparent for up to 2 s and return without a new
entrance. A failed camera or curve query no longer delays the turn
poll. A lane row that arrives just before its new step is kept. A
camera panel survives one timed-out poll, and a failed camera query is
retried sooner. In road view, a late frame hides its vehicles at once
but no longer wipes the road. A fresh frame within 1 s continues
without a new fade-in. The road timing baseline follows slow clock
drift. The renderer lease is renewed even while a picture is being
written.

Use less CPU while nothing is shown: repeated vehicle notifications no
longer run a display update, and the update rate drops from 20 to 4
per second until there is a route, a road view or a picture.

## 0.2.5

Scale the lane and vehicles independently. Smooth the distance response
of motorcycles. Check all four front boundaries and include field-level
diagnostics when geometry recording is enabled.

## 0.2.4

Save diagnostic archives from HUD log through the optional Maps logging
service and show the running HUD version. Wait for steady road data
after dropouts and skip standalone cursor-only popups with Position off.

## 0.2.3

Keep landmark and junction queries enabled after a temporary BMW
timeout. Withdraw the HUD and report rejected image updates during
turn transitions and interruptions.

## 0.2.2

Update guidance as soon as a navigation event burst arrives. Shorten
close-range entrances and restore interrupted turns at full brightness.
Dampen small fluctuations in road and vehicle geometry with motion on.
Ease the lane-change cue, vehicle entrance and confirmed ACC gap marks.
Abbreviate long street labels and preserve trailing route numbers when
space permits.

## 0.2.1

Animate confirmed maneuver changes and new lane recommendations.
Synchronize side boundaries with observed traffic. Add camera entrances,
the G65 European ferry icon, and optional BMW tunnel, border and toll
symbols. Record short HUD grants interrupted by another window.

## 0.2.0

Road view adjusts perspective on approach and briefly widens between
confirmed close turns when motion is enabled. BMW guidance can show a
named intermediate junction. Lane guidance adds reported separators,
closed lanes and special lane labels. Show up to two numbered road
shields when space permits.

## 0.1.9

Reduce CPU use in Road view by reusing the static road and panel artwork.
Compare changed pixels in whole words and preserve the original color
rounding when composing a frame.

## 0.1.8

Adapt the turn cue to four approach phases. Enlarge the distance in the
last 80 m when it fits. Keep the same HUD layers through phase changes.
Report phase transitions without street names or distances.

## 0.1.7

Show road numbers from labelled guidance icons and the distance between
two close turns when available. Improve street fitting, roundabout exits,
lane emphasis and turn transitions. Road view can show a reported BMW
bend before the next maneuver. Camera alerts take priority.

## 0.1.6

Show independent lane edges, seven vehicle classes and confirmed ACC
following with the selected gap. Distinguish lane search from an active
BMW change. After two verified opposite changes, show lateral positions
and up to two adjacent vehicles. Improve transitions between turns.
Add an optional local road recording for offline replay.

## 0.1.5

Load the HUD log page before opening it. Send the eight recent events
first, keep them visible if the QR preview fails and refresh after an
HMI reconnect. Show when a BMW pop-up or list is active.

Resume guidance when a BMW route delivers its first readable turn late.
Keep confirmed road or camera information available while the first
turn is missing, without requesting navigation priority for it.
With the matching renderer, recover after the compact roadbook moves
back into the background.

In experimental Road view, follow one confirmed vehicle in the current
lane. Smooth fresh samples with animation enabled, use four rear views
from the G65 windshield assets and clear withdrawn or stale detections.
Keep camera alerts in place while the lane signal changes.

## 0.1.4

Use one native settings page for turns, street names, lanes, BMW camera
alerts, optional road view and position, motion and startup. Preserve
disabled settings on upgrade. Remove instrument layouts, engine readouts,
themes, calibration and sample scenes from the installed app.

Open HUD log to see recent display events or copy them with a phone
using an offline QR code, even when Maps is absent.

Keep the turn and lanes through short traffic update gaps. Start the
entrance when the renderer reports a grant. Show a delayed close turn
immediately. Retire withdrawn lane data and ignore late duplicate sources.
Use the included HUD digits for roundabout exits and numbered stops.

## 0.1.3

On the touch screen, show instrument position and size relative to the
centred layout. Use the same drawn chevron as other selectors in Readouts.
Keep kW and Nm capitalisation. The windshield renderer is unchanged.

## 0.1.2

Use the G65 turn entrance and road labels, fit the lane arrows below
the street, and correct the text baseline. Show only supported readouts
in the layouts and centre previews. The idle marker now starts off.

Request BMW speed and section camera events separately from guidance.
An optional test view shows a schematic of the current lane and detected
vehicles when suitable position data is available. Both require Cluster
renderer 0.10.14. Speed, signs and alerts remain with the instrument cluster.

## 0.1.1

The instruments can receive the gearbox programme, engine power and
torque, tyre pressures and tyre temperatures on equipped cars. The app
clears these readings when their provider disconnects and waits for
confirmed pressure and temperature units before displaying tyre data.

## 0.1.0

A separate windshield app for the 030 High3 HUD. Choose G65 guidance or
a dashboard, follow the drive mode, and adjust street names, lanes and
the position marker. The app uses the head unit's vehicle and navigation
services and does not require Maps on cluster. The instrument cluster
continues to draw the base HUD and all factory warnings.
