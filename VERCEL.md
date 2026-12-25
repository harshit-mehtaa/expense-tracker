# Expense Tracker on Vercel and Neon

This deployment is a public, read-only tour of the fictional Sharma family. Keep your private family installation on Docker. Do not connect a personal database, restore a family backup here or reuse private signing secrets.

## First deployment

1. Create an isolated Neon PostgreSQL project. Use a dedicated branch and role. Create two empty databases owned by that role on the same branch, named `portfolio` and `portfolio_demo`. The first supports catalog checks and health probes. The second stores the fictional data.
2. Install Node.js 24. At the repository root run `npm ci --prefix backend --include=dev`. Use a local secret manager or a private terminal session to set `NEON_DIRECT_BASE_URL` to the **unpooled** connection string for `portfolio` with `sslmode=require`. Never paste credentials into a tracked file or a VITE_ variable.
3. Run `node deployment/neon.cjs initialize`. This deploys both schemas and creates the fictional household. It refuses to overwrite existing users or families. Clear the direct URL from your session. Do not run the ordinary family bootstrap or the regular demo reset command.
4. Import the repository into a new Vercel project. Select the branch with these files, repository root, Other framework and Node.js 24.x. Use the commands and output directory from vercel.json. Do not select frontend as the root. Set the three server variables below before deploying. Use a separate Neon branch and fresh secrets for previews, or disable previews. Keep Vercel system environment variables enabled.
5. Check the deployed URL before linking it from your portfolio. If using Vercel Hobby, confirm the use qualifies for its personal, non-commercial terms.

| Vercel server variable | Value |
| --- | --- |
| NEON_DEMO_BASE_URL | Pooled connection string for **portfolio** on the same branch. Host includes -pooler. Keep sslmode=require. The app derives portfolio_demo. |
| JWT_SECRET | Fresh random secret of at least 32 characters |
| JWT_REFRESH_SECRET | A different fresh secret of at least 32 characters |

Generate each secret separately in a private terminal with `node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"`. Keep both out of Git. The direct URL is for local administration only. No Vercel DATABASE_URL, COOKIE_DOMAIN or VITE_API_URL override is needed.

## Release checks

- GET /api/health should return connected. GET /api/auth/demo should return both public demo choices. A null result means the second database, role, migrations or seed needs attention.
- Open /login and refresh it directly. Only demo buttons should appear. Try both roles, check the dashboard and refresh the page to test the same-origin secure cookie. Sign out.
- Confirm writes, document uploads and admin backup are blocked. The demo allows session changes and the existing calculation and snapshot exceptions. Session and audit records can still be written.
- For future releases, back up the demo branch first and run `node deployment/neon.cjs migrate` with the direct base URL when schemas change. Builds never migrate or seed. Roll back a failed release to a compatible deployment and Neon branch together.

## Audit and local verification

Vercel serves Vite output and forwards /api paths to one Express function. The adapter imports the app factory without the Docker listener or scheduler. Only its build sets VITE_PUBLIC_DEMO. The existing Docker configuration, ports, credentials, volumes, normal sign-in and default demo reset flow remain in place. A local Prisma executable replaces npx in the demo migration helper for Windows support.

The function uses temporary storage, host-only cookies, separate JWT secrets and the demo tenant guard. No persistent document storage, scheduled processing, family sign-in, imports or pg_dump service is provided. In-memory rate counters are per instance. Check platform traffic controls and usage before opening a public URL. Neon compute can sleep and the first sign-in may take longer.

For a local build install both locked dependency trees with npm ci --prefix backend and npm ci --prefix frontend, then run `node deployment/build.cjs`. The deployment smoke test requires a throwaway PostgreSQL server on 127.0.0.1 with portfolio and portfolio_demo. Set DATABASE_URL to that local portfolio database, run the backend prisma:deploy script and seed:demo with --initialize-only, then run `node deployment/smoke.cjs` from the root. Never use a personal installation for this test.
## Audit record

Base commit b0e7aa4. The Compose manifests, Dockerfiles, Nginx configuration and Makefile are unchanged. No remote environments were provisioned.

| Check | Result |
| --- | --- |
| Vercel JSON schema and local function file tracing | Passed. The deployed Linux Prisma engine still needs a hosted smoke test. |
| Node 24 deployment build, TypeScript and frontend lint | Passed |
| Backend coverage | 4,206 tests passed, 100% statements, branches, functions and lines in the backend coverage scope |
| Frontend | 2,526 tests passed in the full run. The subsequent login suite passed all 18 tests including the added public-mode check. |
| PostgreSQL 16, isolated container | Both migrations and fictional seed passed. Reinitialization refused to clear the data. |
| Local HTTP and Edge | Both roles authenticated and refreshed sessions. Non-demo sign-in, uploads, backup and transaction writes were blocked. The public login reached the dashboard in Edge. |

The serverless wrapper has separate smoke tests outside backend coverage. Live Neon pooling, cold starts, Vercel rewrites, Linux packaging and HTTPS cookie behavior remain deployment checks.
