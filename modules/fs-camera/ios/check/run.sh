#!/bin/sh
# Compiles the iPhone side of fs-camera for Mac Catalyst and runs its checks. Needs the command line tools
# of Xcode and Node. No camera is opened and nothing is asked for; nothing is written into the repository.
#
#   sh modules/fs-camera/ios/check/run.sh             everything
#   sh modules/fs-camera/ios/check/run.sh "codes"     only the checks of the core with this in their name
#   CODES=/path SCENES=/path sh …/run.sh              also a folder with pictures of codes, and packages/imaging/bench/out/scenes
set -eu
. "$(dirname "$0")/../../../fs-inference/ios/check/expo/catalyst.sh"
IOS_DIR=$(cd "$HERE/.." && pwd)
MODULE=$(cd "$IOS_DIR/.." && pwd)
BUILD="$OUT/fs-camera"
mkdir -p "$BUILD"
printf '#include "%s/cpp/fs_scan.h"\n#include "%s/FsCatch.h"\n' "$MODULE" "$IOS_DIR" > "$BUILD/FsCamera-Bridging-Header.h"
BRIDGE="-import-objc-header $BUILD/FsCamera-Bridging-Header.h -module-name FsCamera"

echo "== the finder in C++ and the guard against exceptions"
for file in "$MODULE"/cpp/*.cpp; do
  o="$BUILD/$(basename "$file" .cpp).o"
  if [ ! "$o" -nt "$file" ]; then clang_here -c -std=c++17 -O3 -Wall -Wextra -Werror -o "$o" "$file"; fi
done
clang_here -c -fobjc-arc -O2 -Wall -Wextra -Werror -o "$BUILD/FsCatch.o" "$IOS_DIR/FsCatch.m"

echo "== the module, against the interface of the real ExpoModulesCore"
real_expo
# shellcheck disable=SC2086
swift_here -typecheck -strict-concurrency=complete -warnings-as-errors $REAL $BRIDGE "$IOS_DIR"/*.swift "$IOS_DIR"/core/*.swift

echo "== the core: places, clock, finder, outline, session, codes"
# shellcheck disable=SC2086
swift_here -O -wmo -strict-concurrency=complete $BRIDGE "$IOS_DIR"/core/*.swift "$HERE"/*.swift "$EXPO_CHECK/Checks.swift" "$BUILD"/*.o -lc++ -o "$BUILD/checks"
"$BUILD/checks" "$BUILD/pictures" "${CODES:-}" "${SCENES:-}" "$@"
if [ $# -gt 0 ]; then exit 0; fi

echo "== the module with a stand-in for Expo, called by scan-camera.tsx and codes.ts"
stand_in
# shellcheck disable=SC2086
swift_here -O -wmo $STAND $BRIDGE "$IOS_DIR"/*.swift "$IOS_DIR"/core/*.swift "$HERE/app/main.swift" "$BUILD"/*.o -lc++ -o "$BUILD/app"
node --no-warnings "$HERE/calls.ts" "$BUILD/app" "$BUILD/pictures"
