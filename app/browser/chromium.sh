#!/bin/bash
# Our own Browser's Chromium as one command, for a page in a window of its own (app_browser in common.sh)
exec flatpak run io.github.ungoogled_software.ungoogled_chromium "$@"
