# Dashboard 0.1.7 for BMW iDrive 7

This branch supports manual readings and optional monitoring of navigation and projected video status. It is built on the head unit by [MGU Store](https://github.com/robertnisipeanu/mgu-store#using-the-store) with a compatible local OAP SDK. BMW software is not included.

Add `foxdalas/idrive-apps` as a source and select **Branch → dashboard**. Private repository access is required. The master branch contains the development tree and defaults to the offline self-test.

This is an experimental diagnostics build. The 0.1.5 screen and manual reads were observed on one MGU. Monitoring in 0.1.7 still needs device validation. The manual action requests five read-only navigation fields and displays a snapshot. A question mark means no usable value. The app does not draw on the instrument cluster or modify stock processes. Use only while parked.

[Parked test and interpretation](https://github.com/foxdalas/idrive-apps/blob/master/docs/PARKED.md#dashboard-read-only-check)

## Projected stream on ID7

Start monitoring before starting a route on the phone. Keep Dashboard visible. The manual button shows the most recent command, video status and Mark. Stop monitoring to review the timestamped history. This does not start a stream.

Dashboard listens for streamCommandChanged on ProjectedModeGuiding Main_Instance and independently reads videoStatus at two-second intervals after completion. Request and Resize show the requested render size in pixels. Stop records a stop command. Listening means that the subscription resolved. Video VALID alone cannot identify the display or provide frames. Service unavailable, Subscription failed and missing video status have separate meanings. A quiet subscription can also mean the stream was already requested before monitoring started.

The 036_010_004 reference catalogue confirms the instance, event structure and getter. Both reviewed CDC builds declare the broadcast. Neither lists the videoStatus field. Runtime delivery on the target remains unverified. No remote methods or writes are requested on this interface.

## Parked monitoring

1. Open Dashboard and select **Start monitoring**. The first read starts immediately. The next starts two seconds after the previous read finishes. The five fields are read independently. A short change between samples may be missed.
2. Keep Dashboard visible. On the phone, connect CarPlay, start guidance and end guidance in order. Allow at least two completed readings per step. Press **Read navigation status** once per step to mark a checkpoint with an asterisk, even if the values stay the same.
3. Select **Stop monitoring**. **History** cycles through up to 20 entries, newest first, two per page. A new entry returns to the first page. The counter identifies completed reads and the time is the runtime clock at completion. The history is held in memory only.
4. Monitoring also stops after five minutes, on a hide notification or on shutdown. If CarPlay takes over the screen, return to Dashboard and restart monitoring. A new session begins with a fresh observation.

During monitoring the Mark button takes a checkpoint. The first two rows show the last navigation reading. P is projected guidance active, M is metadata available and N is visualization in the cluster outside navigation. 1 means true and 0 means false. An incomplete read marks a gap. It never substitutes false for an unavailable value. The history records the first sample, changes, gaps, recovery and manual checkpoints.

The earlier device photos show both NONE / INACTIVE / P0 M0 N0 and CAR PLAY / INACTIVE / P1 M1 N0. Their scenario order is uncertain. Neither pattern alone establishes a route, a connection, access to maneuver contents or permission to draw. The preview controls below the history use sample data.

## 0.1.7 offline checks

The ID7 screen defines seven buttons and four non-interactive labels. The initial text and the manual action refer to navigation status. A slow field no longer discards other completed fields. Discovery and field reads each have a 1200 ms budget. Late means the field timed out, Error means its read failed, N/A indicates a missing getter, and ? indicates an unavailable service or an unrecognized value. The screen does not report the cause of an access failure.

Run these checks with Node 8.16.2. The last two take private local inputs that must stay outside the repository.

```sh
node test/package.js
node test/status.js
node test/monitor.js
node test/stream.js
node test/session.js
node test/package.js "$LINKED_DASHBOARD_TGZ"
node test/rhmi.js "$LOCAL_X_CALL_4_25_3_TGZ"
```

The RHMI check requires the pinned app.js hash. It exercises the SDK UI classes with a local notification source, resource handles and simulated vehicle responses. The BMW installation service, physical controller, display layout and live read permissions still require a target. A successful host run does not establish that the package installs on the car.

## Opening the tile

The app initializes its managed entry point, maps the home screen and enables the tile before reporting readiness. Dashboard loads the home state resources, writes the title and all eleven rows and flushes queued RHMI updates before opening. Use TEST_CACHE=1 with the RHMI test to exercise deferred SDK updates. If the HMI refuses the entry UUID with INVALID_UUID, Dashboard requests its own home state directly. The SDK startup manifest includes entry point, bookmark, wake, provisioning and unit preferences alongside the five navigation fields. This release adds no cluster output.

The RHMI test uses the SDK RegisteredEntryPoint and checks the VISIBLE_ENABLED transition. Use TEST_EXPIRED=1 with the same test to exercise the fallback. Device services and the launcher remain test doubles.
