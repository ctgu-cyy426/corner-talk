.PHONY: build test check icon app
APP = build/macos/CornerTalk.app
ICONSET = build/macos/AppIcon.iconset

build:
	swift build

test:
	swift test

# Command Line Tools 下无需 XCTest 的核心协议检查。
check: build
	swiftc -swift-version 6 -parse-as-library -I .build/debug/Modules -Xcc -fmodule-map-file=.build/checkouts/GRDB.swift/Sources/GRDBSQLite/module.modulemap core/models/records.swift core/network/*.swift core/storage/chat_store.swift windows/window_placement.swift design/talk_theme.swift scripts/check_core.swift .build/debug/GRDB.build/*.o -lsqlite3 -o .build/core-checks
	.build/core-checks

# 从原图生成标准尺寸及 Retina 尺寸的 macOS 图标。
icon: resources/AppIcon.icns

resources/AppIcon.icns: resources/AppIcon.png Makefile
	mkdir -p $(ICONSET)
	set -e; for size in 16 32 128 256 512; do \
		sips -z $$size $$size $< --out $(ICONSET)/icon_$${size}x$${size}.png >/dev/null; \
		retina=$$((size * 2)); \
		sips -z $$retina $$retina $< --out $(ICONSET)/icon_$${size}x$${size}@2x.png >/dev/null; \
	done
	iconutil -c icns $(ICONSET) -o $@

# 只构建，不启动或安装应用；依赖资源一并打包。
app: resources/AppIcon.icns
	swift build -c release
	mkdir -p $(APP)/Contents/MacOS $(APP)/Contents/Resources
	cp .build/release/CornerTalk $(APP)/Contents/MacOS/CornerTalk
	cp resources/info.plist $(APP)/Contents/Info.plist
	chmod -R u+w $(APP)/Contents/Resources
	cp resources/AppIcon.icns $(APP)/Contents/Resources/AppIcon.icns
	for bundle in .build/release/*.bundle; do if [ -d "$$bundle" ]; then cp -R "$$bundle" $(APP)/Contents/Resources/; fi; done
	codesign --force --sign - $(APP)
