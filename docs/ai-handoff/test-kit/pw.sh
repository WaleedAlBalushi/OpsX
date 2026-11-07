#!/bin/bash
docker run --rm --network host --user $(/usr/bin/id -u):$(/usr/bin/id -g) -e HOME=/tmp -e SIZES="${SIZES:-1440:dark,390:dark}" -v $KIT:/w -w /w/pw mcr.microsoft.com/playwright:v1.48.0-noble node "${SCRIPT:-check.mjs}" "$@"
