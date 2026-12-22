# Pine: one image for both services. SERVICE_ROLE=web (default) or SERVICE_ROLE=worker.
# See docker-compose.yml and the Docker section of README.md.
#
# Two stages: `build` installs everything and builds; the runtime stage keeps only the web server
# bundle (.output), the bundled worker, and @pine/db (Prisma CLI + migrations + scripts).

FROM node:22-slim AS build
WORKDIR /src
RUN corepack enable

# Workspace manifests first, so dependency installs are cached until a package.json changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/budget/package.json packages/budget/
COPY packages/budget-server/package.json packages/budget-server/
COPY packages/db/package.json packages/db/
COPY packages/observability/package.json packages/observability/
COPY packages/queues/package.json packages/queues/
COPY packages/storage/package.json packages/storage/
COPY packages/testing/package.json packages/testing/
COPY packages/prisma-dbml-generator/package.json packages/prisma-dbml-generator/
RUN pnpm install --frozen-lockfile

COPY . .

# The custom dbml generator must exist before `prisma generate`.
RUN pnpm --filter @pine/prisma-dbml-generator build
# generate only reads the schema; the URL is never used.
RUN DATABASE_URL="postgresql://dummy:dummy@localhost:5432/dummy" pnpm --filter @pine/db generate
RUN TURBO_FORCE=true pnpm build

# @pine/db with its own node_modules (prisma CLI, tsx) for migrations, seed and create-user.
RUN pnpm --filter @pine/db deploy /out/db
# The web bundle leaves @opentelemetry/api external (see apps/web/vite.config.ts).
RUN mkdir -p /out/node_modules/@opentelemetry \
 && cp -rL apps/web/node_modules/@opentelemetry/api /out/node_modules/@opentelemetry/api


FROM node:22-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates openssl \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /out/db ./db
COPY --from=build --chown=node:node /src/apps/web/.output ./web
COPY --from=build --chown=node:node /src/apps/worker/dist/index.js ./worker/index.js
COPY --chown=node:node deploy/release.sh deploy/entrypoint.sh deploy/create-user ./bin/
RUN echo '{"type":"module"}' > worker/package.json \
 && chmod +x bin/* \
 && ln -s /app/bin/create-user /usr/local/bin/create-user

ARG PINE_VERSION=dev
ENV NODE_ENV=production \
    PORT=3000 \
    SERVICE_ROLE=web \
    PINE_VERSION=${PINE_VERSION}

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
  CMD test "$SERVICE_ROLE" != web || node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

CMD ["/app/bin/entrypoint.sh"]
