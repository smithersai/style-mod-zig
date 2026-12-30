#!/usr/bin/env bash
# Run from the package root after building zig-out/bin/style.wasm.
set -euo pipefail
: "${CHROMIUM_EXECUTABLE_PATH:?Set CHROMIUM_EXECUTABLE_PATH to the Chromium binary}"
test -x "$CHROMIUM_EXECUTABLE_PATH"
test -s zig-out/bin/style.wasm
scratch=$(mktemp -d /tmp/style-browser.XXXXXXXX)
trap 'rm -rf -- "$scratch"' EXIT
roots=()

install_fixture() {
  local state=$1 view=$2 cluster=$3 dom=$4
  local root="$scratch/$view"
  mkdir "$root"
  roots+=("$root")
  cat > "$root/package.json" <<JSON
{
  "private": true,
  "dependencies": {
    "@codemirror/state": "$state",
    "@codemirror/view": "$view",
    "@marijn/find-cluster-break": "$cluster",
    "crelt": "$dom",
    "style-mod": "4.1.3",
    "w3c-keyname": "2.2.8",
    "esbuild": "0.28.2",
    "playwright-core": "1.62.1"
  },
  "overrides": {
    "@codemirror/state": "$state",
    "@codemirror/view": "$view",
    "@marijn/find-cluster-break": "$cluster",
    "crelt": "$dom",
    "style-mod": "4.1.3",
    "w3c-keyname": "2.2.8"
  }
}
JSON
  (cd "$root" && npm install --ignore-scripts --no-audit --no-fund --no-package-lock)
}

install_fixture 6.6.0 6.43.1  1.0.2 1.0.6
install_fixture 6.7.1 6.43.7  1.0.3 1.0.7
install_fixture 6.7.2 6.43.11 1.0.3 1.0.7
install_fixture 6.7.6 6.44.3  1.0.3 1.0.7
node tests/browser/verify.mjs "${roots[@]}"
