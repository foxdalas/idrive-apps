# Dashboard

An independent iDrive 7 application for the central instrument-cluster map area. The app ID is `foxdalas_dashboard`.

**Development build 0.1.0.** The host renderer accepts PNG snapshots and frame-by-frame offline video through FFmpeg. The OAP source package contains a settings page and self-test tested against a simulated SDK. Both profiles linked locally against bundled BMW SDK 24.10.2 modules. Neither has run on a head unit. Live CarPlay input and cluster output are not wired up. This is not a vehicle-ready release.

![Dashboard exit guidance on a synthetic 1088 by 480 map](docs/images/dashboard.png)

See the [iDrive 7 feasibility report](docs/FEASIBILITY.md) for per-element decisions, catalogue evidence and hardware limits.

## Private OAP build

The [link check](docs/BENCH.md#private-oap-link-check) builds both flat OAP packages from local inputs. The [parked test plan](docs/PARKED.md#dashboard-read-only-check) uses only the navigation profile. The GitHub tree remains source-only.

## Read-only MGU integration

Run `make navigation-package` for the [optional navigation status source package](docs/SCENE.md#optional-read-only-oap-build). It adds a manual five-field read to the same Dashboard app. It has been tested with SDK doubles and checked against offline BMW catalogues. Access on an MGU remains unverified.

## Interactive simulator

On macOS, run `make metal-test` to include the [GPU replay](docs/SIMULATOR.md#gpu-replay) in the simulator. The test compares decoded frames with the native composite on the development Mac.

Run `make simulator` and open [Dashboard on localhost](http://127.0.0.1:8077/). The [simulator guide](docs/SIMULATOR.md) covers the scripted drive, keyboard controls, video, optional local cluster model and diagnostics.

## Try it locally

Use a C++14 compiler with ASan and UBSan, Make, Node.js, Python 3 and `rsvg-convert` from librsvg. No npm download or vehicle connection is required.

```sh
make test
make preview
make demo
make package
```

The [demo export](docs/CARPLAY.md#dashboard-demo) checks nine guidance, assistance and recovery states. Open `build/dashboard.png` or `build/dashboard.svg`. The source archive is `build/dashboard-source.tar.gz`. It contains the repo manifest and the app tree for development. It is not a linked OAP binary.

To render a trusted 1088 × 480 PNG from a file, use a matching snapshot of the display state. The included fixture describes the synthetic exit example only.

```sh
node tools/render.js build/map.png test/fixtures/exit.json > build/frame.svg
```

Exit 2 means withdraw the layer. The caller must clear the previous picture. Exit 1 indicates an input or execution error.

## Offline video and CarPlay checks

With FFmpeg including libx264 and libx265 on PATH, run the following from the repository root.

```sh
make video-test
python3 tools/video.py rtp-h264 build/sample.rtp test/fixtures/exit.json > build/last.svg
```

Set the FFMPEG environment variable for a custom executable. On macOS with the iOS 27 SDK, `make probe` type-checks the optional navigation app probe. Read [CarPlay capabilities, formats and bench checks](docs/CARPLAY.md) before interpreting results.

Run `make endurance` for source staging and a 240-frame test per codec. See the [bench report](docs/BENCH.md) for measurements and remaining hardware checks.

## Project

- [Application structure and integration boundary](docs/DASHBOARD.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Design rules](docs/DESIGN.md)
- [Platform research](docs/RESEARCH.md)
