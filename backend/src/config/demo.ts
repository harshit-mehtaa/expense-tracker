import { DEMO_EMAILS } from './demoAccount';

export {
  DEMO_ADMIN_EMAIL, DEMO_MEMBER_EMAIL, DEMO_PARENT_EMAIL, DEMO_EMAILS, DEMO_PASSWORD,
} from './demoAccount';

/**
 * The demo family: an admin and two members at the fixed DEMO_EMAILS, in a database of
 * their own (demoDatabase.ts) filled with made-up data by `npm run seed:demo`. Requests
 * signed in with one of those addresses are served from that database (tenant.ts), so
 * the demo never sees the family's own data.
 *
 * Because anyone who can reach the sign-in page can use it, the demo is read-only. The
 * guard keys on the fixed addresses, so no setting can turn it off; in the family's own
 * database admins cannot give those addresses to anyone (see adminService), which would
 * otherwise send that person's requests to the demo database.
 */

const DEMO_EMAIL_SET = new Set(DEMO_EMAILS);

/** Whether `email` is one of the demo family's addresses, ignoring case and spaces. */
export function isDemoEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && DEMO_EMAIL_SET.has(email.trim().toLowerCase());
}

/**
 * The few writes the demo may still make: its own monthly net-worth snapshot (Home
 * records it on first sight), and loan calculators that POST their inputs but save
 * nothing. Signing in, refreshing and signing out never pass through requireAuth.
 */
const DEMO_ALLOWED_WRITES: RegExp[] = [
  /^POST \/api\/snapshots\/net-worth$/,
  /^POST \/api\/loans\/derive$/,
  /^POST \/api\/loans\/[^/]+\/prepayment-simulation$/,
  /^POST \/api\/loans\/[^/]+\/(prepayments|rate-changes)\/preview$/,
];

/**
 * Reads the demo may not make. The backup is a dump of the family's own database taken
 * outside Prisma, so the demo database routing cannot redirect it, and the demo admin is
 * an admin. This list is only the first wall: anything that reads outside Prisma must
 * also refuse the demo tenant itself, as createDatabaseBackup does.
 */
const DEMO_DENIED_READS: RegExp[] = [
  /^GET \/api\/admin\/backup$/,
];

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * The path as Express routes it: an absolute-form target (`http://host/api/...`) reduced
 * to its path, dot segments resolved, lower-cased (Express matches routes ignoring case)
 * and without a trailing slash. Matching anything looser would let `/api/ADMIN/backup`
 * past a rule written for `/api/admin/backup`.
 */
function routedPath(path: string): string {
  return new URL(path, 'http://localhost').pathname.toLowerCase().replace(/\/+$/, '');
}

/** Whether the demo may make this request. `path` has no query string. */
export function demoMayRequest(method: string, path: string): boolean {
  const line = `${method.toUpperCase()} ${routedPath(path)}`;
  if (READ_METHODS.has(method)) return !DEMO_DENIED_READS.some((re) => re.test(line.replace(/^HEAD /, 'GET ')));
  return DEMO_ALLOWED_WRITES.some((re) => re.test(line));
}
