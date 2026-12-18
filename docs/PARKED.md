# Dashboard parked comparison

Use only the normal BMW and phone controls while parked in P. Leave Dashboard uninstalled. No diagnostic connection, coding, pairing reset, driving or assistance activation is part of this comparison.

Record the model, approximate build month, software version if displayed, selected instrument view and any existing third-party cluster software. If unavailable, mark unknown. Do not collect VIN, addresses, contact names or account identifiers. Written observations are sufficient. Keep any photos private and remove location details before sharing.

Start with no active BMW route. If a map view is available on the cluster, use it for the comparison and restore the previous view afterwards. Keep the drive mode and right widget constant until the widget check.

| Step | Driver action | Record on the instrument cluster |
|---|---|---|
| 1 | Observe the original screen before CarPlay. | Map, blank center or other content. Note the right widget. |
| 2 | Connect CarPlay and open Apple Maps without guidance. | Is there a map? Can its source be identified independently? |
| 3 | Start Apple Maps driving guidance to a public place. Stay parked. | Route line, maneuver card, distance, duplicate arrows, any overlap near the sensor. Record HUD separately. |
| 4 | Open the BMW home screen while phone guidance continues. | Which map, arrow and right widget remain? |
| 5 | If available, switch the right widget to trip data and back. | Did navigation move, disappear or overlap? Did the original widget return? |
| 6 | End phone guidance and observe again. | Which elements clear? Does the map remain? |
| 7 | Disconnect CarPlay normally and restore the original view. | Does the baseline return? |

If a map remains through disconnect, its presence alone cannot identify the phone as its source. A phone maneuver on a BMW map is a separate outcome from a phone-rendered map. Record uncertain attribution explicitly. An absent map cannot distinguish missing hardware support from an inactive feature. This comparison cannot validate an application display grant or a runtime modification.

## Dashboard read-only check

This is a separate acceptance test for a compatible, authorized bench or a parked vehicle where the app has already been provisioned. The comparison above requires no installation. No provisioning or vehicle changes are part of the offline build.

Use only **navigation.tgz** from build/oap for the manual read. Check its SHA-256 against the navigation x_call record in report.json. The standard profile shares the same ID and version and only runs the self-test. A page showing Run self-test cannot perform this check.

1. With the vehicle stationary in P, confirm Dashboard opens and shows Read navigation status. No reading should occur at startup. Stop on a warning, unexpected screen behavior or restart.
2. Select the action once per row below. Record the center and widget **before** opening Dashboard, while on the page and after leaving. Opening an RHMI page can change graphical context. Do not treat the page as a simultaneous observation of the previous CarPlay main screen.
3. End the test by leaving Dashboard, ending the test route and returning to the original view. Verify ordinary navigation and widget selection still work. Do not initiate driving, assistance activation or a forced service failure.

| Condition | Provider / state | Phone / metadata / non-navi | Center before / during / after | Turn / ETA / right widget |
|---|---|---|---|---|
| Phone disconnected | | | | |
| Phone connected, no route | | | | |
| Phone guidance active | | | | |
| Same guidance after visiting BMW Home | | | | |
| Phone route ended, still connected | | | | |
| Disconnected again | | | | |

A launch passes if the page opens, responds, closes and can reopen normally. A service passes only for fields returning actual values. Record question marks as unknown, including when another field works. A missing page or a service error stops that part of the test. Do not broaden permissions to force a result. Compare independent observations before attributing any map to the phone. This test cannot validate a graphics change.
