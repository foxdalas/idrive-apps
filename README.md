# Dashboard 0.1.5 for BMW iDrive 7

This source branch exposes the manual **Read navigation status** action. It is built on the head unit by [MGU Store](https://github.com/robertnisipeanu/mgu-store#using-the-store) with a compatible local OAP SDK. BMW software is not included.

Add `foxdalas/idrive-apps` as a source and select **Branch → dashboard**. Private repository access is required. The master branch contains the development tree and defaults to the offline self-test.

This is an experimental diagnostics build. It has not been validated on an MGU. The manual action requests five read-only navigation fields and displays a snapshot. A question mark means no usable value. The app does not draw on the instrument cluster or modify stock processes. Use only while parked.

[Parked test and interpretation](https://github.com/foxdalas/idrive-apps/blob/master/docs/PARKED.md#dashboard-read-only-check)

## 0.1.5 offline checks

The ID7 screen defines five buttons and two non-interactive status labels. The initial text and the manual action refer to navigation status. A slow field no longer discards other completed fields. Discovery and field reads each have a 1200 ms budget. Late means the field timed out, Error means its read failed, N/A indicates a missing getter, and ? indicates an unavailable service or an unrecognized value. The screen does not report the cause of an access failure.

Run these checks with Node 8.16.2. The last two take private local inputs that must stay outside the repository.

```sh
node test/package.js
node test/status.js
node test/package.js "$LINKED_DASHBOARD_TGZ"
node test/rhmi.js "$LOCAL_X_CALL_4_25_3_TGZ"
```

The RHMI check requires the pinned app.js hash. It exercises the SDK UI classes with a local notification source, resource handles and simulated vehicle responses. The BMW installation service, physical controller, display layout and live read permissions still require a target. A successful host run does not establish that the package installs on the car.

## Opening the tile

The app initializes its managed entry point, maps the home screen and enables the tile before reporting readiness. Dashboard loads the home state resources, writes the title and all seven rows and flushes queued RHMI updates before opening. Use TEST_CACHE=1 with the RHMI test to exercise deferred SDK updates. If the HMI refuses the entry UUID with INVALID_UUID, Dashboard requests its own home state directly. The SDK startup manifest includes entry point, bookmark, wake, provisioning and unit preferences alongside the five manual navigation reads. This release adds no cluster output.

The RHMI test uses the SDK RegisteredEntryPoint and checks the VISIBLE_ENABLED transition. Use TEST_EXPIRED=1 with the same test to exercise the fallback. Device services and the launcher remain test doubles.
