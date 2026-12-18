APP := apps/foxdalas_dashboard
export FONTCONFIG_FILE := $(CURDIR)/tools/fonts.conf
.PHONY: test preview package
test: build/map.png build/layers build/sim-layers build/slots
	$(CXX) -std=c++14 -Wall -Wextra -Werror native/src/view_policy.cpp test/policy.cpp -o build/policy
	$(MAKE) -C native test
	node test/dashboard.js
	node test/session.js
	node test/display.js
	node --check tools/sim/sim.js
	node test/simulator.js
	node test/observed.js
	node test/assistance.js
	node test/clearance.js
	node test/layouts.js
	node test/window_geometry.js
	node test/projection.js
	node test/navigation_status.js
	python3 test/package_check.py
	python3 test/inventory.py
	python3 test/acc_observations.py
	python3 test/widget_observations.py

build/map.png: test/fixtures/map.svg
	mkdir -p build
	rsvg-convert test/fixtures/map.svg -o build/map.png

preview: build/map.png
	node tools/render.js build/map.png test/fixtures/exit.json > build/dashboard.svg
	rsvg-convert build/dashboard.svg -o build/dashboard.png

package: test
	mkdir -p build
	COPYFILE_DISABLE=1 tar -czf build/dashboard-source.tar.gz mgu-repo.json $(APP)

.PHONY: probe video-test
probe:
	mkdir -p build/clang
	xcrun --sdk iphoneos clang -target arm64-apple-ios15.4 -fmodules -fmodules-cache-path="$(CURDIR)/build/clang" -fobjc-arc -Werror -fsyntax-only tools/CarPlayCapabilities.m

build/slots: tools/slots.cpp native/src/dcsm_codec.cpp native/src/dcsm_codec.h
	mkdir -p build
	$(CXX) -std=c++14 -Wall -Wextra -Werror native/src/dcsm_codec.cpp tools/slots.cpp -o $@

build/replay: native/src/rtp_h264.cpp native/src/rtp_h264.h tools/replay.cpp
	mkdir -p build
	$(CXX) -std=c++14 -Wall -Wextra -Werror native/src/rtp_h264.cpp tools/replay.cpp -o $@

FFMPEG ?= $(shell command -v ffmpeg || { test -x "/Applications/Universal Media Server.app/Contents/Resources/osx/ffmpeg" && echo "/Applications/Universal Media Server.app/Contents/Resources/osx/ffmpeg" || echo ffmpeg; })
video-test: build/map.png build/replay
	FFMPEG="$(FFMPEG)" python3 test/video.py

.PHONY: demo
demo: build/map.png
	node tools/demo.js

.PHONY: bench
bench: build/slots package video-test demo typography
	FFMPEG="$(FFMPEG)" python3 test/bench.py

.PHONY: endurance
endurance: bench
	FFMPEG="$(FFMPEG)" python3 test/endurance.py

.PHONY: reference
reference: build/replay
	FFMPEG="$(FFMPEG)" python3 test/reference.py "$(CAPTURE)"

.PHONY: simulator-profiles
simulator-profiles: build/map.png
	ruby tools/simulator.rb
	ruby test/profiles.rb

.PHONY: typography
typography:
	python3 test/typography.py

.PHONY: layers
build/layers: native/src/presentation.cpp native/src/view_policy.cpp native/src/presentation.h native/src/view_policy.h test/layers.cpp
	mkdir -p build
	$(CXX) -std=c++14 -Wall -Wextra -Werror native/src/presentation.cpp native/src/view_policy.cpp test/layers.cpp -o $@

layers: video-test build/layers
	FFMPEG="$(FFMPEG)" python3 test/layers.py

.PHONY: simulator sim-video
sim-video: build/map.png
	FFMPEG="$(FFMPEG)" python3 tools/sim/video.py

build/sim-layers: native/src/presentation.cpp native/src/view_policy.cpp native/src/presentation.h native/src/view_policy.h tools/sim/layers.cpp
	mkdir -p build
	$(CXX) -std=c++14 -Wall -Wextra -Werror native/src/presentation.cpp native/src/view_policy.cpp tools/sim/layers.cpp -o $@

simulator: sim-video build/sim-layers
	FFMPEG="$(FFMPEG)" node tools/sim/server.js

.PHONY: oap-audit
oap-audit: package
	python3 tools/oap_audit.py "$(IMAGE)" > build/oap-audit.tmp
	mv build/oap-audit.tmp build/oap-audit.json
	python3 test/oap_report.py build/oap-audit.json

.PHONY: cluster-audit
cluster-audit:
	mkdir -p build
	python3 tools/cluster_states.py "$(RESOURCE_DIR)" > build/cluster-states.tmp
	python3 test/cluster_states.py build/cluster-states.tmp
	mv build/cluster-states.tmp build/cluster-states.json

.PHONY: layout-audit
layout-audit:
	mkdir -p build
	python3 tools/mgu_layouts.py "$(MGU_DIR)" > build/mgu-layouts.tmp
	node test/layouts.js
	mv build/mgu-layouts.tmp build/mgu-layouts.json

.PHONY: scene-geometry
scene-geometry:
	mkdir -p build
	python3 tools/scene_geometry.py "$(RESOURCE_DIR)/7.raw" > build/scene-geometry.tmp
	python3 test/scene_geometry.py build/scene-geometry.tmp
	mv build/scene-geometry.tmp build/scene-geometry.json

.PHONY: widget-audit
widget-audit: layout-audit cluster-audit
	python3 tools/widget_templates.py "$(HMI_IMAGE)" > build/widget-templates.tmp
	python3 test/widget_templates.py build/widget-templates.tmp build/mgu-layouts.json build/cluster-states.json
	mv build/widget-templates.tmp build/widget-templates.json

.PHONY: widget-content
widget-content: widget-audit oap-audit
	python3 tools/widget_preferences.py "$(PREFERENCES_IMAGE)" > build/widget-preferences.tmp
	python3 tools/cluster_sources.py "$(MGU_DIR)" > build/cluster-sources.tmp
	python3 test/widget_preferences.py build/widget-preferences.tmp build/cluster-sources.tmp
	mv build/cluster-sources.tmp build/cluster-sources.json
	mv build/widget-preferences.tmp build/widget-preferences.json

.PHONY: widget-survey
widget-survey:
	mkdir -p build
	python3 tools/widget_survey.py "$$(dirname "$(HMI_IMAGE)")" "$(MGU_DIR)" "$$(dirname "$(IMAGE)")" > build/widget-survey.tmp
	python3 test/widget_survey.py build/widget-survey.tmp
	mv build/widget-survey.tmp build/widget-survey.json

.PHONY: metal-test
build/metal-replay: tools/mac/render.mm tools/mac/compose.metal native/src/presentation.cpp native/src/view_policy.cpp native/src/presentation.h native/src/view_policy.h
	mkdir -p build
	xcrun --sdk macosx clang++ -std=c++14 -O2 -Wall -Wextra -Werror -fobjc-arc tools/mac/render.mm native/src/presentation.cpp native/src/view_policy.cpp -framework Foundation -framework AVFoundation -framework Metal -framework CoreVideo -framework CoreMedia -o $@

metal-test: build/metal-replay sim-video video-test
	FFMPEG="$(FFMPEG)" python3 test/metal.py

.PHONY: navigation-package
navigation-package: package
	python3 tools/navigation_package.py

.PHONY: oap-link
oap-link: navigation-package
	python3 tools/link_dashboard.py "$(OAP_IMAGE)" "$(MGU_STORE)" "$(NODE8)"
