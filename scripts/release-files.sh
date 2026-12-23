#!/bin/sh
# The files of a release, with the fixed names the installer downloads.
# Usage: scripts/release-files.sh <packed .tgz> <output folder>
set -eu
mkdir -p "$2"
cp "$1" "$2/kibitzer.tgz"
cd "$2"
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum kibitzer.tgz >kibitzer.tgz.sha256
else
  shasum -a 256 kibitzer.tgz >kibitzer.tgz.sha256
fi
