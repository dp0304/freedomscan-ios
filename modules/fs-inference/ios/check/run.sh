#!/bin/sh
# Compiles the iPhone side of fs-inference for Mac Catalyst and runs its checks. Needs the command line
# tools of Xcode, Node and the models (`pnpm models`); nothing is written into the repository.
#
#   sh modules/fs-inference/ios/check/run.sh              everything
#   sh modules/fs-inference/ios/check/run.sh "reads"      only the checks of the core with this in their name
#   PAGES="a.png b.jpg" sh …/run.sh                       read these pages too and compare with packages/ocr
set -eu
. "$(dirname "$0")/expo/catalyst.sh"
IOS_DIR=$(cd "$HERE/.." && pwd)
MODULE=$(cd "$IOS_DIR/.." && pwd)
MODELS=${FREEDOMSCAN_OCR_MODELS:-}
for place in "$APP/freedomscan" "$APP/../haoscan" "$APP/../freedomscan"; do
  if [ -z "$MODELS" ] && [ -s "$place/packages/ocr/models/ppocrv6-rec.onnx" ]; then MODELS=$(cd "$place/packages/ocr/models" && pwd); fi
done
if [ -z "$MODELS" ]; then echo "The text recognition models are missing: pnpm --filter @freedomscan/ocr models" >&2; exit 1; fi

ORT="$OUT/onnxruntime"
sh "$IOS_DIR/onnxruntime.sh" "$ORT"
ORT="$ORT/onnxruntime.xcframework/ios-arm64_x86_64-maccatalyst"
WITH_ORT="-F$ORT -framework onnxruntime -framework CoreML -lc++"
BUILD="$OUT/fs-inference"
mkdir -p "$BUILD/FsInference.bundle"

echo "== the C side"
clang_here -c -std=c11 -O2 -Wall -Wextra -Werror "-F$ORT" -o "$BUILD/FsOrt.o" "$IOS_DIR/ort/FsOrt.c"

echo "== the module, against the interface of the real ExpoModulesCore"
real_expo
# shellcheck disable=SC2086
swift_here -typecheck -strict-concurrency=complete -warnings-as-errors $REAL -import-objc-header "$IOS_DIR/ort/FsOrt.h" -module-name FsInference "$IOS_DIR"/*.swift "$IOS_DIR"/core/*.swift

echo "== the core: arithmetic, threads, memory, pictures, networks, errors"
# shellcheck disable=SC2086
swift_here -O -wmo -strict-concurrency=complete -import-objc-header "$IOS_DIR/ort/FsOrt.h" -module-name FsInference \
  "$IOS_DIR"/core/*.swift "$HERE"/*.swift "$EXPO_CHECK/Checks.swift" "$BUILD/FsOrt.o" $WITH_ORT -o "$BUILD/checks"
"$BUILD/checks" "$MODULE" "$MODELS" "$@"
if [ $# -gt 0 ]; then exit 0; fi

echo "== the module with a stand-in for Expo, called by src/native/inference.ts"
stand_in
# shellcheck disable=SC2086
swift_here -O -wmo $STAND -import-objc-header "$IOS_DIR/ort/FsOrt.h" -module-name FsInference \
  "$IOS_DIR"/*.swift "$IOS_DIR"/core/*.swift "$HERE/app/main.swift" "$BUILD/FsOrt.o" $WITH_ORT -o "$BUILD/app"
ln -sf "$MODELS/ppocrv6-det.onnx" "$MODELS/ppocrv6-rec.onnx" "$BUILD/FsInference.bundle/"

RUN="node --no-warnings"
# Pages of the benches in the main repository, and photos of them; without that repository, PAGES.
SCENES="$APP/../haoscan/packages/imaging/bench/out"
if [ -z "${PAGES:-}" ] && [ -d "$SCENES/gt" ]; then PAGES="$(echo "$SCENES"/gt/*/texture.bimg) $SCENES/scenes/contract-hard/scene.jpg $SCENES/scenes/invoice-medium/scene.jpg $SCENES/scenes/book-medium/scene.jpg"; fi
if [ -z "${PAGES:-}" ]; then echo "No pages to read: name some in PAGES"; exit 0; fi
rm -rf "$BUILD/pages" "$BUILD/calls" "$BUILD/networks"
echo "== pages, as the app reads them"
# shellcheck disable=SC2086
$RUN "$HERE/pages.ts" "$BUILD/app" "$BUILD/pages" $PAGES
echo "== the same pages with packages/ocr on this computer"
$RUN "$MODULE/scripts/compare.ts" "$BUILD/pages"
echo "== calls and mistakes"
$RUN "$HERE/calls.ts" "$BUILD/app" "$BUILD/calls" "$(ls "$BUILD"/pages/*.png | head -1)"
echo "== the other networks of the app"
PHOTOS="$APP/../haoscan/packages/vision/bench/out/photos"
# shellcheck disable=SC2046
$RUN "$HERE/networks.ts" "$BUILD/app" "$BUILD/networks" $(ls "$PHOTOS"/*.jpg 2>/dev/null | head -3)
