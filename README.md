# Dashboard 0.1.8 for BMW iDrive 7

Add `foxdalas/idrive-apps` as a source in [MGU Store](https://github.com/robertnisipeanu/mgu-store#using-the-store) and select **Branch → dashboard**. The store builds Dashboard with a compatible local OAP SDK. BMW software is not included.

## Parked check

Open Dashboard before starting a route on the phone. Keep Dashboard visible. Wait for the read counter to advance, start guidance, wait for two more reads and end guidance. A short video of this single screen captures the sequence. No buttons or test menus are required.

The seven read-only rows show the navigation provider and state, three flags, projected video and subscription status, last stream command, last requested dimensions, previous distinct complete navigation sample and latest navigation read time with sequence number. P means projected guidance active, M means metadata available and N means non-navigation cluster visualization. A previous value of 1 means true and 0 means false. Times use the runtime clock.

The navigation fields and video status are sampled independently with a two-second delay after each read cycle. A missed or late value stays unknown. The last requested size survives a stop event. Historical values remain in memory until the app shuts down. Hiding Dashboard stops the reads and subscription. Reopening resumes them. Events occurring while hidden can be missed.

## Scope

Dashboard listens for streamCommandChanged on ProjectedModeGuiding Main_Instance and reads videoStatus. Listening means that the subscription resolved. Neither a request nor VALID confirms a visible map, frame access or permission to draw. No stream is requested and no cluster output is enabled.

The 036_010_004 reference catalogue confirms the instance, event structure and getter. Both reviewed CDC builds declare the broadcast. Neither lists the videoStatus field. Version 0.1.5 showed manual navigation reads on one MGU. The 0.1.8 layout, automatic reads and projected video interface still need target validation.

## Offline verification

Run with Node 8.16.2. The last three commands require private local inputs. The RHMI tests use SDK UI classes with simulated service replies.

```sh
node test/package.js
node test/status.js
node test/monitor.js
node test/stream.js
node test/session.js
node test/package.js "$LINKED_DASHBOARD_TGZ"
node test/rhmi.js "$LOCAL_X_CALL_4_25_3_TGZ"
TEST_CACHE=1 TEST_EXPIRED=1 node test/rhmi.js "$LOCAL_X_CALL_4_25_3_TGZ"
```
