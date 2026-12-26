#!/bin/bash
# Builds the test runner for this Mac and runs it: `run.sh` = `fs_test check`, or `run.sh show a.jpg out.jpg` …
set -e
here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$here/build"
clang++ -std=c++17 -O3 -Wall -Wextra -Wshadow -Wconversion -Wno-sign-conversion "$here"/../*.cpp "$here"/*.cpp \
  -framework ImageIO -framework CoreGraphics -framework CoreFoundation -o "$here/build/fs_test"
exec "$here/build/fs_test" "${@:-check}"
