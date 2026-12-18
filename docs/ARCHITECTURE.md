# Architecture

Target architecture with one package, one native service and one settings page. See [Dashboard](DASHBOARD.md) for implemented scope. No code from other iDrive projects, and none of
them has to be installed.

## Independence

We use facts about the car's interfaces (service numbers, message layouts, slot sizes), open standards
(RTP, H.264) and upstream open-source libraries (RAMSES, vsomeip). We do not copy or translate code from
community projects. Those projects were read during research, GPL-licensed source included, so each module
is written from a description of the interface, not from their implementation, and reviewed for that.

## Parts

| Part | Job | State |
|---|---|---|
| Secondary video source | verify an available phone map and access to it | [simulated admission checks](SCENE.md) only, no live enabler |
| `rtp_h264` | RTP packets to H.264 frames, damaged frames dropped | written, host-tested |
| Decoder | H.264 and HEVC to host snapshots | FFmpeg and AVFoundation replay tested, target decoder unverified |
| `dcsm_codec` | messages to the cluster's display manager | written, host-tested |
| Display link | fetch, map and heartbeat over SOME/IP | not started |
| Renderer | map with an optional maneuver | SVG preview and [native Metal replay](BENCH.md#native-gpu-replay-on-macos) tested on host, MGU backend outstanding |
| `view_policy` | what is shown when | written, host-tested |
| Car data | guidance, speed, units, day and night | not started |
| Settings page | an iDrive page with our options | settings share a model with the display adapter, SDK verification pending |
| Installer | install, crash recovery, full removal | source staging and cleanup verified on host, vehicle installation unverified |

## What the driver sees

The stock cluster, extended. The rules are in [DESIGN.md](DESIGN.md).

- **Map** in the centre, under BMW's gauges.
- **Turn card** with direction, distance and road, styled to belong to the stock panel.
- **Cruise control** drawn by BMW. The first app build withdraws the map during the assistance view.
- **Warnings** always win.

The simulator places the map under the gauges. No verified source for live ACC values is connected. The packaged renderer never replaces gauges or assistance graphics. See the [bench report](BENCH.md).

See [CarPlay capability checks and replay](CARPLAY.md) for the evidence and remaining bench work.

## Order of work

1. Read-only check of the car: coding, software, `carplay` version, display slots.
2. Photos of the stock panel in its main states, and a still test picture on it, car parked.
3. The phone's map as live video.
4. Turn card and cruise control behaviour.
5. Settings page, installer, crash recovery.

Every step must be removable and must leave the stock cluster after a crash.

## Rendering boundary

PNG plus embedded SVG is a host inspection format. The JavaScript controller owns settings, input eligibility and withdrawal. No SVG renderer, PNG encoder or particular font on the target is assumed.

The proposed target adapter retains decoded frames as native video surfaces. A separate GPU layer holds icons, premeasured text and lane geometry. It updates only on relevant state changes. The display owner must validate the view token, timestamp, slot ownership and occlusion immediately before presentation. Withdraw both surfaces on stale state, assistance activation or loss of the display grant. Clear the cue alone when a stock cue appears. No target renderer, display grant or timing guarantee has been demonstrated.

All three legacy assistance preferences now yield to the assistance view. The native policy requires an explicitly fresh snapshot and separate cue clearance. Missing state is ineligible. Tests compare all 384 combinations against the JS renderer. A nonzero scene in a non-disabled slot with a foreground or background mapping can indicate visible content. This conservative signal must not be used to infer that a slot is free.

## Native presentation decision

The host-tested C++ selectLayers function accepts opaque video and cue handles. Both must belong to the confirmed view epoch. It returns a single proposed pair of layers and the next monotonic deadline. A zero handle tells the presenter to remove that layer. The caller must invalidate the epoch on ownership or crop changes, call the function on every relevant event and deadline, and retain textures until presentation completes. The function owns no GPU resources.

The proposed map surface is 1088 × 480. The transparent cue is 460 × 96 at (314, 58). A different aspect ratio requires a calibrated transform. The selector rejects unrecognized dimensions. With Pillow installed, make layers decodes both synthetic streams into RGB frames, renders one standalone cue texture, and checks a CPU reference composition against the original pixels. The map-only state must be pixel-identical and withdrawal leaves no alpha coverage. This tests layer semantics independently of a hardware graphics API.
