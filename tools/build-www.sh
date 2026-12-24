#!/usr/bin/env bash
# Assemble a self-contained www folder for Capacitor:
#   bash tools/build-www.sh parent-app   (or clara-app)
# Delegates to tools/build-www.js so Windows/Linux/macOS behave the same.
set -euo pipefail
APP="${1:?usage: build-www.sh parent-app|clara-app}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
node "$ROOT/tools/build-www.js" "$APP"
