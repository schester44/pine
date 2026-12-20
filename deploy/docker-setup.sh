#!/usr/bin/env bash
# One-time setup for running Pine with Docker Compose:
#   1. writes .env with random secrets (kept if it already exists),
#   2. builds the image and starts Postgres, the web app and the worker,
#   3. creates your login.
#
# Usage: ./deploy/docker-setup.sh            (run from anywhere)
set -euo pipefail

cd "$(dirname "$0")/.."

command -v docker >/dev/null || { echo "Docker is not installed: https://docs.docker.com/get-docker/"; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Docker Compose v2 is required (docker compose ...)."; exit 1; }

secret() {
  if command -v openssl >/dev/null; then openssl rand -base64 32; else head -c 32 /dev/urandom | base64; fi
}

if [ -f .env ]; then
  echo "Using existing .env"
else
  echo "Creating .env with new secrets..."
  read -r -p "URL you will open Pine at [http://localhost:3000]: " url
  url=${url:-http://localhost:3000}
  read -r -p "Timezone [America/New_York]: " tz
  tz=${tz:-America/New_York}
  # The database password goes in a URL, so keep it to URL-safe characters.
  db_password=$(secret | tr -dc 'A-Za-z0-9')
  sed \
    -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${db_password}|" \
    -e "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=$(secret)|" \
    -e "s|^WEBHOOK_SECRET_ENC_KEY=.*|WEBHOOK_SECRET_ENC_KEY=$(secret)|" \
    -e "s|^PINE_URL=.*|PINE_URL=${url}|" \
    -e "s|^PINE_TIME_ZONE=.*|PINE_TIME_ZONE=${tz}|" \
    .env.docker.example > .env
  chmod 600 .env
  echo "Wrote .env. Back it up somewhere safe: without WEBHOOK_SECRET_ENC_KEY, bank connections must be re-added."
fi

echo "Building and starting Pine (the first build takes a few minutes)..."
docker compose up -d --build

echo "Waiting for the web app to finish migrations..."
for _ in $(seq 1 60); do
  if docker compose logs web 2>/dev/null | grep -q "Data migrations completed"; then break; fi
  if [ "$(docker compose ps --status exited -q web)" != "" ]; then
    echo "The web container stopped. Logs:"; docker compose logs web | tail -40; exit 1
  fi
  sleep 3
done

read -r -p "Create a login now? [Y/n]: " create
if [[ ! "$create" =~ ^[Nn] ]]; then
  read -r -p "Email: " email
  read -r -p "Name: " name
  read -r -p "Household name [Household]: " household
  read -r -s -p "Password (min 8 characters): " password; echo
  docker compose exec -T -e PINE_PASSWORD="$password" web \
    pnpm --silent --filter @pine/db create-user --email "$email" --name "$name" --household "${household:-Household}"
fi

port=$(grep -E '^PINE_PORT=' .env | cut -d= -f2); port=${port:-3000}
url=$(grep -E '^PINE_URL=' .env | cut -d= -f2-)
echo
echo "Pine is running at ${url:-http://localhost:${port}} (container port published on ${port})."
echo "Add another login later with:"
echo "  docker compose exec web pnpm --filter @pine/db create-user --email someone@example.com --name \"Name\""
