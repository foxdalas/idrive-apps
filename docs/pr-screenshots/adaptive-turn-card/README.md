# Adaptive turn card review captures

All captions and sample streets are in English.

These captures show the implementation in `b619cf6`. The English example
wraps at 150% and includes both arrival time and remaining travel time.

| Case | Before and after |
| --- | --- |
| Top, long street, 150% | [Image](top-long-before-after.png) |
| Top, short street, 150% | [Image](top-short-before-after.png) |
| Bottom, long street, 150% | [Image](bottom-before-after.png) |
| Slider and automatic example timeout | [Recording](resize-example.webm) |

These screenshots and the recording come from a local review harness.
The card pixels are produced by `render_turn_card`
from the baseline `ecc91f4326adc0d878f681dbcd49ec6de4e7fcbc` and this branch.
The before card is fixed at 100%. The after card uses the selected scale.
The dashed area approximates the central 476 pixels of the cluster.

The map and settings layout are schematic. The settings after view uses the
real `WazeClusterControl` with the repository's fake socket services.
The recording drives the
controller's size setter and observes its real ten-second example timer,
including the reset on each subsequent change. The native tests separately
check that incoming guidance cancels the automatic example.

Native slider rendering, focus, rotary-controller feel and actual cluster
occlusion still need validation on an iDrive 7 head unit or emulator.
