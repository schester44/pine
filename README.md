# Pine

A self-hosted envelope budgeting app for households. Every dollar gets a job, and you can see your whole financial picture in one place: your budget, your accounts and your net worth.

![Pine overview](docs/images/overview.png)

## What it does

- **Envelope budgeting.** Assign income to categories each month and spend from them. Overspending, credit card payments and Ready to Assign are calculated for you.
- **Bank sync.** Connect banks through SimpleFIN, or import CSV files. New transactions wait for your approval before they count toward the budget.
- **Categorization that learns.** Pine suggests a payee and category for each imported transaction based on your history. Rules and payee renames cover the cases it can't learn.
- **Targets.** Set weekly, monthly, yearly or debt payoff targets, then fund what's underfunded in one click.
- **Net worth.** Cash, cards, loans, investments and property on one dashboard, with daily history, holdings and mortgage payoff projections.
- **Reports.** Spending breakdown and trends, income vs. expense, net worth and age of money.
- **Undo everything.** Every budget change can be undone and redone.
- **Use it with AI assistants.** A read-only MCP server lets Claude, ChatGPT and similar tools answer questions about your budget.
- **Built for a household.** Each person has their own budget, and everyone in the household can see each other's.

## Deployment (Docker)

Requires Docker with Compose v2.

### 1. Configure

```bash
cp .env.docker.example .env
```

Set these in `.env` (generate each with `openssl rand -base64 32`; letters and digits only for `POSTGRES_PASSWORD`):

| Variable                 | Required | Description                                                       |
| ------------------------ | -------- | ----------------------------------------------------------------- |
| `POSTGRES_PASSWORD`      | yes      | Password for the bundled Postgres                                 |
| `BETTER_AUTH_SECRET`     | yes      | Signs login sessions                                              |
| `WEBHOOK_SECRET_ENC_KEY` | yes      | Encrypts bank sync credentials. Don't change it later.            |
| `PINE_URL`               | no       | URL you open Pine at (default `http://localhost:3000`)            |
| `PINE_PORT`              | no       | Host port (default `3000`)                                        |
| `PINE_TIME_ZONE`         | no       | Default `America/New_York`                                        |
| `PINE_BANK_SYNC`         | no       | `off` disables the automatic sync every 6 hours                   |
| `PINE_SEED_DEMO`         | no       | `true` seeds a demo budget (login demo@demo.com / password123)    |

### 2. Start

```bash
docker compose up -d --build
```

This starts Postgres, the web app and the bank sync worker. Migrations run on every start.

Or run `./deploy/docker-setup.sh`, which writes `.env` with random secrets, starts the stack and
creates your login (steps 1 to 3 in one).

### 3. Create a user

```bash
docker compose exec web pnpm --filter @pine/db create-user \
  --email you@example.com --name "Your Name" --household "Smith Household"
```

It prompts for the password. The first user creates the household; later users join it. Log in
and Pine offers to create your budget. For a demo budget instead, set `PINE_SEED_DEMO=true` and
run `docker compose up -d`.

## Development

Requirements: Node 22, pnpm, and Postgres.

```bash
pnpm install
cp apps/web/.env-example apps/web/.env   # set DATABASE_URL and BETTER_AUTH_SECRET

cd packages/db
npx prisma migrate dev && npx prisma generate
pnpm seed                                # demo data
cd ../..

pnpm dev                                 # http://localhost:3000
```

Log in with **demo@demo.com / password123**.

Bank sync also needs `WEBHOOK_SECRET_ENC_KEY` (`openssl rand -base64 32`) and the background worker (`pnpm --filter @pine/worker dev`).

### Project layout

```
apps/web                 TanStack Start app (UI, server functions, MCP endpoint)
apps/worker              pg-boss worker (scheduled bank sync)
packages/budget          Pure budget math: engine, targets, matching, reports
packages/budget-server   Server operations shared by web and worker
packages/db              Prisma schema, migrations, seed, create-user script
deploy/                  Docker setup script and container start script (migrations)
```

### Useful commands

| Command          | Description                    |
| ---------------- | ------------------------------ |
| `pnpm dev`       | Run the app and worker         |
| `pnpm typecheck` | Type-check all packages        |
| `npx vitest run` | Run the budget math unit tests |
| `pnpm build`     | Production build               |

Stack: TanStack Start, React 19, Prisma 7 + Postgres, Better Auth, pg-boss, Tailwind + shadcn/ui.
