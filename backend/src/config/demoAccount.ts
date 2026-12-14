/**
 * The demo account's sign-in. Both are public on purpose: the sign-in page shows them,
 * the account holds only made-up data, and the server refuses its changes
 * (config/demo.ts). The email is fixed, not configurable, so the read-only guard can
 * never be switched off by a missing or mistyped setting. This file has no imports so
 * the demo seed (prisma/seed-demo.ts) can use it without loading the server's environment.
 */
export const DEMO_EMAIL = 'demo@user.local';
export const DEMO_PASSWORD = 'DemoFamily2026';
