# Projected maneuvers on iDrive 7

## What the two programs establish

The 000056E8 030_016_002 and 036_010_004 CarPlay programs each contain a navigation conversion signature with an iAP guidance update, maneuver information, ordinal, event ID and a BMW GuidanceEventUnion output reference. A separate roundabout conversion signature has the same inputs and output. Both programs name updateEventsOnRouteAsync, successful lane conversion, remaining distance to a maneuver and distance between maneuvers. Diagnostic signatures for filling formatted distance include intersections, branches and roundabouts. These observations establish conversion support in the programs. They do not prove which app supplies each value or when it is published.

## The missing link

In 000056EE 036_010_004 the ProjectedModeGuiding update takes an array of GuidanceEventUnion. This is a producer method. Its inputs cannot be treated as subscription callbacks. The same union is the maneuver member of Guidance.conclusiveDart, which has a getter and a notifier. ProjectedModeGuiding has no corresponding dart field. Neither inspected program contains the exact ConclusiveDart literal. The catalogue does not establish that phone maneuvers reach the Guidance field. Both interfaces independently declare currentLaneGuiding with the same type.

For the next authorized read-only observation, compare provider and guidance state to a fresh dart before, during and after phone guidance, then repeat with native guidance. Record variant, reliability, unit and lane row count separately. Do not retain route text, precise location, destination or raw responses. A shared type or a current provider alone cannot attribute a stale event to a phone. Dashboard 0.1.3 does not read the dart or lanes.

## Consequences for compact guidance

* Intersection has direction, Branch has branchType, Roundabout has exitNumber, exitAngle and driveDirection. A fixed roundabout arrow cannot convey all of these cases.
* All three inherit formattedDistance, combinedManeuverType and maneuverRestriction via GuidancePanel, plus uid and unreliable via GuidanceEvent. Treat UInt64 identifiers losslessly. Reject imprecise JavaScript numbers. A combined turn needs sequence handling.
* FormattedDistance uses navigation.CommonTypes.DistanceUnit. METER is 4 and KM is 1. In navigation.externalize.commontypes.CommonTypes.DistanceUnit, code 4 means YARD and 1 means MILE_UK. Never select by short type name. rawDistance has no verified unit here.
* The remaining distance to the next turn, interval between turns, inherited distanceToDestination and waypoint distance are different candidates. Do not substitute one for another. Do not infer the meaning of formattedDistance from the name alone.
* Lane rows include recommendations and vehicle position indices. Neither index establishes which maneuver they belong to. Suppress stale or uncorrelated lanes and avoid a duplicate cue whenever the phone image or BMW timeline already contains one.

## Reproduction

Use the verified local catalogue image and directory containing both CarPlay images. No vehicle, firmware execution or credentials are required.

```sh
python3 test/maneuver_contract.py "$OAP_IMAGE" "$MGU_DIR"
python3 test/maneuver_limits.py "$OAP_IMAGE"
```
