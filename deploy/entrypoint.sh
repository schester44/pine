#!/bin/sh
# Container entrypoint. SERVICE_ROLE=web runs migrations, then the web server; worker runs the worker.
set -e
case "$SERVICE_ROLE" in
  web) /app/bin/release.sh && exec node /app/web/server/index.mjs ;;
  worker) exec node /app/worker/index.js ;;
  *) echo "Unknown SERVICE_ROLE: $SERVICE_ROLE" >&2; exit 1 ;;
esac
