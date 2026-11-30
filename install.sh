#!/bin/sh
# macOS / Linux: installs tribaton for this user. Usage: sh install.sh [--only claude,codex,gemini] [--uninstall]
set -e
PY=$(command -v python3 || command -v python) || { echo "Python 3.9+ is needed"; exit 1; }
exec "$PY" "$(dirname "$0")/install.py" "$@"
