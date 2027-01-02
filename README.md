![Family Finance Tracker Demo](docs/assets/demo.gif)

# Family Finance Tracker — India Edition

A production-grade, Docker-based, locally-hosted Family Finance Management System designed for Indian families. Deployable with `docker compose up` on any local machine or home server.

*Walkthrough above in Demo Mode: Home (Net Worth, Budget & Deep Navy Cash Flow), Transactions, Accounts & deposits, Loans & EMIs, Tax Centre, Dark Mode, and Hide Amounts privacy toggle.*

---

## Features

- **Indian Numbering System** — All amounts displayed as ₹1,23,456 (lakhs/crores), never ₹1,234,567
- **Indian Financial Year** — All reports and dashboards default to April 1 – March 31 FY
- **Home** — Net worth, this month's budget, the financial year at a glance (advance tax by
  quarter, last year's ITR deadline, yearly insurance renewals), cash flow, the next 30 days
  and recent transactions, for the whole family or one member. The budget ring paces
  spending in categories with a monthly budget against those budgets; quarterly and yearly
  budgets and unbudgeted spending stay on the Budgets page
- **Tax Centre** — 80C/80D tracker, HRA calculator, advance tax calendar, Old vs New Regime comparison.
  Advance tax can be recorded on the Tax Profile ("Mark paid" / profile form), categorized
  under **Advance Tax** (case-insensitive, including sub-categories), or explicitly tagged
  via "Mark as… → Advance tax" for an FY (for uncategorized rows or cross-FY overrides); all
  paths reconcile per member via `max(manual, linked)` with no double-counting, and Home's
  FY timeline, Tax Centre, Reports, and upcoming reminders all reflect the reconciled total.
- **Bank Statement Import** — CSV & PDF statement import for HDFC, SBI, ICICI, Axis, and Kotak with bank auto-detection, dry-run preview, duplicate detection (`importHash`), and bulk undo
- **Transfers (tracked & untracked accounts)** — Record transfers between two tracked accounts
  (double-entry) or one-sided transfers to/from an untracked external account (e.g. brokerage,
  foreign bank, or spouse's account) with an optional external account name. Existing expenses
  or income can also be marked as one-sided transfers (even with a single tracked account or an
  unlinked row) and unmarked later without changing balances. Both paired and one-sided
  transfers stay out of spending, income, budgets, cash flow and P&L, and CSV export records
  `Transfer · <external account>` in the "LinkedTo" column.
- **FD/RD Management** — Fixed and Recurring Deposits with maturity calculators
- **SIP Tracker** — Mutual Fund SIPs with XIRR calculation
- **Foreign Equity** — Track US/UK stocks with live INR conversion
- **Loan Amortization & Simulators** — Full schedule with prepayment planner and interactive interest rate-change simulator comparing EMI adjustment vs tenure adjustment. Link any expense to a
  loan as its EMI, one at a time ("Mark as for… → Loan EMI") or in bulk from the
  Transactions selection bar, including imported rows and closed loans. A link only
  records the payment: it never changes the loan's outstanding balance. The Loans page
  shows what the repayment schedule expects is owed today and offers "Update to ₹X".
  Only a recorded prepayment lowers the balance, and its payment row stays locked.
  Bulk linking skips rows already on another loan; move those one at a time.
  Removing a co-borrower unlinks the EMIs they paid (except a prepayment's own payment),
  since a payment can only be linked to a loan its payer holds; the save says how many.
- **Investment links** — Link an expense **or income** transaction to something you hold:
  an investment (a lump-sum fund, shares, PPF, NPS…), a fixed or recurring deposit, gold
  or a property ("Mark as… → Investment or deposit" for expenses, or "Mark as… → Capital
  returned" for redemptions, FD/RD maturities and sale proceeds), one at a time or in bulk
  from the Transactions selection bar (moves from another holding are allowed). The dialog
  also suggests the holding from the merchant's history, or (for expenses) by matching an
  active RD's monthly instalment or FD's principal. Expenses count as invested, not
  spending (showing under "Invested" with your SIPs); linked income counts as capital
  returned, not income (excluded from P&L, cash-flow and income totals). Neither needs a
  category (linking clears one), and neither changes the holding's own figures. Matured,
  broken and sold holdings can still take a link. Recurring expense rules can also link to
  a holding so scheduled and "Run now" transactions are linked automatically (and skip
  category rules). Removing a co-owner from a property unlinks the transactions and
  recurring rules they made on it, and the save says how many. Deleting a holding keeps
  its transactions and recurring rules but clears their link, so the delete warns first
  when transactions or rules are linked to it. Since invested money was never spent and
  returned capital is not a refund, holding-linked rows can't be tied to refunds.
- **Linked payments** — Reports lists, per loan, SIP, investment, deposit, gold holding,
  property, insurance policy and subscription, how many transactions are linked to it in
  the FY and their total (a loan also shows what was prepaid; holdings with returned
  capital also show `+₹… back` for the FY and all-time `Lifetime net`). Click a row to
  see exactly those transactions in Transactions (where holdings with capital returned
  show paid in, back and net in the summary strip). A payment linked to a SIP, loan,
  policy or holding needs no category, and category rules don't put one on a loan payment
  or premium; uncategorized EMIs and premiums are reported under "Loan payments" and
  "Insurance premiums", not "Uncategorised". Subscriptions still need one. The CSV export
  names what each payment pays in a "LinkedTo" column ("Fixed deposit · SBI",
  "Loan · HDFC Bank"…) and any subscription in a "Subscription" column, both after the
  existing columns.
- **Refunds** — Mark a credit as the refund of an earlier expense, or link a credit to an
  expense from the expense. The pickers search all your transactions on the server, so an
  expense from years ago can still be found, and only list rows that side of a refund can
  take.
- **Insurance Calendar** — Premium dues with 80C/80D eligibility badges
- **Role-based access** — Admin sees all family data; Members see only their own
- **Dark mode & privacy mask** — Instant light/dark theme toggle and one-click **Hide amounts** screen-sharing privacy toggle in the top utility bar
- **Documentation** — See [ARCHITECTURE.md](ARCHITECTURE.md), [DEPLOY.md](DEPLOY.md), [SECURITY.md](SECURITY.md), and the [Signature Design System](docs/design-system/README.md)
- **Fully containerized** — PostgreSQL + Express API + React + Nginx, all in Docker Compose

---

## Quick Start

Setting up on a new machine takes about 10 minutes, most of which is Docker building
images. Everything runs in containers — no Node, npm, or PostgreSQL needed on the host.

### Prerequisites
- **Docker Desktop** (or Docker Engine + Compose v2) — running before you start
- **git**
- 2 GB RAM available for containers, ~3 GB disk for images
- An internet connection for the first build

No registry login is required. The base images (`ghcr.io/harshit-mehtaa/node:24-alpine3.23`,
`ghcr.io/harshit-mehtaa/nginx:alpine`) are public, as are `postgres:16-alpine` and
`nginx:alpine` from Docker Hub.

> **If a build fails with `DeadlineExceeded` on `load metadata`**, BuildKit timed out
> resolving a base image manifest. It is transient and not an auth problem — the images
> are public and no login is needed. Pull the bases once, then build again:
>
> ```bash
> docker pull ghcr.io/harshit-mehtaa/node:24-alpine3.23
> docker pull ghcr.io/harshit-mehtaa/nginx:alpine
> docker compose build
> ```
>
> Once they are local the build resolves them immediately, including with `--pull`.

### 1. Clone

```bash
git clone git@github.com:harshit-mehtaa/expense-tracker.git
cd expense-tracker
```

Use `https://github.com/harshit-mehtaa/expense-tracker.git` if the machine has no SSH key.

### 2. Create .env

`.env` is gitignored and never leaves the original machine, so it must be created here.

```bash
cp .env.example .env
```

Generate two independent secrets:

```bash
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"   # JWT_SECRET
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"   # JWT_REFRESH_SECRET
```

No Node on the host? Use `openssl rand -hex 64`, or
`docker run --rm ghcr.io/harshit-mehtaa/node:24-alpine3.23 node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"`.

Then fill in `.env`. A complete working local configuration:

```ini
POSTGRES_DB=familyfinance
POSTGRES_USER=familyfinance
POSTGRES_PASSWORD=<pick a strong password>

# Host must be `db` — that is the Compose service name, not localhost.
# The password here must match POSTGRES_PASSWORD above.
DATABASE_URL=postgresql://familyfinance:<same password>@db:5432/familyfinance

JWT_SECRET=<first generated hex>
JWT_REFRESH_SECRET=<second generated hex>

NODE_ENV=development
PORT=3000
FRONTEND_URL=http://localhost:8080
COOKIE_DOMAIN=localhost
VITE_API_URL=http://localhost:8080/api
```

The two most common mistakes are pointing `DATABASE_URL` at `localhost` instead of `db`,
and letting its password drift out of sync with `POSTGRES_PASSWORD`.

### 3. Start

```bash
make start
```

The first run builds both images and takes several minutes; later runs take ~15 seconds.
Compose builds automatically, so a separate `make build` is not needed.

Startup order is enforced: Postgres becomes healthy, then a one-shot `migrate` container
generates the Prisma client, applies all migrations, and seeds — then the backend starts.

### 4. Verify

```bash
curl http://localhost:8080/api/health
```

Expect `{"success":true,"data":{"status":"ok","db":"connected",...}}`. If you get
`"db":"connected"`, the whole chain is working.

```bash
docker compose ps -a
```

`db`, `backend`, `frontend`, and `nginx` should be `Up`; `migrate` should be `Exited (0)`.
`migrate` exiting non-zero is the failure to investigate — check `docker compose logs migrate`.

### 5. First login

Open **http://localhost:8080** and sign in as `harshit@mehta.local`.

The password is the one you put in `.env` as `ADMIN_INITIAL_PASSWORD`. Without it, the seed
generates one and prints it once, when it creates the account:

```bash
docker compose logs migrate | grep "Initial password"
```

Once you have signed in and changed it, clear `ADMIN_INITIAL_PASSWORD` in `.env`: the seed
never uses it again, and every container started with `env_file: .env` can read it.

Either way, the first sign-in asks for a new password, and the server refuses every other
request until it is changed.

The seed creates one family ("Mehta Family"), this single ADMIN user, and the shared
category tree (Salary, Dividend, Groceries, Subscriptions with Netflix / Amazon Prime /
Google beneath it, and so on). It creates **no financial data** — no accounts,
transactions, or investments. Re-running the seed is safe: it only creates what is missing
and never changes an account, a password or the family that already exist.

### 6. Set up your accounts

The app is empty until you add a bank account — most pages depend on one existing, and
transactions cannot be created without it.

1. **Accounts → Add Account.** Only *Bank Name* and *Account Type* are required.
   Account number, IFSC, balance, and UPI ID are optional and can be filled in later.
   Types available: `SAVINGS`, `CURRENT`, `SALARY`, `CREDIT_CARD`, `DEBIT_CARD`,
   `PREPAID_CARD`, `NRE`, `NRO`, `PPF`, `EPF`, `DEMAT`.
   For `CREDIT_CARD`, also set the credit limit and billing cycle so statement
   and due-date tracking work.
2. **Add family members** (optional) under Settings — as ADMIN you see all members'
   data; each MEMBER sees only their own.
3. **Review categories.** The seeded tree is a starting point; add or rename under
   Categories. Categories are shared across the family.
4. **Add transactions** — manually, or via **Transactions → Import** for a CSV or PDF
   bank statement. Import auto-detects the bank and de-duplicates on re-import, so
   importing the same statement twice is safe.
5. **Investments, Loans, Insurance** are independent — fill them in as needed. To tie
   imported EMI debits to a loan, select them on Transactions and use **Link to loan…**.

### Day-to-day commands

| Command | Purpose |
|---------|---------|
| `make start` / `make stop` | Start / stop the stack |
| `make restart` | Recreate containers (also re-runs migrations + seed) |
| `make logs` / `make logs-backend` | Follow logs |
| `make migrate` | Create a new migration after editing `schema.prisma` |
| `make generate` | Regenerate the Prisma client after a schema edit while running |
| `make seed` | Re-run the seed |
| `make seed-demo` / `make remove-demo` | Build (or rebuild) or empty the read-only demo family, in its own database |
| `make backup-db` | Dump the database to `backups/` (gitignored) |
| `make test-db` | Run backend DB integration tests and Prisma schema drift check against a throwaway Postgres 16 container |
| `make reset-db` | **Destroys all data** and starts clean |
| `make build` | Rebuild images from scratch (after dependency changes) |

### A demo family

To let someone look around without seeing the family's money, build a made-up demo family
with a year of data:

```bash
make seed-demo
```

The demo family lives in **a database of its own** on the same Postgres server, named
after the family's with `_demo` (`familyfinance_demo` by default). The first run creates
it, which needs a database user allowed to create databases (the compose `POSTGRES_USER`
is). The app serves anyone signed in with a demo address from that database and everyone
else from the family's, so the demo never sees the family's data and the family's
totals never include the demo.

| Who | Sign-in | What it shows |
|-----|---------|---------------|
| Rohan Sharma | `demo-admin@user.local` | The admin: the whole family, switching between its members |
| Priya Sharma | `demo@user.local` | A member: only her own money |
| Ramesh Sharma | `demo-parent@user.local` | Rohan's retired father: seen through the admin's switcher |

All three share the password `DemoFamily2026`. Once seeded, the sign-in page offers
**Demo as admin** and **Demo as member**, each signing in with one click. Until you run
`make seed-demo`, there is no demo database and the sign-in page shows no demo.

The demo is **read-only**: the server refuses every change it tries to make (the loan
calculators still work). An admin of the family cannot give a demo address to anyone,
since that would send their requests to the demo database. Demo visitors' browsers and
addresses are not kept in the demo's activity log. Anyone who can reach the sign-in page
can use the demo, but it shows only made-up data. Even the demo admin can't download a
backup: the backup is of the family's database. Every database query names the family or the demo:
one that doesn't (a new background job, say) fails rather than quietly reading the
family's database.

`make seed-demo` again rebuilds the demo with data up to today. The background job that
posts recurring transactions runs for the demo too, so it keeps moving between rebuilds.
`make restart` keeps the demo database on the app's schema; if that step fails it logs
an error and the app starts anyway, and `make seed-demo` repairs it. `make remove-demo`
empties the demo database, and the sign-in page stops offering the demo. `make backup-db`
backs up the family's database only.

**Upgrading from the one-member demo.** Before this, the demo was a single member,
`demo@user.local`, inside the family's own database. That account can no longer sign in
there, but it still counts in the family's "Everyone" totals. Remove it once:

```bash
make backup-db
make remove-legacy-demo
```

### Moving data between machines

Data lives in the `postgres_data` Docker volume, not in the repo — a clone starts empty.
To carry data across:

```bash
make backup-db                                  # on the source machine
# copy backups/backup_<timestamp>.sql to the new machine, then:
make restore-db FILE=backups/backup_<timestamp>.sql
```

`backups/` is gitignored deliberately: those dumps contain real financial records and
must never be committed.

---

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `POSTGRES_DB` | ✅ | PostgreSQL database name |
| `POSTGRES_USER` | ✅ | PostgreSQL username |
| `POSTGRES_PASSWORD` | ✅ | PostgreSQL password (use a strong random value) |
| `DATABASE_URL` | ✅ | Prisma connection URL (constructed from above values) |
| `JWT_SECRET` | ✅ | 64-byte hex secret for access tokens (15 min) |
| `JWT_REFRESH_SECRET` | ✅ | 64-byte hex secret for refresh tokens (7 days) |
| `NODE_ENV` | ✅ | `development` or `production` |
| `PORT` | — | Backend port (default: 3000) |
| `FRONTEND_URL` | ✅ | Full URL of the frontend (for CORS) |
| `COOKIE_DOMAIN` | ✅ | Cookie domain (e.g., `localhost` for local dev) |
| `VITE_API_URL` | ✅ | API base URL used by the frontend |

---

## Make Commands

```bash
make start          # Start all containers
make stop           # Stop all containers
make restart        # Stop and restart
make build          # Rebuild all images (no cache)
make reset-db       # ⚠️  Wipe database and restart (confirmation required)
make seed           # Re-run seed script (safe — skips if admin already exists)
make migrate        # Create a new migration after editing schema.prisma
make generate       # Regenerate the Prisma client after a schema edit while running
make backup-db      # Backup database to backups/backup_TIMESTAMP.sql
make restore-db FILE=backups/backup_xxx.sql  # Restore from backup
make logs           # Tail all container logs
make logs-backend   # Tail backend logs only
make shell-backend  # Open shell in backend container
make shell-db       # Open psql in database container
make test-db        # Run backend DB tests + Prisma schema drift check (tmpfs PG 16, 127.0.0.1:55432)
make build-prod     # Build the production images from this checkout
make start-prod     # Run them as a deploy would (own project, own database)
make stop-prod      # Stop that stack
make logs-prod      # Tail its logs
```

---

## Bank Statement Import Guide

The app supports CSV imports from the following banks. Export your statement from net banking as CSV and upload it in **Transactions → Import**.

| Bank | Export Format | Notes |
|------|---------------|-------|
| **HDFC Bank** | Statement (CSV) from Net Banking | Date format: DD/MM/YY; skips 17-line header |
| **SBI** | Account Statement (CSV) | Date format: DD-Mon-YYYY; uses Dr/Cr suffix |
| **ICICI Bank** | Account Statement (CSV) | Standard format |
| **Axis Bank** | Statement (Excel/CSV) | Standard format |
| **Kotak Bank** | Account Statement (CSV) | Date format: DD-MM-YYYY |

**Duplicate detection:** Transactions are deduplicated using a SHA-256 hash of (date + amount + description + account). Re-importing the same file is safe.

---

## Backup & Restore

### Backup

```bash
make backup-db
# Creates: backups/backup_YYYYMMDD_HHMMSS.sql
```

For automated backups, add to cron:
```
0 2 * * * cd /path/to/family-finance && make backup-db >> /var/log/ff-backup.log 2>&1
```

### Restore

```bash
make restore-db FILE=backups/backup_20240401_020000.sql
```

### Migrating to a new machine

1. Run `make backup-db` on the old machine
2. Copy the backup file and `.env` to the new machine
3. Run `docker compose up -d db` on the new machine (start only the database)
4. Run `make restore-db FILE=<backup>`
5. Run `make start`

---

## Production Deployment

A real deployment uses the published images and needs no checkout: follow
[DEPLOY.md](DEPLOY.md) (`docker-compose.deploy.yml`).

To try a release locally first, build those same images from this checkout and run them
the same way:

```bash
APP_PORT=8090 make build-prod start-prod   # a free port if the dev stack is running
make stop-prod
```

`docker-compose.prod.yml` layers local builds onto `docker-compose.deploy.yml`, under its
own project name (`expense-tracker-prod`), so it never touches the dev stack's containers
or database. The backend runs with `NODE_ENV=production`: no stack traces in errors, and
`Secure`, `SameSite=Strict` cookies.

Neither compose file terminates TLS. To serve over HTTPS, put a reverse proxy with your
certificate (Caddy, Traefik, or nginx with certbot) in front of the frontend's port.

---

## Architecture

```
nginx:80
  ├── /api/*  → backend:3000 (Node.js + Express + TypeScript)
  │              ├── Prisma ORM → PostgreSQL 16
  │              └── uploads/ (Docker volume)
  └── /*      → frontend:5173 (React 18 + Vite + Tailwind)
```

- **Schema-first**: Prisma schema is the single source of truth — all TypeScript types derive from it
- **FY-aware**: All date queries use IST-adjusted UTC boundaries via `financialYear.ts`
- **Soft deletes**: Transactions and accounts are never hard-deleted (`deletedAt` column)
- **Security**: bcrypt (cost 12), JWT HS256, HttpOnly cookies, Helmet, rate limiting, Zod validation
- **Rate limits** (per 15 minutes): behind Docker every device reaches the app from one
  address, so the limits count *who* is asking. Each signed-in person gets 3,000 requests,
  and 200 session renewals and sign-outs, by their own token, so no family member uses up
  another's (visitors to a demo account share that account's). Sign-in is
  limited to 20 failed attempts per email address (200 for the public demo addresses), and
  sign-ins to the family's addresses to 1,000 in all. Requests from no one signed in share 500. A refused request
  gets a 429 and appears in the backend's access log.

---

## Development

```bash
# Start in dev mode (hot-reload for both frontend and backend)
make start

# View logs
make logs

# Access database directly
make shell-db

# Regenerate the Prisma client after editing schema.prisma while running
make generate
```

### Before you commit

CI runs exactly this set, and the publish jobs will not run if it fails:

```bash
cd backend  && npx tsc --noEmit && npm run typecheck:scripts && npm run typecheck:dbtest && npm run test:coverage
make test-db
cd frontend && npm run lint && npx tsc --noEmit && npm run typecheck:tests && npm run test:coverage
```

`make test-db` spins up an ephemeral `postgres:16-alpine` tmpfs container on `127.0.0.1:55432`
(override with `DBTEST_PORT=<port>`), applies migrations, runs `backend/db-tests/**/*.dbtest.ts`
(including the `prisma migrate diff --exit-code` schema drift check, also runnable standalone
via `DATABASE_URL=... npm run prisma:check-drift`), and always removes the container afterwards
— it never touches the Compose `db` service or the family/demo databases.

Frontend lint (`--max-warnings 0`) is not cosmetic here — `react-hooks/rules-of-hooks`
has caught a conditional hook that `tsc` alone missed. Frontend tests run with Vitest,
React Testing Library, and MSW under CI-enforced per-directory and per-page coverage floors
(`frontend/vite.config.ts`).

> Backend coverage is 100% (statements, branches, functions, lines) and CI enforces it:
> the backend test step runs `npm run test:coverage`, so any uncovered line fails the build.
> New backend code must ship with tests.

---

## AI Coding Orchestrator

The repo carries an agent pipeline in `.claude/` — `ANALYZE → PLAN → APPROVE → IMPLEMENT
→ REVIEW → COMMIT`, driven by `/task <description>`. It is tracked in git, so it travels
with a clone, and it is not tied to one agent CLI: every model choice is indirected
through a **tier** (`fast` / `balanced` / `strong`) that each machine maps to its own
models.

Read `.claude/CLAUDE.md` for the full picture; `AGENTS.md` at the repo root is the entry
point for harnesses that look for that name.

### Setup per harness

**Claude Code** — nothing to do. `.claude/settings.json` registers the hooks and the
platform is autodetected.

**pi** — three steps:

```bash
# 1. Name the platform. pi exports no documented session env vars, so autodetection
#    cannot be relied on; this is what selects the pi row of the tier map.
export ACO_PLATFORM=pi          # add to your shell profile

# 2. Point pi at your local models.
mkdir -p ~/.pi/agent && cp .pi/models.example.json ~/.pi/agent/models.json

# 3. Give the model a usable context window. Ollama does not serve the native window by
#    default, and pi reaches it over the OpenAI-compatible API, which cannot request one.
printf 'FROM qwen3.5:9b\nPARAMETER num_ctx 65536\n' > Modelfile
ollama create qwen3.5:9b-64k -f Modelfile
export OLLAMA_MAX_LOADED_MODELS=1
```

Then set the `pi` row of the tier map in `.claude/memory/cost-routing.md` to the tag you
created. The hooks need no registration — `.pi/extensions/aco.ts` is project-local and
pi auto-discovers it, binding `session_start`, `tool_result`, `turn_end` and `agent_end`
to the same bash scripts Claude Code uses.

**Cursor / Codex** — autodetected. Add a row for them to the tier map if you use them.

### Models

`.claude/memory/cost-routing.md` is the single place a machine declares what its tiers
run. The current `pi` row targets a 12 GB laptop GPU:

| Tier | Claude Code | pi |
|---|---|---|
| `fast` | `haiku` | `qwen3.5:9b` |
| `balanced` | `opus` | `qwen3.5:9b` |
| `strong` | `opus` | `qwen3.5:9b` |

All three pi tiers share one model deliberately: sub-agents are spawned as separate `pi`
processes while the parent session is still resident, so two tier models would mean two
sets of weights loaded at once. That file explains the VRAM arithmetic.

### Sub-agents

Claude Code delegates with its Task tool. pi has no sub-agent primitive, so use the shim,
which resolves the tier and runs `pi -p --no-session --model <model>`:

```bash
.claude/bin/aco-agent balanced - <<'PROMPT'
You are an adversarial plan reviewer. Read .claude/agents/plan-challenger.md for your
full instructions.
...
PROMPT
```

> The pi runner and extension were written from pi's documentation without a live install
> to test against. Expect the first run to need small corrections — most likely to event
> payload field names in `.pi/extensions/aco.ts`. Both fail silently rather than break the
> agent loop.

**Never name a model in a skill or agent file** — ask for a tier. A hardcoded model name
breaks the pipeline on every machine that does not run that model.

---

## First Admin Account

On a database with no admin, the seed creates `harshit@mehta.local` as the ADMIN, with `ADMIN_INITIAL_PASSWORD` from
`.env` or, if that is unset, a generated password it prints once (see "First login" above).
The account must change it at first sign-in.

Installs from before this change all shared one built-in password. If the admin account
still has it, the next start flags the account, and the next sign-in asks for a new one.
Renaming the admin's email is safe: the seed only creates an admin when there is none.

**Locked out?** Restarting no longer resets the admin password. Another admin can reset it
from Family Members. Otherwise, give the account a temporary password that it must change at
next sign-in (replace `Temp-Pass-1`, and the database user and name if yours differ):

```bash
HASH=$(docker compose exec -T backend node -e "require('bcryptjs').hash(process.argv[1],12).then(console.log)" 'Temp-Pass-1')
docker compose exec -T db psql -U familyfinance -d familyfinance -c \
  "UPDATE \"User\" SET \"passwordHash\"='$HASH', \"mustChangePassword\"=true, \"isActive\"=true, \"deletedAt\"=NULL WHERE email='harshit@mehta.local'"
```
