#!/bin/bash
# Puts the ISO on a release page of its own (build.yml, input share=true, only after tools/iso-test.py passed).
#   share-iso.sh THE.iso NAME PAGE.md [--dry]      NAME: like 1.0-beta; the release is iso-NAME
# A file of a release must be under 2 GiB, so it goes there in parts. SourceForge gets it in one piece, when these are set:
#   SF_PROJECT (the project's name in its address), SF_USER (the account), SF_KEY (a private SSH key of that account)
# When SourceForge does not work, the release is made without a link to it.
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

# SourceForge: the ISO, its checksum and a check for Windows
sf=$to-sf/$name
mkdir -p "$sf"
ln -s "$iso" "$sf/$file"
cp "$to/$file.sha256" "$sf/"
printf '%s\r\n' '@echo off' 'cd /d "%~dp0"' "echo Checking $file. This takes some minutes..." \
    "certutil -hashfile \"$file\" SHA256 | findstr /i \"$sum\" >nul || goto bad" \
    "echo OK: $file is complete." 'pause' 'exit /b 0' \
    ':bad' 'echo The ISO is missing or damaged. Download it again, into this folder.' 'pause' 'exit /b 1' >"$sf/check-on-windows.bat"
to_sourceforge() {
    local key="$to.key" try
    (umask 077 && printf '%s\n' "$SF_KEY" >"$key")
    for try in 1 2 3; do
        # the folder goes along, so that it is made there; a stopped upload goes on where it was
        if rsync -rL --partial --timeout=300 -e "ssh -i $key -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=accept-new" \
            "$sf" "$SF_USER@frs.sourceforge.net:/home/frs/project/$SF_PROJECT/"; then rm -f "$key"; return 0; fi
        [ "$try" = 3 ] || sleep 20
    done
    rm -f "$key"
    return 1
}
link=''
if [[ ${SF_PROJECT:-} =~ ^[a-z0-9][a-z0-9-]*$ ]]; then
    if [ "${4:-}" = --dry ] || { [ -n "${SF_USER:-}" ] && [ -n "${SF_KEY:-}" ] && to_sourceforge; }; then
        link="https://sourceforge.net/projects/$SF_PROJECT/files/$name/"
    else echo '::warning::The ISO is not on SourceForge: see the lines above.'; fi
fi
if [ -n "$link" ]; then sf_line="s|@SF@|$link|g"; else sf_line='/@SF@/d'; fi
sed -e "$sf_line" -e "s|@V@|$name|g" -e "s|@SUM@|$sum|g" -e "s|@RUN@|${RUN_URL:-}|g" "$page" >"$to.md"
ls -la "$to" "$sf"
[ "${4:-}" = --dry ] && { cat "$to.md" "$to/join-on-windows.bat" "$sf/check-on-windows.bat"; exit 0; }
# first a draft: people see the page only when every file is there
gh release create "iso-$name" --draft --prerelease --target "$GITHUB_SHA" --title "4lii OS $name: the whole system (ISO)" --notes-file "$to.md"
for f in "$to"/*; do
    for try in 1 2 3; do gh release upload "iso-$name" "$f" --clobber && break; [ $try -lt 3 ] || exit 1; sleep 20; done
done
gh release edit "iso-$name" --draft=false --prerelease
