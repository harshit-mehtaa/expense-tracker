import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { DEMO_ADMIN_EMAIL, DEMO_MEMBER_EMAIL, DEMO_PASSWORD } from '../config/demo';
import { databaseNameOf, demoDatabaseUrl } from '../config/demoDatabase';
import { runAsTenant } from '../config/tenant';
import { AppError } from '../utils/AppError';

/** One demo sign-in the sign-in page offers. Mirrored in the frontend's Login.tsx. */
export interface DemoLogin { email: string; password: string }
/** What GET /api/auth/demo returns when the demo can be used. Mirrors shared/types. */
export interface DemoLogins { admin: DemoLogin | null; member: DemoLogin | null }

/**
 * Whether the demo family's database exists. Asked of the server's catalogue, which every
 * database shares, so a missing demo database costs no failed connection (and no error
 * in the log on every sign-in page load).
 */
export async function demoDatabaseExists(): Promise<boolean> {
  const name = databaseNameOf(demoDatabaseUrl(env.DATABASE_URL));
  const rows = await prisma.$queryRaw<Array<{ found: number }>>`SELECT 1 AS found FROM pg_database WHERE datname = ${name}`;
  return rows.length > 0;
}

/** Refuses a demo sign-in or refresh while there is no demo database. */
export async function assertDemoAvailable(): Promise<void> {
  if (!(await demoDatabaseExists())) {
    throw new AppError('The demo is not available right now', 503, 'DEMO_UNAVAILABLE');
  }
}

/**
 * The demo sign-ins for the sign-in page: the admin's and the member's, each only while
 * that account can actually sign in with the shown password (an admin reset would flag it
 * to change, which the read-only demo cannot). Null when neither can, including when
 * there is no demo database. Never fails: the sign-in page must load regardless.
 */
export async function getDemoLogins(): Promise<DemoLogins | null> {
  try {
    if (!(await demoDatabaseExists())) return null;
    const users = await runAsTenant('demo', () => prisma.user.findMany({
      where: { email: { in: [DEMO_ADMIN_EMAIL, DEMO_MEMBER_EMAIL] } },
      select: { email: true, role: true, isActive: true, deletedAt: true, mustChangePassword: true },
    }));
    const ready = (email: string, role: 'ADMIN' | 'MEMBER'): DemoLogin | null => (
      users.some((u) => u.email === email && u.role === role && u.isActive && !u.deletedAt && !u.mustChangePassword)
        ? { email, password: DEMO_PASSWORD }
        : null
    );
    const admin = ready(DEMO_ADMIN_EMAIL, 'ADMIN');
    const member = ready(DEMO_MEMBER_EMAIL, 'MEMBER');
    return admin || member ? { admin, member } : null;
  } catch (err) {
    console.error('Could not read the demo sign-ins:', err);
    return null;
  }
}
