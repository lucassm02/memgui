#!/usr/bin/env bash
# Writes latest.yml and latest-linux.yml, which MemGUI 1.x (Electron) reads from
# the latest release to update itself.
# Usage: electron-update-files.sh <version> <folder with the packages>
set -euo pipefail
version=$1
cd "$2"

write() {
  local output=$1 file
  shift
  {
    echo "version: $version"
    echo "files:"
    for file in "$@"; do
      echo "  - url: $file"
      echo "    sha512: $(openssl dgst -sha512 -binary "$file" | base64 -w0)"
      echo "    size: $(stat -c %s "$file")"
    done
    echo "path: $1"
    echo "sha512: $(openssl dgst -sha512 -binary "$1" | base64 -w0)"
    echo "releaseDate: '$(date -u +%Y-%m-%dT%H:%M:%S.000Z)'"
  } > "$output"
}

write latest.yml "MemGUI_${version}_x64-setup.exe"
write latest-linux.yml "MemGUI_${version}_amd64.AppImage" "MemGUI_${version}_amd64.deb"
