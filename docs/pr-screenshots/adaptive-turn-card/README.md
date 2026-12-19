# Adaptive turn card review captures

All captions and sample streets are in English.

These captures document the initial implementation in `051690d`, before the
review fixes. The current example includes a longer street and trip times,
and automatic examples yield to real guidance. Refresh the recording and
settings captions before marking the PR ready for review.

| Case | Before and after |
| --- | --- |
| Top, long street, 150% | [Image](top-long-before-after.png) |
| Top, short street, 150% | [Image](top-short-before-after.png) |
| Bottom, long street, 150% | [Image](bottom-before-after.png) |
| Slider and automatic example timeout | [Recording](resize-example.webm) |

These are screenshots and a recording of a local review harness, not a
head unit or vehicle. The card pixels are produced by `render_turn_card`
from the baseline `ecc91f4326adc0d878f681dbcd49ec6de4e7fcbc` and this branch.
The before card is fixed at 100%; the after card uses the selected scale.
The dashed area illustrates the central 476 pixels, not an exact cluster mask.

The map and settings layout are schematic. The settings after view uses the
real `WazeClusterControl` with the repository's fake socket services; it is
not an implementation of BMW's native HMI widgets. The recording drives the
controller's size setter and observes its real ten-second example timer,
including the reset on each subsequent change. The example has no arrival
data, so its footer is absent. Static navigation samples include arrival data.

Native slider rendering, focus, rotary-controller feel and actual cluster
occlusion still need validation on an iDrive 7 head unit or emulator.
