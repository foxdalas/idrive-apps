<!-- SPDX-License-Identifier: MPL-2.0
     Copyright (C) 2026 Robert Nisipeanu -->

# cluster-render protocol, version 1

A client connects to the service's stream socket
(`/dev/shm/cluster-render/render.sock`, group `tm_oap_app`). Messages go
both ways, each:

```
u32 length (little-endian: the bytes after it) | u8 type | body
```

| Type | Body |
|---|---|
| `J` (0x4A) | a flat JSON object: string and number values (true/false count as 1/0); in a string, a `\u` escape of a high surrogate and the low one after it are one character, and a surrogate alone makes the message malformed |
| `F` (0x46) | `u32 ref, u64 frame id, u16 rect count, rect count x {u16 x, y, w, h}, pixels` (little-endian) |
| `M` (0x4D) | a mesh part's geometry ([below](#mesh-geometry-m)) |

A message is at most 5,529,664 bytes (a whole 1920x720 RGBA image). A
vertex or fragment shader is at most 65,536 bytes (past it, `a shader is
at most 65536 bytes`): shaders are compiled in the render loop, and one
that does not compile is refused with an `error` event before anything
reaches the display. The C++
client is `include/cluster_render/client.h`, the Node 8 client
`js/cluster_render_client.js`; both reconnect by themselves and make their
assets and layers again, with their pixels, uniforms, parts and geometry,
binds and animations.

## Client to service

Every JSON message has `op`. A client names its layers, scenes and assets
with its own `ref` (a positive number, unique within its connection across
all three); they go when the connection does, the layers before the assets. A field the
service does not know is ignored, so a client may send one an older service
lacks.

| op | Fields |
|---|---|
| `hello` | `app` (a name for the logs), `proto` 1 |
| `hud_alive` | For the standalone HUD app when its hello reply includes `g65_hud: 1`. See [High3 HUD](#high3-hud). |
| `scene_refresh` | optional `epoch`, optional `discard` (1: the expired composites stay hidden; to a service whose hello has `scene_discard` 1). For the standalone HUD app whose hello has `scene_lease: 1`. See [3D lease](#3d-lease). |
| `layer` | `ref`, `target`, `kind` (`video`, `image`, `effect`, `mesh`, `text`), the layer fields, and the kind's fields |
| `asset` | `ref`, `target`, `format` (`rgba8` default, `r8`, `etc2rgba`, `etc2rgb`: below), `w`, `h` (1-2048, within one frame message), `sampling` (`nearest` default, `bilinear`; with mipmaps `nearest_mips`, `bilinear_mips`, `trilinear`, and `min_linear_mag_nearest`, `min_nearest_mag_linear`: [below](#mipmaps-and-samplers)), `wrap` (`clamp` default, `repeat`, `mirror`), `wrap_u`, `wrap_v` (each axis in place of `wrap`), `anisotropy` (1 default, to 16), `cube` (1: a [cube map](#cube-maps)) |
| `set` | `ref` and any layer field; for a mesh layer also its camera and projection fields (not `projection` itself) |
| `uniform` | `ref`, `name`, `v`, optional `type`, `part` ([below](#uniforms)); effect layers and mesh parts |
| `canvas` | `ref`, `target`, `w`, `h` (1-2048), `depth`, `clear`, `once`, `sampling`, `wrap`, `wrap_u`, `wrap_v`, `anisotropy` ([below](#canvases)) |
| `bind` | `ref` (an effect or mesh layer), `part` (a mesh layer's), `sampler` (the shader's `sampler2D`), `asset` (an asset's or a canvas's ref on the same target); binds again when sent again |
| `font` | `ref`, `asset`, `line`, `glyphs`, `kerning`, `sdf` ([below](#text)); to a service whose hello has `text` 1 |
| `text` | `ref` (a text layer), any of `text`, `align`, `spacing`, `size`, `color` ([below](#text)) |
| `value` | `ref`, `target`, `type` (`float` default, `vec2`, `vec3`, `vec4`), `v` ([below](#shared-values)); sent again with its ref, `v` alone: set |
| `link` | `ref` (an effect or mesh layer), `part` (a mesh layer's), `name` (the shader's uniform), `value` (a value's ref on the same target; 0: unlinked) ([below](#shared-values)) |
| `part` | `ref` (a mesh layer), `part` (1 or more), `vs`, `fs`, `depth` (1 default: tested less-or-equal and written; 0), `cull` (`back` default, `front`, `none`), `blend` (`alpha` default, `add`, `none`), and the rest of its render state ([below](#render-state)); or `node` 1 and no shaders: a pivot ([below](#part-hierarchies)); `parent` (a part made before it, [below](#part-hierarchies)); `draw` and `instances` ([below](#draw-modes-and-instances)); `count` and `visible` ([below](#instance-data)) |
| `transform` | `ref`, `part`, any of `tx`, `ty`, `tz`, `rx`, `ry`, `rz` (degrees, right-handed), `sx`, `sy`, `sz` |
| `part_set` | `ref`, `part`, any of `visible` (0/1), `count` (instances drawn, 0 to the part's `instances`) ([below](#instance-data)), `order` (-1000 to 1000, [Canvas passes](#canvas-passes)), optional `seq` (1 to 4294967295, echoed in its error); to a service whose hello has `part_set` 1 |
| `animate` | `ref`, `part`, `anim`, `property`, `name`, `keys`, `loop`, `interp` ([below](#animations)); `ref` a value's: `property` `value` or none, no `part` or `name` |
| `stop` | `ref`, `anim` |
| `scene` | `ref`, `target`, `file`, `res`, `sha256`, `contend`, `layers`, `layers_order`, `over_order` ([below](#scene-files)); sent again with its ref, another file in place |
| `edit` | `ref` (a scene), `lines` ([below](#scene-edits)) |
| `host` | `ref` (a scene with `layers` 1) or `into` (a target this client's layers are on, [below](#hosting-from-layers)), `target`, `x`, `y`, `w`, `h`, `src_x`, `src_y`, `src_w`, `src_h`, `shown`; optional `edge_top`, `edge_bottom`, `edge_fade`, `edge_dim`, `edge_blur` ([below](#hosting-another-target)), `layout` ([below](#the-hosts-layout)), `card_x`, `card_top`, `card_w`, `card_bottom` ([below](#the-hosts-turn-card)) |
| `unhost` | `ref` or `into`, `target`: that host of `target` ends; to a service whose hello has `host_layers` 1 |
| `cutout` | `target`, `id` (0-255, default 0), `x`, `y`, `w`, `h`: none of the service's layers on the target draw inside the rect ([below](#cut-outs)); the same `id` again moves it; without `w` and `h`, or either 0, it goes; to a service whose hello has `cutout` 1 |
| `drop` | `ref`: a layer, a scene, an asset no layer samples and no font is over (else refused: `asset in use`), a font no text layer draws from (else refused: `font in use`), a canvas nothing draws in or samples (else refused: `canvas in use`), or a value (its links undone) |
| `repeat` | `ref` (a video layer): a frame whose atlas is the layer's last frame's, byte for byte, in place of that frame; to a service whose hello has `repeat` 1 |
| `shm` | `ref` (a video layer), `slots` (1-4), with a descriptor passed on the message (SCM_RIGHTS): the layer's [shared frame buffer](#shared-frames); answered by a `shm` event; to a service whose hello has `shm_frames` 1 |
| `slot` | `ref`, `slot`: the frame in that slot of the layer's shared buffer is its next frame, as an `F` frame would be |
| `status` | — (answered by a `status` event) |

A client has at most 64 layers and all clients together 96 (past either, a
layer is refused with `too many layers`); a client has at most 16 assets,
all clients together 32 (past either: `too many assets`).

Video layers: all clients together have at most 8 (past it: `too many
video layers`), each within the service's 16 MB of pixel memory (past it:
`the service's pixel memory is full`). The display holds the buffers of at
most 2 videos. While that holds every video, each video has buffers of its
own. Past it, the videos on one target drawn unturned (`rotate` 0, `sx` and
`sy` 1), at their frame's size (`w` x `h` = `vw` x `vh`) and at even `x`
and `y` share one: the service composes them into one video on the head
unit, on as few targets as it takes. A turned, scaled or odd-placed video
always takes one of its own. A `layer` or a `set` that would need a third
is refused with `too many video buffers on the display`, and one whose
target's videos would have to share across more than 1920x720 with `the
target's videos together span more than 1920x720`. Videos that share keep
their place in the stack, rect and opacity. During their target's fade in
or out, overlapping videos are drawn as one picture faded together, not
each faded on its own; outside fades they look as drawn on their own,
unless another layer is between two overlapping translucent ones in the
stack. They are written as
one video: while any of them moves faster than the upload budget covers,
all of them go as packed 4x4 blocks. A shared video moved or shown again
appears at its new place with the write that puts its pixels there, never
before.
A target's videos starting or stopping sharing rewrites its video whole, as
does the shared video being made again: at most once a second for the
videos' rectangle growing past it (till then what lies outside is cut),
and smaller once their rectangle has stayed smaller for 3 s. A `set` that
makes a video start or stop sharing (an odd `x`, a turn) takes effect at
most once a second on its target; till then a sharing video is drawn
unturned, at its frame's size and at the even `x` and `y` at or left of and
above its own. Such a `set` is refused at once when the videos would not
fit once it takes effect.

Layer fields for `layer` and `set` (all optional):

| Field | Default | Meaning |
|---|---|---|
| `canvas` | — | effect and mesh layers: the client's canvas (its ref) the layer draws in, set when it is made ([below](#canvases)); its rect then in the canvas's pixels, its `class` and `z` its order there |
| `class` | `content` | `ambient`, `content`, `overlay` or `alert`: the stack's order, bottom to top |
| `z` | 0 | order within the class (-1000 to 1000); the newer layer is on top on a tie |
| `x`, `y`, `w`, `h` | the whole target | where the layer is drawn, in the target's pixels from its top-left |
| `visible` | 1 | 0 hides it; a target no visible layer wants is released after its linger (with a `preload` layer: taken off screen and kept loaded) |
| `exclusive` | 0 | 1 hides every layer below it while it is drawn, once its first write has gone |
| `prewarm` | 0 | 1 asks for the slot before the layer's first content |
| `preload` | 0 | 1, visible or not: while any layer on the target has it, the display keeps the target's scene loaded without showing it (`loading`, then `loaded`), so a layer that wants the target later is shown with no load (README.md "Arbitration"). No effect where the display cannot keep a scene loaded unshown (iDrive 8): there the target never reports `loading` or `loaded` |
| `contend` | 0 | 1 retries the slot after the stock HMI takes it (2, 5, 10, 20, then every 30 s), and on a target that takes over from the stock HMI (`map`), takes it from the stock content; 0 waits until it is free |
| `lane_card` | 0 | 030 preview only, advertised in hello. Maps on cluster marks a map image with visible lane recommendations. The renderer verifies the image before requesting the normal lane hold. An active ETA on the dedicated guide target can also keep this row clear. |
| `hud_instruction` | 0 | 030 preview only. Maps on cluster or G65 HUD can mark an unscaled turn image at (360,96) 320×96 and its optional lane image at (82,126) 320×44 at creation. Both must belong to one client. G65 HUD can also mark its lane strip (460,172) 220×31 or (464,174) 210×24, its companion context (124,100) 224×80, and in the G65 layout its manoeuvre panels (465,117) 310×110 (turn), its lane row (512,243) 288×58 (lanes) and its dock band (0,236) 800×40: the G65 800×240 frame unscaled at (0,46). |
| `guide_hold` | 1 | on a target guide holds follow (`map`, iDrive 7): 0 keeps them released while this layer wants the target, so the stock HMI's turn box shows (README.md "Arbitration") |
| `yield` | 1 | on a target with yield slots (`hud`; `map`, iDrive 7): 0 keeps the target shown over the stock HMI's pop-ups, and under its assisted driving view, while this layer wants it (README.md "Arbitration") |
| `remember` | 0 | an iDrive 8 dynamic widget remembers its selection in each layout while any visible layer with this option is ready or prewarmed. Static-focus widgets ignore it. |
| `others_fps` | 0 | 15-60: bandwidth for this client ([below](#bandwidth-for-a-layer)); 1-14 count as 15; 0: no request. Send it only to a service whose hello has `others_fps` 1 (an older one ignores it) |
| `hosted` | empty | a producer's layer placed by a host of its target: that target's name (at most 32 characters), so a host from layers stacks it by its own layers (a video, and an image where the host has a place for a turn card; [below](#hosting-from-layers)); `""` clears it. A service whose hello has no `host_layers` 1 ignores it |
| `opacity` | 1 | 0-1, for video and image layers; drawn times the target's fade in and out |
| `rotate` | 0 | video, image and effect layers: degrees clockwise about the pivot |
| `sx`, `sy` | 1 | video, image and effect layers: scale about the pivot |
| `px`, `py` | the rect's centre | the pivot, in pixels from the rect's top-left; once set, kept until set again |

Kind fields:

| Kind | Field | Default | |
|---|---|---|---|
| video | `vw`, `vh` | 1088, 480 | the frame size; width a multiple of 4, height even, up to 1920x720 |
| | `fps` | 30 | updates a second at most (0: no clock) |
| | `level_bits` | 2 | low bits of each level rounded away (0-3) |
| | `dirty_threshold` | 8 | tiles differing by at most this many levels are not written (0-64) |
| | `settle_ms` | 1000 | such a tile is written after this long anyway (0: never) |
| | `map_updates` | 0 | optional map hint for sparse updates, paced refinement and shared-frame coalescing. Older services ignore it. |
| | `pan_blocks` | 1 | fast motion as packed 4x4 blocks |
| | `always_packed` | 0 | optional; 1: every write as packed 4x4 blocks, never the exact atlas. Each update is planned as an exact one (`dirty_threshold`, `settle_ms`, the tiles), and only the blocks in its tiles that changed are written, in place; the whole packed buffer goes only with the layer's first write in a scene or after a failed one, and a still picture writes nothing. Needs `pan_blocks` 1 and `vh` a multiple of 4, else it is off. A target's shared video has it only when all of its videos do. Send it only to a service whose hello has `always_packed` 1 (a service without it ignores it and writes the layer exact); a layer without it is written exact |
| | `stall_ms` | 6000 | no frame for this long: the layer is stalled (not drawn) |
| | `fresh_ms` | 0 | optional, 0-1000; when the target is written again after it was not (parked, waiting, locked, released), a frame that came before, once the layer has written one, waits up to this long for a newer frame before it is written, so a client that sends its newest picture when its layer is shown again (the `layer` event) is drawn with that first, never with an older one, unless the target waits on this layer meanwhile (tiles of it that a change uncovers, its buffer left half written): then the older frame is written at once, so the target's other layers are never held up. Not for a video drawn through its target's composite. Send it only to a service whose hello has `fresh_ms` 1 (a service without it ignores it) |
| image | `iw`, `ih` | the rect | the image size, up to 1920x720 |
| | `fps` | 30 | writes a second at most |
| | `sampling` | `nearest` | or `bilinear` (a rect of another size than the image) |
| effect | `fs` | — | the fragment shader, with `v_uv` (0,0 at the top-left): GLSL ES 1.00 (`varying vec2 v_uv`) with the service's `vs`, or the version of the client's `vs` |
| | `vs` | the service's (GLSL ES 1.00) | a vertex shader with `a_position` (vec2) and `uniform mat4 u_mvp`: GLSL ES 1.00, or 3.00 (`#version 300 es`, `in` and `out` for `attribute` and `varying`), as its `fs` |
| | `time_fps` | 0 | `u_time` (seconds since the layer was made) updated this often |
| | `time` | 0 | 1: `u_time` from the renderer's own clock, seconds from 0 to 3600 and again, nothing sent per frame (declare it `highp`); excludes `time_fps` |
| | `blend`, `blend_*`, `color_mask` | `alpha`, `rgba` | how its quad blends and which channels it writes ([below](#render-state)); a `set` changes them |
| text | `font`, `max`, `text`, `align`, `spacing`, `size`, `color` | | [below](#text) |
| mesh | `projection` | `perspective` | or `ortho`; set when the layer is made |
| | `fov` | 30 | perspective: the vertical field of view, degrees (1-179) |
| | `ortho_h` | 2 | ortho: the height seen, in scene units |
| | `near`, `far` | 0.1, 100 | the clip planes |
| | `cx`, `cy`, `cz` | 0, 0, 0 | the camera's position; it looks down its -z |
| | `crx`, `cry`, `crz` | 0, 0, 0 | the camera's rotation, degrees, right-handed |

A mesh layer is drawn in a render pass of its own over its rect, at its
place in the stack, with the rect's aspect; a rect reaching past the target
is cut, not squeezed. It is ready once a part has geometry. Its passes clear
depth, never colour: the layers below it show.

Frames (`F`):
- **video**: no rects, and the whole 4:2:0 atlas: Y (w x h), then U and V
  side by side (w/2 each) in h/2 rows; `w * h * 3/2` bytes. Each frame
  replaces the layer's frame not yet written. A `repeat` counts as a frame
  (it keeps the layer from stalling), with nothing to write; before the
  layer's first frame it does nothing.
- **image**: RGBA rows, straight alpha. With rects, each rect's rows packed
  one rect after another; with none, the whole image.
- **asset**: the same, RGBA or one byte a pixel (`r8`).
- **asset** `etc2rgba`, `etc2rgb`: no rects, and the whole texture once,
  `w` and `h` multiples of 4, blocks in rows top to bottom (sampled with
  mipmaps, each mip level after it, [below](#mipmaps-and-samplers)):
  - `etc2rgba`: ETC2 RGBA with EAC alpha (`GL_COMPRESSED_RGBA8_ETC2_EAC`),
    16 bytes a 4x4 block, each the alpha block then the colour block:
    `(w/4) * (h/4) * 16` bytes, a quarter of `rgba8`'s.
  - `etc2rgb`: opaque ETC2 RGB (`GL_COMPRESSED_RGB8_ETC2`), 8 bytes a 4x4
    block: `(w/4) * (h/4) * 8` bytes, an eighth of `rgba8`'s. Every pixel is
    drawn with alpha 1.

  A second frame is refused (`an etc2rgba asset is sent once`, or `etc2rgb`). Charged
  once to the pixel memory (no rectangle scratch). If the renderer refuses
  its texture, every layer sampling it is in `error` with `reason`
  `asset N: the renderer refused its WxH etc2rgba texture` (or `etc2rgb`).
  `tools/etc2_test/etc2_encode.py` encodes both.

An asset is not drawn and never makes its target wanted. The service keeps
its pixels, writes them whole into each new scene of its target and in place
as they change, before the layers, within the shared upload budget. A layer
that samples an asset is stalled until the asset has pixels, and waits while
the asset's buffer does not hold them whole.

### High3 HUD

The `robertn_g65_hud` client checks the hello reply for `backend: "id7"`,
`guarded_hud: 2`, `g65_hud: 1` and an 800×480 HUD. From 0.1.4 it sends
`g65_split: 1` in hello and requires that capability in the reply. It sends
`hud_alive` every 500 ms even when idle, or every 100 ms while showing
moving traffic. After 500 ms without a renewal during traffic display
(1200 ms for a client with the [3D lease](#3d-lease)) the
service removes the 224×80 context layer and sends `hud_context_expired`
with its `ref`. The client must use a new layer with fresh data to resume.
After 2500 ms without a renewal the service drops all layers and releases
the claim. A client whose hello has `scene_keep: 1` is hidden then, its layers
suspended, but kept with its slot until 5000 ms: the next `hud_alive` shows it
again. Meanwhile it stands over no stock content, stock pop-ups
take the HUD as ever, and a closed connection still releases it at once. Legacy clients with moving traffic lose the whole claim at
500 ms. `quiet: 1` keeps the optional Maps position and turn images out
during a change of scene. `quiet: 0` yields them on switch-off.
The optional `state` field reports the programme selected by the app. A log
entry for this field does not imply the slot was granted.

With Road view enabled, `hud_alive` may include cumulative integer counters
`gaps`, `jumps`, `late`, `switches`, `losses`, `withdrawals`, `cautions` and
`rejected`. The service records changes at most once per second. Counts
are bounded to 0 through 65535. A missing or malformed set is ignored.
Counters do not affect display decisions. The protocol does not need
a target ID or any coordinates for these diagnostics.

`scene` (`off`, `none`, `making`, `hidden` or `shown`) and `panels`
(`images` or `moving`) say what the application has of its 3D scene and its
moving 2D panels. They are only logged, with the same line, and only when
both are among these.

With **Record road data in logs** enabled, the standalone application can
also include a `road16` batch on a 100 ms heartbeat. Each batch contains up
to four semicolon-delimited numeric rows, capped at 850 bytes. Each row
holds a sequence, relative receipt and source times in ms, and a reason.
Live rows add a lane alias, width, centre offset, left and right marking
states, change, ACC, following and gap step, two adjacent triples (alias,
centre offset, width), count, then up to four observations (object alias,
lane alias, model, forward and lateral position, width, relative velocity
or -10001 for missing, following). Distances are scaled by 100. No absolute
clock from the vehicle, source identifiers, route labels or GNSS fixes
are sent. The log adds its own ordinary timestamp. The service rate limits
batches, checks length, integer syntax and field ranges. Loss is allowed.
No telemetry affects the lease. See the app's trace030.js and replay-road.js.

The optional `curve16` triple describes the assisted driving, road model
and lane boundary feeds, at most about once a second. Each field is a
curvature sample multiplied by 100000 and biased by 100000, or -5 for
missing, -4 unavailable, -3 qualifier, -2 bad shape, -1 stale. The fields
are diagnostics only. A number alone does not establish units or validity.

The optional `geo16` field carries one record of the same recording (the
app's roadrecord030.js names the types): raw lane boundary fields, counts
and availability. The service takes it only from the standalone app's
split client, whose hello it answers with `geo16` 1, and only as 2 to 24
integers separated by commas, each of 1 to 6 digits with an optional
minus and written one way (no leading zero, no `-0`), the first 1 to 9,
128 bytes at most. It logs one record every 140 ms at the soonest as
`G65 geo16 <record>` and drops the rest, so at most 8 lines and about
1.3 KB a second. The three recording streams go to the service's journal and
the log an attached control client reads, not to cluster-render.log. The service does not interpret a record, and a refused
or dropped one affects neither the heartbeat nor the next record.

An explicit HUD map or another app takes precedence over the standalone
app. Only a turn with the exact geometry above can offer to use 0x323
while the ordinary roadbook is foreground. On High3, a ready standalone
turn may also request normal arbitration when 0x01000211 (class 1024)
is in front and 0x01000210 (class 0) is parked in 0x300. The two
rows must match exactly. A context-only picture, Maps cue or marker
cannot authorize this compact handoff. On reconnect the first complete
0x300 pair may identify an existing route if no callback preceded it. The
picture remains transparent during the offer until KOMBI confirms the grant
and parks navigation. Failure to load before that first grant allows
up to three retries under the same conditions. The client has no access
to the resident HUD scene.

High3 can keep 0x01000200 (class 0, map 0) in 0x302 after the HMI
unmaps it, with the slot either available or disabled. This exact
retained row counts as empty, so it neither blocks an offer nor
releases a shown HUD. A mapped 0x01000200 or any other content in
0x301 or 0x302 still blocks the offer, except BMW's navigation with
`over_stock: 1` (below).

With a confirmed High3 turn, a reduced cluster lane strip (0x01000312)
alone does not release 0x323. A parked turn card (0x01000361, class 0,
map 3) may stay behind the granted turn. A repeated 0x01000210 event
hides the turn immediately. While the navigation bank remains disabled
and 0x323 remains confirmed, the renderer waits up to 250 ms for parking
or unmapping before releasing. Duplicate events cannot extend that time.
Calls, lists and unknown occupants still interrupt guidance. The cluster's
reduced layouts (0x01000312, 0x01000314), which KOMBI shows beside a Check
Control message such as the seat-belt reminder, do not: KOMBI keeps 0x323
granted meanwhile, and disables it itself when it wants the HUD, which
hides the turn at once. Neither the slot nor the class of such content
matters.

When the client's turn ends and the stock roadbook is gone from the HUD
and the cluster alike, 0x323 is kept and the client's scene stays shown,
without the settle below. KOMBI can also leave the navigation bank (0x300
to 0x302) disabled and empty after a release, with nothing in 0x321 to
0x323. That blocks a request for 5 s, then no longer. A request whose own
0x323 row is not confirmed as mapped is made again after 5 s, and after twice as
long each time it is missed again, up to 80 s.
The input log pairs the typed camera state with a window sample.
The values popup600, list251, other and none describe observed foreground
slots. A shared popup600 does not identify a camera or a call. A log
sample alone cannot prove the two events are related.

On 030 only Maps receives `target` events for the `guide_auto` hold.
A normal foreground lane row (0x311) delays the ETA image while the
renderer parks it. A priority instruction suspends the ETA and prevents
the normal lane hold. The ordinary row can remain parked between turns
as long as the dedicated ETA image is ready and its target is granted.

#### 3D lease

A standalone HUD client can lease its 3D composites separately from its
heartbeat by sending `scene_lease: 1` in hello. The reply then carries
`scene_lease: 1200`, the lease in ms; it is 0 for other clients. The G65
empties its driving scene after the same 1200 ms without data. Services
before 0.11.17 say 500, older ones leave the field out.

The client's 3D composites are its mesh layers, its layers drawn in a
canvas, and its layers that bind a canvas. Each `scene_refresh` or
`hud_alive` renews their lease. A client that is still producing sends one
of these well inside the lease, for example every 100 to 250 ms while its 3D
scene is shown.

When the lease passes with no renewal, the service hides every 3D composite of
the client. It does not drop them, so their objects, geometry and canvases
stay ready. It sends `scene_expired` with a new `epoch`. While the lease
is held, the service refuses each update to a 3D composite that it reads,
including `set`, `uniform`, `part`, `part_set`, `transform`, `bind`,
`animate`, `stop`, `link`, `text`, a mesh message, a new mesh layer or a
layer in a canvas, a `canvas`, a `value`, and a value's `animate` or
`stop`, and the pixels of an asset that one of the composites samples
(a frame for it; an asset no composite samples takes its frames). A `bind`
of an asset to a layer that is no 3D composite is taken. What names a layer
the client does not have is refused the same way, because that layer may
have been refused a moment before. Each
refusal is an error that names the epoch. Updates that the
client queued before it saw the event are therefore rejected rather than
shown late. `drop` is still taken. `hud_alive` keeps the client's claim
but does not end the hold. A `scene_refresh` without that epoch, or with
an older one, is refused as stale.

The lease is judged after what the client has already sent is read. A
pass of the service that comes late, because the service itself was held
up, finds the client's `hud_alive` or `scene_refresh` waiting in the
socket and reads it before it declares a lapse, so a client that renewed
in time is not hidden and made to rebuild for the service's own delay.
The lease can outlive its 1200 ms this way by less than the time between
that pass and the one before it (the service's stall), never by more: a
pass on time finds nothing waiting and judges at the deadline, and a
renewal read late renews from the moment it is read, as any other, also
within one long pass (one that compiles a scene's shaders). Only
what one pass reads counts (a few megabytes at most); a renewal behind
more than that is read a pass later, after the lapse. The 2500 ms
heartbeat and the speed-test cover are judged before the read, as before.

A client that also sends `scene_keep: 1` in hello, to a service whose reply
has `scene_keep` 1, is refused nothing for the lapse. The composites are
hidden and `scene_expired` is sent as above, but updates, new composites
and frames are taken while the lease is held. A `visible` it sets meanwhile
is kept for the refresh, and nothing of the 3D scene is drawn before it.
The client brings its scene up to date and then sends `scene_refresh` with
the epoch: the same scene shows again as last set, with nothing made
again. It sends the refresh last, after the updates it depends on. Older
services leave `scene_keep` out of the reply and refuse as above.

To a service whose reply has `scene_long` (2400, in ms), such a client can
make a layer with `scene_long: 1`: at a lapse it stays until 2400 ms after
the last renewal, then goes like the rest, unless the lapse is answered
before. `hud_alive` does not move that time. The G65 HUD marks its road and
the car on it, which a renderer that plays the motion itself keeps right a
little longer, and leaves out all it shows of other cars.

If the lease lapses while the client has no 3D composite, nothing is
hidden and no event is sent. The service checks once and sets no timer
for it until a renewal. A composite that the client makes before a
renewal is hidden as soon as it comes, with `scene_expired`.

`scene_refresh` with the epoch from `scene_expired` ends the hold. Each
composite is shown again with the `visible` value it had when it was
hidden, and updates are taken again. Only `drop` is taken before it, so
the composites show what they held when the lease lapsed until the
client's next writes arrive, and a client's separate writes are not read
together.

`scene_refresh` with the epoch and `discard: 1` ends the hold too, but
leaves every expired composite hidden (`visible` 0); updates are taken
again. A client that makes its scene again from fresh input uses it: it
drops the old composites (before the refresh or after it) and nothing of
the old scene is ever shown again, however its later writes are split.
The hello reply carries `scene_discard: 1` where the service takes it;
an older service ignores the field and shows the composites again, so
such a client drops them before the refresh.

The client's nav instruction layers (`hud_instruction`), its other image
layers and the 224×80 context layer keep their own rules. The 2500 ms
heartbeat expiry still applies to the whole client (above). Without `scene_lease: 1`
in hello, nothing is hidden and `scene_refresh` is refused.

#### 3D composites and the hand-off

The guarded HUD hands off to the standalone client's turn when that
client's HUD instruction images are its only instruction layers there
(the turn at least). The client's own 3D composites on the HUD do not
change this decision. These are its mesh and effect layers, and the layers
it draws in canvases. They neither count as instruction parts nor
disqualify the hand-off. The decision depends only on the instruction
parts, so it does not depend on the order in which layers were made. A
scene made, dropped or made again beside a turn that is shown does not
change the hand-off owner. It therefore starts no settle and no
"yielded to a pop-up" release.

The settle is the quiet `yield_ms` the target spends off the display
before it is asked for again. It belongs to the stock roadbook: a hand-off
is offered only from a target that is not requested, after the display has
been clear that long, and a target that loses its owner while it stands
where the roadbook was must be out before the roadbook is back. A change
of the hand-off owner therefore settles whenever stock content is in play:
a roadbook known (shown or parked), an offer made, confirmed, declined or
being rechecked, an occupant the client stands or stood over, a pop-up
block running, or the target not shown. It does not settle when a turn
comes or ends beside the client's own content already shown on a clear
HUD (the 3D scene first, the turn later): the target was shown by the
plain rules, with every slot it gives way to clear and no roadbook, and
those rules are the same with an owner and without one, so nothing is
handed over and nothing has to be waited for. The turn appears in the
scene that is shown, and when it ends the scene stays, under the ordinary
wait-for-clear policy again. Stock content that shows after that takes the
HUD at once as ever, unless the client stands over it (below). A change from one
client's turn to another's, and a change of the same owner between the
standalone and the plain layout, settle as before.

The composites are on the same target, so they follow its state. They
are shown with the turn while it hands off, over stock content too when
the owner stands over it. They are hidden whenever the target is hidden,
for example while KOMBI has disabled 0x323 or after a refused attempt. With no turn,
the HUD is not a hand-off and keeps the ordinary wait-for-clear policy,
giving way to pop-ups. A mesh or effect layer of any other client on the
guarded HUD still disqualifies the hand-off. So does the standalone
client's own non-instruction image. The cover and instruction rules are
unchanged.

#### Standing over stock HUD content

The standalone app sends `over_stock: 1` in its hello and in every
`hud_alive` when it wants to stand over stock HUD content rather than give
way to it, and leaves the field out otherwise. Without it (switched off,
or older apps) the behaviour is unchanged. Switching off hides the turn at
once and releases 0x323. The service stands over whatever is in front in
0x321 (pop-ups; so far always 0x01000600, a shared container) and in 0x322
(lists; so far 0x01000251, class 512), with others parked behind it or not,
and over BMW's HUD navigation 0x01000200 (class 0) in 0x302 during the 030
roadbook offer. It makes no difference what the content says: warnings are
stood over as well. With a pop-up or
list latched, the 030 offer also accepts 0x301 and 0x302 rows that are
disabled and empty (status 0, content 0, map 0), as KOMBI leaves them
when a pop-up interrupts guidance; any content or map status there
still blocks, and without such an occupant the offer stays strict. Content in 0x301, or other content in 0x302, still blocks. What the
instrument cluster shows in its own slots, the seat-belt warning 0x01000314
and the reduced lane strip 0x01000312 included, never does, with
`over_stock` or without. KOMBI alone can keep 0x323, or disable it: the
picture is hidden then, and back when the slot is.

The pop-up and the list are also stood over without a turn, for the
standalone client's visible picture (its 3D scene, speed row or a card),
unless another client's picture is on the HUD. BMW's navigation in 0x302
and the 030 roadbook are only ever replaced by a turn. A turn of the same
client may join the picture or leave it without a new request.

The pop-up is also taken off the HUD at once. When 0x01000600 comes up
over the standalone client's shown picture, the service unmaps it as the
HMI at the first map callback, as the cluster's take-overs do
(`target hud: pop-up 0x1000600 over our scene: unmapping it as the HMI`).
It does so once until the pop-up has been away for more than 1 s, and never
without `over_stock: 1`, with nothing of the client
shown on the HUD, or with anything else in the way of its coming back: other
content in 0x321, a list in 0x322, or stock navigation without a turn. If the HMI maps the pop-up
again, the attempt below decides. KOMBI disables 0x323 for about 0.75 s when
a pop-up comes; nothing of ours can show then. The picture stays fetched
through that and is mapped again as soon as 0x323 is back, over a pop-up
or list still there too. A turn that stands in the roadbook's place is
released and offered again, 250 ms after 0x323 is back and not `yield_ms`.

Each occupant episode, the time one of them stays in its slot, has one
attempt at a time. The service latches it before it asks for 0x323. It keeps the
latch through a gap of up to 1 s in the occupant, a lapse, an owner
reconnect, a grant followed by a bounce and a failed fetch. The picture
stays transparent until the slot table shows our own 0x323 row at status
2, map 1, and each occupant unmapped or parked (map 0 or 3). If the
occupant has reported a map status callback before, a newer one must say
the same; that newer callback also stands for the row of a slot KOMBI has
disabled but still reports as mapped. The limits of the roadbook offer
apply: 2000 ms from the request and 1000 ms from shown. A timeout, a
refusal, a lost owner, contradictory rows or the occupant returning to the foreground
hides the picture, releases 0x323 and refuses the episode. A refused
episode is asked for again after 2 s, then after 4, 8, 16 and every 32 s
while its occupant stays; other content in front, or an occupant away for
more than 1 s, starts anew. When the occupant of a granted attempt has
been away that long, and the ordinary rules hold, the attempt is over: the
target stays shown as ordinary content, and the next pop-up or list gets an
attempt of its own. While shown over such content the `target`
event has `hud_over: 1`. The log has one line for each decision
(`target hud: takeover 0x302 requested`, `... granted, stock parked`,
`... refused: <reason>`, `... stock reasserted`), with the slot rows.

#### Speed-cover test

For one test the standalone app sends `hud_test: 1` in its hello and in
every `hud_alive` while it runs, and leaves the field out otherwise. Only
then is its layer at exactly (148,277) 322 x 110 accepted with
`hud_instruction: 1` and counted as a handoff part (16) beside the turn:
an opaque box over KOMBI's speed and limit sign, its outline and its
label. On a guarded HUD that rectangle is reserved: any other layer
there (another client, a plain image, a video or text, this client
without the flag, or a second cover) is refused. A cover its client
drops, or whose ref the client makes again as another layer, is no cover
any more: the next one is taken under any ref. The reservation is that
exact rectangle, not the area around it: layers that only overlap it,
such as the G65 3D scene's composite at (0,46) 800 x 240 and its canvas
layers, are taken while the cover is up. The lease must be live
when the layer comes: a cover sent after the last flagged message is
500 ms old, or after the HUD heartbeat lapsed, is refused with `HUD test
not running`, never created to be expired. The cover lives on that
lease: the moment a hello or `hud_alive` comes without the flag, when
the last one with it is 500 ms old, or when the client's HUD heartbeat
lapses, the test ends as a whole. The flag and its lease are cleared
(the client must say `hud_test: 1` again), and the service removes the
one cover layer it admitted, nothing else (another app's layers at the
same rectangle on its own targets stay), and sends
`{"ev":"hud_test_expired","ref":N}`. The client then forgets the ref.
While the test runs the app sends `hud_alive` at least every 100 ms.

### Shared frames

A video layer's frames can go through a buffer both sides map, in place of
the whole atlas on the socket (Linux only). The buffer is a memfd sealed
against shrinking (`F_SEAL_SHRINK`), of 64 bytes and then `slots` slots of
one whole atlas each; its first bytes are one 32-bit word a slot, 1 while
the slot holds a frame the service has not taken. The client sends `shm`
with the descriptor once a layer is made, and uses the buffer once the
service's `shm` event has `ok` 1. For a frame it picks a slot whose word is
0, sets the word to 1, writes the atlas and sends `slot`; the service sets
the word to 0 once it has copied or superseded the frame. With the map
hint and at least two slots it can hold the newest slot until upload is due. With no slot free, or before `ok`, a
frame goes whole as an `F` frame. A `shm` for a layer that has one replaces
it; dropping the layer ends it.

### Choosing a pixel format

| Format | Bytes a pixel | Alpha | Changed after it is sent |
|---|---|---|---|
| `rgba8` (image layer or asset) | 4 | yes | yes, by rectangles |
| `r8` (asset) | 1 | no: one channel, read as `.r` (masks, glyphs) | yes, by rectangles |
| `etc2rgba` (asset) | 1 | yes | no: sent once |
| `etc2rgb` (asset) | 0.5 | no, opaque | no: sent once |
| video layer (4:2:0 atlas) | 1.5 | no | every frame, only the tiles that changed |

The cluster cannot change a compressed texture in place, on iDrive 7 or
iDrive 8: only uncompressed textures take updates. New pixels for an
`etc2rgba` or `etc2rgb` asset mean a new asset sent whole, which costs its
full size in upload.

- **Artwork sent once, then animated** by moving, scaling, fading or
  switching sprite-sheet frames: a compressed asset, preloaded
  ([Animating preloaded assets](#animating-preloaded-assets)).
- **Text:** a text layer ([below](#text)).
- **Pixels that change often** (drawn per frame, partial updates): `rgba8` or `r8`, updated by rectangle, or an effect shader that
  draws them.
- **Live video:** a video layer.

The trade-off is two limits all clients share: the service's 16 MB of pixel
memory (image layers and uncompressed assets count twice their size,
compressed assets once, a video layer about four times its 4:2:0 frame; mesh
geometry counts too) and the upload cap (5500 KB/s as shipped, lower while
the link struggles: the `budget` event). Compressed assets spare both;
uncompressed ones cost upload at each change.

### Shaders

GLSL ES 1.00, or GLSL ES 3.00 where a shader starts `#version 300 es` (the
two shaders of an effect or part the same version; `in` and `out` in place
of `attribute` and `varying`). The renderer fills these uniforms wherever a
shader declares them, so in every shader they are reserved for it and must
be mat4:
`u_mvp`, `u_mv`, `u_m`, `u_v`, `u_p` (model-view-projection, model-view,
model, view, projection) and `u_normal` (the inverse transpose of `u_mv`).
A part's vertex shader reads `vec3 a_position` (an `attribute`, or `in` in
GLSL ES 3.00) and any of `vec3 a_normal`, `vec2 a_texcoord`, `vec4
a_color`, and, to a service whose hello has `attributes` 2, `vec2
a_texcoord1`, `vec2 a_texcoord2` and `vec4 a_color1` (a second and third
texture coordinate and a second colour, so a converted mesh keeps its whole
vertex format); its geometry must carry every attribute it reads (else
`the part's vertex shader reads a_color1, which the geometry lacks`).

### Uniforms

Without `type`, `v` is 1 to 4 numbers separated by spaces: a float, vec2,
vec3 or vec4. With `type` (`float`, `vec2`, `vec3`, `vec4`, `mat4`), `v` is
up to 1024 finite numbers, whole elements of the type: one value, or an
array uniform of that many elements (a mat4 is 16 numbers in GLSL's column
order). `part` names a mesh layer's part; an effect layer has none. A quad
or part holds at most 32 uniforms and 4096 numbers. A name the shader does
not have is dropped.

### Mesh geometry (`M`)

```
u32 ref | u32 part | u32 vertices | u32 indices | u8 mask |
f32 positions (xyz per vertex) |
[f32 normals (xyz)]      mask 1    a_normal
[f32 texcoords (uv)]     mask 2    a_texcoord
[f32 colors (rgba)]      mask 4    a_color
[f32 texcoords1 (uv)]    mask 8    a_texcoord1  (hello attributes 2)
[f32 texcoords2 (uv)]    mask 16   a_texcoord2  (hello attributes 2)
[f32 colors1 (rgba)]     mask 32   a_color1     (hello attributes 2)
u16 indices (as the part's draw mode takes them)
```

The arrays come in this order, each present only with its bit; an older
service refuses bits 8, 16 and 32 (`mesh mask bits are 1 (normals), 2
(texcoords) and 4 (colors)`), and every service refuses bits 64 and 128.
The C++ client's `Geometry` has `texcoords1`, `texcoords2`, `colors1`
(`takes_attributes2()`), the Node client's geometry the same keys.

All little-endian. 1 to 65535 vertices; 1 to 196605 indices, as many as
the part's draw mode takes (whole triangles by default), each less than the
vertex count; every value finite; the body at
most 4 MiB and exactly this long. Anything else is refused with an `error`
event (`op` `mesh`). The geometry becomes immutable resources in the
renderer: a part's geometry may be replaced, at most once a second, and its
bytes spend the shared upload budget.

### Animations

The renderer plays an animation by itself; nothing is sent per frame. `anim`
is the client's number for it (1 or more), unique within the layer: sending
it again replaces it where it is (a needle sent to a new value moves on from
there; several replacements before the next flush, only the newest is
made, the old one playing until then), `stop` ends it and its property goes
back to what the client set. A layer plays at most 16. An animation's keys
go to the renderer with the scene (about 8 bytes a key with one value) out
of a share of the upload cap of their own: an eighth of it, split evenly
between the targets, the rest pacing the layers' writes while an animation
waits for its keys (with none waiting, the writes have the whole cap, and
the share fills only while they have the rest), so animations and writes
never wait on each other, nor one target's animations on another's, and
together stay within the cap. A target's flush makes waiting animations while its share has
bytes left, the connections with animations waiting taking turns, and those
left start at its next flushes; a flush goes past the share by less than
one animation (at most 20,480 bytes, 1,024 keys of four values), which its
next refills repay. Nothing is refused for the budget: an animation sent
again after a reconnect, or one a new scene makes again, waits its turn the
same way. Replacing one sends its keys and stopping or dropping one sends
none, except on iDrive 7: there the ones replaced, stopped or dropped stay
in the renderer's animation system, and once their keys outnumber the live
ones' (and 4,096), every animation still playing on the target is made
again in a new system, a few a flush within the target's share, each going
on from where it was; once none plays on the target any more, the system
goes with every one it kept at the next flush. A replacement that plays elsewhere gives the old part
or uniform back its own value once it is made.

| Field | |
|---|---|
| `part` | a mesh layer's part; absent: the layer's quad, or a mesh layer's camera |
| `property` | `rotate`, `translate`, `scale` or `uniform` |
| `name` | the uniform's name (`property` `uniform`) |
| `keys` | `t:v[,v,v,v] t:v ...`: `t` in ms from the start, ascending; every key the same number of values; at most 256 keys |
| `loop` | 1: from the first key again after the last; 0 (default): holds the last |
| `since` | to a service whose hello has `animation_since` 1: the time the first key stands for, in ms of the unit's monotonic clock (`CLOCK_MONOTONIC`, Node's `process.hrtime()`). Made later, the animation starts from where it would be by then, so what the message waited does not show as a jump against the one it replaces. A time to come counts as now; one over by then plays its last 100 ms |
| `interp` | `linear` (default) or `step`; to a service whose hello has `curves` 1, `ease_in`, `ease_out`, `ease_in_out` (each segment between two keys eased by a cubic: starting slow, ending slow, or both) or `smooth` (a Catmull-Rom curve through every key, without corners where segments meet) |

Values a key takes:

| On | `rotate` | `translate` | `scale` | `uniform` |
|---|---|---|---|---|
| an image or effect layer | 1: degrees clockwise about the pivot | 3: pixels right, down, out from its place | 3 | 1, 3 or 4: float, vec3, vec4 |
| a mesh part | 3: degrees about x, y, z, right-handed | 3 | 3 | 1, 3 or 4 |
| a mesh layer's camera | 3 | 3 | — | — |

Animations are kept, and start again when a scene is published again.

An eased curve is played by the renderer as linear keys the service
samples from it: each segment in up to 16 steps, at least a millisecond
apart, at most 1,024 keys in all. It plays the same on RAMSES 19 and RAMSES
27 (which has no curved splines), and costs no more to send than its
keys. The service works the curve out in double; a curve that leaves the
range of a float (keys near ±3.4e38) is refused (`the curve leaves the
numbers a key holds`).

### Draw modes and instances

Send these only to a service whose hello has `draw` 1. A part's `draw` is
how its indices are drawn, the modes RAMSES 19 and RAMSES 27 share:
`triangles` (default; whole triangles), `triangle_strip` (3 or more),
`lines` (whole pairs), `line_loop` (2 or more) or `points` (1 or more; the
vertex shader sets `gl_PointSize`). Lines are a pixel wide. Geometry whose
index count does not fit its part's mode is refused (`the part's indices
are ...`). A part's `instances` (1-256, default 1) draws its geometry that
many times in one draw, `gl_InstanceID` telling them apart in a GLSL ES
3.00 vertex shader (`#version 300 es`, `in` and `out` in place of
`attribute` and `varying`). Both are set when the part is made.

Instances above 1 are taken only by a service whose hello has `instances`
1; otherwise the part is refused (`instances are off on this cluster`).
On iDrive 7 they are on as shipped: the cluster's renderer draws GLSL ES
3.00 and instanced draws. `instancing = 0` in `cluster-render.conf` turns
them off, and with them the GLSL ES 3.00 shader for distance-field
[text](#text). On iDrive 8 they are off as shipped (`id8_instancing = 0`):
whether its cluster draws them is not known, and if it could not, its
renderer would hold up the whole target's scene, every app's content on
it, until it gave up on the effect.

What a frame draws is bounded, in indices drawn (a part's indices times its
instances, or with `part_set` 1 its `count` while it is visible): a part at most 196,605 (65,535 triangles, as many as one part's
geometry holds without instances), a mesh layer's parts together 393,216,
and every mesh layer on a target, of every client, on screen and in
canvases, 786,432 (262,144 triangles). Geometry past one of them is refused
(`a part draws at most 196605 indices: its indices times its instances drawn`, `a mesh layer's parts draw at
most 393216 indices together`, `a target's mesh layers draw at most 786432
indices together`).

### Instance data

Send these only to a service whose hello has `part_set` 1. A part's
`count` (sent with its `part`, or later with `part_set`) is how many of its
`instances` are drawn now, 0 to `instances` (default all), and `visible`
(1 default) whether it draws at all; both are kept and made again in each
new scene. A part hidden or at `count` 0 is out of its layer's render group:
it costs the GPU nothing and what follows it ([below](#part-hierarchies))
still draws. The [index bounds](#draw-modes-and-instances) count what is
drawn, a part's indices times its `count` while visible: geometry may be
sent at `count` 0, and a `part_set` that would draw past a bound is refused
with the bound's reason, nothing changed. A `part` whose `count`,
`visible` or `order` is refused makes no part: the fields are checked
before it is made, so the op sent again without the fault is taken.

The error for a refused `part_set` also carries `part`, the update's `seq`
when it had one, and the part's state as the service still holds it:
`visible`, `count` and `order`. These state fields are absent for a pivot.
A client that keeps a part's state to send again after a reconnect can
rebuild it from that state and the updates it sent after `seq`. Then a
refused update is not sent again. The C++ and Node clients do this. They
also refuse a `count` past the part's `instances` or an `order` outside
-1000 to 1000 before sending anything. After a reconnect they send a
part's state before its geometry, so a part at `count` 1 with many indices
is not checked at its full `instances`.

Per-instance data is uniform arrays indexed by `gl_InstanceID` in a GLSL ES
3.00 vertex shader (there are no per-instance attributes): `uniform` with
`type` and `part`, up to 1,024 numbers an array, 32 uniforms and 4,096
numbers a part ([Uniforms](#uniforms)). Every GPU links only so many
uniform vectors a stage: the hello's `uniform_vectors` (vertex, 256 as
shipped: GLSL ES 3.00's least) and `fragment_uniform_vectors` (224).
A part's shaders are counted from their declarations when the part comes,
a `float`, `int`, `bool` or vector one vector, a `matN` N, an array its
elements times that, samplers none, comments left out and every
declaration counted so every `#if` branch counts (`#if 0` too). An array's
size is a whole number of at most 32 bits, a name `#define`d as one, alone
or in parentheses (`#define N 4`, `#define N (4)`), or a `const int` or
`const uint` of one (`const int N = 4;`, the only place the name is given a
value, in a shader whose every `#define` is of a number); the largest
where a name has several. `vec4[4] u_a` is counted as `vec4 u_a[4]`. A
name `#define`d as anything else, such as an expression (`2 + 1`) or
nothing, sizes no array. The preprocessor may declare nothing the count
does not see, so a shader is refused for a function-like macro
(`#define f(x)`), a `#define` of a word of the language or of a uniform's
name, a `#define` whose text holds `uniform`, a type or another word
declarations are made of (`struct`, `const`, `layout`, a precision, `in`,
`out`), `#undef`, a backslash anywhere (a continued line) and a `uniform`
inside parentheses. A uniform the count cannot size, a struct or block type,
an array of arrays or a size of anything else, refuses the part (`a
uniform of type S (a struct or a block) is not counted: declare its
members as plain uniforms`), so the count never falls short. Past either
budget, the part is refused (`the part's vertex shader's uniforms take
257 vectors; the display takes 256`) and nothing reaches the display, whose
renderer would otherwise fail on the shader and hold up the target's scene.
An effect layer's shaders are counted the same way when the layer comes
(`the effect's fragment shader's uniforms take ...`).
`cluster-render.conf` raises both once the cluster's GPU limits are known.

A mesh layer has at most 256 parts, a client's mesh layers 1,024 together
(past it: `a client's mesh layers have at most 1024 parts together`).

**Splitting a large set.** Pack each instance's data into vec4s, so no
vector is half empty (a vec3 array takes a whole vector an element), and
put as many instances in one part as its vertex shader's vectors allow:

    per part = floor((uniform_vectors - other vectors of the stage) / vectors an instance)

with `u_mvp` and any other matrix 4 vectors each. Make
`ceil(cap / per part)` parts of that many `instances`, the same shaders and
geometry, in one mesh layer (so they share its depth), each sent its slice
of the arrays, and set each part's `count` to the instances of its slice in
use (the last one fewer, the rest 0 and drawn nothing). A frame then sends
only the slices that changed and the counts: the renderer does the per-vertex
work on the cluster's GPU. At the shipped 256 vectors, with `u_mvp`:

| G65 set | Floats an instance | Vectors | Per part | Parts at the cap |
|---|---:|---:|---:|---|
| lane segments (8 vec3) | 24 | 6 | 42 | 1,600: 39 |
| boundary backgrounds (4 vec3) | 12 | 3 | 84 | 1,600: 20 |
| markings (4 vec3 + 7 floats) | 19 | 5 | 50 | 1,600: 32 |
| highlight | 17 | 5 | 50 | 200: 4 |
| road mask | 19 | 5 | 50 | 100: 2 |
| LSA, LCW, RGA, ALC, carpet | up to 20 | 5 | 50 | 50: 1 |

Each array stays within 1,024 numbers (42 instances of 6 vectors: 1,008).
With a GPU known to link 1,024 vectors (`uniform_vectors = 1024`), a lane
part holds 170 and 10 parts carry 1,600.

```json
{"op":"part","ref":4,"part":1,"vs":"#version 300 es\nin vec3 a_position;uniform mat4 u_mvp;uniform vec4 u_seg[252];...","fs":"...","instances":42,"count":0}
{"op":"uniform","ref":4,"part":1,"name":"u_seg","type":"vec4","v":"..."}
{"op":"part_set","ref":4,"part":1,"count":17}
```

### Part hierarchies

Send these only to a service whose hello has `nodes` 1. A part sent with
`parent` (another part of the layer, made before it) follows it: its
transform and animations are relative to its parent's, so turning a parent
turns everything that follows it. A part sent with `node` 1 and no shaders
is a pivot: it draws nothing and takes no geometry (`a pivot draws
nothing`), and is transformed, animated and followed as a part; one sent
with `vs` or `fs` is refused (`a pivot (node 1) has no shaders`). A parent
is made first, so a part never follows itself or a part that follows it; a
part whose parent is not there is refused with nothing made (`a part's
parent is another part of the layer, made before it`). A part dropped, a
pivot or one that draws, leaves what followed it following the layer's
camera view, as if sent with no parent. Pivots and parents
work alike in a [canvas](#canvases). The parts of a layer are made again in
each new scene, each with its parent; the client libraries send parts again
after a reconnect in the order they were made.

### Text

Send these only to a service whose hello has `text` 1. A client sends a
font once: an `r8` asset of its glyphs and a table of where each glyph is
and how it advances. A text layer draws one line of a string from it: the
service lays the string out and draws each glyph as two triangles of its
own, sampling the atlas once a pixel, from vertex buffers its scene keeps.
A string change is one `text` message carrying the string.

- **A font** (`font`): `ref` (the client's own, as a layer's or an
  asset's), `asset` (an `r8` asset of the client's, up to 2048x2048),
  `line` (the line's height in atlas pixels, 1-2048), `glyphs`
  (`code:x,y,w,h,left,top,advance ...`: a Unicode scalar value, its box in
  the atlas, its offset from the pen and from the line's top, and its
  advance, in atlas pixels; at most 1024 glyphs, each once; offsets -2048 to
  2048, advances 0 to 2048), `kerning` (`first,second:amount ...`: pairs of
  glyphs the font has, -2048 to 2048, at most 4096), `sdf` (0 by default: the
  atlas holds coverage; 1-64: it holds a distance field, 0.5 on the edge,
  this many atlas pixels each side). Anything else is refused with nothing
  made (`a font's atlas is an r8 asset`, `glyph 65: its box is outside the
  atlas`, `glyph 65 comes twice`, `kerning 65,67: a glyph the font lacks`,
  ...). A client has at most 8 fonts; a font's table counts in the
  service's memory. `drop` drops one, refused while a text layer draws from
  it (`font in use`); its asset is refused while the font is there (`asset
  in use: a font draws from it`).
- **A text layer** (`layer` with `kind` `text`): `font` (a font whose asset
  is on the layer's target), `max` (the glyphs it holds, 1-256, 64 by
  default), and its `text` (UTF-8, at most 1024 bytes), `align` (`left` by
  default, `center`, `right`), `spacing` (pixels between characters, -1024
  to 1024), `size` (the line's height in the target's pixels; 0, the
  default: the layer's height) and `color` (`r g b a`, straight alpha 0-1,
  drawn premultiplied). A `text` message sets any of these but `font` and
  `max`; a `set` changes its layer fields. It is turned, scaled and stacked
  as an effect layer, and its `u_color` animated with `animate` (`property`
  `uniform`). It takes no `uniform`, `bind` or `link`, and draws on its
  target, not in a canvas. Text past 1024 bytes or not well-formed UTF-8
  (overlong, surrogates, past U+10FFFF, cut short) is refused (`text is
  at most 1024 bytes of UTF-8`, `text is not UTF-8`) and the layer keeps
  its string; in a `layer` message the layer is made with no string, and
  the string is refused with an `error` event of `op` `text`.
- **A glyph write the renderer refuses:** the layer is hidden and in
  `error` with the reason (`the renderer refused N glyphs`) until its
  string, its style or its target's scene changes; the target's other
  layers flush on.
- **Layout:** the font scaled to `size`; each glyph's top-left on whole
  pixels, so a font drawn at the size it was made maps each texel to a
  pixel; kerning and `spacing` between characters, none after the last;
  aligned in the rect by whole pixels; a character the font lacks advances
  by the font's space, or not at all; glyphs cut at the rect's edges, the
  atlas box with them; past `max` glyphs the rest are not drawn. Glyphs
  that overlap (kerning, a bearing) are drawn over each other.
- **Cost:** a string change sends its JSON message alone (a line of 64
  glyphs: about 100 bytes); the service writes 64 bytes a glyph into the
  scene, at most 30 times a second a layer, the newest string each time,
  within the upload budget. Each frame draws two triangles a glyph and
  samples the atlas once for each pixel a glyph covers. A layer's buffers
  (76 bytes a glyph of its `max`, twice) count in the service's memory.
- **Sharp at any size:** make the font at the size it is drawn, or send a
  distance field (`sdf`), whose edge stays about a pixel wide on screen at
  any size and scale. Where the cluster draws GLSL ES 3.00 (the hello's
  `instances` 1, set by `instancing` and `id8_instancing` in
  `cluster-render.conf`) the service draws it with a shader that takes the edge's
  width from screen-space derivatives, whatever the layer's turn, scale or
  animations; elsewhere from the layer's size and its largest scale (`sx`,
  `sy`, and the largest a `scale` animation of it reaches).

Both clients come with a helper that packs glyphs into an atlas and sends
it with its table (`js/cluster_render_text.js`; `include/cluster_render/text.h`,
in `libcluster_render_client.a`): from glyph bitmaps (any rasteriser the
app has, at build time or on the unit), a monospace grid image, or an
AngelCode BMFont (`.fnt` text and its page's pixels, R8 or the alpha of
RGBA; one page, glyphs not packed in channels, inside the page, no negative
`xadvance`). Its `set()` says whether the string fits (no more glyphs than
the layer holds, no wider than its rect); a string the service would
refuse is refused there, nothing sent, the last one kept. A helper's font
owns its atlas: dropping the font drops the atlas. An app that draws text
requires the `cluster-render` release that has it; a client holds its
fonts, their atlases and its text layers until a service's hello has
`text` 1, and never sends them to an older one.

```js
const { Font, Text } = require('./cluster_render_text.js');
const font = Font.fromBMFont(fntText, { pixels: pageAlpha, w: 512, h: 256 });
const fontRef = font.asset(cr, 'panel');
const speed = new Text(cr, font, fontRef, { target: 'panel', x: 1300, y: 300, w: 400, h: 96,
    align: 'right', color: [1, 1, 1, 1] });
speed.set('123 km/h');
```

### Animating preloaded assets

Artwork sent once as assets is animated with no more pixels sent: an effect
or mesh layer samples it, and a uniform, a `set` or an animation changes what
is drawn.

- **A sprite-sheet frame:** the shader samples a sub-rectangle of the asset
  named by a uniform. Each `uniform` picks another frame (a message of a few
  dozen bytes), or an `animate` with `interp` `step` plays the frames in
  the renderer with nothing sent per frame (up to 256 keys).
- **Move, scale, rotate:** `set` `x`, `y`, `sx`, `sy`, `rotate`, or
  `animate` `translate`, `scale`, `rotate`.
- **Fade:** a uniform the shader multiplies alpha by (`opacity` is for
  video and image layers), set or animated.
- **Shader-driven motion:** `time` 1 gives the shader the renderer's clock.
- **Meshes:** a part samples an asset through `bind` with `part`, with its
  geometry's `a_texcoord`; its uniforms, transforms and animations as above.

A 4x2 sheet of 128x128 frames in one 512x256 `etc2rgba` asset (131,072
bytes, sent once), played at 12 frames a second and turning:

```
{"op":"asset","ref":1,"target":"panel","format":"etc2rgba","w":512,"h":256}
F ref 1, no rects, the sheet's 131,072 bytes
{"op":"layer","ref":2,"target":"panel","kind":"effect","x":800,"y":300,"w":128,"h":128,
 "fs":"precision mediump float;uniform sampler2D u_sheet;uniform vec4 u_cell;uniform float u_alpha;varying vec2 v_uv;void main(){vec4 c=texture2D(u_sheet,u_cell.xy+v_uv*u_cell.zw);gl_FragColor=vec4(c.rgb,c.a*u_alpha);}"}
{"op":"bind","ref":2,"sampler":"u_sheet","asset":1}
{"op":"uniform","ref":2,"name":"u_alpha","v":"1"}
{"op":"animate","ref":2,"anim":1,"property":"uniform","name":"u_cell","interp":"step","loop":1,
 "keys":"0:0,0,0.25,0.5 83:0.25,0,0.25,0.5 167:0.5,0,0.25,0.5 250:0.75,0,0.25,0.5 333:0,0.5,0.25,0.5 417:0.25,0.5,0.25,0.5 500:0.5,0.5,0.25,0.5 583:0.75,0.5,0.25,0.5 667:0,0,0.25,0.5"}
{"op":"animate","ref":2,"anim":2,"property":"rotate","loop":1,"keys":"0:0 4000:360"}
```

`u_cell` is the frame's top-left and size in texture coordinates (x, y, w,
h). Keep frames on 4-pixel boundaries for the compressed formats, and with
`bilinear` sampling leave a pixel of gap between them.

### Render state

Send these only to a service whose hello has `render_state` 1 (an older
one ignores them, and takes only the `blend` values `alpha`, `add` and
`none` of a part). An effect layer takes the blend fields and
`color_mask`, when it is made and in a `set` (the fields sent change, the
others stay); a mesh part takes them all with its `part` message. On a
video, image or mesh layer's `set` they are ignored.

| Field | Default | |
|---|---|---|
| `blend` | `alpha` | a preset: `alpha` (over what is below at source alpha), `add` (added at source alpha), `none` (written over), `premultiplied` (a colour already multiplied by its alpha, over), `max`, `min` (each channel's larger or smaller), `subtract` (taken away at source alpha) |
| `blend_src`, `blend_dst` | the preset's | the colour's factors: `zero`, `one`, `src_alpha`, `one_minus_src_alpha`, `dst_alpha`, `one_minus_dst_alpha` |
| `blend_src_alpha`, `blend_dst_alpha` | the preset's | alpha's factors, the same names |
| `blend_op`, `blend_op_alpha` | the preset's | `add`, `subtract` (source minus destination), `reverse_subtract`, `min`, `max` |
| `color_mask` | `rgba` | the channels written: some of `r`, `g`, `b`, `a`, each once, or `none` |
| `depth_func` | `less_equal` | parts: `less`, `less_equal`, `equal`, `not_equal`, `greater`, `greater_equal`, `always`, `never`; with `depth` 1 |
| `depth_write` | 1 | parts: 0 tests depth without writing it; with `depth` 1 |
| `stencil_func` | `off` | only in a [canvas](#canvases) with `depth` 1, and to a service whose hello has `canvas` 1: `off`, `never`, `always`, `equal`, `not_equal`, `less`, `less_equal`, `greater`, `greater_equal` (the fragment's `stencil_ref` against the stencil, both under `stencil_mask`). The other stencil fields never turn the stencil on; a `set` without `stencil_func` keeps it |
| `stencil_ref`, `stencil_mask` | 0, 255 | 0-255 |
| `stencil_fail`, `stencil_depth_fail`, `stencil_pass` | `keep` | what the stencil becomes when the test fails, when it passes but depth fails, and when both pass: `keep`, `zero`, `replace` (by `stencil_ref`), `increment`, `increment_wrap`, `decrement`, `decrement_wrap`, `invert` |

A `blend_*` field changes the preset it is sent with (or the look the layer
has) into a custom one; with `blend` `none` it is refused. The factors are
the ones RAMSES 19 has: no colour or constant factors, on iDrive 7 and
iDrive 8 alike. A quad tests no depth (but see [cut-outs](#cut-outs)) and culls nothing; an effect layer's
`depth` and `cull` fields are ignored. Every value is checked before the
renderer sees it: a name outside these is refused with an `error` event
and nothing is made.

What a layer draws stays in its rect's place in the stack: a blend that
reads or clears the destination changes only the pixels its own quad or
part covers, as an opaque layer there would. A part's depth test sees only
its own layer's depth: each mesh layer's pass clears depth first.

Stencil fields on screen, or in a canvas without `depth`, are refused: the
display's stencil belongs to every scene it draws ([cut-outs](#cut-outs)
mark it).

### Mipmaps and samplers

Send these only to a service whose hello has `samplers` 1 (an older one
refuses the new `sampling` and `wrap` values and ignores the rest).

An asset sampled with `nearest_mips`, `bilinear_mips` (bilinear within the
nearest level) or `trilinear` (between the two nearest) has mip levels: an
`rgba8` or `r8` asset every level down to 1x1, which the service makes
from its pixels (each pixel the mean of the four above it; RGBA weighted by
alpha, so transparent pixels lend no colour) and writes with them: whole
with the asset, and again in the rectangles a change touches, each level's
under it, within the upload budget. A compressed asset's levels come from
the client, after its picture in its one frame, down to the last level
whose sides are both multiples of 4 (a 64x32 `etc2rgba` asset: 64x32,
32x16, 16x8 and 8x4, 2,720 bytes in all; RAMSES 27 warns that a smaller
ETC2 level may fail to upload). Its frame is that chain or is refused
(`a whole asset is N bytes`). The levels count in the pixel memory (an
`rgba8` asset's about a third more).

`min_linear_mag_nearest` and `min_nearest_mag_linear` sample linear when
the asset is drawn smaller and nearest when larger, or the other way round,
from its picture alone. `mirror` repeats the asset mirrored. `anisotropy`
2-16 samples a surface seen at a slant sharper, as far as the display's GPU
goes (iDrive 7 and iDrive 8 not checked on a car).

### Cube maps

Send `cube` 1 only to a service whose hello has `cube` 1. An asset with
`cube` 1 is a cube map: `w` x `w` faces (`h` the same), any format, its
one frame the six faces one after another, +x, -x, +y, -y, +z, -z, each as
an asset of that format and size, rows top to bottom. A shader samples it
with `samplerCube` and `textureCube` (`texture` in GLSL ES 3.00), bound as
any asset. A cube map is bound to a `samplerCube`, and only a cube
map is: a `bind` of a cube map to a `sampler2D`, or of another asset or a
canvas to a `samplerCube`, is refused (`the shader's u_sky is a ...`), as
is one to a uniform the compiled effect has as no sampler (`the shader has
no sampler ...`). The kinds are the compiled effect's, as the display's
library reflects them; on iDrive 7, whose library reports one type for
both, a sampler's kind is taken from its declarations where they agree (a
type behind a define, or other kinds in other `#if` branches, leave it
unchecked). A layer whose sampler the display does not bind is in `error`,
never shown. Like a compressed asset it is sent whole and once (`a cube map
is sent whole, with no rects`, `a cube map is sent once`), has no mip
levels, and its six faces count once in the pixel memory and the upload
budget; the faces must fit one frame message (a 479x479 `rgba8` cube map,
or a 1,356x1,356 `etc2rgb` one, at most). To an older service, which
knows no `cube`, the asset is a plain one: its six-face frame is refused
(`a whole asset is ... bytes`) and the layers sampling it stay `stalled`,
nothing drawn. Check the hello's `cube` (`takes_cube()`, `cubeMaps`)
first.

### Shared values

Send these only to a service whose hello has `values` 1. A value is a
client's float, `vec2`, `vec3` or `vec4` on a target, made by `value` with
its first `v` (zeros when absent), which uniforms of the client's effect
layers and mesh parts there follow (`link`), on screen and in canvases.
One `value` with its ref and a new `v` sets it, and one `animate` of it
moves it, for every uniform that follows it at once: the display holds it
once (a RAMSES data object bound to each uniform), so they never drift
apart, whenever each was linked, and a change costs one value's bytes
however many follow it.

- **Links:** `link` makes the layer's uniform `name` (a mesh layer's
  part's, with `part`) follow `value`, sent again with another value to
  follow that one, with `value` 0 to follow none; a `value` that is not a
  ref is refused (`value is a value's ref, or 0 to unlink`). The uniform is
  checked when the link is sent, whether or not the target is in a scene,
  against the effect's uniforms as the display's library compiled it (one
  of a list, a struct's member as `u_lamp.k`, the `#if` branch taken): there
  (`the shader has no uniform ...`), plain, not an array (`... is an array:
  a value is linked to a plain uniform`), and of the value's type (`the
  shader's u_glow is a vec3, the value a float`); a pivot has none (`a
  pivot has no uniforms`). Where the display cannot describe a shader's
  uniforms, no link to it is taken (`the display cannot describe this
  shader's uniforms: no link to it`) and its uniforms keep their own
  values. A
  followed uniform's own `uniform` messages are kept, not drawn, and drawn
  again when it is unlinked. A uniform an animation of the layer plays is
  not linked (`an animation plays the uniform: stop it first`), nor is a
  linked uniform animated on its own (`the uniform follows a value`). A
  layer has at most 32 links. A canvas drawn once (`once`) draws again
  when a value one of its layers follows is set, animated or stopped.
- **Animation keys** are made within the target's upload budget, the
  clients taking turns, as a layer's are ([Animations](#animations)).
  Dropping a value that was animated makes no other animation again.
- **Animations:** `animate` with the value's ref, `anim`, `keys` of the
  value's width, `loop` and `interp` as a layer's, `property` `value` or
  none. A `float`, `vec3` or `vec4` is animated; a `vec2` is only set
  (`a vec2 value is set, not animated`). At most 16 a value; `stop` ends
  one, the value back to what was last set.
- **Limits:** 32 values a client, 128 in all (`too many values`). A value
  is the client's own: another client's layers cannot follow it (`no such
  value`), nor a layer on another target (`the value is on another
  target`).
- **Dropped** with `drop`: every uniform that followed it takes its own
  value again. Values are made again, set and animated, in each new scene
  of their target, before the layers; the client libraries send them again
  after a reconnect with the assets, and the links with the binds.
- **An older service** answers `value` and `link` with `unknown op`, and
  an `animate` of a value with `no such layer`; its uniforms keep their
  own values.

```json
{"op":"value","ref":20,"target":"panel","type":"float","v":"0.5"}
{"op":"link","ref":4,"name":"u_glow","value":20}
{"op":"link","ref":7,"part":2,"name":"u_glow","value":20}
{"op":"animate","ref":20,"anim":1,"keys":"0:0 600:1 1200:0","loop":1,"interp":"smooth"}
```

### Canvases

Send these only to a service whose hello has `canvas` 1. A canvas is a
client's off-screen picture on a target: `w` x `h` RGBA, drawn in by the
client's effect and mesh layers made with its `canvas`, and sampled by
layers on the target (its own or the client's others, not those drawn in
it) through `bind`, as an asset. A layer drawn in a canvas samples only
canvases made before its own (else `a layer in a canvas samples only
canvases made before its own`): those are drawn first in each frame, so
it never reads a picture not drawn yet.

| Field | Default | |
|---|---|---|
| `w`, `h` | — | 1-2048 |
| `depth` | 0 | 1: a depth-stencil buffer of its own, for parts' depth tests and the [stencil](#render-state) fields |
| `clear` | `0 0 0 0` | the RGBA (0-1) it is cleared to at the start of each frame it is drawn |
| `once` | 0 | 1: drawn once, and again only with the flush that changes something in it (a layer in it written, moved, shown or hidden; an asset or a canvas a layer in it samples written or drawn), and when its target is shown again after being parked or locked; its layers' animations and `time` do not move it in between |
| `sampling`, `wrap`, `wrap_u`, `wrap_v`, `anisotropy` | `nearest`, `clamp`, 1 | as an asset's, without mipmaps |
| `samples` | 1 | 4: drawn with 2x2 samples a pixel ([below](#canvas-samples)); to a service whose hello has `canvas_samples` 4 |
| `share` | — | the `ref` of a canvas of the client's made before it, drawn in that one's buffers ([below](#canvas-passes)); to a service whose hello has `canvas_share` 1 |
| `resolve` | — | how its 4 samples are averaged ([below](#canvas-samples)): `filter`, the cheaper copy, or `fetch`, as `canvas_resolve` in cluster-render.conf says; iDrive 7, to a service whose hello has `canvas_light` 1 |
| `rest_ms` | 0 | 1-60000: rests this long after its last animation, whatever `canvas_rest_ms` says (0: as that says); to a service whose hello has `canvas_light` 1 |

- **Drawn** by the display's renderer, in passes of the canvas's own,
  before the target's own passes and after those of the canvases made
  before it; its first pass clears it. The canvas's layers are ordered among
  themselves by `class`, `z` and age, are drawn as a layer on screen is
  (visible and ready, nothing they sample refused, and once what they
  sample is written: `waiting`, `an asset it samples is not written yet`),
  and are never in the target's stack: they make no target wanted, are not
  faded, suspended or held, and show (`layer` event `shown`) once drawn in
  it. A layer on screen sampling the canvas wants the target as any layer.
  A canvas without `once` is drawn each frame only while a layer drawn on
  screen samples it, directly or through layers drawn in other canvases;
  the rest of the time the display skips it, keeping its last picture.
- **At rest** (experimental, off by default: `canvas_rest_ms` 0 in
  cluster-render.conf and no `rest_ms` of the canvas's own, and every canvas without `once` is drawn every
  frame; what follows is with it above 0)**:** a canvas without `once`
  shows at every frame what its
  layers are then, animations included, and the service has the display
  draw it only when that can differ from the frame before. While nothing
  in it moves by itself, it rests: drawn in the flushes that change
  something in it (as `once` lists, and any other change to a layer in it
  or to a value one follows), and not in between. It is drawn every frame
  again from the flush that starts an animation of a layer drawn in it or
  of a value such a layer follows, while a layer drawn in it has `time` 1
  or a looping animation, while an animation waits for its keys, and
  while a canvas its layers sample is drawn every frame; it rests again
  `canvas_rest_ms` after the last key of the
  last of them, by the head unit's clock, and is drawn once more 2 s
  later (the display plays animations on its own clock and does not
  report their end: a display further behind than that, or one that
  stood still, can be left on an earlier frame until the next change,
  which is why this is off until tried on a car). Nothing changes
  for a client: the picture is the one drawn every frame, and `once`
  still means that animations and `time` do not move the canvas. With
  `canvas_rest_ms` 0, and on iDrive 8, no canvas rests.
- **Premultiplied:** a layer drawn in a canvas at the default `alpha`
  blend over its clear leaves colour already multiplied by alpha, as a
  canvas cleared transparent holds. Sample a canvas with `blend`
  `premultiplied` (or `none` where it is opaque): at `alpha` its colours
  are multiplied by alpha twice, darkening its soft and bilinear-sampled
  edges.
- **Costs** nothing of the upload budget to draw: only what its layers
  write is sent. Its pixels twice (what its passes draw, and the copy
  layers sample: the picture turned so that its first row is its top, as
  an asset's), and once more with `depth`, count in the
  service's pixel memory; with `samples` 4 what its passes draw counts four
  times, and with `share` not at all (the table [below](#canvas-samples)). A client's canvases together take at most half
  of it (8,192 KB of the usual 16 MB): its canvases alone cannot fill it,
  though its canvases, assets and layers together still can. A canvas
  the display draws every frame costs its GPU while something shown samples
  it and something moves in it (a looping animation or `time` 1 keeps it
  drawn every frame): a picture that never follows its animations takes
  `once`.
- **Limits:** a client has at most 4 canvases and all clients together 8
  (past either: `too many canvases`), and a target's canvases together at
  most 2048x2048 pixels drawn (a canvas of `samples` 4 four times its
  pixels).
- **Dropped** only with no layer drawn in it or sampling it (`canvas in
  use`) and no canvas sharing it (`canvas in use: the canvases sharing it
  go first`); a client gone takes its layers first, then its canvases.
- **Made again** in each new scene of its target, with its layers, as
  assets are. The client libraries make canvases with the assets after a
  reconnect, before the layers, and hold a canvas, the layers drawn in it
  and binds of it until the service's hello has `canvas` 1: an older
  service, which knows no `canvas` field, would draw such a layer on the
  target itself.

### Canvas passes

A scene of several passes into one off-screen target, each resolved and
composited in a fixed order (the G65 HUD's road, then what drives over
it), is canvases and the layers drawn in them:

- **Order.** A frame draws canvases in the order they were made, each
  whole (its first pass clearing it, its layers by `class`, `z` and age,
  then its copy: what layers sample), then the target's own layers by
  `class`, `z` and age. A layer samples only canvases already drawn in that
  frame ([above](#canvases)). Within a mesh layer, parts are drawn by
  their `order` (`part` or `part_set`, -1000 to 1000, 0 by default; to a
  service whose hello has `part_order` 1), then by their numbers; a part
  hidden, at `count` 0 or without geometry keeps its place for when it
  draws again.
- **Clear.** A canvas's first pass clears its colour to `clear`, and its
  depth and stencil, every frame it is drawn. A mesh layer's pass clears
  depth when one of its parts tests it: its parts share one depth buffer,
  and one mesh layer does not depth-test against another's. In a canvas
  (iDrive 7) a mesh layer none of whose depth-testing parts is drawn
  (hidden, at `count` 0, without geometry, or the layer not visible)
  clears nothing: the clear is of the canvas's whole buffer, and an
  element that waits its turn costs the display nothing.
- **Sharing buffers.** A canvas with `share` draws in the colour and depth
  buffers of a canvas of the client's made before it, of the same target,
  `w`, `h`, `samples`, `depth` and `once`, that shares none (else `a
  canvas shares one of its own that shares none, on its target, of the same
  w, h, samples, depth and once`; a ref that is no canvas: `share is the
  ref of a canvas of the client's`). The other canvas's copy is made
  before this one's first pass clears them, so each keeps its own picture
  to be sampled, and only that picture is this canvas's own memory.
- **Blending.** What a canvas holds is premultiplied ([above](#canvases)):
  composite it with `blend` `premultiplied` (`blend_src` `one`,
  `blend_dst` `one_minus_src_alpha`). Where a pass must keep the target's
  alpha apart from its colour, set the alpha factors and operations of
  its own ([Render state](#render-state)).

The G65 driving frame (800x240, on the HUD target at y 46):

| Step | Made as | Clear | Draws |
|---|---|---|---|
| 1 | canvas R: `w` 800, `h` 240, `depth` 1, `samples` 4 | `0 0 0 1` | a mesh layer: the road's parts |
| 2 | canvas D: the same with `share` R | `0 0 0 0` | a mesh layer: the elements as parts, `order` by their G65 render order (205 to 430) |
| 3 | on the target, a mesh layer | — | the masking path, its fragment shader sampling R at its screen position (`blend_src` `src_alpha`, `blend_dst` `one_minus_src_alpha`, `blend_src_alpha` `one`, `blend_dst_alpha` `one`) |
| 4 | on the target, an effect layer at y 46 | — | D, `blend` `premultiplied` (`blend_src_alpha` `one`, `blend_dst_alpha` `one`) |

### Canvas samples

Send `samples` 4 only to a service whose hello has `canvas_samples` 4. Such
a canvas's passes draw in buffers of twice its `w` and `h` (2x2 samples a
pixel, on an ordered grid), its layers' rects, views and quads in its own
pixels as any canvas's, and its copy makes each pixel layers sample the
plain average of its four samples, read exactly (with `canvas_resolve =
filter` in cluster-render.conf, iDrive 7, one bilinear sample at the corner
the four share instead: a cheaper copy for the display, within one step of
255 of the average where the four differ, by the GPU's filter): the box
resolve of a GPU's 4x multisampling, with each sample shaded (supersampling; a shader's
`gl_FragCoord` is in the larger buffer's pixels, and lines and points are
as many of those pixels wide). The display's GPU draws four times the
pixels into it. Such a canvas is at most 1024 a side, so its buffers stay
within the 2048 every GLES 3.0 GPU makes: a larger one is refused (`a
canvas of 4 samples is at most 1024x1024 (it is drawn at twice each
side)`) and nothing is made; with `samples` 1 a canvas goes to 2048.

The renderer supersamples instead of multisampling: what the cluster's
RAMSES 19 renderer takes for a multisampled render buffer cannot be read
by a sampler, so its resolve would be a blit pass (unproven on the cluster)
into a buffer that still has to be turned over by a copy, and the
multisampled depth buffer has to be held besides. In bytes, for the G65
frame (800x240, `depth` 1):

| | Supersampled (`samples` 4) | Multisampled (not offered) |
|---|---:|---:|
| what the passes draw in, colour | 3,072,000 | 3,072,000 |
| depth and stencil | 3,072,000 | 3,072,000 |
| resolve | — | 768,000 |
| what layers sample | 768,000 | 768,000 |
| canvas R | 6,912,000 | 7,680,000 |
| canvas D sharing R's buffers | 768,000 | 1,536,000 |
| both | 7,680,000 | 9,216,000 |

Both supersampled canvases fit a client's half of the pixel memory (8,388,608
of the usual 16 MB); multisampled they would not, so the limit needs no
change and the stock cluster keeps the other half.

### Frame guard

The service holds what each target's canvases cost a second to a budget
(`cluster-render.conf` `frame_*`; README.md "Frame guard"). Neither is a
hard cap on the hardware; both are proxies:

- **GPU:** an area count, per target: each draw of a canvas counts its
  `w` x `h` x `samples` and its copy's `w` x `h` (a canvas drawn every
  frame counted at `frame_display_fps`, 60; one paced, at rest or drawn
  `once` as often as it is drawn). It leaves out overdraw (a pixel drawn by several
  parts counts once), the cost of a pass and of a shader, and the layers
  drawn on the target itself. The cluster gives the head unit no GPU time,
  so 125 Mpx/s (a target's whole canvas area, 2048x2048, 30 times a
  second) is an area bound, not a measured GPU share.
- **CPU:** the wall time of the service's render of the target on the head
  unit (staging and flush, waits included), 150 ms a second; not a CPU
  quota.

A full 5 s window over either steps the target's canvases down from no
limit to 30, 20, 15 and 10 draws a second, at least 15 s apart; a level
comes back up after `frame_recover_ms` (60 s) with the cost at the level
above within 80% of the budget. A canvas drawn every frame is then paced:
it keeps its picture between draws and what its layers change shows at its
next draw. A canvas drawn `once` is redrawn for a change at most that
often, the changes in between drawn together. A canvas sampling another is
drawn again only when that one is drawn, not at each flush between. A
canvas the renderer does not let pace goes on drawn every frame, counted
so, and is asked again. If some of its passes took the change and putting
them back failed, the passes are mixed. The service then knows this
state. It redraws the canvas every frame, counts it as drawn every frame,
and asks again every 100 ms until every pass agrees, including after the
guard has gone back to every frame. Nothing else slows: not the layers drawn on the target itself, not the stock
cluster's content, and the service's priority never changes. Each change
comes as a `frame_cap` event to every client and a `frames` line of the
status. The G65 frame (two 800x240 canvases of `samples` 4, 1.92 Mpx a
draw) is 115 Mpx/s every frame at 60, within the shipped 125.

### Scene files

On a target with `<target>_scene_files` 1 (cluster-render.conf; 0, off, on
every target as shipped; the RAMSES 19 backend), a client may have the
service load a RAMSES scene file as the target's whole scene in place of
the layers: content authored beforehand, saved with its resource files
(`RamsesClient::saveSceneToFile`), drawn by its own cameras and passes, and
changed live by edits ([below](#scene-edits)).

| Field | |
|---|---|
| `file` | the scene file, an absolute path |
| `res` | its resource files, absolute paths separated by spaces (at most 16; none: empty) |
| `sha256` | the SHA-256 of `file`, then of each file of `res` in its order: hex, separated by spaces |
| `contend` | as a layer's |
| `layers` | 0 (default): the target's layers wait while the file is there; 1: they are drawn over it ([below](#layers-over-a-scene-file)) |
| `layers_order` | with `layers` 1: the render order the layers' passes start at, -999737856 or above (the [canvases'](#canvases) passes go below); left out: one past the file's highest |
| `over_order` | with `layers` 1: the render order the `overlay` and `alert` layers' passes start at ([below](#layers-over-a-scene-file)); left out: they start with the others |

The service runs as `hmi_5000` and any client may name a file, and a
malformed file can take the RAMSES client down with the service, so it takes
only files that a root install put in place and nobody else can change:
each file's real path (symlinks and `..` resolved) must be under
`/var/opt/`, a regular file, and it and every folder below `/var/opt/` on
the way owned by root and writable by no one else; and each file's SHA-256
the one given (the files at most 256 MB together: they are hashed then, in
the render loop). Anything else is refused with an `error` event (`op`
`scene`). The file is loaded when the target's scene is published; it keeps
the scene id it was saved with, which must be the target's
(`<target>_scene_id`; a panel that has fallen back has
`panel_fallback_scene_id`), else the scene is in
`error` with the reason.

A target has at most one scene (another is refused: `the target has a
scene file already`). While it is there and has not failed to load, the
target is wanted, as by a layer that wants it, and, unless the scene has
`layers` 1, every layer on it is
`waiting` with `reason` `scene <ref>` (the client's own scene) or
`scene of <app>`, as below an exclusive layer. The scene's `layer` events:
`waiting` (the target not shown yet: its state and reason, the `target`
event naming who holds the slot), `shown` once the display shows the target
with this scene (where the service sees the renderer's subscriptions, once
the renderer has it), `error` when the file did not load. A client sends
its values again on `shown`. `drop`, or the client gone, ends the scene:
with nothing else wanting the target, it stays shown through
`<target>_linger_ms` and the target is released; a target the layers want
is published again with them at once. A scene coming to a target, or going
from one the layers want, takes the target out of its slot and asks for it
again with its new scene.

`scene` sent again with the scene's ref (its target unchanged) loads the
new file in place: the scene is unpublished and published again with the
same id while the target keeps its slot, and its kept edits (and hosts) go. A `layer`
event follows even when the state is the same.

### Scene edits

`lines`: lines separated by newlines (`\r\n` too; empty ones skipped), each
a kind, a space and its value. `RE` is a POSIX extended regular expression
found anywhere in an object's name (as `grep -E`, no back-references), at
most 256 characters; numbers are separated by commas.

| Line | Sets |
|---|---|
| `--hide RE`, `--show RE` | the visibility of each node matching and of every node under it |
| `--move RE=x,y,z`, `--scale RE=x,y,z` | a node's translation, its scaling |
| `--rotate RE=x,y,z` | a node's rotation: degrees, in the scene's own convention (nothing converted) |
| `--viewport RE=x,y,w,h` | a camera's viewport: pixels, from the bottom-left as RAMSES has it |
| `--pass-off RE`, `--pass-on RE` | a render pass disabled, enabled |
| `--uniform RE:NAME=v[,v...]` | the uniform `NAME` of each matching mesh's appearance: as many whole elements as given and it has (float, vec2-4, mat2-4; int and ivec2-4 rounded); one bound to a data object is not set (`--set` it) |
| `--set NAME=v[,v...]` | the data object called `NAME` (the name, not a pattern): float, int, vec2-4 |
| `--play NAME`, `--skip NAME` | to a service whose hello has `scene_anim` 1: the animation sequence called `NAME` (the name, not a pattern) of an animation system the file has, interpolated by the renderer ([below](#playing-a-files-animations)). `--play` starts it from its start (from there again when it is playing or has played); `--skip` shows its end: at once in a system without a clock of its own (it is started as long ago as it lasts), within 250 ms in a real-time one |

A line replaces the kept line with the same key, its kind (`--show` counts
as `--hide`, `--pass-on` as `--pass-off`, `--skip` as `--play`) and what
comes before its value (up to the last `=`), and goes to the end. The kept
lines, at most 1024, are applied in that order to each scene the file is
loaded into, so a scene published again shows what the lines so far made
of it. New lines are applied once a tick, in the target's one flush (not
while the target is parked; none when they change nothing). A pattern is
resolved once per scene and kind of object, and cached by its text.

`--play` and `--skip` are events, not values: each waits like any line
(a newer one of the same sequence in its place), is applied once, and is
not kept. A scene published again shows the file as saved with the kept
lines, and plays nothing until another comes; the clients do not send them
again after a reconnect. Sent on `shown`, the play is seen from its start.

#### Playing a file's animations

What a sequence does at play depends on its animation system:

- **Without a clock of its own** (`Scene::createAnimationSystem`), the
  recommended kind: the service sets the system's time, from the play on,
  once a tick in the target's flush (one small scene action a flush), the
  renderer interpolating every property at that time. The last time set is
  the end of the last sequence playing in the system; then nothing is sent
  until the next play. While the layers' writes wait on the upload budget a
  tick is left out, never holding them, and the next one catches up to its
  time, so the motion steps but never runs late. Nothing depends on the
  renderer's clock. A sequence played like this lasts at most 10 minutes
  (one that loops forever is refused). The system's time only goes forward;
  the service starts it at 10 minutes or more.
- **Real-time** (`Scene::createRealTimeAnimationSystem`): nothing is sent
  while it plays, but the renderer plays it on its own clock, against a
  start the service stamps from the head unit's clock plus
  `scene_realtime_offset_ms` (cluster-render.conf, default 0; the time used
  is logged). The renderer takes a start only while the sequence's end is
  still ahead of its clock, so `--skip` starts it to end 250 ms after the
  stamp: its last 250 ms play (a sequence that lasts no longer plays whole
  and ends as long after the stamp as it lasts). A sequence already in its
  last 250 ms, or ended, is left as it is. A skip that reaches the display
  after that end is not taken: a sequence playing stops where it is until
  the next `--play`. A display whose clock is not the head unit's, nor kept
  in step with it, starts it that much early (its start partly skipped, or
  not taken once its end has passed) or late (nothing moving until then).
  Use the kind above on such a display.

For a rest state that is right whatever happens (a renderer that never
plays it, a play cut short, the scene published again), save the file with
each animated value at its last key's value and start nothing in the file.

A malformed line is refused at once, the other lines of the message taken:
an `error` event, `op` `edit`, `line` the line, `reason` naming it and
why. A line that changes nothing (no object matches, no mesh has the
uniform, not a regular expression, no such sequence) is reported the same
way, once per loaded scene.

### Layers over a scene file

A scene with `layers` 1 has the layers on its target, every client's, drawn
over the file: in the file's own scene, with a camera and render passes of
the service's that never clear, from render order `layers_order` up, one
order a pass (the quads between two mesh layers share one; each mesh layer
takes one), or from one past the file's highest pass without it. A pass of
the file ordered above all of them is drawn over the layers: the file's
owner can keep frame lines, an edge that fades into the file's artwork, or
a shape cut out of it on top of what the layers draw. The layers are
arranged, faded, written and flushed as on any target, the scene's edits
in the same flush, within the same budget; the file's resources are charged
as without layers. The edits never wait for the layers: while a layer holds
the target's flushes (a buffer left half written, an uncover the budget
defers), the flush goes for the edits all the same and the layers' writes
count as not gone (a video writes whole next), so what a layer wrote may
show half done meanwhile. `scene` sent again with `layers` 0 publishes the
file again without them, and they wait. A display that draws nothing over
files (iDrive 8) leaves the layers waiting, the file shown, and logs why.

With `over_order` the layers of class `overlay` and `alert` are drawn in
passes of their own from render order `over_order` up instead, one order a
pass as above, in the same stack order: a file can then keep a pass between
the two bands, over the content its owner wants under its artwork (a hosted
map from a low `layers_order`) and under the overlays (a panel drawn over
its artwork, from an `over_order` past the file's highest). Without it, or
on a service whose hello lacks `over_order` 1 (an older one ignores the
field), every class is drawn from `layers_order` as before.

### Hosting another target

A scene with `layers` 1 (or, with no scene, a client's layers:
[Hosting from layers](#hosting-from-layers)) may show another target's content: `host` tells
every client that `target` is hosted in the scene's target, at `x`, `y`,
`w`, `h` there (inside it), and which part of `target` it shows: `src_x`,
`src_y`, `src_w`, `src_h` in `target`'s pixels (inside it; all four or none:
none is all of it), stretched over the rect; `shown` 0 shows it nowhere.
The service only keeps this and tells the clients (the `host` event); it
moves nothing. A producer of `target` that follows it puts its layer in the
scene's target where that part of its own drawing lands in the rect, with
only that part of its picture, and nothing on `target`, so `target`'s slot
is let go; with `shown` 0 it has no layer at all. A producer that does not
know the event keeps drawing on `target` as before. The event says a target
is hosted only while the scene can draw it: its file published as the
target's scene with the layers over it; at other times (not published yet,
published again, a display that draws no layers over files) it says the
target is not hosted, so a producer stays where it can be seen. `host` sent
again with the same `target` replaces it. A target is hosted by one scene at
most (another's is refused: `target T is hosted by another scene`), never
by a scene on itself. A `host` refused (the `error` event names its
`target`) ends that scene's host of that target, if it had one. Hosting ends
when the scene goes (`drop`, its client gone), is sent again (another file,
or `layers` 0: its hosts go with its edits), fails to load, or the display
draws no layers over it. The client libraries keep a scene's `host`
messages and send them again after a reconnect, except one the service
refused or one whose scene was sent again since, and send none for a scene
without `layers` or for the scene's own target.

A host may also ask for an edge on the hosted picture, for a rect shorter
than the shape the scene shows it in: the service draws the rows 2 px in
from the top and from the bottom of each video another client draws inside
the rect (the hosted producer's) on past it, `edge_top` px above and
`edge_bottom` px below (held within the scene's target), blurred along the
row by a Gaussian of sigma `edge_blur` px (0 to 32; 0: not blurred), and
darkened with the distance d from the rect to max(1/4, 1 - d / `edge_dim`)
(0: not darkened); the picture's own rows fade into the edge over
`edge_fade` px inside the rect. All five default to 0; with `edge_top` and
`edge_bottom` 0 there is none. The edge is drawn by the service over the
video, in its fade, and only while the host is shown; the producer sends
nothing more for it, and the `host` event does not carry it. Unturned
videos only, and not for videos the target draws through one composite.
Send them only to a service whose hello has `host_edge` 1 (an older one
ignores them, and draws no edge).

### The host's layout

A host may name the picture it wants of the hosted producer in its rect:
`layout`, a string `<owner>/<name>`, where `<owner>` matches
`^[a-z0-9][a-z0-9._-]{0,63}$` and `<name>` `^[a-z0-9][a-z0-9_-]{0,31}$`
(anything else is refused: `layout must be <owner>/<name>: ...`). The
service never interprets it: it keeps it with the host, and the `host`
event carries the live host's `layout` (empty with none) to every client,
so the hosted producer serves that picture (Maps on cluster: its map
layouts, `native/waze-on-cluster/README.md` "Map layouts"). Like every other
field, it is part of the host: `host` sent again with another `layout` (or
none) replaces it, and the event goes out again when it changes. The
client libraries keep it with the host's message and send it again after a
reconnect. A service whose hello has no `host_layout` 1 ignores it and its
`host` events have no `layout`; a producer then serves its default picture.

```
{"op":"host","into":"panel","target":"map","x":0,"y":0,"w":1632,"h":720,
 "layout":"my_app/wide"}
```

In the client libraries: `host.layout = "my_app/wide"` (C++,
`takes_host_layout()`), `cr.host('panel', { ..., layout: 'my_app/wide' })`
(JS, `cr.hostLayout`).

### The host's turn card

A host may give the hosted producer a place for its turn card (the next
manoeuvre, drawn over the map), in the pixels of the host's target and
inside its `x`, `y`, `w`, `h`: `card_x`, the card's centre; `card_top`, the
upper edge of a card at the top; `card_w`, the most it may be wide; and,
optional, `card_bottom`, the lower edge of a card at the bottom. The first
three go together, `card_bottom` only with them (else refused); `card_w` 0
or none is no place, `card_bottom` 0 or none no place at the bottom. A
place not wholly inside the rect (`card_w` centred on `card_x`, either
edge) is refused: `the turn card's place must lie within the host's x, y,
w, h`.

```
{"op":"host","into":"panel","target":"map","x":700,"y":160,"w":560,"h":400,
 "card_x":980,"card_top":176,"card_w":360,"card_bottom":550}
```

The service draws no card: it keeps the place with the host, and the `host`
event carries the live host's `card_x`, `card_top`, `card_w` and, when
given, `card_bottom` to every client (none of them without a place). The
producer draws its card there, in an image layer on the host's target
marked `hosted`. Maps on cluster scales it down to `card_w`, keeps it
inside the rect, and leaves it to the driver's own setting whether there is
a card and whether at the top or the bottom (at the top with no
`card_bottom`); without a place it draws none while hosted.

With a host from layers the card is drawn just over the hosted video, next
to the host's own layers ([Stacking](#hosting-from-layers)). In a scene it
has the producer's own `class` and `z` (Maps on cluster: `content`, 1), so
the host's layers meant to be over it need a higher `z` or class `overlay`.

`host` sent again with another place, or none, replaces it. A host that
takes the place away may see the card at its own `class` and `z` for a
moment, until the producer has dropped it. A service whose hello has no
`host_card` 1 ignores the fields and its events never have them; the
client libraries keep them with the host's message.

In the client libraries: `host.card_x`, `card_top`, `card_w`, `card_bottom`
(C++, `takes_host_card()`), `cr.host('panel', { ..., card_x: 980,
card_top: 176, card_w: 360 })` (JS, `cr.hostCard`); sent when `card_w` is
set.

### Hosting from layers

A client that draws a target with layers only (a cluster theme on `panel`)
hosts another target there with no scene file: `host` with `into`, the
target its layers are on, in place of `ref` (not both: refused). Every other
field, the `host` event, the part, the edge and `others_fps` are as
[above](#hosting-another-target); `w`, `h`, `src_w` and `src_h` are at least
64 and 32 (smaller is refused: the producer draws nothing smaller). A
producer that follows the event puts its layer in `into` at the rect, as
for a scene, and marks it with the layer field `hosted`, the hosted
target's name, so the service knows it.

- **Live.** A client's host is *eligible* while it is shown (`shown` 1:
  with `shown` 0 it would show the picture nowhere, so it is not live and
  the picture stays on its own target, unless the host has `hide`, below), `into` is on screen (its scene
  published, and the target `shown`, `lingering`, or kept through a lock
  with its last flush), `into`'s layers are not waiting for a scene file (one with
  `layers` 1 keeps them drawn), and the client has a layer drawn and seen
  over the host's rect: visible, ready, not suspended, overlapping the rect,
  at or above the client's own topmost `exclusive` layer, and, for a video
  or image, not at opacity 0 (an effect or mesh draws what its shader does
  and counts as seen). The lowest such layer is its *anchor*, the topmost
  its *top*. Of a target's eligible hosts on one `into`, the one whose top
  is highest in the stack is *live*: the client the driver sees over the
  picture. A host sent early with a small or low layer of a background app
  loses to the theme drawn over it; to win, a client must draw over the
  other hosts there, and the picture is then drawn over them too (below).
  Of hosts on different `into`s, the `into` that holds the target (the
  last live host's) keeps it while any host there is eligible, also after
  that host ends or goes, and the rule above picks among them: a host on
  another `into` waits, and takes over only once none on the holding one is
  eligible (hidden, ended, `shown` 0, gone, its `into` off screen); with
  none holding, the `into` whose host was sent first wins (a host ended and
  sent again counts as sent then). None is live while a scene hosts the target: a scene's host is as without hosts
  from layers, and wins. Only the live host is in the `host` event; with
  none, the event says `target` is not hosted, so a producer goes back to
  its own target. This is decided again at every loop of the service, from
  the layers' states: all of the client's layers over the rect hidden or
  suspended, the stock HMI taking `into`, or a scene file without `layers`
  coming takes the picture back to its own target; when that ends, it is
  hosted again.
- **Hidden (`hide`).** A host with `hide` 1 and `shown` 0 is eligible
  while `into` is on screen, its layers do not wait for a scene file, and
  the client has a layer drawn and seen anywhere on `into` (as an app in
  the foreground has; not one over the rect, since nothing is drawn
  there): the picture is then hosted and shown nowhere. A background app
  whose layers are all hidden, or that has none on `into`, has no hidden
  host that counts, as a shown host from a background app loses. The
  `host` event carries `into` with `shown` 0, as for a scene's host, so a
  producer that follows it draws nothing and its own target's slot is let
  go (waze-on-cluster then makes about one picture a second).
  A shown host wins over every hidden one, on its `into` or any other: a
  hidden host is live only while no shown host of the target is eligible
  (among hidden hosts, the rules above, with the client's topmost layer on
  `into` in place of its topmost over the rect). When `into` goes off
  screen, the stock HMI takes it, the client's layers there all hide, or
  the host ends (`unhost`, the client gone), the picture goes back to its
  own target as without `hide`; so does a hidden host refused. With
  `shown` 1, `hide` changes nothing. Send it only to a service whose hello
  has `host_hide` 1; an older one ignores it, and its `shown` 0 puts the
  picture back on its own target.
- **Stacking.** The live host's producer's videos (another client's on
  `into` with `hosted` the hosted target) are drawn just under the anchor,
  or just over it when the anchor is `exclusive`, so no exclusive layer of
  the host hides them, and never under a seen layer that an eligible host
  it won over draws over both its own rect and this one: under the host's
  frame and readouts, over what is below
  (another client's lower layers, a scene file with `layers` 1). Their own
  `class` and `z` do not count while they are hosted. While the live host
  has a place for a turn card ([above](#the-hosts-turn-card)), the
  producer's images with that `hosted` are drawn there too, just over those
  videos. Every other layer, another client's video inside the rect
  included, keeps its place. A layer
  meant to be seen through the rect is cut out or transparent there. A
  producer that does not mark its layer (a waze-on-cluster that doesn't
  send `hosted`) is drawn in the rect at its own place in the stack, and
  the host's edge is not drawn on it either. A client that hosts nothing,
  or whose host is not eligible, never moves the picture.
- **`hosting` event.** The client is told whether its host is live, and
  while it is not, why: `it shows the target nowhere (shown 0)`, `no layer
  of the client is drawn over its rect on P`, `no layer of the client is
  drawn on P` (a hidden host), `P is not on screen (STATE)`, `P's layers
  wait for a scene file there`, `target T is hosted by a scene`, `target T
  is hosted by another client's layers, drawn higher over it`, `target T
  is hosted by another client's layers on P2, there first`, or `target T
  is shown by another client's layers on P2` (a hidden host, which any
  shown host wins over; with `by`, that client's name). It comes when the
  state or the reason changes, after the service has first decided, and
  again from the start for a new host.
- **Several hosts.** A client has one host from layers a target; sending
  it again replaces it, also into another target. Another client's host of
  the same target is never refused for it: it waits. Other clients may have
  layers on `into` all the same.
- **End.** `unhost` with `into` and `target`, or the client gone (any way
  the connection ends: exit, crash, a closed socket): the host ends and
  every client is told. A `host` with `into` refused (the `error` event has
  `target` and `into`) ends the client's host of that target, whatever
  `into` it had, so a refused move to another target leaves nothing. The
  client libraries forget it too, unless they have sent a `host` of that
  target into another target since, which the service takes after the
  refusal. Their `unhost` is sent even when they keep nothing, so it ends
  whatever the service holds. A service restarted holds nothing until the
  client sends it again (the client libraries do, after the hello). Nothing
  is written to disk.
- **The producer.** A producer that cannot draw the host's place (its part
  misses the picture, or lands smaller than it draws, or the service
  refuses its layer there) keeps drawing on its own target until the host
  changes, so a host never leaves the picture nowhere; waze-on-cluster
  does (another place for the turn card alone is no such change). This
  holds for a scene's host too: one whose part misses the picture, or lands
  smaller than 64x32, shows the picture on its own target.
- **Known limits.** The service sees layers, not pixels. A client that
  draws a transparent effect or mesh over the theme, in a higher class, is
  taken as seen and can win on that `into`; the picture then shows at that
  client's rect (at least 64x32). Any client could already cover a theme
  with an exclusive alert layer, so this is no new way to hide content.
  Across different `into`s the service cannot tell which screen the driver
  wants: with nothing holding, the earliest eligible host wins and keeps
  the picture while it stays eligible, so an app that drew something on
  another target on screen first can keep the picture there, at least
  64x32.
- **Cost.** The producer's picture goes into `into` in place of its own
  target, as with a scene's host: one decode and one upload, of the part
  shown, at most its own target's size (a hosted map is at most its
  1088x480, 783,360 bytes a frame, never the 1920x720 panel's).
- **iDrive 8.** The same: the service draws layers on every target of
  both backends, so nothing here depends on scene files or RAMSES 19.

Send `host` with `into` and `unhost` only to a service whose hello has
`host_layers` 1. An older one refuses such a `host` (`no such scene`) and
does not know `unhost`; the client libraries keep the host and send it once
a service that takes it is connected. A layer's `hosted` may go to any
service: an older one ignores it.

A theme on `panel` showing the map at 600,120, 720 by 480, with the map's
centre part:

```
{"op":"layer","ref":1,"target":"panel","kind":"image","iw":1920,"ih":720}
F ref 1, the theme's artwork, transparent where the map shows
{"op":"host","into":"panel","target":"map","x":600,"y":120,"w":720,"h":480,
 "src_x":184,"src_y":0,"src_w":720,"src_h":480}
```

The same theme on a page without the map widget, the map hidden rather
than drawn on its own slot under the panel, and the widget back:

```
{"op":"host","into":"panel","target":"map","x":600,"y":120,"w":720,"h":480,
 "src_x":184,"src_y":0,"src_w":720,"src_h":480,"shown":0,"hide":1}
{"op":"host","into":"panel","target":"map","x":600,"y":120,"w":720,"h":480,
 "src_x":184,"src_y":0,"src_w":720,"src_h":480}
```

In the client libraries: `host.hide = true` with `host.shown = false`
(C++, `takes_host_hide()`), `cr.host('panel', { ..., shown: false, hide:
true })` (JS, `cr.hostHide`).

### Bandwidth for a layer

While a layer with `others_fps` is `shown`, every video layer of the other
clients is written at most `others_fps` times a second (its own `fps` when
that is lower), so this client's layers get the upload budget they leave.
A target's videos composed into one go at the highest rate their clients
are held to, or at their own when one of them is not held. Of several such
layers the lowest `others_fps` holds; a client's own videos are never held
by its own layers. 15 is the least: half the 30 a second a map is made at,
below which a panning map visibly stutters.

The hold ends as soon as the service sees the layer is not shown (within
its next loop, at most 250 ms): hidden, waiting
(its target taken or not shown yet), dropped, `set` with `others_fps` 0,
or its client gone, whatever way the connection ends. Nothing is kept: a
service restarted holds nothing until a layer asks again, and the held
videos' own `fps` is never changed. Each held client gets an `fps_cap`
event when its hold starts, changes or ends, so a producer can make
pictures no faster than they are written; a client never held gets none.
The same on iDrive 7 and iDrive 8: the budget and the videos' clocks are
the service's on both.

### Cut-outs

A `cutout` opens a window through every layer of the service on a target,
every client's, so what the display draws below them shows there: a pop-up
of the cluster's own, say, over a layout that covers the whole panel. A
client has its own cut-outs on a target, by `id`; the target cuts all of
them, at most 8 (more are refused). Only the client that set one clears it,
and its connection closing clears all of its. They are kept across the
target's scenes. The rect is in target pixels, cut to the target.

They are drawn with the stencil and the depth buffer (`graph.h`
`Graph::cutout`): first in each 2D pass of the target, a quad over each rect
writes the stencil value 0xc5 and a depth nearer than every layer's, its
colour never written, and every quad drawn on the target skips those pixels
by either test, a mesh layer's parts by the stencil. While there are
cut-outs, every 2D pass after the first starts from the far depth over the
target, so a mesh layer's depth hides no layer above it, and those tests
replace a quad's own stencil and depth [render state](#render-state). Layers
in [canvases](#canvases) are not cut; the canvas's picture on the target is.
A scene file's own drawing is not cut either, but a pass of it drawn over
the layers that tests depth is, inside the rects. On the iDrive 7 KOMBI
(G20, November 2026) the stencil alone cut nothing and the depth test cuts:
a Check Control pop-up of the cluster's own showed through a layout covering
the panel. Where the display has no stencil buffer, as there, depth alone
cuts: a quad whose `translate` or `scale` animation brings it nearer (a
translate's third value of 0.5 or more, or a scale's of 0.5 or less) draws
in the cut-out, and a mesh layer's parts are cut only by their own depth
test, where the display keeps the cut-outs' depth for their pass (a part
that tests no depth is not cut). Refused with `this display can't cut
layers` on iDrive 8, whose hello has `cutout` 0. An error names the target
when it is unknown.

## Service to client

Every JSON message has `ev`.

| ev | Fields | When |
|---|---|---|
| `hello` | `proto`, `backend` (`id7`, or `id8` on iDrive 8), `targets` (`map:1088x480,panel:1920x720,hud:800x480`, `hud:480x240` once the service has found the F Series HUD: then a client with anything on `hud` is closed and connects again, so lay out from each hello's sizes, README.md "Targets"; on iDrive 8 `map:874x749,hud:353x203,guide:702x213,widget:2240x896,popup:2240x896`, then any a drop-in adds, README.md "iDrive 8"), `repeat` (1: takes `repeat`), `always_packed` (1: takes a video layer's `always_packed`; absent from older services), `host_edge` (1: takes a `host`'s `edge_*`; absent from older services), `preload` (1: knows a layer's `preload`; absent from older services), `others_fps` (1: knows a layer's `others_fps`; absent from older services), `render_state` (1: takes the [render state](#render-state) fields), `samplers` (1: takes the [mipmaps and samplers](#mipmaps-and-samplers) fields), `host_layers` (1: takes `host` with `into`, `unhost` and a layer's `hosted`; absent from older services), `host_hide` (1: takes a host's `hide`, [Hosting from layers](#hosting-from-layers); absent from older services), `host_layout` (1: takes a host's `layout` and carries it in the `host` event, [The host's layout](#the-hosts-layout); absent from older services), `host_card` (1: takes a `host`'s `card_*` and carries them in the `host` event, [The host's turn card](#the-hosts-turn-card); absent from older services), `fresh_ms` (1: takes a video layer's `fresh_ms`; absent from older services), `canvas` (1: takes [canvases](#canvases) and the stencil fields), `curves` (1: takes the eased `interp`s, [above](#animations)), `nodes` (1: takes [pivots and parents](#part-hierarchies)), `draw` (1: takes [draw modes](#draw-modes-and-instances)), `instances` (1: takes instances above 1, [same place](#draw-modes-and-instances)), `cube` (1: takes [cube maps](#cube-maps)), `values` (1: takes [shared values](#shared-values)), `text` (1: takes [fonts and text layers](#text); 0 where the renderer refused their shaders; absent from older services), `attributes` (2: takes a part's `a_texcoord1`, `a_texcoord2` and `a_color1`, [Mesh geometry](#mesh-geometry-m); absent from older services), `part_set` (1: takes a part's `count` and `visible` and the `part_set` op, [Instance data](#instance-data)), `part_order` (1: takes a part's `order`, [Canvas passes](#canvas-passes)), `canvas_samples` (4: takes a canvas's `samples` 4, [Canvas samples](#canvas-samples)), `canvas_share` (1: takes a canvas's `share`, [Canvas passes](#canvas-passes)), `g65_frame` (1: takes the G65 HUD's frame at (0,46) as HUD instructions: its turn (465,117) 310×110, lane row (512,243) 288×58, dock (0,236) 800×40 and the speed-test cover, [Speed-cover test](#speed-cover-test); absent from older services, which refuse those as instructions, so the app makes them plain layers), `geo16` (1: logs the G65 HUD's `geo16` records from this client, 0: not; absent from older services, to which the app sends none), `uniform_vectors` and `fragment_uniform_vectors` (the uniform vectors a part's vertex and fragment shader may take, [same place](#instance-data)), `shm_frames` (1: takes [shared frames](#shared-frames); absent from older services and off Linux), `scene_anim` (1: takes the [edit lines](#scene-edits) `--play` and `--skip`, the display able to play a file's animation sequences; 0 where it cannot; absent from older services), `over_order` (1: takes a `scene`'s `over_order`; absent from older services), `cutout` (1: takes [cut-outs](#cut-outs); 0 where the display can't cut layers (iDrive 8); absent from older services, which answer `unknown op`) | after the client's hello |
| `layer` | `ref`, `state`, `reason` | the layer's state changed |
| `target` | `target`, `state`, `holder`, `reason`, `retry_in_ms`, `rendering`, `guide_disabled`, `disabled`, optional `hud_wait`, `hud_over` (1, only while shown over stock HUD content, [High3 HUD](#high3-hud); absent otherwise and from older services) | a target's state, guarded HUD wait or `hud_over` changed |
| `hud_context_expired` | `ref` | the standalone HUD's moving road layer expired, with separate timeouts negotiated |
| `scene_expired` | `epoch` | the standalone HUD's [3D lease](#3d-lease) lapsed: its 3D composites are hidden until `scene_refresh` with this epoch |
| `budget` | `cap_kb_per_s`, `max_kb_per_s`, `floor_kb_per_s`, `reason` | the upload cap changed |
| `frame_cap` | `target`, `fps` (0: every frame again), `reason` | the [frame guard](#frame-guard) draws the target's canvases at most `fps` times a second |
| `quarantine` | `reason` | in place of the hello, to an app the [loss guard](README.md#loss-guard) keeps off the display until the next ignition cycle; nothing the client sends on that connection reaches the display. A client may stop sending until it reconnects |
| `fps_cap` | `fps` (0: not held any more), `app` (the client whose layer holds it; empty with 0) | another client's `others_fps` holds this client's video layers to `fps` updates a second, at another rate, or no longer ([above](#bandwidth-for-a-layer)) |
| `shm` | `ref`, `ok` (1: the layer's frames may go through its shared buffer), `reason` (why not, with 0) | the answer to `shm` |
| `error` | `op`, `ref`, `reason`; `line` for an edit line; `target` for a `host`, and `into` for one with `into` | a message was refused, or an edit line changed nothing |
| `status` | `text` | after a status request; among its lines, one for each slot the KOMBI's latest reports name: `slot 0x203 status 2: 0x1000400 class 0 map 1, ...` (each row's content, class and map status) |
| `hosting` | `target`, `into`, `state` (`live` or `waiting`), `reason` (waiting: why), `by` (the client whose host from layers is live in its place; else empty) | to a client with a host from layers, when its state or reason changes ([above](#hosting-from-layers)) |
| `host` | `target`, `into` (the hosting scene's or layers' target; empty: `target` is not hosted any more), `shown`, `x`, `y`, `w`, `h`, `src_x`, `src_y`, `src_w`, `src_h`, `layout` (the host's; empty: none; absent from services whose hello has no `host_layout`); with a place for a turn card `card_x`, `card_top`, `card_w`, and `card_bottom` when given | after the client's hello for each hosted target, and to every client when a host comes, changes or ends ([above](#hosting-another-target)); the same for a scene's host and a host from layers |

On a guarded `hud:800x480` target, `hud_wait` distinguishes a `roadbook`,
`list`, `popup`, other `occupied` slot, `unknown` slot status and the
`quiet` interval before retry. `refused` means KOMBI kept stock content
over an attempt with `over_stock: 1`, until the next one. A change sends another target event even
when the state remains `waiting`. Empty or missing means there is no
additional detail. Use the layer state for visibility.

On High3 a compatible instruction can wait in a transparent scene while
the normal BMW roadbook is active. The renderer asks only for its own HUD
map slot. It shows the instruction after the display confirms that slot
and clears the competing navigation. During the offer `hud_wait` reports
`roadbook`. A declined offer is made again after 8 s, then after 16, 32, 64
and every 128 s, at once when the roadbook clears, and from 8 s again after
one that stood for a minute. A scene the display drops before it has mapped
it is no refusal: it is asked for again after 250 ms, three times. An unknown
slot after an unconfirmed promotion can require closing and reopening the
overlay. Markers, HUD maps and mixed layers cannot initiate this handoff.

Layer states (a scene's too, [above](#scene-files)): `shown`; `waiting`
(its target is not shown yet or is taken, an asset it samples is not
written yet, a new shader of it waits its turn on the display, or a scene
file without `layers` 1 is on its target; `reason` says which);
`suspended` (below an exclusive layer); `stalled` (no content yet: no frame,
no part with geometry, an asset it samples without pixels; or a video's
frames stopped); `hidden`; `error` (the renderer refused it). Target states:
`idle`, `acquiring`, `parked` (mapped, behind the content the slot shows:
`holder` `stock` or `foreign` once the slot table names it, and `reason`
`parked behind stock`, `parked behind foreign`, or `parked` until then; on
iDrive 8: offered, until the cluster shows it), `shown`, `lingering`,
`waiting` (with `holder` `stock` or `foreign` when
someone else holds the slot, and `retry_in_ms` when on a timer),
`unavailable`, `loading` and `loaded` (a `preload` layer's target: its
scene being loaded, and loaded, by the display, not shown; the slot shows
other content). `rendering`, for a shown or lingering target: `verified`
(the display's renderer is subscribed to its scene), `checking` (not
subscribed yet; after 1.5 s shown the service asks for the slot again),
`unobservable` (the service cannot see subscriptions); `none` otherwise.
`guide_disabled` and `disabled` are always 0; no target or guide hold is
ever turned off for good. A client treats a target or layer state it does not
know as not shown: states are added as the service learns new ones, and
`loading` and `loaded` occur only on a target some client preloads.

On a head unit that refuses the service (README.md "Supported head
units") no `hello` comes: a `status` request gets `text` `not supported on
this car (head unit: ...)`, and every other message an `error` event with
that `reason`.

A client that does not read its events (over 1 MiB waiting) is
disconnected.

After the display service went away right after an app's layers reached it,
the service may close a client's connection and not answer its next hello
for a while (up to about 30 s for each app ahead of it), so the apps come
back one at a time ([loss guard](README.md#loss-guard)); a client reconnects
and makes its layers again as after any disconnect.
