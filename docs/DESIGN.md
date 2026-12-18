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

## What modernising means here

| Stock element | What we add | What stays stock |
|---|---|---|
| Central area | the phone's live map, its edges faded into the panel | the frame and gauges around it |
| Turn guidance | next manoeuvre, distance, road, arrival time, in one compact line | BMW's guidance on its own routes |
| Cruise control | the map dims behind it, if chosen | the whole cruise control display |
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
