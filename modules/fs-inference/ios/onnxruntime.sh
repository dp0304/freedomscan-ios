#!/bin/sh
# Puts ONNX Runtime 1.28.0 for iPhones into ios/onnxruntime (220 MB, not in git), where the podspec
# finds it. Run it once before `pod install`:
#
#   sh modules/fs-inference/ios/onnxruntime.sh [another folder]
#
# It is Microsoft's build from their NuGet package: the pod `onnxruntime-c` 1.28.0 downloads from
# download.onnxruntime.ai, whose certificate did not fit its name in December 2026. That package has
# the slices for iPhones, simulators and Mac Catalyst; `check/run.sh` uses the last one.
set -eu
VERSION=1.28.0
SHA256=769d1d3ea8ab6cd69f737c9dd4d4462aa4ad0ccfa106eaf506efc40d7bead5db
URL="https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/$VERSION/microsoft.ml.onnxruntime.$VERSION.nupkg"

TO=${1:-$(cd "$(dirname "$0")" && pwd)/onnxruntime}
if [ -f "$TO/$SHA256" ]; then exit 0; fi
if [ -n "$(ls -A "$TO" 2>/dev/null)" ] && [ ! -d "$TO/onnxruntime.xcframework" ]; then echo "$TO has other files in it" >&2; exit 1; fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
# ONNXRUNTIME_PACKAGE: the package from somewhere else, for instance a cache.
if [ -n "${ONNXRUNTIME_PACKAGE:-}" ]; then
  cp "$ONNXRUNTIME_PACKAGE" "$WORK/package.zip"
else
  echo "Downloading ONNX Runtime $VERSION (139 MB) from nuget.org"
  curl --fail --location --silent --show-error --proto '=https' --retry 3 --output "$WORK/package.zip" "$URL"
fi
if ! echo "$SHA256  $WORK/package.zip" | shasum -a 256 -c - > /dev/null; then
  echo "This is not the package we know (SHA-256 $(shasum -a 256 "$WORK/package.zip" | cut -d ' ' -f 1), expected $SHA256)" >&2
  exit 1
fi
mkdir "$WORK/new"
unzip -q "$WORK/package.zip" runtimes/ios/native/onnxruntime.xcframework.zip LICENSE ThirdPartyNotices.txt -d "$WORK/package"
unzip -q "$WORK/package/runtimes/ios/native/onnxruntime.xcframework.zip" -d "$WORK/new"
mv "$WORK/package/LICENSE" "$WORK/package/ThirdPartyNotices.txt" "$WORK/new"
test -d "$WORK/new/onnxruntime.xcframework/ios-arm64"
touch "$WORK/new/$SHA256"
mkdir -p "$(dirname "$TO")"
rm -rf "$TO"
mv "$WORK/new" "$TO"
echo "$TO"
