#!/bin/bash
# 4lii OS for Zorin OS: run it to set up (or to repair):  bash Setup.sh
exec bash "$(dirname "$(readlink -f "$0")")/app/setup.sh" "$@"
