#!/usr/bin/env bash
# Download the pinned, unmodified OpenTelemetry Java agent into explorer/agent-notes/lib/.
set -euo pipefail
VERSION=2.34.0
DIR="$(cd "$(dirname "$0")" && pwd)/lib"
JAR="$DIR/opentelemetry-javaagent.jar"
URL="https://repo1.maven.org/maven2/io/opentelemetry/javaagent/opentelemetry-javaagent/$VERSION/opentelemetry-javaagent-$VERSION.jar"
mkdir -p "$DIR"
if [ -f "$JAR" ] && [ "$(cat "$DIR/VERSION" 2>/dev/null)" = "$VERSION" ]; then echo "agent $VERSION present"; exit 0; fi
curl -fsSL "$URL" -o "$JAR.tmp"
expected=$(curl -fsSL "$URL.sha1")
if command -v shasum >/dev/null 2>&1; then actual=$(shasum -a 1 "$JAR.tmp" | cut -d' ' -f1)
else actual=$(sha1sum "$JAR.tmp" | cut -d' ' -f1); fi  # macOS has shasum; most Linux has sha1sum
[ "$expected" = "$actual" ] || { echo "checksum mismatch"; rm -f "$JAR.tmp"; exit 1; }
mv "$JAR.tmp" "$JAR"; echo "$VERSION" > "$DIR/VERSION"
echo "downloaded agent $VERSION (sha1 ok)"
