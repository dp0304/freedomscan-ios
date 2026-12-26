#!/bin/sh
# Compiles the iPhone side of fs-entry for Mac Catalyst against the interface of the real ExpoModulesCore; warnings
# are errors. Needs the command line tools of Xcode. The menu of an icon exists only on a phone, so nothing is run.
#
#   sh modules/fs-entry/ios/check/run.sh
set -eu
. "$(dirname "$0")/../../../fs-inference/ios/check/expo/catalyst.sh"
IOS_DIR=$(cd "$HERE/.." && pwd)
real_expo
# shellcheck disable=SC2086
swift_here -typecheck -strict-concurrency=complete -warnings-as-errors $REAL -module-name FsEntry "$IOS_DIR"/*.swift
echo "ok"
