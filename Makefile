PYTHON ?= python3
NODE ?= node
BUILD_DIR ?= .build/dist
VERIFY_DIR ?= .build/verify
E2E_DIR ?= .build/e2e
PLAYWRIGHT_NODE_PATH ?= $(NODE_PATH)

.PHONY: verify build app native-test e2e clean

verify:
	$(NODE) tests/test_layer1.cjs
	$(NODE) tests/test_layer2_runtime.cjs
	$(NODE) tests/test_standards.cjs
	$(NODE) -e "const fs=require('fs'),path=require('path'),rt=require('./engine/runtime.js'); for (const f of fs.readdirSync('./examples').filter(x=>x.endsWith('.json')).sort()) { rt.validateProject(JSON.parse(fs.readFileSync(path.join('./examples',f),'utf8'))); console.log('VALID:',f); }"
	$(PYTHON) -B examples/send_osc_demo.py --dry-run --once
	$(PYTHON) -B examples/send_tuio_demo.py --dry-run --once
	$(PYTHON) -B build.py $(VERIFY_DIR) --web

build:
	$(PYTHON) -B build.py $(BUILD_DIR)

app:
	$(PYTHON) -B build.py $(BUILD_DIR) --app

native-test:
	@mkdir -p $(VERIFY_DIR)
	clang++ -std=c++17 -fobjc-arc -O2 -Wall -Wextra -Wno-unused-parameter -Wno-deprecated-declarations \
		-mmacosx-version-min=13.0 tests/test_native_v2.mm \
		-framework Foundation -framework AVFoundation -framework CoreMedia \
		-framework CoreVideo -framework CoreGraphics -framework Vision -framework CoreMIDI \
		-o $(VERIFY_DIR)/motion-native-test
	$(VERIFY_DIR)/motion-native-test $(NATIVE_TEST_FLAGS)

e2e:
	$(PYTHON) -B build.py $(VERIFY_DIR) --web
	NODE_PATH="$(PLAYWRIGHT_NODE_PATH)" $(NODE) tests/test_e2e_human.cjs "$(VERIFY_DIR)/Motion Sequence.app/Contents/Resources/web" "$(E2E_DIR)" "./examples" --no-video

clean:
	rm -rf .build
