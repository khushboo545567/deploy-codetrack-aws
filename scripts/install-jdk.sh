#!/usr/bin/env bash
# Installs a Temurin JDK into .tools/jdk so the judge can run Java submissions
# without root. The judge auto-detects .tools/jdk; it also honours
# CODETRACK_JAVA_HOME and JAVA_HOME, and falls back to javac/java on PATH.
#
# Usage: bash scripts/install-jdk.sh          (skip if system Java is present)
#        FORCE=1 bash scripts/install-jdk.sh  (always install locally)
#        JDK_VERSION=17 bash scripts/install-jdk.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$ROOT/.tools/jdk"

if command -v javac >/dev/null 2>&1 && command -v java >/dev/null 2>&1 && [ "${FORCE:-0}" != "1" ]; then
  echo "System Java found: $(javac -version 2>&1)"
  echo "Nothing to do. (Set FORCE=1 to download a project-local JDK anyway.)"
  exit 0
fi

if [ -x "$DEST/bin/javac" ] && [ -x "$DEST/bin/java" ]; then
  echo "Local JDK already installed: $("$DEST/bin/javac" -version 2>&1)"
  exit 0
fi

case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=mac ;;
  *) echo "Unsupported OS: $(uname -s)" >&2; exit 1 ;;
esac

case "$(uname -m)" in
  x86_64 | amd64) arch=x64 ;;
  aarch64 | arm64) arch=aarch64 ;;
  *) echo "Unsupported CPU architecture: $(uname -m)" >&2; exit 1 ;;
esac

version="${JDK_VERSION:-21}"
url="https://api.adoptium.net/v3/binary/latest/${version}/ga/${os}/${arch}/jdk/hotspot/normal/eclipse"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

echo "Downloading Temurin JDK ${version} (${os}/${arch})..."
curl -fL --retry 3 --progress-bar -o "$tmp/jdk.tar.gz" "$url"

mkdir -p "$ROOT/.tools"
rm -rf "$DEST"
tar -xzf "$tmp/jdk.tar.gz" -C "$tmp"
extracted="$(find "$tmp" -maxdepth 1 -mindepth 1 -type d -name 'jdk-*' | head -n 1)"
if [ -z "$extracted" ]; then
  echo "Could not find the extracted JDK directory." >&2
  exit 1
fi
mv "$extracted" "$DEST"

echo "Installed JDK at $DEST"
"$DEST/bin/javac" -version
"$DEST/bin/java" -version 2>&1 | head -n 1
echo "Restart the CodeTrack server if it is already running."
