APP := apps/foxdalas_dashboard
.PHONY: test preview package
test: build/map.png
	$(CXX) -std=c++14 -Wall -Wextra -Werror native/src/view_policy.cpp test/policy.cpp -o build/policy
	$(MAKE) -C native test
	node test/dashboard.js
	python3 test/package_check.py

build/map.png: test/fixtures/map.svg
	mkdir -p build
	rsvg-convert test/fixtures/map.svg -o build/map.png

preview: build/map.png
	node tools/render.js build/map.png test/fixtures/exit.json > build/dashboard.svg
	rsvg-convert build/dashboard.svg -o build/dashboard.png

package: test
	mkdir -p build
	COPYFILE_DISABLE=1 tar -czf build/dashboard-source.tar.gz mgu-repo.json $(APP)
