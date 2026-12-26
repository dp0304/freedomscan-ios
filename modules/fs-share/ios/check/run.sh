#!/bin/sh
# Compiles the iPhone side of fs-share for Mac Catalyst and runs its checks. Needs the command line tools of
# Xcode and Node. Nothing is written into the repository and nothing is asked for. The page for the computer
# opens a port of this Mac for some seconds; small disk images are mounted where Finder doesn't show them.
#
#   sh modules/fs-share/ios/check/run.sh             everything
#   sh modules/fs-share/ios/check/run.sh "moved"     only the checks of the folders with this in their name
set -eu
. "$(dirname "$0")/../../../fs-inference/ios/check/expo/catalyst.sh"
IOS_DIR=$(cd "$HERE/.." && pwd)
BUILD="$OUT/fs-share"
CORE="$IOS_DIR/Names.swift $IOS_DIR/Files.swift $IOS_DIR/Zip.swift $IOS_DIR/Lan.swift"
mkdir -p "$BUILD"

echo "== the module, against the interface of the real ExpoModulesCore"
real_expo
# shellcheck disable=SC2086
swift_here -typecheck -strict-concurrency=complete -warnings-as-errors $REAL -module-name FsShare "$IOS_DIR"/*.swift "$IOS_DIR"/server/*.swift

if [ $# -eq 0 ]; then
  echo "== server, archives and names: the cases of ServerTest.kt and ZipTest.kt"
  # (A program for the Mac itself: it lets Python look into an archive.)
  # shellcheck disable=SC2086
  xcrun swiftc -swift-version 5 -O $CORE "$IOS_DIR"/server/*.swift "$HERE/main.swift" -o "$BUILD/server"
  "$BUILD/server"
fi

echo "== the folders of the user, on four kinds of disks"
# shellcheck disable=SC2086
swift_here -O -wmo -strict-concurrency=complete $CORE "$IOS_DIR/Tree.swift" "$IOS_DIR/Folders.swift" "$IOS_DIR"/server/*.swift "$HERE"/folders/*.swift "$EXPO_CHECK/Checks.swift" -o "$BUILD/folders"
WORK="$BUILD/work"
DISKS="$BUILD/disks"
out() { hdiutil detach -quiet -force "$DISKS/$1" 2> /dev/null || true; }
# Every disk that comes from an image of ours, wherever it is mounted.
away() {
  hdiutil info | awk -v ours="$DISKS/" '/^image-path/ { mine = index($0, ours) > 0 } /^\/dev\/disk[0-9]+[ \t]/ && mine { print $1; mine = 0 }' | while read -r device; do hdiutil detach -quiet -force "$device" || true; done
}
away
trap away EXIT
rm -rf "$WORK" "$DISKS"
mkdir -p "$WORK/home" "$DISKS"
insert() { hdiutil attach -quiet -nobrowse -noautoopen -mountpoint "$DISKS/$1" "$DISKS/$1.dmg"; }
disk() {
  hdiutil create -quiet -size 14m -fs "$2" -volname "$1" "$DISKS/$1.dmg"
  insert "$1"
}
# A home of its own: the app keeps its list of folders there, and what is in it counts as the app's own.
folders() { CFFIXED_USER_HOME="$WORK/home" "$BUILD/folders" "$WORK" "$@"; }
folders "${1:-}"
disk ExFAT ExFAT
folders "${1:-}" disk "$DISKS/ExFAT"
disk HFS HFS+
folders "${1:-}" disk "$DISKS/HFS"
disk APFSX "Case-sensitive APFS"
folders "${1:-}" disk "$DISKS/APFSX"
if [ $# -gt 0 ]; then exit 0; fi
folders "" stick "$DISKS/ExFAT" "chosen"
out ExFAT
# (macOS would find the image and put it in again by itself, also under another name.)
cp "$DISKS/ExFAT.dmg" "$WORK/pocket"
rm "$DISKS/ExFAT.dmg"
folders "" stick "$DISKS/ExFAT" "pulled out"
cp "$WORK/pocket" "$DISKS/ExFAT.dmg"
insert ExFAT
folders "" stick "$DISKS/ExFAT" "in again"

echo "== the module with a stand-in for Expo, called by fs-share.ts, deliver.ts and mirror.ts"
stand_in
# shellcheck disable=SC2086
swift_here -O -wmo $STAND -module-name FsShare "$IOS_DIR"/*.swift "$IOS_DIR"/server/*.swift "$HERE/app/main.swift" -o "$BUILD/app"
rm -rf "$BUILD/calls"
mkdir -p "$BUILD/calls"
node --no-warnings "$HERE/calls.ts" "$BUILD/app" "$BUILD/calls"
