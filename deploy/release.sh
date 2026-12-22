#!/bin/sh
# Runs before the web server starts in the Docker image: schema migrations, optional demo
# seed, then data migrations.
set -e
cd /app/db
bin=node_modules/.bin

attempt=1
until "$bin/prisma" migrate deploy; do
  if [ "$attempt" -ge 5 ]; then
    echo "Error: schema migrations failed after $attempt attempts" >&2
    exit 1
  fi
  echo "Migration failed (attempt $attempt). Retrying in 5 seconds..."
  attempt=$((attempt + 1))
  sleep 5
done
echo "Schema migrations completed successfully"

# The demo seed creates demo@demo.com / password123. Only for trying Pine out, never for real use.
# It is idempotent, so leaving it on does not duplicate data.
if [ "$PINE_SEED_DEMO" = "true" ]; then
  echo "PINE_SEED_DEMO=true: seeding demo data..."
  "$bin/prisma" db seed
fi

echo "Running data migrations..."
"$bin/tsx" src/data-migrations/runner.ts
echo "Data migrations completed successfully"
