#!/bin/bash
. "$HOME/.cargo/env"; export PATH="$HOME/.cargo/bin:/usr/local/bin:$PATH"
cd ~/super-looi/apps/nsh
export LOOI_PLUGIN_PUBLIC_KEY="$(cat ~/super-looi/keys/looi-root.pub)"
export LOOI_SHERPA_CACHE_DIR="$HOME/.cache/super-looi/sherpa-onnx/v2.0.3"
echo "=== packaging with sherpa env set: $LOOI_SHERPA_CACHE_DIR"
~/.cache/super-looi/nsh/dev-cli/b799cb0-3f3a9df8c2ff/nsh package --target ios --out ../../dist 2>&1
echo "=== EXIT: $?"
echo "=== dist contents:"; find ~/super-looi/dist -maxdepth 3 2>/dev/null | head -30
