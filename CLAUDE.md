# Pine

Personal envelope-budgeting app (YNAB-style), built for one household. Cloned from `ts-starter`
(TanStack Start, Prisma 7 + Postgres, Better Auth, pg-boss, Tailwind/shadcn). See README.md for
the stack and scripts. For UI changes, see [Pine's design system](docs/design/README.md).

## Testing philosophy — read this first

This is personal software, not bank software. Optimize for speed of development and correctness
of the budget math, not coverage.

- Do NOT write tests by default. No tests for UI, CRUD, routes, server functions, or glue code.
- DO write a small number of focused unit tests for pure budget math that is easy to get wrong:
  Available / Ready to Assign / overspending / credit card payment logic, split sums, transfers.
  Keep them as plain input → output tests, no DB if avoidable.
- Don't build test factories, fixtures, or mocks "for later". Add them when a test needs them.
- Verify changes by typechecking and, where useful, by exercising the app manually
  (demo login below). That is usually enough.
- Don't spend turns chasing coverage, snapshot tests, or flaky E2E setups.

## Local dev

- Postgres: `neverwait-postgres` docker container on `localhost:5432`, role/password `pine`/`pine`,
  databases `pine` (dev) and `pine_test` (tests, via `apps/web/.env.test`).
- Demo login (from `packages/db/src/prisma/seed.ts`): **demo@demo.com / password123**.
  The seed also creates a "Demo Household" org and a "Demo Budget" with accounts, categories,
  transactions and assignments for the previous and current month. It is idempotent.
- Real data: `packages/db/src/prisma/seed-ynab.ts` imports a YNAB export (Register.csv + Plan.csv)
  from `packages/db/seed-data/ynab/` (gitignored, personal data) as "My Budget" for the demo
  user. No-op if the files are missing. Re-import with `YNAB_RESEED=1 pnpm --filter @pine/db seed`.
  Optional `seed-data/ynab/balances.json`: `loans` sets loan terms + paired category so interest and
  escrow are computed like YNAB (its CSV omits them); `balances` adds a one-off adjustment instead.
  Known gap: 3 split transfers are imported as separate rows.
- Schema change: `cd packages/db && npx prisma migrate dev --name <name> && npx prisma generate`
  (Prisma 7 `migrate dev` does not regenerate the client by itself). The running dev server keeps
  the old client in memory: restart `pnpm dev` after any schema change.
- Better Auth credential accounts must have `accounts.account_id === user.id`, or sign-in fails with
  "User not found". Keep that in mind when seeding users.

## Deployment (Docker)

- Env: `cp .env.docker.example .env`, set `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`,
  `WEBHOOK_SECRET_ENC_KEY`.
- Start: `docker compose up -d --build` (or `./deploy/docker-setup.sh` to do everything).
- User: `docker compose exec web pnpm --filter @pine/db create-user --email ... --name ...`.
  Demo budget: `PINE_SEED_DEMO=true`.

## Domain model (packages/db/src/prisma/schema.prisma, "Budgeting" section)

- Money: `Int` cents, negative = outflow. Never floats.
- Dates: `@db.Date`. Months: first day of month.
- Soft delete via `deleted_at` on user-entered financial data; always filter `deletedAt: null`.
- `Organization` = household. Each member owns their own `Budget`.
- `BudgetAccount` (named to avoid Better Auth's `Account`), `on_budget` vs tracking accounts.
- `CategoryGroup` / `Category`. System categories: one `READY_TO_ASSIGN` per budget (in the
  "Internal" group) and one `CREDIT_CARD_PAYMENT` per credit card / line of credit account
  (`linked_account_id`, in the "Credit Card Payments" group).
- `CategoryMonth` stores only `assigned`. Activity, Available and Ready to Assign are always
  computed — never store them on these tables.
- `Transaction` (+ `Subtransaction` for splits). Transfers are two rows that point at each other
  via `transfer_transaction_id`. On-budget ↔ on-budget transfers have no category.
  Manual entries are `approved = true`; imports will start unapproved.
- Every account has a "Transfer : <name>" `Payee` (`transfer_account_id`).
- `Target` (one per category): cadence WEEKLY/MONTHLY/YEARLY/CUSTOM/DEBT, behavior SET_ASIDE/REFILL.
  Math in `packages/budget/src/targets.ts` (`targetNeeded`, `evaluateTarget`, `projectDebt`).
  DEBT targets attach to a loan account found via the category's transfers (or same name);
  loan APR lives on `BudgetAccount.interestRateBps`.
- `Transaction.flagColor` (6 colors). Bulk edits via `bulkUpdateTransactions` (category, memo,
  flag, cleared, delete). Bulk category skips transfers and splits.
- Loans (`packages/budget-server/src/loans.ts`, math in `packages/budget/src/loans.ts`): loan-type
  tracking accounts have `LoanTerms` rows (APR as percent×1000, escrow, minimum payment, effective
  month). Interest (1st of month, on prior month-end balance) and escrow (taken from each payment)
  are COMPUTED ON READ, never stored; `listAccounts` adds them to loan balances. A category pairs
  with a loan via `Category.loanAccountId`; its target drives the "current track" projection.
  Loan accounts render `LoanView` instead of the register.
- `ScheduledTransaction` exists but is not wired up yet.
- Imported rows carry `importId` (unique per account, kept on soft-deleted rows so a deleted import
  is never re-created), `importedPayee` (raw bank description) and `importedCategory` (the bank's
  own label, a hint only). `PayeeAlias` maps a normalized description to the payee the user chose.
- `BudgetAccount.importMapping` saves a custom CSV column mapping per account.

## Intake and learned matching

Every external source goes through `packages/budget-server/src/intake.ts`: file import today,
SimpleFIN later. A source only produces `IntakeRow`s (`@pine/budget` matching.ts) and calls
`ingestTransactions(ctx, { accountId, rows, source })`. Never categorize or dedupe inside a
source. Pure logic lives in `packages/budget/src/matching.ts` and `csv.ts`.

- Duplicates: `importIds(rows, source)`. The source id wins (OFX FITID, SimpleFIN id); otherwise
  date + amount + raw description, numbered for identical rows on the same day. Changing this
  formula re-imports everything, so don't.
- Existing entries: same amount, within ±5 days, and not yet imported → link to the manual entry
  (it gets the importId and is marked cleared) instead of creating a row.
- Payee: `normalizeDescription` (lowercase, cut `*ORDERID`, `.com`, processor prefixes like
  SQ/TST/SP, stop at the first later word with a digit) → `PayeeAlias`, then existing payee names.
- Category: past categorized transactions of the same normalized payee, weighted by recency
  (120-day half-life) and by how close the amount is. Hidden categories are excluded. Falls back
  to what the bank's category label was used for. Filled in only when `isConfident` (≥ 0.7);
  otherwise the top 3 are offered. `matching-backtest.test.ts` replays the YNAB export (about 53%
  auto-filled, about 90% of those right) and must keep passing when the scoring is tuned.
- Learning: categories learn from all approved history, with no extra storage. Payee aliases are
  written when an imported row is approved or its payee edited (`learnPayeeAlias`). The matcher
  is cached per budget and rebuilt whenever the ChangeSet history moves.
- Payees page (`/b/$budgetId/payees`, server in `entities/budget/payees.ts`, matching in
  `packages/budget/src/payees.ts`): list on the left, settings on the right. Rename; categorization
  mode per payee (`Payee.categoryMode`: HISTORY = learned, FIXED = always `defaultCategoryId`, NONE);
  renaming rules (`PayeeRenameRule`: bank description contains/starts/ends/is → this payee);
  learned aliases (view/forget); combine (moves transactions, splits, aliases, rename rules and
  payee ids in Rules onto one payee, soft-deletes the rest, keeps their names as aliases); delete
  (only unused payees). Intake order: rename rules (most specific wins) → aliases/names → Rules →
  payee FIXED/NONE → learned category. Adding a rename rule can also combine matching payees and
  repoint matching transactions in one step. Payee and Rules edits are NOT undoable (`writeUntracked`); undo/redo is only on the Plan and account pages.
- Rules (`Rule` table, `/b/$budgetId/rules`; logic in `packages/budget/src/rules.ts`, server
  in `packages/budget-server/src/rules.ts`): ordered "if all/any conditions → actions". Conditions are payee,
  bank description, amount (absolute, with >, <, between, about ±7.5%), direction, account and
  bank category. Actions set the category, rename the payee, set the memo or set the flag. They run
  top to bottom, and the first matching rule that sets a field wins; a rename is visible to later
  rules. Rules run before learned matching, and a rule's category always beats a suggestion.
  They apply to intake rows and manual entry (`suggestCategoryAction`). "Apply to existing" runs
  one rule over the last 12 months and skips reconciled rows, transfers and splits. Ids inside the
  rule JSON are not foreign keys: a rule whose category is hidden or deleted stops setting it, and
  the Rules page flags it.
- New intake rows are unapproved (outside the budget) until approved. Saving an edit approves.
- Manual entry uses the same suggestions (`suggestCategoryAction`).
- Apple Card CSV is detected from its headers. Amounts are positive for purchases (flipped), and
  Clearing Date means cleared. Other CSVs use the mapping form, saved per account.

## Bank sync (SimpleFIN; `entities/bank-sync`, `/b/$budgetId/bank-sync`)

- The user pastes a SimpleFIN Bridge setup token; it's claimed once for an access URL (contains
  credentials), stored AES-GCM encrypted in `BankConnection` with `WEBHOOK_SECRET_ENC_KEY`.
- Each bank account is a `BankAccountLink`, linked (or not) to a Pine account. Modes:
  `transactions` → posted (never pending) rows go through `ingestTransactions` with
  `source: "simplefin"`, `sourceId` = bank txn id, so they arrive unapproved with rules/renames/
  learned categories; `balance` (tracking accounts only) → a cleared "Balance Update" row keeps
  the balance equal to the bank's. `syncFrom` defaults to a week before the account's newest
  transaction so the overlap links to existing entries (±5 days) instead of duplicating.
  `flipAmounts` for banks that report card purchases as positive. Liability balances are
  normalized to negative.
- Intake also dedupes by date + amount + raw description against already-imported rows, because
  some providers re-key transaction ids.
- Fetches go in windows of 44 days (the Bridge warns above 45), from the earliest point a link
  needs, capped at 180 days, with a 14-day overlap behind the last sync.
- The pg-boss worker (`apps/worker/src/handlers/bank-sync.ts`) checks every 30 min for connections
  whose last attempt is older than 6 h. Manual requests use the same per-connection queue, which
  prevents duplicate queued or active syncs. Web and worker need the same
  `WEBHOOK_SECRET_ENC_KEY` and `PINE_TIME_ZONE` (default America/New_York). Set
  `PINE_BANK_SYNC=off` on the worker to disable automatic sync only.
- The Bank Sync page compares the bank balance with Pine's CLEARED balance (banks report posted
  rows only); uncleared entries are shown separately. Investment accounts should use balance mode.
- Bank Sync page writes are not undoable. Imports and balance updates from "Sync now" are (one
  undo step per account); those from scheduled syncs are written with `writeUntracked` and stay
  out of the undo history.

## Investments and Overview

- Bank sync saves each linked account's holdings (SimpleFIN `holdings`: symbol, shares, market
  value, purchase price) as a `HoldingSnapshot` on every sync (`saveHoldings` in the worker’s bank-sync handler). An
  unchanged repeat on the same day only moves `takenAt`. Math in `packages/budget/src/holdings.ts`:
  `parseHoldings` (cost = cost basis, else avg purchase price × shares; money-market funds such as
  SPAXX are `cash`), `combineHoldings`, `holdingActivity` (buys/sells inferred from share counts
  between daily snapshots, cash skipped), `dailyValues`.
- Server: `entities/budget/investments.ts` (`getInvestments`, `getAccountHoldings`, `getOverview`).
  `/b/$budgetId/investments` (totals, value chart, holdings combined or by account, activity).
  Investment accounts with snapshots get a Holdings | Transactions tab (`?tab=`). Prices are the
  bank's daily values; no market data API.
- `/b/$budgetId/overview` is the accounts dashboard (Monarch-style): a to-do list (bank sync
  errors/stale, unapproved count, overspent categories, Ready to Assign ≠ 0, each linking to the
  fix), daily net worth chart with range change (1M/3M/YTD/1Y/All), then one collapsible card per
  group (cash, investments, property, cards, loans) with each account's sparkline, range change,
  sync age and loan payoff; side column has the assets/liabilities summary and the Spending card.
  Daily balances come from `dailyBalances` in net-worth.ts (transactions + loan accruals; per-account
  series are the last 366 days). Zero-balance accounts idle for 90 days are hidden. The range and collapsed
  groups are saved in localStorage.
- Net Worth report is unchanged (account balances only).
- Overview has a Spending card in its side column (`components/overview/spending-pace-card.tsx`): this month's
  running spending by day vs. last month, the 3- or 12-month average, or the same month last year.
  `getOverview` returns `spendingByDay` for 13 months (same rules as the Spending reports); math is
  `cumulativeByDay` / `averageCumulative` in spending.ts. Both charts project the rest of the month with
  `projectMonth` (today's total + what the comparison month spent from today's day to its end). The Plan header has the same data as a
  non-interactive background decoration (`MonthSpendingBackdrop` in
  `components/budget/month-spending-chart.tsx`, this month vs. last, data from
  `getMonthSpendingAction`, loaded next to the month). Both use `spendingByDay` in reports.ts.

## MCP server (`/api/mcp`, Developers → MCP)

Read-only MCP endpoint for AI assistants (pi, Claude, ChatGPT). Streamable HTTP, stateless,
`@modelcontextprotocol/server` v2 `createMcpHandler` (2026-07-28 protocol plus the 2025
stateless fallback). Route: `routes/api/mcp.ts`; tools: `lib/mcp/tools.ts`; auth: `lib/mcp/auth.ts`.

- Auth, two ways, both resolve to the same `Ctx` as the UI (user + their org), so a caller can read
  every budget in the household:
  - OAuth: Better Auth `mcp()` plugin (OAuth 2.1 provider, built on `@better-auth/oauth-provider`)
    + `jwt()` + `cimd()` (Client ID Metadata Documents). Dynamic client registration is on, for
    ChatGPT-style connectors. Access tokens are JWTs bound to `MCP_RESOURCE` (`BETTER_AUTH_URL` +
    `/api/mcp`), scope `budget:read`. Login resumes the flow (`/login` leaves the redirect to the
    auth client when the URL has `sig`); consent is `/oauth/consent`. Discovery lives at the
    domain root `/.well-known/*`, routed to `auth.handler` in `src/server.ts`.
  - Personal API keys: `@better-auth/api-key`, user-owned, prefix `pine_`, rate limit off.
- Disconnecting an app deletes its `OauthConsent` and revokes refresh tokens; `/api/mcp` also
  requires a live consent for OAuth callers, so the JWT stops working immediately.
- `BETTER_AUTH_URL` must be the URL clients use (e.g. `http://localhost:3000` in dev, or your HTTPS dev hostname).
- Tools take budget/account/category by name or id (default budget = the caller's own) and return
  formatted dollars. Add write tools behind a new `budget:write` scope, going through `record()`.

## Reconciliation

`reconcileAccount` compares the bank balance with the cleared balance. Any difference becomes a
"Reconciliation Balance Adjustment" (to Ready to Assign on budget accounts). Then all cleared rows
become RECONCILED and `lastReconciledAt` is set. One undo step. Editing a reconciled row asks
first and unlocks it (`unlockTransaction`).

## Budget math (`packages/budget/src/engine.ts`) — matches YNAB exactly

Verified against a real 41-month YNAB budget: every category, every month (3,854 values), Ready to
Assign and card payment categories match to the cent. `ynab-regression.test.ts` replays the export
(gitignored, in `packages/db/seed-data/ynab/`) and must keep passing. Do not change these rules
without it:

- Lines in date order; within a day, most negative amount first.
- available = carryover (positive only) + assigned + activity.
- Per category per month: cash spending is covered first; overspending beyond that is credit
  overspending, assigned to the category's LATEST card purchases (earlier ones stay funded).
- A card purchase moves its funded part to the card's payment category, except any part paid from
  a credit (positive) card balance at that moment.
- A card refund takes money out of the payment category only up to the debt outstanding then.
- Card payments (transfers into the card) are payment-category activity.
- Ready to Assign = cash balances + positive card balances − all category balances − this month's
  credit overspending − uncategorized cash − assignments in later months.
- Unapproved transactions are excluded from the budget (`approved = false`).
- Card starting debt is `neutral`: counts toward the card balance, not the budget.

Assign menu (Ready to Assign card): Manually adds an amount from Ready to Assign to one category
(`moveMoneyAction`, from = null). Auto → Underfunded funds each target's remaining need in budget
order until Ready to Assign runs out (`planUnderfunded` in `packages/budget/src/auto-assign.ts`),
saved by `assignFromReadyAction` as one undo step.

## Undo / redo (`packages/budget-server/src/history.ts`)

- Every budget write goes through `record(ctx, budgetId, label, (tx, r) => ...)`. Inside it, call
  `r.track(table, key)` for every row BEFORE writing it, and use `r.newId(table)` for creates.
  `record` stores before/after row snapshots as one `ChangeSet`; undo/redo writes them back.
- Untracked writes are silently not undoable. When adding a mutation, track its rows.
- Undo refuses if a row changed since (409 with a message). New changes clear the redo stack.
- UI: `HistoryControls` (Plan toolbar and registers), ⌘Z / ⇧⌘Z / Ctrl+Y outside inputs.
- Undo covers categories, assigned money and the ledger only. Settings pages (Payees, Rules) write
  through `writeUntracked(budgetId, fn)` instead and show no undo controls.

## Reports (`/b/$budgetId/reports/*`, server in `entities/budget/reports.ts`)

YNAB's Reflect tabs: Spending Breakdown, Spending Trends, Net Worth, Income v Expense, Age of Money.
All five are built. Filters use
`components/reports/` (`MonthRange`, `GroupedFilter` / `AccountFilter`; shared helpers in
`shared.tsx`) and are saved per report and budget in localStorage.

- Spending (`getSpending`, math in `packages/budget/src/spending.ts`): approved, categorized
  transactions in NORMAL categories (split parts by their own category), outflows minus refunds,
  per month × account × category. Hidden and deleted categories with spending are included.
  Average = total / every month in the range. Matches YNAB to the cent for months with no
  unapproved rows.
- Spending Breakdown (`spendingBreakdown` in spending.ts): top 10 categories/groups with ≥ 2.5%
  get their own donut slice, the rest are "Everything Else". Averages divide by every month / day in
  the range, like YNAB. No hover; clicking a slice or list row opens the transactions
  (`listSpendingTransactions`).
- Income v Expense (`incomeExpense` in `packages/budget/src/income-expense.ts`): a table, no chart.
  Income = approved inflows to Ready to Assign by payee (Starting Balance excluded); expense =
  the spending rows per category, by plan group, shown negative. Income sources show in the
  category filter as an "Income" group with ids `income:<payeeId>`. Collapsed sections are saved.
- Charts: every report chart uses `@tanstack/charts` (1.5.1), one component each in
  `components/reports/` (`spending-trends-chart`, `breakdown-donut`, `net-worth-chart`,
  `age-of-money-chart`). Read the package's own docs first:
  `node_modules/@tanstack/charts/{docs,skills,llms.txt}`; the API is new. Hover boxes share
  `CHART_TOOLTIP_CLASSES`; Spending Trends uses a React body (`renderTooltipBody`, `Chart` from
  `@tanstack/charts/react/tooltip`) that styles its own box. The donut has no tooltip: hovering
  dims the other slices (mark `states`) and shows the slice in the center (`onFocusChange`);
  clicking opens its transactions. Labels drawn on a chart go in `decorative(...)` so they don't
  become hover targets. The package ships docs and agent skills in
  `node_modules/@tanstack/charts/{docs,skills,llms.txt}`: read those, the API is new.

- Net Worth (`packages/budget/src/net-worth.ts`): every account's balance at each month end, all
  transactions (approved or not) plus computed loan interest/escrow. Per month, accounts with a
  positive balance are assets and negative ones debts. The server returns per-account month-end
  balances once; the account filter and range are applied on the client.

- Age of Money (`packages/budget/src/age-of-money.ts`): cash inflows are FIFO buckets; each cash
  outflow takes the oldest money first and its age is the dollar-weighted days. AoM = plain average
  of the last 10 outflows (null before 10). Outflows: spending from on-budget cash accounts,
  transfers out to tracking accounts, and card payments (counted on the card side). Cash ↔ cash
  transfers and card purchases don't count. Uses all transactions, approved or not. Monthly chart
  points are the value at month end. `ynab-regression.test.ts` checks it against
  `expected.json` `ageOfMoney` (156 days on 2026-12-18).

## App layout

- `/dashboard` redirects to your own budget (or offers to create one).
- `/b/$budgetId` budget month view (`?month=YYYY-MM`), `/b/$budgetId/accounts` all-accounts register,
  `/b/$budgetId/accounts/$accountId` single-account register. Layout route has the accounts sidebar.
- Server functions: thin zod wrappers in each entity's `actions.ts` (e.g. category management in
  `apps/web/src/entities/budget-categories/`). Server operations shared with the worker live in
  `packages/budget-server/src/`; pure math stays in `packages/budget/src/`.
- Access: any org member can read any budget in the org; only the owner can write.
- Transaction edits are soft-delete + recreate (keeps transfer pairs simple).

## Roadmap / open design

- Done: CSV import (Apple Card + mapped CSVs), learned matching, approval, reconciliation.
- Next candidates: Auto-Assign, category hide/delete/notes, recurring detection from history
  (upcoming bills + cash-flow forecast). Scheduled transactions are not planned.
- OFX/QFX: parse to `IntakeRow`s with `sourceId` = FITID and reuse `ingestTransactions`.
- Done: SimpleFIN bank sync (see "Bank sync" above).
- Apple Savings/Cash have no usable export; handle them by manual balance/entry.
- Household sharing (not modeled yet, needs design): spouse has her own login and her own budget
  in the same org. We can each see the other's budget. Planned: shared accounts and jointly funded
  categories, plus a combined household view. Her budget is updated less often, so the combined
  view must not let a stale budget distort the overall picture (e.g. show per-budget freshness,
  or only use reconciled/cleared data from a budget that's behind). Do not just merge everything
  into one budget the way YNAB does.
