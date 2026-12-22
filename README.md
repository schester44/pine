# Pine

A self-hosted envelope budgeting app for households. Every dollar gets a job, and you can see your whole financial picture in one place: your budget, your accounts and your net worth.

![Pine overview, light and dark](docs/images/overview.jpg)

<p>
  <img src="docs/images/plan.jpg" width="49%" alt="Plan" />
  <img src="docs/images/register.jpg" width="49%" alt="Account register" />
</p>

More screens in the [tour](docs/screenshots.md).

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

## Ask your AI assistant about your budget

Pine has a read-only [MCP](https://modelcontextprotocol.io) server at `<your Pine URL>/api/mcp`, so Claude, ChatGPT and other assistants can answer questions like "how much did we spend on groceries this year?" or "are we on track to pay off the mortgage by 2035?". It can't move money or change anything.

The assistant can see the same things you can: every budget in your household, accounts, categories, transactions, spending, net worth, investments, loans and reports.

Connect from **Developers → MCP** in the app. There are two ways to sign in:

- **OAuth** (Claude, ChatGPT, most clients). Add the URL, and the client sends you to Pine to approve it. You can disconnect an app at any time, and its access ends immediately.
- **API key** for clients that only take a fixed header. Create one on the same page and send it as `Authorization: Bearer pine_...`.

```bash
# Claude Code
claude mcp add --transport http pine https://pine.example.com/api/mcp
# then run /mcp and choose "Authenticate"
```

For ChatGPT or Claude.ai, add a custom connector with the same URL and choose OAuth. They connect from the internet, so Pine has to be reachable at a public HTTPS address. `PINE_URL` (or `BETTER_AUTH_URL` in development) must be the exact address the assistant uses.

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
| `LOG_LEVEL`              | no       | Default `info`                                                    |
| `PINE_SEED_DEMO`         | no       | `true` seeds a demo budget (login demo@demo.com / password123)    |

### 2. Start

```bash
docker compose up -d --build
```

This starts Postgres, the web app and the bank sync worker. Migrations run on every start.
`GET /api/health` returns `{"status":"ok","version":"<git sha>"}` once the app can reach the
database; Docker's healthcheck uses it. Postgres is not published on a host port.

Or run `./deploy/docker-setup.sh`, which writes `.env` with random secrets, starts the stack and
creates your login (steps 1 to 3 in one).

### 3. Create a user

```bash
docker compose exec web create-user \
  --email you@example.com --name "Your Name" --household "Smith Household"
```

It prompts for the password. The first user creates the household; later users join it. Log in
and Pine offers to create your budget. For a demo budget instead, set `PINE_SEED_DEMO=true` and
run `docker compose up -d`.

### Deploying updates

`./deploy/ship.sh` deploys the current commit to a Docker host over SSH: it runs the typecheck and
budget tests, builds the image on the host as `pine:<git sha>`, runs `docker compose up -d`, and
waits until `/api/health` reports the new version. Copy `deploy/ship.env.example` to
`deploy/ship.env` (gitignored) and set the host, directory and health URL. The host directory
needs the `.env` from step 1. Roll back on the host with
`PINE_IMAGE=pine:<old sha> PINE_VERSION=<old sha> docker compose up -d`.

### Backups

Back up the database with `docker compose exec -T db pg_dump -U pine -Fc pine > pine.pgdump`
(for example nightly from cron), and keep a copy of `.env`: without `WEBHOOK_SECRET_ENC_KEY`,
bank connections have to be re-added. Restore into an empty database with
`docker compose exec -T db pg_restore -U pine -d pine --clean --if-exists < pine.pgdump`.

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
deploy/                  Docker setup, container start scripts (migrations), ship.sh deploys
```

### Useful commands

| Command          | Description                    |
| ---------------- | ------------------------------ |
| `pnpm dev`       | Run the app and worker         |
| `pnpm typecheck` | Type-check all packages        |
| `npx vitest run` | Run the budget math unit tests |
| `pnpm build`     | Production build               |

Stack: TanStack Start, React 19, Prisma 7 + Postgres, Better Auth, pg-boss, Tailwind + shadcn/ui.
