#!/bin/bash
# Puts the ISO on a release page of its own (build.yml, input share=true, only after tools/iso-test.py passed).
#   share-iso.sh THE.iso NAME PAGE.md [--dry]      NAME: like 1.0-beta; the release is iso-NAME
# A file of a release must be under 2 GiB, so it goes there in parts.
set -euo pipefail
iso=$(readlink -f "$1") name=$2 page=$(readlink -f "$3")
file="4lii-OS-$name.iso"
to=$(mktemp -d)
sum=$(sha256sum "$iso" | cut -d' ' -f1)
split -b 1900M -a 3 --numeric-suffixes=1 "$iso" "$to/$file."
parts=("$to/$file".0??)
[ "$(cat "${parts[@]}" | sha256sum | cut -d' ' -f1)" = "$sum" ] || { echo 'The parts do not make the same file.'; exit 1; }
printf '%s  %s\n' "$sum" "$file" >"$to/$file.sha256"
joined=$(printf '"%s"+' "${parts[@]##*/}")
printf '%s\r\n' '@echo off' 'cd /d "%~dp0"' "echo Joining the parts of $file. This takes some minutes..." \
    "copy /b ${joined%+} \"$file\" >nul || goto bad" \
    "certutil -hashfile \"$file\" SHA256 | findstr /i \"$sum\" >nul || goto bad" \
    "echo OK: $file is ready." 'pause' 'exit /b 0' \
    ':bad' 'echo Something is missing or damaged. Download the parts again, all into this folder.' 'pause' 'exit /b 1' >"$to/join-on-windows.bat"
sed -e "s|@V@|$name|g" -e "s|@SUM@|$sum|g" -e "s|@RUN@|${RUN_URL:-}|g" "$page" >"$to.md"
ls -la "$to"
[ "${4:-}" = --dry ] && { cat "$to.md" "$to/join-on-windows.bat"; exit 0; }
# first a draft: people see the page only when every file is there
gh release create "iso-$name" --draft --prerelease --target "$GITHUB_SHA" --title "4lii OS $name: the whole system (ISO)" --notes-file "$to.md"
for f in "$to"/*; do
    for try in 1 2 3; do gh release upload "iso-$name" "$f" --clobber && break; [ $try -lt 3 ] || exit 1; sleep 20; done
done
gh release edit "iso-$name" --draft=false --prerelease
