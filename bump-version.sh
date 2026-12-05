#!/usr/bin/env bash
# Bump the ?v= cache-busting tag on every script/style reference so browsers
# fetch fresh files after a deploy (GitHub Pages caches for 10 minutes).
set -euo pipefail
cd "$(dirname "$0")"
V=$(date +%Y%m%d%H%M%S)
sed -i -E "s#\?v=[0-9]+#?v=$V#g" index.html js/*.js
echo "version tag -> $V"
