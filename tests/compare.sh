#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
test -s zig-out/bin/style.wasm
scratch=$(mktemp -d /tmp/style-reference.XXXXXXXX)
trap 'rm -rf -- "$scratch"' EXIT
npm install --ignore-scripts --prefix "$scratch" --no-audit --no-fund --no-package-lock style-mod@4.1.3
node tests/compare.mjs "$scratch"
