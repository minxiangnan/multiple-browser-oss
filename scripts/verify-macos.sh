#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo 'Run this check on macOS 14 or later.' >&2
  exit 1
fi
system_version=$(sw_vers -productVersion)
if (( ${system_version%%.*} < 14 )); then
  echo "Unsupported macOS version: $system_version" >&2
  exit 1
fi
arch=$(node -p 'process.arch')
version=$(node -p "require('./package.json').version")
artifact="release/Multi Browser-$version-$arch"

npm test
npm run package:mac
npm run release:verify
hdiutil verify "$artifact.dmg"
unzip -tq "$artifact.zip"

mount_dir=$(mktemp -d)
mounted=0
cleanup() {
  if (( mounted )); then hdiutil detach "$mount_dir"; fi
  rmdir "$mount_dir"
}
trap cleanup EXIT
hdiutil attach -readonly -nobrowse -mountpoint "$mount_dir" "$artifact.dmg"
mounted=1
contents="$mount_dir/Multi Browser.app/Contents"
binary="$contents/MacOS/Multi Browser"
[[ -x "$binary" ]]
[[ "$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$contents/Info.plist")" == "14.0" ]]
for key in NSCameraUsageDescription NSMicrophoneUsageDescription; do
  [[ -n "$(/usr/libexec/PlistBuddy -c "Print :$key" "$contents/Info.plist")" ]]
done
native_arch=$(uname -m)
lipo "$binary" -verify_arch "$native_arch"
MB_COMPILED_APP_EXE_PATH="$binary" npx --no-install playwright test --workers=1
echo "Verified Multi Browser $version on macOS $system_version ($native_arch)"
