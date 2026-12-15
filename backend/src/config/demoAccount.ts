/**
 * The demo family's sign-ins. They are public on purpose: the sign-in page offers them,
 * the demo family lives in its own database (demoDatabase.ts) and holds only made-up
 * data, and the server refuses its changes (demo.ts). The addresses are fixed, not
 * configurable, so neither the routing to the demo database nor the read-only guard can
 * be switched off by a missing or mistyped setting. This file has no imports so the demo
 * seed (prisma/seed-demo.ts) can use it without loading the server's environment.
 */

/** The demo family's admin: sees the whole family and can switch between its members. */
export const DEMO_ADMIN_EMAIL = 'demo-admin@user.local';
/** A member: sees only their own money. The address the old one-member demo used. */
export const DEMO_MEMBER_EMAIL = 'demo@user.local';
/** A retired parent: no button on the sign-in page, seen through the admin's switcher. */
export const DEMO_PARENT_EMAIL = 'demo-parent@user.local';

export const DEMO_EMAILS: readonly string[] = [DEMO_ADMIN_EMAIL, DEMO_MEMBER_EMAIL, DEMO_PARENT_EMAIL];

/** One password for all three. */
export const DEMO_PASSWORD = 'DemoFamily2026';
