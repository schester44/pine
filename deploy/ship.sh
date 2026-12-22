#!/usr/bin/env bash
# Build the current commit and deploy it to a Docker host over SSH.
#
#   ./deploy/ship.sh            # check, build, deploy HEAD
#   ./deploy/ship.sh --no-check # skip typecheck and budget tests
#
# Settings come from deploy/ship.env (gitignored; copy deploy/ship.env.example):
#   DEPLOY_HOST  ssh host that runs Docker
#   DEPLOY_DIR   directory on that host with .env; docker-compose.yml is copied there
#   HEALTH_URL   URL checked after the deploy, e.g. http://<host>:<port>/api/health
#   KEEP_IMAGES  pine images to keep on the host for rollbacks (default 5)
#
# The image is built on DEPLOY_HOST (docker -H ssh://...), so nothing is pushed to a registry.
# It is tagged pine:<git sha>. Roll back on the host with:
#   PINE_IMAGE=pine:<old sha> PINE_VERSION=<old sha> docker compose up -d
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f deploy/ship.env ] || { echo "Missing deploy/ship.env (copy deploy/ship.env.example)." >&2; exit 1; }
# shellcheck disable=SC1091
. deploy/ship.env
: "${DEPLOY_HOST:?set DEPLOY_HOST in deploy/ship.env}"
: "${DEPLOY_DIR:?set DEPLOY_DIR in deploy/ship.env}"
: "${HEALTH_URL:?set HEALTH_URL in deploy/ship.env}"
KEEP_IMAGES=${KEEP_IMAGES:-5}

# The image is built from `git archive HEAD`, so uncommitted changes are never deployed.
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Note: uncommitted changes are not deployed (building HEAD only)."
fi
sha=$(git rev-parse --short=12 HEAD)
image="pine:$sha"

if [ "${1:-}" != "--no-check" ]; then
  echo "==> typecheck and budget tests"
  pnpm typecheck
  (cd packages/budget && npx vitest run --silent)
fi

remote() { ssh "$DEPLOY_HOST" "cd '$DEPLOY_DIR' && $*"; }

echo "==> building $image on $DEPLOY_HOST"
git archive HEAD | docker -H "ssh://$DEPLOY_HOST" build --build-arg PINE_VERSION="$sha" -t "$image" -t pine:latest -

echo "==> deploying"
git show HEAD:docker-compose.yml | ssh "$DEPLOY_HOST" "cat > '$DEPLOY_DIR/docker-compose.yml'"
remote "PINE_IMAGE=$image PINE_VERSION=$sha docker compose up -d --no-build --remove-orphans"
# Record the running tag so a plain `docker compose up -d` on the host keeps this version.
remote "touch .env && sed -i -e '/^PINE_IMAGE=/d' -e '/^PINE_VERSION=/d' .env && printf 'PINE_IMAGE=%s\nPINE_VERSION=%s\n' '$image' '$sha' >> .env"

echo "==> waiting for $HEALTH_URL"
for _ in $(seq 1 60); do
  if body=$(curl -fsS --max-time 3 "$HEALTH_URL" 2>/dev/null) && [[ "$body" == *"\"$sha\""* ]]; then
    echo "$body"
    break
  fi
  sleep 3
done
if [[ "${body:-}" != *"\"$sha\""* ]]; then
  echo "Health check did not report $sha. Recent web logs:" >&2
  remote "docker compose logs --tail 40 web" >&2
  exit 1
fi

echo "==> pruning old images (keeping $KEEP_IMAGES)"
ssh "$DEPLOY_HOST" "docker images pine --format '{{.Tag}}' | grep -vx latest | grep -vx '$sha' | tail -n +$KEEP_IMAGES | xargs -r -I{} docker rmi -f pine:{} >/dev/null; docker builder prune -f --max-used-space 3gb >/dev/null"
echo "Deployed $sha."
