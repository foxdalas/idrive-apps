# Design: extend the stock cluster

The stock cluster is the design. BMW keeps drawing it, live. We add to it and never redraw it.

## Rules

1. **Nothing stock is replaced.** Gauges, cruise control, speed limit, warnings and the status
   lines stay BMW's own rendering. We draw only in the central map area, under them.
2. **Additions belong to the panel.** They follow its hierarchy: a large value, a small label, thin
   lines, dark translucent backing, a lot of empty space. No cards, shadows or colours foreign to it.
3. **Colour follows the car.** Neutral text, one accent matched to the active driving mode, and day
   and night brightness. Red, amber and green stay reserved for BMW's warnings and states.
4. **Our own assets.** We draw our own icons and use an openly licensed typeface with similar
   proportions. No fonts, icons or images are extracted from the car.
5. **Motion is calm.** Short fades when something appears or leaves. Nothing moves for decoration.
6. **If unsure, show less.** Missing or stale data removes the element; stock content is the fallback.

## Design targets

| Stock element | What we add | What stays stock |
|---|---|---|
| Central area | the phone's live map, its edges faded into the panel | the frame and gauges around it |
| Turn guidance | next manoeuvre, distance, road, arrival time, in one compact line | BMW's guidance on its own routes |
| Cruise control | preserve route context in a verified separate region when possible | the whole cruise control display |
| Driving modes | our accent colour follows the mode | the mode's own look |
| Day and night | additions and map brightness follow the panel | the panel's own switching |

BMW's turn box and our line show the same manoeuvre, so only one of them may be visible.

## To measure on the car

Photos of the panel, parked: day and night, each driving mode, cruise control ready and active,
a BMW route, a warning. From them we take the free area, line weights, text sizes, spacing and
colours. Until then no sizes or colours are fixed.

## Acceptance

Compare photos with the app off and on. Every stock element must be in the same place, unobstructed and
equally readable. Additions should look like part of the panel at a glance.

## Dashboard acceptance criteria

Use the [reference project observations](RESEARCH.md#what-the-reference-implementation-establishes-for-dashboard) as comparison points. Test the following requirements independently. The reference observations do not imply that every project has every failure listed here.

| Driver experience | Current evidence | Remaining acceptance test |
|---|---|---|
| A map stays available without guidance and while the center screen runs another app. | Paired iPhone and CarPlay Simulator, plus synthetic free drive. | Confirm continuous video in the actual BMW map area and recovery after disconnect. |
| A maneuver is shown once. A missing maneuver leaves the map useful. | Host checks phone content, stock cues, route revision, age and clearance independently. | Observe phone and BMW cues together during rerouting, including lane changes. |
| ACC following preserves navigation when the central area is clear. Warnings immediately take priority. | Host distinguishes following from visible assistance. Visible assistance currently withdraws Dashboard. | Prove non-overlapping space for concurrent assistance and route context. A dimmed map under an opaque view does not meet this goal. |
| A compact widget preserves the driver's selection, calls and alerts. | The simulator restores per-view preferences. The offline report distinguishes media and panel mappings. | Verify independent content and visibility on hardware before attempting any live compact layout. |
| Text remains legible around the sensor across modes. | Six source profiles and an authored vector study. Only the fixture can resize its labels independently. | Validate actual masks and phone-rendered text at physical size. |
| Dashboard survives restarts and unsupported configurations without displacing BMW content. | Host replay covers stale observations, ownership changes and recovery. | Demonstrate a complete release and stock restoration on a stationary bench. |

The combined trip in test/simulator.js runs both codecs through free drive, phone and stock guidance, following, assistance, warning and loss of display access. It changes one input while another veto remains active. A single cleared condition must never restore a stale cue or an unauthorized map. The host supplies synthetic inputs.
