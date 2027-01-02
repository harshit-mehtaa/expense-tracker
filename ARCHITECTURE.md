# Architecture

Family Finance Tracker is a self-hosted family finance manager built for Indian households. It runs locally via Docker Compose (PostgreSQL + Express/Prisma API + React/Vite SPA + Nginx) and also supports a standalone static Demo build on Vercel.

---

## Master Diagrams

### 1. System & Deployment Topology

```mermaid
flowchart TB
  User["Household Browser (Desktop / Mobile)"]

  subgraph Docker["Self-Hosted Stack (Docker Compose)"]
    Nginx["Nginx Reverse Proxy (:8080)<br/>20 MB upload cap · unbuffered backup stream"]
    FE["Frontend Container<br/>React 18 · Vite 6 · Signature (blend) UI<br/>Local SVG/PNG Brand Logos"]
    BE["Backend API (:3000)<br/>Express 4 · 23 Routers · 33 Services"]
    Sched["Hourly Scheduler (recurringScheduler)<br/>Recurring catch-up · Due loan rate changes"]
    Mig["One-Shot Migrate Gate<br/>prisma migrate deploy · seed · deploy-demo"]
    Tenant{"Tenant Proxy<br/>AsyncLocalStorage<br/>(fail-closed, one-way)"}
    RealDB[("PostgreSQL 16<br/>familyfinance (real)")]
    DemoDB[("PostgreSQL 16<br/>familyfinance_demo (optional)")]
    Uploads[("Docker Volume<br/>uploads_data")]
  end

  subgraph Vercel["Standalone Static Demo (Vercel)"]
    Edge["Vercel Edge (vercel.json)<br/>/assets/* · /brands/* · /_vercel/* · SPA rewrite"]
    DemoSPA["Static React SPA<br/>VITE_DEMO_MODE=true"]
    DemoAdp["In-Browser demoAdapter<br/>Typed fixtures · 0 KB in Docker"]
  end

  User -->|"Self-hosted HTTPS/HTTP"| Nginx
  Nginx -->|"/*"| FE
  Nginx -->|"/api/* & /api/admin/backup"| BE
  Mig -.->|"exits 0 before backend starts"| BE
  Mig --> RealDB
  Mig -.-> DemoDB
  BE --> Tenant
  Sched --> Tenant
  Tenant -->|"runAsTenant('real')"| RealDB
  Tenant -->|"runAsTenant('demo')"| DemoDB
  BE --> Uploads

  User -.->|"Public Demo"| Edge
  Edge --> DemoSPA
  DemoSPA --> DemoAdp
```

### 2. Backend Request, Auth & Multi-Tenant Isolation Pipeline

```mermaid
sequenceDiagram
  autonumber
  actor Client as Browser / SPA
  participant MW as Express Middleware (app.ts)
  participant Auth as requireAuth & Tenant Bind
  participant Route as Thin Route (Zod)
  participant Svc as Domain Service
  participant Proxy as Prisma Tenant Proxy
  participant DB as PostgreSQL (real / _demo)

  Client->>MW: HTTP Request (Bearer JWT / HttpOnly Refresh Cookie)
  Note over MW: trust proxy → simpleQueryParser → helmet + cors<br/>→ morgan → apiRateLimit (identity-keyed)<br/>→ json (4kb auth / 10mb api) → rejectAmbiguousQuery → requestContext
  MW->>Auth: Verified route entry
  Auth->>Auth: Verify JWT & bind AsyncLocalStorage tenant ('real' | 'demo')
  alt Demo tenant write attempt
    Auth-->>Client: 403 DEMO_READ_ONLY (normalized URL check)
  else Authorized
    Auth->>Route: req.user + active tenant
    Route->>Route: Validate body/params with Zod (422 on error)
    Route->>Svc: Delegate business logic (asyncHandler)
    Svc->>Proxy: Prisma query / $transaction (FOR KEY SHARE locks)
    Proxy->>Proxy: Assert currentTenant() set (fail-closed)
    Proxy->>DB: Parameterized SQL on bound tenant DB
    DB-->>Svc: Decimal rows / result
    Svc-->>Route: Domain payload (or throw AppError)
    Route-->>Client: { success, data, message?, pagination? } (or errorHandler)
  end
```

### 3. Core Financial Domain Model (39 Prisma Models)

```mermaid
erDiagram
  Family ||--o{ User : has
  User ||--o{ BankAccount : owns
  User ||--o{ Transaction : records
  User ||--o{ Budget : sets
  User ||--o{ CategoryRule : defines
  User ||--o{ RecurringRule : schedules
  User ||--o{ Subscription : tracks
  User ||--o{ BankStatementImport : imports
  User ||--o{ NetWorthSnapshot : snapshots

  BankAccount ||--o{ Transaction : "debited/credited (CASH auto-resolved)"
  Category ||--o{ Transaction : categorizes
  Category ||--o{ Budget : paces
  Category ||--o{ CategoryRule : assigns
  BankStatementImport ||--o{ Transaction : "deduped via importHash"
  Transaction ||--o| Transaction : "transferPairId / refundFor"

  User ||--o{ Investment : holds
  User ||--o{ SIP : invests
  User ||--o{ FixedDeposit : deposits
  User ||--o{ RecurringDeposit : deposits
  User ||--o{ GoldHolding : holds
  User ||--o{ RealEstate : "co-owns (RealEstateOwner)"
  User ||--o{ Asset : tracks
  User ||--o{ Loan : "co-borrows (LoanOwner)"
  User ||--o{ InsurancePolicy : insures

  Loan ||--o{ LoanPrepayment : prepays
  Loan ||--o{ LoanRateChange : "rate history"
  Loan ||--o{ Transaction : "linked EMI (one-link CHECK)"
  SIP ||--o{ Transaction : "linked SIP (one-link CHECK)"
  InsurancePolicy ||--o{ Transaction : "linked premium (one-link CHECK)"
  Investment ||--o{ Transaction : "linked holding (one-link CHECK)"
  FixedDeposit ||--o{ Transaction : "linked holding (one-link CHECK)"
  RealEstate ||--o| Asset : links
  GoldHolding ||--o| Asset : links
  User ||--o{ Nomination : declares
  Nomination ||--o{ Nominee : splits

  User ||--o{ TaxProfile : "per Indian FY (Apr-Mar)"
  TaxProfile ||--o{ TaxEntry : deductions
  TaxProfile ||--o{ AdvanceTaxEvent : "Q1-Q4 instalments"
  User ||--o{ CapitalGainEntry : "ITR-2 CG / HP / OS / FA"
  User ||--o{ Document : attaches
  User ||--o{ AuditLog : "mutation & recovery trail"
```

### 4. Frontend Shell, Contexts & Transport Architecture

```mermaid
flowchart LR
  subgraph Shell["AppShell & Signature (blend) Chrome"]
    SB["Frosted Sidebar<br/>NAV_GROUPS (5 groups)"]
    TUB["TopUtilityBar<br/>Eye · Theme · Bell · Profile"]
    PH["Floating PageHeader<br/>MemberSwitch · FYSelect · CTA"]
    PT["Frosted Pill PageTabs<br/>URL-synced ?tab="]
    EB["Route/Tab ErrorBoundary<br/>resetKey isolation"]
    CP["CommandPalette (⌘K)"]
  end

  subgraph State["Contexts & Server Cache"]
    CTX["Auth · FY · ViewMember<br/>HideAmounts · Theme · Toast"]
    TQ["TanStack Query Cache<br/>lib/queryInvalidation.ts"]
    BL["Local Brand Logos<br/>lib/brandLogos.ts + public/brands/<br/>(0 external CDN requests)"]
    FMT["Indian Formatting<br/>lib/indianFormat.ts · dateFormat.ts"]
  end

  subgraph Transport["API Transport (lib/api.ts)"]
    SW{"VITE_DEMO_MODE?"}
    HTTP["Axios HTTP → /api/*<br/>(Docker / Self-hosted)"]
    MOCK["demoAdapter.ts<br/>(Vercel Static Demo)"]
  end

  Shell --> CTX
  Shell --> TQ
  Shell --> BL
  Shell --> FMT
  TQ --> SW
  SW -->|"false"| HTTP
  SW -->|"true"| MOCK
```

---

## 1. Deployment Topologies

### Self-hosted (Docker Compose)

```text
Browser
  │
  ▼
Nginx (:80 → 127.0.0.1:${APP_PORT:-8080})
  ├── /api/admin/backup ──► backend:3000 (proxy_buffering off, 300s timeout)
  ├── /api/*            ──► backend:3000 (Node.js 24 + Express + TypeScript)
  │                            ├── Prisma ORM ──► PostgreSQL 16 (family DB + optional _demo DB)
  │                            └── /app/uploads (Docker volume: uploads_data)
  └── /*                ──► frontend:5173 (Vite dev server) or static dist/ (prod image)

Startup gate: db (healthy) ──► migrate (one-shot, exits 0) ──► backend
```

- **Dev (`docker-compose.yml`)**: mounts `nginx/nginx.conf`, runs Vite dev server in `frontend`, `tsx watch` in `backend`, and a one-shot `migrate` service (`prisma migrate deploy && prisma:seed && prisma:deploy:demo`).
- **Production (`docker-compose.deploy.yml` / `docker-compose.prod.yml`)**: pre-built multi-arch GHCR images where the `frontend` image bundles Nginx serving the built SPA and proxying `/api/` directly to `backend:3000`. Neither compose file terminates TLS; put Caddy, Traefik, or Nginx + Certbot in front when exposing over a network.

### Static Demo Mode (Vercel)

```text
Browser ──► Vercel Edge (vercel.json)
              ├── /_vercel/*  ──► Vercel Web Analytics & Speed Insights
              ├── /assets/*   ──► Immutable static bundles
              ├── /brands/*   ──► Local high-res institution & merchant logos
              └── /*          ──► /index.html (React SPA + in-browser demoAdapter)
```

When built with `VITE_DEMO_MODE=true`, `frontend/src/lib/api.ts` swaps Axios's transport for an in-browser adapter (`frontend/src/demo/demoAdapter.ts`) backed by typed sample data (`demoData.ts`, `demoAnalytics.ts`). In standard Docker builds `VITE_DEMO_MODE` is unset, so Vite statically eliminates the demo adapter and Vercel telemetry (`0 KB` in self-hosted bundles).

---

## 2. Technology Stack & Repository Layout

| Layer | Stack |
|-------|-------|
| **Backend** | Node.js 24 (Alpine), TypeScript 5.3, Express 4.22, Prisma 5.10, PostgreSQL 16, Zod 4.6, Multer 2.5, PapaParse 5.7, `pdf-parse` 2.4 |
| **Frontend** | React 18.2, TypeScript 5.3, Vite 6.4, React Router 7.18, TanStack Query 5.20, TanStack Table 8.13, React Hook Form 7.55, Tailwind CSS 3.4, Radix UI, Recharts, Lucide Icons |
| **Testing & Lint** | Vitest 5.1 (Node backend + jsdom/RTL/MSW frontend), Supertest 7.2, ESLint 10 (frontend flat config) |

```text
├── backend/
│   ├── prisma/          # schema.prisma, migrations/, seed.ts, seed-demo.ts, migrate-demo.ts
│   ├── scripts/         # validate-opening-balance.ts
│   ├── db-tests/        # Real PostgreSQL 16 integration & schema-drift tests (`make test-db`)
│   └── src/
│       ├── app.ts       # Express app factory & middleware pipeline
│       ├── index.ts     # Server bootstrap + background scheduler start
│       ├── config/      # env.ts, prisma.ts (tenant proxy), tenant.ts, demo.ts
│       ├── middleware/  # auth.ts, rateLimits.ts, queryContract.ts, upload.ts, errorHandler.ts
│       ├── routes/      # 23 thin Express routers (Zod validation + service delegation)
│       ├── services/    # 33 domain services (business logic + Prisma access)
│       └── utils/       # AppError, asyncHandler, response, financialYear, safeRegex, etc.
├── frontend/
│   ├── public/brands/   # Local high-res SVG/PNG institution & merchant logos
│   └── src/
│       ├── api/         # Typed HTTP client wrappers
│       ├── components/  # layout/, shared/, ui/, and domain component folders
│       ├── contexts/    # Auth, FY, ViewMember, HideAmounts, Theme, Toast
│       ├── demo/        # Tree-shaken static Vercel Demo Mode adapter & fixtures
│       ├── hooks/       # Reusable query & UI hooks
│       ├── lib/         # indianFormat, financialYear, chartUtils, brandLogos, paymentModes, api
│       └── pages/       # Route-level views (accounts, budgets, investments, loans, tax, etc.)
├── docs/design-system/  # Modular Signature (blend) design system documentation
├── nginx/               # Dev reverse-proxy config (nginx.conf)
├── vercel.json          # Vercel frontend build, SPA rewrites, and cache headers
└── .github/workflows/   # CI quality gates & multi-arch GHCR image publishing
```

> **Build boundary:** The production `frontend` Docker image builds from `./frontend` alone and cannot import `../shared`. Shared response shapes are mirrored across backend and frontend with explicit `"Mirrors…"` comments.

---

## 3. Backend Architecture

### Layering Contract

- **Routes (`backend/src/routes/*.ts`)** are thin: validate input with inline Zod schemas, call a single service function, and respond via helpers in `utils/response.ts` (`sendSuccess`, `sendCreated`, `sendPaginated`, `sendNoContent`).
- **Services (`backend/src/services/*.ts`)** own business logic, authorization scoping, transactions, and Prisma access.
- **Errors (`backend/src/utils/AppError.ts`)**: services throw `AppError` instances; every async route is wrapped in `asyncHandler()` so rejections flow to the central 4-arg `errorHandler` middleware, which maps `ZodError` → `422`, `AppError` → its status/code, and unknown errors → `500` (with stack traces hidden outside dev).
- **API Envelope**:
  - Success: `{ success: true, data, message?, pagination? }`
  - Error: `{ success: false, message, code, errors? }`

### Express Middleware Pipeline (`backend/src/app.ts`)

`createApp()` builds an isolated Express instance per caller (so tests get fresh rate-limiter state). Middleware order is load-bearing:

1. `app.set('trust proxy', 1)` — required before rate limiting behind Nginx.
2. `useSimpleQueryParser(app)` — switches Express to Node's `querystring` parser before the router is created.
3. `helmet()` and `cors({ origin: env.FRONTEND_URL, credentials: true })`.
4. `morgan(...)` — mounted before rate limits so `429` refusals are still access-logged.
5. `apiRateLimit()` — identity-keyed rate limiting before JSON parsing so refused requests cost zero body parsing.
6. Body parsers (`4kb` JSON limit on `/api/auth`, `10mb` general JSON limit, `urlencoded`) + `cookieParser()`.
7. `rejectAmbiguousQuery` — enforces single plain string query parameters app-wide (`400 INVALID_QUERY`).
8. `requestContext` — captures client metadata into async context for `recordAuditLog`.
9. 23 mounted route groups — `/api/transactions/import` is explicitly mounted **before** `/api/transactions` so parameterized routes never shadow `/import`.
10. `errorHandler` — registered last.

### Background Scheduler (`backend/src/services/recurringScheduler.ts`)

Started in `index.ts` (skipped when `isTest` is true): runs 2 seconds after boot and then hourly via `.unref()`'d timers guarded by an in-process `running` mutex:
- Runs `generateDueRecurringTransactionsForAllUsers()` and records per-user `GENERATE` audit entries.
- Runs `applyDueRateChanges()` in `finally` so scheduled loan interest-rate changes still take effect even if recurring catch-up fails.
- Executes first under `runAsTenant('real', ...)` and then independently under `runAsTenant('demo', ...)` if the demo database exists.

---

## 4. Multi-Database Tenancy (`real` vs `demo`)

When `make seed-demo` is run, a completely separate PostgreSQL database (`<POSTGRES_DB>_demo`) is created on the same Postgres server for the read-only demo family.

- `backend/src/config/tenant.ts` stores the active `'real' | 'demo'` tenant in Node's `AsyncLocalStorage<Tenant>`.
- `backend/src/config/prisma.ts` exports a `Proxy` that delegates every Prisma operation to the tenant-specific `PrismaClient`.
- **Fail-closed:** there is no default tenant. Any code path that touches Prisma without first binding a tenant via `runAsTenant()` throws `TenantUnsetError`.
- **One-way isolation:** work already running as `'demo'` is forbidden from switching to `'real'`.
- Out-of-band operations that bypass Prisma (such as `pg_dump` in `backupService.ts`) explicitly assert `currentTenant() === 'real'`.

---

## 5. Core Financial Domain Invariants

- **Exact Money Math:** All monetary values use PostgreSQL `DECIMAL` via Prisma `Decimal` — `Decimal(15,2)` for INR amounts and `Decimal(15,4)` for interest rates, NAVs, and unit prices. Floating-point arithmetic is never used for ledger calculations.
- **Indian Financial Year:** Reporting, tax, and dashboard aggregations default to **April 1 – March 31** using IST-adjusted UTC boundaries (`backend/src/utils/financialYear.ts`).
- **Stored Balances & Opening-Balance Anchors:**
  - `BankAccount.currentBalance` is stored and updated atomically inside `$transaction` in `transactionService.ts`.
  - Every user has one system-managed cash account (`isCashAccount: true`, `accountType: 'CASH'`, enforced by partial unique index `BankAccount_userId_isCashAccount_key`), auto-resolved when `paymentMode === 'CASH'`.
  - Users can assert a closing balance as of a date (`openingBalance` / `openingBalanceDate`); the invariant `currentBalance == openingBalance + Σ(non-superseded deltas since anchor)` is maintained by `contributesToBalance()` and auditable via `npm run validate:opening-balance`.
- **Transfers, Refunds, Loans & Holding Links:**
  - Account-to-account transfers create paired `transferPairId` legs (double-entry); external transfers are one-sided. Both are excluded from income/expense/budget/P&L totals.
  - Transactions can link to at most one loan, policy, SIP, or holding (`CHECK transaction_one_link` + `FOR KEY SHARE` locking on target holdings to prevent AB-BA deadlocks with `ON DELETE SET NULL`).
  - Loan rate history (`LoanRateChange`) applies lazily on reads and hourly on the scheduler under `lockLoan` (lock order: accounts before loans).
- **Soft Deletes & Audit Recovery:** Transactions and tax records are soft-deleted (`deletedAt`) and filtered on queries. Holdings that are hard-deleted (investments, FDs, RDs, SIPs, gold, real estate, insurance, loans) capture `*ForAudit` snapshots in `AuditLog.oldValueJson`.
- **Idempotent Bank Statement Import:** `importService.ts` performs header-bounded bank auto-detection (HDFC, SBI, ICICI, Axis, Kotak) for CSV and PDF statements. `statementImportService.ts` shares one read-only planner between dry-run preview (`POST /api/transactions/import/preview`) and atomic import (`POST /api/transactions/import`), deduplicating via SHA-256 `importHash` and supporting bulk undo (`POST /api/transactions/import/:id/undo`).
- **Auto-Categorization:** `categoryRuleService.matchRules` evaluates user-defined `REGEX` rules (oldest-first) then `KEYWORD` rules (A–Z) with `node:vm` per-regex timeout protection (`utils/safeRegex.ts`).

---

## 6. Frontend Architecture

- **State & Data:** TanStack Query manages all server state with centralized cache invalidation (`frontend/src/lib/queryInvalidation.ts`). Global UI state is split into focused contexts (`AuthContext`, `FYContext`, `ViewMemberContext`, `HideAmountsContext`, `ThemeContext`, `ToastContext`).
- **Navigation & URL State:** `AppShell` renders a floating frosted-glass `Sidebar` (`Home`, `Money`, `Wealth`, `Protection & debt`, `Planning`) and a top-right `TopUtilityBar` (`HideAmountsToggle`, `ThemeToggle`, `RemindersBell`, profile avatar). Each page mounts a scroll-aware floating `PageHeader` with the global `MemberSwitch` (admin switches between `Everyone` and individual members), page controls, and primary CTA, plus URL-backed frosted pill sub-tabs (`?tab=`) via `PageTabs`. Visual tokens and component contracts live in `docs/design-system/README.md`.
- **Local Brand Logos & Privacy:** All currency displays format in the Indian numbering system (`₹1,23,456` / lakhs / crores via `lib/indianFormat.ts`) with tabular figures and honor the global **Hide amounts** mask. Institution and merchant logos (`lib/brandLogos.ts`, `public/brands/`) are 100% bundled locally as vector SVGs and HiDPI PNGs with zero third-party image requests.
- **Error Isolation:** `ErrorBoundary` wraps routed views (and resets cleanly on `resetKey` tab switches) while keeping the app shell interactive.

---

## 7. Quality & CI Gates

Every PR and push to `main` runs the `quality` job in `.github/workflows/docker-publish.yml` before any Docker images are built or published:

```bash
# Backend (100% statements, branches, functions, and lines enforced)
cd backend && npx tsc --noEmit && npm run typecheck:scripts && npm run typecheck:dbtest && npm run test:coverage

# Real PostgreSQL 16 integration tests + Prisma schema drift check
make test-db

# Frontend (0 ESLint warnings, strict TypeScript, per-directory & per-page coverage floors)
cd frontend && npm run lint && npx tsc --noEmit && npm run typecheck:tests && npm run test:coverage && npm run build
```

On pushes to `main`, CI builds and pushes multi-arch `backend` and `frontend` images to GHCR, and Vercel deploys the standalone Demo Mode SPA from `vercel.json`.
