#!/bin/sh
# Checks of the Java parts that need no Android: the text of a code. Needs a JDK (JAVA_HOME or javac in the path).
set -e
here=$(cd "$(dirname "$0")" && pwd)
bin=${JAVA_HOME:+$JAVA_HOME/bin/}
out=$(mktemp -d)
trap 'rm -r "$out"' EXIT
"${bin}javac" -encoding UTF-8 -d "$out" "$here/../src/main/java/expo/modules/fscamera/CodeText.java" "$here/CodeTextCheck.java"
"${bin}java" -Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -cp "$out" expo.modules.fscamera.CodeTextCheck
