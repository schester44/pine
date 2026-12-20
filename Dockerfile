# Pine: one image for both services. SERVICE_ROLE=web (default) or SERVICE_ROLE=worker.
# See docker-compose.yml and the Docker section of README.md.
FROM node:22-slim

# Install system dependencies
RUN apt-get update && \
    apt-get install -y \
      ca-certificates \
      openssl \
      curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Enable corepack for pnpm
RUN corepack enable

# Copy package files first (for better layer caching)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# Copy workspace package.json files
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

# Install dependencies
RUN pnpm install --frozen-lockfile

# Copy source code
COPY . .

# Build the custom prisma-dbml-generator first (needed by prisma generate)
RUN pnpm --filter @pine/prisma-dbml-generator build

# Generate Prisma client (dummy URL — generate only needs the schema, not a real connection)
RUN DATABASE_URL="postgresql://dummy:dummy@localhost:5432/dummy" pnpm --filter @pine/db generate

# Build all packages (no turbo cache to ensure consistent asset hashes)
RUN TURBO_FORCE=true pnpm build

# Copy scripts and make executable
RUN chmod +x /app/deploy/release.sh

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

# SERVICE_ROLE is set per service: "web" or "worker"
ENV SERVICE_ROLE=web

CMD ["/bin/bash", "-c", "\
  if [ \"$SERVICE_ROLE\" = \"web\" ]; then \
    /app/deploy/release.sh && exec node apps/web/.output/server/index.mjs; \
  elif [ \"$SERVICE_ROLE\" = \"worker\" ]; then \
    exec node apps/worker/dist/index.js; \
  else \
    echo \"Unknown SERVICE_ROLE: $SERVICE_ROLE\" && exit 1; \
  fi"]
