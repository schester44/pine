# Pine

Self-hosted envelope-budgeting app for a household. TanStack Start, Prisma 7 + Postgres, Better Auth,
pg-boss, Tailwind/shadcn. UI changes follow the [design system](docs/design/README.md).

## Layout

- `apps/web`: UI, server functions (thin zod wrappers in each entity's `actions.ts`), MCP endpoint.
- `apps/worker`: pg-boss jobs (scheduled bank sync).
- `packages/budget`: pure math (engine, targets, loans, matching, rules, reports). No DB.
- `packages/budget-server`: server operations shared by web and worker.
- `packages/db`: Prisma schema, migrations, seed.

## Testing

Optimize for speed of development and correctness of the budget math, not coverage.

- Don't write tests by default: none for UI, CRUD, routes, server functions or glue code.
- Do write small input → output unit tests for math that is easy to get wrong (Available, Ready to
  Assign, overspending, card payments, splits, transfers, loans). No DB, no factories or mocks.
- Verify changes with `pnpm typecheck`, `npx vitest run` in `packages/budget`, and by using the app.

## Local dev

- Postgres on `localhost:5432`, role/password `pine`/`pine`, databases `pine` and `pine_test`.
- Demo login from the seed: **demo@demo.com / password123** (idempotent; creates "Demo Budget").
- `seed-ynab.ts` optionally imports a YNAB export from `packages/db/seed-data/ynab/` (gitignored,
  personal data; never commit it or copy values from it into code or tests). Re-import with
  `YNAB_RESEED=1 pnpm --filter @pine/db seed`.
- Schema change: `cd packages/db && npx prisma migrate dev --name <name> && npx prisma generate`
  (Prisma 7 doesn't regenerate on migrate). Restart `pnpm dev` afterwards.
- Better Auth credential accounts need `accounts.account_id === user.id`, or sign-in fails.
- First-time Docker setup: `./deploy/docker-setup.sh` (see `.env.docker.example`); users via
  `pnpm --filter @pine/db create-user`.

## Deploying updates

- Commit the intended changes, then run `./deploy/ship.sh` from the repository root. It deploys
  `HEAD` only; uncommitted changes are not included. No Git push is required.
- The script runs typecheck and budget tests, builds a commit-tagged Docker image on the configured
  host, updates the Compose stack, and waits for `/api/health` to report the deployed commit.
- If `deploy/ship.env` is missing, use `deploy/ship.env.example` as a template. Keep the filled-in
  configuration out of Git. See [Deploying updates](README.md#deploying-updates) for rollback.

## Data model rules

- Money is `Int` cents, negative = outflow. Never floats. Dates are `@db.Date`; months are the 1st.
- User-entered financial rows are soft-deleted (`deleted_at`): always filter `deletedAt: null`.
- `Organization` = household; each member owns a `Budget`. Any member can read any budget in the
  org; only the owner can write.
- `BudgetAccount` (not `Account`, which is Better Auth's) is on-budget or tracking.
- System categories: one `READY_TO_ASSIGN` per budget, one `CREDIT_CARD_PAYMENT` per card / line of
  credit (`linkedAccountId`).
- `CategoryMonth` stores only `assigned`. Activity, Available and Ready to Assign are always
  computed; never store them.
- Transfers are two rows pointing at each other (`transferTransactionId`); on-budget ↔ on-budget
  transfers have no category. Every account has a "Transfer : <name>" payee.
- Transaction edits are soft-delete + recreate.
- Unapproved transactions (`approved = false`, new imports) are excluded from the budget.
- Loans: `LoanTerms` per loan account. Interest and escrow are computed on read
  (`packages/budget/src/loans.ts`), never stored. `Category.loanAccountId` pairs a category with a loan.
- `ScheduledTransaction` exists but is unused.

## Budget engine (`packages/budget/src/engine.ts`)

Matches YNAB to the cent. `ynab-regression.test.ts` replays a real export (skipped without the
gitignored data) and must keep passing. Don't change these rules without running it:

- Lines in date order; within a day, most negative amount first.
- available = carryover (positive only) + assigned + activity.
- Per category per month, cash spending is covered first; overspending beyond that is credit
  overspending, assigned to the category's latest card purchases.
- A card purchase moves its funded part to the card's payment category, except any part covered by
  a positive card balance. A refund takes money out of the payment category only up to the debt
  outstanding. Payments into the card are payment-category activity.
- Ready to Assign = cash balances + positive card balances − all category balances − this month's
  credit overspending − uncategorized cash − assignments in later months.
- Card starting debt is neutral: it counts toward the card balance, not the budget.

## Undo / redo (`packages/budget-server/src/history.ts`)

- Every budget write goes through `record(ctx, budgetId, label, (tx, r) => ...)`. Call
  `r.track(table, key)` for every row before writing it and use `r.newId(table)` for creates.
  Untracked writes are silently not undoable.
- Settings pages (Payees, Rules, Bank Sync) and scheduled syncs use `writeUntracked` instead.

## Intake (imports and bank sync)

- Every source (CSV, SimpleFIN) only produces `IntakeRow`s and calls `ingestTransactions` in
  `packages/budget-server/src/intake.ts`. Never categorize or dedupe inside a source.
- Import ids (`importIds` in `matching.ts`): the source id, else date + amount + raw description.
  Changing this formula re-imports everything.
- Order: payee rename rules → aliases/names → Rules → payee FIXED/NONE → learned category.
  Learned suggestions are filled in only when confident. `matching-backtest.test.ts` must keep
  passing when the scoring changes.
- Rule JSON holds ids that are not foreign keys; handle missing/hidden targets.
- SimpleFIN access URLs are stored AES-GCM encrypted with `WEBHOOK_SECRET_ENC_KEY`. Web and worker
  need the same key and `PINE_TIME_ZONE`. Only posted (never pending) rows are imported.

## MCP server (`/api/mcp`)

Read-only, stateless. Auth by OAuth (Better Auth `mcp()` + `jwt()` + `cimd()`, scope `budget:read`)
or personal API keys (`pine_` prefix); both resolve to the same `Ctx` as the UI. `BETTER_AUTH_URL`
must be the exact URL clients use. Tools: `lib/mcp/tools.ts`. New write tools need a `budget:write`
scope and must go through `record()`.

## Charts

All charts use `@tanstack/charts`. Its API is new: read
`node_modules/@tanstack/charts/{docs,skills,llms.txt}` before changing a chart.
