#!/bin/sh
# Only in the live system of our ISO (4lii-layer.service). The start of the live system puts all layers together for itself, but
# leaves only Zorin's own in /rofs, and that is what the installer copies.
set -e
mkdir -p /run/4lii/layer /run/4lii/live
mountpoint -q /run/4lii/layer || mount -o ro,loop /cdrom/casper/zz-4lii.squashfs /run/4lii/layer
mountpoint -q /run/4lii/live || mount -o ro,loop /cdrom/casper/zz-4lii-live.squashfs /run/4lii/live
[ -d /rofs/opt/4lii-os ] || mount -t overlay overlay -o ro,lowerdir=/run/4lii/layer:/rofs /rofs
