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
| Second-screen enabler | makes the car's CarPlay ask the phone for its cluster map | live capability unverified |
| `rtp_h264` | RTP packets to H.264 frames, damaged frames dropped | written, host-tested |
| Decoder | H.264 and HEVC to host snapshots | FFmpeg replay tested, target GPU unverified |
| `dcsm_codec` | messages to the cluster's display manager | written, host-tested |
| Display link | fetch, map and heartbeat over SOME/IP | not started |
| Renderer | map with an optional maneuver | host SVG snapshots implemented |
| `view_policy` | what is shown when | written, host-tested |
| Car data | guidance, speed, units, day and night | not started |
| Settings page | an iDrive page with our options | ID7 source and mock lifecycle tests implemented, SDK verification pending |
| Installer | install, crash recovery, full removal | not started |

## What the driver sees

The stock cluster, extended. The rules are in [DESIGN.md](DESIGN.md).

- **Map** in the centre, under BMW's gauges.
- **Turn card** with direction, distance and road, styled to belong to the stock panel.
- **Cruise control** drawn by BMW. The first app build withdraws the map during the assistance view.
- **Warnings** always win.

We draw under the gauges. Replacing the gauges is technically possible in another display slot, but no
source of cruise control data is known, so a redrawn cluster could hide or misstate it. That stays out until the car
shows otherwise.

See [CarPlay capability checks and replay](CARPLAY.md) for the evidence and remaining bench work.

## Order of work

1. Read-only check of the car: coding, software, `carplay` version, display slots.
2. Photos of the stock panel in its main states, and a still test picture on it, car parked.
3. The phone's map as live video.
4. Turn card and cruise control behaviour.
5. Settings page, installer, crash recovery.

Every step must be removable and must leave the stock cluster after a crash.
