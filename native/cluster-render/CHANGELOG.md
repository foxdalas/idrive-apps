# Changelog

## 0.11.26

- **A turn on the HUD is offered again.** When the display did not take the
  G65 HUD's turn in the place of BMW's card, the card had the HUD to the end
  of the route. On the drive of 27 Dec 2026 the display dropped the turn's
  scene 9 ms after it had fetched it, and fetched it again by itself: seven
  minutes of BMW's card. Such a drop is now tried again after 0.25 s, up to
  three times; a refusal after 8, 16, 32, 64 and then every 128 s.
- **The G65 HUD gives way to no BMW message** (its `over_stock`): any pop-up in
  0x321 and any list in 0x322 is stood over, not only the two known ones, and
  asked over again after 2, 4, 8, 16 and then every 32 s while it stays. What
  the instrument cluster shows, a warning included, no longer hides the HUD.
  Where the cluster disables the HUD slot itself, ours waits for it as before.

Not yet tried on a car.

## 0.11.25

- **The G65 HUD app gets the processor share of Maps on cluster.** BMW runs
  Store apps in a group that a loaded head unit gives little, and the app that
  draws the road waited up to 2.2 s for its turn on the drive of 27 Dec 2026.
  A small helper (`cluster-render-level`) moves that one app's process to
  the level of this service and of Maps on cluster when the app asks
  (G65 HUD 0.6.22), and no higher. Other apps are refused. The app's memory
  limit stays BMW's. Not on iDrive 8.

The helper starts working after one restart of the head unit. Not yet tried on a car.

## 0.11.24

- **Animations go on where they are.** An animation may say which moment its
  first key stands for (`since`). The renderer then starts it from where it
  would be by now, however long the message waited. On the drive of 27 Dec
  2026 the head unit was so busy that the app ran 14 to 29 ms late on
  average, and by more than 50 ms in up to 16 % of its ticks. The road's
  dashes were sent again every second or less, and each time jumped by what
  the car had driven meanwhile.
- **A short stall no longer takes the whole road away.** Without news from
  the app for 1.2 s the 3D scene still loses the cars, the distance cues and
  the warnings. The road, and the car on it, now stay until 2.4 s
  (`scene_long`). On that drive the app waited 1.3 to 2.2 s for the processor
  seven times, and the scene went out three times.

Not yet tried on a car.

## 0.11.23

Packing a moving map takes less of the head unit's processor, with the same
bytes on the cluster: a block whose two colours come out as they were is not
sorted into them a second time. On a computer 6 to 19 % of the packing's time
with map-like pictures, nothing with pure noise. Not yet tried on a car.

## 0.11.22

BMW's HUD pop-up (0x01000600) no longer has the HUD for a second or two
before the standalone HUD, with its **Show over BMW HUD content** on. The
renderer asks the display to take the pop-up off at the first word of it,
as it does with BMW's map on the cluster. The display still keeps the HUD
slot locked for about 0.75 s, so the HUD can be empty for that time; the
picture then comes back at once, without being loaded again and without the
1.5 s wait. If the car puts the pop-up back, the picture is asked for over
it as before, about a second sooner. BMW's warnings are never touched.

Not yet tried on a car.

## 0.11.21

With its **Show over BMW HUD content** on, the standalone HUD now asks to
stand over BMW's pop-up (0x01000600) and media list without a turn too, for
its 3D scene alone. On 26 Dec 2026 that pop-up covered the scene for 58 s
on a drive without a route. As with a turn: one request for each pop-up,
nothing visible until the display has parked BMW's content, and BMW's
warnings always win. Once a pop-up we stood over has gone, the next one gets
a request of its own; before, it was given way to.

Not yet tried on a car.

## 0.11.20

When the standalone HUD's app stands still, its picture is hidden after
2.5 s as before, but its layers and the HUD's slot are now kept until 5 s:
the app's next word shows them again at once. On 26 Dec 2026 a stall just
over 2.5 s made the renderer drop everything, and the HUD was back 3.5 s
after the stall had ended. BMW's warnings and pop-ups still take the HUD
at once, and an app that ends is still released at once.

Not yet tried on a car.

## 0.11.19

When the instrument cluster changes its layout it takes the HUD slot away
for about 0.7 s. The standalone HUD's scene is now kept through that and
back after about 0.8 s. On 26 Dec 2026 it was released instead 16 times
out of 20, and fetching it again made that 1.8 s, five times in a row at
17:40. A BMW pop-up or a stock instruction still takes the HUD at once.
A scene whose slot is not given back is released after a second at most;
before, it could stay asked for and hidden.
With a turn handed over from the stock guidance nothing changes yet.

From the same drive: 0.11.18's shorter packing made no difference that can
be measured on a phone's map (161 ms of processor time a second at 1930
KB/s; 154 before).

Not yet tried on a car.

## 0.11.18

Less work for the same picture, on a head unit short of CPU:
- a block of the map made from the same pixels as the one beside it is no
  longer packed again. Packing is the largest cost while the map moves. A
  moving test map took 45 % less of it, one with 2 % noisy pixels 13 %,
  pure noise the same as before; what a phone's map saves is not measured
  yet. The bytes are the same;
- the connection the pictures go over is found in the kernel's table once
  and then read no further than its line, ten times a second, instead of
  every connection of the unit each time.

Not yet tried on a car.

## 0.11.17

The standalone HUD goes dark far less on an overloaded head unit. On
25 Dec 2026, in the minute and a half from 19:00:50, its app stood still 27
times for 0.7 to 2 s:
- after 12 of the 14 times the HUD was then given up, for 2 to 10 s, as if a
  BMW pop-up had come. Wanted again within its linger, the HUD is now known
  as ours. A real pop-up still has it at once;
- the 3D lease is 1200 ms, not 500: the time after which the G65 empties its
  driving scene when no data comes. 15 of the 27 were shorter.

That minute played back through the app and this service on a computer: the
scene is dark for 6 s, not 87 s. Not yet tried on a car.

## 0.11.16

The standalone HUD no longer flickers when the head unit is overloaded.
Each time its app stood still for half a second the service hid the 3D
scene and refused every update, so the app had to make the whole scene
again; on a motorway on 25 Dec 2026 that happened 82 times in one drive,
and making it again kept the unit overloaded. An app that says `scene_keep`
in its hello now has its updates taken while the scene is hidden, and the
same scene shows again with its next answer.

The guarded HUD target:
- waits up to 1 s, not 250 ms, for KOMBI to confirm the slot. On a loaded
  unit the confirmation came 600 ms late: the HUD gave up the turn's place,
  and BMW's speed-camera pop-up kept its own;
- asks again, less and less often, when KOMBI leaves the navigation slots
  disabled and empty. The HUD had stayed dark for 4 min 45 s;
- is no longer hidden by the reduced layout the instrument cluster shows
  for a Check Control message, such as the seat-belt reminder. KOMBI still
  takes the HUD itself when it needs it;
- stays on when a route ends, where it was dark for 2 s.

The HUD's road recording no longer fills cluster-render.log. Not yet tried
on a car.

## 0.11.15

A stall of the standalone HUD past its 500 ms 3D lease could cost it its
graphics for the rest of the drive. While the lapse waited for its answer
the service refused every `bind`, also of flat layers that have nothing to
do with the 3D scene, and answered whatever followed for a layer it had
just refused with "no such layer", which reads like a defect. A flat
layer's sheet is now bound, and what follows for a refused layer is refused
for the lapse as well.

The log names the first 20 refusals of each HUD connection, and the HUD's
input line says whether its 3D scene and moving panels are up (`scene=`,
`panels=`). Not yet tried on a car.

## 0.11.14

Experimental, off unless an app asks: a canvas can choose the lighter way
to be drawn for itself. `resolve` `filter` averages its four samples with
one filtered read instead of four, and `rest_ms` lets it rest while
nothing in it moves; until now both were settings of the whole service in
cluster-render.conf. The hello says `canvas_light` 1. The standalone HUD
uses them for a test the driver switches on, to compare the picture on the
windshield. Not yet tried on a car.

## 0.11.13

Layers and mesh parts with the same shaders share one compiled program, and
up to 48 programs nothing uses any more are kept. The standalone HUD's 3D
scene has 38 parts of 18 programs: it compiled 38, and all of them again
whenever the scene was made again. It now compiles 18, and none again.

## 0.11.12

The standalone HUD's 3D scene no longer has to vanish and be made again
when the service itself was slow. A renewal of its 3D lease was given the
time at which the service's pass began, so in a pass longer than the 500 ms
lease, such as one compiling the scene's shaders, it counted as expired
once read. It now counts from when it is read. A client that stops renewing
still loses its scene after 500 ms, and moving vehicles of the 2D road view
are kept no longer than before. The drive of 25 Dec 2026 had five such
lapses, one of them during a build of the scene; that this was their cause
is not proven, and it has not been tried on a car.

## 0.11.11

Experimental, off by default: a canvas nothing moves in can rest
(`canvas_rest_ms` in cluster-render.conf; 0, the default, leaves every
canvas drawn as before). The display draws every canvas without `once` 60
times a second while something shown samples it, whether or not its picture
changes: the G65 HUD's two 4-sample canvases are 115 Mpx a second of the
instrument cluster's GPU, standing at a light as much as driving. With
`canvas_rest_ms` above 0 such a canvas rests while no animation plays in it
(of its layers, or of a value they follow) and no canvas it samples moves:
the display draws it in the flushes that change something in it and not in
between, and every frame again from the flush that starts the next
animation, until that many ms after that one's last key
([Canvases](PROTOCOL.md#canvases), "At rest"). A looping animation or
`time` 1 keeps a canvas drawn every frame, the frame guard counts a resting
canvas by its draws, and iDrive 8 never rests one. It is off because the
service only estimates when an animation ends (when it sent it plus its
last key, by the head unit's clock): the display plays it on its own clock
and reports no end, so a display running further behind than the time set,
or one that paused, could keep a frame before the animation's last until
the next change. It has not been tried on a car. `make bench` with
`--rest 1000` prints what the display would draw in the HUD's canvases:
with the car standing 0 Mpx/s for 115, with the scene moving 115 either
way.

A mesh layer in a canvas that draws nothing no longer clears the canvas's
depth buffer. Each mesh layer with a depth-testing part cleared depth at
the start of its pass, drawn or not, and in a canvas of 4 samples that is
four times the canvas's pixels a layer a frame: the G65 HUD keeps an
element a layer, most of them hidden at any time, and 7 of its 14 clears a
frame (323 Mpx a second of 645, by `make bench`'s count of the passes) were
for layers with nothing to draw. Nothing drawn changes: a layer that
tests depth clears it first, as before (iDrive 7; on a target itself, and
on iDrive 8, as before).

`canvas_resolve = filter` (cluster-render.conf, iDrive 7) resolves a canvas
of 4 samples with one bilinear sample a pixel in place of four exact
reads: a quarter of the copy pass's texture reads. It is off: a GPU's
filter rounds the average its own way (Mesa's is one step of 255 low on
more than half of a noise picture's values, and the same wherever a
pixel's four samples are equal), so the default stays the exact copy until
the two have been compared on a car.

The service's render pass takes less from the heap with canvases on a
target: under the G65 HUD's load 1,252 allocations a second for 1,576, and
187 for 345 with the car standing (`make bench`).

`hud_alive` takes a new optional field, `geo16`, for the G65 HUD's opt-in
road recording: one record of plain integers, logged as `G65 geo16 ...`
([PROTOCOL.md](PROTOCOL.md), beside `road16` and `curve16`). Only from the
split G65 client (the hello now says `geo16`), only 2 to 24 integers of
up to 6 digits in at most 128 bytes, the first 1 to 9, and one record
every 140 ms at the soonest: at most 8 lines and about 1.3 KB of log a
second whatever a client sends, about 0.5 KB with the app's own pace.
Anything else is dropped without a word and without touching the
heartbeat. The log file's limit is unchanged (512 bytes a second after a
64 KB reserve, the lines past it counted in its "left out" note and kept
on stderr, so in the journal). Tested on a computer, not in a car.

A G65 HUD client is no longer released for a heartbeat the service had
not yet read. The service judged the heartbeat before reading what the
client had already sent, so when a pass of its own came late (busy with a
3D scene build on a loaded head unit) it released a client whose heartbeat
was waiting on the socket. The release is now judged after that read, as
the 3D lease already was. Moving vehicles past their 500 ms still go
before it, however long the gap: a heartbeat waiting behind them does not
keep their old pictures. Tested on a computer, not yet in a car.

## 0.11.10

A canvas of 4 samples is at most 1024 a side. It is drawn in buffers of
twice each side, and a 2048x64 one passed every check and asked the
display for 4096-wide colour and depth buffers, past the 2048 that
GLES 3.0 guarantees. It is refused now rather than made with fewer
samples than asked: a client reads the error and chooses
([Canvas samples](PROTOCOL.md#canvas-samples)). The G65 HUD's canvases
are 800x240.

Three small holes closed. A `part` refused for its `count`, `visible` or
`order` left the part made, so the corrected op was answered `part 1
exists`: those fields are checked before the part is made now. While the
3D lease is held, a frame for an asset a composite samples was still
written, so a resumed scene showed held geometry with newer textures: it
is refused as the composites' other updates are. And the speed-test
cover's ref stayed reserved after its client dropped the cover and used
the ref for another layer, refusing the next cover (`reserved HUD test
rectangle`): the ref is released on the drop and on reuse.

The 3D lease is judged after the client's queued messages are read. When
the service itself was held up for more than the lease, the renewals the
client had sent in time sat unread in the socket while the lapse was
declared: the scene was hidden and the G65 HUD answered with a teardown
and a full rebuild, the heaviest load there is, for a delay that was not
its own. A lease can now outlive its 500 ms by less than the service's own
stall and never by more ([3D lease](PROTOCOL.md#3d-lease)).

The frame guard bills a target's canvases only for the time they were
there. A target that stayed shown for its other layers while it had no
canvas (the 3D scene dropped, the turn card left) kept the guard's clock
standing, so the first sample after a canvas came back counted the whole
gap as drawn and as a full window: a step to 30 a second 10 ms after the
scene returned. A canvas made after the loop had slept was billed for the
sleep the same way. Time with no canvas now counts as time off the
display, a scene file alone the same, and the time between two samples is
billed at what was drawn at the first of them.

The guarded HUD no longer blanks for 1.5 s when the G65 HUD's turn appears
or ends beside its own 3D scene already shown. The turn's coming and going
changes the hand-off owner, and every change of owner started the settle
that protects the stock roadbook's hand-over: the target was released as
"yielded to a pop-up" and asked for again `yield_ms` later, though no stock
content was anywhere. The settle is now kept for the cases with stock
content in play, or with the target not shown
([3D composites and the hand-off](PROTOCOL.md#3d-composites-and-the-hand-off)).

An effect layer's shaders are counted against the display's uniform
vectors as a mesh part's are, on a target and in a canvas. An effect with
`uniform vec4 u_big[5000]` was taken and left to fail on the display,
holding up the target's scene; it is refused now (`the effect's fragment
shader's uniforms take 5000 vectors; the display takes 224`), and so is one
the count cannot size.

The count of a part's uniform vectors can no longer be slipped past by the
preprocessor. `#define U uniform` and `U vec4 u_big[5000];` was counted as
nothing, and so were a function-like macro that declares, a `#define` of a
type or of a uniform's name, `#undef`, a continued line, a `#define` after
a comment and a declaration behind a line comment ended by a carriage
return. Such shaders are refused now, with the reason
([Instance data](PROTOCOL.md#instance-data)). Three legal forms that were
refused are counted: `uniform vec4[4] u_a;`, `#define N (4)` and
`const int N = 4;` as an array's size.

The frame guard no longer counts time it should not. Before, a sample that
reached back past the 5 s window was counted whole, and so was the time a
target spent off the display (the HUD giving way to a pop-up). The G65
HUD's two canvases cost 115 Mpx/s of the default 125 Mpx/s budget, so one
pop-up made the window read up to 128 Mpx/s and paced them at 30 a second
for the rest of the drive: at that level the step back up needs 80% of the
budget, which they never meet. Paced canvases are redrawn by a flush each,
30 flushes a second from the head unit in place of none. Now a sample
counts only for its part inside the window and the time off the display
counts nothing (`make bench`: 43 flushes and 48 wake-ups a second down to
13 and 18).

Frame guard: canvases stepped down for the head unit's CPU come back up.
The step up asked for the canvas area at the rate above to be within 80% of
its budget whatever caused the step down, so the G65 HUD (115 of 126 Mpx/s
every frame) stayed at 30 a second for good after one spike of render
time; after a step down for the CPU the area now has to fit the budget
itself. Time off the display no longer counts as time within budget
either: a target back from a pop-up stepped up on an almost empty window
and down again 5 s later.

A canvas paced by the frame guard, or drawn once with a rate, no longer
wakes the service every millisecond while its target is held for a layer's
write (a video frame the upload budget refused): 61 wake-ups in 2 s of
hold where there were 1,969.

A uniform set to the value it already has is not sent to the renderer
again: no call into RAMSES, no flush for it, and a canvas drawn once is not
redrawn for it. A value set after an animation of that uniform, or in a new
scene, is sent as before. The G65 HUD sets `u_FadeIn` and `u_FadeOut` to
the same value with every sample (`make bench`: 61 uniforms a second set in
the renderer down to 43).

## 0.11.9

`scene_refresh` takes `discard: 1` (hello `scene_discard: 1`). It ends a
lapsed 3D lease's hold but leaves the expired composites hidden. Before,
a refresh always showed them again at once, so a client that remakes its
scene showed the old one, as it was when the lease lapsed, until its next
writes arrived (60 ms and more when its socket was slow).

A leasing G65 client whose lease passed with no 3D composite to hide no
longer makes the service loop wake every millisecond until the heartbeat
expires. The deadline is checked once and then set aside until a renewal.
A composite made before the renewal is hidden as it comes.

The guarded HUD's hand-off to the G65 turn no longer breaks when the 3D
scene exists. Before, the first mesh, effect or canvas layer in id order
made the turn ineligible. Making or remaking the scene beside a shown turn
then changed the hand-off owner, which started a settle and a "yielded to
a pop-up" release. Now the client's own 3D composites are left out of the
decision and follow the target's state. Another client's mesh still
disqualifies the hand-off (PROTOCOL.md "3D composites and the hand-off").

A canvas whose pace change failed on one pass, and whose putting back
failed too, no longer stops drawing. Before, a canvas going from every
frame to paced was never redrawn while its retries failed. When the guard
went back to every frame, the request and the last pace taken agreed, so
the mixed passes were never repaired. Both RAMSES backends now report
mixed passes. The canvas redraws every frame while its passes are mixed,
counts as drawn every frame, and asks again every 100 ms until every pass
agrees.

The uniform count reads a `#define` used as an array size whole. Before,
`#define LANES 2 + 1` counted 2. Now an expression, a function-like macro,
an empty value or a continued line sizes no array, so a part that uses one
is refused. Comments after the value are allowed. Sizes past 32 bits are
refused and the total saturates.

A part_set update that the service refuses no longer changes what the C++
and Node clients send again after a reconnect. Each update carries a `seq`.
The error carries that seq and the part's state as the service holds it.
The client then rebuilds its copy from that state and the updates sent
after it. The clients also refuse a count past the part's instances or an
order outside -1000 to 1000 before they send or keep anything. A reconnect
sends a part's state before its geometry.

A G65 HUD client whose hello has `scene_lease: 1` holds a 500 ms lease on
its 3D composites: its mesh layers and the layers it draws in or from a
canvas. The lease is renewed by `scene_refresh` or `hud_alive`. If the
producer stalls, the service hides them within about 500 ms instead of
leaving them until the 2500 ms heartbeat expiry. It does not drop them,
and it sends `scene_expired` with an epoch. Updates that it reads before
`scene_refresh` with that epoch are refused, so a stale queue is not shown
late. The refresh shows the composites again as they were. Nav instruction
layers keep their own rules. The hello reply gives `scene_lease`
(PROTOCOL.md "3D lease").
The G65 HUD's speed-test cover ends cleanly: when its lease lapses the
service removes only the cover it accepted, never another app's layers
that happen to sit at the same place, clears the test so the app has to
ask for it again, and no longer wakes every millisecond until the HUD
heartbeat runs out. A cover that comes after its lease ran out is
refused instead of shown for a moment.

The frame guard holds canvases drawn once too: their redraws for changes
count against the budget and come at most at the guard's rate, the changes
in between drawn together, and a canvas sampling a paced one is drawn again
only when that one is. Its documentation says what its two figures are: an
area proxy for the GPU and the wall time of the target's render, neither a
hard cap.

A canvas the renderer does not let the frame guard pace (or stop pacing)
goes on drawn as it was, counted so, and is asked again until it takes;
before, it was counted as paced while still drawn every frame, or left
with some passes paced and some not.

A mesh part's uniform count never falls short of what its shaders
declare: array sizes are numbers or `#define`s of them, and a shader with
a struct or block uniform, an array of arrays or a size it cannot read is
refused instead of passed uncounted.

A part's `count`, `order` and `visible` come back together after a
reconnect, however they were sent (the C++ client kept only the last
`part_set`), and a `part_set` the service refuses changes nothing of the
part (its order did change before).

The C++ client's `cr::Geometry` keeps `indices` fifth: the new
`texcoords1`, `texcoords2` and `colors1` come after it, so code that fills
it as a five-member aggregate sends its indices as before.

A client gone with a canvas sharing another's buffers now takes both: the
one shared stayed behind before, holding its memory and a canvas slot for
the run.

For a test in the G65 HUD, its box over the cluster's own speed can stand
beside its turn over BMW content, only while the app says the test runs.
The box goes at once when the app stops saying so, stops answering, or
has not said so for half a second, and nothing else can draw in its
place.

The hello says `g65_frame: 1`, so the G65 HUD knows this renderer takes
its new layout; with an older renderer the app still draws.

On High3, the G65 HUD's layers in the G65's own layout (its manoeuvre
panels, its lane row with the own-lane arrow, and its dock band, a
full-width glow behind the lanes, above the cluster's own speed) can take
part in a turn handoff.

A mesh part can carry a second and third texture coordinate and a second
colour (`a_texcoord1`, `a_texcoord2`, `a_color1`, mask bits 8, 16 and 32
of a geometry message), so a converted 3D model keeps its full vertex
format. The hello says `attributes: 2`.

Per-instance data in uniform arrays: a part draws only the instances in
use (`count`, sent with the part or later with the new `part_set`), and a
hidden part costs the cluster's GPU nothing. A mesh layer takes up to 256
parts (16 before), a client's mesh layers 1,024 together, and the index
bounds count what is drawn. A part whose shaders declare more uniform
vectors than every GLES 3.0 GPU links (256 vertex, 224 fragment; the hello
says both, `cluster-render.conf` raises them) is refused before it can
fail on the cluster. PROTOCOL.md "Instance data" shows how to split the
G65 road's 1,600 lane pieces over parts.

Canvas passes: a canvas can draw in the buffers of one made before it
(`share`), each keeping its own picture, so the G65 HUD's road and driving
passes take one depth buffer; a canvas of `samples` 4 is drawn at twice
each side and resolved to the exact average of its four samples, the
equivalent of the G65's 4x multisampling, both canvases together within a
client's half of the pixel memory; and a mesh layer's parts draw in the
order given (`order`). The hello says `canvas_share`, `canvas_samples` and
`part_order`. PROTOCOL.md "Canvas passes" maps the G65 passes.

A frame guard holds what a target's canvases cost a second, the cluster's
GPU by the pixels they draw and the head unit's CPU by the service's
render of the target, to budgets in `cluster-render.conf`: past one, the
service's own canvases are drawn less often (30, 20, 15, then 10 a second)
and come back once well within it; stock content and the service's
priority are never touched. Clients get a `frame_cap` event, and the
status a `frames` line.

## 0.11.8

When the cluster disables the HUD slot, the HUD layer is hidden from
that report on and its client is told at the next update, instead of
being drawn until the client releases it. It stays hidden until the
slot is enabled again with the HUD mapped, even if both reports arrive
together.

On High3, the G65 HUD's larger lane strip (32 px lane arrows, below the
turn) can take part in a turn handoff, like the previous one.

## 0.11.7

On High3, the G65 HUD can now show its turn over BMW's own HUD
navigation, a BMW pop-up (which may be a camera alert) and the media
list, when the app asks for it, including a pop-up that interrupts
guidance already on the HUD. The turn appears only once the car has
moved BMW's content out of the way. If the car keeps BMW's content in
front, the HUD gives way as before until that content goes, with no
repeated attempts. BMW warnings always stay on top.

The G65 HUD status line also logs the raw lane position index and the
lane count, to learn how a car numbers its lanes.

## 0.11.6

On High3, offer and keep G65 HUD turns when slot 0x302 still lists
the unmapped navigation ID after a route restart. Before this, the
HUD could stay hidden for the rest of the route.

## 0.11.5

On High3, keep an already granted HUD turn while a repeated instruction
is checked with the cluster lane strip visible. A parked turn card
blocks a pending handoff until the slot is clear.

## 0.11.4

On High3, let a ready G65 turn resume from compact phone guidance after
a pop-up. Wait for the cluster to park the old instruction and grant the
HUD before drawing. Log the active window alongside camera status.

## 0.11.3

On High3, keep a confirmed HUD turn when the cluster changes only its
lane layout or a stock turn card is parked behind it. Hide the turn
while checking a repeated navigation event for up to 250 ms. Warnings,
foreground stock guidance and other pop-ups still take priority.

## 0.11.2

Accept rate-limited road replay records and geometry diagnostics when
recording is enabled in G65 HUD. Discard malformed records separately
from the HUD heartbeat.

## 0.11.1

Resume High3 HUD navigation after a BMW pop-up when both the map change
and the slot table confirm the compact roadbook is parked again.
Report the active pop-up or list while waiting. Accept bounded timing
and target change counts from G65 HUD for troubleshooting.
## 0.11.3

Recover from a failed overlay and keep other layers visible when an app sends an invalid frame or display setting.

## 0.11.2

Route shutdown signals through the renderer’s event loop even when logging is enabled, so the renderer can release its display slots and disconnect cleanly.

## 0.11.1

On iDrive 7, the map can still appear when the instrument cluster refuses
a different panel and a display reply is missing or delayed.

## 0.11.0

An app that hosts the map can name the place for its turn card there, and the
map's producer is told where.

## 0.10.15

On 030 retry a failed initial HUD scene load up to three times while
the normal navigation request is still valid. Expire stale traffic
independently of the turn for clients that support separate timeouts.
Keep the ETA row clear of ordinary BMW lane arrows while it is in use.
Report the guide target state to Maps and preserve warning priority.

## 0.10.14

Support the standalone High3 app's separate road and camera layer and
lane strip below the turn. Use a short heartbeat timeout while showing
moving road data. Report road and camera source states in the renderer
log. Retain the existing Maps layer positions.

## 0.10.13

Let the standalone G65 HUD app on 030 High3 take the place of the optional
Maps marker and turn layers. Other HUD apps and an explicitly selected HUD
map keep priority. Expire the standalone layers on loss of its heartbeat.
Recognise an active route in the initial High3 slot table after a restart.
Wait for confirmation from the cluster before displaying the turn.

## 0.10.12

Advertise layout 2 for the guarded 030 HUD and check the same two
instruction rectangles at upload and composition. Mixed preview versions
leave the optional marker and turns off.

## 0.10.11

On the 030 preview, fetch the normal lane cover while ETA is already
shown. Use it only once the top map card shows lane recommendations.
Allow the next junction to reuse a confirmed fetch and stop retrying
an unused one if the display drops it.

## 0.10.10

Keep the normal BMW lane strip covered during a 030 slot handoff while
the map card displays matching recommendations. Reuse the turn cover
between routes. Avoid a feedback loop when High3 disables its other
navigation slots. Keep an offered HUD turn invisible until the display
confirms the handoff and stop retrying an unconfirmed overlay.

## 0.10.9

On 030, act on the normal turn at startup once the display confirms our
guide is parked, the slot lists the turn and its foreground event is fresh.
Log the HUD roadbook and pop-up slot states when projection is blocked.
Report a guarded HUD wait reason to clients, including the quiet interval.

## 0.10.8

Fetch the 030 guide without occupying a slot when the map is shown.
Wait 120 ms before restoring the 030 top card between BMW turn panels.
Keep an already parked guide ready behind the reduced navigation panel
while the map and trip are active. BMW keeps the foreground.

## 0.10.7

On the 030 preview, the top turn card steps aside while BMW shows
its turn panel, including the version shown during a seat-belt warning.

## 0.10.6

The optional 030 HUD mode waits for BMW guidance and pop-ups to clear
before it displays CarPlay directions. Other firmware keeps its existing HUD settings.

## 0.10.5

On 030, yield the ordinary BMW lane row to a visible CarPlay lane card.
Keep the reduced Check Control layout available.

Prepare the 030 guide hold when the display lists the turn box in a free
slot. Suspend the clock strip while KOMBI needs the lower row.

## 0.10.4

On CarPlay 030_016_002, refresh the slot table as soon as the stock
turn box comes to the foreground. Support both original and larger
trip summaries at native resolution near the clock.

## 0.10.3

Allow a fixed trip summary on the existing automatic turn-box hold on
CarPlay 030_016_002. Stop requesting a separate current-road slot.

## 0.10.2

Keep preloaded panels intact and release the experimental trip strip if the
media slot loses foreground status. Refresh stale slot information before
requesting the strip.

## 0.10.1

Test while parked. On CarPlay 030_016_002 the top card tries slot 0x102
only when the cluster reports it available. Check the media widget and
save logs. If the strip cannot be shown it returns to the map. Select
Below the arrow or Off to stop using this slot. No change to iDrive 8 layout.
## 0.10.0

An app that hosts the map can name the map layout it wants there, and the map's
producer is told which one.

## 0.9.14

If the cluster stops responding while the map is moving, later drives use
a lower upload limit even when the map was only on the HUD or had just
stopped updating.

## 0.9.13

On iDrive 8, a widget that opts in is shown again after a wake, a layout
change or a cluster warning, until the driver picks another one.

## 0.9.12

`/run/cluster-render/stages.txt`, collected with the saved logs, shows in
10-second windows how long each step of the map's upload takes, in wall and
CPU time, and the frames and bytes each window carried.

## 0.9.11

The map's upload slows down when the cluster answers late or stops taking
data for a moment, and speeds up again once it keeps up.

## 0.9.10

The log records, second by second, how the connection to the cluster keeps up
with the map's upload and how fast the cluster answers.

## 0.9.9

A cluster that stops answering also lowers the upload for later drives when
the head unit is restarted before it comes back.

## 0.9.8

When the cluster stops answering mid-drive while the map uploads, later
drives upload a step slower, so a cluster that cannot keep up stops losing
the map.

## 0.9.7

Maps on cluster can send just the changed parts of a moving map, share
repeated colours and details within a frame, and restore the sharp picture
in stages when bandwidth is tight.

## 0.9.6

On iDrive 7, **Hide BMW's turn box** keeps working after repeated seat-belt
warnings. BMW's warning display still takes priority.

The renderer reports an invalid upload cap, floor or step at startup so a
typo cannot silently disable the upload limit. An explicit cap of 0 still
means no limit.

## 0.9.5

`/run/cluster-render/counters.txt` holds what the layers have uploaded since
the start, so Maps on cluster's Save logs can show the upload of each
second.

## 0.9.4

On iDrive 7, the cluster map no longer stays black after a head-unit restart: when BMW's navigation map fails to load into the map area, which makes the cluster hide that area, the map is mapped again and shows.

## 0.9.3

On iDrive 7, the log keeps RAMSES's own lines (the connections to the instrument cluster, the resources it asks for, warnings), up to 60 a minute naming our scenes and 60 others, and the scenes' states once a minute, so a map the cluster stops drawing while it still lists it as shown can be traced.

## 0.9.2

With a moving map on both the cluster and the HUD, the HUD's frames go as packed blocks while the cluster waits for upload, a third of the bytes, so the cluster map no longer drops to half its frame rate and the HUD keeps its own. Otherwise a HUD video goes exact, alone past the cap too.

## 0.9.1

The log file on the head unit's flash takes at most 512 bytes a second (64 KB in reserve), so no run of repeated lines can wear it; the journal still gets every line. A display that keeps refusing writes or flushes is logged at most once every 10 s, and the RAMSES lines past 30 a minute are counted in one line with the next line kept.

## 0.9.0

On iDrive 7, the instrument cluster gets new app shaders in bursts of up to 16 and the rest a few at a time, so a theme with many shaders, or the cluster coming back after a restart, no longer stalls it into another restart; an app with up to 16 shaders of its own shows at once.
On iDrive 7, an app whose layers keep making the cluster and the HUD restart is kept off them until the next ignition cycle, and the other apps keep drawing; it gets a `quarantine` event with the reason.

## 0.8.25

When the cluster keeps failing to load the map or HUD (as after the cluster restarts with the head unit), the renderer offers the picture again and reconnects to the cluster, instead of asking again forever with nothing on screen.

## 0.8.24

The remembered upload ceiling is kept per head-unit software version only.

On head-unit software without vsomeip 3 (2019 software), the service stays idle and answers every app with Not supported, instead of failing at each start.

## 0.8.23

On iDrive 7, the HUD map steps aside for all of BMW's HUD pop-ups, not only its lists: calls, apps' pop-ups such as Traffic Camera Information, and the xOffroad and M Drift widgets stay on the HUD while they show, and the map comes back 1.5 s after they go. Keep HUD map over BMW's pop-ups keeps the map shown over them, and on the standard HUD `hud_yield_slots = 0x322` in the local conf gives way to the lists alone.

## 0.8.22

On iDrive 7, the map on the cluster steps aside while the cluster shows BMW's assisted driving view (cruise control, Driving Assistant), as BMW's own map does, and comes back 1.5 s after the view goes. `map_yield_slots =` (empty) in the local conf keeps the map shown under the view.

## 0.8.21

On iDrive 7, the HUD map works with the F Series HUD (seen on a 1 Series F40) without any setting. With the new default `hud_slot = auto`, the HUD starts on slot 0x323 and moves to 0x373 (480x240, giving way to 0x371 and 0x372) when the cluster reports 0x373 in use and 0x323 not for 10 s. Cars with the standard HUD stay on 0x323 as before. The move is logged once and shown in the status. The HUD's clients reconnect once and get the new size. The three lines `hud_slot = 0x373`, `hud_size = 480x240` and `hud_yield_slots = 0x371,0x372` in the local conf still force it, and `hud_slot = 0x323` forces the standard HUD.

## 0.8.20

When the cluster's display service goes away while the map or another app's
layers are shown, the log keeps the 30 s before it second by second, as it
does for a removal.

## 0.8.19

Build checks guard against timed-wait clock mismatches on iDrive 7.
On iDrive 7, apps can open windows through every layer on the cluster with the new `cutout` op, so the cluster's own pop-ups (Check Control messages) show through a layout that covers the panel.

## 0.8.18

The cluster keeps every app's layers on screen again on iDrive 7, instead of dropping them about 10 seconds after they appear and showing them again 30 seconds later.

## 0.8.17

Cluster video, text, and scene rendering use less CPU, GPU, and memory while drawing and idling, with smaller installed binaries and fixes for animation cleanup on iDrive 7 and logging/shutdown races.

## 0.8.16

A drive that starts at an upload ceiling remembered from earlier drives writes within that ceiling from the first frame, which keeps the cluster from dropping the map every minute or so.

## 0.8.15

The cluster renderer uses less CPU and memory while drawing and idling, writes logs without stalling frames, and installs a smaller package.

## 0.8.14

A host from layers sent with `hide` and `shown` 0 hides the hosted picture
while its target is on screen with a layer of the app drawn there, rather
than putting it back on its own slot under the app's layers: a cluster
theme on a page without the map widget then has the map shown nowhere,
and Maps on cluster sends no frames for it. Any app's shown host of the
same picture wins over it, on any target. It goes back to its own slot, as
without `hide`, when that target leaves the screen, the app's layers there
all hide, or the host ends. The hello's `host_hide` 1 says the service
takes it.

A video layer's `fresh_ms`: when its target is written again after it was
not, a frame that came before waits up to that long for a newer one, so a
map shown again is drawn with its newest picture first; the target's
other layers are written meanwhile. The hello's
`fresh_ms` 1 says the service takes it.

## 0.8.13

The service runs in the head unit's slice for standard services, level
with the HMI.

## 0.8.12

`--skip` shows a scene file's animation sequence at its end on iDrive 7: at
once in an animation system without a clock of its own, also when nothing
plays in it, and within 250 ms in a real-time one (its last 250 ms play; one
already in its last 250 ms, or ended, is left as it is).

## 0.8.11

Text layers: an app sends a font once (an `r8` atlas and its glyph table)
and then only its strings; the service lays each line out (advances,
kerning, alignment, UTF-8) and draws each glyph as two triangles, so a
line holds up to 256 glyphs (64 by default) instead of 14, a change sends
the string alone, and a frame samples the atlas once for each pixel a
glyph covers. Fonts may be distance fields, sharp at any size. The text
helpers of both clients use them; the hello's `text` 1 says the service
takes them.

## 0.8.10

A scene file's layers can have a band of their own above the file: the
`scene` field `over_order` draws the `overlay` and `alert` layers in passes
from that render order up, while `ambient` and `content` layers stay at
`layers_order`. A file can then draw its own artwork between hosted content
and an overlay. Without the field nothing changes; the hello's `over_order` 1
says the service takes it.

## 0.8.9

On iDrive 7, the service keeps seeing which of its scenes the cluster draws
while the car's DLT logging is off, so a map the cluster stops drawing at a
route's start is asked for again within about 2 seconds instead of staying
black.

A scene file's own animations can be played: the edit line `--play NAME`
starts the animation sequence `NAME` the file was saved with and `--skip
NAME` shows its end at once. In an animation system without a clock of its
own, the service sets its time once a tick, so the play never depends on the
display's clock. These lines are applied once and never kept; the hello's
`scene_anim` 1 says the display can play them.

## 0.8.8

A video layer's frames go to the service through memory both share instead
of through its socket, which takes less CPU for each frame. Clients and
services without it keep sending and taking whole frames on the socket.

With nothing shown, requested or due, the service wakes less often, and on
iDrive 8 it dispatches the cluster's events less often while it offers
nothing. The status file is written only when its text changes.

## 0.8.7

On iDrive 7, a cluster app's finished animations no longer stay in memory
after its session ends: they used to pile up across sessions, a few hundred
KB each, until a later app animated enough to replace them. Once the cluster
has nothing of an app's to show, the service also gives the memory it freed
back to the system, about 1.5 MB after a session.

## 0.8.6

Mesh parts can draw instances on iDrive 7 as shipped: the cluster draws
GLSL ES 3.00 and instanced draws. `instancing = 0` in `cluster-render.conf`
turns them off. On iDrive 8 they stay off unless `id8_instancing = 1`.

## 0.8.5

A text helper for both client libraries: an app sends a font once (from
glyph bitmaps, a monospace grid or a BMFont) and draws strings from it in
effect layers, laid out with the font's advances and kerning, each change
of string under 700 bytes.

Shared values: an app's float or vector that uniforms of several of its
layers and mesh parts follow, set or animated once for all of them, so a
glow, a colour or a level drawn in many places stays in step.

Cube maps: an asset of six square faces that effect layers and mesh parts
sample by direction, for reflections and environment lighting, sent once.

A mesh part can draw lines, a line loop, points or a triangle strip as well
as triangles, and draw its geometry up to 256 times at once (instances),
for gauge ticks, star fields or rows of identical shapes sent once. What
the mesh layers on a target draw is bounded: a part's indices times its
instances, a layer's parts together and every mesh layer on the target.
Effect layers and mesh parts take GLSL ES 3.00 shaders.

Animations can be eased (`ease_in`, `ease_out`, `ease_in_out`) or follow a
smooth curve through their keys, played by the cluster with nothing sent
per frame. A mesh part can follow another part or a pivot that draws
nothing, so one animation moves everything attached to it. On iDrive 7,
replacing or stopping an animation (a needle sent a new value) no longer
makes every animation on the cluster again each time: a replacement sends
its own keys, and only once the replaced and stopped ones' keys outnumber
the live ones' are the live ones made again, a few at a time. Animation keys
go within a share of the upload cap of their own, split between the
targets, so animations and writes never wait on each other, and together
stay within the cap.

## 0.8.4

The cluster map no longer keeps disappearing about 2 seconds after it shows,
which could go on for minutes after a head-unit restart with a cluster theme
installed. The service no longer takes the map down as not drawn while the
car's logging has RAMSES's messages turned off, since it cannot see then
whether the cluster draws it.

The C++ client library sends every repeated map frame to a service without
repeats, also one that comes while the frame before is still being sent;
it used to drop it.

## 0.8.3

Canvases: an app's effect and mesh layers can draw into an off-screen
picture of its own, which its layers on screen then show like an asset.
A canvas can have its own depth and stencil buffer, for masks and depth
tests that never touch the display's, and can be drawn once and kept until
something it shows or samples changes. A canvas drawn every frame is
skipped while nothing shown samples it. The client libraries send canvases
only to a service that takes them.

## 0.8.2

An app that draws the cluster with layers only, such as a cluster theme,
can show another app's picture (Waze's map) inside it with no scene file:
`host` with `into`. The picture is drawn under the app's layers, and goes
back to its own place when the app hides its layers, ends the host
(`unhost`) or exits, or the panel is taken. Of several such apps the one
drawn highest over the picture wins, and an app showing a scene file that
hosts the picture wins over them; the `hosting` event tells each app why it
waits.

## 0.8.1

Effect layers and mesh parts choose how they blend (presets such as
`premultiplied`, `max` and `subtract`, or their own factors and
operations) and which colour channels they write, and a part its depth
test. Assets can be sampled with mipmaps (the service makes the levels of
`rgba8` and `r8` assets; a compressed one brings its own), mirrored, with
each axis wrapped its own way and anisotropically. A shader is at most
64 KB.

## 0.8.0

A layer can ask for upload bandwidth while it is shown (`others_fps`): the
other apps' videos are then written at most that many times a second, 15
at the least, until the layer is hidden or goes or its app exits. The apps
held are told (`fps_cap`).

## 0.7.0

A layer can ask for its target's scene to stay loaded on the cluster while
nothing shows it, so the target appears without loading again when a layer
wants it (`preload`).

