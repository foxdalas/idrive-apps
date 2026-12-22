# G65 HUD and Maps on cluster preview

In mgu Store, refresh **foxdalas/idrive-apps** on **card-preview**. Use
the built-in source for mgu-deploy. This ID7 preview was tested offline.
Check the settings and display with the vehicle parked.

| What to install | Components from this branch |
| --- | --- |
| Windshield directions | G65 HUD 0.1.4 and Cluster renderer 0.10.15 |
| Cluster card and ETA | Maps on cluster (card preview) 0.11.10, waze-on-cluster 0.19.11 and Cluster renderer 0.10.15 |
| Both | All four components with one shared renderer |

## G65 HUD 0.1.4

For iDrive 7 with High3 and firmware 030.016.002. Art and glyphs are
included. No separate graphics pack is required. Maps is optional.

1. Choose the normal BMW HUD mode. In **G65 HUD** select **Show G65 HUD**,
   **Turn guidance → Entire route**, **Street names** and **Lane guidance**.
   A previously disabled layout can leave the master switch off.
2. **Animate turns and lanes** starts motion when the renderer reports
   the layer shown. A delayed close instruction appears immediately.
   A brief pause in moving traffic data clears the road independently.
3. **BMW camera alerts** requires a confirmed event and an enabled signal.
   **Road view (experimental)** starts off. It uses a same-lane schematic
   with unconfirmed physical scale. An empty display cannot rule out a
   camera or a vehicle.
4. Detected warnings and missing warning status withdraw all optional
   layers. BMW owns speed, signs, alerts and the base HUD. The app can
   retry initial loading failures. KOMBI still decides whether to grant
   the popup slot. Clear **Show G65 HUD** to stop the optional cues.

## Maps on cluster 0.11.10

Maps works without G65 HUD. Its legacy embedded HUD directions are
off by default. Choose **Show on → Cluster** if using the standalone
app. Selecting a HUD video explicitly gives the map priority.

On 030 set the turn card to **At the top** and **Hide BMW's turn box**
to on. Check ETA at route start, after changing the destination and
between turns with different lane recommendations. A CarPlay estimate
can now precede the first turn. A late display grant can return the
clock to the lower row without waiting for the old retry timer. While
the ETA occupies that row, normal lane arrows belong on the top card.
Priority BMW messages can still interrupt the display.

## Logs

- **G65 HUD → HUD log → Refresh snapshot** shows up to eight recent
  events, newest first. Scan the offline QR code while parked to copy
  the events as text. It contains no route labels or coordinates.
- If Maps is installed, open **Logs** after the issue and select **Save
  logs**. The archive includes the renderer logs. If available, the
  startup snapshot of the logging service also includes up to 700
  filtered events from the HUD app in `g65-hud.log`.

## Other configurations

- On iDrive 8 / 036 the map remains native. During active CarPlay navigation the app can offer a guide panel on a compatible renderer. The cluster decides whether to display it. Trip information is inside the panel. No iDrive 7 slider or Android Auto patch on iDrive 8.
- Lane guidance checks the local catalogue at startup. Unknown formats, ambiguous rows and missing data can leave it hidden. The distance to the destination is optional. Save logs after the test to check delivery.

## Corresponding source

Built from [the combined preview source](https://github.com/foxdalas/idrive-apps/tree/e2b44f1fc80008c26329079d00ceb3441db7b3c3) by Robert Nisipeanu and contributors with preview modifications. Run `node release/release.js build robertn_g65_hud robertn_waze_cluster waze-on-cluster cluster-render` with the project build dependencies. This branch unpacks the four artifacts and points the native component manifest at the prebuilt files for the Store's repo tree format. See LICENSE and bundled third-party notices.
