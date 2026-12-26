# Compiles iPhone code on a Mac without Xcode: Mac Catalyst has UIKit, AVFoundation, Vision and the
# rest, and its SDK is part of the command line tools. Source this from a module's run.sh.
#
#   swift_here <flags and files>     swiftc for Catalyst
#   clang_here <flags and files>     clang for Catalyst
#   real_expo                        makes $REAL: flags that find the real interface of Expo
#   stand_in                         makes $STAND: flags that find ExpoModulesCore.swift of this folder
set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
APP=$(cd "$HERE/../../../.." && pwd)
EXPO_CHECK="$APP/modules/fs-inference/ios/check/expo"
# Nothing is written into the repository.
OUT=${OUT:-${TMPDIR:-/tmp}/freedomscan-ios-check}
mkdir -p "$OUT"

SDK=$(xcrun --sdk macosx --show-sdk-path)
IOS="$SDK/System/iOSSupport"
# 16.4 is the oldest iOS the app runs on: newer functions without a check are errors.
TARGET=$(uname -m | sed 's/aarch64/arm64/')-apple-ios16.4-macabi

swift_here() {
  xcrun swiftc -swift-version 5 -target "$TARGET" -sdk "$SDK" \
    -Fsystem "$IOS/System/Library/Frameworks" -I "$IOS/usr/lib/swift" -L "$IOS/usr/lib/swift" "$@"
}

clang_here() {
  xcrun clang -target "$TARGET" -isysroot "$SDK" -iframework "$IOS/System/Library/Frameworks" "$@"
}

# Expo ships what the compiler needs to know about it, for iOS on arm64. The same text is right for
# Catalyst once it says so. React Native gives the few Objective-C headers it refers to.
real_expo() {
  REAL_DIR="$OUT/expo-real"
  MODULES="$APP/node_modules"
  STAMP=$(cat "$MODULES/expo-modules-core/package.json" "$MODULES/react-native/package.json" "$EXPO_CHECK/catalyst.sh" | shasum | cut -c 1-12)
  if [ ! -f "$REAL_DIR/$STAMP" ]; then
    rm -rf "$REAL_DIR"
    mkdir -p "$REAL_DIR/include/React" "$REAL_DIR/unpacked"
    tar xzf "$MODULES/expo-modules-core/prebuilds/output/headers/xcframeworks/ExpoModulesCoreHeaders.tar.gz" -C "$REAL_DIR/unpacked"
    JSI=$(cd "$MODULES/expo-modules-core" && node -p 'require("node:path").dirname(require.resolve("expo-modules-jsi/package.json"))' 2>/dev/null || echo "$MODULES/expo-modules-jsi")
    tar xzf "$JSI/prebuilds/output/headers/xcframeworks/ExpoModulesJSIHeaders.tar.gz" -C "$REAL_DIR/unpacked"
    for name in ExpoModulesCore ExpoModulesJSI; do
      from="$REAL_DIR/unpacked/${name}Headers.xcframework/ios-arm64"
      cp -R "$from/Headers/$name" "$REAL_DIR/include/$name"
      mkdir -p "$REAL_DIR/$name.swiftmodule"
      sed 's/-target arm64-apple-ios\([0-9.]*\)/-target '"${TARGET%%-*}"'-apple-ios\1-macabi/' "$from/$name.swiftmodule/arm64-apple-ios.swiftinterface" > "$REAL_DIR/$name.swiftmodule/${TARGET%%-*}-apple-ios-macabi.swiftinterface"
    done
    find "$MODULES/react-native/React" "$MODULES/react-native/Libraries" "$MODULES/react-native/ReactApple" -name '*.h' -exec ln -sf {} "$REAL_DIR/include/React/" \;
    printf 'module React {\n  header "RCTBridge.h"\n  header "RCTUIKit.h"\n  export *\n}\n' > "$REAL_DIR/include/React/module.modulemap"
    touch "$REAL_DIR/$STAMP"
  fi
  REAL="-I $REAL_DIR -I $REAL_DIR/include -Xcc -I$REAL_DIR/include -Xcc -w -module-cache-path $REAL_DIR/cache"
  for name in React ExpoModulesCore ExpoModulesJSI; do REAL="$REAL -Xcc -fmodule-map-file=$REAL_DIR/include/$name/module.modulemap"; done
}

stand_in() {
  STAND_DIR="$OUT/expo-stand-in"
  if [ ! "$STAND_DIR/libExpoModulesCore.a" -nt "$EXPO_CHECK/ExpoModulesCore.swift" ]; then
    mkdir -p "$STAND_DIR"
    swift_here -O -parse-as-library -emit-module -emit-library -static -module-name ExpoModulesCore \
      -emit-module-path "$STAND_DIR/ExpoModulesCore.swiftmodule" -o "$STAND_DIR/libExpoModulesCore.a" "$EXPO_CHECK/ExpoModulesCore.swift"
  fi
  STAND="-I $STAND_DIR -L $STAND_DIR -lExpoModulesCore"
}
