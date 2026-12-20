#!/bin/bash
# Runs before the web server starts in the Docker image: schema migrations, optional demo
# seed, then data migrations.
set -e

MAX_RETRIES=5
RETRY_COUNT=0

while [ $RETRY_COUNT -lt $MAX_RETRIES ]; do
  echo "Running schema migrations (attempt $((RETRY_COUNT + 1))/$MAX_RETRIES)..."
  if pnpm --filter @pine/db migrate deploy; then
    echo "Schema migrations completed successfully"
    break
  else
    RETRY_COUNT=$((RETRY_COUNT + 1))
    if [ $RETRY_COUNT -lt $MAX_RETRIES ]; then
      echo "Migration failed. Retrying in 5 seconds..."
      sleep 5
    else
      echo "Error: Failed to run schema migrations after $MAX_RETRIES attempts"
      exit 1
    fi
  fi
done

# The demo seed creates demo@demo.com / password123. Only for trying Pine out, never for real use.
# It is idempotent, so leaving it on does not duplicate data.
if [ "$PINE_SEED_DEMO" = "true" ]; then
  echo "PINE_SEED_DEMO=true: seeding demo data..."
  pnpm --filter @pine/db seed
fi

echo "Running data migrations..."
pnpm --filter @pine/db data-migrate
echo "Data migrations completed successfully"
