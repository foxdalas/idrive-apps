# Dashboard 0.1.1 for BMW iDrive 7

This source branch exposes the manual **Read navigation status** action. It is built on the head unit by [MGU Store](https://github.com/robertnisipeanu/mgu-store#using-the-store) with a compatible local OAP SDK. BMW software is not included.

Add `foxdalas/idrive-apps` as a source and select **Branch → dashboard**. Private repository access is required. The master branch contains the development tree and defaults to the offline self-test.

This is an experimental diagnostics build. It has not been validated on an MGU. The manual action requests five read-only navigation fields and displays a snapshot. A question mark means no usable value. The app does not draw on the instrument cluster or modify stock processes. Use only while parked.

[Parked test and interpretation](https://github.com/foxdalas/idrive-apps/blob/master/docs/PARKED.md#dashboard-read-only-check)
