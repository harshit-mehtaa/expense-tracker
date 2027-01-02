# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in Family Finance Tracker, **please do not open a public GitHub issue**.

Report it privately using GitHub Security Advisories:
- **Private report:** [https://github.com/harshit-mehtaa/expense-tracker/security/advisories/new](https://github.com/harshit-mehtaa/expense-tracker/security/advisories/new)

Please include:
- A clear description of the vulnerability and its potential impact
- Step-by-step reproduction instructions or proof-of-concept request
- Affected files, endpoints, or configuration (dev vs. prod Compose vs. Vercel demo)

You can expect an initial acknowledgement within **72 hours** and a remediation timeline once the issue is confirmed.

### Supported Versions

Security fixes are applied to the `main` branch and published via the latest GHCR container images (`ghcr.io/harshit-mehtaa/expense-tracker-{backend,frontend}:latest`).

---

## Security Architecture & Controls

Family Finance Tracker handles sensitive household financial records (bank balances, transactions, tax filings, PAN metadata, loans, and uploaded documents). The controls below are implemented and verified in the codebase.

### 1. Authentication & Session Management

- **Password hashing (`backend/src/services/authService.ts`):** Passwords are hashed with `bcryptjs` at cost **12**. Unknown-email sign-in attempts execute a full `bcrypt.compare` against a well-formed `DUMMY_PASSWORD_HASH` and emit a uniform `401 Invalid email or password` response to prevent timing-based account enumeration.
- **Password policy (`backend/src/routes/auth.ts`):** Minimum 8 characters, at least one uppercase letter, and at least one number.
- **Forced initial password change (`backend/src/middleware/auth.ts`):** The initial seeded admin account is flagged `mustChangePassword: true`. Until changed, `requireAuth` rejects every API call except `GET /api/auth/me` and `POST /api/auth/change-password` with `403 PASSWORD_CHANGE_REQUIRED`.
- **Short-lived access tokens & rotated refresh cookies:**
  - Access tokens: JWT HS256 signed with `JWT_SECRET`, `15m` expiry, sent via `Authorization: Bearer`.
  - Refresh tokens: JWT HS256 signed with an independent `JWT_REFRESH_SECRET` (`7d` expiry, unique `jwtid`), persisted in PostgreSQL, and stored in an `HttpOnly` cookie (`Secure` and `SameSite=Strict` in production; `SameSite=Lax` in local development). Localhost cookie domains are omitted automatically so browsers enforce host-only cookies locally.

### 2. Authorization & Multi-Tenant Isolation

- **Role-based access (`Role.ADMIN` | `Role.MEMBER`):**
  - `requireAuth` verifies every protected route and attaches `req.user`.
  - `requireAdmin` gates family-wide administrative endpoints (member management, backups).
  - Services scope member queries via fail-closed `ownerListWhere` predicates so a `MEMBER` can only read or mutate their own records (plus explicitly co-owned loans/properties where applicable).
- **Demo database isolation (`backend/src/config/tenant.ts`, `backend/src/config/demo.ts`):**
  - The optional demo family lives in a separate PostgreSQL database (`<POSTGRES_DB>_demo`).
  - Database routing uses `AsyncLocalStorage<Tenant>` with **no default**: any Prisma call without an explicit tenant throws `TenantUnsetError`. Work running under the `demo` tenant is prohibited from switching to `real`.
  - Demo accounts are strictly read-only at the API layer (`demoMayRequest` normalizes paths via `URL` + lowercase to prevent case/trailing-slash/absolute-URL bypasses, returning `403 DEMO_READ_ONLY` on writes).
  - Operations outside Prisma (such as `backupService.createDatabaseBackup`) independently assert `currentTenant() === 'real'`.

### 3. Input Validation, Query Hardening & ReDoS Protection

- **Strict schema validation:** All request bodies are validated via Zod (`zod@4`) before reaching service logic, with `4kb` JSON limits on `/api/auth` and `10mb` general JSON limits.
- **Single-value query contract (`backend/src/middleware/queryContract.ts`):** Express uses Node's simple `querystring` parser (no `qs` nested object parsing) plus `rejectAmbiguousQuery`, which rejects repeated keys, bracket syntax (`a[b]`), and NUL bytes (`\u0000`) with `400 INVALID_QUERY`.
- **SQL injection prevention:** Database access goes through Prisma's parameterized queries; no user input is interpolated into raw SQL.
- **User regex ReDoS protection (`backend/src/utils/safeRegex.ts`):** User-defined auto-categorization regexes are validated on save (rejecting empty-matching patterns and slash-delimited literals) and executed inside a constant `node:vm` script with strict execution timeouts (`ERR_SCRIPT_EXECUTION_TIMEOUT`), per-request time budgets, and in-process timeout caching so catastrophic backtracking cannot freeze the event loop.

### 4. File Uploads & Database Backups

- **Upload hardening (`nginx/nginx.conf`, `backend/src/middleware/upload.ts`, `routes/import.ts`, `routes/documents.ts`):**
  - Nginx enforces a `20M` outer body cap returning the API's JSON error envelope (`413 FILE_TOO_LARGE`).
  - Backend uses Multer 2.5 with tight per-route limits (`15 MB` for CSV/PDF bank statements, `10 MB` for document attachments, `files: 1`, bounded `fields`/`parts`/`fieldSize`, `fieldNestingDepth: 0`).
  - Uploaded documents are stored under `uploads/documents/` with random UUID filenames and sanitized extensions; download paths are resolved against `uploadsRootResolved`.
- **Database backups (`backend/src/services/backupService.ts`):**
  - `GET /api/admin/backup` is restricted to `ADMIN` users on the `'real'` tenant only.
  - `pg_dump` is invoked via `spawn` (no shell) with `PGPASSWORD` passed in a minimal child environment (`PATH` + `PG*` only — credentials never appear on the process command line and `JWT_SECRET` is never passed to the child process).
  - Protected by a `128 MB` cap, `240s` timeout, `--lock-wait-timeout=30s`, single in-flight mutex (`409 BACKUP_IN_PROGRESS`), and `proxy_buffering off` / `proxy_max_temp_file_size 0` in Nginx so dumps containing password hashes never spill to disk in `proxy_temp`.
  - **Restore is intentionally not exposed over HTTP:** restoring a database requires host shell access (`make restore-db FILE=...`), preventing a compromised admin session from overwriting all family data.

### 5. Rate Limiting & Security Auditing

- **Identity-keyed rate limiting (`backend/src/middleware/rateLimits.ts`):** Because Docker NAT routes all LAN/external clients through one gateway IP, limits key on verified JWT identity (`user:<tenant>:<userId>`) wherever available (15-minute sliding window):
  - Signed-in API requests: `3,000` / user
  - Unauthenticated requests: `500` shared
  - Token refresh & sign-out: `200` / user (isolated from the general bucket so bursts cannot break sign-out)
  - Failed sign-ins: `20` / email (`200` for public demo emails), under a `1,000` overall family sign-in ceiling (successful sign-ins do not count against the per-email limit)
- **HTTP security headers:** `helmet()` is enabled globally; CORS restricts origins to `env.FRONTEND_URL` with credentials.
- **Activity & audit log (`backend/src/services/auditService.ts`):** Records sign-ins (with new-device detection), failed sign-in attempts (without storing entered passwords or unknown email addresses), and financial/admin mutations. Demo visitor IPs and user agents are not recorded.

### 6. Privacy & Zero Self-Hosted Telemetry

- Self-hosted Docker builds ship **zero telemetry or third-party analytics**: `@vercel/analytics` and `@vercel/speed-insights` are gated on `import.meta.env.VITE_DEMO_MODE === 'true' && import.meta.env.PROD` and are dead-code eliminated by Vite (`0 KB` in Docker builds).
- **Zero external logo or favicon requests:** All institution and merchant logos (`frontend/src/lib/brandLogos.ts`, `frontend/src/lib/brandIcons.ts`, `frontend/public/brands/`) are bundled locally as vector SVGs or HiDPI PNGs so the browser never leaks which banks or services a household uses to third-party CDNs.
- The UI provides a global **Hide amounts** toggle to mask financial figures during screen-sharing.

---

## Operator Hardening Checklist

When deploying Family Finance Tracker for your household:

1. **Generate strong independent secrets** for `POSTGRES_PASSWORD`, `JWT_SECRET`, and `JWT_REFRESH_SECRET` (64-byte random hex; never reuse secrets across environments).
2. **Clear `ADMIN_INITIAL_PASSWORD` from `.env`** after signing in and changing the initial admin password — every container loaded with `env_file: .env` can otherwise read it.
3. **Terminate TLS in front of the app** (Caddy, Traefik, or Nginx + Let's Encrypt) if accessing it outside `localhost`, and set `NODE_ENV=production` + `FRONTEND_URL=https://...` so `Secure` and `SameSite=Strict` cookies are enforced.
4. **Keep `127.0.0.1` binding** on `APP_PORT` when fronting with a host-level reverse proxy so the unencrypted container port is not exposed directly on LAN/WAN interfaces.
5. **Protect database backups (`backups/`):** `backups/` is gitignored because SQL dumps contain every family member's financial records and password hashes. Encrypt backups before storing them on cloud or shared drives.
6. **Keep images updated:** Pull updated GHCR images regularly to receive Node.js, Alpine, PostgreSQL, and npm security patches.
