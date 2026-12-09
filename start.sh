#!/bin/sh
# Run Distit on Linux or macOS: ./start.sh (on macOS you can also double-click start.command).
# Keep this terminal open while drawing; closing it or Ctrl+C stops the server.
cd "$(dirname "$0")" || exit 1

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20.19+ or 22.12+ is required: https://nodejs.org"
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "Installing packages..."
  npm install --no-fund --no-audit || exit 1
fi
if [ ! -d dist ]; then
  echo "Building the app..."
  npm run build || exit 1
fi

OPEN_BROWSER=1 exec node server.js
